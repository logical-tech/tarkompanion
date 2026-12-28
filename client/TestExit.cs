using System.Reflection;
using Comfort.Common;
using EFT;
using EFT.UI;
using HarmonyLib;
using SPTushonka.Reflection.Patching;
using UnityEngine;
using UnityEngine.Events;
using UnityEngine.UI;

namespace Tarkompanion.Client;

/// <summary>
///     A button in the ESC menu of a raid that ends it as survived, to try the mod without walking to an exit. Off unless
///     turned on in the settings of the mod.
/// </summary>
internal static class TestExit
{
    private const string Label = "ESCI SALVO";

    private static DefaultUIButton? _button;
    private static int _opened;

    public static void Enable()
    {
        new RaidMenuPatch().Enable();
        new MainMenuPatch().Enable();
    }

    private class RaidMenuPatch : ModulePatch
    {
        protected override MethodBase GetTargetMethod()
        {
            return AccessTools.Method(typeof(MenuScreen.RaidMainMenuScreenController), nameof(MenuScreen.RaidMainMenuScreenController.ShowAction));
        }

        [PatchPostfix]
        public static void PatchPostfix(MenuScreen screen)
        {
            _ = AfterRaidMenu(screen);
        }
    }

    /// <summary>The main menu may be the same screen</summary>
    private class MainMenuPatch : ModulePatch
    {
        protected override MethodBase GetTargetMethod()
        {
            return AccessTools.GetDeclaredMethods(typeof(MenuScreen)).Single(method => method.Name == "Show" && method.GetParameters().Length == 5);
        }

        [PatchPostfix]
        public static void PatchPostfix()
        {
            Hide();
        }
    }

    private static async Task AfterRaidMenu(MenuScreen screen)
    {
        try
        {
            // The menu is prepared first and becomes visible a moment later
            var opened = ++_opened;
            for (var i = 0; i < 40 && screen != null && !screen.gameObject.activeInHierarchy; i++)
            {
                await Task.Delay(50);
            }

            await Task.Delay(50);
            if (opened != _opened || screen == null)
            {
                return;
            }

            if (GetRaid() is null)
            {
                Hide();
                return;
            }

            if (_button == null)
            {
                _button = Create(screen);
            }

            if (_button != null)
            {
                _button.gameObject.SetActive(true);
                _button.SetRawText(Label, _button.HeaderSize);
                _button.Interactable = true;
                Place(screen, _button);
            }
        }
        catch (Exception exception)
        {
            Plugin.Logger.LogWarning($"no exit button: {exception}");
        }
    }

    private static void Hide()
    {
        if (_button != null)
        {
            _button.gameObject.SetActive(false);
        }
    }

    private static DefaultUIButton? Create(MenuScreen screen)
    {
        var models = GetGameButtons(screen);
        var model = models.FirstOrDefault(button => button != null && button.gameObject.activeInHierarchy);
        if (model is null)
        {
            foreach (var other in screen.GetComponentsInChildren<DefaultUIButton>(false))
            {
                model ??= other;
            }
        }

        if (model is null)
        {
            var states = models.Select(button => button == null ? "missing" : $"{button.name} {button.gameObject.activeSelf}/{button.gameObject.activeInHierarchy}");
            Plugin.Logger.LogWarning($"no exit button: nothing to copy, menu visible {screen.gameObject.activeInHierarchy}, {string.Join(", ", states)}");
            return null;
        }

        var parent = model.transform.parent;
        var copy = UnityEngine.Object.Instantiate(model.gameObject, parent);
        copy.name = "TarkompanionTestExit";
        copy.transform.SetAsLastSibling();

        var button = copy.GetComponent<DefaultUIButton>();
        // Whatever the copied button did must not happen here
        for (var i = 0; i < button.OnClick.GetPersistentEventCount(); i++)
        {
            button.OnClick.SetPersistentListenerState(i, UnityEventCallState.Off);
        }

        button.OnClick.AddListener((Action)Leave);
        Plugin.Logger.LogInfo($"exit button added, copied from {model.name} in {parent.name}");
        return button;
    }

    private static DefaultUIButton[] GetGameButtons(MenuScreen screen)
    {
        return [screen._disconnectButton, screen._exitButton, screen._hideScreenButton, screen._playButton];
    }

    /// <summary>One step below the lowest of the buttons in view, with the same step there is between them</summary>
    private static void Place(MenuScreen screen, DefaultUIButton button)
    {
        if (button.transform.parent.GetComponent<LayoutGroup>() != null)
        {
            return;
        }

        var corners = new Il2CppInterop.Runtime.InteropTypes.Arrays.Il2CppStructArray<Vector3>(4);
        (float Bottom, float Top) GetSpan(DefaultUIButton other)
        {
            other.GetComponent<RectTransform>().GetWorldCorners(corners);
            return (corners[0].y, corners[1].y);
        }

        List<DefaultUIButton> others = [.. GetGameButtons(screen)];
        foreach (var other in button.transform.parent.GetComponentsInChildren<DefaultUIButton>(false))
        {
            others.Add(other);
        }

        var spans = others
            .Where(other => other != null && other.gameObject.activeInHierarchy && other.GetInstanceID() != button.GetInstanceID())
            .DistinctBy(other => other.GetInstanceID())
            .Select(GetSpan)
            .OrderBy(span => span.Bottom)
            .ToList();
        if (spans.Count == 0)
        {
            return;
        }

        var own = GetSpan(button);
        var gap = spans.Count > 1 ? spans[1].Bottom - spans[0].Top : 0;
        var height = own.Top - own.Bottom;
        // Buttons that overlap, or far from each other, say nothing about the step
        gap = gap > 0 && gap < height ? gap : height * 0.2f;
        button.transform.position += new Vector3(0, spans[0].Bottom - gap - own.Top, 0);
        Plugin.Logger.LogInfo($"exit button at {button.transform.position.y}, buttons above: {string.Join(", ", spans)}");
    }

    private static (LocalGame Game, GameWorld World)? GetRaid()
    {
        if (!Singleton<AbstractGame>.Instantiated || !Singleton<GameWorld>.Instantiated)
        {
            return null;
        }

        var game = Singleton<AbstractGame>.Instance?.TryCast<LocalGame>();
        var world = Singleton<GameWorld>.Instance;
        return game != null && world != null && world.MainPlayer is { HealthController.IsAlive: true } ? (game, world) : null;
    }

    private static void Leave()
    {
        try
        {
            if (GetRaid() is not var (game, world))
            {
                return;
            }

            if (_button != null)
            {
                _button.Interactable = false;
            }

            var exit = GetExitName(world);
            Plugin.Logger.LogInfo($"leaving the raid as survived, through '{exit}'");
            game.Stop(world.MainPlayer.ProfileId, ExitStatus.Survived, exit, 0);
        }
        catch (Exception exception)
        {
            Plugin.Logger.LogError($"could not leave the raid: {exception}");
        }
    }

    /// <summary>An exit that asks for nothing: cars and shared exits also change the standing with traders</summary>
    private static string GetExitName(GameWorld world)
    {
        var points = world.ExfiltrationController?.ExfiltrationPoints;
        if (points is null)
        {
            return "";
        }

        foreach (var point in points)
        {
            if (point != null && point.Requirements is null or { Length: 0 } && point.Settings?.Name is { Length: > 0 } name)
            {
                return name;
            }
        }

        return "";
    }
}
