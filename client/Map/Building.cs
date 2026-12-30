namespace Tarkompanion.Client.Map;

/// <summary>A part of a building, as a rectangle of the world, with its floors from the lowest. It may have fewer than the others.</summary>
internal record Wing(float MinX, float MinZ, float MaxX, float MaxZ, Floor[] Floors)
{
    public bool Contains(float x, float z)
    {
        return x >= MinX && x <= MaxX && z >= MinZ && z <= MaxZ;
    }
}

/// <summary>
///     A building one can walk through in a level in the open. On the map the level seen from the sky is the first floor, and
///     those of the building come after it, from the lowest. Changes are the heights between one of them and the next. Where
///     wings overlap the first counts.
/// </summary>
internal record Building(float[] Changes, Wing[] Wings)
{
    private static readonly Floor _garage = new(24.6f, 18.5f, 21f);
    private static readonly Floor _shops = new(30.4f, 25.5f, 27f);

    /// <summary>
    ///     The mall: its edges come from the roofs and terraces a game has measured, the heights from the loot in the SPT
    ///     database. Over the offices of IDEA there is a loft, lower than the upper floor of the shops.
    /// </summary>
    private static readonly Building _interchange = new(
        [25f, 30.5f],
        [
            new(56f, -306f, 97f, -283f, [_garage, _shops, new(34.3f, 30.2f, 31.1f)]),
            new(-159f, -310f, 97f, -183f, [_garage, _shops]),
            new(-199f, -183f, 102f, 73f, [_garage, _shops, new(40.3f, 35f, 36.5f)]),
            new(102f, -79f, 112.5f, -31f, [_garage, _shops, new(40.3f, 35f, 36.5f)]),
            new(-159f, 73f, 97f, 207f, [_garage, _shops]),
        ]
    );

    public static Building? Find(string location)
    {
        return location.Equals("interchange", StringComparison.OrdinalIgnoreCase) ? _interchange : null;
    }

    /// <summary>How many floors it has, without the level around it</summary>
    public int Count => Changes.Length + 1;

    /// <summary>The usual height of a floor, for the whole of it</summary>
    public float GetGround(int floor)
    {
        return Wings.Where(wing => floor < wing.Floors.Length).Max(wing => wing.Floors[floor].Ground);
    }

    /// <summary>Floors count from the lowest of the building. Null where it has none.</summary>
    public Floor? At(int floor, float x, float z)
    {
        foreach (var wing in Wings)
        {
            if (wing.Contains(x, z))
            {
                return floor < wing.Floors.Length ? wing.Floors[floor] : null;
            }
        }

        return null;
    }

    /// <summary>The pixels of a frame the building is in, with some empty ones around it</summary>
    public Area Crop(Frame frame)
    {
        const int Edge = 4;
        var (left, top) = frame.ToPixel(Wings.Min(wing => wing.MinX), Wings.Min(wing => wing.MinZ));
        var (right, bottom) = frame.ToPixel(Wings.Max(wing => wing.MaxX), Wings.Max(wing => wing.MaxZ));
        (left, right) = (Math.Min(left, right), Math.Max(left, right));
        (top, bottom) = (Math.Min(top, bottom), Math.Max(top, bottom));
        var (column, row) = (Math.Max(0, (int)left - Edge), Math.Max(0, (int)top - Edge));
        return new Area(column, row, Math.Max(1, Math.Min(frame.Width, (int)right + 1 + Edge) - column), Math.Max(1, Math.Min(frame.Height, (int)bottom + 1 + Edge) - row));
    }
}
