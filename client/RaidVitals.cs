using System.Text.RegularExpressions;
using EFT;
using EFT.HealthSystem;
using EFT.InventoryLogic;
using SPTushonka.Reflection.Il2Cpp;

namespace Tarkompanion.Client;

internal record VitalPart(string Part, float Now, float Max, bool Broken);

internal record VitalGauge(float Now, float Max, float Rate);

internal record VitalEffect(string Kind, string Name, string Part, float? Left);

internal record VitalBuff(string Text, bool Good, float? Left);

internal record VitalMed(string Id, string Tpl, string Kind, float? Now, float? Max, int Count, string Slot, bool Usable);

internal record VitalWeapon(string Id, string Tpl, int Now, int Max, int Chambered, string? Ammo, string Slot, bool InHands);

internal record VitalMagazine(string Id, string Tpl, int Now, int Max, string? Ammo, string Slot, bool? Fits);

internal record Vitals(
    List<VitalPart> Parts,
    VitalGauge? Energy,
    VitalGauge? Hydration,
    List<VitalEffect> Effects,
    List<VitalBuff> Buffs,
    List<VitalMed> Meds,
    List<VitalWeapon> Weapons,
    List<VitalMagazine> Magazines,
    string? Using
);

/// <summary>How this player is and what they have at hand: health, effects, medicines, weapons and magazines. Only their own.</summary>
internal partial class RaidVitals
{
    private static readonly EBodyPart[] _limbs = [EBodyPart.Head, EBodyPart.Chest, EBodyPart.Stomach, EBodyPart.LeftArm, EBodyPart.RightArm, EBodyPart.LeftLeg, EBodyPart.RightLeg];

    /// <summary>What has already gone wrong, to say it only once</summary>
    private readonly HashSet<string> _failed = [];

    [GeneratedRegex("<[^>]*>")]
    private static partial Regex Tags();

    public Vitals Read(Player player)
    {
        var health = player.HealthController;
        List<VitalEffect> effects = [];
        List<VitalBuff> buffs = [];
        List<VitalMed> meds = [];
        List<VitalWeapon> weapons = [];
        List<VitalMagazine> magazines = [];
        List<VitalPart> parts = [];
        VitalGauge? energy = null;
        VitalGauge? hydration = null;
        string? inUse = null;

        Try("health", () => ReadParts(health, parts));
        Try("energy", () =>
        {
            energy = ReadGauge(health.Energy, health.EnergyRate);
            hydration = ReadGauge(health.Hydration, health.HydrationRate);
        });
        Try("effects", () => ReadEffects(health, effects, buffs));
        Try("items", () => inUse = ReadItems(player, meds, weapons, magazines));
        return new Vitals(parts, energy, hydration, effects, buffs, meds, weapons, magazines, inUse);
    }

    /// <summary>One part that cannot be read must not hide the others</summary>
    private void Try(string what, Action read)
    {
        try
        {
            read();
        }
        catch (Exception exception)
        {
            if (_failed.Add(what))
            {
                Plugin.Logger.LogWarning($"{what} not read: {exception}");
            }
        }
    }

    private static float Clean(float value)
    {
        return float.IsFinite(value) ? value : 0;
    }

    /// <summary>Null for what has no end of its own</summary>
    private static float? CleanTime(float seconds)
    {
        return seconds is > 0 and < 36_000 ? seconds : null;
    }

    private static VitalGauge ReadGauge(ValueStruct value, float rate)
    {
        return new VitalGauge(Clean(value.Current), Clean(value.Maximum), Clean(rate));
    }

    private static void ReadParts(IHealthController health, List<VitalPart> parts)
    {
        foreach (var limb in _limbs)
        {
            var value = health.GetBodyPartHealth(limb, false);
            parts.Add(new VitalPart(limb.ToString(), Clean(value.Current), Clean(value.Maximum), health.IsBodyPartBroken(limb)));
        }
    }

    private void ReadEffects(IHealthController health, List<VitalEffect> effects, List<VitalBuff> buffs)
    {
        HashSet<IntPtr> seen = [];
        foreach (var limb in _limbs.Append(EBodyPart.Common))
        {
            foreach (var effect in health.GetAllActiveEffects(limb).ToManagedList())
            {
                if (effect is null || !seen.Add(effect.Pointer))
                {
                    continue;
                }

                if (effect.TryCast<IStimulator>() is { } stimulator)
                {
                    Try("stimulators", () => ReadBuffs(stimulator, buffs));
                    continue;
                }

                // The others are workings of the game that its own screen does not show either
                if (effect.DisplayableVariations is { Length: > 0 })
                {
                    var kind = effect.Type.Name;
                    var name = kind.Localized();
                    effects.Add(new VitalEffect(kind, string.IsNullOrWhiteSpace(name) ? kind : name, effect.BodyPart.ToString(), CleanTime(effect.TimeLeft)));
                }
            }
        }
    }

    private static void ReadBuffs(IStimulator stimulator, List<VitalBuff> buffs)
    {
        foreach (var buff in stimulator.ActiveBuffs)
        {
            if (buff is not { Active: true })
            {
                continue;
            }

            var description = new BuffDescription(buff);
            var text = Tags().Replace(description.Text ?? "", "").Trim();
            buffs.Add(new VitalBuff(text.Length > 0 ? text : buff.BuffName ?? "?", buff.Settings.IsBuff, CleanTime(description.TimeLeft)));
        }
    }

    /// <summary>Gives the medicine in hands, if any</summary>
    private static string? ReadItems(Player player, List<VitalMed> meds, List<VitalWeapon> weapons, List<VitalMagazine> magazines)
    {
        var inventory = player.InventoryController;
        var health = player.HealthController;
        var equipment = inventory.Inventory.Equipment;
        var inHands = inventory.ItemInHands;
        var held = inHands?.TryCast<Weapon>();
        var magazineSlot = held?.GetMagazineSlot();

        foreach (var item in inventory.Inventory.GetPlayerItems(EPlayerItems.Equipment).ToManagedList())
        {
            if (item.TryCast<Magazine>() is { } magazine)
            {
                if (GetSlot(magazine, equipment.Id) is { } place && magazine.CurrentAddress?.Container?.ParentItem?.TryCast<Weapon>() is null)
                {
                    magazines.Add(new VitalMagazine(magazine.Id, magazine.StringTemplateId, magazine.Count, magazine.MaxCount, GetAmmo(magazine), place, magazineSlot?.CheckCompatibility(magazine)));
                }
            }
            else if (item.TryCast<Weapon>() is { } weapon)
            {
                if (GetSlot(weapon, equipment.Id) is { } place)
                {
                    var loaded = weapon.GetCurrentMagazine();
                    weapons.Add(
                        new VitalWeapon(weapon.Id, weapon.StringTemplateId, loaded?.Count ?? 0, loaded?.MaxCount ?? 0, weapon.ChamberAmmoCount, loaded is null ? null : GetAmmo(loaded), place, weapon.Id == held?.Id)
                    );
                }
            }
            else if (ReadMed(item) is var (kind, now, max) && GetSlot(item, equipment.Id) is { } place)
            {
                meds.Add(new VitalMed(item.Id, item.StringTemplateId, kind, now, max, item.StackObjectsCount, place, health.CanApplyItem(item, EBodyPart.Common)));
            }
        }

        return inHands is not null && ReadMed(inHands) is not null ? inHands.Id : null;
    }

    /// <summary>What can be used on oneself, with how much of it is left. Null for anything else.</summary>
    public static (string Kind, float? Now, float? Max)? ReadMed(Item item)
    {
        if (item.TryCast<Meds>() is { } med)
        {
            var kind = item.TryCast<Stimulator>() is null ? "med" : "stim";
            return med.MedKitComponent is { MaxHpResource: > 1 } kit ? (kind, Clean(kit.HpResource), kit.MaxHpResource) : (kind, null, null);
        }

        if (item.TryCast<FoodDrink>() is { } food)
        {
            return food.FoodDrinkComponent is { MaxResource: > 1 } rest ? ("food", Clean(rest.HpPercent), Clean(rest.MaxResource)) : ("food", null, null);
        }

        return null;
    }

    private static string? GetAmmo(Magazine magazine)
    {
        return magazine.Count > 0 ? magazine.FirstRealAmmo()?.StringTemplateId : null;
    }

    /// <summary>The slot of the character this is in, however deep</summary>
    private static string? GetSlot(Item item, string equipmentId)
    {
        var container = item.CurrentAddress?.Container;
        for (var depth = 0; container?.ParentItem is { } parent && depth < 12; depth++)
        {
            if (parent.Id == equipmentId)
            {
                return container.ID;
            }

            container = parent.CurrentAddress?.Container;
        }

        return null;
    }
}