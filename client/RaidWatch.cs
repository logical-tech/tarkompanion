using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Comfort.Common;
using EFT;
using SPTushonka.Common.Http;
using Tarkompanion.Client.Map;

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

    /// <summary>Watched is true while a page of the site shows how this player is, and Use is a medicine chosen there</summary>
    private record PositionAnswer(bool HasMap, List<string>? People, List<FlareLight>? Flares, bool Watched = false, UseCall? Use = null);

    private Task? _drawing;
    private float _progress;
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
                if (answer is { HasMap: false } && drawable && _drawing is null or { IsCompleted: true } && DateTime.UtcNow >= _nextTry)
                {
                    _nextTry = DateTime.UtcNow + _retry;
                    _progress = 0;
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

    private async Task Draw(GameWorld world, string location, CancellationToken stop)
    {
        try
        {
            // Exits mark the edges of the level, but may load late
            var needsExits = DateTime.UtcNow - _raidStart < TimeSpan.FromMinutes(1);
            var map = await LevelMap.Draw(world, location, needsExits, progress => _progress = progress, stop);
            if (map is not var (frame, changes, png))
            {
                return;
            }

            var query = string.Create(
                CultureInfo.InvariantCulture,
                $"location={Uri.EscapeDataString(location)}&width={frame.Width}&height={frame.Height}&minX={frame.MinX}&minZ={frame.MinZ}&sizeX={frame.SizeX}&sizeZ={frame.SizeZ}&turn={frame.Turn}&version={LevelMap.Version}"
            );
            foreach (var change in changes)
            {
                query += string.Create(CultureInfo.InvariantCulture, $"&change={change}");
            }

            var content = new ByteArrayContent(png);
            content.Headers.ContentType = new MediaTypeHeaderValue("image/png");
            using var response = await Send($"/webfleagame/map?{query}", content, stop);
            response.EnsureSuccessStatusCode();
            Plugin.Logger.LogInfo($"map of {location} drawn: {frame.Width}x{frame.Height}, {png.Length / 1024} KB");
        }
        catch (OperationCanceledException)
        {
            Plugin.Logger.LogInfo($"map of {location} not finished, it will be drawn in the next raid there");
        }
        catch (Exception exception)
        {
            _nextTry = DateTime.UtcNow.AddMinutes(1);
            Plugin.Logger.LogWarning($"map of {location} not drawn: {exception}");
        }
    }

    internal static async Task<HttpResponseMessage> Send(string path, HttpContent? content, CancellationToken stop)
    {
        var client = RequestHandler.HttpClient;
        using var request = client.CreateNewHttpRequest(HttpMethod.Post, path);
        request.Content = content ?? new ByteArrayContent([]);
        return await client.HttpClient.SendAsync(request, stop);
    }
}
