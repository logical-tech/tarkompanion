using System.Security.Cryptography;
using System.Text;
using SPTarkov.Server.Core.Extensions;
using SPTarkov.Server.Core.Models.Common;
using SPTarkov.Server.Core.Models.Eft.Common;
using SPTarkov.Server.Core.Models.Eft.Common.Tables;
using SPTarkov.Server.Core.Models.Eft.Ragfair;
using SPTarkov.Server.Core.Models.Enums;

namespace Tarkompanion;

/// <summary>
///     Buy a weapon, a set of gear or both. The marks and the total are those the page showed: when something changed
///     meanwhile nothing is bought. Used takes worn things too, if they are still good. The backpack goes with a set: the id of
///     one, "auto" for the one of the set, or nothing to keep what is worn. Magazines are how many in all. The spare ones go where
///     it is said, the rig first, and the rig of a set is chosen so that they fit.
/// </summary>
public record KitRequest(string? Weapon, string? Style, string? WeaponMark, string? Set, string? SetMark, bool Equip, double Total, bool Used = false, string? Sight = null, string? Quiet = null, string? Backpack = null, string? BackpackMark = null, string? Magazine = null, int Magazines = 0, bool InRig = true, bool InBackpack = false);

/// <summary>
///     Weapons and gear put together from what the profile can buy now, bought and worn at once. It is all one change: when
///     the last piece fails, nothing was bought.
/// </summary>
public partial class Actions
{
    private sealed record Purchased(Ware Ware, int Count);

    /// <summary>What to buy and from whom, and the items there are not enough of</summary>
    private sealed record Basket(List<Purchased> Bought, List<MongoId> Short);

    private sealed record Piece(string Slot, Node Tree, Ware Base, int Class, Shelf Shelf);

    private sealed record Rated(Piece Piece, double Worth);

    private sealed record Supply(Ware Ware, int Count);

    /// <summary>The backpack is apart from the pieces, as another one can take its place</summary>
    private sealed record GearSet(string Key, List<Piece> Pieces, Piece? Backpack, List<Supply> Supplies, Shelf Shelf);

    /// <summary>Spare magazines the rig has to hold</summary>
    private sealed record Need(MongoId Tpl, int Count);

    /// <summary>How much protection, lightness, room and money count for a set</summary>
    private sealed record SetRule(string Key, double Armor, double Lightness, double Room, int MostRoom, double Money, (string[] Any, int Count)[] Supplies);

    /// <summary>Worn things below this are not worth the risk: weapons jam more and plates stop less</summary>
    private const double GoodState = 0.85;

    private const string Salewa = "544fb45d4bdc2dee738b4568";
    private const string Grizzly = "590c657e86f77412b013051d";
    private const string Afak = "60098ad7c2240c0fe85c570a";
    private const string Ifak = "590c678286f77426c9660122";
    private const string Surv12 = "5d02797c86f774203f38e30a";
    private const string Cms = "5d02778e86f774203e7dedbe";
    private const string Calok = "5e8488fa988a8701445df1e4";
    private const string Ibuprofen = "5af0548586f7743a532b7e99";
    private const string Analgin = "544fb37f4bdc2dee738b4567";
    private const string Propital = "5c0e530286f7747fa1419862";
    private const string M67 = "58d3db5386f77426186285a0";
    private const string F1 = "5710c24ad2720bc3458b45a3";

    private static readonly SetRule[] _sets =
    [
        new("max", 10, 0.3, 0.4, 35, 0.002, [([Grizzly, Afak, Salewa], 1), ([Surv12, Cms], 1), ([Calok], 1), ([Ibuprofen, Analgin], 1), ([Propital], 1), ([M67, F1], 2)]),
        new("light", 4, 2.5, 0.3, 20, 0.002, [([Afak, Ifak, Salewa], 1), ([Cms, Surv12], 1), ([Ibuprofen, Analgin], 1), ([Propital], 1)]),
        new("long", 5, 1.5, 0.3, 25, 0.002, [([Afak, Salewa], 1), ([Cms, Surv12], 1), ([Calok], 1), ([Ibuprofen, Analgin], 1)]),
        new("cheap", 6, 0.6, 0.4, 25, 0.12, [([Ifak, Salewa, Afak], 1), ([Analgin, Ibuprofen], 1)]),
    ];

    private static readonly MongoId _vest = new("5448e5284bdc2dcb718b4567");
    private static readonly MongoId _armor = new("5448e54d4bdc2dcc718b4568");
    private static readonly MongoId _headwear = new("5a341c4086f77401f2541505");
    private static readonly MongoId _headphones = new("5645bcb74bdc2ded0b8b4578");
    private static readonly MongoId _backpack = new("5448e53e4bdc2d60728b4567");

    /// <summary>The same for every plan made in one go</summary>
    private sealed record Buyer(PmcData Pmc, Shelf Shelf, Dictionary<MongoId, double> Money);

    public async Task<object> GetKits(MongoId profileId, bool used, Wish wish, CancellationToken cancellationToken)
    {
        // Only the reading of the market needs the profile to stand still
        var buyer = (Buyer)await Alone(() => GetBuyer(profileId, used), cancellationToken);
        var plans = Gunsmith
            .Styles.SelectMany(style => gunsmith.Weapons.Select(template => (Style: style, Template: template)))
            .AsParallel()
            .WithCancellation(cancellationToken)
            .Select(plan => (plan.Style, Weapon: Afford(buyer, shelf => gunsmith.Build(plan.Template, shelf, plan.Style, wish), Collect)))
            .Where(plan => plan.Weapon is not null)
            .ToList();
        return new
        {
            NotSold = gunsmith.Weapons.Count() - plans.Select(plan => plan.Weapon!.Template.Id).Distinct().Count(),
            Weapons = plans.Select(plan => DescribeWeapon(plan.Style, plan.Weapon!)).ToList(),
            Sets = _sets.Select(rule => Afford(buyer, shelf => PlanSet(rule, shelf), CollectAll)).Where(set => set is not null).Select(set => DescribeSet(set!)).ToList(),
            Backpacks = gunsmith.All.Where(template => gunsmith.Is(template, _backpack)).Select(template => FindBackpack(template, buyer.Shelf)).Where(piece => piece is not null).Select(piece => DescribeBackpack(piece!)).ToList(),
        };
    }

    /// <summary>
    ///     One weapon with the sight and the magazines that are wanted. All those that could go on it take long to try, so they come
    ///     only when the magazines are left to us: the page keeps them from there.
    /// </summary>
    public async Task<object> GetKit(MongoId profileId, bool used, Wish wish, string weapon, string styleName, CancellationToken cancellationToken)
    {
        var (template, style) = FindBuild(weapon, styleName);
        var buyer = (Buyer)await Alone(() => GetBuyer(profileId, used), cancellationToken);
        var built = Afford(buyer, shelf => gunsmith.Build(template, shelf, style, wish), Collect);
        var room = built?.Magazine is { } magazine ? await Alone(() => new { Held = CountInRig(GetPmc(profileId), magazine) }, cancellationToken) : null;
        var isWhole = wish is { Magazine: "auto", Magazines: 0 };
        return new
        {
            Worn = room,
            Drawing = built is null ? null : AskLook(profileId, built),
            Magazines = !isWhole ? [] : gunsmith.GetMagazines(template, buyer.Shelf, style, wish.Quiet).Select(one => new { Tpl = one.Tpl.ToString(), one.Capacity, one.Ergonomics, one.Loading, one.Jam, one.Price }).ToList(),
            Weapon = built is null ? null : DescribeWeapon(style, built),
            Sights = !isWhole ? [] : gunsmith.GetSights(template, buyer.Shelf, style, wish.Quiet).Select(sight => new { Tpl = sight.Tpl.ToString(), sight.Kind, sight.Zoom, sight.Price }).ToList(),
        };
    }

    /// <summary>The picture of a build that the game of the player is about to draw</summary>
    private string? AskLook(MongoId profileId, Weapon weapon)
    {
        var (look, parts) = looks.Plan(weapon.Tree);
        return !looks.IsDrawn(look) && looks.Want(profileId, new WantedLook(look, null, parts), true) ? look : null;
    }

    /// <summary>A set whose rig holds the spare magazines, as far as there is one, and how many go in it</summary>
    public async Task<object> GetKitSet(MongoId profileId, bool used, string key, string magazine, int count, CancellationToken cancellationToken)
    {
        var rule = _sets.FirstOrDefault(rule => rule.Key == key) ?? throw new RefusedException("bad_request");
        if (!MongoId.IsValidMongoId(magazine) || !gunsmith.IsMagazine(new MongoId(magazine)))
        {
            throw new RefusedException("bad_request");
        }

        var need = new Need(new MongoId(magazine), Math.Clamp(count, 0, Gunsmith.MostMagazines));
        var buyer = (Buyer)await Alone(() => GetBuyer(profileId, used), cancellationToken);
        var set = Afford(buyer, shelf => PlanSet(rule, shelf, need), CollectAll);
        return new { Set = set is null ? null : DescribeSet(set), Held = set?.Pieces.FirstOrDefault(piece => piece.Slot == "TacticalVest") is { } rig ? CountFit(rig.Tree.Tpl, need) : 0 };
    }

    /// <summary>How many fit in an empty rig, up to those needed</summary>
    private int CountFit(MongoId rig, Need need)
    {
        // It is in no inventory: only what it is matters here
        var spaces = (gunsmith.Get(rig)?.Properties?.Grids ?? []).Select(grid => new Space(grid.Name ?? "", grid.Properties?.CellsH ?? 0, grid.Properties?.CellsV ?? 0, grid.Properties?.Filters ?? []));
        return CountFit(spaces.Select(space => (space, new bool[space.Width, space.Height])), need);
    }

    /// <summary>How many more fit in the rig that is worn now, or nothing without one</summary>
    private int? CountInRig(PmcData pmc, MongoId magazine)
    {
        return GetMounted(pmc, GetEquipment(pmc), "TacticalVest") is { } rig
            ? CountFit(GetSpaces(pmc, rig).Select(space => (space, GetTaken(pmc, rig, space, null))), new Need(magazine, Gunsmith.MostMagazines))
            : null;
    }

    /// <summary>The places are taken in the same order as when the magazines are really put there</summary>
    private int CountFit(IEnumerable<(Space Space, bool[,] Taken)> places, Need need)
    {
        var properties = gunsmith.Get(need.Tpl)!.Properties!;
        var (width, height) = (properties.Width, properties.Height);
        var probe = new Item { Id = new MongoId(), Template = need.Tpl };
        var held = 0;
        foreach (var (space, taken) in places.Where(place => Accepts(place.Space, probe)))
        {
            for (var y = 0; y < space.Height; y++)
            {
                for (var x = 0; x < space.Width; x++)
                {
                    var isStraight = Fits(taken, x, y, width, height);
                    if (held == need.Count || !isStraight && !Fits(taken, x, y, height, width))
                    {
                        continue;
                    }

                    held++;
                    for (var column = 0; column < (isStraight ? width : height); column++)
                    {
                        for (var row = 0; row < (isStraight ? height : width); row++)
                        {
                            taken[x + column, y + row] = true;
                        }
                    }
                }
            }
        }

        return held;
    }

    private (TemplateItem Template, Style Style) FindBuild(string? weapon, string? style)
    {
        return (
            gunsmith.Weapons.FirstOrDefault(template => template.Id.ToString() == weapon) ?? throw new RefusedException("bad_request"),
            Gunsmith.Styles.FirstOrDefault(one => one.Name == style) ?? throw new RefusedException("bad_request")
        );
    }

    public Task<object> BuyKit(MongoId profileId, KitRequest request, CancellationToken cancellationToken)
    {
        return Change(
            profileId,
            pmc =>
            {
                var buyer = GetBuyer(profileId, request.Used);
                Weapon? weapon = null;
                GearSet? set = null;
                Piece? backpack = null;
                if (request.Weapon is not null)
                {
                    var (template, style) = FindBuild(request.Weapon, request.Style);
                    weapon = Afford(buyer, shelf => gunsmith.Build(template, shelf, style, new Wish(request.Sight ?? "auto", request.Quiet ?? "any", request.Magazine ?? "auto", request.Magazines)), Collect) ?? throw new RefusedException("kit_changed");
                }

                if (request.Set is not null)
                {
                    var rule = _sets.FirstOrDefault(rule => rule.Key == request.Set) ?? throw new RefusedException("bad_request");
                    var need = request.InRig && weapon is { Magazine: { } magazine, Spares: > 0 } ? new Need(magazine, weapon.Spares) : null;
                    set = Afford(buyer, shelf => PlanSet(rule, shelf, need), CollectAll) ?? throw new RefusedException("kit_changed");
                    backpack = request.Backpack switch
                    {
                        null => null,
                        "auto" => set.Backpack ?? throw new RefusedException("kit_changed"),
                        var id => FindBackpack(gunsmith.All.FirstOrDefault(template => template.Id.ToString() == id && gunsmith.Is(template, _backpack)) ?? throw new RefusedException("bad_request"), buyer.Shelf)
                            ?? throw new RefusedException("kit_changed"),
                    };
                }

                List<Purchased> weaponCosts = weapon is null ? [] : Collect(weapon).Bought;
                List<Purchased> setCosts = set is null ? [] : Collect(set).Bought;
                List<Purchased> backpackCosts = backpack is null ? [] : Collect([backpack], []).Bought;
                if (weaponCosts.Count + setCosts.Count == 0)
                {
                    throw new RefusedException("bad_request");
                }

                var total = weaponCosts.Concat(setCosts).Concat(backpackCosts).Sum(bought => bought.Ware.Roubles * bought.Count);
                if (
                    weapon is not null && GetMark(weaponCosts) != request.WeaponMark
                    || set is not null && GetMark(setCosts) != request.SetMark
                    || backpack is not null && GetMark(backpackCosts) != request.BackpackMark
                    || total > request.Total * 1.01 + 1
                )
                {
                    throw new RefusedException("kit_changed");
                }

                var pool = weaponCosts.SelectMany(bought => Take(profileId, pmc, bought)).ToList();
                var gearPool = setCosts.Concat(backpackCosts).SelectMany(bought => Take(profileId, pmc, bought)).ToList();
                List<Item> loose = [];
                List<Item> spares = [];
                if (set is not null)
                {
                    foreach (var piece in backpack is null ? set.Pieces : set.Pieces.Append(backpack))
                    {
                        var item = Assemble(profileId, pmc, piece.Tree, gearPool);
                        if (request.Equip)
                        {
                            Wear(profileId, pmc, item, piece.Slot);
                        }
                    }

                    var supplies = set.Supplies.Select(supply => supply.Ware.Tpl).ToHashSet();
                    loose.AddRange(gearPool.Where(item => supplies.Contains(item.Template)));
                }

                if (weapon is not null)
                {
                    var item = Assemble(profileId, pmc, weapon.Tree, pool);
                    (spares, var rounds) = LoadAll(profileId, pmc, weapon, item, pool);
                    loose.AddRange(rounds);
                    if (request.Equip)
                    {
                        Wear(profileId, pmc, item, weapon.Template.Properties!.WeapClass == "pistol" ? "Holster" : "FirstPrimaryWeapon");
                    }
                    else
                    {
                        Settle(profileId, pmc, item);
                    }
                }

                if (request.Equip)
                {
                    // Before the meds, that can go anywhere
                    string[] places = [.. request.InRig ? ["TacticalVest"] : Array.Empty<string>(), .. request.InBackpack ? ["Backpack"] : Array.Empty<string>()];
                    foreach (var item in spares)
                    {
                        Pocket(profileId, pmc, item, places);
                    }

                    foreach (var item in loose)
                    {
                        Pocket(profileId, pmc, item, ["TacticalVest", "Pockets", "Backpack"]);
                    }
                }

                return (new { ok = true }, null);
            },
            cancellationToken
        );
    }

    // ---- The market

    private Buyer GetBuyer(MongoId profileId, bool used)
    {
        var pmc = GetPmc(profileId);
        var level = pmc.Info?.Level ?? 0;
        Dictionary<MongoId, bool> tradable = [];
        Dictionary<MongoId, Dictionary<MongoId, Item>?> goods = [];
        var names = localeService.GetLocaleDb("en");
        var now = timeUtil.GetTimeStamp();
        var money = _currencies.ToDictionary(currency => currency, currency => GetMoney(pmc, currency));
        var least = used ? GoodState : 0.999;
        List<Ware> wares = [];
        foreach (var offer in offerService.GetOffers())
        {
            // Swaps, packs and what friends sell are left to the flea page
            if (
                offer.Items is not { Count: > 0 } items
                || offer.SellInOnePiece == true
                || offer.IsPlayerOffer()
                || offer.Requirements?.Take(2).ToList() is not [{ Count: > 0 } cost]
                || !_currencies.Contains(cost.TemplateId)
                || money[cost.TemplateId] < cost.Count
                || items.Min(GetState) is var state && state < least
            )
            {
                continue;
            }

            var left = offer.Quantity;
            if (offer.IsTraderOffer())
            {
                left = Math.Min(left, GetLeft(offer));
            }
            else if (offer.EndTime <= now + 60 || !items.All(item => IsTradable(item.Template)))
            {
                continue;
            }

            if (left > 0)
            {
                var seller = offer.IsTraderOffer() ? names.GetValueOrDefault($"{offer.User.Id} Nickname") ?? "" : "Flea";
                wares.Add(new Ware(offer, items[0].Template, cost.TemplateId, Math.Ceiling(cost.Count!.Value), offer.RequirementsCost ?? cost.Count.Value, left, seller, state));
            }
        }

        return new Buyer(pmc, new Shelf(wares.OrderBy(ware => ware.Roubles).ThenByDescending(ware => ware.State).ToLookup(ware => ware.Tpl), new HashSet<MongoId>()), money);

        bool IsTradable(MongoId tpl)
        {
            if (!tradable.TryGetValue(tpl, out var can))
            {
                tradable[tpl] = can = GetFleaLevel(tpl) is >= 0 and var needed && needed <= level;
            }

            return can;
        }

        // The same rules as for a single purchase, with the goods of each trader read once
        int GetLeft(RagfairOffer offer)
        {
            var trader = offer.User.Id;
            if (!goods.TryGetValue(trader, out var sold))
            {
                var isOpen = pmc.TradersInfo?.GetValueOrDefault(trader) is { } info && info.Unlocked != false;
                goods[trader] = sold = isOpen ? (traderAssortHelper.GetAssort(profileId, trader).Items ?? []).DistinctBy(item => item.Id).ToDictionary(item => item.Id) : null;
            }

            if (sold is null || !sold.TryGetValue(offer.Root, out var item) || !pmc.ProfileMeetsTraderLoyaltyLevelToBuyOffer(offer))
            {
                return 0;
            }

            var most = (int)Math.Min(int.MaxValue / 2, item.Upd?.StackObjectsCount ?? int.MaxValue / 2);
            return item.Upd?.BuyRestrictionMax is { } max and > 0
                ? Math.Min(most, (int)(traderHelper.GetAccountTypeAdjustedTraderPurchaseLimit(max, pmc.Info?.GameVersion ?? "") - (item.Upd.BuyRestrictionCurrent ?? 0)))
                : most;
        }
    }

    /// <summary>
    ///     How much is left of an item compared with a new one, from 0 to 1. A repair lowers the most it can have, so that counts
    ///     as well: 60 of 60 is not new when it was made with 100.
    /// </summary>
    private double GetState(Item item)
    {
        var made = gunsmith.Get(item.Template)?.Properties;
        return item.Upd switch
        {
            { Repairable: { } value } => Compare(Math.Min(value.Durability ?? double.MaxValue, value.MaxDurability ?? double.MaxValue), made?.MaxDurability),
            { MedKit.HpResource: { } value } => Compare(value, made?.MaxHpResource),
            _ => 1,
        };

        static double Compare(double now, double? whole)
        {
            return whole > 0 ? Math.Clamp(now / whole.Value, 0, 1) : 1;
        }
    }

    /// <summary>A plan that can be paid and bought: without a foreign currency or a part there is not enough of</summary>
    private static T? Afford<T>(Buyer buyer, Func<Shelf, T?> plan, Func<T, Basket> collect)
        where T : class
    {
        var shelf = buyer.Shelf;
        for (var tries = 0; tries < 12; tries++)
        {
            if (plan(shelf) is not { } done)
            {
                return null;
            }

            var basket = collect(done);
            var missing = GetCosts(basket.Bought).Where(cost => cost.Key != Money.ROUBLES && cost.Value > buyer.Money[cost.Key]).Select(cost => cost.Key).Concat(basket.Short).ToList();
            if (missing.Count == 0)
            {
                return done;
            }

            shelf = missing.Aggregate(shelf, (now, one) => now.But(one));
        }

        return null;
    }

    private static Dictionary<MongoId, double> GetCosts(List<Purchased> bought)
    {
        return bought.GroupBy(one => one.Ware.Currency).ToDictionary(group => group.Key, group => group.Sum(one => one.Ware.Cost * one.Count));
    }

    /// <summary>Changes when any piece or its number does</summary>
    private static string GetMark(List<Purchased> bought)
    {
        var text = string.Join(',', bought.Select(one => $"{one.Ware.Tpl}x{one.Count}").Order());
        return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(text)))[..16];
    }

    // ---- Planning

    private static readonly Style _plain = new("", 0, 0, 0);

    /// <summary>What to buy for a tree. Parts that come with its base are not bought again.</summary>
    private static IEnumerable<(Node Node, bool IsIncluded)> Sort(Node tree, Ware start)
    {
        var included = start.Offer.Items!.Skip(1).GroupBy(item => item.Template).ToDictionary(group => group.Key, group => group.Count());
        foreach (var node in tree.All.Skip(1))
        {
            var left = included.GetValueOrDefault(node.Tpl);
            included[node.Tpl] = left - 1;
            yield return (node, left > 0);
        }
    }

    private static Basket Collect(Weapon weapon)
    {
        var parts = GetMissing(weapon.Tree, weapon.Base);
        if (weapon.Magazine is { } magazine)
        {
            parts.AddRange(Enumerable.Repeat(magazine, weapon.Spares));
        }

        List<Purchased> chosen = [new(weapon.Base, 1)];
        if (weapon.Rounds is { } rounds)
        {
            chosen.Add(new Purchased(rounds, weapon.RoundCount));
        }

        return Fill(chosen, parts, weapon.Shelf);
    }

    private static Basket Collect(GearSet set)
    {
        return Collect(set.Pieces, set.Supplies);
    }

    /// <summary>With its own backpack, so that the money is enough for that too</summary>
    private static Basket CollectAll(GearSet set)
    {
        return Collect(set.Backpack is null ? set.Pieces : [.. set.Pieces, set.Backpack], set.Supplies);
    }

    private static Basket Collect(List<Piece> pieces, List<Supply> supplies)
    {
        List<Purchased> chosen = [.. pieces.Select(piece => new Purchased(piece.Base, 1)), .. supplies.Select(supply => new Purchased(supply.Ware, supply.Count))];
        return pieces.Count == 0 ? new Basket(chosen, []) : Fill(chosen, pieces.SelectMany(piece => GetMissing(piece.Tree, piece.Base)).ToList(), pieces[0].Shelf);
    }

    private static readonly MongoId _anything = new("54009119af1c881c07000029");

    /// <summary>Some only take one kind of things, like the medical backpack</summary>
    private static bool IsLimited(TemplateItem template)
    {
        return template.Properties?.Grids?.Any() == true
            && template.Properties.Grids.All(grid => grid.Properties?.Filters?.SelectMany(filter => filter.Filter ?? []).ToList() is { Count: > 0 } taken && !taken.Contains(_anything));
    }

    private Piece? FindBackpack(TemplateItem template, Shelf shelf)
    {
        if (shelf.Find(template.Id) is not { } start)
        {
            return null;
        }

        var included = start.Offer.Items!.Skip(1).Select(item => item.Template).ToHashSet();
        return gunsmith.Solve(template.Id, shelf, _plain, included, _ => null) is { } tree ? new Piece("Backpack", tree, start, 0, shelf) : null;
    }

    private static List<MongoId> GetMissing(Node tree, Ware start)
    {
        return Sort(tree, start).Where(part => !part.IsIncluded).Select(part => part.Node.Tpl).ToList();
    }

    /// <summary>The same part may have to come from several sellers</summary>
    private static Basket Fill(List<Purchased> chosen, List<MongoId> parts, Shelf shelf)
    {
        List<MongoId> missing = [];
        foreach (var group in parts.GroupBy(tpl => tpl))
        {
            var left = group.Count();
            foreach (var ware in shelf.All(group.Key))
            {
                var count = Math.Min(left, ware.Left);
                chosen.Add(new Purchased(ware, count));
                left -= count;
                if (left == 0)
                {
                    break;
                }
            }

            if (left > 0)
            {
                missing.Add(group.Key);
            }
        }

        return new Basket(chosen, missing);
    }

    private GearSet? PlanSet(SetRule rule, Shelf shelf, Need? need = null)
    {
        List<Piece> pieces = [];
        var style = _plain with { Money = rule.Money };

        var rigs = Rate(_vest, "TacticalVest");
        if (need is not null && rigs.Count > 0)
        {
            var held = rigs.ToDictionary(rated => rated, rated => CountFit(rated.Piece.Tree.Tpl, need));
            var most = held.Values.Max();
            rigs = rigs.Where(rated => held[rated] == most).ToList();
        }

        var vests = Rate(_armor, "ArmorVest");
        var armoredRig = rigs.Where(rated => rated.Piece.Class > 0).MaxBy(rated => rated.Worth);
        var plainRig = rigs.Where(rated => rated.Piece.Class == 0).MaxBy(rated => rated.Worth);
        var vest = vests.Where(rated => rated.Piece.Class > 0).MaxBy(rated => rated.Worth);
        if (vest is not null && plainRig is not null && (armoredRig is null || vest.Worth + plainRig.Worth >= armoredRig.Worth))
        {
            pieces.AddRange([vest.Piece, plainRig.Piece]);
        }
        else if (armoredRig is not null)
        {
            pieces.Add(armoredRig.Piece);
        }
        else if (plainRig is not null)
        {
            pieces.Add(plainRig.Piece);
        }

        var helmet = Rate(_headwear, "Headwear").Where(rated => rated.Piece.Class > 0 && gunsmith.Get(rated.Piece.Tree.Tpl)!.Properties!.BlocksEarpiece != true).MaxBy(rated => rated.Worth)?.Piece;
        if (helmet is not null)
        {
            pieces.Add(helmet);
        }

        // Nothing tells which headset hears best, so the price list of the game does
        var headsets = Rate(_headphones, "Earpiece").Where(rated => helmet is null || !Clash(helmet.Tree.Tpl, rated.Piece.Tree.Tpl));
        var headset = headsets.MaxBy(rated => (handbookHelper.GetTemplatePrice(rated.Piece.Tree.Tpl) - rated.Piece.Base.Roubles * rule.Money * 20) / 1000)?.Piece;
        if (headset is not null)
        {
            pieces.Add(headset);
        }

        var backpack = Rate(_backpack, "Backpack").Where(rated => !IsLimited(gunsmith.Get(rated.Piece.Tree.Tpl)!)).MaxBy(rated => rated.Worth)?.Piece;
        var supplies = rule
            .Supplies.Select(supply =>
                supply.Any.Select(tpl => shelf.Find(new MongoId(tpl), supply.Count)).Where(ware => ware is not null).Select(ware => new Supply(ware!, supply.Count)).FirstOrDefault()
            )
            .Where(supply => supply is not null)
            .Select(supply => supply!)
            .ToList();
        return pieces.Count == 0 ? null : new GearSet(rule.Key, pieces, backpack, supplies, shelf);

        bool Clash(MongoId one, MongoId other)
        {
            return gunsmith.Get(one)?.Properties?.ConflictingItems?.Contains(other) == true || gunsmith.Get(other)?.Properties?.ConflictingItems?.Contains(one) == true;
        }

        List<Rated> Rate(MongoId group, string slot)
        {
            List<Rated> rated = [];
            foreach (var template in gunsmith.All)
            {
                if (!gunsmith.Is(template, group) || shelf.Find(template.Id) is not { } start)
                {
                    continue;
                }

                var included = start.Offer.Items!.Skip(1).Select(item => item.Template).ToHashSet();
                if (gunsmith.Solve(template.Id, shelf, style, included, GetPlateWorth) is not { } tree)
                {
                    continue;
                }

                var properties = template.Properties!;
                var plates = tree.All.Skip(1).Select(node => gunsmith.Get(node.Tpl)!.Properties!).ToList();
                var plate = plates.Select(part => part.ArmorClass ?? 0).DefaultIfEmpty(0).Max();
                var soft = (properties.Slots ?? [])
                    .Where(Gunsmith.IsFixed)
                    .Select(part => part.Properties!.Filters!.Select(filter => filter.Plate is { } tpl ? gunsmith.Get(tpl)?.Properties?.ArmorClass ?? 0 : 0).DefaultIfEmpty(0).Max())
                    .ToList();
                var protection = Math.Max(properties.ArmorClass ?? 0, soft.DefaultIfEmpty(0).Max());
                var cells = (properties.Grids ?? []).Sum(grid => (grid.Properties?.CellsH ?? 0) * (grid.Properties?.CellsV ?? 0));
                var weight = properties.Weight + plates.Sum(part => part.Weight);
                var price = start.Roubles + Sort(tree, start).Where(part => !part.IsIncluded).Sum(part => shelf.Find(part.Node.Tpl)?.Roubles ?? 0);
                var worth =
                    plates.Sum(part => part.ArmorClass ?? 0) * rule.Armor * 0.4
                    + protection * rule.Armor * 0.6
                    + soft.Count * rule.Armor * 0.1
                    + Math.Min(cells, rule.MostRoom) * rule.Room
                    - (weight + Math.Abs(properties.SpeedPenaltyPercent ?? 0)) * rule.Lightness * 0.6
                    - price / 1000 * rule.Money;
                rated.Add(new Rated(new Piece(slot, tree, start, Math.Max(plate, protection), shelf), worth));
            }

            return rated;
        }

        double? GetPlateWorth(TemplateItem part)
        {
            var properties = part.Properties!;
            return properties is { ArmorClass: > 0 } && properties.ArmorPlateColliders?.Any() == true ? properties.ArmorClass.Value * rule.Armor * 0.4 - properties.Weight * rule.Lightness * 0.6 : null;
        }
    }

    // ---- Telling the page

    private object DescribeCosts(List<Purchased> bought)
    {
        return GetCosts(bought).ToDictionary(cost => cost.Key.ToString(), cost => cost.Value);
    }

    private static object DescribePart(Node node, Ware? ware, int count = 1)
    {
        return new { Tpl = node.Tpl.ToString(), Count = count, Price = ware is null ? 0 : ware.Roubles * count, Seller = ware?.Seller, State = ware is null ? 100 : (int)Math.Floor(ware.State * 100 + 0.01) };
    }

    private object DescribeWeapon(Style style, Weapon weapon)
    {
        var bought = Collect(weapon).Bought;
        var stock = weapon.Base.Offer.Items!.Skip(1).Select(item => gunsmith.Get(item.Template)?.Properties).Where(part => part is not null).ToList();
        var properties = weapon.Template.Properties!;
        var mounted = weapon.Tree.All.Skip(1).Select(node => gunsmith.Get(node.Tpl)!.Properties!).ToList();
        var magazine = weapon.Magazine is { } tpl && weapon.Spares > 0 ? bought.FirstOrDefault(one => one.Ware.Tpl == tpl)?.Ware : null;
        var look = looks.Plan(weapon.Tree).Look;
        return new
        {
            Id = weapon.Template.Id.ToString(),
            Look = looks.IsDrawn(look) ? look : null,
            Style = style.Name,
            Kind = properties.WeapClass,
            Caliber = properties.AmmoCaliber?.Replace("Caliber", ""),
            Recoil = Math.Round(weapon.Recoil),
            Ergonomics = Math.Round(weapon.Ergonomics),
            StockRecoil = Math.Round((properties.RecoilForceUp ?? 0) * (1 + stock.Sum(part => part!.Recoil ?? 0) / 100)),
            StockErgonomics = Math.Round(Math.Clamp((properties.Ergonomics ?? 0) + stock.Sum(part => part!.Ergonomics ?? 0), 0, 100)),
            Rate = properties.WeapFireType?.Any(mode => mode.ToString() is "fullauto" or "burst") == true ? properties.BFirerate ?? 0 : Math.Min(properties.SingleFireRate ?? 0, 300),
            Modes = (properties.WeapFireType ?? []).Select(mode => mode.ToString()).ToList(),
            IsBolt = properties.BoltAction == true,
            RecoilBack = Math.Round((properties.RecoilForceBack ?? 0) * (1 + mounted.Sum(part => part.Recoil ?? 0) / 100)),
            Weight = Math.Round(properties.Weight + mounted.Sum(part => part.Weight), 2),
            Speed = Math.Round((weapon.Rounds is { } shot ? gunsmith.Get(shot.Tpl)?.Properties?.InitialSpeed ?? 0 : 0) * (1 + ((properties.Velocity ?? 0) + mounted.Sum(part => part.Velocity ?? 0)) / 100)),
            Range = properties.BEffDist ?? 0,
            weapon.Capacity,
            weapon.Spares,
            weapon.CanSwap,
            weapon.MostMagazines,
            SpareSeller = magazine?.Seller,
            Sight = weapon.Sight?.ToString(),
            Tactical = weapon.Tactical?.ToString(),
            weapon.IsQuiet,
            Magazine = weapon.Magazine?.ToString(),
            Round = weapon.Rounds is { } rounds ? DescribePart(new Node(rounds.Tpl), rounds, weapon.RoundCount) : null,
            Base = DescribePart(weapon.Tree, weapon.Base),
            Parts = Sort(weapon.Tree, weapon.Base).Select(part => DescribePart(part.Node, part.IsIncluded ? null : weapon.Shelf.Find(part.Node.Tpl))).ToList(),
            Costs = DescribeCosts(bought),
            Total = bought.Sum(one => one.Ware.Roubles * one.Count),
            Mark = GetMark(bought),
        };
    }

    private object DescribeBackpack(Piece piece)
    {
        var properties = gunsmith.Get(piece.Tree.Tpl)!.Properties!;
        var bought = Collect([piece], []).Bought;
        return new
        {
            Base = DescribePart(piece.Tree, piece.Base),
            Grids = (properties.Grids ?? []).Select(grid => new[] { grid.Properties?.CellsH ?? 0, grid.Properties?.CellsV ?? 0 }).ToList(),
            IsLimited = IsLimited(gunsmith.Get(piece.Tree.Tpl)!),
            Weight = Math.Round(properties.Weight, 2),
            Ergonomics = properties.WeaponErgonomicPenalty ?? 0,
            Speed = properties.SpeedPenaltyPercent ?? 0,
            Turning = properties.MousePenalty ?? 0,
            Costs = DescribeCosts(bought),
            Total = bought.Sum(one => one.Ware.Roubles * one.Count),
            Mark = GetMark(bought),
        };
    }

    private object DescribeSet(GearSet set)
    {
        var bought = Collect(set).Bought;
        return new
        {
            set.Key,
            Pieces = set
                .Pieces.Select(piece => new
                {
                    piece.Slot,
                    piece.Class,
                    Base = DescribePart(piece.Tree, piece.Base),
                    Parts = Sort(piece.Tree, piece.Base).Select(part => DescribePart(part.Node, part.IsIncluded ? null : piece.Shelf.Find(part.Node.Tpl))).ToList(),
                })
                .ToList(),
            Backpack = set.Backpack is null ? null : DescribeBackpack(set.Backpack),
            Supplies = set.Supplies.Select(supply => DescribePart(new Node(supply.Ware.Tpl), supply.Ware, supply.Count)).ToList(),
            Costs = DescribeCosts(bought),
            Total = bought.Sum(one => one.Ware.Roubles * one.Count),
            Mark = GetMark(bought),
        };
    }

    // ---- Buying and putting together

    /// <summary>Buy and tell what came, with all its parts</summary>
    private List<Item> Take(MongoId profileId, PmcData pmc, Purchased bought)
    {
        var before = pmc.Inventory!.Items!.Select(item => item.Id).ToHashSet();
        Purchase(profileId, pmc, bought.Ware.Offer, bought.Count);
        return pmc.Inventory.Items!.Where(item => !before.Contains(item.Id) && !_currencies.Contains(item.Template)).ToList();
    }

    /// <summary>Put a tree together from the items just bought, and take out of the pool those that were used</summary>
    private Item Assemble(MongoId profileId, PmcData pmc, Node tree, List<Item> pool)
    {
        var root = pool.FirstOrDefault(item => item.Template == tree.Tpl && IsPlaced(item)) ?? throw new RefusedException("refused");
        pool.Remove(root);
        Dictionary<Node, Item> done = new() { [tree] = root };

        // What is already in its place stays there
        Keep(tree, root);
        Finish(tree, root);
        return root;

        void Keep(Node node, Item item)
        {
            foreach (var (slot, wanted) in node.Slots)
            {
                if (GetMounted(pmc, item, slot) is { } mounted && mounted.Template == wanted.Tpl)
                {
                    pool.Remove(mounted);
                    done[wanted] = mounted;
                    Keep(wanted, mounted);
                }
            }
        }

        void Finish(Node node, Item item)
        {
            foreach (var slot in GetSlots(item).Where(slot => !IsFixedSlot(slot)))
            {
                var wanted = node.Slots.GetValueOrDefault(slot.Name!);
                var mounted = GetMounted(pmc, item, slot.Name!);
                if (mounted is not null && (wanted is null || !done.ContainsKey(wanted)))
                {
                    PutAway(profileId, pmc, mounted);
                }
            }

            foreach (var (slot, wanted) in node.Slots)
            {
                if (!done.TryGetValue(wanted, out var part))
                {
                    part = pool.FirstOrDefault(other => other.Template == wanted.Tpl) ?? throw new RefusedException("refused");
                    pool.Remove(part);
                    MoveTo(profileId, pmc, part, item.Id.ToString(), slot, null, outputHolder.GetOutput(profileId));
                    done[wanted] = part;
                    Keep(wanted, part);
                }

                Finish(wanted, part);
            }
        }
    }

    private void PutAway(MongoId profileId, PmcData pmc, Item item)
    {
        CheckCanTake(pmc, item);
        var place = FindFreePlace(pmc, item, GetStashItem(pmc)) ?? throw new RefusedException("no_space");
        MoveTo(profileId, pmc, item, place.Parent, place.Slot, place.Location, outputHolder.GetOutput(profileId));
    }

    /// <summary>A weapon that grew may need another place in the stash</summary>
    private void Settle(MongoId profileId, PmcData pmc, Item item)
    {
        try
        {
            CheckStillFits(pmc, item);
        }
        catch (RefusedException)
        {
            PutAway(profileId, pmc, item);
        }
    }

    /// <summary>Fill the magazine of the weapon and the spare ones. Tells what is left to carry.</summary>
    private (List<Item> Spares, List<Item> Rounds) LoadAll(MongoId profileId, PmcData pmc, Weapon weapon, Item item, List<Item> pool)
    {
        if (weapon.Rounds is not { } bought)
        {
            return (weapon.Magazine is { } empty ? pool.Where(other => other.Template == empty && IsPlaced(other)).Take(weapon.Spares).ToList() : [], []);
        }

        var spares = weapon.Magazine is { } tpl ? pool.Where(other => other.Template == tpl && IsPlaced(other)).Take(weapon.Spares).ToList() : [];
        var mounted = GetParts(pmc, item, false).FirstOrDefault(part => part.Template == weapon.Magazine);
        foreach (var magazine in spares.Prepend(mounted).Where(magazine => magazine is not null && GetRoundsSlot(magazine) is not null))
        {
            while (GetRoom(pmc, magazine!) > 0 && GetStack() is { } stack && GetLoadProblem(pmc, stack, magazine!) is null)
            {
                Fill(profileId, pmc, stack, magazine!);
            }
        }

        return (spares, pool.Where(other => other.Template == bought.Tpl && IsLoose(other)).ToList());

        Item? GetStack()
        {
            return pool.FirstOrDefault(other => other.Template == bought.Tpl && IsLoose(other));
        }

        // A stack poured whole into a magazine is gone, or is now in it
        bool IsLoose(Item stack)
        {
            return IsPlaced(stack) && pmc.Inventory!.Items!.Contains(stack);
        }
    }

    /// <summary>Put something on. What was there, and what cannot be worn with it, goes to the stash as it is.</summary>
    private void Wear(MongoId profileId, PmcData pmc, Item item, string slotName)
    {
        var body = GetEquipment(pmc);
        var slot = GetSlots(body).FirstOrDefault(slot => slot.Name == slotName) ?? throw new RefusedException("bad_place");
        if (GetMounted(pmc, body, slotName) is { } old)
        {
            PutAway(profileId, pmc, old);
        }

        for (var tries = 0; tries < 8; tries++)
        {
            var problem = GetMountProblem(pmc, item, body, slot);
            if (problem is null)
            {
                MoveTo(profileId, pmc, item, body.Id.ToString(), slotName, null, outputHolder.GetOutput(profileId));
                return;
            }

            var enemy = problem.StartsWith("conflict:") ? GetParts(pmc, body, true).FirstOrDefault(part => part.Template.ToString() == problem[9..]) : null;
            while (enemy is not null && enemy.ParentId != body.Id.ToString())
            {
                enemy = GetParent(pmc, enemy);
            }

            if (enemy is null)
            {
                throw new RefusedException(problem);
            }

            PutAway(profileId, pmc, enemy);
        }

        throw new RefusedException("refused");
    }

    /// <summary>In the first of the places with room. What does not fit stays in the stash.</summary>
    private void Pocket(MongoId profileId, PmcData pmc, Item item, string[] places)
    {
        var body = GetEquipment(pmc);
        foreach (var name in places)
        {
            if (GetMounted(pmc, body, name) is { } container && FindFreePlace(pmc, item, container) is { } place)
            {
                MoveTo(profileId, pmc, item, place.Parent, place.Slot, place.Location, outputHolder.GetOutput(profileId));
                return;
            }
        }
    }
}
