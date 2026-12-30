using System.Text.RegularExpressions;
using SPTarkov.DI.Annotations;
using SPTarkov.Server.Core.Controllers;
using SPTarkov.Server.Core.Extensions;
using SPTarkov.Server.Core.Helpers.Commerce;
using SPTarkov.Server.Core.Helpers.Profile;
using SPTarkov.Server.Core.Helpers.Quest;
using SPTarkov.Server.Core.Models.Common;
using SPTarkov.Server.Core.Models.Eft.Common;
using SPTarkov.Server.Core.Models.Eft.Common.Request;
using SPTarkov.Server.Core.Models.Eft.Common.Tables;
using SPTarkov.Server.Core.Models.Eft.ItemEvent;
using SPTarkov.Server.Core.Models.Eft.Quests;
using SPTarkov.Server.Core.Models.Enums;
using SPTarkov.Server.Core.Models.Spt.Config;
using SPTarkov.Server.Core.Models.Spt.Tables;
using SPTarkov.Server.Core.Services.Image;
using SPTarkov.Server.Core.Services.Locales;
using SPTarkov.Server.Core.Utils;
using Path = System.IO.Path;

namespace Tarkompanion;

public record QuestRequest(string QuestId);

public record QuestsRequest(List<string>? QuestIds);

public record QuestGift(string Id, int Count);

/// <summary>Items for one objective of a quest</summary>
public record QuestGiveRequest(string QuestId, string ObjectiveId, List<QuestGift>? Items);

/// <summary>
///     The quests of the traders, seen and run from the web. SPT believes the game when it says that a quest is on offer,
///     that it is done or that an item is the right one, so all of it is checked here. The story is left out: it goes on by
///     itself and through dialogues that only the game has.
/// </summary>
[Injectable]
public partial class QuestDesk(
    Actions actions,
    QuestController controller,
    RepeatableQuestController repeatableController,
    QuestHelper questHelper,
    QuestAvailabilityHelper availability,
    MainStoryChapterHelper story,
    ProfileHelper profileHelper,
    RewardHelper rewardHelper,
    TemplateTable templateTable,
    TradersTable tradersTable,
    QuestConfig questConfig,
    ImageRouterService images,
    LocaleService localeService,
    TimeUtil timeUtil,
    NeedList needs,
    GameLink gameLink
)
{
    private const string Available = "available";
    private const string Waiting = "waiting";
    private const string Active = "active";
    private const string Ready = "ready";
    private const string Done = "done";
    private const string Failed = "failed";
    private const int MostWeapons = 4;
    private const int MostAtOnce = 100;

    /// <summary>Met only in a raid, where they talk to the player</summary>
    private static readonly HashSet<MongoId> _raidTraders = [Traders.LIGHTHOUSEKEEPER, Traders.BTR];

    /// <summary>A quest and where it stands. Group is the daily or weekly set it belongs to, Until when a wait ends.</summary>
    private sealed record Entry(Quest Quest, QuestStatus? Status, PmcDataRepeatableQuest? Group, string State, double Until = 0)
    {
        public bool IsOver => State is Done or Failed;
        public bool OnlyInGame => Quest.DialogueId is not null || _raidTraders.Contains(Quest.TraderId);
    }

    /// <summary>What a player has, read once for all the quests</summary>
    private sealed class Sight(PmcData pmc, long now)
    {
        public PmcData Pmc { get; } = pmc;
        public long Now { get; } = now;
        public Dictionary<MongoId, QuestStatus> Statuses { get; } = (pmc.Quests ?? []).DistinctBy(status => status.QId).ToDictionary(status => status.QId);
        public ILookup<string, Item> Owned { get; } = NeedList.GetOwned(pmc).ToLookup(item => item.Template.ToString());
        public ILookup<string, Item> Children { get; } = pmc.Inventory!.Items!.Where(item => item.ParentId is not null).ToLookup(item => item.ParentId!);
        public Dictionary<string, Item> Items { get; } = pmc.Inventory!.Items!.DistinctBy(item => item.Id).ToDictionary(item => item.Id.ToString());
    }

    // ---- Reading

    public Task<object> GetList(MongoId profileId, string? language, CancellationToken cancellationToken)
    {
        return actions.Alone(
            () =>
            {
                RenewRepeatables(profileId);
                var sight = Look(profileId);
                var locale = localeService.GetLocaleDb(language);
                var entries = GetEntries(sight).ToList();
                return new
                {
                    sight.Now,
                    Traders = entries
                        .Select(entry => entry.Quest.TraderId)
                        .Distinct()
                        .Select(id => DescribeTrader(sight.Pmc, id, locale))
                        .ToList(),
                    Quests = entries
                        .Select(entry => DescribeRow(sight, entry, language, locale))
                        // Some quests run behind the scenes and have nothing to show
                        .Where(row => row is not null)
                        .ToList(),
                };
            },
            cancellationToken
        );
    }

    public Task<object> GetQuest(MongoId profileId, MongoId questId, string? language, CancellationToken cancellationToken)
    {
        return actions.Alone(
            () =>
            {
                var sight = Look(profileId);
                var entry = GetEntries(sight, questId.ToString()).FirstOrDefault() ?? throw new RefusedException("quest_gone");
                return DescribeQuest(sight, entry, language, localeService.GetLocaleDb(language));
            },
            cancellationToken
        );
    }

    /// <summary>Path of a picture SPT has for the game, whatever its type</summary>
    public string? GetPicture(string kind, string name)
    {
        var key = kind switch
        {
            "quest" => $"/files/quest/icon/{name}",
            "trader" when MongoId.IsValidMongoId(name) && tradersTable.TryGetValue(new MongoId(name), out var trader) => trader.Base.Avatar ?? "",
            _ => "",
        };
        key = StripExtension(key).ToLowerInvariant();
        return key.Length > 0 && images.ExistsByKey(key) && Path.GetFullPath(images.GetByKey(key)) is var path && File.Exists(path) ? path : null;
    }

    private static string StripExtension(string path)
    {
        var dot = path.LastIndexOf('.');
        return dot > path.LastIndexOf('/') ? path[..dot] : path;
    }

    private Sight Look(MongoId profileId)
    {
        return new Sight(actions.GetPmc(profileId), timeUtil.GetTimeStamp());
    }

    /// <summary>The game asks for new daily quests when the old ones end. While it is closed nobody does.</summary>
    private void RenewRepeatables(MongoId profileId)
    {
        var groups = actions.GetPmc(profileId).RepeatableQuests;
        if (!actions.IsPlaying(profileId) && groups is not null && groups.Any(group => group.EndTime <= timeUtil.GetTimeStamp()))
        {
            repeatableController.GetClientRepeatableQuests(profileId);
        }
    }

    /// <summary>All the quests to show, or only the one with this id</summary>
    private IEnumerable<Entry> GetEntries(Sight sight, string? only = null)
    {
        IEnumerable<Quest> quests = templateTable.Quests.Values;
        if (only is not null)
        {
            quests = MongoId.IsValidMongoId(only) && templateTable.Quests.TryGetValue(new MongoId(only), out var one) ? [one] : [];
        }

        foreach (var quest in quests)
        {
            if (
                quest.IsStoryQuest != true
                && quest.NotDisplayedQuest != true
                && !questConfig.ProfileOnlyQuests.ContainsKey(quest.Id)
                && !questConfig.RetiredQuests.Contains(quest.Id)
                && availability.ShowEventQuestToPlayer(quest.Id)
                && GetEntry(sight, quest) is { } entry
            )
            {
                yield return entry;
            }
        }

        foreach (var group in sight.Pmc.RepeatableQuests ?? [])
        {
            var isOver = group.EndTime <= sight.Now;
            foreach (var quest in group.ActiveQuests ?? [])
            {
                if (only is not null && quest.Id.ToString() != only)
                {
                    continue;
                }

                var status = sight.Statuses.GetValueOrDefault(quest.Id);
                var state = status is null ? Available : GetState(sight, quest, status);
                // Of an ended set only what is already done can still be handed in
                if (!isOver || state is Ready or Done)
                {
                    yield return new Entry(quest, status, group, state);
                }
            }
        }
    }

    private Entry? GetEntry(Sight sight, Quest quest)
    {
        var status = sight.Statuses.GetValueOrDefault(quest.Id);
        if (status is { Status: QuestStatusEnum.AvailableAfter })
        {
            return status.AvailableAfter > sight.Now
                ? new Entry(quest, status, null, Waiting, status.AvailableAfter.Value)
                : new Entry(quest, status, null, Available);
        }

        if (status is not null && status.Status is not (QuestStatusEnum.Locked or QuestStatusEnum.AvailableForStart))
        {
            return new Entry(quest, status, null, GetState(sight, quest, status));
        }

        if (!IsOnOffer(sight.Pmc, quest))
        {
            return null;
        }

        var until = GetUnlockTime(sight, quest);
        return new Entry(quest, status, null, until > sight.Now ? Waiting : Available, until);
    }

    private string GetState(Sight sight, Quest quest, QuestStatus status)
    {
        return status.Status switch
        {
            QuestStatusEnum.Started => IsReady(sight, quest, status) ? Ready : Active,
            QuestStatusEnum.AvailableForFinish => Ready,
            QuestStatusEnum.Success => Done,
            QuestStatusEnum.Locked or QuestStatusEnum.AvailableForStart => Available,
            _ => Failed,
        };
    }

    /// <summary>The rules of SPT for the list it gives the game. Asking SPT itself would start parts of the story.</summary>
    private bool IsOnOffer(PmcData pmc, Quest quest)
    {
        var info = pmc.Info!;
        var trader = pmc.TradersInfo?.GetValueOrDefault(quest.TraderId);
        if (
            trader is null
            || trader.Unlocked == false
            || trader.Disabled == true
            || quest.TierAccessory > 1 && (trader.LoyaltyLevel ?? 1) < quest.TierAccessory
            || availability.QuestIsForOtherSide(info.Side, quest.Id)
            || availability.QuestIsProfileBlacklisted(info.GameVersion, quest.Id)
            || !availability.QuestIsProfileWhitelisted(info.GameVersion, quest.Id)
            || questConfig.WithheldQuests.Contains(quest.Id)
            // SPT starts these by itself
            || questConfig.StartedWithQuests.ContainsKey(quest.Id)
            || questConfig.StartedOnUnlockQuests.Contains(quest.Id)
            || quest.AutoStartConditionsMet(pmc)
            || !availability.PlayerLevelFulfillsQuestRequirement(quest, info.Level ?? 1)
            || !story.HiddenGateMet(quest.Id, pmc)
            || !quest.CompletableItemRequirementsMet(pmc)
            || !story.GlobalVariableRequirementsMet(quest, pmc)
            || !quest.PrestigeLevelRequirementsMet(pmc)
        )
        {
            return false;
        }

        return (quest.Conditions?.AvailableForStart ?? []).All(condition =>
            condition.ConditionType switch
            {
                "Quest" => IsQuestConditionMet(pmc, quest, condition),
                "TraderLoyalty" => KnowsTrader(pmc, condition) && availability.TraderLoyaltyLevelRequirementCheck(condition, pmc),
                "TraderStanding" => KnowsTrader(pmc, condition) && availability.TraderStandingRequirementCheck(condition, pmc),
                _ => true,
            }
        );
    }

    private static bool KnowsTrader(PmcData pmc, QuestCondition condition)
    {
        return NeedList.GetTargets(condition).FirstOrDefault() is { } id && MongoId.IsValidMongoId(id) && pmc.TradersInfo!.ContainsKey(new MongoId(id));
    }

    private static QuestStatus? GetPrevious(PmcData pmc, QuestCondition condition)
    {
        var targets = NeedList.GetTargets(condition);
        return pmc.Quests?.FirstOrDefault(status => targets.Contains(status.QId.ToString()));
    }

    private static bool IsQuestConditionMet(PmcData pmc, Quest quest, QuestCondition condition)
    {
        if (GetPrevious(pmc, condition) is not { } previous)
        {
            return false;
        }

        // What opened when another quest was accepted stays on offer after that one is done
        return condition.Status?.Contains(previous.Status) == true
            || previous.Status is QuestStatusEnum.AvailableForFinish or QuestStatusEnum.Success
                && condition.Status?.Contains(QuestStatusEnum.Started) == true
                && pmc.GetQuestStatus(quest.Id) == QuestStatusEnum.AvailableForStart;
    }

    private static double GetUnlockTime(Sight sight, Quest quest)
    {
        return (quest.Conditions?.AvailableForStart ?? [])
            .Where(condition => condition is { ConditionType: "Quest", AvailableAfter: > 0 })
            .Select(condition => GetPrevious(sight.Pmc, condition) is { } previous ? (previous.StatusTimers?.GetValueOrDefault(previous.Status) ?? 0) + condition.AvailableAfter!.Value : 0)
            .DefaultIfEmpty(0)
            .Max();
    }

    // ---- Objectives

    private static List<QuestCondition> GetObjectives(Quest quest)
    {
        return (quest.Conditions?.AvailableForFinish ?? []).OrderBy(condition => condition.Index ?? 0).ToList();
    }

    private bool IsReady(Sight sight, Quest quest, QuestStatus status)
    {
        var objectives = GetObjectives(quest).Where(condition => !condition.IsOptional()).ToList();
        return objectives.Count > 0 && objectives.All(condition => IsMet(sight, quest, status, condition));
    }

    private bool IsMet(Sight sight, Quest quest, QuestStatus status, QuestCondition condition)
    {
        if (status.Status is QuestStatusEnum.AvailableForFinish or QuestStatusEnum.Success || status.CompletedConditions?.Contains(condition.Id.ToString()) == true)
        {
            return true;
        }

        var wanted = condition.Value ?? 1;
        if (condition.ConditionType is "CounterCreator" or "HandoverItem" or "WeaponAssembly" or "SellItemToTrader")
        {
            return GetCounter(sight.Pmc, condition) >= wanted;
        }

        var target = NeedList.GetTargets(condition).FirstOrDefault();
        return condition.ConditionType switch
        {
            // The item is gone once it was handed over
            "FindItem" => GetGiving(quest, condition).Any(giving => IsMet(sight, quest, status, giving))
                || condition.CountInRaid != true && GetFitting(sight, condition).Sum(item => item.GetItemStackSize()) >= wanted,
            "TraderLoyalty" => KnowsTrader(sight.Pmc, condition) && availability.TraderLoyaltyLevelRequirementCheck(condition, sight.Pmc),
            "TraderStanding" => KnowsTrader(sight.Pmc, condition) && availability.TraderStandingRequirementCheck(condition, sight.Pmc),
            "Quest" => GetPrevious(sight.Pmc, condition) is { } previous && condition.Status?.Contains(previous.Status) == true,
            "CompletableItem" => target is not null && MongoId.IsValidMongoId(target) && sight.Pmc.CompletableItems?.GetValueOrDefault(new MongoId(target)) == true,
            "Level" or "Skill" or "HideoutArea" or "GlobalVariableValue" => Compare(GetAmount(sight.Pmc, condition), condition.CompareMethod, wanted),
            _ => false,
        };
    }

    private static bool Compare(double current, string? method, double wanted)
    {
        return method switch
        {
            "==" or "=" => Math.Abs(current - wanted) < 0.001,
            ">" => current > wanted,
            "<" => current < wanted,
            "<=" => current <= wanted,
            "!=" => Math.Abs(current - wanted) >= 0.001,
            _ => current >= wanted,
        };
    }

    private static int GetCounter(PmcData pmc, QuestCondition condition)
    {
        return pmc.TaskConditionCounters?.GetValueOrDefault(condition.Id)?.Value ?? 0;
    }

    /// <summary>How far an objective is, in the unit of its value</summary>
    private double GetAmount(PmcData pmc, QuestCondition condition)
    {
        var target = NeedList.GetTargets(condition).FirstOrDefault() ?? "";
        return condition.ConditionType switch
        {
            "Level" => pmc.Info?.Level ?? 1,
            "Skill" => Math.Floor((pmc.Skills?.Common?.FirstOrDefault(skill => skill.Id.ToString() == target)?.Progress ?? 0) / 100),
            "HideoutArea" => pmc.Hideout?.Areas?.FirstOrDefault(area => area.Type == condition.AreaType)?.Level ?? 0,
            "GlobalVariableValue" => MongoId.IsValidMongoId(target) ? story.GetVariableValue(pmc, new MongoId(target)) : 0,
            "TraderLoyalty" => KnowsTrader(pmc, condition) ? pmc.TradersInfo![new MongoId(target)].LoyaltyLevel ?? 1 : 0,
            "TraderStanding" => KnowsTrader(pmc, condition) ? pmc.TradersInfo![new MongoId(target)].Standing ?? 0 : 0,
            _ => GetCounter(pmc, condition),
        };
    }

    /// <summary>The objectives that take the items this one asks to find</summary>
    private static IEnumerable<QuestCondition> GetGiving(Quest quest, QuestCondition finding)
    {
        var targets = NeedList.GetTargets(finding);
        return (quest.Conditions?.AvailableForFinish ?? []).Where(other => other.ConditionType == "HandoverItem" && NeedList.GetTargets(other).Intersect(targets).Any());
    }

    /// <summary>Like in the game, a step shows up only after those before it</summary>
    private bool IsVisible(Sight sight, Quest quest, QuestStatus? status, QuestCondition condition)
    {
        return (condition.VisibilityConditions ?? []).All(before =>
            string.IsNullOrEmpty(before.Target)
            || (quest.Conditions?.AvailableForFinish ?? []).FirstOrDefault(other => other.Id.ToString() == before.Target) is not { } step
            || status is not null && IsMet(sight, quest, status, step)
        );
    }

    /// <summary>What the player has of the kind an objective asks for</summary>
    private IEnumerable<Item> GetFitting(Sight sight, QuestCondition condition)
    {
        return NeedList.GetTargets(condition).SelectMany(tpl => sight.Owned[tpl]).Where(item => needs.IsGood(item, condition));
    }

    /// <summary>What can be handed over now. The best to part with comes first.</summary>
    private List<Item> GetGifts(Sight sight, QuestCondition condition)
    {
        return GetFitting(sight, condition)
            .Where(item => !IsKept(sight, item) && !HoldsItems(sight, item))
            .OrderBy(item => item.Upd?.SpawnedInSession ?? false)
            .ThenBy(item => sight.Children[item.Id.ToString()].Count())
            .ThenBy(item => item.GetItemStackSize())
            .ToList();
    }

    /// <summary>Locked or pinned by the player, or lying in something that is locked</summary>
    private static bool IsKept(Sight sight, Item item)
    {
        if (item.Upd?.PinLockState is PinLockState.Locked or PinLockState.Pinned)
        {
            return true;
        }

        for (var depth = 0; depth < 64 && item.ParentId is not null && sight.Items.TryGetValue(item.ParentId, out var parent); depth++)
        {
            if (parent.Upd?.PinLockState == PinLockState.Locked)
            {
                return true;
            }

            item = parent;
        }

        return false;
    }

    /// <summary>Items lying inside would go away with it</summary>
    private static bool HoldsItems(Sight sight, Item item)
    {
        return sight.Children[item.Id.ToString()].Any(child => child.Location?.Value is ItemLocation || HoldsItems(sight, child));
    }

    private bool CanGive(Sight sight, Entry entry, QuestCondition condition)
    {
        return entry is { State: Active, OnlyInGame: false, Status: { } status }
            && condition is { ConditionType: "HandoverItem", Target.IsList: true }
            && !IsMet(sight, entry.Quest, status, condition)
            && IsVisible(sight, entry.Quest, status, condition);
    }

    // ---- Describing

    private object DescribeTrader(PmcData pmc, MongoId id, Dictionary<string, string> locale)
    {
        var info = pmc.TradersInfo?.GetValueOrDefault(id);
        return new
        {
            Id = id.ToString(),
            Name = Find(locale, $"{id} Nickname") ?? (tradersTable.TryGetValue(id, out var trader) ? trader.Base.Nickname : null) ?? id.ToString(),
            Level = info?.LoyaltyLevel ?? 1,
            Standing = info?.Standing ?? 0,
            OnlyInRaid = _raidTraders.Contains(id),
        };
    }

    private object? DescribeRow(Sight sight, Entry entry, string? language, Dictionary<string, string> locale)
    {
        if (GetName(entry.Quest, language, locale) is not { } name)
        {
            return null;
        }

        var quest = entry.Quest;
        var steps = GetObjectives(quest).Where(condition => !condition.IsOptional()).ToList();
        return new
        {
            Id = quest.Id.ToString(),
            Name = name,
            Trader = quest.TraderId.ToString(),
            Group = entry.Group?.Name,
            Ends = entry.Group?.EndTime ?? 0,
            Type = quest.Type.ToString(),
            Location = GetLocation(quest, locale),
            entry.State,
            entry.Until,
            entry.OnlyInGame,
            CanRestart = CanRestart(sight.Pmc, entry),
            Steps = steps.Count,
            Done = entry.State is Ready or Done ? steps.Count
                : entry.Status is { } status && entry.State == Active ? steps.Count(condition => IsMet(sight, quest, status, condition))
                : 0,
            // Completing it gives up others, so it has to be chosen
            Exclusive = entry.State == Ready && GetClosed(sight.Pmc, quest).Any(),
            CanGive = entry.State == Active && GetObjectives(quest).Any(condition => CanGive(sight, entry, condition) && GetGifts(sight, condition).Count > 0),
        };
    }

    private object DescribeQuest(Sight sight, Entry entry, string? language, Dictionary<string, string> locale)
    {
        var quest = entry.Quest;
        var status = entry.Status;
        var isStarted = entry.State is Active or Ready or Done;
        var objectives = GetObjectives(quest);
        var visible = objectives.Where(condition => entry.IsOver || IsVisible(sight, quest, isStarted ? status : null, condition)).ToList();
        return new
        {
            Id = quest.Id.ToString(),
            Name = GetName(quest, language, locale) ?? "",
            Trader = quest.TraderId.ToString(),
            Type = quest.Type.ToString(),
            TypeName = Find(locale, $"QuestType{quest.Type}"),
            Group = entry.Group?.Name,
            Ends = entry.Group?.EndTime ?? 0,
            Location = GetLocation(quest, locale),
            Picture = StripExtension(quest.Image ?? "").Split('/').Last(),
            entry.State,
            entry.Until,
            entry.OnlyInGame,
            CanRestart = CanRestart(sight.Pmc, entry),
            Description = GetText(quest, quest.Description, language, locale) ?? "",
            // The words the trader ends with
            Ending = entry.State switch
            {
                Done => GetText(quest, quest.SuccessMessageText, language, locale),
                Failed => GetText(quest, quest.FailMessageText, language, locale),
                _ => null,
            },
            Objectives = visible.Select(condition => DescribeObjective(sight, entry, isStarted, condition, language, locale)).ToList(),
            // Steps that show up later
            Hidden = objectives.Count - visible.Count,
            Fails = (quest.Conditions?.Fail ?? [])
                .Select(condition => GetText(quest, condition.Id.ToString(), language, locale))
                .Where(text => text is not null)
                .Distinct()
                .ToList(),
            Closes = entry.IsOver ? [] : GetClosed(sight.Pmc, quest).Select(other => GetName(other, language, locale)).Where(name => name is not null).Distinct().ToList(),
            Start = DescribeRewards(sight.Pmc, quest, "Started", language, locale),
            Rewards = DescribeRewards(sight.Pmc, quest, "Success", language, locale),
            Change = DescribeChange(sight.Pmc, entry),
        };
    }

    private object DescribeObjective(Sight sight, Entry entry, bool isStarted, QuestCondition condition, string? language, Dictionary<string, string> locale)
    {
        var isMet = entry.State == Done || isStarted && IsMet(sight, entry.Quest, entry.Status!, condition);
        var wanted = condition.Value ?? 1;
        var canGive = CanGive(sight, entry, condition);
        var targets = condition.ConditionType is "HandoverItem" or "FindItem" or "LeaveItemAtLocation" or "PlaceBeacon" or "WeaponAssembly" or "SellItemToTrader"
            ? NeedList.GetTargets(condition)
            : [];
        return new
        {
            Id = condition.Id.ToString(),
            Kind = condition.ConditionType,
            Text = GetText(entry.Quest, condition.Id.ToString(), language, locale) ?? Compose(entry.Quest, condition, language, locale),
            Tpls = targets,
            Wanted = wanted,
            Now = isMet ? wanted : isStarted ? Math.Min(wanted, GetAmount(sight.Pmc, condition)) : 0,
            Done = isMet,
            Optional = condition.IsOptional(),
            Fir = condition.OnlyFoundInRaid ?? false,
            MinDurability = condition.MinDurability ?? 0,
            DogtagLevel = condition.DogtagLevel ?? 0,
            CanGive = canGive,
            Gifts = canGive
                ? GetGifts(sight, condition)
                    .Select(item => new
                    {
                        Id = item.Id.ToString(),
                        Tpl = item.Template.ToString(),
                        Count = (int)item.GetItemStackSize(),
                        Fir = item.Upd?.SpawnedInSession ?? false,
                        // Mounted parts go with it
                        Parts = CountParts(sight, item),
                        Durability = item.Upd?.Repairable?.Durability,
                    })
                    .ToList()
                : [],
        };
    }

    private static int CountParts(Sight sight, Item item)
    {
        return sight.Children[item.Id.ToString()].Sum(child => 1 + CountParts(sight, child));
    }

    /// <summary>Quests that fail when this one is completed</summary>
    private IEnumerable<Quest> GetClosed(PmcData pmc, Quest quest)
    {
        var id = quest.Id.ToString();
        return templateTable.Quests.Values.Where(other =>
            other.NotDisplayedQuest != true
            && (other.Conditions?.Fail ?? []).Any(condition =>
                condition.ConditionType == "Quest" && condition.Status?.Contains(QuestStatusEnum.Success) == true && NeedList.GetTargets(condition).Contains(id)
            )
            && pmc.GetQuestStatus(other.Id) is not (QuestStatusEnum.Success or QuestStatusEnum.Fail)
        );
    }

    private static string? Find(Dictionary<string, string> locale, string key)
    {
        return locale.GetValueOrDefault(key) is { } text && !string.IsNullOrWhiteSpace(text) ? text : null;
    }

    private static string? GetText(Quest quest, string? key, string? language, Dictionary<string, string> locale)
    {
        if (string.IsNullOrEmpty(key))
        {
            return null;
        }

        var text = new[] { language, "en" }
            .Select(name => name is null ? null : quest.Localization?.GetValueOrDefault(name)?.GetValueOrDefault(key))
            .Prepend(locale.GetValueOrDefault(key))
            .FirstOrDefault(text => !string.IsNullOrWhiteSpace(text));
        return text is null ? null : Markup().Replace(text, "").Trim();
    }

    /// <summary>Colours and sizes the game writes in its texts</summary>
    [GeneratedRegex(@"</?(color|size|b|i|u|align|link|sprite|br)\b[^>]*>", RegexOptions.IgnoreCase)]
    private static partial Regex Markup();

    /// <summary>Daily quests have no name of their own: the kind of work is told instead</summary>
    private static string? GetName(Quest quest, string? language, Dictionary<string, string> locale)
    {
        return GetText(quest, $"{quest.Id} name", language, locale)
            ?? GetText(quest, quest.Name, language, locale)
            ?? (quest is RepeatableQuest ? Find(locale, $"QuestType{quest.Type}") ?? quest.Type.ToString() : null);
    }

    private static string? GetLocation(Quest quest, Dictionary<string, string> locale)
    {
        return MongoId.IsValidMongoId(quest.Location) ? Find(locale, $"{quest.Location} Name") : null;
    }

    /// <summary>The game writes the objectives of daily quests from their rules, with these pieces of text</summary>
    private string? Compose(Quest quest, QuestCondition condition, string? language, Dictionary<string, string> locale)
    {
        string Name(string id)
        {
            return Find(locale, $"{id} Name") ?? Find(locale, id) ?? id;
        }

        string Say(string key, string otherwise = "")
        {
            return Find(locale, $"QuestCondition/{key}") is null ? otherwise : locale[$"QuestCondition/{key}"];
        }

        string List(IEnumerable<string> names)
        {
            var all = names.Distinct().ToList();
            return string.Join(", ", all.Take(MostWeapons)) + (all.Count > MostWeapons ? "…" : "");
        }

        var targets = NeedList.GetTargets(condition);
        switch (condition.ConditionType)
        {
            case "HandoverItem" when targets.Count > 0:
                return Say("HandoverItem", "{item}")
                    .Replace("{onlyfoundinraid}", condition.OnlyFoundInRaid == true ? Say("HandoverItem/OnlyFoundInRaid") : "")
                    .Replace("{item}", List(targets.Select(Name)))
                    .Replace("{durabilitystrict}", "")
                    .Replace("{durability}", condition.MinDurability > 0 ? string.Format(Say("HandoverItem/Durability"), condition.MinDurability, condition.MaxDurability ?? 100) : "")
                    .Replace(" :", ":");
            case "CounterCreator":
                break;
            case "Quest":
                return targets.Select(id => MongoId.IsValidMongoId(id) ? templateTable.Quests.GetValueOrDefault(new MongoId(id)) : null)
                    .Select(other => other is null ? null : GetName(other, language, locale))
                    .FirstOrDefault(name => name is not null);
            default:
                return targets.Count > 0 && condition.ConditionType is "FindItem" or "LeaveItemAtLocation" ? List(targets.Select(Name)) : null;
        }

        var parts = condition.Counter?.Conditions ?? [];
        var places = parts.Where(part => part.ConditionType == "Location").SelectMany(part => Targets(part)).Select(Name).ToList();
        var place = places.Count > 0 ? List(places) : null;
        if (parts.FirstOrDefault(part => part.ConditionType == "Kills") is not { } kill)
        {
            var exit = parts.FirstOrDefault(part => part.ConditionType == "ExitName")?.ExitName;
            return Say("SurviveOnLocation", "{location}{exitName}")
                .Replace("{location}", place is null ? Say("SurviveOnLocation/Any") : $"{Say("SurviveOnLocation/Location")} {place}".Trim())
                .Replace("{exitName}", string.IsNullOrEmpty(exit) ? "" : Say("SurviveOnLocation/ExitName", " ({0})").Replace("{0}", Name(exit)));
        }

        var roles = List((kill.SavageRole ?? []).Select(role => Say($"Elimination/Kill/BotRole/{role}", role).ReplaceLineEndings(" ")));
        var body = List((kill.BodyPart ?? []).Select(part => Say($"Elimination/Kill/BodyPart/{part}", part)));
        var weapons = List((kill.Weapon ?? []).Select(Name));
        // Written once as AnyPmc and once as AnyPMC
        var victim = Targets(kill).FirstOrDefault() switch
        {
            "AnyPmc" => "AnyPMC",
            { } name => name,
            _ => "Any",
        };
        var sentence = Say("Elimination/Kill", " {target}{botrole}{bodypart}{distance}{weapon}")
            .Replace("{target}", roles.Length > 0 ? "" : Say($"Elimination/Kill/Target/{victim}", victim))
            .Replace("{botrole}", roles.Length > 0 ? Say("Elimination/Kill/BotRole", "{0}").Replace("{0}", roles) : "")
            .Replace("{bodypart}", body.Length > 0 ? Say("Elimination/Kill/BodyPart", " ({0})").Replace("{0}", body) : "")
            .Replace("{distance}", kill.Distance is { Value: > 0 } distance ? Say("Elimination/Kill/Distance", " {0} {1}m").Replace("{0}", distance.CompareMethod).Replace("{1}", $"{distance.Value}") : "")
            .Replace("{weapontype}", "")
            .Replace("{weapon}", weapons.Length > 0 ? Say("Elimination/Kill/Weapon", " ({0})").Replace("{0}", weapons) : "")
            .Replace("{onesession}", condition.OneSessionOnly == true ? Say("Elimination/Kill/OneSession") : "");
        return Say("Elimination", "{kill}")
            .Replace("{kill}", sentence)
            .Replace("{zone}", place is null ? "" : $" ({place})")
            .Replace("{enemyPreset}", "")
            .Replace("{playerPreset}", "")
            .Replace("{resetOnSessionEnd}", "");

        static List<string> Targets(QuestConditionCounterCondition part)
        {
            return part.Target switch
            {
                { IsList: true, List: { } list } => list,
                { Item: { } item } => [item],
                _ => [],
            };
        }
    }

    private List<object> DescribeRewards(PmcData pmc, Quest quest, string when, string? language, Dictionary<string, string> locale)
    {
        var bonus = when == "Success" ? GetMoneyBonus(pmc) : 0;
        return (quest.Rewards?.GetValueOrDefault(when) ?? [])
            .Where(reward => reward.IsHidden != true && rewardHelper.RewardIsForGameEdition(reward, pmc.Info?.GameVersion ?? ""))
            .OrderBy(reward => reward.Index ?? 0)
            .Select(reward => DescribeReward(reward, bonus, locale))
            .OfType<object>()
            .ToList();
    }

    /// <summary>The intelligence centre raises the money traders pay, in percent</summary>
    private static double GetMoneyBonus(PmcData pmc)
    {
        var percent = (pmc.Bonuses ?? []).Where(bonus => bonus.Type == BonusType.QuestMoneyReward).Sum(bonus => bonus.Value ?? 0);
        return percent <= 0 ? 0 : percent * (1 + (pmc.GetSkillFromProfile(SkillTypes.HideoutManagement)?.Progress ?? 0) / 10000);
    }

    private static object? DescribeReward(Reward reward, double bonus, Dictionary<string, string> locale)
    {
        var target = reward.Target ?? "";
        var root = reward.Items?.FirstOrDefault(item => item.Id.ToString() == target) ?? reward.Items?.FirstOrDefault();
        var tpl = root?.Template.ToString();
        var value = reward.Value ?? 0;
        var isKnown = reward.Unknown != true;

        object Make(string kind, string? name = null, double amount = 0, string? item = null, int level = 0, string? trader = null, int? area = null)
        {
            return new
            {
                Kind = kind,
                Name = isKnown ? name : null,
                Value = amount,
                Tpl = isKnown ? item : null,
                Level = level,
                Trader = trader,
                Area = area,
                Fir = reward.FindInRaid ?? false,
                Unknown = !isKnown,
            };
        }

        switch (reward.Type)
        {
            case RewardType.Experience:
                return Make("experience", amount: value);
            case RewardType.TraderStanding:
                return Make("standing", Find(locale, $"{target} Nickname"), value, trader: target);
            case RewardType.Item when tpl is not null:
                var isMoney = Money.GetMoneyTpls().Any(money => money.ToString() == tpl);
                return Make("item", amount: isMoney ? Math.Floor(value * (1 + bonus / 100)) : Math.Max(1, value), item: tpl);
            case RewardType.AssortmentUnlock when tpl is not null:
                return Make("offer", item: tpl, level: reward.LoyaltyLevel ?? 1, trader: reward.TraderId?.String);
            case RewardType.ProductionScheme when tpl is not null:
                return Make("recipe", Find(locale, $"hideout_area_{reward.TraderId?.Int}_name"), item: tpl, level: reward.LoyaltyLevel ?? 1, area: reward.TraderId?.Int);
            case RewardType.Skill:
                return Make("skill", Find(locale, target) ?? target, value / 100);
            case RewardType.Achievement:
                return Make("achievement", Find(locale, $"{target} name"));
            case RewardType.CustomizationDirect:
                return Make("look", Find(locale, $"{target} Name"));
            case RewardType.TraderUnlock:
                return Make("trader", Find(locale, $"{target} Nickname"), trader: target);
            case RewardType.LocationUnlock:
                return Make("location", Find(locale, $"{target} Name") ?? Find(locale, target));
            case RewardType.StashRows:
                return Make("stash", amount: value);
            case RewardType.Pockets:
                return Make("pockets");
            default:
                return null;
        }
    }

    // ---- Changes

    /// <summary>Failed quests that can be taken again, unless what made them fail is still so</summary>
    private bool CanRestart(PmcData pmc, Entry entry)
    {
        return entry is { State: Failed, Group: null, Status: { } status }
            && (status.Status == QuestStatusEnum.FailRestartable || status.Status == QuestStatusEnum.Fail && entry.Quest.Restartable)
            && !story.FailConditionsMet(pmc, entry.Quest);
    }

    private object? DescribeChange(PmcData pmc, Entry entry)
    {
        if (entry.Group is not { } group || entry.State is not (Available or Active) || group.ChangeRequirement.GetValueOrDefault(entry.Quest.Id) is not { } price)
        {
            return null;
        }

        var isFree = IsFreeToChange(pmc, group);
        return new
        {
            Free = isFree,
            Left = isFree ? group.FreeChangesAvailable ?? 0 : 0,
            Cost = isFree ? [] : GetCost(pmc, price).Select(cost => new { Tpl = cost.Tpl.ToString(), cost.Count }).ToList(),
            Standing = isFree ? 0 : price.ChangeStandingCost,
        };
    }

    private bool IsFreeToChange(PmcData pmc, PmcDataRepeatableQuest group)
    {
        return group.FreeChangesAvailable > 0 && profileHelper.HasAccessToRepeatableFreeRefreshSystem(pmc);
    }

    /// <summary>What SPT will ask: charisma makes it a little cheaper</summary>
    private static List<(MongoId Tpl, int Count)> GetCost(PmcData pmc, ChangeRequirement price)
    {
        var charisma = pmc.GetSkillFromProfile(SkillTypes.Charisma)?.Progress ?? 0;
        return (price.ChangeCost ?? [])
            .Select(cost => (cost.TemplateId, (int)Math.Truncate((cost.Count ?? 0) * (1 - Math.Truncate(charisma / 100) * 0.001))))
            .ToList();
    }

    public Task<object> Accept(MongoId profileId, QuestRequest request, CancellationToken cancellationToken)
    {
        return Change(profileId, request.QuestId, (sight, entry) => Accept(profileId, sight, entry), cancellationToken);
    }

    /// <summary>All of these in one change. Those that are not on offer any more are left alone.</summary>
    public Task<object> AcceptAll(MongoId profileId, QuestsRequest request, CancellationToken cancellationToken)
    {
        return ChangeAll(profileId, request, (_, entry) => entry.State == Available, (sight, entry) => Accept(profileId, sight, entry), cancellationToken);
    }

    private void Accept(MongoId profileId, Sight sight, Entry entry)
    {
        if (entry.State != Available && !CanRestart(sight.Pmc, entry))
        {
            throw new RefusedException("quest_gone");
        }

        var pmc = sight.Pmc;
        var questId = entry.Quest.Id;
        var wasWaiting = entry.Status?.Status == QuestStatusEnum.AvailableAfter;
        var accept = new AcceptQuestRequestData
        {
            Action = "QuestAccept",
            QuestId = questId,
            Type = entry.Group is null ? "" : "repeatable",
        };
        pmc.Quests ??= [];
        var output = entry.Group is null
            ? controller.AcceptQuest(pmc, accept, profileId)
            : repeatableController.AcceptRepeatableQuest(pmc, accept, profileId);
        actions.ThrowIfRefused(output);

        var status = pmc.Quests.First(quest => quest.QId == questId);
        if (status.Status != QuestStatusEnum.Started)
        {
            // SPT makes a quest with a wait start waiting now, but that time is already over
            questHelper.ResetQuestState(pmc, QuestStatusEnum.Started, questId);
        }

        status.AvailableAfter = null;
        var changes = output.ProfileChanges[profileId];
        changes.QuestsStatus ??= [];
        changes.Quests ??= [];
        if (changes.QuestsStatus.All(change => change.QId != questId))
        {
            changes.QuestsStatus.Add(status);
        }

        // SPT never told the game about a quest that was waiting
        if (wasWaiting && changes.Quests.All(quest => quest.Id != questId) && questHelper.GetClientQuests(profileId).FirstOrDefault(quest => quest.Id == questId) is { } template)
        {
            changes.Quests.Add(template);
        }
    }

    public Task<object> HandOver(MongoId profileId, QuestGiveRequest request, CancellationToken cancellationToken)
    {
        return Change(
            profileId,
            request.QuestId,
            (sight, entry) =>
            {
                var quest = entry.Quest;
                var objective = (quest.Conditions?.AvailableForFinish ?? []).FirstOrDefault(condition => condition.Id.ToString() == request.ObjectiveId);
                if (objective is null || !CanGive(sight, entry, objective))
                {
                    throw new RefusedException("objective_closed");
                }

                var pmc = sight.Pmc;
                var status = entry.Status!;
                var left = (int)(objective.Value ?? 1) - GetCounter(pmc, objective);
                var gifts = GetGifts(sight, objective).ToDictionary(item => item.Id.ToString());
                var given = request.Items ?? [];
                if (given.Count == 0 || given.DistinctBy(gift => gift.Id).Count() != given.Count || given.Sum(gift => (long)gift.Count) > left)
                {
                    throw new RefusedException("bad_count", left);
                }

                foreach (var gift in given)
                {
                    if (!gifts.TryGetValue(gift.Id, out var item))
                    {
                        throw new RefusedException("item_gone");
                    }

                    if (gift.Count < 1 || gift.Count > item.GetItemStackSize())
                    {
                        throw new RefusedException("bad_count");
                    }
                }

                // Steps that count what the player holds would open again once it is given away
                var found = (quest.Conditions?.AvailableForFinish ?? [])
                    .Where(condition => condition.ConditionType == "FindItem" && GetGiving(quest, condition).Contains(objective) && IsMet(sight, quest, status, condition))
                    .Select(condition => condition.Id.ToString())
                    .ToList();

                pmc.TaskConditionCounters ??= [];
                var output = controller.HandoverQuest(
                    pmc,
                    new HandoverQuestRequestData
                    {
                        Action = "QuestHandover",
                        QuestId = quest.Id,
                        ConditionId = objective.Id,
                        Items = given.Select(gift => new IdWithCount { Id = new MongoId(gift.Id), Count = gift.Count }).ToList(),
                    },
                    profileId
                );
                actions.ThrowIfRefused(output);

                if (GetCounter(pmc, objective) >= (objective.Value ?? 1))
                {
                    found.Add(objective.Id.ToString());
                }

                status.CompletedConditions = [.. (status.CompletedConditions ?? []).Union(found)];
                if (found.Count > 0)
                {
                    var changes = output.ProfileChanges[profileId];
                    changes.QuestsStatus ??= [];
                    changes.QuestsStatus.Add(status);
                }
            },
            cancellationToken
        );
    }

    public Task<object> Complete(MongoId profileId, QuestRequest request, CancellationToken cancellationToken)
    {
        return Change(profileId, request.QuestId, (sight, entry) => Complete(profileId, sight, entry), cancellationToken);
    }

    /// <summary>All of these in one change, but not the ones that would close others for good</summary>
    public Task<object> CompleteAll(MongoId profileId, QuestsRequest request, CancellationToken cancellationToken)
    {
        return ChangeAll(
            profileId,
            request,
            (sight, entry) => entry.State == Ready && !GetClosed(sight.Pmc, entry.Quest).Any(),
            (sight, entry) => Complete(profileId, sight, entry),
            cancellationToken
        );
    }

    private void Complete(MongoId profileId, Sight sight, Entry entry)
    {
        if (entry.State != Ready)
        {
            throw new RefusedException(entry.IsOver ? "quest_gone" : "quest_unfinished");
        }

        var complete = new CompleteQuestRequestData
        {
            Action = "QuestComplete",
            QuestId = entry.Quest.Id,
            RemoveExcessItems = true,
            Type = entry.Group is null ? "" : "repeatable",
        };
        actions.ThrowIfRefused(controller.CompleteQuest(sight.Pmc, complete, profileId));
    }

    public Task<object> Replace(MongoId profileId, QuestRequest request, CancellationToken cancellationToken)
    {
        return Change(
            profileId,
            request.QuestId,
            (sight, entry) =>
            {
                if (DescribeChange(sight.Pmc, entry) is null)
                {
                    throw new RefusedException("quest_gone");
                }

                // SPT takes the money after it has changed the quest
                if (!IsFreeToChange(sight.Pmc, entry.Group!))
                {
                    foreach (var (tpl, count) in GetCost(sight.Pmc, entry.Group!.ChangeRequirement[entry.Quest.Id]))
                    {
                        if (Actions.GetMoney(sight.Pmc, tpl) < count)
                        {
                            throw new RefusedException("not_enough_money");
                        }
                    }
                }

                var change = new RepeatableQuestChangeRequest { Action = "RepeatableQuestChange", QuestId = entry.Quest.Id };
                actions.ThrowIfRefused(repeatableController.ChangeRepeatableQuest(sight.Pmc, change, profileId));
            },
            cancellationToken
        );
    }

    private Task<object> ChangeAll(MongoId profileId, QuestsRequest request, Func<Sight, Entry, bool> isDue, Action<Sight, Entry> change, CancellationToken cancellationToken)
    {
        var ids = (request.QuestIds ?? []).Distinct().ToList();
        if (ids.Count is 0 or > MostAtOnce)
        {
            throw new RefusedException("bad_request");
        }

        return actions.Change(
            profileId,
            pmc =>
            {
                var done = 0;
                foreach (var id in ids)
                {
                    // Each one can change what the next one finds
                    var sight = new Sight(pmc, timeUtil.GetTimeStamp());
                    if (GetEntries(sight, id).FirstOrDefault() is { OnlyInGame: false } entry && isDue(sight, entry))
                    {
                        change(sight, entry);
                        done++;
                    }
                }

                if (done == 0)
                {
                    throw new RefusedException("quest_gone");
                }

                gameLink.SetStep(profileId, new GameStep("reload"));
                return (new { ok = true, done }, null);
            },
            cancellationToken
        );
    }

    private Task<object> Change(MongoId profileId, string questId, Action<Sight, Entry> change, CancellationToken cancellationToken)
    {
        return actions.Change(
            profileId,
            pmc =>
            {
                var sight = new Sight(pmc, timeUtil.GetTimeStamp());
                var entry = GetEntries(sight, questId).FirstOrDefault() ?? throw new RefusedException("quest_gone");
                if (entry.OnlyInGame)
                {
                    throw new RefusedException("quest_in_game");
                }

                change(sight, entry);

                // The answer to an event tells the game about quests, but not how much was handed over. Last of all, so
                // that an undone change leaves nothing for the game to do
                gameLink.SetStep(profileId, new GameStep("reload"));
                return (new { ok = true }, null);
            },
            cancellationToken
        );
    }
}
