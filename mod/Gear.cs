using SPTarkov.Server.Core.Extensions;
using SPTarkov.Server.Core.Models.Common;
using SPTarkov.Server.Core.Models.Eft.Common;
using SPTarkov.Server.Core.Models.Eft.Common.Tables;
using SPTarkov.Server.Core.Models.Eft.Inventory;
using SPTarkov.Server.Core.Models.Eft.ItemEvent;
using SPTarkov.Server.Core.Models.Enums;

namespace Tarkompanion;

/// <summary>Put an item in a slot of the character or of another item. With Replace what is there goes to the stash.</summary>
public record MountRequest(string ItemId, string ParentId, string Slot, bool Replace);

/// <summary>Put loose rounds in a magazine, as many as fit</summary>
public record LoadRequest(string ItemId, string IntoId);

public record ItemRequest(string ItemId);

/// <summary>A slot an item can go in. Taken when something has to come out first.</summary>
public record Fit(string Parent, string Slot, bool Taken);

public record MountOption(string Id, string? Problem);

/// <summary>
///     What the character wears and what is mounted on what. SPT puts anything anywhere, so the rules of the game are
///     checked here: what a slot takes, what cannot stay together, and the room a weapon needs when it grows.
/// </summary>
public partial class Actions
{
    private const string Rounds = "cartridges";
    private static readonly HashSet<string> _weaponSlots = ["FirstPrimaryWeapon", "SecondPrimaryWeapon", "Holster", "Scabbard"];

    /// <summary>Part of the character, not of the gear</summary>
    private static readonly HashSet<string> _bodySlots = ["Pockets", "Dogtag"];

    private static readonly (string Slot, Func<TemplateItemProperties, bool?> IsBlocked)[] _blockers =
    [
        ("Earpiece", item => item.BlocksEarpiece),
        ("Eyewear", item => item.BlocksEyewear),
        ("FaceCover", item => item.BlocksFaceCover),
        ("Headwear", item => item.BlocksHeadwear),
        ("ArmorVest", item => item.BlocksArmorVest),
    ];

    public Task<object> Mount(MongoId profileId, MountRequest request, CancellationToken cancellationToken)
    {
        return Change(
            profileId,
            pmc =>
            {
                var item = FindOwned(pmc, request.ItemId);
                var parent = request.ParentId == pmc.Inventory!.Equipment?.ToString() ? GetEquipment(pmc) : FindOwned(pmc, request.ParentId);
                var slot = GetSlots(parent).FirstOrDefault(slot => slot.Name == request.Slot) ?? throw new RefusedException("bad_place");
                if (GetMountProblem(pmc, item, parent, slot) is { } problem)
                {
                    throw new RefusedException(problem);
                }

                var old = GetMounted(pmc, parent, slot.Name!);
                if (old is not null)
                {
                    if (!request.Replace)
                    {
                        throw new RefusedException("slot_taken");
                    }

                    CheckCanTake(pmc, old);
                }

                var output = outputHolder.GetOutput(profileId);
                if (item.GetItemStackSize() > 1)
                {
                    // One round for a chamber
                    SplitRounds(profileId, pmc, item, 1, parent, slot.Name!, output);
                }
                else
                {
                    MoveTo(profileId, pmc, item, parent.Id.ToString(), slot.Name!, null, output);
                }

                if (old is not null)
                {
                    var place = FindFreePlace(pmc, old, GetStashItem(pmc)) ?? throw new RefusedException("no_space");
                    MoveTo(profileId, pmc, old, place.Parent, place.Slot, place.Location, output);
                }

                ThrowIfRefused(output);
                CheckStillFits(pmc, parent);
                return (new { ok = true }, null);
            },
            cancellationToken
        );
    }

    public Task<object> Load(MongoId profileId, LoadRequest request, CancellationToken cancellationToken)
    {
        return Change(
            profileId,
            pmc =>
            {
                var rounds = FindPlaced(pmc, request.ItemId);
                CheckCanTake(pmc, rounds);
                var magazine = FindOwned(pmc, request.IntoId);
                if (GetLoadProblem(pmc, rounds, magazine) is { } problem)
                {
                    throw new RefusedException(problem);
                }

                Fill(profileId, pmc, rounds, magazine);
                return (new { ok = true }, null);
            },
            cancellationToken
        );
    }

    /// <summary>As many rounds of a stack as there is room for</summary>
    private void Fill(MongoId profileId, PmcData pmc, Item rounds, Item magazine)
    {
        var output = outputHolder.GetOutput(profileId);
        var left = Math.Min(GetRoom(pmc, magazine), (int)rounds.GetItemStackSize());
        var most = GetStackMax(rounds);
        while (left > 0)
        {
            // Rounds are fired from the last stack: the same kind goes on it, another starts a new one
            var top = GetRounds(pmc, magazine).LastOrDefault();
            var room = top?.Template == rounds.Template ? most - (int)top.GetItemStackSize() : 0;
            var count = Math.Min(left, room > 0 ? room : most);
            if (room > 0)
            {
                Pour(profileId, pmc, rounds, top!, count, output);
            }
            else if (count == (int)rounds.GetItemStackSize())
            {
                MoveTo(profileId, pmc, rounds, magazine.Id.ToString(), Rounds, null, output);
            }
            else
            {
                SplitRounds(profileId, pmc, rounds, count, magazine, Rounds, output);
            }

            ThrowIfRefused(output);
            left -= count;
        }
    }

    /// <summary>Take all the rounds out of a magazine or an ammo pack. An empty pack is thrown away, like in the game.</summary>
    public Task<object> Unload(MongoId profileId, ItemRequest request, CancellationToken cancellationToken)
    {
        return Change(
            profileId,
            pmc =>
            {
                var holder = FindOwned(pmc, request.ItemId);
                var isPack = itemHelper.GetItem(holder.Template).Value?.Properties?.StackSlots?.Any() == true;
                if (isPack)
                {
                    CheckCanTake(pmc, holder);
                }

                CheckNotLocked(pmc, holder);
                var all = GetRounds(pmc, holder);
                if (all.Count == 0)
                {
                    throw new RefusedException("no_rounds");
                }

                var output = outputHolder.GetOutput(profileId);
                var stash = GetStashItem(pmc);
                foreach (var rounds in all.AsEnumerable().Reverse())
                {
                    PutInStash(profileId, pmc, rounds, stash, output);
                    ThrowIfRefused(output);
                }

                if (isPack)
                {
                    inventoryHelper.RemoveItem(pmc, holder.Id, profileId, output);
                    ThrowIfRefused(output);
                }

                return (new { ok = true }, null);
            },
            cancellationToken
        );
    }

    /// <summary>Open a sealed case. What was in it goes to the stash.</summary>
    public Task<object> Unseal(MongoId profileId, ItemRequest request, CancellationToken cancellationToken)
    {
        return Change(
            profileId,
            pmc =>
            {
                var item = FindPlaced(pmc, request.ItemId);
                CheckCanTake(pmc, item);
                if (!IsSealed(item.Template))
                {
                    throw new RefusedException("refused");
                }

                var stash = pmc.Inventory!.Stash!.Value.ToString();
                var open = new OpenRandomLootContainerRequestData
                {
                    Action = "OpenRandomLootContainer",
                    Item = item.Id,
                    To = [new SPTarkov.Server.Core.Models.Eft.ItemEvent.To { Id = stash, Container = "hideout" }],
                };
                var output = outputHolder.GetOutput(profileId);
                inventoryController.OpenRandomLootContainer(pmc, open, profileId, output);
                ThrowIfRefused(output);
                if (pmc.Inventory.Items!.Any(other => other.Id == item.Id))
                {
                    throw new RefusedException("refused");
                }

                return (new { ok = true }, null);
            },
            cancellationToken
        );
    }

    public bool IsSealed(MongoId tpl)
    {
        return itemHelper.IsOfBaseclass(tpl, BaseClasses.RANDOM_LOOT_CONTAINER);
    }

    /// <summary>Every slot and magazine an owned item can go in now</summary>
    public object GetFits(MongoId profileId, string itemId)
    {
        var pmc = GetPmc(profileId);
        var item = FindOwned(pmc, itemId);
        List<Fit> fits = [];
        if (GetTakeProblem(pmc, item) is not null)
        {
            return fits;
        }

        foreach (var parent in pmc.Inventory!.Items!.ToList())
        {
            var isBody = parent.Id == pmc.Inventory.Equipment;
            foreach (var slot in GetSlots(parent))
            {
                if (AcceptsPart(slot, item) && (isBody || IsOwned(pmc, parent)) && GetMountProblem(pmc, item, parent, slot) is null)
                {
                    fits.Add(new Fit(parent.Id.ToString(), slot.Name!, GetMounted(pmc, parent, slot.Name!) is not null));
                }
            }

            if (!isBody && IsPlaced(item) && GetRoundsSlot(parent) is { } rounds && AcceptsPart(rounds, item) && IsOwned(pmc, parent) && GetLoadProblem(pmc, item, parent) is null)
            {
                fits.Add(new Fit(parent.Id.ToString(), Rounds, false));
            }
        }

        return fits;
    }

    /// <summary>What the player owns that is made for a slot, and why some of it cannot go there now</summary>
    public object GetOptions(MongoId profileId, string parentId, string slotName)
    {
        var pmc = GetPmc(profileId);
        var parent = parentId == pmc.Inventory!.Equipment?.ToString() ? GetEquipment(pmc) : FindOwned(pmc, parentId);
        var isRounds = slotName == Rounds;
        var slot = isRounds ? GetRoundsSlot(parent) : GetSlots(parent).FirstOrDefault(slot => slot.Name == slotName);
        if (slot is null)
        {
            throw new RefusedException("bad_place");
        }

        return pmc.Inventory.Items!.ToList()
            .Where(item =>
                AcceptsPart(slot, item)
                && IsOwned(pmc, item)
                && !(item.ParentId == parentId && item.SlotId == slotName)
                && item.SlotId != Rounds
                && (!isRounds || IsPlaced(item))
            )
            .Select(item => new MountOption(
                item.Id.ToString(),
                GetTakeProblem(pmc, item) ?? (isRounds ? GetLoadProblem(pmc, item, parent) : GetMountProblem(pmc, item, parent, slot))
            ))
            .ToList();
    }

    // ---- Finding

    private static Item GetEquipment(PmcData pmc)
    {
        return pmc.Inventory!.Items!.FirstOrDefault(item => item.Id == pmc.Inventory.Equipment) ?? throw new RefusedException("item_gone");
    }

    private static bool IsPlaced(Item item)
    {
        return item.Location?.Value is ItemLocation;
    }

    private static bool IsOwned(PmcData pmc, Item item)
    {
        return IsInStash(pmc, item) || IsWorn(pmc, item);
    }

    private static bool IsWorn(PmcData pmc, Item item)
    {
        return pmc.Inventory!.Equipment is { } equipment && IsUnder(pmc, item, equipment.ToString());
    }

    /// <summary>An item in the stash or on the character, also when it is mounted on another</summary>
    private static Item FindOwned(PmcData pmc, string itemId)
    {
        var item = pmc.Inventory!.Items!.FirstOrDefault(item => item.Id.ToString() == itemId);
        return item is not null && IsOwned(pmc, item) ? item : throw new RefusedException("item_gone");
    }

    /// <summary>The same, but only when it lies in a grid</summary>
    private static Item FindPlaced(PmcData pmc, string itemId)
    {
        var item = FindOwned(pmc, itemId);
        return IsPlaced(item) ? item : throw new RefusedException("attached");
    }

    private static Item? GetParent(PmcData pmc, Item item)
    {
        return pmc.Inventory!.Items!.FirstOrDefault(parent => parent.Id.ToString() == item.ParentId);
    }

    private List<Slot> GetSlots(Item item)
    {
        var properties = itemHelper.GetItem(item.Template).Value?.Properties;
        return [.. properties?.Slots ?? [], .. properties?.Chambers ?? []];
    }

    private Slot? GetRoundsSlot(Item item)
    {
        return itemHelper.GetItem(item.Template).Value?.Properties?.Cartridges?.FirstOrDefault(slot => slot.MaxCount > 0);
    }

    private static Item? GetMounted(PmcData pmc, Item parent, string slot)
    {
        var parentId = parent.Id.ToString();
        return pmc.Inventory!.Items!.FirstOrDefault(item => item.ParentId == parentId && item.SlotId == slot);
    }

    /// <summary>From the first loaded to the last</summary>
    private static List<Item> GetRounds(PmcData pmc, Item holder)
    {
        var parentId = holder.Id.ToString();
        return pmc
            .Inventory!.Items!.Where(item => item.ParentId == parentId && item.SlotId == Rounds)
            .OrderBy(item => item.Location?.Value is { } index and not ItemLocation ? Convert.ToInt32(index) : 0)
            .ToList();
    }

    private int GetRoom(PmcData pmc, Item magazine)
    {
        return (int)(GetRoundsSlot(magazine)?.MaxCount ?? 0) - (int)GetRounds(pmc, magazine).Sum(item => item.GetItemStackSize());
    }

    private int GetStackMax(Item item)
    {
        return Math.Max(1, itemHelper.GetItem(item.Template).Value?.Properties?.StackMaxSize ?? 1);
    }

    // ---- Rules

    private static bool IsFixedSlot(Slot slot)
    {
        return slot.Properties?.Filters?.Any(filter => filter.Locked == true) == true;
    }

    private bool AcceptsPart(Slot slot, Item item)
    {
        return !IsFixedSlot(slot)
            && slot.Properties?.Filters?.Any(filter =>
                filter.Filter is { Count: > 0 } allowed && (allowed.Contains(item.Template) || itemHelper.IsOfBaseclasses(item.Template, allowed))
            ) == true;
    }

    private void CheckCanTake(PmcData pmc, Item item)
    {
        if (GetTakeProblem(pmc, item) is { } problem)
        {
            throw new RefusedException(problem);
        }
    }

    /// <summary>Why an item cannot leave the place where it is</summary>
    private string? GetTakeProblem(PmcData pmc, Item item)
    {
        if (item.Upd?.PinLockState is PinLockState.Locked or PinLockState.Pinned)
        {
            return "item_locked";
        }

        if (IsPlaced(item))
        {
            return null;
        }

        if (item.SlotId == Rounds)
        {
            return "attached";
        }

        if (GetParent(pmc, item) is not { } parent)
        {
            return "item_gone";
        }

        if (parent.Id == pmc.Inventory!.Equipment ? _bodySlots.Contains(item.SlotId ?? "") : GetSlots(parent).Any(slot => slot.Name == item.SlotId && IsFixedSlot(slot)))
        {
            return "built_in";
        }

        return IsWholeLocked(pmc, parent) ? "item_locked" : null;
    }

    private static void CheckNotLocked(PmcData pmc, Item item)
    {
        if (IsWholeLocked(pmc, item))
        {
            throw new RefusedException("item_locked");
        }
    }

    /// <summary>Whether the item, or what it is mounted on, was locked in the game</summary>
    private static bool IsWholeLocked(PmcData pmc, Item item)
    {
        for (var (part, depth) = ((Item?)item, 0); part is not null && depth < 64; part = GetParent(pmc, part), depth++)
        {
            if (IsLocked(part))
            {
                return true;
            }

            if (IsPlaced(part))
            {
                return false;
            }
        }

        return false;
    }

    private string? GetLoadProblem(PmcData pmc, Item rounds, Item magazine)
    {
        if (GetRoundsSlot(magazine) is not { } slot || !AcceptsPart(slot, rounds))
        {
            return "not_accepted";
        }

        return IsWholeLocked(pmc, magazine) ? "item_locked" : GetRoom(pmc, magazine) <= 0 ? "magazine_full" : null;
    }

    /// <summary>Why an item cannot go in a slot. A conflict also tells with what: "conflict:template"</summary>
    private string? GetMountProblem(PmcData pmc, Item item, Item parent, Slot slot)
    {
        var all = pmc.Inventory!.Items!;
        if (GetTakeProblem(pmc, item) is { } stuck)
        {
            return stuck;
        }

        var isOnBody = parent.Id == pmc.Inventory.Equipment;
        if (!AcceptsPart(slot, item) || (isOnBody && _bodySlots.Contains(slot.Name ?? "")))
        {
            return "not_accepted";
        }

        if (item.ParentId == parent.Id.ToString() && item.SlotId == slot.Name)
        {
            return "bad_place";
        }

        var mine = all.GetItemWithChildren(item.Id);
        if (mine.Any(part => part.Id == parent.Id))
        {
            return "inside_itself";
        }

        if (IsWholeLocked(pmc, parent))
        {
            return "item_locked";
        }

        if (isOnBody && _weaponSlots.Contains(slot.Name!))
        {
            return null;
        }

        // What comes out does not count, nor what is only carried inside
        var top = GetTop(pmc, parent);
        var isGear = top.Id == pmc.Inventory.Equipment;
        var leaving = mine.Select(part => part.Id).ToHashSet();
        if (GetMounted(pmc, parent, slot.Name!) is { } old)
        {
            leaving.UnionWith(all.GetItemWithChildren(old.Id).Select(part => part.Id));
        }

        var others = GetParts(pmc, top, isGear).Where(part => !leaving.Contains(part.Id)).ToList();
        var parts = GetParts(pmc, item, false);
        if (others.FirstOrDefault(other => parts.Any(part => ConflictsWith(part, other) || ConflictsWith(other, part))) is { } enemy)
        {
            return $"conflict:{enemy.Template}";
        }

        if (isGear)
        {
            foreach (var (name, isBlocked) in _blockers)
            {
                var used = others.FirstOrDefault(part => part.ParentId == top.Id.ToString() && part.SlotId == name);
                var blocker = isOnBody && slot.Name == name ? others.FirstOrDefault(Blocks) : null;
                if ((used is not null && parts.Any(Blocks) ? used : blocker) is { } obstacle)
                {
                    return $"conflict:{obstacle.Template}";
                }

                bool Blocks(Item part)
                {
                    return itemHelper.GetItem(part.Template).Value?.Properties is { } properties && isBlocked(properties) == true;
                }
            }
        }

        var isFolded = others.Any(part => part.Upd?.Foldable?.Folded == true);
        return isFolded && parts.Any(part => itemHelper.GetItem(part.Template).Value?.Properties?.BlocksFolding == true) ? "folded" : null;
    }

    private bool ConflictsWith(Item item, Item other)
    {
        return itemHelper.GetItem(item.Template).Value?.Properties?.ConflictingItems?.Contains(other.Template) == true;
    }

    /// <summary>The whole a part belongs to: the weapon, the armour in the stash, or all that is worn</summary>
    private static Item GetTop(PmcData pmc, Item part)
    {
        var top = part;
        for (var depth = 0; depth < 64 && !IsPlaced(top) && GetParent(pmc, top) is { } parent; depth++)
        {
            if (parent.Id == pmc.Inventory!.Equipment && _weaponSlots.Contains(top.SlotId ?? ""))
            {
                break;
            }

            top = parent;
        }

        return top;
    }

    /// <summary>An item with all that is mounted on it, without what lies in its grids</summary>
    private static List<Item> GetParts(PmcData pmc, Item top, bool isGear)
    {
        var children = pmc.Inventory!.Items!.Where(item => item.ParentId is not null && !IsPlaced(item)).ToLookup(item => item.ParentId!);
        List<Item> parts = [top];
        for (var index = 0; index < parts.Count; index++)
        {
            parts.AddRange(children[parts[index].Id.ToString()].Where(item => !(isGear && index == 0 && _weaponSlots.Contains(item.SlotId ?? ""))));
        }

        return parts;
    }

    /// <summary>A weapon grows with its parts, and in a grid there may be something beside it</summary>
    private void CheckStillFits(PmcData pmc, Item part)
    {
        var top = GetTop(pmc, part);
        if (top.Location?.Value is not ItemLocation at || GetParent(pmc, top) is not { } container)
        {
            return;
        }

        if (GetSpaces(pmc, container).FirstOrDefault(space => space.Name == top.SlotId) is not { } space)
        {
            return;
        }

        var size = inventoryHelper.GetItemSizeFromHash(top.Template, top.Id, pmc.Inventory!.Items!.GetInventoryItemHash());
        var (width, height) = at.R == ItemRotation.Vertical ? (size.Height, size.Width) : (size.Width, size.Height);
        if (!Fits(GetTaken(pmc, container, space, top.Id), at.X ?? 0, at.Y ?? 0, width, height))
        {
            throw new RefusedException("no_room_to_grow");
        }
    }

    // ---- Moving

    private void MoveTo(MongoId profileId, PmcData pmc, Item item, string parentId, string slot, ItemLocation? location, ItemEventRouterResponse output)
    {
        var to = new SPTarkov.Server.Core.Models.Eft.Inventory.To { Id = parentId, Container = slot };
        if (location is not null)
        {
            to.Location = new ItemLocationOrIndex(location);
        }

        var move = new InventoryMoveRequestData
        {
            Action = "Move",
            Item = item.Id,
            To = to,
        };
        inventoryController.MoveItem(pmc, move, profileId, output);
        ThrowIfRefused(output);

        // It says nothing when it leaves an item where it was
        if (item.ParentId != parentId || item.SlotId != slot)
        {
            throw new RefusedException("refused");
        }
    }

    private void SplitRounds(MongoId profileId, PmcData pmc, Item rounds, int count, Item into, string slot, ItemEventRouterResponse output)
    {
        var split = new InventorySplitRequestData
        {
            Action = "Split",
            SplitItem = rounds.Id,
            NewItem = new MongoId(),
            Count = count,
            Container = new Container { Id = into.Id.ToString(), ContainerName = slot },
        };
        inventoryController.SplitItem(pmc, split, profileId, output);
        ThrowIfRefused(output);
    }

    /// <summary>Put part of a stack, or all of it, on another one</summary>
    private void Pour(MongoId profileId, PmcData pmc, Item source, Item target, int count, ItemEventRouterResponse output)
    {
        if (count >= (int)source.GetItemStackSize())
        {
            inventoryController.MergeItem(pmc, new InventoryMergeRequestData { Action = "Merge", Item = source.Id, With = target.Id }, profileId, output);
        }
        else
        {
            var transfer = new InventoryTransferRequestData { Action = "Transfer", Item = source.Id, With = target.Id, Count = count };
            inventoryController.TransferItem(pmc, transfer, profileId, output);
            if (source.Upd?.SpawnedInSession != true && target.Upd?.SpawnedInSession == true)
            {
                // Same rule a full merge follows
                target.Upd.SpawnedInSession = false;
            }
        }

        ThrowIfRefused(output);
    }

    /// <summary>On stacks of the same kind first, then in a free place</summary>
    private void PutInStash(MongoId profileId, PmcData pmc, Item rounds, Item stash, ItemEventRouterResponse output)
    {
        var most = GetStackMax(rounds);
        var stashId = stash.Id.ToString();
        var stacks = pmc
            .Inventory!.Items!.Where(item =>
                item.ParentId == stashId
                && item.Template == rounds.Template
                && item.Upd?.PinLockState is null or PinLockState.Free
                && (item.Upd?.SpawnedInSession ?? false) == (rounds.Upd?.SpawnedInSession ?? false)
                && item.GetItemStackSize() < most
            )
            .ToList();
        foreach (var stack in stacks)
        {
            var all = (int)rounds.GetItemStackSize();
            var count = Math.Min(all, most - (int)stack.GetItemStackSize());
            Pour(profileId, pmc, rounds, stack, count, output);
            if (count == all)
            {
                return;
            }
        }

        var place = FindFreePlace(pmc, rounds, stash) ?? throw new RefusedException("no_space");
        MoveTo(profileId, pmc, rounds, place.Parent, place.Slot, place.Location, output);
    }
}
