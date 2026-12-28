namespace Tarkompanion.Client.Map;

/// <summary>A part of what is under the streets, as a rectangle of the world, with the lowest its floors get</summary>
internal record Cellar(float MinX, float MinZ, float MaxX, float MaxZ, float Bottom)
{
    public bool Contains(float x, float z)
    {
        return x >= MinX && x <= MaxX && z >= MinZ && z <= MaxZ;
    }
}

/// <summary>
///     What lies under a level in the open, drawn as one more floor. Below Change a player is down there. Where cellars
///     overlap the first counts. The garage, the underpass and Change are those of the maps of tarkov.dev (MIT); the rest comes
///     from the spawn and loot heights in the SPT database.
/// </summary>
internal record Basement(float Change, float Highest, Cellar[] Cellars)
{
    private static readonly Basement _groundZero = new(21f, 19.8f, [new(43f, -100f, 117f, 190f, 13f), new(117f, 49f, 143f, 80f, 13f), new(117f, -70f, 226f, 170f, 15.4f)]);

    public static Basement? Find(string location)
    {
        return location.StartsWith("sandbox", StringComparison.OrdinalIgnoreCase) ? _groundZero : null;
    }

    public Cellar? At(float x, float z)
    {
        foreach (var cellar in Cellars)
        {
            if (cellar.Contains(x, z))
            {
                return cellar;
            }
        }

        return null;
    }
}
