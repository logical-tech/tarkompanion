using EFT;

namespace Tarkompanion.Client;

/// <summary>
///     A button in the ESC menu of the introduction that ends it. The game tells the server the same as when it is played to
///     the end, and what was picked up in there is thrown away anyway: the stash, the experience and the story are the same.
/// </summary>
internal static class IntroSkip
{
    private const string Level = "Sandbox_start";

    private static readonly RaidMenuButton _button = new("IntroSkip", () => IsItalian() ? "SALTA INTRO" : "SKIP INTRO", IsIntro, Skip);

    public static void Enable()
    {
        _button.Enable();
    }

    public static bool IsIntro()
    {
        return RaidMenuButton.GetRaid() is var (_, world) && string.Equals(world.LocationId, Level, StringComparison.OrdinalIgnoreCase);
    }

    private static bool IsItalian()
    {
        return LocalizationManager.Instance?.Culture is { } language && language.StartsWith("it", StringComparison.OrdinalIgnoreCase);
    }

    private static void Skip()
    {
        try
        {
            if (!IsIntro() || RaidMenuButton.GetRaid() is not var (game, world))
            {
                return;
            }

            _button.Interactable = false;
            Plugin.Logger.LogInfo("skipping the introduction");
            game.Stop(world.MainPlayer.ProfileId, ExitStatus.Survived, "", 0);
        }
        catch (Exception exception)
        {
            _button.Interactable = true;
            Plugin.Logger.LogError($"could not skip the introduction: {exception}");
        }
    }
}
