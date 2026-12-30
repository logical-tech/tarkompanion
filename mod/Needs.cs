using SPTarkov.DI.Annotations;
using SPTarkov.Server.Core.Extensions;
using SPTarkov.Server.Core.Helpers.Items;
using SPTarkov.Server.Core.Models.Common;
using SPTarkov.Server.Core.Models.Eft.Common;
using SPTarkov.Server.Core.Models.Eft.Common.Tables;
using SPTarkov.Server.Core.Models.Enums;
using SPTarkov.Server.Core.Models.Spt.Tables;
using SPTarkov.Server.Core.Services.Locales;

namespace Tarkompanion;

/// <summary>An item the next level of an area asks for. Locked when it asks for something else too, that is still missing.</summary>
public record AreaNeed(MongoId Tpl, int Count, bool FoundInRaid, int Area, int Level, bool Locked);

/// <summary>What a player has to put together now: for the quests they have accepted and for the next levels of the hideout</summary>
[Injectable]
public class NeedList(Actions actions, HideoutDesk hideout, TemplateTable templateTable, ItemHelper itemHelper, LocaleService localeService)
{
    /// <summary>Any of these items will do. Action is what to do with them: handover, leave, find or upgrade.</summary>
    private sealed record Need(string Id, string Kind, string Source, string Action, List<string> Tpls, int Count, bool FoundInRaid)
    {
        public int? Level { get; init; }
        public string? Trader { get; init; }
        public bool Locked { get; init; }
        public int MinDogtag { get; init; }
        public double MinDurability { get; init; }
        public int Have { get; set; }
    }

    private static readonly Dictionary<string, string> _actions = new()
    {
        ["HandoverItem"] = "handover",
        ["LeaveItemAtLocation"] = "leave",
        ["PlaceBeacon"] = "leave",
        ["FindItem"] = "find",
    };

    public object Read(MongoId profileId, string? language)
    {
        var pmc = actions.GetPmc(profileId);
        var locale = localeService.GetLocaleDb(language);
        var needs = GetQuestNeeds(pmc, locale).Concat(GetAreaNeeds(pmc, locale)).ToList();
        Share(pmc, needs);
        return needs.Select(need => new
            {
                need.Id,
                need.Kind,
                need.Source,
                need.Action,
                need.Tpls,
                need.Count,
                need.Have,
                Fir = need.FoundInRaid,
                need.Level,
                need.Trader,
                need.Locked,
                // Found only while its quest is active, never sold
                QuestItem = need.Tpls.All(tpl => GetProperties(tpl)?.QuestItem == true),
            })
            .ToList();
    }

    private TemplateItemProperties? GetProperties(string tpl)
    {
        return MongoId.IsValidMongoId(tpl) ? itemHelper.GetItem(new MongoId(tpl)).Value?.Properties : null;
    }

    private IEnumerable<Need> GetQuestNeeds(PmcData pmc, Dictionary<string, string> locale)
    {
        var repeated = (pmc.RepeatableQuests ?? []).SelectMany(group => group.ActiveQuests ?? []).ToList();
        foreach (var status in pmc.Quests ?? [])
        {
            if (status.Status != QuestStatusEnum.Started)
            {
                continue;
            }

            var quest = templateTable.Quests.GetValueOrDefault(status.QId) ?? repeated.FirstOrDefault(entry => entry.Id == status.QId);
            var conditions = quest?.Conditions?.AvailableForFinish ?? [];
            var done = status.CompletedConditions ?? [];
            var trader = quest is null ? null : locale.GetValueOrDefault($"{quest.TraderId} Nickname");
            var name = GetText(locale, $"{status.QId} name") ?? GetText(locale, quest?.Name ?? "") ?? "";
            if (name == "" && templateTable.Quests.ContainsKey(status.QId))
            {
                // One the game runs behind the scenes and never shows
                continue;
            }

            foreach (var condition in conditions)
            {
                if (!_actions.TryGetValue(condition.ConditionType ?? "", out var action) || done.Contains(condition.Id.ToString()))
                {
                    continue;
                }

                var targets = GetTargets(condition);
                // To find something and to hand it over are two steps for the same item
                if (
                    targets.Count == 0
                    || action == "find"
                        && conditions.Any(other => _actions.GetValueOrDefault(other.ConditionType ?? "") is "handover" or "leave" && GetTargets(other).Intersect(targets).Any())
                )
                {
                    continue;
                }

                var given = pmc.TaskConditionCounters?.GetValueOrDefault(condition.Id)?.Value ?? 0;
                var count = (int)(condition.Value ?? 1) - (action == "handover" ? given : 0);
                if (count > 0)
                {
                    yield return new Need(condition.Id.ToString(), "quest", name, action, targets, count, condition.OnlyFoundInRaid ?? false)
                    {
                        Trader = trader,
                        MinDogtag = condition.DogtagLevel ?? 0,
                        MinDurability = condition.MinDurability ?? 0,
                    };
                }
            }
        }
    }

    private static string? GetText(Dictionary<string, string> locale, string key)
    {
        return locale.GetValueOrDefault(key) is { Length: > 0 } text ? text : null;
    }

    internal static List<string> GetTargets(QuestCondition condition)
    {
        return condition.Target switch
        {
            { IsList: true, List: { } list } => list.Distinct().ToList(),
            { Item: { Length: > 0 } item } => [item],
            _ => [],
        };
    }

    private IEnumerable<Need> GetAreaNeeds(PmcData pmc, Dictionary<string, string> locale)
    {
        return hideout
            .GetItemNeeds(pmc)
            .Select(need => new Need($"{need.Area}/{need.Tpl}", "hideout", locale.GetValueOrDefault($"hideout_area_{need.Area}_name") ?? "", "upgrade", [need.Tpl.ToString()], need.Count, need.FoundInRaid)
            {
                Level = need.Level,
                Locked = need.Locked,
            });
    }

    /// <summary>Gives what the player has to one need after the other, so nothing counts twice. The choosy ones come first.</summary>
    private void Share(PmcData pmc, List<Need> needs)
    {
        var owned = GetOwned(pmc).ToLookup(item => item.Template.ToString());
        Dictionary<MongoId, int> left = [];
        foreach (
            var need in needs
                .OrderByDescending(need => need.MinDogtag > 0 || need.MinDurability > 0)
                .ThenByDescending(need => need.FoundInRaid)
                .ThenBy(need => need.Tpls.Count)
                .ThenBy(need => need.Locked)
                .ThenByDescending(need => need.Kind == "quest")
        )
        {
            // What was not found in raid is kept for those who do not ask for it
            foreach (var item in need.Tpls.SelectMany(tpl => owned[tpl]).OrderBy(item => item.Upd?.SpawnedInSession ?? false))
            {
                if (need.Have >= need.Count)
                {
                    break;
                }

                if (!IsGood(item, need))
                {
                    continue;
                }

                var there = left.TryGetValue(item.Id, out var rest) ? rest : (int)item.GetItemStackSize();
                var taken = Math.Min(there, need.Count - need.Have);
                left[item.Id] = there - taken;
                need.Have += taken;
            }
        }
    }

    private bool IsGood(Item item, Need need)
    {
        return IsGood(item, need.FoundInRaid, need.MinDogtag, need.Kind == "hideout" ? 0 : need.MinDurability) && (need.Kind != "hideout" || hideout.IsWhole(item));
    }

    /// <summary>Whether a trader takes this item for an objective that asks for its kind</summary>
    internal bool IsGood(Item item, QuestCondition condition)
    {
        return IsGood(item, condition.OnlyFoundInRaid ?? false, condition.DogtagLevel ?? 0, condition.MinDurability ?? 0);
    }

    private bool IsGood(Item item, bool foundInRaid, int minDogtag, double minDurability)
    {
        if (foundInRaid && item.Upd is not { SpawnedInSession: true } || (item.Upd?.Dogtag?.Level ?? 0) < minDogtag)
        {
            return false;
        }

        if (minDurability <= 0 || item.Upd?.Repairable?.Durability is not { } durability)
        {
            return true;
        }

        var most = GetProperties(item.Template.ToString())?.MaxDurability ?? 0;
        return most <= 0 || durability / most * 100 >= minDurability;
    }
    /// <summary>All that lies in a cell, in the stash or on the character. What is mounted on something cannot be handed over.</summary>
    internal static List<Item> GetOwned(PmcData pmc)
    {
        var inventory = pmc.Inventory!;
        var children = inventory.Items!.Where(item => item.ParentId is not null).ToLookup(item => item.ParentId!);
        var queue = new Queue<string>(
            new[] { inventory.Stash, inventory.Equipment, inventory.QuestRaidItems, inventory.QuestStashItems }.OfType<MongoId>().Select(id => id.ToString())
        );
        List<Item> found = [];
        while (queue.TryDequeue(out var parent))
        {
            foreach (var item in children[parent])
            {
                queue.Enqueue(item.Id.ToString());
                if (item.Location?.Value is ItemLocation)
                {
                    found.Add(item);
                }
            }
        }

        return found;
    }
}
