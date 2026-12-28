using System.Diagnostics;

namespace Tarkompanion.Client.Map;

/// <summary>What one walks on, as the game itself tells it from the sound of a step</summary>
internal enum Footing : byte
{
    Nothing,
    Grass,
    Soil,
    Road,
    Paving,
    Gravel,
    Wood,
    Metal,
    Glass,
    Water,
    Snow,
    Rubbish,
    Other,
}

/// <summary>The first thing below a point. Owner tells one object from another.</summary>
internal readonly record struct Seen(float Height, Footing Footing, bool IsTerrain, ulong Owner);

/// <summary>Questions about the level. Apart from the game, so that the drawing can be tried without it.</summary>
internal interface ILevelProbe
{
    bool LookDown(float x, float z, float from, out Seen seen);

    /// <summary>The ground as it is drawn, for where there is nothing solid to look at</summary>
    bool LookAtGround(float x, float z, out Seen seen);

    /// <summary>Tree tops and water, which one can walk through. Height is that of their upper side.</summary>
    bool LookForCover(float x, float z, out Seen seen);

    /// <summary>Whether something solid is around a point</summary>
    bool IsSolid(float x, float y, float z, float radius);
}

/// <summary>
///     The part of the world in a picture of so many pixels, with north at the top. Turn counts the quarter turns from the
///     axes of the world to there. The page of the site does the same sums the other way round.
/// </summary>
internal sealed record Frame(float MinX, float MinZ, float SizeX, float SizeZ, int Turn, int Width, int Height)
{
    public static Frame Fit(float minX, float minZ, float sizeX, float sizeZ, int turn, float pixel, int most)
    {
        var (across, down) = turn % 2 == 0 ? (sizeX, sizeZ) : (sizeZ, sizeX);
        pixel = Math.Max(pixel, Math.Max(across, down) / most);
        return new Frame(minX, minZ, sizeX, sizeZ, turn, Math.Max(1, (int)MathF.Round(across / pixel)), Math.Max(1, (int)MathF.Round(down / pixel)));
    }

    /// <summary>Metres</summary>
    public float Pixel => (Turn % 2 == 0 ? SizeX : SizeZ) / Width;

    public (float X, float Z) ToWorld(int column, int row)
    {
        var u = (column + 0.5f) / Width;
        var v = (row + 0.5f) / Height;
        var (x, z) = Turn switch
        {
            1 => (1 - v, 1 - u),
            2 => (1 - u, v),
            3 => (v, u),
            _ => (u, 1 - v),
        };
        return (MinX + x * SizeX, MinZ + z * SizeZ);
    }
}

/// <summary>What was found for each pixel of one floor, or of a whole level in the open</summary>
internal sealed class Sheet(Frame frame)
{
    public readonly Frame Frame = frame;
    public readonly float[] Height = new float[frame.Width * frame.Height];
    public readonly Footing[] Footing = new Footing[frame.Width * frame.Height];
    public readonly bool[] IsTerrain = new bool[frame.Width * frame.Height];

    /// <summary>Only inside: a wall, and what belongs to a floor further down</summary>
    public readonly bool[] IsWall = new bool[frame.Width * frame.Height];
    public readonly bool[] IsBelow = new bool[frame.Width * frame.Height];

    /// <summary>Only in the open. No cover where the footing is Nothing.</summary>
    public readonly Footing[] Cover = new Footing[frame.Width * frame.Height];
    public readonly float[] CoverHeight = new float[frame.Width * frame.Height];

    public void Set(int index, in Seen seen)
    {
        Height[index] = seen.Height;
        Footing[index] = seen.Footing;
        IsTerrain[index] = seen.IsTerrain;
    }
}

/// <summary>Fills sheets by asking a probe, a little at a time so that the game keeps running smoothly</summary>
internal sealed class LevelScanner(ILevelProbe probe, Func<Task> rest, CancellationToken stop)
{
    private const float Sky = 1500f;

    /// <summary>Of a frame of the game, in milliseconds</summary>
    private const double Share = 4;

    /// <summary>Two surfaces count as one when the point between them is this near to where it should be, in metres</summary>
    private const float Flat = 0.06f;

    private readonly Stopwatch _since = Stopwatch.StartNew();
    private int _asked;

    /// <summary>How many pixels in the open had nothing solid, and in how many of those there was no ground either</summary>
    public int Hollow { get; private set; }
    public int Unseen { get; private set; }

    private bool IsTimeToRest()
    {
        return (++_asked & 31) == 0 && _since.Elapsed.TotalMilliseconds > Share;
    }

    private async Task Rest()
    {
        await rest();
        stop.ThrowIfCancellationRequested();
        _since.Restart();
    }

    /// <summary>
    ///     A level in the open, from the sky. Corners of small squares are looked at first: when the four and the middle lie on
    ///     one flat thing, the rest of the square is known without looking.
    /// </summary>
    public async Task<Sheet> ScanOpen(Frame frame, Action<float> progress)
    {
        var sheet = new Sheet(frame);
        // Never more than about a metre, or a car could hide between two corners
        var step = Math.Clamp((int)(1.1f / frame.Pixel), 1, 4);
        var columns = (frame.Width - 1 + step - 1) / step + 1;
        var above = new Seen[columns];
        var below = new Seen[columns];

        for (var top = 0; top < frame.Height; top += step)
        {
            // The last row and column of corners may be nearer than a whole step
            if (top == 0)
            {
                await LookAlong(0, above);
            }

            var bottom = Math.Min(top + step, frame.Height - 1);
            if (bottom > top)
            {
                await LookAlong(bottom, below);
            }

            for (var square = 0; square < columns - 1; square++)
            {
                var left = square * step;
                var right = Math.Min(left + step, frame.Width - 1);
                await FillSquare(left, top, right, bottom, above[square], above[square + 1], below[square], below[square + 1]);
            }

            (above, below) = (below, above);
            progress(0.85f * bottom / frame.Height);
        }

        await ScanCover(sheet, progress);
        return sheet;

        Seen Look(int column, int row)
        {
            var (x, z) = frame.ToWorld(column, row);
            if (!probe.LookDown(x, z, Sky, out var seen))
            {
                Hollow++;
                if (!probe.LookAtGround(x, z, out seen))
                {
                    Unseen++;
                    seen = default;
                }
            }

            sheet.Set(row * frame.Width + column, seen);
            return seen;
        }

        async Task LookAlong(int row, Seen[] corners)
        {
            for (var corner = 0; corner < columns; corner++)
            {
                corners[corner] = Look(Math.Min(corner * step, frame.Width - 1), row);
                if (IsTimeToRest())
                {
                    await Rest();
                }
            }
        }

        async Task FillSquare(int left, int top, int right, int bottom, Seen a, Seen b, Seen c, Seen d)
        {
            if (right - left < 2 && bottom - top < 2)
            {
                return;
            }

            var middleColumn = (left + right) / 2;
            var middleRow = (top + bottom) / 2;
            var middle = Look(middleColumn, middleRow);
            var isOne = IsSame(a, middle) && IsSame(b, middle) && IsSame(c, middle) && IsSame(d, middle) && Math.Abs(Between(middleColumn, middleRow) - middle.Height) < Flat;

            for (var row = top; row <= bottom; row++)
            {
                for (var column = left; column <= right; column++)
                {
                    var isKnown = (column == middleColumn && row == middleRow) || ((column == left || column == right) && (row == top || row == bottom));
                    if (isKnown)
                    {
                        continue;
                    }

                    if (isOne)
                    {
                        sheet.Set(row * frame.Width + column, middle with { Height = Between(column, row) });
                        continue;
                    }

                    Look(column, row);
                    if (IsTimeToRest())
                    {
                        await Rest();
                    }
                }
            }

            float Between(int column, int row)
            {
                var u = right == left ? 0 : (float)(column - left) / (right - left);
                var v = bottom == top ? 0 : (float)(row - top) / (bottom - top);
                return (a.Height * (1 - u) + b.Height * u) * (1 - v) + (c.Height * (1 - u) + d.Height * u) * v;
            }
        }
    }

    private static bool IsSame(in Seen one, in Seen other)
    {
        return one.Owner == other.Owner && one.Footing == other.Footing;
    }

    /// <summary>Every second pixel is enough for tree tops and water</summary>
    private async Task ScanCover(Sheet sheet, Action<float> progress)
    {
        var frame = sheet.Frame;
        for (var row = 0; row < frame.Height; row += 2)
        {
            for (var column = 0; column < frame.Width; column += 2)
            {
                var (x, z) = frame.ToWorld(column, row);
                if (probe.LookForCover(x, z, out var cover))
                {
                    for (var index = 0; index < 4; index++)
                    {
                        var (toColumn, toRow) = (column + index % 2, row + index / 2);
                        var pixel = toRow * frame.Width + toColumn;
                        // Under a bridge there may be water, and under a roof a tree
                        if (toColumn < frame.Width && toRow < frame.Height && (sheet.Footing[pixel] == Footing.Nothing || cover.Height > sheet.Height[pixel]))
                        {
                            sheet.Cover[pixel] = cover.Footing;
                            sheet.CoverHeight[pixel] = cover.Height;
                        }
                    }
                }

                if (IsTimeToRest())
                {
                    await Rest();
                }
            }

            progress(0.85f + 0.13f * row / frame.Height);
        }
    }

    /// <summary>
    ///     What is under the streets. The ceilings down there are at any height, so a look goes on through what it finds: the floor
    ///     is the lowest thing with room for a person above it. Nothing is set where there is only earth.
    /// </summary>
    public async Task<Sheet> ScanUnder(Frame frame, Basement basement, Action<float> progress)
    {
        const float Room = 1.9f;
        const float Chest = 1.1f;
        const int MostLooks = 10;
        var sheet = new Sheet(frame);
        var reach = frame.Pixel * 0.45f;
        for (var row = 0; row < frame.Height; row++)
        {
            for (var column = 0; column < frame.Width; column++)
            {
                var (x, z) = frame.ToWorld(column, row);
                if (basement.At(x, z) is not { } cellar)
                {
                    continue;
                }

                Seen? floor = null;
                var last = basement.Change;
                for (var look = 0; look < MostLooks && probe.LookDown(x, z, last - 0.02f, out var seen) && seen.Height >= cellar.Bottom; look++)
                {
                    if (floor is null || last - seen.Height >= Room)
                    {
                        floor = seen;
                    }

                    last = seen.Height;
                }

                if (floor is { } found && found.Height <= basement.Highest)
                {
                    var index = row * frame.Width + column;
                    sheet.Set(index, found);
                    sheet.IsWall[index] = probe.IsSolid(x, found.Height + Chest, z, reach);
                }

                if (IsTimeToRest())
                {
                    await Rest();
                }
            }

            progress((row + 1f) / frame.Height);
        }

        return sheet;
    }

    /// <summary>
    ///     One floor of a building, from under its ceiling. A look that starts inside a wall goes through it and finds the floor,
    ///     so above every piece of floor something solid is felt for at the height of the chest.
    /// </summary>
    public async Task<Sheet> ScanFloor(Frame frame, Floor floor, Action<float> progress)
    {
        const float Chest = 1.1f;
        const float Tall = 1.9f;
        var sheet = new Sheet(frame);
        var reach = frame.Pixel * 0.45f;
        for (var row = 0; row < frame.Height; row++)
        {
            for (var column = 0; column < frame.Width; column++)
            {
                var index = row * frame.Width + column;
                var (x, z) = frame.ToWorld(column, row);
                var isFound = probe.LookDown(x, z, floor.Top, out var seen);
                sheet.Set(index, seen);
                sheet.IsBelow[index] = isFound && seen.Height < floor.Bottom;

                // Where there is a hole the floor of this level is what counts, not the one at the bottom
                var ground = isFound && !sheet.IsBelow[index] ? seen.Height : floor.Ground;
                var isTall = isFound && seen.Height > floor.Ground + Tall;
                sheet.IsWall[index] = isTall || (ground + Chest < floor.Top && probe.IsSolid(x, ground + Chest, z, reach));

                if (IsTimeToRest())
                {
                    await Rest();
                }
            }

            progress((row + 1f) / frame.Height);
        }

        return sheet;
    }
}
