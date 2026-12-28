using Comfort.Common;
using EFT;
using EFT.Game.Spawning;
using EFT.Interactive;
using UnityEngine;

namespace Tarkompanion.Client.Map;

/// <summary>A map as the server wants it. Floors are one under the other in the picture, and Width and Height are those of one.</summary>
internal sealed record DrawnMap(Frame Frame, float[] Changes, byte[] Png);

/// <summary>Draws the level of the raid under way, seen from above</summary>
internal static class LevelMap
{
    /// <summary>To be raised together with that of the server when old drawings should be made again</summary>
    public const int Version = 5;

    /// <summary>Metres around the outermost place where something can happen</summary>
    private const float Margin = 30f;
    private const float FinestOpen = 0.16f;
    private const float FinestInside = 0.2f;
    private const int MostPixels = 2048;

    /// <summary>In the open every level has its north against the axes of the world</summary>
    private const int OpenTurn = 2;

    /// <summary>Null when it is too early: the exits are not there yet</summary>
    public static async Task<DrawnMap?> Draw(GameWorld world, string location, bool needsExits, Action<float> progress, CancellationToken stop)
    {
        async Task Rest()
        {
            await Task.Delay(1, stop);
            CheckWorld();
        }

        // With the raid over there is nothing left to look at, and half a level must not be kept as its map
        void CheckWorld()
        {
            if (world == null || !Singleton<GameWorld>.Instantiated || Singleton<GameWorld>.Instance != world)
            {
                throw new OperationCanceledException("the raid is over");
            }
        }

        var scanner = new LevelScanner(new GameProbe(), Rest, stop);
        if (IndoorLevel.Find(location) is { } level)
        {
            var inside = Frame.Fit(level.MinX, level.MinZ, level.MaxX - level.MinX, level.MaxZ - level.MinZ, level.Turn, FinestInside, MostPixels);
            List<Sheet> sheets = [];
            foreach (var floor in level.Floors)
            {
                var done = sheets.Count;
                sheets.Add(await scanner.ScanFloor(inside, floor, part => progress(0.98f * (done + part) / level.Floors.Length)));
            }

            CheckWorld();
            var floors = await Task.Run(() => PngFile.Write(inside.Width, sheets.Select((sheet, index) => MapPainter.PaintFloor(sheet, level.Floors[index].Ground)).ToList()), stop);
            return new DrawnMap(inside, level.Changes, floors);
        }

        if (FindArea(world, needsExits) is not var (min, max))
        {
            return null;
        }

        var open = Frame.Fit(min.x, min.y, max.x - min.x, max.y - min.y, OpenTurn, FinestOpen, MostPixels);
        var basement = Basement.Find(location);
        var share = basement is null ? 1f : 0.5f;
        var whole = await scanner.ScanOpen(open, part => progress(part * share));
        Plugin.Logger.LogInfo($"ground read from the terrain for {scanner.Hollow} points, none for {scanner.Unseen}");
        var under = basement is null ? null : await scanner.ScanUnder(open, basement, part => progress(share + part * 0.48f));
        CheckWorld();
        var png = await Task.Run(
            () =>
            {
                var streets = MapPainter.PaintOpen(whole);
                return PngFile.Write(open.Width, under is null ? [streets] : [MapPainter.PaintUnder(under, streets), streets]);
            },
            stop
        );
        return new DrawnMap(open, basement is null ? [] : [basement.Change], png);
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
