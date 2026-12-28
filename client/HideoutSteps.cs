using Comfort.Common;
using EFT;
using EFT.Hideout;
using EFT.InventoryLogic;
using Il2CppInterop.Runtime.InteropTypes.Arrays;

namespace Tarkompanion.Client;

/// <summary>What the game has to do by itself after a change of the hideout made from the web</summary>
internal record GameStep(string Kind, bool? On, int? Area, string? Recipe, List<GameSlot>? Slots, int? Filled);

internal record GameSlot(int Index, string? ItemId);

/// <summary>
///     Brings the hideout of the open game in line with the server. New productions and items come with the answer to the
///     event; the rest is what the buttons of the game do after asking the server, done without asking again.
/// </summary>
internal static class HideoutSteps
{
    /// <summary>False when the game does not end up as it should, and has to read its profile again</summary>
    public static bool Apply(GameStep step, Dictionary<string, Item> before)
    {
        if (step.Kind == "reload" || !Singleton<HideoutRepresentation>.Instantiated)
        {
            return false;
        }

        var hideout = Singleton<HideoutRepresentation>.Instance;
        return step.Kind switch
        {
            "power" => SwitchPower(hideout, step.On ?? false),
            "harvest" => Harvest(hideout, step),
            "slots" => FillSlots(hideout, step, before),
            _ => false,
        };
    }

    private static bool SwitchPower(HideoutRepresentation hideout, bool on)
    {
        var energy = hideout.EnergyController;
        if (energy is null)
        {
            return false;
        }

        energy.SetSwitchedStatus(on);
        return energy._switchedOn == on;
    }

    private static AreaData? FindArea(HideoutRepresentation hideout, int? type)
    {
        foreach (var area in hideout.AreaDatas)
        {
            if ((int)area.Template.Type == type)
            {
                return area;
            }
        }

        return null;
    }

    private static bool Harvest(HideoutRepresentation hideout, GameStep step)
    {
        if (step.Recipe is null || FindArea(hideout, step.Area) is not { } area)
        {
            return false;
        }

        foreach (var producer in hideout.ProductionController.GetAreaProducers(area))
        {
            if (!producer.Schemes.ContainsKey(step.Recipe))
            {
                continue;
            }

            producer.GetItems(step.Recipe);
            return !producer._doneItems.ContainsKey(step.Recipe);
        }

        return false;
    }

    private static bool FillSlots(HideoutRepresentation hideout, GameStep step, Dictionary<string, Item> before)
    {
        if (step.Slots is null || FindArea(hideout, step.Area)?.Template.AreaBehaviour is not { } behaviour)
        {
            return false;
        }

        var generator = behaviour.TryCast<GeneratorBehaviour>();
        var filters = behaviour.TryCast<AirFilteringUnitBehaviour>();
        var consumer = generator?.ResourceConsumer ?? filters?.ResourceConsumer;
        if (consumer?.UsingItems is not { } now || step.Slots.Any(slot => slot.Index >= now.Length))
        {
            return false;
        }

        var items = new Il2CppReferenceArray<BarterItem>(now.Length);
        for (var index = 0; index < now.Length; index++)
        {
            items[index] = now[index];
        }

        foreach (var slot in step.Slots)
        {
            BarterItem? item = null;
            if (slot.ItemId is not null && (!before.TryGetValue(slot.ItemId, out var found) || (item = found.TryCast<BarterItem>()) is null))
            {
                return false;
            }

            items[slot.Index] = item!;
        }

        generator?.InstallConsumableItems(items);
        filters?.InstallConsumableItems(items);
        return consumer.UsingItems.Count(item => item is not null) == step.Filled;
    }
}
