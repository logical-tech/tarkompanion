using EFT;
using EFT.Interactive;

namespace Tarkompanion.Client;

/// <summary>An exit this player can use. Not ready means it asks for something first, or has to be switched on.</summary>
internal record RaidExit(string Name, float X, float Y, float Z, bool Ready);

/// <summary>The exits the game gives to this player, the same as in its own list. Secret ones are left out.</summary>
internal static class RaidExits
{
    public static List<RaidExit> Read(GameWorld world, Player player)
    {
        List<RaidExit> exits = [];
        if (world.ExfiltrationController is not { } controller)
        {
            return exits;
        }

        void Add(ExfiltrationPoint? point)
        {
            // A car that has left, or an exit that is closed in this raid
            if (point == null || point.Status is EExfiltrationStatus.NotPresent or EExfiltrationStatus.Hidden || point.Settings?.Name is not { Length: > 0 } key)
            {
                return;
            }

            var place = point.transform.position;
            var ready = point.Status is EExfiltrationStatus.RegularMode or EExfiltrationStatus.Countdown;
            exits.Add(new RaidExit(Translate(key), place.x, place.y, place.z, ready));
        }

        if (player.Side != EPlayerSide.Savage)
        {
            foreach (var point in controller.EligiblePoints(player.Profile) ?? new(0))
            {
                Add(point);
            }

            return exits;
        }

        foreach (var point in controller.ScavExfiltrationPoints ?? new(0))
        {
            // The game marks those it gave to this scav
            var scavPoint = point?.TryCast<ScavExfiltrationPoint>();
            if (scavPoint?.EligibleIds?.Contains(player.ProfileId) == true)
            {
                Add(scavPoint);
            }
        }

        return exits;
    }

    private static string Translate(string key)
    {
        var text = key.Localized();
        return string.IsNullOrWhiteSpace(text) ? key : text;
    }
}
