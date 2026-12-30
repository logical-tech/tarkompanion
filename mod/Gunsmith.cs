using SPTarkov.DI.Annotations;
using SPTarkov.Server.Core.Models.Common;
using SPTarkov.Server.Core.Models.Eft.Common.Tables;
using SPTarkov.Server.Core.Models.Eft.Ragfair;
using SPTarkov.Server.Core.Models.Spt.Tables;

namespace Tarkompanion;

/// <summary>Something for sale for money that this profile may buy now. State is 1 when all of it is as good as new.</summary>
public sealed record Ware(RagfairOffer Offer, MongoId Tpl, MongoId Currency, double Cost, double Roubles, int Left, string Seller, double State);

/// <summary>All that can be bought, the cheapest first for each item. Without are currencies or items left out.</summary>
public sealed class Shelf(ILookup<MongoId, Ware> wares, IReadOnlySet<MongoId> without)
{
    public Shelf But(MongoId left)
    {
        return new Shelf(wares, new HashSet<MongoId>(without) { left });
    }

    public IEnumerable<Ware> All(MongoId tpl)
    {
        return without.Contains(tpl) ? [] : wares[tpl].Where(ware => !without.Contains(ware.Currency));
    }

    public Ware? Find(MongoId tpl, int count = 1)
    {
        return All(tpl).FirstOrDefault(ware => ware.Left >= count);
    }

    /// <summary>For what comes in several pieces: when nobody has enough, the most there is</summary>
    public Ware? FindMost(MongoId tpl)
    {
        return All(tpl).MaxBy(ware => ware.Left);
    }
}

/// <summary>A part and what goes on it</summary>
public sealed class Node(MongoId tpl)
{
    public MongoId Tpl { get; } = tpl;
    public Dictionary<string, Node> Slots { get; } = [];

    public IEnumerable<Node> All => Slots.Values.SelectMany(node => node.All).Prepend(this);

    public Node Copy()
    {
        var copy = new Node(Tpl);
        foreach (var (slot, node) in Slots)
        {
            copy.Slots[slot] = node.Copy();
        }

        return copy;
    }
}

/// <summary>How much recoil, handling and money count when two parts are compared. Money is for each thousand roubles.</summary>
public sealed record Style(string Name, double Recoil, double Ergonomics, double Money);

/// <summary>
///     Aim is the kind of sight, auto, close or long, or the id of the very one that is wanted. Quiet is any, yes or no.
///     Magazine is auto or the id of one, and Magazines how many in all with the one in the weapon, 0 to leave it to us.
/// </summary>
public sealed record Wish(string Aim, string Quiet, string Magazine = "auto", int Magazines = 0);

/// <summary>A magazine that fits a weapon. Loading is how much longer it takes to fill, in percent.</summary>
public sealed record MagazineChoice(MongoId Tpl, int Capacity, double Ergonomics, double Loading, double Jam, double Price);

/// <summary>A sight that fits a weapon. Kind is close, long or special for night and thermal ones.</summary>
public sealed record SightChoice(MongoId Tpl, string Kind, double Zoom, double Price);

/// <summary>A weapon ready to be bought, with its rounds</summary>
public sealed record Weapon(TemplateItem Template, Node Tree, Ware Base, double Recoil, double Ergonomics, MongoId? Sight, MongoId? Tactical, bool IsQuiet, MongoId? Magazine, int Capacity, int Spares, bool CanSwap, int MostMagazines, Ware? Rounds, int RoundCount, Shelf Shelf);

/// <summary>
///     Finds the best parts for a weapon among those on sale. A weapon is a tree: the best part for a slot is the one that is
///     worth most together with the best parts that go on it. Parts that cannot stay together are tried without each other.
/// </summary>
[Injectable(InjectionType.Singleton)]
public class Gunsmith(TemplateTable templateTable)
{
    public static readonly Style[] Styles = [new("recoil", 1, 0.2, 0.002), new("balanced", 0.7, 0.7, 0.002), new("cheap", 0.8, 0.4, 0.08)];

    public const int MostMagazines = 10;
    private const int MostTries = 80;
    private const int MostSteps = 150;
    private const int MostDepth = 9;
    private static readonly MongoId _sights = new("5448fe7a4bdc2d6f028b456b");
    private static readonly MongoId _ironSight = new("55818ac54bdc2d5b648b456e");
    private static readonly MongoId _collimator = new("55818ad54bdc2ddc698b4569");
    private static readonly MongoId _compactCollimator = new("55818acf4bdc2dde698b456b");
    private static readonly MongoId _assaultScope = new("55818add4bdc2d5b648b456f");
    private static readonly MongoId _opticScope = new("55818ae44bdc2dde698b456c");
    private static readonly MongoId _mount = new("55818b224bdc2dde698b456f");
    private static readonly MongoId _master = new("55802f4a4bdc2ddb688b4569");
    private static readonly MongoId _receiver = new("55818a304bdc2db5418b457d");
    private static readonly MongoId _magazine = new("5448bc234bdc2d3c308b4569");
    private static readonly MongoId _cylinder = new("610720f290b75a49ff2e5e25");

    private static readonly MongoId _suppressor = new("550aa4cd4bdc2dd8348b456c");
    private static readonly MongoId _auxiliary = new("5a74651486f7744e73386dd1");

    /// <summary>Their numbers only make a weapon worse, so they are chosen apart. The grenade launchers are left out.</summary>
    private static readonly MongoId[] _extras =
    [
        _sights,
        new("55818b014bdc2ddc698b456b"),
        new("55818b084bdc2d5b648b4571"),
        new("55818b0e4bdc2dde698b456e"),
        new("55818b164bdc2ddc698b456c"),
    ];

    /// <summary>
    ///     What a device on the rail is worth. The game only says how many modes it has, so this comes from what they do: laser
    ///     and light, laser one can see and infrared, light alone, laser alone, and last what needs night vision.
    /// </summary>
    private static readonly Dictionary<MongoId, double> _devices = new()
    {
        [new("646f62fee779812413011ab7")] = 4, // 2D
        [new("57d17c5e2459775a5c57d17d")] = 4, // WF501B
        [new("59d790f486f77403cb06aec6")] = 4, // XHP35
        [new("689c887cd18a3665b8045743")] = 4, // M600U
        [new("5cc9c20cd7f00c001336c65d")] = 6, // TBL
        [new("5a800961159bd4315e3a1657")] = 10, // GTL 21
        [new("56def37dd2720bec348b456a")] = 10, // X400U
        [new("5d10b49bd7ad1a1a560708b0")] = 0.5, // AN/PEQ-2
        [new("5c06595c0db834001a66af6c")] = 8, // LA-5B/PEQ
        [new("544909bb4bdc2d6f028b4577")] = 8, // AN/PEQ-15
        [new("560d657b4bdc2da74d8b4572")] = 10, // Klesch-2P
        [new("6272379924e29f06af4d5ecb")] = 10, // BaldrPro
        [new("5c5952732e2216398b5abda2")] = 8, // Perst-3
        [new("5d2369418abbc306c62e0c80")] = 10, // DBAL-PL
        [new("57fd23e32459772d0805bcf1")] = 8, // LS321
        [new("5b3a337e5acfc4704b4a19a0")] = 4, // Klesch-2U
        [new("5a7b483fe899ef0016170d15")] = 4, // XC1
        [new("5a5f1ce64f39f90b401987bc")] = 0.5, // K-2IKS
        [new("5c079ed60db834001a66b372")] = 6, // TT PLS
        [new("626becf9582c3e319310b837")] = 4, // WMX200
        [new("6272370ee4013c5d7e31f418")] = 10, // BaldrPro
        [new("68bedc0365e7dcf94f0cb0fc")] = 8, // AN/PEQ-15
        [new("6a186ccfbe0d66d438005e4e")] = 8, // NGAL
        [new("644a3df63b0b6f03e101e065")] = 8, // MAWL-C1+
        [new("5b07dd285acfc4001754240d")] = 4, // LAS/TAC 2
        [new("61605d88ffa6e502ac5e7eeb")] = 8, // RAPTAR
    };

    private static readonly HashSet<string> _longRange = ["marksmanRifle", "sniperRifle"];
    public static readonly HashSet<string> Kinds = ["assaultRifle", "assaultCarbine", "smg", "machinegun", "marksmanRifle", "sniperRifle", "shotgun", "pistol"];

    public TemplateItem? Get(MongoId tpl)
    {
        return templateTable.Items.GetValueOrDefault(tpl);
    }

    public IEnumerable<TemplateItem> Weapons =>
        templateTable.Items.Values.Where(template =>
            template.Type != "Node" && template.Properties is { WeapClass: { } kind, IsStationaryWeapon: not true } && Kinds.Contains(kind)
        );

    public IEnumerable<TemplateItem> All => templateTable.Items.Values.Where(template => template.Type != "Node" && template.Properties is not null);

    public bool Is(TemplateItem? template, MongoId group)
    {
        for (var (now, depth) = (template, 0); now is not null && depth < 12; now = Get(now.Parent), depth++)
        {
            if (now.Id == group || now.Parent == group)
            {
                return true;
            }
        }

        return false;
    }

    // ---- Trees

    private sealed record Choice(Node Tree, double Worth);

    private sealed class Search(Shelf shelf, Style style, IReadOnlySet<MongoId> included, HashSet<MongoId> without)
    {
        public Shelf Shelf { get; } = shelf;
        public Style Style { get; } = style;
        public IReadOnlySet<MongoId> Included { get; } = included;
        public HashSet<MongoId> Without { get; } = without;
        public Dictionary<MongoId, Choice?> Known { get; } = [];
        public HashSet<MongoId> Open { get; } = [];

        public Search But(MongoId tpl)
        {
            return new Search(Shelf, Style, Included, new HashSet<MongoId>(Without) { tpl });
        }

        /// <summary>What its price takes away, or nothing when it cannot be had</summary>
        public double? GetPrice(MongoId tpl)
        {
            return Without.Contains(tpl) ? null
                : Included.Contains(tpl) ? 0
                : Shelf.Find(tpl) is { } ware ? ware.Roubles / 1000 * Style.Money
                : null;
        }
    }

    /// <summary>
    ///     The best build of an item. Worth gives the value of a part by itself, or nothing for one that is only taken when its
    ///     slot has to be filled.
    /// </summary>
    public Node? Solve(MongoId root, Shelf shelf, Style style, IReadOnlySet<MongoId> included, Func<TemplateItem, double?> worth)
    {
        return Solve(root, new Search(shelf, style, included, []), worth);
    }

    private Node? Solve(MongoId root, Search first, Func<TemplateItem, double?> worth)
    {
        // Leaving a part out can only make a build worse, so the first one without conflicts is the best there is
        var queue = new PriorityQueue<(Search Search, Choice Choice), double>();
        Push(first);
        HashSet<string> seen = [];
        for (var tries = 0; tries < MostTries && queue.TryDequeue(out var best, out _); tries++)
        {
            if (FindConflict(best.Choice.Tree) is not { } conflict)
            {
                return best.Choice.Tree;
            }

            foreach (var tpl in new[] { conflict.One, conflict.Other }.Where(tpl => tpl != root))
            {
                var next = best.Search.But(tpl);
                if (seen.Add(string.Join(',', next.Without.Select(id => id.ToString()).Order())))
                {
                    Push(next);
                }
            }
        }

        // Too many parts against each other to try them all: settle one conflict at a time, always the way that costs less
        if (!queue.TryDequeue(out var now, out _))
        {
            return null;
        }

        for (var steps = 0; steps < MostSteps; steps++)
        {
            if (FindConflict(now.Choice.Tree) is not { } conflict)
            {
                return now.Choice.Tree;
            }

            var ways = new[] { conflict.One, conflict.Other }
                .Where(tpl => tpl != root)
                .Select(tpl => now.Search.But(tpl))
                .Select(search => (Search: search, Choice: Choose(Get(root)!, search, worth, 0)))
                .Where(way => way.Choice is not null)
                .ToList();
            if (ways.Count == 0)
            {
                return null;
            }

            var better = ways.MaxBy(way => way.Choice!.Worth);
            now = (better.Search, better.Choice!);
        }

        return null;

        void Push(Search search)
        {
            if (Choose(Get(root)!, search, worth, 0) is { } choice)
            {
                queue.Enqueue((search, choice), -choice.Worth);
            }
        }
    }

    private Choice? Choose(TemplateItem template, Search search, Func<TemplateItem, double?> worth, int depth)
    {
        if (search.Known.TryGetValue(template.Id, out var known))
        {
            return known;
        }

        if (depth > MostDepth || !search.Open.Add(template.Id))
        {
            return null;
        }

        var tree = new Node(template.Id);
        var total = 0.0;
        var isWhole = true;
        foreach (var slot in template.Properties?.Slots ?? [])
        {
            // Sights are chosen at the end, and need the place free
            if (IsFixed(slot) || slot.Required != true && slot.Name?.StartsWith("mod_scope") == true)
            {
                continue;
            }

            Choice? best = null;
            foreach (var tpl in GetAccepted(slot))
            {
                if (search.GetPrice(tpl) is not { } price || Get(tpl) is not { } part)
                {
                    continue;
                }

                var own = worth(part);
                if (own is null && slot.Required != true)
                {
                    continue;
                }

                if (Choose(part, search, worth, depth + 1) is not { } choice)
                {
                    continue;
                }

                // A mount is there to hold something
                if (slot.Required != true && Is(part, _mount) && choice.Tree.All.All(node => Is(Get(node.Tpl), _mount)))
                {
                    continue;
                }

                var value = choice.Worth + (own ?? -5) - price;
                if ((slot.Required == true || value > 0.01) && (best is null || value > best.Worth))
                {
                    best = new Choice(choice.Tree, value);
                }
            }

            if (best is not null)
            {
                tree.Slots[slot.Name!] = best.Tree;
                total += best.Worth;
            }
            else if (slot.Required == true)
            {
                isWhole = false;
                break;
            }
        }

        search.Open.Remove(template.Id);
        var result = isWhole ? new Choice(tree, total) : null;
        search.Known[template.Id] = result;
        return result;
    }

    public static bool IsFixed(Slot slot)
    {
        return slot.Properties?.Filters?.Any(filter => filter.Locked == true) == true;
    }

    private static IEnumerable<MongoId> GetAccepted(Slot slot)
    {
        return (slot.Properties?.Filters ?? []).SelectMany(filter => filter.Filter ?? []);
    }

    private (MongoId One, MongoId Other)? FindConflict(Node tree)
    {
        var parts = tree.All.Select(node => node.Tpl).ToHashSet();
        foreach (var tpl in parts)
        {
            foreach (var enemy in Get(tpl)?.Properties?.ConflictingItems ?? [])
            {
                if (parts.Contains(enemy))
                {
                    return (tpl, enemy);
                }
            }
        }

        return null;
    }

    // ---- Weapons

    /// <summary>The parts that count for the numbers, before sights and devices. Nothing when the wish cannot be met.</summary>
    private Node? Plan(TemplateItem template, Shelf shelf, Style style, Ware start, string quiet, string magazine, out Search search)
    {
        var included = start.Offer.Items!.Skip(1).Select(item => item.Template).ToHashSet();
        var wanted = MongoId.IsValidMongoId(magazine) ? new MongoId(magazine) : (MongoId?)null;
        var without = All.Where(part => quiet == "no" && IsSuppressor(part) || wanted is not null && part.Id != wanted && Is(part, _magazine)).Select(part => part.Id).ToHashSet();
        search = new Search(shelf, style, included, without);
        // More than all the rest together, so that a build with a suppressor always comes before one without
        var tree = Solve(template.Id, search, part => GetWorth(part, style) + (quiet == "yes" && IsSuppressor(part) || part.Id == wanted ? 1000 : 0));
        return tree is null || quiet == "yes" && !HasSuppressor(tree) || wanted is not null && tree.All.All(node => node.Tpl != wanted) ? null : tree;
    }

    private bool IsSuppressor(TemplateItem part)
    {
        return Is(part, _suppressor);
    }

    private bool HasSuppressor(Node tree)
    {
        return tree.All.Any(node => Get(node.Tpl) is { } part && IsSuppressor(part));
    }

    public Weapon? Build(TemplateItem template, Shelf shelf, Style style, Wish wish)
    {
        if (shelf.Find(template.Id) is not { } start)
        {
            return null;
        }

        var properties = template.Properties!;
        var included = start.Offer.Items!.Skip(1).Select(item => item.Template).ToHashSet();
        if (Plan(template, shelf, style, start, wish.Quiet, wish.Magazine, out var search) is not { } tree)
        {
            return null;
        }

        var sight = AddSight(template, tree, search, wish.Aim);
        var tactical = AddDevice(tree, search);
        AddSmallParts(tree, search);
        var parts = tree.All.Skip(1).Select(node => Get(node.Tpl)!.Properties!).ToList();
        var recoil = (properties.RecoilForceUp ?? 0) * (1 + parts.Sum(part => part.Recoil ?? 0) / 100);
        var ergonomics = Math.Clamp((properties.Ergonomics ?? 0) + parts.Sum(part => part.Ergonomics ?? 0), 0, 100);

        var magazine = tree.All.FirstOrDefault(node => Is(Get(node.Tpl), _magazine));
        var capacity = magazine is null ? 0 : (int)(Get(magazine.Tpl)?.Properties?.Cartridges?.FirstOrDefault()?.MaxCount ?? 0);
        var canSwap = magazine is not null && capacity > 0 && Get(magazine.Tpl)?.Properties?.ReloadMagType?.ToString() == "ExternalMagazine";
        var onSale = canSwap ? (int)Math.Clamp(shelf.All(magazine!.Tpl).Sum(ware => (long)ware.Left) - (included.Contains(magazine.Tpl) ? 0 : 1), 0, MostMagazines - 1) : 0;
        var spares = Math.Min(onSale, wish.Magazines > 0 ? wish.Magazines - 1 : 2);
        var wanted = capacity > 0 ? Math.Max(capacity * (1 + spares), 40) : 40;
        // Who asks for a number of magazines wants them full
        var (rounds, count) = ChooseRounds(template, magazine?.Tpl, shelf, style, wish.Magazines > 0 ? wanted : Math.Min(wanted, 180), Math.Max(1, capacity));
        return new Weapon(template, tree, start, recoil, ergonomics, sight, tactical, HasSuppressor(tree), magazine?.Tpl, capacity, spares, canSwap, 1 + onSale, rounds, count, shelf);
    }

    private double? GetWorth(TemplateItem part, Style style)
    {
        if (_extras.Any(group => Is(part, group)))
        {
            return null;
        }

        var properties = part.Properties!;
        var worth = -(properties.Recoil ?? 0) * style.Recoil + (properties.Ergonomics ?? 0) * style.Ergonomics;
        if (Is(part, _magazine) || Is(part, _cylinder))
        {
            // Enough rounds for a fight. More only make it heavy.
            var capacity = properties.Cartridges?.FirstOrDefault()?.MaxCount ?? properties.Slots?.Count() ?? 0;
            worth += 10 + Math.Min(capacity, 40) * 0.6;
        }
        else if (Is(part, _master))
        {
            // No numbers, but a weapon without its cover is a poor sight, and a sight needs somewhere to go
            worth += (properties.Slots ?? []).Any(slot => (slot.Name?.StartsWith("mod_scope") == true || slot.Name?.StartsWith("mod_mount") == true && Is(part, _receiver)) && GetAccepted(slot).Any()) ? 6 : 2;
        }

        return worth;
    }

    /// <summary>Sights do not change recoil, so the numbers would never pick one. One is added in a place made for it.</summary>
    private MongoId? AddSight(TemplateItem template, Node tree, Search search, string aim)
    {
        var isSniper = _longRange.Contains(template.Properties!.WeapClass!);
        var isLong = aim == "long" || aim != "close" && isSniper;
        var sight = AttachSight(
            tree,
            search,
            part =>
                MongoId.IsValidMongoId(aim) ? part.Id.ToString() == aim ? 0 : null
                // A scope for far away has to bring far things near, but on a rifle too much of it is of no use up close
                : isLong ? Is(part, _opticScope) || Is(part, _assaultScope) ? Math.Min(isSniper ? 12 : 6, GetZoom(part)) * 2 : null
                : Is(part, _collimator) || Is(part, _compactCollimator) ? 0 : null
        );
        if (sight is null && isLong && !MongoId.IsValidMongoId(aim))
        {
            return AddSight(template, tree, search, "close");
        }

        if (sight is null)
        {
            AddIrons(tree, search);
        }

        return sight;
    }

    private MongoId? AttachSight(Node tree, Search search, Func<TemplateItem, double?> goal)
    {
        return Attach(
            tree,
            search,
            (node, slot) => slot.Name!.StartsWith("mod_scope") || slot.Name.StartsWith("mod_mount") && (node == tree || Is(Get(node.Tpl), _master)),
            // On top of the weapon before its side
            slot => slot.Name!.StartsWith("mod_scope") ? 6 : 0,
            goal,
            part => Is(part, _mount) || Is(part, _sights),
            double.MinValue
        );
    }

    /// <summary>All the sights on sale that can go on a weapon together with the rest of its build</summary>
    public List<SightChoice> GetSights(TemplateItem template, Shelf shelf, Style style, string quiet)
    {
        if (shelf.Find(template.Id) is not { } start)
        {
            return [];
        }

        var included = start.Offer.Items!.Skip(1).Select(item => item.Template).ToHashSet();
        if (Plan(template, shelf, style, start, quiet, "auto", out var search) is not { } tree)
        {
            return [];
        }

        return All.Where(part => Is(part, _sights) && !Is(part, _ironSight) && search.GetPrice(part.Id) is not null)
            .AsParallel()
            .Where(part => AttachSight(tree.Copy(), search, other => other.Id == part.Id ? 0 : null) is not null)
            .Select(part => new SightChoice(
                part.Id,
                Is(part, _collimator) || Is(part, _compactCollimator) ? "close" : Is(part, _opticScope) || Is(part, _assaultScope) ? "long" : "special",
                GetZoom(part),
                included.Contains(part.Id) ? 0 : shelf.Find(part.Id)!.Roubles
            ))
            .ToList();
    }

    /// <summary>All the magazines on sale that can go on a weapon</summary>
    public List<MagazineChoice> GetMagazines(TemplateItem template, Shelf shelf, Style style, string quiet)
    {
        if (shelf.Find(template.Id) is not { } start || Plan(template, shelf, style, start, quiet, "auto", out var search) is not { } tree)
        {
            return [];
        }

        return tree.All.SelectMany(node => (Get(node.Tpl)!.Properties!.Slots ?? []).Where(slot => !IsFixed(slot)))
            .SelectMany(GetAccepted)
            .Distinct()
            .Select(Get)
            .Where(part => part is not null && Is(part, _magazine) && GetCapacity(part) > 0 && search.GetPrice(part.Id) is not null)
            .AsParallel()
            .Where(part => Plan(template, shelf, style, start, quiet, part!.Id.ToString(), out _) is not null)
            .Select(part => new MagazineChoice(part!.Id, GetCapacity(part), part.Properties!.Ergonomics ?? 0, part.Properties.LoadUnloadModifier ?? 0, part.Properties.MalfunctionChance ?? 0, shelf.Find(part.Id)?.Roubles ?? 0))
            .ToList();
    }

    private static int GetCapacity(TemplateItem magazine)
    {
        return (int)(magazine.Properties?.Cartridges?.FirstOrDefault()?.MaxCount ?? 0);
    }

    public bool IsMagazine(MongoId tpl)
    {
        return Is(Get(tpl), _magazine);
    }

    /// <summary>A laser or a light on the first rail that takes one, unless it costs more than it is worth</summary>
    private MongoId? AddDevice(Node tree, Search search)
    {
        return Attach(
            tree,
            search,
            (_, slot) => slot.Name!.StartsWith("mod_tactical") || slot.Name.StartsWith("mod_flashlight") || slot.Name.StartsWith("mod_mount") || slot.Name.StartsWith("mod_foregrip"),
            _ => 0,
            part => _devices.TryGetValue(part.Id, out var worth) ? worth : null,
            part => Is(part, _mount),
            0
        );
    }

    /// <summary>What goes on the pieces added last, like the cup of a scope</summary>
    private void AddSmallParts(Node tree, Search search)
    {
        foreach (var node in tree.All.ToList())
        {
            foreach (var slot in (Get(node.Tpl)!.Properties!.Slots ?? []).Where(slot => !node.Slots.ContainsKey(slot.Name ?? "") && !IsFixed(slot)))
            {
                var parts = GetAccepted(slot)
                    .Select(tpl => (Part: Get(tpl), Price: search.GetPrice(tpl)))
                    .Where(option => option is { Part: not null, Price: not null } && Is(option.Part, _auxiliary) && (option.Part.Properties?.Slots ?? []).All(inner => inner.Required != true))
                    .Select(option => (option.Part!.Id, Worth: (GetWorth(option.Part, search.Style) ?? 0) - option.Price!.Value))
                    .Where(option => option.Worth > 0.01)
                    .OrderByDescending(option => option.Worth);
                foreach (var (tpl, _) in parts.Take(5))
                {
                    node.Slots[slot.Name!] = new Node(tpl);
                    if (FindConflict(tree) is null)
                    {
                        break;
                    }

                    node.Slots.Remove(slot.Name!);
                }
            }
        }
    }

    /// <summary>
    ///     Add the best of some parts to a build that is already good, in a place still free and with the mounts it needs. Goal
    ///     gives the value of a part that is looked for, and step tells what may hold it. Returns the part added.
    /// </summary>
    private MongoId? Attach(
        Node tree,
        Search search,
        Func<Node, Slot, bool> isPlace,
        Func<Slot, double> bonus,
        Func<TemplateItem, double?> goal,
        Func<TemplateItem, bool> isStep,
        double least
    )
    {
        Dictionary<MongoId, Choice?> known = [];
        HashSet<MongoId> refused = [];
        var places = tree.All.SelectMany(node => (Get(node.Tpl)!.Properties!.Slots ?? []).Where(slot => !node.Slots.ContainsKey(slot.Name ?? "") && !IsFixed(slot)).Select(slot => (Node: node, Slot: slot)))
            .Where(place => isPlace(place.Node, place.Slot))
            .ToList();
        for (var tries = 0; tries < 12; tries++)
        {
            known.Clear();
            var chains = places
                .SelectMany(place => GetAccepted(place.Slot).Select(tpl => (place.Node, place.Slot, Choice: Reach(tpl, 0))).Where(chain => chain.Choice is not null && chain.Choice.Worth > least))
                .OrderByDescending(chain => chain.Choice!.Worth + bonus(chain.Slot))
                .Take(200)
                .ToList();
            if (chains.Count == 0)
            {
                break;
            }

            foreach (var chain in chains)
            {
                chain.Node.Slots[chain.Slot.Name!] = chain.Choice!.Tree.Copy();
                if (FindConflict(tree) is null)
                {
                    return FindGoal(chain.Choice.Tree);
                }

                chain.Node.Slots.Remove(chain.Slot.Name!);
            }

            // All the ways lead to the same few parts, so go on without the best one
            refused.Add(FindGoal(chains[0].Choice!.Tree));
        }

        return null;

        MongoId FindGoal(Node chain)
        {
            return chain.All.Select(node => node.Tpl).First(tpl => goal(Get(tpl)!) is not null);
        }

        Choice? Reach(MongoId tpl, int depth)
        {
            if (known.TryGetValue(tpl, out var done))
            {
                return done;
            }

            if (depth > 3 || refused.Contains(tpl) || search.GetPrice(tpl) is not { } price || Get(tpl) is not { } part)
            {
                return null;
            }

            var value = goal(part);
            if (value is null && !isStep(part))
            {
                return known[tpl] = null;
            }

            var own = (value ?? 0) + (part.Properties!.Ergonomics ?? 0) * Math.Max(0.5, search.Style.Ergonomics) - price;
            var tree = new Node(tpl);
            if (value is not null)
            {
                return known[tpl] = (part.Properties.Slots ?? []).Any(slot => slot.Required == true) ? null : new Choice(tree, own);
            }

            known[tpl] = null;
            var best = (part.Properties.Slots ?? [])
                .Where(slot => !IsFixed(slot))
                .SelectMany(slot => GetAccepted(slot).Select(child => (Slot: slot, Choice: Reach(child, depth + 1))))
                .Where(option => option.Choice is not null)
                .OrderByDescending(option => option.Choice!.Worth)
                .FirstOrDefault();
            if (best.Choice is null || (part.Properties.Slots ?? []).Any(slot => slot.Required == true && slot != best.Slot))
            {
                return null;
            }

            tree.Slots[best.Slot.Name!] = best.Choice.Tree;
            // Each piece more puts the eye further from the barrel
            return known[tpl] = new Choice(tree, best.Choice.Worth + own - 1);
        }
    }

    private static double GetZoom(TemplateItem part)
    {
        return (part.Properties?.Zooms ?? []).SelectMany(zooms => zooms ?? []).DefaultIfEmpty(1).Max();
    }

    private void AddIrons(Node tree, Search search)
    {
        foreach (var name in new[] { "mod_sight_front", "mod_sight_rear" })
        {
            if (tree.All.Any(node => node.Slots.ContainsKey(name)))
            {
                continue;
            }

            foreach (var node in tree.All.ToList())
            {
                var slot = (Get(node.Tpl)!.Properties!.Slots ?? []).FirstOrDefault(slot => slot.Name == name);
                if (slot is null)
                {
                    continue;
                }

                var irons = GetAccepted(slot)
                    .Where(tpl => search.GetPrice(tpl) is not null && Is(Get(tpl), _ironSight) && (Get(tpl)!.Properties!.Slots ?? []).All(inner => inner.Required != true))
                    .OrderByDescending(tpl => Get(tpl)!.Properties!.Ergonomics ?? 0)
                    .ThenBy(tpl => search.GetPrice(tpl));
                foreach (var tpl in irons.Take(5))
                {
                    node.Slots[name] = new Node(tpl);
                    if (FindConflict(tree) is null)
                    {
                        break;
                    }

                    node.Slots.Remove(name);
                }

                if (node.Slots.ContainsKey(name))
                {
                    break;
                }
            }
        }
    }

    private (Ware? Rounds, int Count) ChooseRounds(TemplateItem template, MongoId? magazine, Shelf shelf, Style style, int wanted, int least)
    {
        var chamber = (template.Properties!.Chambers ?? []).SelectMany(GetAccepted).ToHashSet();
        var loaded = magazine is { } tpl ? (Get(tpl)?.Properties?.Cartridges ?? []).SelectMany(GetAccepted).ToHashSet() : [];
        var accepted = chamber.Count == 0 ? loaded : loaded.Count == 0 ? chamber : chamber.Intersect(loaded).ToHashSet();
        (Ware? Ware, int Count, double Worth) best = (null, 0, double.MinValue);
        foreach (var round in accepted)
        {
            if (Get(round)?.Properties is not { PenetrationPower: { } penetration, Damage: { } damage } properties)
            {
                continue;
            }

            var ware = shelf.Find(round, wanted) ?? shelf.FindMost(round);
            if (ware is null || ware.Left < Math.Min(least, wanted))
            {
                continue;
            }

            var count = Math.Min(wanted, ware.Left);
            var harm = damage * Math.Max(1, properties.ProjectileCount ?? 1);
            var worth = Math.Min(60, penetration) + harm * 0.15 - ware.Roubles * count / 1000 * style.Money - (count < wanted ? 4 : 0);
            if (worth > best.Worth)
            {
                best = (ware, count, worth);
            }
        }

        return (best.Ware, best.Count);
    }
}
