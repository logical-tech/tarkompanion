using EFT.Ballistics;
using UnityEngine;

namespace Tarkompanion.Client.Map;

/// <summary>Asks the running level, through its colliders. Only on the main thread.</summary>
internal sealed class GameProbe : ILevelProbe
{
    /// <summary>In metres. Bushes and tree tops are smaller: anything larger on their layer is not one.</summary>
    private const float LargestTree = 25f;

    /// <summary>What is known of a collider after the first time. Steps are asked again for terrain, where they change.</summary>
    private sealed record Thing(Footing Footing, bool IsTerrain, BaseBallistic? Steps, bool IsTooLarge);

    private sealed record Ground(TerrainData Data, Vector3 Corner, Vector3 Size, BaseBallistic? Steps);

    private static readonly Vector3 _down = Vector3.down;

    private readonly Dictionary<ulong, Thing> _things = [];
    private readonly int _solid = MaskOf("Terrain", "HighPolyCollider", "TransparentCollider");
    private readonly int _cover = MaskOf("Foliage", "Water");
    private readonly int _water = LayerMask.NameToLayer("Water");
    private bool _stepsFailed;
    private List<Ground>? _grounds;

    private static int MaskOf(params string[] names)
    {
        return names.Select(LayerMask.NameToLayer).Where(layer => layer >= 0).Aggregate(0, (mask, layer) => mask | (1 << layer));
    }

    public bool LookDown(float x, float z, float from, out Seen seen)
    {
        if (!Physics.Raycast(new Vector3(x, from, z), _down, out var hit, 4000f, _solid, QueryTriggerInteraction.Ignore))
        {
            seen = default;
            return false;
        }

        var thing = Know(hit);
        var footing = thing.Steps is { } steps ? AskStep(steps, hit.m_Point) : thing.Footing;
        seen = new Seen(hit.m_Point.y, footing, thing.IsTerrain, hit.m_Collider.m_rawData);
        return true;
    }

    public bool LookAtGround(float x, float z, out Seen seen)
    {
        seen = default;
        var isFound = false;
        foreach (var ground in _grounds ??= FindGrounds())
        {
            var u = (x - ground.Corner.x) / ground.Size.x;
            var v = (z - ground.Corner.z) / ground.Size.z;
            if (u is < 0 or > 1 || v is < 0 or > 1)
            {
                continue;
            }

            var height = ground.Corner.y + ground.Data.GetInterpolatedHeight(u, v);
            if (!isFound || height > seen.Height)
            {
                isFound = true;
                var footing = ground.Steps is { } steps ? AskStep(steps, new Vector3(x, height, z)) : Footing.Grass;
                seen = new Seen(height, footing, true, 1);
            }
        }

        return isFound;
    }

    /// <summary>Also those switched off, as the game does with what is far from the player</summary>
    private static List<Ground> FindGrounds()
    {
        List<Ground> grounds = [];
        foreach (var terrain in UnityEngine.Object.FindObjectsByType<Terrain>(FindObjectsInactive.Include, FindObjectsSortMode.None))
        {
            if (terrain != null && terrain.terrainData is { } data && data != null && data.size is { x: > 0, z: > 0 } size)
            {
                var steps = terrain.GetComponent<BaseBallistic>();
                grounds.Add(new Ground(data, terrain.transform.position, size, steps == null ? null : steps));
            }
        }

        return grounds;
    }

    public bool LookForCover(float x, float z, out Seen seen)
    {
        seen = default;
        if (!Physics.Raycast(new Vector3(x, 1500f, z), _down, out var hit, 4000f, _cover, QueryTriggerInteraction.Collide))
        {
            return false;
        }

        var thing = Know(hit);
        if (thing.Footing != Footing.Water && thing.IsTooLarge)
        {
            return false;
        }

        seen = new Seen(hit.m_Point.y, thing.Footing == Footing.Water ? Footing.Water : Footing.Grass, false, hit.m_Collider.m_rawData);
        return true;
    }

    public bool IsSolid(float x, float y, float z, float radius)
    {
        return Physics.CheckSphere(new Vector3(x, y, z), radius, _solid, QueryTriggerInteraction.Ignore);
    }

    private Thing Know(in RaycastHit hit)
    {
        var id = hit.m_Collider.m_rawData;
        if (!_things.TryGetValue(id, out var thing))
        {
            _things[id] = thing = Meet(hit.collider);
        }

        return thing;
    }

    private Thing Meet(Collider collider)
    {
        var isTerrain = collider.TryCast<TerrainCollider>() is not null;
        var size = collider.bounds.size;
        var isTooLarge = Math.Max(size.x, size.z) > LargestTree;
        if (collider.gameObject.layer == _water)
        {
            return new Thing(Footing.Water, false, null, isTooLarge);
        }

        var steps = collider.GetComponentInParent<BaseBallistic>();
        if (steps == null)
        {
            return new Thing(isTerrain ? Footing.Grass : Footing.Other, isTerrain, null, isTooLarge);
        }

        if (steps.TryCast<TerrainBallistic>() is not null)
        {
            return new Thing(Footing.Grass, isTerrain, steps, isTooLarge);
        }

        // Steps have no sound of their own for deep water, and rocks may sound like concrete
        var footing = steps.TryCast<BallisticCollider>()?.TypeOfMaterial switch
        {
            MaterialType.Water => Footing.Water,
            MaterialType.Stone => Footing.Rock,
            _ => Translate(steps.SurfaceSound),
        };
        return new Thing(footing, isTerrain, null, isTooLarge);
    }

    private Footing AskStep(BaseBallistic steps, Vector3 point)
    {
        if (_stepsFailed)
        {
            return Footing.Grass;
        }

        try
        {
            return Translate(steps.GetSurfaceSound(point));
        }
        catch (Exception exception)
        {
            _stepsFailed = true;
            Plugin.Logger.LogWarning($"the ground of the map will be all grass: {exception.Message}");
            return Footing.Grass;
        }
    }

    private static Footing Translate(BaseBallistic.ESurfaceSound sound)
    {
        return sound switch
        {
            BaseBallistic.ESurfaceSound.Grass => Footing.Grass,
            BaseBallistic.ESurfaceSound.Soil => Footing.Soil,
            BaseBallistic.ESurfaceSound.Asphalt => Footing.Road,
            BaseBallistic.ESurfaceSound.Concrete or BaseBallistic.ESurfaceSound.Tile => Footing.Paving,
            BaseBallistic.ESurfaceSound.Slate => Footing.Rock,
            BaseBallistic.ESurfaceSound.Gravel => Footing.Gravel,
            BaseBallistic.ESurfaceSound.Wood or BaseBallistic.ESurfaceSound.WoodThick or BaseBallistic.ESurfaceSound.WoodThin => Footing.Wood,
            BaseBallistic.ESurfaceSound.Metal or BaseBallistic.ESurfaceSound.MetalThin => Footing.Metal,
            BaseBallistic.ESurfaceSound.Glass or BaseBallistic.ESurfaceSound.WholeGlass => Footing.Glass,
            BaseBallistic.ESurfaceSound.Puddle or BaseBallistic.ESurfaceSound.Swamp => Footing.Water,
            BaseBallistic.ESurfaceSound.Snow => Footing.Snow,
            BaseBallistic.ESurfaceSound.Garbage or BaseBallistic.ESurfaceSound.GarbageMetal => Footing.Rubbish,
            _ => Footing.Other,
        };
    }
}
