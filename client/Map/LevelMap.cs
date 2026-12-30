using Comfort.Common;
using EFT;
using EFT.Game.Spawning;
using EFT.Interactive;
using UnityEngine;

namespace Tarkompanion.Client.Map;

/// <summary>A map as the server wants it: every floor in full, coarse enough to be read at once. The parts come later, in the pixels of Detail.</summary>
internal sealed record DrawnMap(Frame Frame, Frame Detail, float[] Changes, byte[] File);

/// <summary>Measures the level of the raid under way, seen from above. The page gives it its colours.</summary>
internal sealed class LevelMap
{
    /// <summary>To be raised together with that of the server when old maps should be made again</summary>
    public const int Version = 6;

    /// <summary>How fine parts can be: those of Detail, and others with pixels half as large</summary>
    public const int Levels = 2;

    /// <summary>Pixels on each side of a part, and how many more are measured around it to see slopes and edges there</summary>
    public const int PartSize = 512;
    private const int Apron = 2;

    /// <summary>Metres around the outermost place where something can happen</summary>
    private const float Margin = 30f;
    private const int MostPixels = 2048;
    private const float FinestOpen = 0.16f;
    private const float FinestInside = 0.2f;

    /// <summary>Metres for each pixel of the parts. Small levels can be finer.</summary>
    private const float DetailInside = 0.1f;
    private const float DetailOpen = 0.2f;
    private const float DetailSmall = 0.125f;
    private const int DetailPixels = 7680;

    /// <summary>In the open every level has its north against the axes of the world</summary>
    private const int OpenTurn = 2;

    /// <summary>Milliseconds of each frame of the game. The parts take minutes, so they must weigh less.</summary>
    private const double WholeShare = 4;
    private const double PartShare = 2;

    private readonly GameWorld _world;
    private readonly IndoorLevel? _indoor;
    private readonly Basement? _basement;
    private readonly Building? _building;
    private readonly LevelScanner _scanner;
    private readonly CancellationToken _stop;

    public LevelMap(GameWorld world, string location, CancellationToken stop)
    {
        _world = world;
        _stop = stop;
        _indoor = IndoorLevel.Find(location);
        _basement = _indoor is null ? Basement.Find(location) : null;
        _building = _indoor is null && _basement is null ? Building.Find(location) : null;
        _scanner = new LevelScanner(new GameProbe(), Rest, stop);
    }

    /// <summary>Drawn as more floors of a level in the open</summary>
    public Building? Building => _building;

    /// <summary>With the level around the building, or 1 when there is none</summary>
    public int Floors => 1 + (_building?.Count ?? 0);

    private async Task Rest()
    {
        await Task.Delay(1, _stop);
        CheckWorld();
    }

    /// <summary>With the raid over there is nothing left to look at, and half a level must not be kept as its map</summary>
    public void CheckWorld()
    {
        if (_world == null || !Singleton<GameWorld>.Instantiated || Singleton<GameWorld>.Instance != _world)
        {
            throw new OperationCanceledException("the raid is over");
        }
    }

    /// <summary>
    ///     Null when it is too early: the exits are not there yet. Known is the area of a map there is already, to which only
    ///     floors are missing: with the same area the parts it has still fit.
    /// </summary>
    public async Task<DrawnMap?> DrawWhole(bool needsExits, (Vector2 Min, Vector2 Max)? known, Action<float> progress)
    {
        _scanner.Share = WholeShare;
        List<(Sheet, SheetKind, float)> sheets = [];
        Frame frame;
        Frame detail;
        if (_indoor is { } level)
        {
            var (sizeX, sizeZ) = (level.MaxX - level.MinX, level.MaxZ - level.MinZ);
            frame = Frame.Fit(level.MinX, level.MinZ, sizeX, sizeZ, level.Turn, FinestInside, MostPixels);
            detail = Frame.Fit(level.MinX, level.MinZ, sizeX, sizeZ, level.Turn, DetailInside, int.MaxValue);
            for (var floor = 0; floor < level.Floors.Length; floor++)
            {
                var done = floor;
                sheets.Add(await Scan(frame, WholeOf(frame), floor, part => progress(0.98f * (done + part) / level.Floors.Length)));
            }
        }
        else
        {
            if ((known ?? FindArea(_world, needsExits)) is not var (min, max))
            {
                return null;
            }

            var (sizeX, sizeZ) = (max.x - min.x, max.y - min.y);
            frame = Frame.Fit(min.x, min.y, sizeX, sizeZ, OpenTurn, FinestOpen, MostPixels);
            detail = Frame.Fit(min.x, min.y, sizeX, sizeZ, OpenTurn, Math.Clamp(Math.Max(sizeX, sizeZ) / DetailPixels, DetailSmall, DetailOpen), int.MaxValue);
            var floors = _basement is null ? Floors : 2;
            for (var floor = 0; floor < floors; floor++)
            {
                var done = floor;
                // Of the inside only where it is: all around there would be nothing
                var area = _building is not null && floor > 0 ? _building.Crop(frame) : WholeOf(frame);
                sheets.Add(await Scan(frame, area, floor, part => progress(0.98f * (done + part) / floors)));
            }

            Plugin.Logger.LogInfo($"ground read from the terrain for {_scanner.Hollow} points, none for {_scanner.Unseen}");
        }

        CheckWorld();
        var file = await Task.Run(() => SheetFile.Write(sheets), _stop);
        return new DrawnMap(frame, detail, _indoor?.Changes ?? (_basement is null ? [] : [_basement.Change]), file);
    }

    /// <summary>One part of one floor, as fine as it gets</summary>
    public async Task<byte[]> DrawPart(Frame detail, int floor, int column, int row)
    {
        _scanner.Share = PartShare;
        var (left, top) = (column * PartSize, row * PartSize);
        var area = new Area(left - Apron, top - Apron, Math.Min(PartSize, detail.Width - left) + 2 * Apron, Math.Min(PartSize, detail.Height - top) + 2 * Apron);
        var sheet = await Scan(detail, area, floor, _ => { });
        CheckWorld();
        return await Task.Run(() => SheetFile.Write([sheet]), _stop);
    }

    private static Area WholeOf(Frame frame)
    {
        return new Area(0, 0, frame.Width, frame.Height);
    }

    /// <summary>Floors count from the lowest, but a level around a building comes before those inside</summary>
    private async Task<(Sheet, SheetKind, float)> Scan(Frame frame, Area area, int floor, Action<float> progress)
    {
        if (_indoor is { } level)
        {
            return (await _scanner.ScanFloor(frame, area, (_, _) => level.Floors[floor], progress), SheetKind.Floor, level.Floors[floor].Ground);
        }

        if (_building is { } building && floor > 0)
        {
            return (await _scanner.ScanFloor(frame, area, (x, z) => building.At(floor - 1, x, z), progress), SheetKind.Floor, building.GetGround(floor - 1));
        }

        return _basement is not null && floor == 0
            ? (await _scanner.ScanUnder(frame, area, _basement, progress), SheetKind.Under, 0)
            : (await _scanner.ScanOpen(frame, area, progress), SheetKind.Open, 0);
    }

    /// <summary>
    ///     Around exits, places where people appear and containers. Levels have a few of these far away, where nobody can go, so
    ///     the outermost hundredth of the many is not counted. Exits all are, unless absurdly far.
    /// </summary>
    private static (Vector2 Min, Vector2 Max)? FindArea(GameWorld world, bool needsExits)
    {
        List<Vector2> exits = [];
        foreach (var point in world.ExfiltrationController?.ExfiltrationPoints ?? new(0))
        {
            AddTo(exits, point);
        }

        foreach (var point in world.ExfiltrationController?.ScavExfiltrationPoints ?? new(0))
        {
            AddTo(exits, point);
        }

        if (exits.Count == 0 && needsExits)
        {
            return null;
        }

        List<Vector2> places = [];
        foreach (var marker in UnityEngine.Object.FindObjectsByType<SpawnPointMarker>(FindObjectsSortMode.None))
        {
            AddTo(places, marker);
        }

        foreach (var container in UnityEngine.Object.FindObjectsByType<LootableContainer>(FindObjectsSortMode.None))
        {
            AddTo(places, container);
        }

        if (places.Count + exits.Count < 3)
        {
            throw new InvalidOperationException("nothing to tell the edges of the level from");
        }

        var (min, max) = AreaFinder.Find(places.Select(place => (place.x, place.y)).ToList(), exits.Select(exit => (exit.x, exit.y)).ToList(), Margin);
        return (new Vector2(min.X, min.Z), new Vector2(max.X, max.Z));
    }

    private static void AddTo(List<Vector2> places, Component? component)
    {
        if (component != null)
        {
            var place = component.transform.position;
            places.Add(new Vector2(place.x, place.z));
        }
    }
}
