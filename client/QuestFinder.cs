using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using EFT;
using EFT.Interactive;
using UnityEngine;

namespace Tarkompanion.Client;

/// <summary>
///     For one raid of a PMC: finds in the level what the server asks for, and tells it where it is. What names a place is
///     the id of a trigger, or the name of a zone of the bots.
/// </summary>
internal class QuestFinder(string location)
{
    /// <summary>As many as the server takes</summary>
    private const int MostPoints = 60;

    private static readonly TimeSpan _pace = TimeSpan.FromSeconds(3);
    /// <summary>A quest can start in the middle of a raid</summary>
    private static readonly TimeSpan _askPace = TimeSpan.FromSeconds(30);
    /// <summary>Told again even if nothing is new, in case the server was restarted</summary>
    private static readonly TimeSpan _repeat = TimeSpan.FromSeconds(30);
    /// <summary>Other mods may add their places late</summary>
    private static readonly TimeSpan _secondLook = TimeSpan.FromSeconds(15);
    private static readonly JsonSerializerOptions _json = new(JsonSerializerDefaults.Web);

    private record Target(string Id, List<string> Zones, List<string> Items);

    private record Answer(List<Target>? Targets);

    private record Point(float X, float Y, float Z);

    private record Place(string Id, List<Point> Points);

    private record Report(string Location, List<Place> Places, List<string> Done);

    private readonly DateTime _start = DateTime.UtcNow;
    private readonly HashSet<string> _searched = new(StringComparer.OrdinalIgnoreCase);
    private readonly Dictionary<string, List<Point>> _zones = new(StringComparer.OrdinalIgnoreCase);
    private List<Target> _targets = [];
    private DateTime _next;
    private DateTime _nextAsk;
    private DateTime _sentAt;
    private bool _lookedTwice;
    private string? _sent;
    private bool _hasFailed;

    /// <summary>To call often: it does something only when it is time, and never throws but to stop</summary>
    public async Task Look(GameWorld world, Player player, CancellationToken stop)
    {
        if (DateTime.UtcNow < _next)
        {
            return;
        }

        _next = DateTime.UtcNow + _pace;
        try
        {
            // Read before waiting for anything, after that the raid may be over
            var places = Find(world);
            var body = JsonSerializer.Serialize(new Report(location, places, GetDone(player)), _json);
            if (DateTime.UtcNow >= _nextAsk)
            {
                _nextAsk = DateTime.UtcNow + _askPace;
                using var response = await RaidWatch.Send("/webfleagame/quests", null, stop);
                if (response.StatusCode == HttpStatusCode.NotFound)
                {
                    // The mod on the server is older
                    _next = DateTime.MaxValue;
                    return;
                }

                response.EnsureSuccessStatusCode();
                _targets = JsonSerializer.Deserialize<Answer>(await response.Content.ReadAsStringAsync(stop), _json)?.Targets ?? [];
            }

            if (body == _sent && DateTime.UtcNow - _sentAt < _repeat)
            {
                return;
            }

            using var told = await RaidWatch.Send("/webfleagame/questplaces", new StringContent(body, Encoding.UTF8, "application/json"), stop);
            told.EnsureSuccessStatusCode();
            _sent = body;
            _sentAt = DateTime.UtcNow;
        }
        catch (OperationCanceledException) when (stop.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception exception)
        {
            _next = DateTime.UtcNow + _secondLook;
            if (!_hasFailed)
            {
                _hasFailed = true;
                Plugin.Logger.LogWarning($"quest places not told, will try again: {exception}");
            }
        }
    }

    private List<Place> Find(GameWorld world)
    {
        FindZones();
        var items = FindItems(world);
        return _targets
            .Select(target => new Place(
                target.Id,
                target
                    .Zones.SelectMany(zone => _zones.GetValueOrDefault(zone) ?? [])
                    .Concat(target.Items.SelectMany(item => items.GetValueOrDefault(item) ?? []))
                    .Distinct()
                    .Take(MostPoints)
                    .ToList()
            ))
            .Where(place => place.Points.Count > 0)
            .ToList();
    }

    /// <summary>Goes through the whole level, so only for names never looked for, and once more a little later</summary>
    private void FindZones()
    {
        var wanted = _targets.SelectMany(target => target.Zones).ToHashSet(StringComparer.OrdinalIgnoreCase);
        var isSecond = !_lookedTwice && _searched.Count > 0 && DateTime.UtcNow - _start > _secondLook;
        if (!isSecond && wanted.IsSubsetOf(_searched))
        {
            return;
        }

        _lookedTwice |= isSecond;
        _searched.UnionWith(wanted);
        wanted.ExceptWith(_zones.Keys);
        if (wanted.Count == 0)
        {
            return;
        }

        // Those switched off too: some wait for a step of the quest
        foreach (var trigger in UnityEngine.Object.FindObjectsOfType<TriggerWithId>(true))
        {
            if (trigger != null && trigger.Id is { Length: > 0 } id && wanted.Contains(id))
            {
                Add(_zones, id, GetMiddle(trigger));
            }
        }

        wanted.ExceptWith(_zones.Keys);
        if (wanted.Count > 0)
        {
            foreach (var zone in UnityEngine.Object.FindObjectsOfType<BotZone>(true))
            {
                if (zone != null && zone.NameZone is { Length: > 0 } name && wanted.Contains(name))
                {
                    Add(_zones, name, zone.transform.position);
                }
            }
        }

        Plugin.Logger.LogInfo($"quests: {_zones.Count} places found of the {_searched.Count} asked for, some belong to other maps");
    }

    /// <summary>Those lying in the level now. One that is picked up is not there any more.</summary>
    private Dictionary<string, List<Point>> FindItems(GameWorld world)
    {
        Dictionary<string, List<Point>> found = [];
        var wanted = _targets.SelectMany(target => target.Items).ToHashSet();
        if (wanted.Count == 0 || world.LootItems is not { } loot)
        {
            return found;
        }

        for (var index = 0; index < loot.Count; index++)
        {
            var item = loot.GetByIndex(index);
            if (item != null && item.TemplateId is { Length: > 0 } tpl && wanted.Contains(tpl))
            {
                Add(found, tpl, item.transform.position);
            }
        }

        return found;
    }

    /// <summary>The server learns what was done only when the raid ends</summary>
    private static List<string> GetDone(Player player)
    {
        List<string> done = [];
        if (player.Profile?.QuestsData is not { } quests)
        {
            return done;
        }

        foreach (var quest in quests)
        {
            if (quest is not { Status: EFT.Quests.EQuestStatus.Started } || quest.CompletedConditions is not { } conditions)
            {
                continue;
            }

            foreach (var condition in conditions)
            {
                done.Add(condition.ToString());
            }
        }

        // The order of a set is not a change
        done.Sort(StringComparer.Ordinal);
        return done;
    }

    private static void Add(Dictionary<string, List<Point>> found, string key, Vector3 place)
    {
        if (!found.TryGetValue(key, out var points))
        {
            found[key] = points = [];
        }

        // To the decimetre, so that an item settling on the ground is not news
        points.Add(new Point(MathF.Round(place.x, 1), MathF.Round(place.y, 1), MathF.Round(place.z, 1)));
    }

    /// <summary>A box may be far from the object it belongs to. One that is off has no bounds, but still knows its middle.</summary>
    private static Vector3 GetMiddle(TriggerWithId trigger)
    {
        var box = trigger.GetComponent<BoxCollider>();
        return box != null ? trigger.transform.TransformPoint(box.center) : trigger.transform.position;
    }
}
