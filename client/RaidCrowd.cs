using EFT;

namespace Tarkompanion.Client;

/// <summary>How many of a kind are alive in this raid, and how many there have been. Of them nothing else is told, least of all where they are.</summary>
internal record RaidGroup(string Role, int Alive, int Seen);

/// <summary>
///     Counts who is in the raid with this player. The game forgets the dead after a while, so everybody seen alive is kept
///     here until the raid ends.
/// </summary>
internal class RaidCrowd
{
    private readonly Dictionary<string, string> _seen = [];
    private object? _raid;

    /// <param name="people">The players of the server. Empty when its mod is too old to tell.</param>
    public List<RaidGroup> Read(GameWorld world, HashSet<string> people)
    {
        // A new raid on the same map is another world
        if (_raid is not nint pointer || pointer != world.Pointer)
        {
            _raid = world.Pointer;
            _seen.Clear();
        }

        HashSet<string> alive = [];
        var players = world.AllAlivePlayersList;
        for (var index = 0; index < (players?.Count ?? 0); index++)
        {
            var player = players![index];
            if (player == null || player.HealthController is not { IsAlive: true } || player.ProfileId is not { Length: > 0 } id)
            {
                continue;
            }

            alive.Add(id);
            _seen[id] = GetRole(player, people.Count > 0 ? people.Contains(id) : !player.IsAI);
        }

        return _seen
            .GroupBy(entry => entry.Value, entry => alive.Contains(entry.Key))
            .Select(group => new RaidGroup(group.Key, group.Count(isAlive => isAlive), group.Count()))
            .ToList();
    }

    private static string GetRole(Player player, bool isPerson)
    {
        // Who joins a friend with Fika sees bots that do not say they are
        if (isPerson)
        {
            return "human";
        }

        var role = player.Profile?.Info?.Settings?.Role.ToString() ?? "unknown";
        // Whatever the bot is called, one that plays for BEAR or USEC is a PMC
        return player.Side is EPlayerSide.Savage || role.StartsWith("boss") || role.StartsWith("follower") ? role : "pmc";
    }
}
