namespace Tarkompanion.Client.Map;

/// <summary>One floor: rays start under the ceiling at Top, what they hit below Bottom belongs to a lower floor</summary>
internal record Floor(float Top, float Bottom, float Ground);

/// <summary>
///     A level inside a building, drawn floor by floor from the lowest. Changes are the heights at which a player passes to
///     the next floor. Areas and changes are those of the maps of tarkov.dev (MIT); the rest comes from the spawn and loot
///     heights in the SPT database.
/// </summary>
internal record IndoorLevel(float MinX, float MinZ, float MaxX, float MaxZ, int Turn, float[] Changes, Floor[] Floors)
{
    private static readonly IndoorLevel _factory = new(
        -83.5f,
        -71.5f,
        85.5f,
        73.5f,
        1,
        [-1f, 3f, 6f],
        [new(-0.9f, -8f, -2.65f), new(3.4f, -1.5f, 0f), new(6.6f, 3f, 4.55f), new(10.5f, 6f, 8.1f)]
    );

    private static readonly IndoorLevel _laboratory = new(
        -287f,
        -477f,
        -80f,
        -193f,
        3,
        [-0.9f, 3f],
        [new(-0.9f, -8f, -4f), new(3.4f, -1.5f, 0f), new(6.6f, 3f, 4.3f)]
    );

    private static readonly IndoorLevel _labyrinth = new(-52f, -37f, 53f, 76f, 3, [], [new(3f, -3f, 0f)]);

    public static IndoorLevel? Find(string location)
    {
        var name = location.ToLowerInvariant();
        return name.StartsWith("factory") ? _factory
            : name.StartsWith("laboratory") ? _laboratory
            : name == "labyrinth" ? _labyrinth
            : null;
    }
}
