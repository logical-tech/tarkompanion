using SPTarkov.DI.Annotations;
using SPTarkov.Server.Core.Models.Common;
using SPTarkov.Server.Core.Servers;

namespace Tarkompanion;

/// <summary>
///     Who is a person. With Fika the game of a friend does not always know its bots as such, and a headless host has a
///     character too, so the profiles of this server decide.
/// </summary>
[Injectable(InjectionType.Singleton)]
public class People(SaveServer saveServer)
{
    /// <summary>The start of the user name Fika gives to its headless hosts</summary>
    private const string Headless = "headless_";

    /// <summary>The names of the players, by the id of their PMC and by that of their scav</summary>
    public Dictionary<string, string> GetNames()
    {
        Dictionary<string, string> names = [];
        foreach (var (id, profile) in saveServer.GetProfiles().ToList())
        {
            var pmc = profile.CharacterData?.PmcData;
            if (pmc?.Info?.Nickname is not { Length: > 0 } name || profile.ProfileInfo?.Username?.StartsWith(Headless, StringComparison.OrdinalIgnoreCase) == true)
            {
                continue;
            }

            foreach (var own in new[] { id.ToString(), pmc.Id?.ToString(), profile.CharacterData?.ScavData?.Id?.ToString() })
            {
                if (!string.IsNullOrEmpty(own))
                {
                    names[own] = name;
                }
            }
        }

        return names;
    }

    /// <summary>All the names a player can have in a raid: the profile, their PMC and their scav</summary>
    public HashSet<string> GetIds(MongoId profileId)
    {
        var characters = saveServer.GetProfile(profileId).CharacterData;
        return new[] { profileId.ToString(), characters?.PmcData?.Id?.ToString(), characters?.ScavData?.Id?.ToString() }.OfType<string>().Where(id => id.Length > 0).ToHashSet();
    }

    /// <summary>The other people of a raid, with their names. Whoever is not known here is left out.</summary>
    public List<RaidMate> Recognize(MongoId profileId, List<RaidMate>? mates)
    {
        if (mates is not { Count: > 0 })
        {
            return [];
        }

        var names = GetNames();
        var scav = saveServer.GetProfile(profileId).CharacterData?.ScavData?.Id?.ToString();
        return mates
            .Where(mate => names.ContainsKey(mate.Id) && mate.Id != profileId.ToString() && mate.Id != scav)
            .DistinctBy(mate => mate.Id)
            .Select(mate => mate with { Name = names[mate.Id] })
            .ToList();
    }
}
