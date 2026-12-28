namespace Tarkompanion.Client.Map;

/// <summary>Turns a sheet into colours, three bytes a pixel. Muted ones, on the dark of the page.</summary>
internal static class MapPainter
{
    private readonly record struct Ink(float R, float G, float B)
    {
        public Ink Mix(Ink other, float part)
        {
            return new Ink(R + (other.R - R) * part, G + (other.G - G) * part, B + (other.B - B) * part);
        }

        public Ink Times(float light)
        {
            return new Ink(R * light, G * light, B * light);
        }
    }

    /// <summary>That of the page around the map</summary>
    private static readonly Ink _empty = new(14, 19, 19);
    /// <summary>In the open, where the game has no ground at all</summary>
    private static readonly Ink _unseen = new(40, 47, 36);
    private static readonly Ink _line = new(16, 17, 14);
    private static readonly Ink _roof = new(196, 186, 156);
    private static readonly Ink _thing = new(168, 158, 128);
    private static readonly Ink _wall = new(212, 202, 172);
    private static readonly Ink _leaves = new(52, 82, 44);
    private static readonly Ink _contour = new(206, 196, 150);

    private static Ink ColourOf(Footing footing)
    {
        return footing switch
        {
            Footing.Grass => new Ink(84, 98, 58),
            Footing.Soil => new Ink(112, 94, 64),
            Footing.Road => new Ink(66, 68, 72),
            Footing.Paving => new Ink(128, 126, 116),
            Footing.Gravel => new Ink(120, 114, 100),
            Footing.Wood => new Ink(138, 108, 72),
            Footing.Metal => new Ink(104, 112, 118),
            Footing.Glass => new Ink(108, 134, 138),
            Footing.Water => new Ink(44, 88, 114),
            Footing.Snow => new Ink(188, 194, 196),
            Footing.Rubbish => new Ink(106, 98, 84),
            Footing.Other => new Ink(120, 118, 108),
            _ => _empty,
        };
    }

    public static byte[] PaintOpen(Sheet sheet)
    {
        const float Roof = 2.2f;
        const float Thing = 0.45f;
        var (width, height) = (sheet.Frame.Width, sheet.Frame.Height);
        var ground = FindGround(sheet);
        var picture = new byte[width * height * 3];

        Parallel.For(0, height, Limits, row =>
        {
            for (var column = 0; column < width; column++)
            {
                var index = row * width + column;
                var ink = sheet.Footing[index] == Footing.Nothing ? _unseen : ColourOf(sheet.Footing[index]);
                if (sheet.Footing[index] != Footing.Nothing)
                {
                    var isBuilt = !sheet.IsTerrain[index];
                    var above = sheet.Height[index] - ground(column, row);
                    // A road on a bridge is still a road
                    if (isBuilt && above > Thing && sheet.Footing[index] != Footing.Road)
                    {
                        ink = above > Roof ? ink.Mix(_roof, 0.6f) : ink.Mix(_thing, 0.45f);
                    }

                    ink = ink.Times(LightOf(sheet, sheet.Height, column, row));
                    if (IsInShadow(sheet, column, row))
                    {
                        ink = ink.Times(0.66f);
                    }

                    if (isBuilt && IsEdge(sheet, column, row, 0.5f))
                    {
                        ink = ink.Mix(_line, 0.78f);
                    }
                    else if (!isBuilt)
                    {
                        ink = ink.Mix(_contour, ContourAt(sheet, column, row));
                    }
                }

                if (sheet.Cover[index] == Footing.Water)
                {
                    ink = ink.Mix(ColourOf(Footing.Water), 0.82f);
                }
                else if (sheet.Cover[index] != Footing.Nothing)
                {
                    ink = ink.Mix(_leaves.Times(CoverLight(sheet, column, row)), 0.8f);
                }

                Put(picture, index, ink);
            }
        });
        return picture;
    }

    /// <summary>Light walls on dark floors, and what lies further down almost gone</summary>
    public static byte[] PaintFloor(Sheet sheet, float ground)
    {
        var (width, height) = (sheet.Frame.Width, sheet.Frame.Height);
        var picture = new byte[width * height * 3];
        Parallel.For(0, height, Limits, row =>
        {
            for (var column = 0; column < width; column++)
            {
                var index = row * width + column;
                Ink ink;
                if (sheet.IsWall[index])
                {
                    ink = _wall;
                }
                else if (sheet.Footing[index] == Footing.Nothing)
                {
                    ink = _empty;
                }
                else if (sheet.IsBelow[index])
                {
                    ink = _empty.Mix(ColourOf(sheet.Footing[index]), 0.2f);
                }
                else
                {
                    var above = sheet.Height[index] - ground;
                    ink = ColourOf(sheet.Footing[index]).Times(0.72f);
                    if (above > 0.35f && !sheet.IsTerrain[index])
                    {
                        ink = ink.Mix(_thing, 0.55f);
                    }

                    ink = ink.Times(LightOf(sheet, sheet.Height, column, row));
                    if (IsEdge(sheet, column, row, 0.3f))
                    {
                        ink = ink.Mix(_line, 0.7f);
                    }
                }

                Put(picture, index, ink);
            }
        });
        return picture;
    }

    /// <summary>What is under the streets, over a faint picture of these</summary>
    public static byte[] PaintUnder(Sheet sheet, byte[] streets)
    {
        const float Thing = 0.45f;
        const float Faint = 0.22f;
        var (width, height) = (sheet.Frame.Width, sheet.Frame.Height);
        var ground = FindGround(sheet);
        var picture = new byte[width * height * 3];
        Parallel.For(0, height, Limits, row =>
        {
            for (var column = 0; column < width; column++)
            {
                var index = row * width + column;
                Ink ink;
                if (sheet.Footing[index] == Footing.Nothing)
                {
                    ink = _empty.Mix(new Ink(streets[index * 3], streets[index * 3 + 1], streets[index * 3 + 2]), Faint);
                }
                else if (sheet.IsWall[index])
                {
                    ink = _wall;
                }
                else
                {
                    ink = ColourOf(sheet.Footing[index]).Times(0.8f);
                    if (sheet.Height[index] - ground(column, row) > Thing)
                    {
                        ink = ink.Mix(_thing, 0.5f);
                    }

                    ink = ink.Times(LightOf(sheet, sheet.Height, column, row));
                    if (IsEdge(sheet, column, row, 0.3f))
                    {
                        ink = ink.Mix(_line, 0.7f);
                    }
                }

                Put(picture, index, ink);
            }
        });
        return picture;
    }

    /// <summary>The game needs the other cores</summary>
    private static ParallelOptions Limits => new() { MaxDegreeOfParallelism = Math.Max(1, Environment.ProcessorCount / 4) };

    private static void Put(byte[] picture, int index, Ink ink)
    {
        picture[index * 3] = (byte)Math.Clamp(ink.R, 0, 255);
        picture[index * 3 + 1] = (byte)Math.Clamp(ink.G, 0, 255);
        picture[index * 3 + 2] = (byte)Math.Clamp(ink.B, 0, 255);
    }

    /// <summary>
    ///     The height of the ground under roofs and things. The lowest point around each place, then the highest of those: what is
    ///     narrower than the reach disappears, while a slope stays as it is.
    /// </summary>
    private static Func<int, int, float> FindGround(Sheet sheet)
    {
        const float CellMetres = 2f;
        const int Reach = 15;
        var frame = sheet.Frame;
        var cell = Math.Max(1, (int)MathF.Round(CellMetres / frame.Pixel));
        var (columns, rows) = ((frame.Width - 1) / cell + 1, (frame.Height - 1) / cell + 1);
        var low = new float[columns * rows];
        Array.Fill(low, float.NaN);
        for (var row = 0; row < frame.Height; row++)
        {
            for (var column = 0; column < frame.Width; column++)
            {
                var index = row * frame.Width + column;
                ref var lowest = ref low[row / cell * columns + column / cell];
                if (sheet.Footing[index] != Footing.Nothing && !(lowest <= sheet.Height[index]))
                {
                    lowest = sheet.Height[index];
                }
            }
        }

        foreach (var wantsHigher in new[] { false, true })
        {
            low = Spread(low, 1, wantsHigher);
            low = Spread(low, columns, wantsHigher);
        }

        return (column, row) => low[row / cell * columns + column / cell];

        // The lowest or highest within reach, along rows when the stride is one and along columns otherwise
        float[] Spread(float[] from, int stride, bool wantsHigher)
        {
            var to = new float[from.Length];
            var length = stride == 1 ? columns : rows;
            for (var index = 0; index < from.Length; index++)
            {
                var place = stride == 1 ? index % columns : index / columns;
                var best = float.NaN;
                for (var shift = -Math.Min(Reach, place); shift <= Math.Min(Reach, length - 1 - place); shift++)
                {
                    var value = from[index + shift * stride];
                    if (float.IsNaN(best) || (wantsHigher ? value > best : value < best))
                    {
                        best = value;
                    }
                }

                to[index] = best;
            }

            return to;
        }
    }

    /// <summary>Slopes facing the top left are lighter. A sudden step is an edge, not a slope.</summary>
    private static float LightOf(Sheet sheet, float[] heights, int column, int row)
    {
        var (width, height) = (sheet.Frame.Width, sheet.Frame.Height);
        var here = heights[row * width + column];
        var right = Slope(column + 1 < width ? heights[row * width + column + 1] - here : 0);
        var down = Slope(row + 1 < height ? heights[(row + 1) * width + column] - here : 0);
        return 1 + Math.Clamp((right + down) * 0.3f, -0.26f, 0.2f);

        float Slope(float rise)
        {
            return Math.Abs(rise) > 0.8f ? 0 : rise / sheet.Frame.Pixel;
        }
    }

    private static float CoverLight(Sheet sheet, int column, int row)
    {
        // Cover is known two pixels at a time
        var (width, height) = (sheet.Frame.Width, sheet.Frame.Height);
        var index = row * width + column;
        var other = Math.Min(row + 2, height - 1) * width + Math.Min(column + 2, width - 1);
        if (sheet.Cover[other] != sheet.Cover[index])
        {
            return 0.72f;
        }

        return 1 + Math.Clamp((sheet.CoverHeight[other] - sheet.CoverHeight[index]) / sheet.Frame.Pixel * 0.12f, -0.25f, 0.3f);
    }

    /// <summary>Whether something between here and the sun, at the top left and half way up, is high enough</summary>
    private static bool IsInShadow(Sheet sheet, int column, int row)
    {
        const float Longest = 10f;
        var (width, pixel) = (sheet.Frame.Width, sheet.Frame.Pixel);
        var here = sheet.Height[row * width + column];
        var far = Math.Min(Math.Min(column, row), (int)(Longest / pixel));
        for (var step = 1; step <= far; step++)
        {
            var index = (row - step) * width + column - step;
            if (!sheet.IsTerrain[index] && sheet.Footing[index] != Footing.Nothing && sheet.Height[index] - here > 0.4f + step * pixel * 1.6f)
            {
                return true;
            }
        }

        return false;
    }

    /// <summary>On the higher side of a step down</summary>
    private static bool IsEdge(Sheet sheet, int column, int row, float step)
    {
        var (width, height) = (sheet.Frame.Width, sheet.Frame.Height);
        var index = row * width + column;
        return (column > 0 && Falls(index - 1)) || (column + 1 < width && Falls(index + 1)) || (row > 0 && Falls(index - width)) || (row + 1 < height && Falls(index + width));

        bool Falls(int other)
        {
            return sheet.Footing[other] == Footing.Nothing || sheet.Height[index] - sheet.Height[other] > step;
        }
    }

    /// <summary>A line every five metres of height, stronger every twenty five</summary>
    private static float ContourAt(Sheet sheet, int column, int row)
    {
        const float Every = 5f;
        var (width, height) = (sheet.Frame.Width, sheet.Frame.Height);
        var index = row * width + column;
        var here = (int)MathF.Floor(sheet.Height[index] / Every);
        var strongest = 0f;
        if (column + 1 < width)
        {
            Cross(index + 1);
        }

        if (row + 1 < height)
        {
            Cross(index + width);
        }

        return strongest;

        void Cross(int other)
        {
            if (!sheet.IsTerrain[other])
            {
                return;
            }

            var there = (int)MathF.Floor(sheet.Height[other] / Every);
            if (there != here)
            {
                strongest = Math.Max(strongest, Math.Max(here, there) % 5 == 0 ? 0.42f : 0.2f);
            }
        }
    }
}
