using EFT;
using EFT.InventoryLogic;
using SPTushonka.Reflection.Il2Cpp;

namespace Tarkompanion.Client;

/// <summary>Uses a medicine on this player, the way "Use" does in the inventory of the game: with its animation, its time and its rules</summary>
internal static class MedUse
{
    /// <summary>Null when the game has started, otherwise why not</summary>
    public static string? Start(Player player, string itemId)
    {
        var inventory = player.InventoryController;
        var item = inventory.Inventory.GetPlayerItems(EPlayerItems.Equipment).ToManagedList().FirstOrDefault(item => item.Id == itemId);
        if (item is null || RaidVitals.ReadMed(item) is null)
        {
            return "med_gone";
        }

        if (inventory.IsChangingWeapon || inventory.ItemInHands is { } inHands && RaidVitals.ReadMed(inHands) is not null)
        {
            return "hands_busy";
        }

        // Common lets the game choose the part of the body
        var health = player.HealthController;
        if (!health.CanApplyItem(item, EBodyPart.Common))
        {
            return "not_needed";
        }

        // An empty amount means all that is needed
        return health.ApplyItem(item, EBodyPart.Common, new Il2CppSystem.Nullable<float>()) ? null : "refused";
    }
}