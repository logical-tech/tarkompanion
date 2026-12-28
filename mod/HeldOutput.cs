using SPTarkov.Server.Core.Extensions;
using SPTarkov.Server.Core.Models.Common;
using SPTarkov.Server.Core.Models.Eft.Common;
using SPTarkov.Server.Core.Models.Eft.Common.Tables;
using SPTarkov.Server.Core.Models.Eft.ItemEvent;
using SPTarkov.Server.Core.Routers;
using SPTarkov.Server.Core.Utils;
using SPTarkov.Server.Core.Utils.Cloners;

namespace Tarkompanion;

/// <summary>
///     The answer a held game is waiting for. SPT leaves out of it what the game would have done by itself, such as the
///     new place of a moved item, so the items are written by comparing the inventory before and after.
/// </summary>
public sealed class HeldOutput
{
    private readonly PmcData _pmc;
    private readonly GameLink _gameLink;
    private readonly JsonUtil _jsonUtil;
    private readonly ICloner _cloner;
    private readonly MongoId _profileId;
    private readonly ItemEventRouterResponse _output;
    private readonly ProfileChange _earlier;
    private readonly Dictionary<MongoId, ItemState> _before;

    private sealed record ItemState(string? Parent, string? Slot, string Location, string Upd, bool IsPlaced);

    public HeldOutput(
        MongoId profileId,
        PmcData pmc,
        EventOutputHolder outputHolder,
        GameLink gameLink,
        JsonUtil jsonUtil,
        ICloner cloner
    )
    {
        _pmc = pmc;
        _gameLink = gameLink;
        _jsonUtil = jsonUtil;
        _cloner = cloner;
        _profileId = profileId;
        _output = outputHolder.GetOutput(profileId);
        _earlier = cloner.Clone(_output.ProfileChanges[profileId])!;
        _before = Items.ToDictionary(item => item.Id, GetState);
    }

    /// <summary>A damaged profile may hold the same id twice. The first is the one SPT works on.</summary>
    private IEnumerable<Item> Items => _pmc.Inventory!.Items!.DistinctBy(item => item.Id);

    private ItemState GetState(Item item)
    {
        return new ItemState(
            item.ParentId,
            item.SlotId,
            _jsonUtil.Serialize(item.Location) ?? "",
            _jsonUtil.Serialize(item.Upd) ?? "",
            item.Location?.Value is ItemLocation
        );
    }

    public void Undo()
    {
        _output.Warnings?.Clear();
        _output.ProfileChanges[_profileId] = _earlier;
    }

    public void Finish()
    {
        var after = Items.ToList();
        var states = after.ToDictionary(item => item.Id, GetState);
        var moved = states
            .Where(entry =>
                _before.TryGetValue(entry.Key, out var old)
                && (old.Parent, old.Slot, old.Location) != (entry.Value.Parent, entry.Value.Slot, entry.Value.Location)
            )
            .Select(entry => entry.Key)
            .ToHashSet();
        var gone = _before.Keys.Where(id => !states.ContainsKey(id)).ToHashSet();

        // A part that changed comes back with the whole weapon or armour, so the game builds it again and knows its size
        var equipment = _pmc.Inventory!.Equipment?.ToString();
        var touched = states.Where(entry => !_before.TryGetValue(entry.Key, out var old) || old != entry.Value).Select(entry => entry.Key).ToList();
        foreach (var id in touched.Concat(gone))
        {
            foreach (var table in new[] { _before, states })
            {
                if (FindWhole(id, table) is { } whole && _before.ContainsKey(whole) && states.ContainsKey(whole))
                {
                    moved.Add(whole);
                }
            }
        }

        // Moved items come back whole, with everything in them. Of the rest only what is new
        List<Item> back = [];
        List<Item> added = [];
        List<Item> changed = [];
        var parents = after.ToDictionary(item => item.Id.ToString(), item => item);
        foreach (var item in after)
        {
            if (IsInside(item, id => moved.Contains(id)))
            {
                back.Add(item);
            }
            else if (!_before.TryGetValue(item.Id, out var old))
            {
                added.Add(item);
            }
            else if (old.Upd != states[item.Id].Upd)
            {
                changed.Add(item);
            }
        }

        // What holds other items comes before them
        back = [.. back.OrderBy(GetDepth)];
        added = [.. added.OrderBy(GetDepth)];

        var items = _output.ProfileChanges[_profileId].Items!;
        var earlier = _earlier.Items!;
        items.NewItems = [.. earlier.NewItems ?? [], .. _cloner.Clone(added)!];
        items.ChangedItems = [.. earlier.ChangedItems ?? [], .. _cloner.Clone(changed)!];
        items.DeletedItems =
        [
            .. earlier.DeletedItems ?? [],
            .. gone.Concat(moved).Where(id => !IsInsideRemoved(id)).Select(id => new DeletedItem { Id = id }),
        ];

        List<ItemCheck> checks =
        [
            .. gone.Select(id => new ItemCheck(id.ToString(), true, null, null, null)),
            .. back.Concat(added)
                .Concat(changed)
                .Select(item =>
                {
                    var place = item.Location?.Value as ItemLocation;
                    var isMounted = item.Location?.Value is null && item.ParentId is not null;
                    return new ItemCheck(
                        item.Id.ToString(),
                        false,
                        item.GetItemStackSize(),
                        place?.X,
                        place?.Y,
                        isMounted ? item.ParentId : null,
                        isMounted ? item.SlotId : null
                    );
                }),
        ];
        _gameLink.SetRest(_profileId, _cloner.Clone(back)!, checks);

        // Null for what is not mounted on anything the player carries or stores
        MongoId? FindWhole(MongoId id, Dictionary<MongoId, ItemState> table)
        {
            for (var depth = 0; depth < 64 && table.TryGetValue(id, out var state); depth++)
            {
                if (state.Slot == "Pockets")
                {
                    // Part of the character: the game cannot take them away
                    return null;
                }

                if (state.IsPlaced || (state.Parent is not null && state.Parent == equipment))
                {
                    // An item lying in a grid that is itself what changed needs nothing more
                    return depth > 0 ? id : (MongoId?)null;
                }

                if (state.Parent is null || !MongoId.IsValidMongoId(state.Parent))
                {
                    return null;
                }

                id = new MongoId(state.Parent);
            }

            return null;
        }

        int GetDepth(Item item)
        {
            var depth = 0;
            for (var current = item; current.ParentId is not null && parents.TryGetValue(current.ParentId, out var parent); current = parent)
            {
                depth++;
            }

            return depth;
        }

        bool IsInside(Item item, Func<MongoId, bool> matches)
        {
            for (var current = item; ; )
            {
                if (matches(current.Id))
                {
                    return true;
                }

                if (current.ParentId is null || !parents.TryGetValue(current.ParentId, out var parent))
                {
                    return false;
                }

                current = parent;
            }
        }

        // The game removes an item with everything it held
        bool IsInsideRemoved(MongoId id)
        {
            for (var parent = _before[id].Parent; parent is not null; )
            {
                if (!MongoId.IsValidMongoId(parent) || !_before.TryGetValue(new MongoId(parent), out var state))
                {
                    return false;
                }

                if (gone.Contains(new MongoId(parent)) || moved.Contains(new MongoId(parent)))
                {
                    return true;
                }

                parent = state.Parent;
            }

            return false;
        }
    }
}
