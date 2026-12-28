using System.Reflection;
using SPTarkov.DI.Annotations;
using SPTarkov.Server.Core.Controllers;
using SPTarkov.Server.Core.Extensions;
using SPTarkov.Server.Core.Helpers.Items;
using SPTarkov.Server.Core.Helpers.Profile;
using SPTarkov.Server.Core.Models.Common;
using SPTarkov.Server.Core.Models.Eft.Common;
using SPTarkov.Server.Core.Models.Eft.Common.Tables;
using SPTarkov.Server.Core.Models.Eft.Hideout;
using SPTarkov.Server.Core.Models.Eft.ItemEvent;
using SPTarkov.Server.Core.Models.Enums;
using SPTarkov.Server.Core.Models.Enums.Hideout;
using SPTarkov.Server.Core.Models.Spt.Tables;
using SPTarkov.Server.Core.Services.Locales;
using SPTarkov.Server.Core.Utils;

namespace Tarkompanion;

public record PowerRequest(bool On);

public record RecipeRequest(string RecipeId);

/// <summary>Items of the stash for the free slots of an area</summary>
public record FillRequest(int Area, List<string>? ItemIds);

public record EmptyRequest(int Area, int Slot);

public record AreaRequest(int Area);

/// <summary>
///     The hideout seen and run from the web. As with the stash, SPT believes what the game says it has and wants, so
///     requirements are checked and items are chosen here.
/// </summary>
[Injectable]
public class HideoutDesk(
    Actions actions,
    HideoutController controller,
    HideoutHelper hideoutHelper,
    HideoutTable table,
    ItemHelper itemHelper,
    LocaleService localeService,
    TimeUtil timeUtil,
    GameLink gameLink
)
{
    private const string Assembled = ":assembled";
    private const int SlowLook = 60;

    /// <summary>Areas whose slots hold what makes them work</summary>
    private static readonly HashSet<HideoutAreas> _supplied =
    [
        HideoutAreas.Generator,
        HideoutAreas.WaterCollector,
        HideoutAreas.AirFilteringUnit,
        HideoutAreas.BitcoinFarm,
    ];

    /// <summary>These grow by themselves or with their own steps in the game</summary>
    private static readonly HashSet<HideoutAreas> _special = [HideoutAreas.EmergencyWall, HideoutAreas.WeaponStandSecondary];

    /// <summary>Of these the game can be given the new content of the slots. For the others it reads its profile again.</summary>
    private static readonly HashSet<HideoutAreas> _refillable = [HideoutAreas.Generator, HideoutAreas.AirFilteringUnit];

    private sealed record Need(MongoId Tpl, int Count, bool Tool, bool Assembled, bool FoundInRaid);

    /// <summary>A thing that can be made, whatever list of SPT it comes from</summary>
    private sealed record Recipe(MongoId Id, HideoutAreas Area, string Kind, int Level, double Time, List<Need> Needs, HideoutProduction? Source);

    private IEnumerable<HideoutArea> Templates => table.Areas.Concat(table.CustomAreas ?? []).DistinctBy(area => area.Type);

    private HideoutArea? GetTemplate(HideoutAreas type)
    {
        return Templates.FirstOrDefault(area => area.Type == type);
    }

    private static Stage? GetStage(HideoutArea template, int level)
    {
        return template.Stages?.GetValueOrDefault(level.ToString());
    }

    private static int GetMaxLevel(HideoutArea template)
    {
        return template.Stages?.Keys.Max(int.Parse) ?? 0;
    }

    private IEnumerable<Recipe> GetRecipes()
    {
        foreach (var recipe in table.Production.Recipes ?? [])
        {
            var needs = (recipe.Requirements ?? [])
                .Where(need => need.Type is "Item" or "Tool" && need.TemplateId is not null)
                .Select(need => new Need(
                    need.TemplateId!.Value,
                    need.Count ?? 1,
                    need.Type == "Tool",
                    need.IsFunctional ?? false,
                    need.IsSpawnedInSession ?? false
                ))
                .ToList();
            var level = (recipe.Requirements ?? [])
                .Where(need => need.Type == "Area" && need.AreaType == (int)recipe.AreaType)
                .Select(need => need.RequiredLevel ?? 1)
                .DefaultIfEmpty(1)
                .Max();
            var kind = recipe.Continuous ? "continuous" : "craft";
            yield return new Recipe(recipe.Id, recipe.AreaType, kind, level, recipe.ProductionTime, needs, recipe);
        }

        foreach (var recipe in table.Production.ScavRecipes ?? [])
        {
            var needs = (recipe.Requirements ?? [])
                .Where(need => need.TemplateId is not null)
                .Select(need => new Need(need.TemplateId!.Value, need.Count ?? 1, false, false, false))
                .ToList();
            yield return new Recipe(recipe.Id, HideoutAreas.ScavCase, "scav", 1, recipe.ProductionTime, needs, null);
        }
    }

    // ---- Reading

    /// <summary>What does not depend on who is asking</summary>
    public object GetPlan(string? language)
    {
        var locale = localeService.GetLocaleDb(language);
        return new
        {
            Areas = Templates
                .Where(area => area.IsEnabled)
                .Select(area => new
                {
                    Type = (int)area.Type,
                    Name = locale.GetValueOrDefault($"hideout_area_{(int)area.Type}_name") ?? area.Type.ToString(),
                    MaxLevel = GetMaxLevel(area),
                    area.NeedsFuel,
                    Descriptions = Enumerable
                        .Range(1, GetMaxLevel(area))
                        .Select(level => locale.GetValueOrDefault($"hideout_area_{(int)area.Type}_stage_{level}_description") ?? "")
                        .ToList(),
                    Supplies = _supplied.Contains(area.Type) ? GetSupplies(area).ToList() : [],
                })
                .ToList(),
            Recipes = GetRecipes()
                .Select(recipe => new
                {
                    Id = recipe.Id.ToString(),
                    Area = (int)recipe.Area,
                    recipe.Kind,
                    recipe.Level,
                    recipe.Time,
                    Tpl = recipe.Source?.EndProduct.ToString(),
                    Count = recipe.Source?.Count ?? 1,
                    NeedsPower = recipe.Source?.NeedFuelForAllProductionTime ?? false,
                    // Radio signals to decode: that is done by hand in the game
                    OnlyInGame = recipe.Source is { IsCodeProduction: true } or { IsEncoded: true },
                    Needs = recipe
                        .Needs.Select(need => new { Tpl = need.Tpl.ToString(), need.Count, need.Tool, need.Assembled })
                        .ToList(),
                    Loot = GetScavLoot(recipe.Id),
                })
                .ToList(),
        };
    }

    private object? GetScavLoot(MongoId recipeId)
    {
        var products = (table.Production.ScavRecipes ?? []).FirstOrDefault(recipe => recipe.Id == recipeId)?.EndProducts;
        return products is null ? null : new { products.Common, products.Rare, products.Superrare };
    }

    private static HashSet<string> GetSupplies(HideoutArea template)
    {
        return (template.Stages?.Values ?? Enumerable.Empty<Stage>())
            .SelectMany(stage => stage.Bonuses ?? [])
            .Where(bonus => bonus.Type == BonusType.AdditionalSlots)
            .SelectMany(bonus => bonus.Filter ?? [])
            .ToHashSet();
    }

    /// <summary>How things are now for a profile. SPT moves a hideout forward only while its game is open, so it is done here too.</summary>
    public Task<object> GetState(MongoId profileId, string? language, CancellationToken cancellationToken)
    {
        return actions.Alone(
            () =>
            {
                var pmc = actions.GetPmc(profileId);
                // SPT counts whole seconds, so looking often at something slow would keep it still
                if (IsPowered(pmc) || GetAge(pmc) >= SlowLook)
                {
                    hideoutHelper.UpdatePlayerHideout(profileId);
                }

                return Read(pmc, language);
            },
            cancellationToken
        );
    }

    /// <summary>Seconds since SPT last moved it forward</summary>
    private long GetAge(PmcData pmc)
    {
        return pmc.Hideout?.SptUpdateLastRunTimestamp is { } last ? Math.Max(0, timeUtil.GetTimeStamp() - last) : SlowLook;
    }

    private object Read(PmcData pmc, string? language)
    {
        var locale = localeService.GetLocaleDb(language);
        var hideout = pmc.Hideout!;
        var recipes = GetRecipes().ToList();
        var supply = GetSupply(pmc);
        var isOn = IsPowered(pmc);
        var wanted = recipes.SelectMany(recipe => recipe.Needs).DistinctBy(need => (need.Tpl, need.Assembled)).ToList();
        var stock = GetStock(pmc);

        return new
        {
            Now = timeUtil.GetTimeStamp(),
            // Amounts and progress are those of this many seconds ago
            Age = GetAge(pmc),
            Power = new
            {
                Installed = GetArea(pmc, HideoutAreas.Generator)?.Level > 0,
                On = isOn,
                Fuel = GetSlots(GetArea(pmc, HideoutAreas.Generator)).Sum(slot => slot.Left),
                // Units burnt in a second
                Rate = GetFuelRate(pmc),
                // How fast things go on without electricity
                SlowSpeed = table.Settings.GeneratorSpeedWithoutFuel ?? 0,
            },
            Areas = (hideout.Areas ?? [])
                .Select(area => (Area: area, Template: GetTemplate(area.Type)))
                .Where(entry => entry.Template is { IsEnabled: true } && !_special.Contains(entry.Area.Type))
                .Select(entry => new
                {
                    Type = (int)entry.Area.Type,
                    Level = entry.Area.Level ?? 0,
                    Building = entry.Area.Constructing ?? false,
                    Ends = entry.Area.CompleteTime ?? 0,
                    Slots = _supplied.Contains(entry.Area.Type)
                        ? GetSlots(entry.Area)
                            .Select(slot => new { slot.Index, Item = slot.Tpl is null ? null : new { slot.Tpl, slot.Left, slot.Max } })
                            .ToList()
                        : [],
                    Upgrade = DescribeUpgrade(pmc, entry.Area, entry.Template!, stock, locale),
                })
                .ToList(),
            Supply = supply,
            Owned = wanted.ToDictionary(
                need => need.Tpl + (need.Assembled ? Assembled : ""),
                need => Count(pmc, stock, need)
            ),
            Times = recipes.Where(recipe => recipe.Kind != "continuous").ToDictionary(recipe => recipe.Id.ToString(), recipe => GetTime(pmc, recipe)),
            Closed = recipes.Where(recipe => !IsKnown(pmc, recipe)).Select(recipe => recipe.Id.ToString()).ToList(),
            Running = (hideout.Production ?? [])
                .Where(entry => entry.Value is not null)
                .Select(entry => DescribeRunning(pmc, entry.Key, entry.Value!, recipes.FirstOrDefault(recipe => recipe.Id == entry.Key), isOn))
                .Where(running => running is not null)
                .ToList(),
        };
    }

    private object? DescribeRunning(PmcData pmc, MongoId id, Production production, Recipe? recipe, bool isOn)
    {
        var isCircle = production.SptIsCultistCircle ?? false;
        if (recipe is null && !isCircle)
        {
            return null;
        }

        var area = recipe?.Area ?? HideoutAreas.CircleOfCultists;
        var total = (double)(production.ProductionTime ?? 0);
        var progress = production.Progress ?? 0;
        var speed = isOn || !(GetTemplate(area)?.NeedsFuel ?? false) ? 1 : table.Settings.GeneratorSpeedWithoutFuel ?? 0;
        if (area is HideoutAreas.BitcoinFarm or HideoutAreas.WaterCollector && !GetSlots(GetArea(pmc, area)).Any(slot => slot.Left > 0))
        {
            speed = 0;
        }

        if (!isOn && (area == HideoutAreas.BitcoinFarm || recipe?.Source is { NeedFuelForAllProductionTime: true }))
        {
            speed = 0;
        }

        return new
        {
            RecipeId = id.ToString(),
            Area = (int)area,
            Kind = recipe?.Kind ?? "circle",
            Total = total,
            Progress = Math.Min(progress, total),
            Speed = speed,
            Ready = recipe is not null && IsReady(production, recipe),
            // Coins pile up, and the farm stops when it holds this many
            Stored = area == HideoutAreas.BitcoinFarm ? production.Products?.Count ?? 0 : (int?)null,
            Limit = area == HideoutAreas.BitcoinFarm ? AskSpt(hideoutHelper, "GetBTCSlots", pmc) ?? recipe?.Source?.ProductionLimitCount : null,
        };
    }

    private static bool IsReady(Production production, Recipe recipe)
    {
        return recipe.Area == HideoutAreas.BitcoinFarm
            ? production.Products is { Count: > 0 }
            : production.ProductionTime is { } total && (production.Progress ?? 0) >= total;
    }

    private object? DescribeUpgrade(
        PmcData pmc,
        BotHideoutArea area,
        HideoutArea template,
        ILookup<MongoId, Item> stock,
        Dictionary<string, string> locale
    )
    {
        var level = area.Level ?? 0;
        if (GetStage(template, level + 1) is not { AutoUpgrade: false } stage)
        {
            return null;
        }

        return new
        {
            Time = stage.ConstructionTime,
            Needs = GetUpgradeNeeds(pmc, template, stage, stock)
                .Select(need => new
                {
                    need.Kind,
                    need.Id,
                    Name = need.Kind switch
                    {
                        "area" => locale.GetValueOrDefault($"hideout_area_{need.Id}_name"),
                        "skill" => locale.GetValueOrDefault(need.Id),
                        "trader" => locale.GetValueOrDefault($"{need.Id} Nickname"),
                        _ => null,
                    } ?? need.Id,
                    need.Count,
                    need.Have,
                    Fir = need.Item?.FoundInRaid ?? false,
                })
                .ToList(),
        };
    }

    /// <summary>All the items the next levels ask for. Works under way have already taken theirs.</summary>
    public List<AreaNeed> GetItemNeeds(PmcData pmc)
    {
        List<AreaNeed> found = [];
        var stock = GetStock(pmc);
        foreach (var area in pmc.Hideout?.Areas ?? [])
        {
            var level = (area.Level ?? 0) + 1;
            if (
                area.Constructing == true
                || _special.Contains(area.Type)
                || GetTemplate(area.Type) is not { IsEnabled: true } template
                || GetStage(template, level) is not { AutoUpgrade: false } stage
            )
            {
                continue;
            }

            var needs = GetUpgradeNeeds(pmc, template, stage, stock);
            var isLocked = needs.Any(need => need.Item is null && need.Have < need.Count);
            found.AddRange(needs.Select(need => need.Item).OfType<Need>().Select(need => new AreaNeed(need.Tpl, need.Count, need.FoundInRaid, (int)area.Type, level, isLocked)));
        }

        return found;
    }

    private sealed record UpgradeNeed(string Kind, string Id, int Count, int Have, Need? Item);

    private List<UpgradeNeed> GetUpgradeNeeds(PmcData pmc, HideoutArea template, Stage stage, ILookup<MongoId, Item> stock)
    {
        List<UpgradeNeed> needs = [];
        if (template.EnableAreaRequirements)
        {
            foreach (var need in template.Requirements ?? [])
            {
                needs.Add(NeedArea(need.AreaType, need.RequiredLevel));
            }
        }

        foreach (var need in stage.Requirements ?? [])
        {
            switch (need.Type)
            {
                case "Area":
                    needs.Add(NeedArea(need.AreaType ?? 0, need.RequiredLevel ?? 0));
                    break;
                case "Item":
                    var item = new Need(need.TemplateId, need.Count ?? 1, false, need.IsFunctional ?? false, need.IsSpawnedInSession ?? false);
                    needs.Add(new UpgradeNeed("item", need.TemplateId.ToString(), item.Count, Count(pmc, stock, item), item));
                    break;
                case "Skill":
                    var skill = pmc.Skills?.Common?.FirstOrDefault(entry => entry.Id.ToString() == need.SkillName);
                    needs.Add(new UpgradeNeed("skill", need.SkillName ?? "", need.SkillLevel ?? 0, (int)((skill?.Progress ?? 0) / 100), null));
                    break;
                case "TraderLoyalty":
                    var trader = pmc.TradersInfo?.GetValueOrDefault(need.TraderId);
                    needs.Add(new UpgradeNeed("trader", need.TraderId.ToString(), need.LoyaltyLevel ?? 1, trader?.LoyaltyLevel ?? 0, null));
                    break;
                default:
                    // Something new that only the game understands: it cannot be met from here
                    needs.Add(new UpgradeNeed("other", need.Type ?? "", 1, 0, null));
                    break;
            }
        }

        return needs;

        UpgradeNeed NeedArea(int type, int level)
        {
            return new UpgradeNeed("area", type.ToString(), level, GetArea(pmc, (HideoutAreas)type)?.Level ?? 0, null);
        }
    }

    private static BotHideoutArea? GetArea(PmcData pmc, HideoutAreas type)
    {
        return pmc.Hideout?.Areas?.FirstOrDefault(area => area.Type == type);
    }

    private sealed record SlotState(int Index, string? Tpl, double Left, double Max);

    private List<SlotState> GetSlots(BotHideoutArea? area)
    {
        return (area?.Slots ?? [])
            .Select(slot =>
            {
                if (slot.Items?.FirstOrDefault() is not { } item)
                {
                    return new SlotState(slot.LocationIndex ?? 0, null, 0, 0);
                }

                var max = GetMaxResource(item.Template);
                // Things without a charge, like graphics cards, count as one
                return new SlotState(slot.LocationIndex ?? 0, item.Template.ToString(), max > 0 ? item.Upd?.Resource?.Value ?? max : 1, max);
            })
            .OrderBy(slot => slot.Index)
            .ToList();
    }

    private double GetMaxResource(MongoId tpl)
    {
        return itemHelper.GetItem(tpl).Value?.Properties?.MaxResource ?? 0;
    }

    private bool IsPowered(PmcData pmc)
    {
        return GetArea(pmc, HideoutAreas.Generator) is { Level: > 0, Active: true } generator && GetSlots(generator).Any(slot => slot.Left > 0);
    }

    /// <summary>The same sum SPT does when it burns fuel</summary>
    private double GetFuelRate(PmcData pmc)
    {
        var rate = table.Settings.GeneratorFuelFlowRate ?? 0;
        if (GetArea(pmc, HideoutAreas.SolarPower) is { Level: > 0 })
        {
            rate /= 2;
        }

        return rate * (1 - (AskSpt(hideoutHelper, "GetHideoutManagementConsumptionBonus", pmc) ?? 0));
    }

    /// <summary>
    ///     A sum SPT keeps to itself. Asking it gives the numbers it will really use. Null when it is no longer there: these are
    ///     only shown, so a page with a rougher number is better than none.
    /// </summary>
    private static double? AskSpt(object owner, string method, params object[] arguments)
    {
        try
        {
            return owner.GetType().GetMethod(method, BindingFlags.Instance | BindingFlags.NonPublic | BindingFlags.Public)?.Invoke(owner, arguments)
                as double?;
        }
        catch (Exception exception) when (exception is TargetInvocationException or ArgumentException or TargetParameterCountException)
        {
            return null;
        }
    }

    private int GetTime(PmcData pmc, Recipe recipe)
    {
        return recipe.Kind == "scav"
            ? (int)(AskSpt(controller, "GetScavCaseTime", pmc, recipe.Time) ?? recipe.Time)
            : hideoutHelper.GetAdjustedCraftTimeWithSkills(pmc, recipe.Id, true) ?? (int)recipe.Time;
    }

    /// <summary>Some recipes come with a quest or with an edition of the game</summary>
    private static bool IsKnown(PmcData pmc, Recipe recipe)
    {
        if (recipe.Source is not { } source)
        {
            return true;
        }

        var versions = (source.Requirements ?? []).FirstOrDefault(need => need.Type == "GameVersion")?.GameVersions;
        return (versions is null || versions.Contains(pmc.Info?.GameVersion ?? ""))
            && (!source.Locked || (pmc.UnlockedInfo?.UnlockedProductionRecipe?.Contains(source.Id) ?? false));
    }

    // ---- Items of the stash

    /// <summary>What can be used up: whole things lying in the stash or its containers, not locked and with nothing inside</summary>
    private static ILookup<MongoId, Item> GetStock(PmcData pmc)
    {
        var children = pmc.Inventory!.Items!.Where(item => item.ParentId is not null).ToLookup(item => item.ParentId!);
        List<Item> found = [];
        var queue = new Queue<string>([pmc.Inventory.Stash!.Value.ToString()]);
        while (queue.TryDequeue(out var parent))
        {
            foreach (var item in children[parent].Where(item => item.Location?.Value is ItemLocation))
            {
                // A locked container keeps what it holds
                if (item.Upd?.PinLockState == PinLockState.Locked)
                {
                    continue;
                }

                var isContainer = false;
                foreach (var _ in children[item.Id.ToString()].Where(child => child.Location?.Value is ItemLocation))
                {
                    isContainer = true;
                    break;
                }

                if (isContainer)
                {
                    queue.Enqueue(item.Id.ToString());
                }
                else
                {
                    found.Add(item);
                }
            }
        }

        return found.ToLookup(item => item.Template);
    }

    internal bool IsWhole(Item item)
    {
        var properties = itemHelper.GetItem(item.Template).Value?.Properties;
        return item.Upd switch
        {
            { Resource.Value: { } left } => left >= (properties?.MaxResource ?? 0),
            { MedKit.HpResource: { } left } => left >= (properties?.MaxHpResource ?? 0),
            { FoodDrink.HpPercent: { } left } => left >= (properties?.MaxResource ?? 0),
            _ => true,
        };
    }

    private IEnumerable<Item> GetUsable(PmcData pmc, ILookup<MongoId, Item> stock, Need need)
    {
        return stock[need.Tpl]
            .Where(item => IsWhole(item) && (!need.FoundInRaid || item.Upd is { SpawnedInSession: true }))
            .Select(item => (Item: item, Parts: pmc.Inventory!.Items!.Count(child => child.ParentId == item.Id.ToString())))
            .Where(entry => !need.Assembled || entry.Parts > 0)
            // What is worth least to the player goes first
            .OrderBy(entry => entry.Item.Upd?.SpawnedInSession ?? false)
            .ThenBy(entry => entry.Parts)
            .ThenBy(entry => entry.Item.GetItemStackSize())
            .Select(entry => entry.Item);
    }

    private int Count(PmcData pmc, ILookup<MongoId, Item> stock, Need need)
    {
        return (int)GetUsable(pmc, stock, need).Sum(item => item.GetItemStackSize());
    }

    private List<IdWithCount> Pick(PmcData pmc, IEnumerable<Need> needs)
    {
        var stock = GetStock(pmc);
        Dictionary<MongoId, double> used = [];
        List<IdWithCount> picked = [];
        // The choosy ones first, or their only fit could go to another
        foreach (var need in needs.OrderByDescending(need => need.Assembled).ThenByDescending(need => need.FoundInRaid))
        {
            double left = need.Count;
            foreach (var item in GetUsable(pmc, stock, need))
            {
                var count = Math.Min(left, item.GetItemStackSize() - used.GetValueOrDefault(item.Id));
                if (count <= 0)
                {
                    continue;
                }

                used[item.Id] = used.GetValueOrDefault(item.Id) + count;
                picked.Add(new IdWithCount { Id = item.Id, Count = count });
                left -= count;
                if (left <= 0)
                {
                    break;
                }
            }

            if (left > 0)
            {
                throw new RefusedException("missing_items");
            }
        }

        return picked;
    }

    /// <summary>Fuel, filters and cards in the stash, used ones included</summary>
    private List<object> GetSupply(PmcData pmc)
    {
        var stock = GetStock(pmc);
        return _supplied
            .Select(GetTemplate)
            .OfType<HideoutArea>()
            .SelectMany(area =>
                GetSupplies(area)
                    .SelectMany(tpl => stock[new MongoId(tpl)])
                    .Select(item =>
                    {
                        var max = GetMaxResource(item.Template);
                        return (object)
                            new
                            {
                                Id = item.Id.ToString(),
                                Tpl = item.Template.ToString(),
                                Area = (int)area.Type,
                                Left = max > 0 ? item.Upd?.Resource?.Value ?? max : 1,
                                Max = max,
                            };
                    })
            )
            .ToList();
    }

    // ---- Changes

    private Task<object> Change(
        MongoId profileId,
        Func<PmcData, (ItemEventRouterResponse? Output, GameStep? Step)> change,
        CancellationToken cancellationToken
    )
    {
        return actions.Change(
            profileId,
            pmc =>
            {
                hideoutHelper.UpdatePlayerHideout(profileId);
                var (output, step) = change(pmc);
                if (output is not null)
                {
                    actions.ThrowIfRefused(output);
                }

                // Last of all, so that an undone change leaves nothing for the game to do
                gameLink.SetStep(profileId, step);
                return (new { ok = true }, null);
            },
            cancellationToken
        );
    }

    private static BotHideoutArea GetBuilt(PmcData pmc, HideoutAreas type)
    {
        return GetArea(pmc, type) is { Level: > 0 } area ? area : throw new RefusedException("area_missing");
    }

    public Task<object> SwitchPower(MongoId profileId, PowerRequest request, CancellationToken cancellationToken)
    {
        return Change(
            profileId,
            pmc =>
            {
                var generator = GetBuilt(pmc, HideoutAreas.Generator);
                if (request.On && !GetSlots(generator).Any(slot => slot.Left > 0))
                {
                    throw new RefusedException("no_fuel");
                }

                var toggle = new HideoutToggleAreaRequestData
                {
                    Action = "HideoutToggleArea",
                    AreaType = HideoutAreas.Generator,
                    Enabled = request.On,
                    Timestamp = timeUtil.GetTimeStamp(),
                };
                return (controller.ToggleArea(pmc, toggle, profileId), new GameStep("power", On: request.On));
            },
            cancellationToken
        );
    }

    private Recipe FindRecipe(string? id)
    {
        return GetRecipes().FirstOrDefault(recipe => recipe.Id.ToString() == id) ?? throw new RefusedException("recipe_unknown");
    }

    public Task<object> Craft(MongoId profileId, RecipeRequest request, CancellationToken cancellationToken)
    {
        return Change(
            profileId,
            pmc =>
            {
                var recipe = FindRecipe(request.RecipeId);
                if (recipe.Kind == "continuous" || recipe.Source is { IsCodeProduction: true } or { IsEncoded: true })
                {
                    throw new RefusedException("only_in_game");
                }

                if (!IsKnown(pmc, recipe))
                {
                    throw new RefusedException("recipe_locked");
                }

                var area = GetBuilt(pmc, recipe.Area);
                var others = (recipe.Source?.Requirements ?? []).Where(need => need.Type == "Area" && need.AreaType != (int)recipe.Area);
                if (area.Level < recipe.Level || others.Any(need => (GetArea(pmc, (HideoutAreas)need.AreaType!)?.Level ?? 0) < need.RequiredLevel))
                {
                    throw new RefusedException("area_level", recipe.Level);
                }

                if (area.Constructing ?? false)
                {
                    throw new RefusedException("area_building");
                }

                var ids = GetRecipes().Where(other => other.Area == recipe.Area).Select(other => other.Id).ToHashSet();
                if ((pmc.Hideout!.Production ?? []).Any(entry => entry.Value is not null && ids.Contains(entry.Key)))
                {
                    throw new RefusedException("area_busy");
                }

                if (recipe.Source is { NeedFuelForAllProductionTime: true } && !IsPowered(pmc))
                {
                    throw new RefusedException("no_power");
                }

                var items = Pick(pmc, recipe.Needs.Where(need => !need.Tool));
                var tools = Pick(pmc, recipe.Needs.Where(need => need.Tool));
                if (tools.Any(tool => items.Any(item => item.Id == tool.Id)))
                {
                    throw new RefusedException("missing_items");
                }

                var output =
                    recipe.Kind == "scav"
                        ? controller.ScavCaseProductionStart(
                            pmc,
                            new HideoutScavCaseStartRequestData
                            {
                                Action = "HideoutScavCaseProductionStart",
                                RecipeId = recipe.Id,
                                Items = items,
                                Tools = [],
                                Timestamp = timeUtil.GetTimeStamp(),
                            },
                            profileId
                        )
                        : controller.SingleProductionStart(
                            pmc,
                            new HideoutSingleProductionStartRequestData
                            {
                                Action = "HideoutSingleProductionStart",
                                RecipeId = recipe.Id,
                                Items = items,
                                Tools = tools,
                                Timestamp = timeUtil.GetTimeStamp(),
                            },
                            profileId
                        );
                actions.ThrowIfRefused(output);
                if (!pmc.Hideout.Production!.TryGetValue(recipe.Id, out var made) || made is null)
                {
                    throw new RefusedException("refused");
                }

                // The game learns of a new production from the answer to its event, like when it starts one itself
                return (output, null);
            },
            cancellationToken
        );
    }

    public Task<object> Harvest(MongoId profileId, RecipeRequest request, CancellationToken cancellationToken)
    {
        return Change(
            profileId,
            pmc =>
            {
                var recipe = FindRecipe(request.RecipeId);
                if (
                    pmc.Hideout?.Production is not { } productions
                    || !productions.TryGetValue(recipe.Id, out var production)
                    || production is null
                )
                {
                    throw new RefusedException("not_running");
                }

                if (!IsReady(production, recipe))
                {
                    throw new RefusedException("not_ready");
                }

                var take = new HideoutTakeProductionRequestData
                {
                    Action = "HideoutTakeProduction",
                    RecipeId = recipe.Id,
                    Timestamp = (int)timeUtil.GetTimeStamp(),
                };
                var output = controller.TakeProduction(pmc, take, profileId);
                actions.ThrowIfRefused(output);

                // SPT only does this when it answers the game, and until then it could be collected again
                if (recipe.Kind != "continuous")
                {
                    productions.Remove(recipe.Id);
                }
                else if (recipe.Area != HideoutAreas.BitcoinFarm)
                {
                    production.Progress = 0;
                    production.StartTimestamp = timeUtil.GetTimeStamp();
                    production.InProgress = true;
                    production.SptIsComplete = false;
                    production.AvailableForFinish = false;
                }

                return (output, new GameStep("harvest", Area: (int)recipe.Area, Recipe: recipe.Id.ToString()));
            },
            cancellationToken
        );
    }

    public Task<object> Fill(MongoId profileId, FillRequest request, CancellationToken cancellationToken)
    {
        return Change(
            profileId,
            pmc =>
            {
                var type = (HideoutAreas)request.Area;
                if (!_supplied.Contains(type) || request.ItemIds is not { Count: > 0 and <= 50 } ids || ids.Distinct().Count() != ids.Count)
                {
                    throw new RefusedException("bad_request");
                }

                var area = GetBuilt(pmc, type);
                var free = GetSlots(area).Where(slot => slot.Tpl is null).Select(slot => slot.Index).ToList();
                if (free.Count < ids.Count)
                {
                    throw new RefusedException("no_slot");
                }

                var allowed = GetSupplies(GetTemplate(type)!);
                var usable = GetStock(pmc)
                    .Where(group => allowed.Contains(group.Key.ToString()))
                    .SelectMany(group => group)
                    .Where(item => item.GetItemStackSize() == 1)
                    .Select(item => item.Id.ToString())
                    .ToHashSet();
                if (!ids.All(usable.Contains))
                {
                    throw new RefusedException("item_gone");
                }

                var slots = ids.Zip(free, (id, index) => new GameSlot(index, id)).ToList();
                var put = new HideoutPutItemInRequestData
                {
                    Action = "HideoutPutItemsInAreaSlots",
                    AreaType = type,
                    Items = slots.ToDictionary(slot => slot.Index.ToString(), slot => new IdWithCount { Id = new MongoId(slot.ItemId!), Count = 1 }),
                    Timestamp = timeUtil.GetTimeStamp(),
                };
                var output = controller.PutItemsInAreaSlots(pmc, put, profileId);
                actions.ThrowIfRefused(output);
                StartByItself(pmc, type, profileId);
                return (output, Refill(area, slots));
            },
            cancellationToken
        );
    }

    /// <summary>Water and coins need nobody to start them: the game does it as soon as there is something to work with</summary>
    private void StartByItself(PmcData pmc, HideoutAreas type, MongoId profileId)
    {
        var recipe = GetRecipes().FirstOrDefault(recipe => recipe.Area == type && recipe.Kind == "continuous");
        if (recipe is null || pmc.Hideout!.Production?.GetValueOrDefault(recipe.Id) is not null)
        {
            return;
        }

        var start = new HideoutContinuousProductionStartRequestData
        {
            Action = "HideoutContinuousProductionStart",
            RecipeId = recipe.Id,
            Timestamp = timeUtil.GetTimeStamp(),
        };
        actions.ThrowIfRefused(controller.ContinuousProductionStart(pmc, start, profileId));
    }

    private GameStep Refill(BotHideoutArea area, List<GameSlot> slots)
    {
        return _refillable.Contains(area.Type)
            ? new GameStep("slots", Area: (int)area.Type, Slots: slots, Filled: GetSlots(area).Count(slot => slot.Tpl is not null))
            : new GameStep("reload");
    }

    public Task<object> Empty(MongoId profileId, EmptyRequest request, CancellationToken cancellationToken)
    {
        return Change(
            profileId,
            pmc =>
            {
                var type = (HideoutAreas)request.Area;
                if (!_supplied.Contains(type))
                {
                    throw new RefusedException("bad_request");
                }

                var area = GetBuilt(pmc, type);
                if (GetSlots(area).FirstOrDefault(slot => slot.Index == request.Slot) is not { Tpl: not null })
                {
                    throw new RefusedException("item_gone");
                }

                var take = new HideoutTakeItemOutRequestData
                {
                    Action = "HideoutTakeItemsFromAreaSlots",
                    AreaType = type,
                    Slots = [request.Slot],
                    Timestamp = timeUtil.GetTimeStamp(),
                };
                var output = controller.TakeItemsFromAreaSlots(pmc, take, profileId);
                return (output, Refill(area, [new GameSlot(request.Slot, null)]));
            },
            cancellationToken
        );
    }

    public Task<object> StartUpgrade(MongoId profileId, AreaRequest request, CancellationToken cancellationToken)
    {
        return Change(
            profileId,
            pmc =>
            {
                var type = (HideoutAreas)request.Area;
                var area = GetArea(pmc, type) ?? throw new RefusedException("area_missing");
                var template = GetTemplate(type);
                if (template is not { IsEnabled: true } || _special.Contains(type))
                {
                    throw new RefusedException("only_in_game");
                }

                if ((area.Constructing ?? false) || area.CompleteTime is > 0)
                {
                    throw new RefusedException("area_building");
                }

                if (GetStage(template, (area.Level ?? 0) + 1) is not { AutoUpgrade: false } stage)
                {
                    throw new RefusedException("area_max");
                }

                var needs = GetUpgradeNeeds(pmc, template, stage, GetStock(pmc));
                if (needs.Any(need => need.Have < need.Count))
                {
                    throw new RefusedException(needs.Any(need => need.Kind != "item" && need.Have < need.Count) ? "upgrade_needs" : "missing_items");
                }

                var output = actions.GetOutput(profileId);
                controller.StartUpgrade(
                    pmc,
                    new HideoutUpgradeRequestData
                    {
                        Action = "HideoutUpgrade",
                        AreaType = type,
                        Items = Pick(pmc, needs.Select(need => need.Item).OfType<Need>())
                            .Select(item => new HideoutItem { Id = item.Id, Count = item.Count })
                            .ToList(),
                        Timestamp = timeUtil.GetTimeStamp(),
                    },
                    profileId,
                    output
                );
                return (output, new GameStep("reload"));
            },
            cancellationToken
        );
    }

    public Task<object> FinishUpgrade(MongoId profileId, AreaRequest request, CancellationToken cancellationToken)
    {
        return Change(
            profileId,
            pmc =>
            {
                var type = (HideoutAreas)request.Area;
                if (GetArea(pmc, type) is not { Constructing: true } area)
                {
                    throw new RefusedException("not_running");
                }

                if (area.CompleteTime > timeUtil.GetTimeStamp())
                {
                    throw new RefusedException("not_ready");
                }

                var output = actions.GetOutput(profileId);
                controller.UpgradeComplete(
                    pmc,
                    new HideoutUpgradeCompleteRequestData
                    {
                        Action = "HideoutUpgradeComplete",
                        AreaType = type,
                        Timestamp = timeUtil.GetTimeStamp(),
                    },
                    profileId,
                    output
                );
                return (output, new GameStep("reload"));
            },
            cancellationToken
        );
    }
}
