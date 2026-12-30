using System.Collections.Concurrent;
using SPTarkov.DI.Annotations;
using SPTarkov.Server.Core.Models.Common;

namespace Tarkompanion;

/// <summary>Health of a part of the body. Part is the name the game gives it: Head, Chest, LeftArm and so on.</summary>
public record VitalPart(string Part, double Now, double Max, bool Broken);

/// <summary>Energy or hydration. Rate is above zero while it grows.</summary>
public record VitalGauge(double Now, double Max, double Rate);

/// <summary>Kind is the name in the game files, Name the one in the language of their game. Left is in seconds, null when it does not end by itself.</summary>
public record VitalEffect(string Kind, string Name, string Part, double? Left);

/// <summary>One thing a stimulator does, as the game writes it</summary>
public record VitalBuff(string Text, bool Good, double? Left);

/// <summary>Something carried that can be used on oneself. Kind is med, stim or food. Without Max it is used up at once.</summary>
public record VitalMed(string Id, string Tpl, string Kind, double? Now, double? Max, int Count, string Slot, bool Usable);

public record VitalWeapon(string Id, string Tpl, int Now, int Max, int Chambered, string? Ammo, string Slot, bool InHands);

/// <summary>A spare magazine. Fits tells about the weapon in hands, null when there is none.</summary>
public record VitalMagazine(string Id, string Tpl, int Now, int Max, string? Ammo, string Slot, bool? Fits);

/// <summary>How a player in a raid is and what they have at hand. Using is the item they are using on themselves.</summary>
public record RaidVitals(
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

public record UseRequest(string Item);

/// <summary>What the game is asked to use on its player</summary>
public record UseCall(string Id, string Item);

/// <summary>How it went. Without an error the game has started.</summary>
public record UseAnswer(string Id, string? Error);

/// <summary>
///     The state of the players in a raid, and the medicines used from the site. The game tells only while a page is looking,
///     and hears about a medicine with the answer to its position, which it sends four times a second.
/// </summary>
[Injectable(InjectionType.Singleton)]
public class VitalsDesk(MapStore maps)
{
    private static readonly TimeSpan _fresh = TimeSpan.FromSeconds(4);
    private static readonly TimeSpan _watch = TimeSpan.FromSeconds(6);
    private static readonly TimeSpan _patience = TimeSpan.FromSeconds(4);
    private static readonly HashSet<string> _errors = ["med_gone", "hands_busy", "not_needed", "not_in_raid", "refused"];

    private readonly ConcurrentDictionary<MongoId, (RaidVitals Vitals, DateTime Time)> _vitals = new();
    private readonly ConcurrentDictionary<MongoId, DateTime> _looked = new();
    private readonly ConcurrentDictionary<MongoId, Order> _orders = new();

    private sealed class Order(UseCall call)
    {
        public UseCall Call { get; } = call;
        public int Taken;
        public TaskCompletionSource<string?> Done { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
    }

    /// <summary>Vitals is null until the game has sent them, which an older mod never does</summary>
    public object Read(MongoId profileId)
    {
        _looked[profileId] = DateTime.UtcNow;
        var isFresh = _vitals.TryGetValue(profileId, out var last) && DateTime.UtcNow - last.Time < _fresh && maps.GetPosition(profileId) is not null;
        return new { Vitals = isFresh ? last.Vitals : null };
    }

    public bool IsWatched(MongoId profileId)
    {
        return _looked.TryGetValue(profileId, out var time) && DateTime.UtcNow - time < _watch;
    }

    /// <summary>False when this is not a report</summary>
    public bool Report(MongoId profileId, RaidVitals? vitals)
    {
        if (
            vitals is not
            {
                Parts.Count: <= 10,
                Effects.Count: <= 100,
                Buffs.Count: <= 100,
                Meds.Count: <= 300,
                Weapons.Count: <= 10,
                Magazines.Count: <= 200,
                Using: null or { Length: <= 60 },
            }
            || !vitals.Parts.All(part => part is not null && IsName(part.Part))
            || !vitals.Effects.All(effect => effect is { Name.Length: <= 200 } && IsName(effect.Kind) && IsName(effect.Part))
            || !vitals.Buffs.All(buff => buff is { Text.Length: <= 300 })
            || !vitals.Meds.All(med => med is { Kind: "med" or "stim" or "food" } && IsName(med.Id) && IsName(med.Tpl) && IsName(med.Slot))
            || !vitals.Weapons.All(weapon => weapon is not null && IsName(weapon.Id) && IsName(weapon.Tpl) && IsName(weapon.Slot))
            || !vitals.Magazines.All(magazine => magazine is not null && IsName(magazine.Id) && IsName(magazine.Tpl) && IsName(magazine.Slot))
        )
        {
            return false;
        }

        _vitals[profileId] = (vitals, DateTime.UtcNow);
        return true;
    }

    private static bool IsName(string? text)
    {
        return text is { Length: > 0 and <= 60 };
    }

    /// <summary>Waits until the game has started using it. One at a time: a game that comes back late must not use it on its own.</summary>
    public async Task<object> Use(MongoId profileId, UseRequest request, CancellationToken cancellationToken)
    {
        if (maps.GetPosition(profileId) is null)
        {
            throw new RefusedException("not_in_raid");
        }

        if (!_vitals.TryGetValue(profileId, out var last) || last.Vitals.Meds.All(med => med.Id != request.Item))
        {
            throw new RefusedException("med_gone");
        }

        var order = new Order(new UseCall(Guid.NewGuid().ToString("N"), request.Item));
        if (!_orders.TryAdd(profileId, order))
        {
            throw new RefusedException("hands_busy");
        }

        try
        {
            var error = await order.Done.Task.WaitAsync(_patience, cancellationToken);
            return error is null ? new { Ok = true } : throw new RefusedException(_errors.Contains(error) ? error : "refused");
        }
        catch (TimeoutException)
        {
            throw new RefusedException("raid_silent");
        }
        finally
        {
            _orders.TryRemove(profileId, out _);
        }
    }

    /// <summary>Handed out once</summary>
    public UseCall? Take(MongoId profileId)
    {
        return _orders.TryGetValue(profileId, out var order) && Interlocked.Exchange(ref order.Taken, 1) == 0 ? order.Call : null;
    }

    public bool Answer(MongoId profileId, UseAnswer? answer)
    {
        return _orders.TryGetValue(profileId, out var order) && order.Call.Id == answer?.Id && order.Done.TrySetResult(answer.Error);
    }

    public void Leave(MongoId profileId)
    {
        _vitals.TryRemove(profileId, out _);
    }
}