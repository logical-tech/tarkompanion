using EFT;
using Tarkompanion.Client.Map;
using UnityEngine;
using UnityEngine.Rendering;

namespace Tarkompanion.Client;

/// <summary>A signal fired from the map of the site. Y is the height of who fired it, Left is in seconds.</summary>
internal record FlareLight(string Id, float X, float Y, float Z, int Floor, float Left);

/// <summary>
///     Lights up in this game the signals of the raid: a beam towards the sky. Every game draws its own, so with Fika nothing
///     has to pass between them.
/// </summary>
internal sealed class Flares
{
    private const float Height = 500f;
    private const float FadeIn = 0.15f;
    private const float FadeOut = 0.6f;

    /// <summary>Metres from which the beam gets wider with the distance, to look as thick from afar</summary>
    private const float Near = 60f;

    private static readonly Color _red = new(1f, 0.1f, 0.05f);

    /// <summary>
    ///     From the outside to the core: many thin layers look like a glow. The last one shines faintly through walls, to be
    ///     found from inside a building too.
    /// </summary>
    private static readonly (float Width, Color Color, float Alpha, float Glow, bool IsThrough)[] _layers =
    [
        (5f, _red, 0.07f, 1f, false),
        (3f, _red, 0.12f, 1f, false),
        (1.7f, _red, 0.25f, 1.5f, false),
        (0.9f, _red, 0.6f, 2f, false),
        (0.35f, new Color(1f, 0.8f, 0.7f), 1f, 3f, false),
        (0.9f, _red, 0.2f, 1f, true),
    ];

    private readonly GameProbe _probe = new();
    /// <summary>When each one goes out, by the clock of the game</summary>
    private readonly Dictionary<string, float> _ends = [];
    private bool _hasFailed;

    /// <summary>To call with every answer of the server: lights the new ones, and puts out those that are gone</summary>
    public void Show(GameWorld world, List<FlareLight> lights, CancellationToken stop)
    {
        var now = Time.realtimeSinceStartup;
        foreach (var id in _ends.Keys.Where(id => lights.All(light => light.Id != id)).ToList())
        {
            _ends[id] = Math.Min(_ends[id], now + FadeOut);
        }

        foreach (var light in lights)
        {
            if (_ends.TryAdd(light.Id, now + light.Left))
            {
                _ = Burn(world, light, stop);
            }
        }
    }

    private async Task Burn(GameWorld world, FlareLight light, CancellationToken stop)
    {
        GameObject? root = null;
        List<Material> materials = [];
        try
        {
            var foot = new Vector3(light.X, FindGround(world.LocationId, light), light.Z);
            root = new GameObject("Tarkompanion flare");
            var beams = _layers.Select(layer => AddBeam(root, foot, layer.IsThrough, layer.Glow, materials)).ToList();
            var lamp = AddLamp(root, foot);

            var start = Time.realtimeSinceStartup;
            // The level takes everything with it when the raid ends
            while (root != null && _ends.TryGetValue(light.Id, out var end) && Time.realtimeSinceStartup < end)
            {
                var now = Time.realtimeSinceStartup;
                var strength = Mathf.Clamp01((now - start) / FadeIn) * Mathf.Clamp01((end - now) / FadeOut) * (0.92f + 0.08f * Mathf.Sin(now * 30f));
                var eye = world != null && world.MainPlayer != null ? world.MainPlayer.Position : foot;
                var width = Math.Max(1f, Vector2.Distance(new Vector2(eye.x, eye.z), new Vector2(foot.x, foot.z)) / Near);
                for (var index = 0; index < beams.Count; index++)
                {
                    var (size, color, alpha, _, _) = _layers[index];
                    beams[index].widthMultiplier = size * width;
                    beams[index].startColor = new Color(color.r, color.g, color.b, alpha * strength);
                    beams[index].endColor = new Color(color.r, color.g, color.b, alpha * strength * 0.15f);
                }

                lamp.intensity = 5f * strength;
                await Task.Delay(1, stop);
            }
        }
        catch (OperationCanceledException)
        {
            // The game is closing
        }
        catch (Exception exception)
        {
            if (!_hasFailed)
            {
                _hasFailed = true;
                Plugin.Logger.LogWarning($"flare not shown: {exception}");
            }
        }
        finally
        {
            if (root != null)
            {
                UnityEngine.Object.Destroy(root);
            }

            foreach (var material in materials.Where(material => material != null))
            {
                UnityEngine.Object.Destroy(material);
            }

            // Kept while the server may still name it, or it would be lit again
            await Task.Delay(TimeSpan.FromSeconds(10), CancellationToken.None);
            _ends.Remove(light.Id);
        }
    }

    /// <summary>The highest thing under the sky, as on the map, or the floor that was looked at</summary>
    private float FindGround(string location, FlareLight light)
    {
        var from = 1500f;
        if (IndoorLevel.Find(location) is { } level)
        {
            from = level.Floors[Math.Clamp(light.Floor, 0, level.Floors.Length - 1)].Top;
        }
        else if (light.Floor == 0 && Basement.Find(location) is { } basement)
        {
            from = basement.Highest;
        }
        else if (light.Floor > 0 && Building.Find(location)?.At(light.Floor - 1, light.X, light.Z) is { } floor)
        {
            from = floor.Top;
        }

        return _probe.LookDown(light.X, light.Z, from, out var seen) ? seen.Height : light.Y;
    }

    private static LineRenderer AddBeam(GameObject root, Vector3 foot, bool isThrough, float glow, List<Material> materials)
    {
        var part = new GameObject("beam");
        part.transform.SetParent(root.transform, false);
        var beam = part.AddComponent<LineRenderer>();
        beam.useWorldSpace = true;
        beam.alignment = LineAlignment.View;
        beam.shadowCastingMode = ShadowCastingMode.Off;
        beam.receiveShadows = false;
        beam.positionCount = 2;
        beam.SetPosition(0, foot);
        beam.SetPosition(1, foot + Vector3.up * Height);
        // Invisible until the first frame has set the strength
        beam.startColor = beam.endColor = Color.clear;

        // Part of the engine itself, so it is there in every game
        var shader = Shader.Find("Hidden/Internal-Colored");
        if (shader == null)
        {
            shader = Shader.Find("Sprites/Default");
        }

        var material = new Material(shader);
        materials.Add(material);
        material.SetInt("_SrcBlend", (int)BlendMode.SrcAlpha);
        material.SetInt("_DstBlend", (int)BlendMode.OneMinusSrcAlpha);
        material.SetInt("_Cull", (int)CullMode.Off);
        material.SetInt("_ZWrite", 0);
        material.SetInt("_ZTest", (int)(isThrough ? CompareFunction.Always : CompareFunction.LessEqual));
        material.SetColor("_Color", new Color(glow, glow, glow, 1f));
        // After everything else that can be seen through, which starts at 3000
        material.renderQueue = 3100 + materials.Count;
        beam.sharedMaterial = material;
        return beam;
    }

    /// <summary>Colours what is around the foot of the beam</summary>
    private static Light AddLamp(GameObject root, Vector3 foot)
    {
        var part = new GameObject("lamp");
        part.transform.SetParent(root.transform, false);
        part.transform.position = foot + Vector3.up * 2f;
        var lamp = part.AddComponent<Light>();
        lamp.type = LightType.Point;
        lamp.color = _red;
        lamp.range = 25f;
        lamp.intensity = 0f;
        lamp.shadows = LightShadows.None;
        return lamp;
    }
}
