using EFT;

namespace Tarkompanion.Client;

/// <summary>Another person in this raid</summary>
internal record RaidMate(string Id, float X, float Y, float Z, float Heading);

/// <summary>
///     Where the friends in this raid are. Only the profiles the server names as people are looked at, so nothing is ever
///     told of bots. Needs Fika to find anybody, but nothing of its code: its players are ordinary ones for the game.
/// </summary>
internal static class RaidMates
{
    public static List<RaidMate> Read(GameWorld world, Player own, HashSet<string> people)
    {
        List<RaidMate> mates = [];
        var players = world.AllAlivePlayersList;
        for (var index = 0; index < (players?.Count ?? 0); index++)
        {
            var player = players![index];
            if (player == null || player.ProfileId is not { Length: > 0 } id || id == own.ProfileId || !people.Contains(id) || player.HealthController is not { IsAlive: true })
            {
                continue;
            }

            var place = player.Position;
            mates.Add(new RaidMate(id, place.x, place.y, place.z, player.Rotation.x));
        }

        return mates;
    }
}
