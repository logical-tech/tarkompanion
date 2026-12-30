using System.Collections.Concurrent;
using System.IO.Compression;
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
///     Changes are the heights between one floor and the next, and floors count from the lowest. Width and Height are the
///     pixels of one floor. The same area in finer pixels is DetailWidth by DetailHeight, cut in parts: Done of the Total
///     are there. Each of them can be made again in four, with pixels half as large: FineDone of the FineTotal are there.
///     Maps of version 5 are a picture already painted, with the floors one under the other, and have no parts.
///     Bytes is the room all of it takes on the disk. Inside is a building in the open, whose floors come after the level
///     around it, which then is floor 0.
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
    long SavedAt = 0,
    int DetailWidth = 0,
    int DetailHeight = 0,
    int Done = 0,
    int Total = 0,
    int FineDone = 0,
    int FineTotal = 0,
    long Bytes = 0,
    Building? Inside = null
);

/// <summary>
///     Changes are the heights between one floor of the building and the next. Areas are the parts it is made of, each as the
///     least x and z, the greatest x and z, and how many floors it has there. Where they overlap the first counts.
/// </summary>
public record Building(double[] Changes, double[][] Areas)
{
    /// <summary>The mall of Interchange, for a sketch. The same as in client/Map/Building.cs.</summary>
    public static readonly Building Interchange = new([25, 30.5], [[56, -306, 97, -283, 3], [-159, -310, 97, -183, 2], [-199, -183, 102, 73, 3], [102, -79, 112.5, -31, 3], [-159, 73, 97, 207, 2]]);

    /// <summary>As the game sends it. Null when it makes no sense.</summary>
    public static Building? Create(double[] changes, double[][] areas)
    {
        return changes.Length is > 0 and <= 8
            && areas.Length is > 0 and <= 16
            && changes.All(double.IsFinite)
            && areas.All(area => area.Length == 5 && area.All(double.IsFinite) && area[0] < area[2] && area[1] < area[3] && area[4] >= 1 && area[4] <= changes.Length + 1)
            ? new Building(changes, areas)
            : null;
    }
}

/// <summary>A part of a floor. Column and Row count parts, not pixels. On level 1 pixels are half as large, and parts too.</summary>
public readonly record struct PartKey(int Level, int Floor, int Column, int Row)
{
    public override string ToString()
    {
        return Level == 0 ? $"{Floor}-{Column}-{Row}" : $"{Level}-{Floor}-{Column}-{Row}";
    }

    public static PartKey? Parse(string text)
    {
        var parts = text.Split('-');
        if (parts.Length is not (3 or 4) || !parts.All(part => part.Length is > 0 and < 5 && part.All(char.IsAsciiDigit)))
        {
            return null;
        }

        var numbers = Array.ConvertAll(parts, int.Parse);
        return numbers.Length == 3 ? new PartKey(0, numbers[0], numbers[1], numbers[2]) : new PartKey(numbers[0], numbers[1], numbers[2], numbers[3]);
    }
}

/// <summary>What a game should measure next, with the frame the part is counted in</summary>
public record MapPart(int Floor, int Column, int Row, double MinX, double MinZ, double SizeX, double SizeZ, int Turn, int Width, int Height, int Level);

/// <summary>The whole map together with a part means that there is one, in that frame, to which only the inside of a building is missing</summary>
public record MapNeed(bool Whole, MapPart? Part);

/// <summary>Maps measured by the games, kept as files next to the mod, and the last position of each player</summary>
[Injectable(InjectionType.Singleton)]
public partial class MapStore(People people)
{
    /// <summary>Of what the games send. Older maps are made again, and those from Painted on are shown until then.</summary>
    public const int Version = 6;
    private const int Painted = 5;

    /// <summary>Pixels on each side of a part, and those measured around it. The same as in client/Map/LevelMap.cs.</summary>
    private const int PartSize = 512;
    private const int Apron = 2;
    private const int Levels = 2;

    /// <summary>Metres. A finer part is made before a missing one that is this much further away, or on the next floor.</summary>
    private const double FineHandicap = 200;
    private const double FloorHandicap = 150;

    private const int MaxBytes = 25 * 1024 * 1024;
    private const int MostDetail = 32_768;
    private static readonly TimeSpan _fresh = TimeSpan.FromSeconds(10);
    private static readonly string _folder = Path.Combine(Path.GetDirectoryName(typeof(MapStore).Assembly.Location)!, "maps");

    private readonly ConcurrentDictionary<string, MapInfo> _maps = new();
    private readonly ConcurrentDictionary<MongoId, (RaidPosition Position, DateTime Time)> _positions = new();
    private readonly SemaphoreSlim _saving = new(1);

    /// <summary>The parts there are of each map with their size in bytes, and what each game is measuring now. Null is a whole map. Both under the lock.</summary>
    private readonly Dictionary<string, Dictionary<PartKey, long>> _parts = [];
    private readonly Dictionary<MongoId, (string Name, PartKey? Part)> _works = [];
    private readonly Lock _lock = new();

    [GeneratedRegex("^[a-z0-9_]{1,40}$")]
    private static partial Regex NamePattern();

    /// <summary>Day and night, or low and high level, are the same place. Null when it cannot be a location.</summary>
    public static string? GetName(string? location)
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

    private static string GetPartPath(string name, PartKey part)
    {
        return Path.Combine(_folder, name, $"{part}.bin");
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

        if (!_maps.TryGetValue(name, out var map))
        {
            try
            {
                if (
                    JsonSerializer.Deserialize<MapInfo>(File.ReadAllText(GetPath(name, "json"))) is not { SizeX: > 0, SizeZ: > 0, Version: >= Painted } saved
                    || !File.Exists(GetPath(name, saved.Version < Version ? "png" : "bin"))
                )
                {
                    return null;
                }

                _maps[name] = map = saved with
                {
                    Name = name,
                    Total = CountParts(saved, 0),
                    FineTotal = CountParts(saved, 1),
                    Bytes = new FileInfo(GetPath(name, saved.Version < Version ? "png" : "bin")).Length,
                };
            }
            catch (Exception exception) when (exception is IOException or JsonException)
            {
                // Missing or broken: it gets drawn again
                return null;
            }
        }

        lock (_lock)
        {
            if (map.Total == 0)
            {
                return map;
            }

            var parts = GetParts(name);
            var done = parts.Keys.Count(part => part.Level == 0);
            return map with { Done = done, FineDone = parts.Count - done, Bytes = map.Bytes + parts.Values.Sum() };
        }
    }

    private static int CountParts(MapInfo map, int level)
    {
        if (map.Version < Version)
        {
            return 0;
        }

        var (columns, rows) = (Divide(map.DetailWidth << level), Divide(map.DetailHeight << level));
        return Enumerable.Range(0, GetFloors(map)).Sum(floor => Enumerable.Range(0, columns * rows).Count(index => HasPart(map, new PartKey(level, floor, index % columns, index / columns))));
    }

    public static int GetFloors(MapInfo map)
    {
        return map.Inside is { } inside ? inside.Changes.Length + 2 : (map.Changes?.Length ?? 0) + 1;
    }

    /// <summary>Around the building of a level there is only the open</summary>
    private static bool HasPart(MapInfo map, PartKey part)
    {
        if (map.Inside is not { } inside || part.Floor == 0)
        {
            return true;
        }

        var (width, height) = ((double)PartSize / (map.DetailWidth << part.Level), (double)PartSize / (map.DetailHeight << part.Level));
        return inside.Areas.Any(area =>
        {
            var (one, other) = (ToPicture(map, area[0], area[1]), ToPicture(map, area[2], area[3]));
            return part.Floor <= area[4]
                && Math.Max(one.X, other.X) > part.Column * width
                && Math.Min(one.X, other.X) < (part.Column + 1) * width
                && Math.Max(one.Y, other.Y) > part.Row * height
                && Math.Min(one.Y, other.Y) < (part.Row + 1) * height;
        });
    }

    /// <summary>The floor a place of the world is on</summary>
    private static int FindFloor(MapInfo map, double x, double y, double z)
    {
        if (map.Inside is not { } inside)
        {
            return map.Changes?.Count(change => y >= change) ?? 0;
        }

        return inside.Areas.FirstOrDefault(area => x >= area[0] && z >= area[1] && x <= area[2] && z <= area[3]) is { } here
            ? Math.Min(1 + inside.Changes.Count(change => y >= change), (int)here[4])
            : 0;
    }

    private static int Divide(int pixels)
    {
        return (pixels + PartSize - 1) / PartSize;
    }

    /// <summary>Only under the lock</summary>
    private Dictionary<PartKey, long> GetParts(string name)
    {
        if (!_parts.TryGetValue(name, out var parts))
        {
            var folder = new DirectoryInfo(Path.Combine(_folder, name));
            parts = [];
            foreach (var file in folder.Exists ? folder.EnumerateFiles("*.bin") : [])
            {
                if (PartKey.Parse(Path.GetFileNameWithoutExtension(file.Name)) is { } part)
                {
                    parts[part] = file.Length;
                }
            }

            _parts[name] = parts;
        }

        return parts;
    }

    /// <summary>The picture of a map painted by an older mod</summary>
    public string? GetPicture(string name)
    {
        return GetMap(name) is { Version: < Version } map ? GetPath(map.Name, "png") : null;
    }

    public string? GetWhole(string name)
    {
        return GetMap(name) is { Version: >= Version } map ? GetPath(map.Name, "bin") : null;
    }

    public List<string>? GetPartNames(string name)
    {
        if (GetMap(name) is not { Version: >= Version } map)
        {
            return null;
        }

        lock (_lock)
        {
            return GetParts(map.Name).Keys.Select(part => part.ToString()).ToList();
        }
    }

    public string? GetPart(string name, string key)
    {
        if (GetMap(name) is not { Version: >= Version } map || PartKey.Parse(key) is not { } part)
        {
            return null;
        }

        lock (_lock)
        {
            return GetParts(map.Name).ContainsKey(part) ? GetPartPath(map.Name, part) : null;
        }
    }

    /// <summary>
    ///     What this game should measure next: the whole map when there is none, then the missing part nearest to the player, on
    ///     their floor first, and finer ones where the player is. Games in the same raid never get the same one. Asking again
    ///     means the last one is over. Levels is how many the mod in the game knows: before 0.26.0 it says nothing. Floors is
    ///     how many it can measure in a level with a building: before 0.28.0 it says nothing, and knows only the open.
    /// </summary>
    public MapNeed? GetNeed(MongoId profileId, string? location, int version, int levels, int floors)
    {
        if (GetName(location) is not { } name || version != Version)
        {
            return null;
        }

        var map = GetMap(name);
        var position = GetPosition(profileId);
        lock (_lock)
        {
            _works.Remove(profileId);
            var taken = _works.Where(work => work.Value.Name == name && GetName(GetPosition(work.Key)?.Location) == name).Select(work => work.Value.Part).ToHashSet();
            var isCurrent = map is { Version: >= Version };
            if (!isCurrent || (floors > 1 && map!.Inside is null))
            {
                if (!taken.Contains(null))
                {
                    _works[profileId] = (name, null);
                    return new MapNeed(true, isCurrent ? new MapPart(0, 0, 0, map!.MinX, map.MinZ, map.SizeX, map.SizeZ, map.Turn, map.DetailWidth, map.DetailHeight, 0) : null);
                }

                if (!isCurrent)
                {
                    return new MapNeed(false, null);
                }
            }

            var (atX, atY) = position is null ? (0.5, 0.5) : ToPicture(map!, position.X, position.Z);
            var atFloor = position is null ? 0 : FindFloor(map!, position.X, position.Y, position.Z);
            // An older mod would look at the roof and send it as a floor
            var known = map!.Inside is null || floors >= GetFloors(map) ? GetFloors(map) : 1;
            var (across, down) = map.Turn % 2 == 0 ? (map.SizeX, map.SizeZ) : (map.SizeZ, map.SizeX);
            var parts = GetParts(name);
            PartKey? best = null;
            var least = double.MaxValue;
            for (var level = 0; level < Math.Clamp(levels, 1, Levels); level++)
            {
                var (width, height) = ((double)PartSize / (map.DetailWidth << level), (double)PartSize / (map.DetailHeight << level));
                for (var floor = 0; floor < known; floor++)
                {
                    for (var row = 0; row < Divide(map.DetailHeight << level); row++)
                    {
                        for (var column = 0; column < Divide(map.DetailWidth << level); column++)
                        {
                            var part = new PartKey(level, floor, column, row);
                            var (x, y) = (((column + 0.5) * width - atX) * across, ((row + 0.5) * height - atY) * down);
                            var far = Math.Sqrt(x * x + y * y) + Math.Abs(floor - atFloor) * FloorHandicap + level * FineHandicap;
                            if (far < least && !parts.ContainsKey(part) && !taken.Contains(part) && HasPart(map, part))
                            {
                                (best, least) = (part, far);
                            }
                        }
                    }
                }
            }

            if (best is not { } next)
            {
                return new MapNeed(false, null);
            }

            _works[profileId] = (name, next);
            return new MapNeed(
                false,
                new MapPart(next.Floor, next.Column, next.Row, map.MinX, map.MinZ, map.SizeX, map.SizeZ, map.Turn, map.DetailWidth << next.Level, map.DetailHeight << next.Level, next.Level)
            );
        }
    }

    /// <summary>From 0 to 1, from the left and from the top</summary>
    private static (double X, double Y) ToPicture(MapInfo map, double worldX, double worldZ)
    {
        var x = (worldX - map.MinX) / map.SizeX;
        var z = (worldZ - map.MinZ) / map.SizeZ;
        return map.Turn switch
        {
            1 => (1 - z, 1 - x),
            2 => (1 - x, z),
            3 => (z, x),
            _ => (x, 1 - z),
        };
    }

    /// <summary>Null when it is not a file of sheets, or holds more than it may</summary>
    private static async Task<byte[]?> ReadSheets(Stream body, long mostUnpacked, CancellationToken cancellationToken)
    {
        using var file = new MemoryStream();
        var buffer = new byte[81920];
        int read;
        while ((read = await body.ReadAsync(buffer, cancellationToken)) > 0)
        {
            if (file.Length + read > MaxBytes)
            {
                return null;
            }

            file.Write(buffer, 0, read);
        }

        file.Position = 0;
        try
        {
            await using var unpacked = new GZipStream(file, CompressionMode.Decompress, true);
            var start = new byte[4];
            await unpacked.ReadExactlyAsync(start, cancellationToken);
            if (!start.AsSpan().SequenceEqual("TKM1"u8))
            {
                return null;
            }

            long total = start.Length;
            while ((read = await unpacked.ReadAsync(buffer, cancellationToken)) > 0)
            {
                total += read;
                if (total > mostUnpacked)
                {
                    return null;
                }
            }
        }
        catch (Exception exception) when (exception is InvalidDataException or EndOfStreamException)
        {
            return null;
        }

        return file.ToArray();
    }

    /// <summary>Three bytes a pixel, and as many for every fourth one, with some room for the headers</summary>
    private static long GetMostUnpacked(long pixels)
    {
        return pixels * 4 + 65_536;
    }

    /// <summary>Of the same area in the same pixels, so that parts of one fit the other. The game counts with fewer digits.</summary>
    private static bool IsSameFrame(MapInfo one, MapInfo other)
    {
        return one.DetailWidth == other.DetailWidth
            && one.DetailHeight == other.DetailHeight
            && one.Turn == other.Turn
            && Math.Abs(one.MinX - other.MinX) < 0.01
            && Math.Abs(one.MinZ - other.MinZ) < 0.01
            && Math.Abs(one.SizeX - other.SizeX) < 0.01
            && Math.Abs(one.SizeZ - other.SizeZ) < 0.01;
    }

    /// <summary>
    ///     The first map of a place is kept, unless it is of an older version or has nothing of the inside of a building. False
    ///     when this is not a map.
    /// </summary>
    public async Task<bool> Save(MapInfo info, Stream body, CancellationToken cancellationToken)
    {
        if (
            GetName(info.Name) is not { } name
            || info is not { Width: > 0 and <= 8192, Height: > 0 and <= 8192, SizeX: > 0 and < 20_000, SizeZ: > 0 and < 20_000 }
            || info is not { DetailWidth: > 0 and <= MostDetail, DetailHeight: > 0 and <= MostDetail }
            || !double.IsFinite(info.MinX)
            || !double.IsFinite(info.MinZ)
            || info.Turn is < 0 or > 3
            || info.Version != Version
            || info.Changes is { Length: > 8 }
            || info.Changes?.All(double.IsFinite) == false
            || await ReadSheets(body, GetMostUnpacked((long)info.Width * info.Height * GetFloors(info)), cancellationToken) is not { } file
        )
        {
            return false;
        }

        await _saving.WaitAsync(cancellationToken);
        try
        {
            var old = GetMap(name) is { Version: >= Version } current ? current : null;
            if (old is null || (old.Inside is null && info.Inside is not null))
            {
                Directory.CreateDirectory(_folder);
                if (old is null || !IsSameFrame(old, info))
                {
                    lock (_lock)
                    {
                        // Parts of another map would not fit this one
                        if (Directory.Exists(Path.Combine(_folder, name)))
                        {
                            Directory.Delete(Path.Combine(_folder, name), true);
                        }

                        _parts.Remove(name);
                    }
                }

                var map = info with { Name = name, SavedAt = DateTimeOffset.UtcNow.ToUnixTimeSeconds() };
                // The description comes last and under its final name only when whole
                await File.WriteAllBytesAsync(GetPath(name, "bin"), file, cancellationToken);
                await File.WriteAllTextAsync(GetPath(name, "tmp"), JsonSerializer.Serialize(map), cancellationToken);
                File.Move(GetPath(name, "tmp"), GetPath(name, "json"), true);
                _maps[name] = map with { Total = CountParts(map, 0), FineTotal = CountParts(map, 1), Bytes = file.Length };
                File.Delete(GetPath(name, "png"));
            }
        }
        finally
        {
            _saving.Release();
        }

        return true;
    }

    public async Task<bool> SavePart(string? location, int version, PartKey part, Stream body, CancellationToken cancellationToken)
    {
        if (
            GetMap(location) is not { Version: >= Version } map
            || version != Version
            || part.Level is < 0 or >= Levels
            || part.Floor < 0
            || part.Floor >= GetFloors(map)
            || part.Column < 0
            || part.Column >= Divide(map.DetailWidth << part.Level)
            || part.Row < 0
            || part.Row >= Divide(map.DetailHeight << part.Level)
            || !HasPart(map, part)
            || await ReadSheets(body, GetMostUnpacked((PartSize + 2 * Apron) * (PartSize + 2 * Apron)), cancellationToken) is not { } file
        )
        {
            return false;
        }

        await _saving.WaitAsync(cancellationToken);
        try
        {
            var path = GetPartPath(map.Name, part);
            if (!File.Exists(path))
            {
                Directory.CreateDirectory(Path.GetDirectoryName(path)!);
                await File.WriteAllBytesAsync(path + ".tmp", file, cancellationToken);
                File.Move(path + ".tmp", path, true);
            }

            lock (_lock)
            {
                GetParts(map.Name)[part] = new FileInfo(path).Length;
            }
        }
        finally
        {
            _saving.Release();
        }

        return true;
    }
}