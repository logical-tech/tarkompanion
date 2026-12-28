namespace Tarkompanion.Client.Map;

/// <summary>The rectangle a map should cover</summary>
internal static class AreaFinder
{
    /// <summary>In metres, from the rest of the level</summary>
    private const float FarthestExit = 300f;
    private const float Smallest = 60f;

    public static ((float X, float Z) Min, (float X, float Z) Max) Find(List<(float X, float Z)> places, List<(float X, float Z)> exits, float margin)
    {
        var (minX, maxX) = Along(places.Select(place => place.X), exits.Select(exit => exit.X));
        var (minZ, maxZ) = Along(places.Select(place => place.Z), exits.Select(exit => exit.Z));
        return ((minX - margin, minZ - margin), (maxX + margin, maxZ + margin));
    }

    private static (float Min, float Max) Along(IEnumerable<float> places, IEnumerable<float> exits)
    {
        var sorted = places.Order().ToList();
        var far = exits.Order().ToList();
        var (min, max) = (float.MaxValue, float.MinValue);
        if (sorted.Count > 0)
        {
            var skipped = sorted.Count / 100;
            (min, max) = (sorted[skipped], sorted[^(skipped + 1)]);
            far = far.Where(value => value > min - FarthestExit && value < max + FarthestExit).ToList();
        }

        if (far.Count > 0)
        {
            (min, max) = (Math.Min(min, far[0]), Math.Max(max, far[^1]));
        }

        var missing = Math.Max(0, Smallest - (max - min)) / 2;
        return (min - missing, max + missing);
    }
}
