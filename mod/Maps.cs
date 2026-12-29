using System.Collections.Concurrent;
using System.Text.Json;
using System.Text.RegularExpressions;
using SPTarkov.DI.Annotations;
using SPTarkov.Server.Core.Models.Common;
using Path = System.IO.Path;

namespace Tarkompanion;

/// <summary>Where a player is in a raid, as the mod in their game says. Progress is there while the map is being drawn.</summary>
public record RaidPosition(
    string Location,
    double X,
    double Y,
    double Z,
    double Heading,
    bool Drawable,
    double? Progress,
    List<RaidExit>? Exits = null,
    List<RaidGroup>? Crowd = null,
    List<RaidMate>? Mates = null
);

/// <summary>An exit the player can use, with its name in the language of their game</summary>
public record RaidExit(string Name, double X, double Y, double Z, bool Ready);

/// <summary>How many of a kind are alive in the raid, and how many there have been so far</summary>
public record RaidGroup(string Role, int Alive, int Seen);

/// <summary>A friend in the same raid. The name is put by the server.</summary>
public record RaidMate(string Id, double X, double Y, double Z, double Heading, string? Name = null);

/// <summary>
///     The world area a map covers. North is at the top: Turn counts the quarter turns from the world axes to there.
///     Changes are the heights between one floor and the next. The picture holds the floors one under the other from the
///     lowest, and Width and Height are those of one floor.
/// </summary>
public record MapInfo(
    string Name,
    int Width,
    int Height,
    double MinX,
    double MinZ,
    double SizeX,
    double SizeZ,
    int Turn = 2,
    double[]? Changes = null,
    int Version = 0,
    long SavedAt = 0
);

/// <summary>Maps drawn by the games, kept as files next to the mod, and the last position of each player</summary>
[Injectable(InjectionType.Singleton)]
public partial class MapStore(People people)
{
    /// <summary>Of the drawing. Older maps are drawn again.</summary>
    private const int Version = 5;

    public const int MaxBytes = 25 * 1024 * 1024;
    private static readonly TimeSpan _fresh = TimeSpan.FromSeconds(10);
    private static readonly byte[] _pngStart = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
    private static readonly string _folder = Path.Combine(Path.GetDirectoryName(typeof(MapStore).Assembly.Location)!, "maps");

    private readonly ConcurrentDictionary<string, MapInfo> _maps = new();
    private readonly ConcurrentDictionary<MongoId, (RaidPosition Position, DateTime Time)> _positions = new();
    private readonly SemaphoreSlim _saving = new(1);

    [GeneratedRegex("^[a-z0-9_]{1,40}$")]
    private static partial Regex NamePattern();

    /// <summary>Day and night, or low and high level, are the same place. Null when it cannot be a location.</summary>
    private static string? GetName(string? location)
    {
        var name = location?.ToLowerInvariant() ?? "";
        name = name switch
        {
            "sandbox_high" or "sandbox_start" => "sandbox",
            "factory4_day" or "factory4_night" => "factory4",
            "laboratory_dark" => "laboratory",
            _ => name,
        };
        return NamePattern().IsMatch(name) ? name : null;
    }

    private static string GetPath(string name, string extension)
    {
        return Path.Combine(_folder, $"{name}.{extension}");
    }

    public bool SetPosition(MongoId profileId, RaidPosition? position)
    {
        if (
            position is null
            || GetName(position.Location) is null
            || !new[] { position.X, position.Y, position.Z, position.Heading, position.Progress ?? 0 }.All(double.IsFinite)
            || position.Exits is { Count: > 100 }
            || position.Exits?.All(exit => exit is { Name.Length: > 0 and <= 100 }) == false
            || position.Mates is { Count: > 100 }
            || position.Mates?.All(mate =>
                mate is { Id.Length: > 0 and <= 60 } && double.IsFinite(mate.X) && double.IsFinite(mate.Y) && double.IsFinite(mate.Z) && double.IsFinite(mate.Heading)
            ) == false
            || position.Crowd is { Count: > 200 }
            || position.Crowd?.All(group => group is { Role.Length: > 0 and <= 60, Alive: >= 0, Seen: >= 0 and < 10_000 }) == false
        )
        {
            return false;
        }

        _positions[profileId] = (position with { Mates = position.Mates is null ? null : people.Recognize(profileId, position.Mates) }, DateTime.UtcNow);
        return true;
    }

    public void Leave(MongoId profileId)
    {
        _positions.TryRemove(profileId, out _);
    }

    public RaidPosition? GetPosition(MongoId profileId)
    {
        return _positions.TryGetValue(profileId, out var last) && DateTime.UtcNow - last.Time < _fresh ? last.Position : null;
    }

    /// <summary>Of everybody who is in a raid now</summary>
    public List<(MongoId ProfileId, RaidPosition Position)> GetPositions()
    {
        return _positions.Where(entry => DateTime.UtcNow - entry.Value.Time < _fresh).Select(entry => (entry.Key, entry.Value.Position)).ToList();
    }

    public MapInfo? GetMap(string? location)
    {
        if (GetName(location) is not { } name)
        {
            return null;
        }

        if (_maps.TryGetValue(name, out var known))
        {
            return known;
        }

        try
        {
            if (
                File.Exists(GetPath(name, "png"))
                && JsonSerializer.Deserialize<MapInfo>(File.ReadAllText(GetPath(name, "json"))) is { SizeX: > 0, SizeZ: > 0, Version: >= Version } saved
            )
            {
                return _maps[name] = saved with { Name = name };
            }
        }
        catch (Exception exception) when (exception is IOException or JsonException)
        {
            // Missing or broken: it gets drawn again
        }

        return null;
    }

    public string? GetPicture(string name)
    {
        return GetMap(name) is { } map ? GetPath(map.Name, "png") : null;
    }

    /// <summary>The first drawing of a place is kept. False when this is not a map.</summary>
    public async Task<bool> Save(MapInfo info, Stream body, CancellationToken cancellationToken)
    {
        if (
            GetName(info.Name) is not { } name
            || info is not { Width: > 0 and <= 8192, Height: > 0 and <= 8192, SizeX: > 0 and < 20_000, SizeZ: > 0 and < 20_000 }
            || !double.IsFinite(info.MinX)
            || !double.IsFinite(info.MinZ)
            || info.Turn is < 0 or > 3
            || info.Version < Version
            || info.Changes is { Length: > 8 }
            || info.Changes?.All(double.IsFinite) == false
        )
        {
            return false;
        }

        using var picture = new MemoryStream();
        var buffer = new byte[81920];
        int read;
        while ((read = await body.ReadAsync(buffer, cancellationToken)) > 0)
        {
            if (picture.Length + read > MaxBytes)
            {
                return false;
            }

            picture.Write(buffer, 0, read);
        }

        var bytes = picture.ToArray();
        if (!bytes.AsSpan().StartsWith(_pngStart))
        {
            return false;
        }

        await _saving.WaitAsync(cancellationToken);
        try
        {
            if (GetMap(name) is null)
            {
                Directory.CreateDirectory(_folder);
                var map = info with { Name = name, SavedAt = DateTimeOffset.UtcNow.ToUnixTimeSeconds() };
                // The description comes last and under its final name only when whole
                await File.WriteAllBytesAsync(GetPath(name, "png"), bytes, cancellationToken);
                await File.WriteAllTextAsync(GetPath(name, "tmp"), JsonSerializer.Serialize(map), cancellationToken);
                File.Move(GetPath(name, "tmp"), GetPath(name, "json"), true);
                _maps[name] = map;
            }
        }
        finally
        {
            _saving.Release();
        }

        return true;
    }
}
