using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Comfort.Common;
using EFT;
using SPTushonka.Common.Http;
using Tarkompanion.Client.Map;
using UnityEngine;

namespace Tarkompanion.Client;

/// <summary>
///     In a raid, tells the server where this player is four times a second and how many others there are, and draws the map of
///     the level when the server has none yet. Only signals fired from the site are
///     shown in the game. Of the others it only sends where friends are, never bots.
/// </summary>
internal class RaidWatch
{
    private static readonly TimeSpan _pace = TimeSpan.FromMilliseconds(250);
    private static readonly TimeSpan _exitPace = TimeSpan.FromSeconds(3);
    private static readonly TimeSpan _vitalsPace = TimeSpan.FromMilliseconds(500);
    private static readonly TimeSpan _retry = TimeSpan.FromSeconds(10);
    private static readonly JsonSerializerOptions _json = new(JsonSerializerDefaults.Web);

    private record Position(string Location, float X, float Y, float Z, float Heading, bool Drawable, float? Progress, List<RaidExit> Exits, List<RaidGroup> Crowd, List<RaidMate> Mates);

    private record UseCall(string Id, string Item);

    /// <summary>
    ///     What the map still needs: all of it, or one part, or nothing for now when both are missing. All of it together with a
    ///     part means that there is a map in the frame of that part, and only the inside of a building is not in it.
    /// </summary>
    private record MapNeed(bool Whole, MapPart? Part);

    /// <summary>Floor, column and row of the part, and the frame these are counted in</summary>
    private record MapPart(int Floor, int Column, int Row, float MinX, float MinZ, float SizeX, float SizeZ, int Turn, int Width, int Height, int Level = 0);

    /// <summary>Watched is true while a page of the site shows how this player is, and Use is a medicine chosen there</summary>
    private record PositionAnswer(int Map, List<string>? People, List<FlareLight>? Flares, bool Watched = false, UseCall? Use = null);

    private Task? _drawing;
    private float? _progress;
    private DateTime _nextTry;
    private DateTime _raidStart;
    private string? _location;
    private List<RaidExit> _exits = [];
    private DateTime _nextExits;
    private readonly RaidCrowd _counter = new();
    private List<RaidGroup> _crowd = [];
    /// <summary>The players of this server, who may be in the raid. Unknown until its first answer.</summary>
    private HashSet<string>? _people;
    private QuestFinder? _quests;
    private Flares? _flares;
    private readonly RaidVitals _vitals = new();
    private DateTime _nextVitals;

    public async Task Run(CancellationToken stop)
    {
        var failures = 0;
        while (!stop.IsCancellationRequested)
        {
            try
            {
                await Task.Delay(_pace, stop);
                if (GetRaid() is not var (world, player))
                {
                    if (_location is not null)
                    {
                        _location = null;
                        _quests = null;
                        _flares = null;
                        using var left = await Send("/webfleagame/left", null, stop);
                    }

                    continue;
                }

                var location = world.LocationId;
                if (_location != location)
                {
                    _location = location;
                    _raidStart = DateTime.UtcNow;
                    _nextTry = DateTime.UtcNow;
                    _nextExits = DateTime.UtcNow;
                    // Scavs have no quests
                    _quests = player.Side == EPlayerSide.Savage ? null : new QuestFinder(location);
                    _flares = new Flares();
                }

                if (DateTime.UtcNow >= _nextExits)
                {
                    // They change rarely: a car leaves, a switch is pulled
                    _nextExits = DateTime.UtcNow + _exitPace;
                    _exits = ReadExits(world, player);
                    _crowd = _people is null ? [] : ReadCrowd(world, _people);
                }

                var place = player.Position;
                var drawable = IsDrawable(location);
                var body = new Position(
                    location,
                    place.x,
                    place.y,
                    place.z,
                    player.Rotation.x,
                    drawable,
                    _drawing is { IsCompleted: false } ? _progress : null,
                    _exits,
                    _crowd,
                    _people is null ? [] : ReadMates(world, player, _people)
                );
                using var response = await Send("/webfleagame/position", JsonContent.Create(body, options: _json), stop);
                if (response.StatusCode == HttpStatusCode.NotFound)
                {
                    // This server has no map support
                    await Task.Delay(30_000, stop);
                    continue;
                }

                response.EnsureSuccessStatusCode();
                failures = 0;
                var answer = JsonSerializer.Deserialize<PositionAnswer>(await response.Content.ReadAsStringAsync(stop), _json);
                if (_people is null)
                {
                    // Count them at once, now that it is known who is who
                    _nextExits = DateTime.UtcNow;
                }

                _people = [.. answer?.People ?? []];
                // A server that says nothing about it does not know maps like these
                if (answer?.Map == LevelMap.Version && drawable && _drawing is null or { IsCompleted: true } && DateTime.UtcNow >= _nextTry)
                {
                    _nextTry = DateTime.UtcNow + _retry;
                    _progress = null;
                    _drawing = Draw(world, location, stop);
                }

                // The raid may have ended while the server was answering
                if (GetRaid() is var (now, me) && now.LocationId == location)
                {
                    _flares?.Show(now, answer?.Flares ?? [], stop);
                    if (answer?.Use is { } use)
                    {
                        using var used = await Send("/webfleagame/used", JsonContent.Create(new { use.Id, Error = UseMed(me, use.Item) }, options: _json), stop);
                    }

                    if (answer is { Watched: true } && DateTime.UtcNow >= _nextVitals)
                    {
                        _nextVitals = DateTime.UtcNow + _vitalsPace;
                        await SendVitals(stop);
                    }
                }

                if (_quests is not null && GetRaid() is var (level, own) && level.LocationId == location)
                {
                    await _quests.Look(level, own, stop);
                }
            }
            catch (OperationCanceledException) when (stop.IsCancellationRequested)
            {
                return;
            }
            catch (Exception exception)
            {
                if (failures++ == 0)
                {
                    Plugin.Logger.LogWarning($"position not sent, will try again: {exception.Message}");
                }

                await Task.Delay(5000, CancellationToken.None);
            }
        }
    }

    private static string? UseMed(Player player, string itemId)
    {
        try
        {
            var error = MedUse.Start(player, itemId);
            Plugin.Logger.LogInfo($"medicine from the site: {error ?? "started"}");
            return error;
        }
        catch (Exception exception)
        {
            Plugin.Logger.LogWarning($"medicine not used: {exception}");
            return "refused";
        }
    }

    private async Task SendVitals(CancellationToken stop)
    {
        // Whatever was awaited before, the raid may be over
        if (GetRaid() is var (_, player))
        {
            using var response = await Send("/webfleagame/vitals", JsonContent.Create(_vitals.Read(player), options: _json), stop);
        }
    }

    private bool _exitsFailed;

    private List<RaidExit> ReadExits(GameWorld world, Player player)
    {
        try
        {
            return RaidExits.Read(world, player);
        }
        catch (Exception exception)
        {
            if (!_exitsFailed)
            {
                _exitsFailed = true;
                Plugin.Logger.LogWarning($"exits not read: {exception}");
            }

            return [];
        }
    }

    private bool _crowdFailed;

    private List<RaidGroup> ReadCrowd(GameWorld world, HashSet<string> people)
    {
        try
        {
            return _counter.Read(world, people);
        }
        catch (Exception exception)
        {
            if (!_crowdFailed)
            {
                _crowdFailed = true;
                Plugin.Logger.LogWarning($"players not counted: {exception}");
            }

            return [];
        }
    }

    private bool _matesFailed;

    private List<RaidMate> ReadMates(GameWorld world, Player player, HashSet<string> people)
    {
        try
        {
            return RaidMates.Read(world, player, people);
        }
        catch (Exception exception)
        {
            if (!_matesFailed)
            {
                _matesFailed = true;
                Plugin.Logger.LogWarning($"friends not read: {exception}");
            }

            return [];
        }
    }

    /// <summary>The level and this player, alive in a raid. Not in the hideout.</summary>
    private static (GameWorld World, Player Player)? GetRaid()
    {
        if (!Singleton<GameWorld>.Instantiated)
        {
            return null;
        }

        var world = Singleton<GameWorld>.Instance;
        if (world == null || Plugin.IsHideout(world) || string.IsNullOrEmpty(world.LocationId))
        {
            return null;
        }

        var player = world.MainPlayer;
        return player != null && player.HealthController is { IsAlive: true } ? (world, player) : null;
    }

    /// <summary>From above a ship only shows its top, and the heights of its many decks are not known here</summary>
    private static bool IsDrawable(string location)
    {
        return !location.Equals("icebreaker", StringComparison.OrdinalIgnoreCase);
    }

    /// <summary>The whole level first, then part after part from the nearest, as the server asks for them. What is done stays done.</summary>
    private async Task Draw(GameWorld world, string location, CancellationToken stop)
    {
        var parts = 0;
        var since = DateTime.UtcNow;
        var place = $"location={Uri.EscapeDataString(location)}&version={LevelMap.Version}";
        try
        {
            var level = new LevelMap(world, location, stop);
            while (true)
            {
                level.CheckWorld();
                MapNeed? need;
                using (var asked = await Send($"/webfleagame/mapneed?{place}&levels={LevelMap.Levels}&floors={level.Floors}", null, stop))
                {
                    asked.EnsureSuccessStatusCode();
                    need = JsonSerializer.Deserialize<MapNeed>(await asked.Content.ReadAsStringAsync(stop), _json);
                }

                if (need is { Whole: true })
                {
                    _progress = 0;
                    // Exits mark the edges of the level, but may load late
                    var needsExits = DateTime.UtcNow - _raidStart < TimeSpan.FromMinutes(1);
                    (Vector2, Vector2)? known = need.Part is { } old ? (new Vector2(old.MinX, old.MinZ), new Vector2(old.MinX + old.SizeX, old.MinZ + old.SizeZ)) : null;
                    if (await level.DrawWhole(needsExits, known, progress => _progress = progress) is not var (frame, detail, changes, file))
                    {
                        return;
                    }

                    var query = string.Create(
                        CultureInfo.InvariantCulture,
                        $"{place}&width={frame.Width}&height={frame.Height}&minX={frame.MinX}&minZ={frame.MinZ}&sizeX={frame.SizeX}&sizeZ={frame.SizeZ}&turn={frame.Turn}&detailWidth={detail.Width}&detailHeight={detail.Height}"
                    );
                    foreach (var change in changes)
                    {
                        query += string.Create(CultureInfo.InvariantCulture, $"&change={change}");
                    }

                    if (level.Building is { } building)
                    {
                        query += string.Concat(building.Changes.Select(change => string.Create(CultureInfo.InvariantCulture, $"&inside={change}")));
                        query += string.Concat(
                            building.Wings.Select(wing => string.Create(CultureInfo.InvariantCulture, $"&area={wing.MinX},{wing.MinZ},{wing.MaxX},{wing.MaxZ},{wing.Floors.Length}"))
                        );
                    }

                    await SendMap($"/webfleagame/map?{query}", file, stop);
                    _progress = null;
                    Plugin.Logger.LogInfo($"map of {location} drawn: {frame.Width}x{frame.Height}, {file.Length / 1024} KB");
                }
                else if (need?.Part is { } part)
                {
                    var grid = new Frame(part.MinX, part.MinZ, part.SizeX, part.SizeZ, part.Turn, part.Width, part.Height);
                    var file = await level.DrawPart(grid, part.Floor, part.Column, part.Row);
                    await SendMap($"/webfleagame/mappart?{place}&level={part.Level}&floor={part.Floor}&column={part.Column}&row={part.Row}", file, stop);
                    parts++;
                }
                else
                {
                    // All done, or somebody else in the raid is at the last ones
                    _nextTry = DateTime.UtcNow.AddSeconds(30);
                    return;
                }
            }
        }
        catch (OperationCanceledException)
        {
            Plugin.Logger.LogInfo($"map of {location} not finished, it will go on in the next raid there");
        }
        catch (Exception exception)
        {
            _nextTry = DateTime.UtcNow.AddMinutes(1);
            Plugin.Logger.LogWarning($"map of {location} not drawn: {exception}");
        }
        finally
        {
            _progress = null;
            if (parts > 0)
            {
                Plugin.Logger.LogInfo($"map of {location}: {parts} parts drawn in {(DateTime.UtcNow - since).TotalSeconds:0} seconds");
            }
        }
    }

    private static async Task SendMap(string address, byte[] file, CancellationToken stop)
    {
        var content = new ByteArrayContent(file);
        content.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
        using var response = await Send(address, content, stop);
        response.EnsureSuccessStatusCode();
    }

    internal static async Task<HttpResponseMessage> Send(string path, HttpContent? content, CancellationToken stop)
    {
        var client = RequestHandler.HttpClient;
        using var request = client.CreateNewHttpRequest(HttpMethod.Post, path);
        request.Content = content ?? new ByteArrayContent([]);
        return await client.HttpClient.SendAsync(request, stop);
    }
}
