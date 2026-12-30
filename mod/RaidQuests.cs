using System.Collections.Concurrent;
using SPTarkov.DI.Annotations;
using SPTarkov.Server.Core.Models.Common;
using SPTarkov.Server.Core.Models.Eft.Common.Tables;
using SPTarkov.Server.Core.Models.Enums;
using SPTarkov.Server.Core.Models.Spt.Tables;
using SPTarkov.Server.Core.Servers;
using SPTarkov.Server.Core.Services.Locales;
using SPTarkov.Server.Core.Utils.Json;

namespace Tarkompanion;

/// <summary>What the game has to look for in its level: triggers with one of these names, and quest items with one of these templates</summary>
public record QuestTarget(string Id, List<string> Zones, List<string> Items);

public record QuestPoint(double X, double Y, double Z);

public record QuestPlace(string Id, List<QuestPoint> Points);

/// <summary>Where the targets are in the level of the raid, and which objectives are done by now</summary>
public record QuestReport(string Location, List<QuestPlace> Places, List<string> Done);

/// <summary>
///     Where to go for the quests a player has started. The database only names the places: where they are is known to the
///     level alone, so the mod in the game is asked to find them.
/// </summary>
[Injectable(InjectionType.Singleton)]
public class RaidQuests(SaveServer saveServer, TemplateTable templates, LocaleService localeService, MapStore maps, Atlas atlas)
{
    private const int MostPlaces = 1000;
    private const int MostPoints = 60;
    /// <summary>Marks the targets that are asked for the atlas, and belong to no objective of the player</summary>
    private const string ZoneMark = "zone:";
    /// <summary>What is done in a raid. The rest is done with the traders or in the hideout.</summary>
    private static readonly HashSet<string> _outdoors = ["CounterCreator", "FindItem", "LeaveItemAtLocation", "PlaceBeacon", "VisitPlace", "LocationTrigger", "SearchAndDestroy"];

    private readonly ConcurrentDictionary<MongoId, QuestReport> _reports = new();

    private sealed record Objective(Quest Quest, QuestCondition Condition, List<string> Zones, List<string> Items);

    /// <summary>
    ///     Quests of other maps too: their names are not found in this level, and nothing has to know which quest belongs to
    ///     which map
    /// </summary>
    public List<QuestTarget> GetTargets(MongoId profileId)
    {
        return GetObjectives(profileId)
            .Select(objective => new QuestTarget(objective.Condition.Id.ToString(), objective.Zones, objective.Items))
            .Concat(atlas.Zones.Select(zone => new QuestTarget(ZoneMark + zone, [zone], [])))
            .Take(MostPlaces)
            .ToList();
    }

    public bool Report(MongoId profileId, QuestReport? report)
    {
        if (
            report is not { Location.Length: > 0 and <= 60, Places.Count: <= MostPlaces, Done.Count: <= 5000 }
            || !report.Places.All(place =>
                place is { Id.Length: > 0 and <= 200, Points.Count: <= MostPoints }
                && place.Points.All(point => point is not null && double.IsFinite(point.X) && double.IsFinite(point.Y) && double.IsFinite(point.Z))
            )
        )
        {
            return false;
        }

        // Only the game of a PMC reports, so these are never the exits of a scav
        var position = maps.GetPosition(profileId);
        var known = atlas.Zones.ToHashSet(StringComparer.OrdinalIgnoreCase);
        var zones = report
            .Places.Where(place => place.Id.StartsWith(ZoneMark) && place.Points.Count > 0 && known.Contains(place.Id[ZoneMark.Length..]))
            .DistinctBy(place => place.Id)
            .ToDictionary(place => place.Id[ZoneMark.Length..], place => place.Points);
        atlas.Learn(report.Location, zones, position?.Location == report.Location ? position.Exits ?? [] : []);
        _reports[profileId] = report with { Places = report.Places.Where(place => !place.Id.StartsWith(ZoneMark)).ToList() };
        return true;
    }

    public void Leave(MongoId profileId)
    {
        _reports.TryRemove(profileId, out _);
    }

    /// <summary>The objectives still to do that have a place in the raid under way</summary>
    public object Read(MongoId profileId, string? language)
    {
        if (GetReport(profileId) is not { } report)
        {
            return Array.Empty<object>();
        }

        var places = report.Places.DistinctBy(place => place.Id).ToDictionary(place => place.Id, place => place.Points);
        var locale = localeService.GetLocaleDb(language);
        return GetOpen(profileId)
            .Select(objective => (Objective: objective, Points: places.GetValueOrDefault(objective.Condition.Id.ToString()) ?? []))
            .Where(entry => entry.Points.Count > 0)
            .Select(entry => Describe(entry.Objective, entry.Points, language, locale))
            .ToList();
    }

    /// <summary>What the game of this player said about the raid it is in</summary>
    private QuestReport? GetReport(MongoId profileId)
    {
        return maps.GetPosition(profileId) is { } position && _reports.TryGetValue(profileId, out var report) && report.Location == position.Location ? report : null;
    }

    /// <summary>All the maps, with how many quests there is something to do for on each</summary>
    public object GetAtlas(MongoId profileId)
    {
        // Asking for a level starts the reading of all of them
        var open = GetOpen(profileId);
        var places = atlas
            .Names.Select(name => new
            {
                Name = name,
                Map = maps.GetMap(name) ?? atlas.GetLevel(name)?.Sketch,
                Quests = open.Where(objective => FindPoints(objective, name).Count > 0 || IsPlaceless(objective, name)).Select(objective => objective.Quest.Id).Distinct().Count(),
            })
            // Those of the events cannot be played most of the time
            .Where(place => !place.Name.EndsWith("_event") || place.Quests > 0 || place.Map?.SavedAt > 0)
            .ToList();
        return new { Complete = atlas.IsComplete, Places = places };
    }

    /// <summary>One map as it is known outside a raid</summary>
    public object ReadPlace(MongoId profileId, string name, string? language)
    {
        var locale = localeService.GetLocaleDb(language);
        var open = GetOpen(profileId);
        var notes = atlas.GetNotes(name);
        return new
        {
            Name = name,
            Map = maps.GetMap(name) ?? atlas.GetLevel(name)?.Sketch,
            Complete = atlas.IsComplete,
            // Somebody has been there with a mod that looks for the places
            Explored = notes.Zones.Count > 0 || notes.Exits.Count > 0,
            notes.Exits,
            Objectives = open.Select(objective => (Objective: objective, Points: FindPoints(objective, name)))
                .Where(entry => entry.Points.Count > 0)
                .Select(entry => Describe(entry.Objective, entry.Points, language, locale))
                .ToList(),
            Placeless = open.Where(objective => FindPoints(objective, name).Count == 0 && IsPlaceless(objective, name))
                .Select(objective => Describe(objective, [], language, locale))
                .ToList(),
            // To tell which stops of a plan are done
            Open = open.Select(objective => objective.Condition.Id.ToString()).ToList(),
        };
    }

    private object Describe(Objective objective, List<QuestPoint> points, string? language, Dictionary<string, string> locale)
    {
        var id = objective.Condition.Id.ToString();
        return new
        {
            Id = id,
            // The steps of the story have no name
            Quest = GetText(objective.Quest, $"{objective.Quest.Id} name", language, locale),
            Text = GetText(objective.Quest, id, language, locale),
            IsItem = objective.Items.Count > 0,
            HasPlace = objective.Zones.Count > 0 || objective.Items.Count > 0,
            Points = points,
        };
    }

    private List<QuestPoint> FindPoints(Objective objective, string name)
    {
        var zones = atlas.GetNotes(name).Zones;
        var items = objective.Items.Count > 0 ? atlas.GetLevel(name)?.Items : null;
        return objective
            .Zones.SelectMany(zone => zones.GetValueOrDefault(zone) ?? [])
            .Concat(objective.Items.SelectMany(item => items?.GetValueOrDefault(item) ?? []))
            .Distinct()
            .Take(MostPoints)
            .ToList();
    }

    /// <summary>To do on this map, though nobody knows where: it can be anywhere, or no game has looked for it yet</summary>
    private bool IsPlaceless(Objective objective, string name)
    {
        if (!_outdoors.Contains(objective.Condition.ConditionType ?? ""))
        {
            return false;
        }

        var named = (objective.Condition.Counter?.Conditions ?? [])
            .Where(part => part.ConditionType == "Location")
            .SelectMany(part => List(part.Target))
            .Select(MapStore.GetName)
            .ToList();
        // A step may name its own maps, and otherwise follows its quest
        return (named.Count > 0 ? named.Contains(name) : atlas.FindName(objective.Quest.Location) == name)
            && !(objective.Zones.Count > 0 && atlas.Names.Any(other => other != name && objective.Zones.Any(atlas.GetNotes(other).Zones.ContainsKey)));
    }

    /// <summary>What is still to do and already shows up in the game</summary>
    private List<Objective> GetOpen(MongoId profileId)
    {
        var done = GetStarted(profileId).SelectMany(status => status.CompletedConditions ?? []).Concat(GetReport(profileId)?.Done ?? []).ToHashSet();
        return GetConditions(profileId)
            .Where(objective => !done.Contains(objective.Condition.Id.ToString()))
            // Like in the game, a step shows up only after those before it
            .Where(objective => (objective.Condition.VisibilityConditions ?? []).All(before => string.IsNullOrEmpty(before.Target) || done.Contains(before.Target)))
            .ToList();
    }
    private static string? GetText(Quest quest, string key, string? language, Dictionary<string, string> locale)
    {
        return new[] { language, "en" }
            .Select(name => name is null ? null : quest.Localization?.GetValueOrDefault(name)?.GetValueOrDefault(key))
            .Prepend(locale.GetValueOrDefault(key))
            .FirstOrDefault(text => !string.IsNullOrWhiteSpace(text));
    }

    private List<QuestStatus> GetStarted(MongoId profileId)
    {
        // Copied, since the game may be changing it
        return (saveServer.GetProfile(profileId).CharacterData?.PmcData?.Quests ?? []).ToList().Where(status => status.Status == QuestStatusEnum.Started).ToList();
    }

    private IEnumerable<Objective> GetObjectives(MongoId profileId)
    {
        return GetConditions(profileId).Where(objective => objective.Zones.Count > 0 || objective.Items.Count > 0);
    }

    /// <summary>Every step of the quests under way, also those with no place of their own</summary>
    private IEnumerable<Objective> GetConditions(MongoId profileId)
    {
        var repeated = (saveServer.GetProfile(profileId).CharacterData?.PmcData?.RepeatableQuests ?? []).SelectMany(group => group.ActiveQuests ?? []).ToList();
        var owned = (saveServer.GetProfile(profileId).CharacterData?.PmcData?.Inventory?.Items ?? []).ToList().Select(item => item.Template.ToString()).ToHashSet();
        foreach (var questId in GetStarted(profileId).Select(status => status.QId).Distinct())
        {
            var quest = templates.Quests.GetValueOrDefault(questId) ?? repeated.FirstOrDefault(entry => entry.Id == questId);
            // Some quests run behind the scenes and are never shown
            if (quest is null || quest.NotDisplayedQuest == true)
            {
                continue;
            }

            var conditions = quest.Conditions?.AvailableForFinish ?? [];
            // What is handed over was nearly always found first, and that step already says where
            var found = conditions.Where(condition => condition.ConditionType == "FindItem").SelectMany(condition => List(condition.Target)).ToHashSet();
            foreach (var condition in conditions)
            {
                var zones = GetZones(condition).Where(zone => zone.Length > 0).Distinct().ToList();
                var items = condition.ConditionType switch
                {
                    "FindItem" => List(condition.Target).Where(IsQuestItem).ToList(),
                    "HandoverItem" => List(condition.Target).Where(item => !found.Contains(item) && !owned.Contains(item) && IsQuestItem(item)).ToList(),
                    _ => [],
                };
                yield return new Objective(quest, condition, zones, items);
            }
        }
    }

    internal static IEnumerable<string> GetZones(QuestCondition condition)
    {
        var own = condition.ConditionType is "VisitPlace" or "LocationTrigger" or "SearchAndDestroy" ? List(condition.Target) : [];
        var counted = (condition.Counter?.Conditions ?? []).SelectMany(part =>
            part.ConditionType switch
            {
                "VisitPlace" or "LaunchFlare" => List(part.Target),
                "InZone" => part.Zones ?? [],
                _ => [],
            }
        );
        return own.Concat(condition.ZoneIds ?? []).Append(condition.ZoneId ?? "").Concat(counted);
    }

    private static List<string> List(ListOrT<string>? target)
    {
        return target switch
        {
            { IsList: true, List: { } list } => list,
            { Item: { } item } => [item],
            _ => [],
        };
    }

    /// <summary>Only these lie in a place of their own. Common loot can be anywhere.</summary>
    private bool IsQuestItem(string tpl)
    {
        return MongoId.IsValidMongoId(tpl) && templates.Items.TryGetValue(new MongoId(tpl), out var item) && item.Properties?.QuestItem == true;
    }
}
