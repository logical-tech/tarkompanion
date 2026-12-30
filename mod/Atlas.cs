using System.Collections.Concurrent;
using System.Text.Json;
using SPTarkov.Common.Models.Logging;
using SPTarkov.DI.Annotations;
using SPTarkov.Server.Core.Models.Eft.Common;
using SPTarkov.Server.Core.Models.Spt.Tables;
using Path = System.IO.Path;

namespace Tarkompanion;

/// <summary>What the games have found in a level so far, kept as a file: places of the quests by name, and exits</summary>
public record LevelNotes(Dictionary<string, List<QuestPoint>> Zones, List<RaidExit> Exits);

/// <summary>
///     What the database knows about a level without entering it. The sketch is the area a map would cover, with no picture,
///     and Dots are the places of loose loot in it, one after the other as x, y, z in whole metres.
/// </summary>
public record LevelData(MapInfo Sketch, Dictionary<string, List<QuestPoint>> Items, List<int> Dots);

/// <summary>
///     Maps to look at outside a raid. The places of the quests are known to the level alone, so the first game that enters
///     one is asked for all of them, and from then on they are remembered for everybody.
/// </summary>
[Injectable(InjectionType.Singleton)]
public class Atlas(ISptLogger<Atlas> logger, LocationTable locations, TemplateTable templates)
{
    /// <summary>Metres around the outermost loot, and pixels of the longest side of a sketch</summary>
    private const double Margin = 30;
    private const int SketchPixels = 2048;
    private const int MostExits = 100;

    private static readonly string _folder = Path.Combine(Path.GetDirectoryName(typeof(Atlas).Assembly.Location)!, "places");

    private readonly ConcurrentDictionary<string, LevelNotes> _notes = new();
    private readonly ConcurrentDictionary<string, LevelData> _levels = new();
    private readonly Lock _writing = new();
    private readonly Lock _starting = new();
    private Task? _reading;

    /// <summary>The ids of the locations that can be played, under the name of the map they share</summary>
    private readonly Lazy<Dictionary<string, List<Location>>> _places = new(() =>
        locations
            .GetDictionary()
            .Values.Where(location => location is { Base: { Enabled: true, Locked: false }, LooseLoot: not null })
            .GroupBy(location => MapStore.GetName(location.Base.Id) ?? "")
            .Where(group => group.Key.Length > 0)
            .ToDictionary(group => group.Key, group => group.ToList())
    );

    private readonly Lazy<List<string>> _zones = new(() =>
        templates
            .Quests.Values.SelectMany(quest => quest.Conditions?.AvailableForFinish ?? [])
            .SelectMany(RaidQuests.GetZones)
            .Where(zone => zone.Length > 0)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList()
    );

    public IEnumerable<string> Names => _places.Value.Keys;

    /// <summary>Of every quest of the game, on any map</summary>
    public List<string> Zones => _zones.Value;

    /// <summary>False while the database is still being read, so something may be missing</summary>
    public bool IsComplete => _reading is { IsCompleted: true };

    /// <summary>The map a quest belongs to, from the id it gives. Null for any.</summary>
    public string? FindName(string? locationId)
    {
        return _places.Value.FirstOrDefault(entry => entry.Value.Any(location => location.Base.IdField.ToString() == locationId)).Key;
    }

    /// <summary>Null until it has been read</summary>
    public LevelData? GetLevel(string name)
    {
        Start();
        return _levels.GetValueOrDefault(name);
    }

    /// <summary>The loot of a level is a very big file, so all of them are read once, one at a time, while nobody waits</summary>
    private void Start()
    {
        lock (_starting)
        {
            _reading ??= Task.Run(() =>
            {
                foreach (var (name, group) in _places.Value)
                {
                    try
                    {
                        if (Read(name, group) is { } level)
                        {
                            _levels[name] = level;
                        }
                    }
                    catch (Exception exception)
                    {
                        logger.Warning($"[Tarkompanion] places of {name} not read: {exception.Message}");
                    }
                }
            });
        }
    }

    private LevelData? Read(string name, List<Location> group)
    {
        Dictionary<string, List<QuestPoint>> items = [];
        List<QuestPoint> dots = [];
        foreach (var location in group)
        {
            if (location.LooseLoot?.Value is not { } loot)
            {
                continue;
            }

            foreach (var spawn in loot.SpawnpointsForced ?? [])
            {
                if (spawn.Template is not { } template)
                {
                    continue;
                }

                // One item, in one of several places
                var spots = template.IsGroupPosition && template.GroupPositions?.Any() == true
                    ? template.GroupPositions.Select(point => ToPoint(point.Position)).ToList()
                    : [ToPoint(template.Position)];
                foreach (var tpl in (template.Items ?? []).Select(item => item.Template.ToString()).Distinct())
                {
                    if (!items.TryGetValue(tpl, out var known))
                    {
                        items[tpl] = known = [];
                    }

                    // Day and night have the same ones
                    known.AddRange(spots.Where(spot => !known.Contains(spot)).Distinct().ToList());
                }
            }

            if (dots.Count == 0)
            {
                dots = (loot.Spawnpoints ?? []).Where(spawn => spawn.Template is not null).Select(spawn => ToPoint(spawn.Template!.Position)).ToList();
            }
        }

        if (dots.Count < 3)
        {
            return null;
        }

        var (minX, sizeX) = Measure(dots.Select(dot => dot.X));
        var (minZ, sizeZ) = Measure(dots.Select(dot => dot.Z));
        var scale = SketchPixels / Math.Max(sizeX, sizeZ);
        // The same north and floors the games draw with, see client/Map
        var (turn, changes) = name switch
        {
            _ when name.StartsWith("factory") => (1, new double[] { -1, 3, 6 }),
            _ when name.StartsWith("laboratory") => (3, [-0.9, 3]),
            "labyrinth" => (3, []),
            "sandbox" => (2, [21]),
            _ => (2, []),
        };
        var (width, height) = turn % 2 == 0 ? (sizeX, sizeZ) : (sizeZ, sizeX);
        var sketch = new MapInfo(name, (int)(width * scale), (int)(height * scale), minX, minZ, sizeX, sizeZ, turn, changes, Inside: name == "interchange" ? Building.Interchange : null);
        return new LevelData(sketch, items, dots.SelectMany(dot => new[] { dot.X, dot.Y, dot.Z }).Select(value => (int)Math.Round(value)).ToList());
    }

    private static QuestPoint ToPoint(Vector3 place)
    {
        return new QuestPoint(Math.Round(place.X, 1), Math.Round(place.Y, 1), Math.Round(place.Z, 1));
    }

    /// <summary>A few things lie far away where nobody can go</summary>
    private static (double Start, double Size) Measure(IEnumerable<double> values)
    {
        var sorted = values.Order().ToList();
        var skipped = sorted.Count / 200;
        var start = sorted[skipped] - Margin;
        return (start, sorted[^(skipped + 1)] + Margin - start);
    }

    public LevelNotes GetNotes(string name)
    {
        return _notes.GetOrAdd(
            name,
            _ =>
            {
                try
                {
                    if (JsonSerializer.Deserialize<LevelNotes>(File.ReadAllText(GetPath(name))) is { Zones: { } zones, Exits: { } exits })
                    {
                        return new LevelNotes(new(zones, StringComparer.OrdinalIgnoreCase), exits);
                    }
                }
                catch (Exception exception) when (exception is IOException or JsonException)
                {
                    // Nobody has been there yet, or the file is broken: the next raid writes it again
                }

                return new LevelNotes(new(StringComparer.OrdinalIgnoreCase), []);
            }
        );
    }

    /// <summary>Add what a game has found. Exits depend on where one starts, so they come together raid after raid.</summary>
    public void Learn(string? location, Dictionary<string, List<QuestPoint>> zones, List<RaidExit> exits)
    {
        if (MapStore.GetName(location) is not { } name)
        {
            return;
        }

        lock (_writing)
        {
            var old = GetNotes(name);
            var next = new LevelNotes(new(old.Zones, StringComparer.OrdinalIgnoreCase), [.. old.Exits]);
            foreach (var (zone, points) in zones)
            {
                next.Zones[zone] = points;
            }

            foreach (var exit in exits.Select(exit => exit with { X = Math.Round(exit.X, 1), Y = Math.Round(exit.Y, 1), Z = Math.Round(exit.Z, 1) }))
            {
                next.Exits.RemoveAll(known => Math.Abs(known.X - exit.X) < 2 && Math.Abs(known.Z - exit.Z) < 2);
                next.Exits.Add(exit);
            }

            next.Exits.Sort((one, other) => (one.Name, one.X, one.Z).CompareTo((other.Name, other.X, other.Z)));
            var text = JsonSerializer.Serialize(next);
            if (next.Exits.Count > MostExits || text == JsonSerializer.Serialize(old))
            {
                return;
            }

            _notes[name] = next;
            try
            {
                Directory.CreateDirectory(_folder);
                File.WriteAllText(GetPath(name) + ".tmp", text);
                File.Move(GetPath(name) + ".tmp", GetPath(name), true);
            }
            catch (Exception exception) when (exception is IOException or UnauthorizedAccessException)
            {
                logger.Warning($"[Tarkompanion] places of {name} not saved: {exception.Message}");
            }
        }
    }

    private static string GetPath(string name)
    {
        return Path.Combine(_folder, $"{name}.json");
    }
}
