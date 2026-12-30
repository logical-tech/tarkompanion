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
    Rock,
}

/// <summary>The first thing below a point. Owner tells one object from another. The last two are only for the inside of buildings.</summary>
internal readonly record struct Seen(float Height, Footing Footing, bool IsTerrain, ulong Owner, bool IsWall = false, bool IsBelow = false);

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

    /// <summary>Also for places a little outside the picture</summary>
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

    /// <summary>The other way round, from the left and from the top</summary>
    public (float X, float Y) ToPixel(float worldX, float worldZ)
    {
        var x = (worldX - MinX) / SizeX;
        var z = (worldZ - MinZ) / SizeZ;
        var (u, v) = Turn switch
        {
            1 => (1 - z, 1 - x),
            2 => (1 - x, z),
            3 => (z, x),
            _ => (x, 1 - z),
        };
        return (u * Width, v * Height);
    }
}

/// <summary>A part of a frame, in its pixels. It may go over the edges.</summary>
internal readonly record struct Area(int Left, int Top, int Width, int Height);

/// <summary>What was found for each pixel of one floor, or of a whole level in the open, or of a part of these</summary>
internal sealed class Sheet(Frame frame, Area area)
{
    public readonly Frame Frame = frame;
    public readonly Area Area = area;
    public readonly int Width = area.Width;
    public readonly int Rows = area.Height;
    public readonly float[] Height = new float[area.Width * area.Height];
    public readonly Footing[] Footing = new Footing[area.Width * area.Height];
    public readonly bool[] IsTerrain = new bool[area.Width * area.Height];

    /// <summary>Only inside: a wall, and what belongs to a floor further down</summary>
    public readonly bool[] IsWall = new bool[area.Width * area.Height];
    public readonly bool[] IsBelow = new bool[area.Width * area.Height];

    /// <summary>Only in the open, one for every two pixels each way. No cover where the footing is Nothing.</summary>
    public readonly int CoverWidth = (area.Width + 1) / 2;
    public readonly int CoverRows = (area.Height + 1) / 2;
    public Footing[]? Cover;
    public float[]? CoverHeight;

    public (float X, float Z) ToWorld(int column, int row)
    {
        return Frame.ToWorld(Area.Left + column, Area.Top + row);
    }

    public void Set(int index, in Seen seen)
    {
        Height[index] = seen.Height;
        Footing[index] = seen.Footing;
        IsTerrain[index] = seen.IsTerrain;
        IsWall[index] = seen.IsWall;
        IsBelow[index] = seen.IsBelow;
    }
}

/// <summary>Fills sheets by asking a probe, a little at a time so that the game keeps running smoothly</summary>
internal sealed class LevelScanner(ILevelProbe probe, Func<Task> rest, CancellationToken stop)
{
    private const float Sky = 1500f;

    /// <summary>Of a frame of the game, in milliseconds</summary>
    public double Share { get; set; } = 4;

    /// <summary>Two surfaces count as one when the point between them is this near to where it should be, in metres</summary>
    private const float Flat = 0.06f;
    private const float FlatCover = 0.12f;

    /// <summary>Metres between the first looks. Whatever is thinner is felt for.</summary>
    private const float Stride = 0.6f;

    /// <summary>Grass, earth and gravel mix in small spots, and the page rounds their edges: nearer than this they are not looked for</summary>
    private const float Spot = 0.45f;

    /// <summary>What is lower than this over a flat place may be missed</summary>
    private const float Clearance = 0.1f;

    private readonly Stopwatch _since = Stopwatch.StartNew();
    private int _asked;

    /// <summary>How many pixels in the open had nothing solid, and in how many of those there was no ground either</summary>
    public int Hollow { get; private set; }
    public int Unseen { get; private set; }

    private bool IsTimeToRest()
    {
        return (++_asked & 7) == 0 && _since.Elapsed.TotalMilliseconds > Share;
    }

    private async Task Rest()
    {
        await rest();
        stop.ThrowIfCancellationRequested();
        _since.Restart();
    }

    /// <summary>How many pixels lie between two of the first looks: a power of two, so that halves are whole too</summary>
    private static int GetStep(float pixel, int least)
    {
        var step = least;
        while (step * 2 * pixel <= Stride)
        {
            step *= 2;
        }

        return step;
    }

    /// <summary>
    ///     Looks at the corners of squares and at their middle. When these lie on one flat thing, and nothing thin stands between
    ///     them, the rest of the square is known without looking. Otherwise it is cut in four, down to the single pixels, or to
    ///     Spot of them where only the kind of ground changes. IsClear is told half the diagonal, in pixels, and how much the
    ///     square rises in one pixel.
    /// </summary>
    private async Task<Seen[]> Refine(int width, int rows, int step, int spot, float flat, Func<int, int, Seen> look, Func<int, int, float, float, Seen, bool>? isClear, Action<float> progress)
    {
        var found = new Seen[width * rows];
        var isKnown = new bool[width * rows];
        Stack<(int Left, int Top, int Right, int Bottom)> squares = [];
        var top = 0;
        do
        {
            for (var left = 0; left == 0 || left < width - 1; left += step)
            {
                squares.Push((left, top, Math.Min(left + step, width - 1), Math.Min(top + step, rows - 1)));
                while (squares.TryPop(out var square))
                {
                    Fill(square);
                    if (IsTimeToRest())
                    {
                        await Rest();
                    }
                }
            }

            top += step;
            progress(Math.Min(1f, (float)top / rows));
        } while (top < rows - 1);

        return found;

        Seen Look(int column, int row)
        {
            var index = row * width + column;
            if (!isKnown[index])
            {
                isKnown[index] = true;
                found[index] = look(column, row);
            }

            return found[index];
        }

        void Fill((int Left, int Top, int Right, int Bottom) square)
        {
            var (left, upper, right, bottom) = square;
            var a = Look(left, upper);
            var b = Look(right, upper);
            var c = Look(left, bottom);
            var d = Look(right, bottom);
            var (isWide, isTall) = (right - left > 1, bottom - upper > 1);
            if (!isWide && !isTall)
            {
                return;
            }

            var (middleColumn, middleRow) = ((left + right) / 2, (upper + bottom) / 2);
            var middle = Look(middleColumn, middleRow);
            var isOne = IsSame(a, middle) && IsSame(b, middle) && IsSame(c, middle) && IsSame(d, middle);
            var isGround = !isOne && Math.Max(right - left, bottom - upper) <= spot && IsGround(a, middle) && IsGround(b, middle) && IsGround(c, middle) && IsGround(d, middle);
            if (
                (isOne || isGround)
                && Math.Abs(Between(middleColumn, middleRow) - middle.Height) < flat
                && isClear?.Invoke(middleColumn, middleRow, Math.Max(right - left, bottom - upper) * 0.71f, GetRise(), middle) != false
            )
            {
                for (var row = upper; row <= bottom; row++)
                {
                    for (var column = left; column <= right; column++)
                    {
                        if (!isKnown[row * width + column])
                        {
                            var near = isOne ? middle : column <= middleColumn ? (row <= middleRow ? a : c) : (row <= middleRow ? b : d);
                            found[row * width + column] = near with { Height = Between(column, row) };
                        }
                    }
                }

                return;
            }

            if (isWide && isTall)
            {
                squares.Push((left, upper, middleColumn, middleRow));
                squares.Push((middleColumn, upper, right, middleRow));
                squares.Push((left, middleRow, middleColumn, bottom));
                squares.Push((middleColumn, middleRow, right, bottom));
            }
            else if (isWide)
            {
                squares.Push((left, upper, middleColumn, bottom));
                squares.Push((middleColumn, upper, right, bottom));
            }
            else
            {
                squares.Push((left, upper, right, middleRow));
                squares.Push((left, middleRow, right, bottom));
            }

            float GetRise()
            {
                var x = (b.Height + d.Height - a.Height - c.Height) / 2 / Math.Max(1, right - left);
                var y = (c.Height + d.Height - a.Height - b.Height) / 2 / Math.Max(1, bottom - upper);
                return MathF.Sqrt(x * x + y * y);
            }

            float Between(int column, int row)
            {
                var u = right == left ? 0 : (float)(column - left) / (right - left);
                var v = bottom == upper ? 0 : (float)(row - upper) / (bottom - upper);
                return (a.Height * (1 - u) + b.Height * u) * (1 - v) + (c.Height * (1 - u) + d.Height * u) * v;
            }
        }
    }

    private static bool IsSame(in Seen one, in Seen other)
    {
        return one.Owner == other.Owner && one.Footing == other.Footing && one.IsWall == other.IsWall && one.IsBelow == other.IsBelow;
    }

    private static bool IsGround(in Seen one, in Seen other)
    {
        return one.IsTerrain && other.IsTerrain && one.Owner == other.Owner;
    }

    /// <summary>How far over a slope the middle of a ball must be, to lie on it without sinking in</summary>
    private static float GetLift(float reach, float rise, float pixel)
    {
        var steep = rise / pixel;
        return reach * MathF.Sqrt(1 + steep * steep) + Clearance;
    }

    /// <summary>A level in the open, from the sky</summary>
    public async Task<Sheet> ScanOpen(Frame frame, Area area, Action<float> progress)
    {
        var sheet = new Sheet(frame, area);
        var found = await Refine(sheet.Width, sheet.Rows, GetStep(frame.Pixel, 2), (int)(Spot / frame.Pixel), Flat, Look, IsClear, part => progress(0.85f * part));
        for (var index = 0; index < found.Length; index++)
        {
            sheet.Set(index, found[index]);
        }

        await ScanCover(sheet, part => progress(0.85f + 0.13f * part));
        return sheet;

        Seen Look(int column, int row)
        {
            var (x, z) = sheet.ToWorld(column, row);
            if (probe.LookDown(x, z, Sky, out var seen))
            {
                return seen;
            }

            Hollow++;
            if (probe.LookAtGround(x, z, out seen))
            {
                return seen;
            }

            Unseen++;
            return default;
        }

        // Looks from the sky may all miss a fence or a pole: a ball laid on the place touches it
        bool IsClear(int column, int row, float pixels, float rise, Seen seen)
        {
            if (seen.Footing == Footing.Nothing)
            {
                return true;
            }

            var (x, z) = sheet.ToWorld(column, row);
            var reach = pixels * frame.Pixel;
            return !probe.IsSolid(x, seen.Height + GetLift(reach, rise, frame.Pixel), z, reach);
        }
    }

    /// <summary>Every second pixel is enough for tree tops and water</summary>
    private async Task ScanCover(Sheet sheet, Action<float> progress)
    {
        // Under a bridge there may be water, and under a roof a tree: whoever draws compares the heights
        var found = await Refine(sheet.CoverWidth, sheet.CoverRows, GetStep(sheet.Frame.Pixel * 2, 1), 0, FlatCover, Look, null, progress);
        sheet.Cover = Array.ConvertAll(found, seen => seen.Footing);
        sheet.CoverHeight = Array.ConvertAll(found, seen => seen.Height);

        Seen Look(int column, int row)
        {
            var (x, z) = sheet.ToWorld(column * 2, row * 2);
            return probe.LookForCover(x, z, out var cover) ? cover : default;
        }
    }

    /// <summary>
    ///     What is under the streets. The ceilings down there are at any height, so a look goes on through what it finds: the floor
    ///     is the lowest thing with room for a person above it. Nothing is set where there is only earth.
    /// </summary>
    public async Task<Sheet> ScanUnder(Frame frame, Area area, Basement basement, Action<float> progress)
    {
        const float Room = 1.9f;
        const float Chest = 1.1f;
        const int MostLooks = 10;
        var sheet = new Sheet(frame, area);
        var reach = frame.Pixel * 0.45f;
        for (var row = 0; row < sheet.Rows; row++)
        {
            for (var column = 0; column < sheet.Width; column++)
            {
                var (x, z) = sheet.ToWorld(column, row);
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
                    var index = row * sheet.Width + column;
                    sheet.Set(index, found);
                    sheet.IsWall[index] = probe.IsSolid(x, found.Height + Chest, z, reach);
                }

                if (IsTimeToRest())
                {
                    await Rest();
                }
            }

            progress((row + 1f) / sheet.Rows);
        }

        return sheet;
    }

    /// <summary>
    ///     One floor of a building, from under its ceiling. A look that starts inside a wall goes through it and finds the floor,
    ///     so above every piece of floor something solid is felt for, at the height of the chest and over the head: a wall is
    ///     there both times, a crate or a machine is not. A floor may be at another height in each place, and missing in some.
    /// </summary>
    public async Task<Sheet> ScanFloor(Frame frame, Area area, Func<float, float, Floor?> floorAt, Action<float> progress)
    {
        const float Chest = 1.1f;
        const float OverHead = 2f;
        var sheet = new Sheet(frame, area);
        var thin = frame.Pixel * 0.45f;
        var found = await Refine(sheet.Width, sheet.Rows, GetStep(frame.Pixel, 1), 0, Flat, Look, IsClear, progress);
        for (var index = 0; index < found.Length; index++)
        {
            sheet.Set(index, found[index]);
        }

        return sheet;

        // Where there is a hole the floor of this level is what counts, not the one at the bottom
        float GroundOf(Floor floor, in Seen seen)
        {
            return seen.Footing != Footing.Nothing && !seen.IsBelow && seen.Height < floor.Ground + OverHead ? seen.Height : floor.Ground;
        }

        Seen Look(int column, int row)
        {
            var (x, z) = sheet.ToWorld(column, row);
            if (floorAt(x, z) is not { } floor)
            {
                return default;
            }

            if (probe.LookDown(x, z, floor.Top, out var seen))
            {
                seen = seen with { IsBelow = seen.Height < floor.Bottom };
            }
            else
            {
                seen = default;
            }

            var ground = GroundOf(floor, seen);
            return seen with
            {
                IsWall = ground + Chest < floor.Top
                    && probe.IsSolid(x, ground + Chest, z, thin)
                    && (ground + OverHead >= floor.Top || probe.IsSolid(x, ground + OverHead, z, thin)),
            };
        }

        // A wall thinner than a square would stay between the looks
        bool IsClear(int column, int row, float pixels, float rise, Seen seen)
        {
            if (seen.IsWall)
            {
                return true;
            }

            var (x, z) = sheet.ToWorld(column, row);
            if (floorAt(x, z) is not { } floor)
            {
                return true;
            }

            var reach = pixels * frame.Pixel;
            return !probe.IsSolid(x, GroundOf(floor, seen) + Chest, z, reach)
                && (seen.IsBelow || seen.Footing == Footing.Nothing || !probe.IsSolid(x, seen.Height + GetLift(reach, rise, frame.Pixel), z, reach));
        }
    }
}