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
public class RaidQuests(SaveServer saveServer, TemplateTable templates, LocaleService localeService, MapStore maps)
{
    private const int MostPlaces = 1000;
    private const int MostPoints = 60;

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
            .Take(MostPlaces)
            .ToList();
    }

    public bool Report(MongoId profileId, QuestReport? report)
    {
        if (
            report is not { Location.Length: > 0 and <= 60, Places.Count: <= MostPlaces, Done.Count: <= 5000 }
            || !report.Places.All(place =>
                place is { Id.Length: > 0 and <= 60, Points.Count: <= MostPoints }
                && place.Points.All(point => point is not null && double.IsFinite(point.X) && double.IsFinite(point.Y) && double.IsFinite(point.Z))
            )
        )
        {
            return false;
        }

        _reports[profileId] = report;
        return true;
    }

    public void Leave(MongoId profileId)
    {
        _reports.TryRemove(profileId, out _);
    }

    /// <summary>The objectives still to do that have a place in the raid under way</summary>
    public object Read(MongoId profileId, string? language)
    {
        if (maps.GetPosition(profileId) is not { } position || !_reports.TryGetValue(profileId, out var report) || report.Location != position.Location)
        {
            return Array.Empty<object>();
        }

        var places = report.Places.DistinctBy(place => place.Id).ToDictionary(place => place.Id, place => place.Points);
        var done = GetStarted(profileId).SelectMany(status => status.CompletedConditions ?? []).Concat(report.Done).ToHashSet();
        var locale = localeService.GetLocaleDb(language);
        return GetObjectives(profileId)
            .Where(objective => !done.Contains(objective.Condition.Id.ToString()))
            // Like in the game, a step shows up only after those before it
            .Where(objective => (objective.Condition.VisibilityConditions ?? []).All(before => string.IsNullOrEmpty(before.Target) || done.Contains(before.Target)))
            .Select(objective =>
            {
                var id = objective.Condition.Id.ToString();
                return new
                {
                    Id = id,
                    // The steps of the story have no name
                    Quest = GetText(objective.Quest, $"{objective.Quest.Id} name", language, locale),
                    Text = GetText(objective.Quest, id, language, locale),
                    IsItem = objective.Items.Count > 0,
                    Points = places.GetValueOrDefault(id) ?? [],
                };
            })
            .Where(objective => objective.Points.Count > 0)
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
        var repeated = (saveServer.GetProfile(profileId).CharacterData?.PmcData?.RepeatableQuests ?? []).SelectMany(group => group.ActiveQuests ?? []).ToList();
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
                    "HandoverItem" => List(condition.Target).Where(item => !found.Contains(item) && IsQuestItem(item)).ToList(),
                    _ => [],
                };
                if (zones.Count > 0 || items.Count > 0)
                {
                    yield return new Objective(quest, condition, zones, items);
                }
            }
        }
    }

    private static IEnumerable<string> GetZones(QuestCondition condition)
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
