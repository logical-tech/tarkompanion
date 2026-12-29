using System.Collections.Concurrent;
using SPTarkov.DI.Annotations;
using SPTarkov.Server.Core.Models.Common;

namespace Tarkompanion;

/// <summary>A point of the map in the raid under way. The floor is counted from the lowest.</summary>
public record FlareRequest(double X, double Z, int Floor);

/// <summary>Y is the height of who fired it, for a game that finds no ground there. Left is in seconds.</summary>
public record FlareLight(string Id, string Name, double X, double Y, double Z, int Floor, double Left);

/// <summary>
///     Signals fired from the map of the site. The games of everybody in that raid ask for them and light them up on their
///     own, so nothing has to pass from one game to another.
/// </summary>
[Injectable(InjectionType.Singleton)]
public class Flares(MapStore maps, People people)
{
    public static readonly TimeSpan Life = TimeSpan.FromSeconds(5);

    private readonly ConcurrentDictionary<MongoId, Flare> _flares = new();

    private sealed record Flare(FlareLight Light, DateTime End, HashSet<MongoId> Viewers);

    /// <summary>Everybody has one at a time: a new one puts out the one before</summary>
    public object Fire(MongoId profileId, FlareRequest request)
    {
        if (maps.GetPosition(profileId) is not { } position || maps.GetMap(position.Location) is not { } map)
        {
            throw new RefusedException("not_in_raid");
        }

        if (
            !(request.X >= map.MinX && request.X <= map.MinX + map.SizeX && request.Z >= map.MinZ && request.Z <= map.MinZ + map.SizeZ)
            || request.Floor < 0
            || request.Floor > (map.Changes?.Length ?? 0)
        )
        {
            throw new RefusedException("bad_request");
        }

        var name = people.GetNames().GetValueOrDefault(profileId.ToString()) ?? "";
        var light = new FlareLight(Guid.NewGuid().ToString("N"), name, request.X, position.Y, request.Z, request.Floor, 0);
        _flares[profileId] = new Flare(light, DateTime.UtcNow + Life, FindViewers(profileId, position));
        return new { Ok = true };
    }

    public List<FlareLight> Read(MongoId profileId)
    {
        var now = DateTime.UtcNow;
        return _flares
            .Values.Where(flare => flare.End > now && flare.Viewers.Contains(profileId))
            .Select(flare => flare.Light with { Left = (flare.End - now).TotalSeconds })
            .ToList();
    }

    /// <summary>Two groups can be on the same map in different raids, so one of the two games must have seen the other player</summary>
    private HashSet<MongoId> FindViewers(MongoId profileId, RaidPosition own)
    {
        HashSet<MongoId> viewers = [profileId];
        var ownIds = people.GetIds(profileId);
        foreach (var (otherId, position) in maps.GetPositions())
        {
            if (otherId == profileId || position.Location != own.Location)
            {
                continue;
            }

            var otherIds = people.GetIds(otherId);
            if (own.Mates?.Any(mate => otherIds.Contains(mate.Id)) == true || position.Mates?.Any(mate => ownIds.Contains(mate.Id)) == true)
            {
                viewers.Add(otherId);
            }
        }

        return viewers;
    }
}
