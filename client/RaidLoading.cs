using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Reflection;
using System.Text.Json;
using System.Text.RegularExpressions;
using Comfort.Common;
using EFT;
using EFT.UI.Matchmaker;
using HarmonyLib;
using SPTushonka.Common.Http;
using SPTushonka.Reflection.Patching;

namespace Tarkompanion.Client;

/// <summary>
///     From the loading screen to the first moment of the raid, tells the server how far the game is. It only reads what the
///     screen shows. The game does not know how long is left: the server works it out from the times before.
/// </summary>
internal partial class RaidLoading
{
    private static readonly TimeSpan _pace = TimeSpan.FromMilliseconds(500);

    /// <summary>Between the loading screen and the raid nothing may be there for a moment</summary>
    private static readonly TimeSpan _gap = TimeSpan.FromSeconds(8);
    private static readonly JsonSerializerOptions _json = new(JsonSerializerDefaults.Web);

    private static MatchmakerTimeHasCome? _screen;
    private static MatchmakerFinalCountdown? _countdown;
    private static DateTime? _opened;

    private record Report(string Phase, string Location, string? Stage, double? Progress, double Elapsed, double? Countdown);

    private string _location = "";
    private string? _stage;
    private bool _stageFailed;

    [GeneratedRegex(@"(\d+(?:[.,]\d+)?)\s*%")]
    private static partial Regex PercentPattern();

    [GeneratedRegex(@"\d+(?::\d+)+")]
    private static partial Regex ClockPattern();

    public static void Enable()
    {
        new LoadingScreenPatch().Enable();
        new CountdownPatch().Enable();
    }

    private class LoadingScreenPatch : ModulePatch
    {
        protected override MethodBase GetTargetMethod()
        {
            return AccessTools.Method(typeof(MatchmakerTimeHasCome), "Show", [typeof(MatchmakerTimeHasCome.TimeHasComeScreenController)]);
        }

        [PatchPostfix]
        public static void PatchPostfix(MatchmakerTimeHasCome __instance)
        {
            _screen = __instance;
            _countdown = null;
            _opened = DateTime.UtcNow;
        }
    }

    private class CountdownPatch : ModulePatch
    {
        protected override MethodBase GetTargetMethod()
        {
            return AccessTools.Method(typeof(MatchmakerFinalCountdown), "Show", [typeof(MatchmakerFinalCountdown.FinalCountdownScreenController)]);
        }

        [PatchPostfix]
        public static void PatchPostfix(MatchmakerFinalCountdown __instance)
        {
            _countdown = __instance;
        }
    }

    public async Task Run(CancellationToken stop)
    {
        while (!stop.IsCancellationRequested)
        {
            try
            {
                await Task.Delay(_pace, stop);
                if (_opened is { } opened)
                {
                    await Follow(opened, stop);
                }
            }
            catch (OperationCanceledException) when (stop.IsCancellationRequested)
            {
                return;
            }
            catch (Exception exception)
            {
                _opened = null;
                Plugin.Logger.LogWarning($"loading not followed: {exception}");
            }
        }
    }

    /// <summary>One loading, until the raid starts or the player goes back</summary>
    private async Task Follow(DateTime opened, CancellationToken stop)
    {
        _location = "";
        _stage = null;
        var lastSign = DateTime.UtcNow;
        while (_opened == opened)
        {
            var elapsed = (DateTime.UtcNow - opened).TotalSeconds;
            // Not a LocalGame: with Fika it is another kind
            var game = Singleton<AbstractGame>.Instantiated ? Singleton<AbstractGame>.Instance?.TryCast<BaseLocalGame<EftGamePlayerOwner>>() : null;
            Report report;
            if (game != null && game.Status == GameStatus.Started)
            {
                report = new Report("raid", ReadLocation(), null, null, elapsed, null);
                Plugin.Logger.LogInfo($"raid started after {elapsed:0} s");
                _opened = null;
            }
            else if (_screen != null && _screen.gameObject.activeInHierarchy)
            {
                lastSign = DateTime.UtcNow;
                var (stage, progress) = ReadStage(_screen, elapsed);
                report = new Report("loading", ReadLocation(), stage, progress, elapsed, null);
            }
            else if (game != null && game.Status is GameStatus.Running or GameStatus.Runned or GameStatus.Starting)
            {
                lastSign = DateTime.UtcNow;
                report = new Report("countdown", ReadLocation(), null, null, elapsed, ReadCountdown());
            }
            else if (DateTime.UtcNow - lastSign < _gap)
            {
                await Task.Delay(_pace, stop);
                continue;
            }
            else
            {
                report = new Report("none", _location, null, null, elapsed, null);
                _opened = null;
            }

            if (!await Send(report, stop))
            {
                // This server does not follow loadings
                _opened = null;
                return;
            }

            await Task.Delay(_pace, stop);
        }
    }

    private string ReadLocation()
    {
        if (_location.Length == 0 && _screen != null)
        {
            _location = _screen._raidSettings?.SelectedLocation?.Id ?? "";
        }

        return _location;
    }

    private (string? Stage, double? Progress) ReadStage(MatchmakerTimeHasCome screen, double elapsed)
    {
        try
        {
            var view = screen._matchingProgressView;
            if (view == null || view._matchingProgress is not { } matching)
            {
                return (null, null);
            }

            var stage = matching.CurrentStage.ToString();
            // The label, because empty numbers of the game cannot be told from real ones here
            var label = view._stageProgress != null && view._stageProgress.gameObject.activeInHierarchy ? view._stageProgress.text : null;
            if (stage != _stage)
            {
                _stage = stage;
                Plugin.Logger.LogInfo($"loading {_location}: {stage} '{label}' after {elapsed:0.0} s");
            }

            var percent = PercentPattern().Match(label ?? "");
            return (
                stage,
                percent.Success ? Math.Clamp(double.Parse(percent.Groups[1].Value.Replace(',', '.'), CultureInfo.InvariantCulture) / 100, 0, 1) : null
            );
        }
        catch (Exception exception)
        {
            if (!_stageFailed)
            {
                _stageFailed = true;
                Plugin.Logger.LogWarning($"loading stage not read: {exception}");
            }

            return (null, null);
        }
    }

    /// <summary>Seconds on the clock of the last screen, when it is there</summary>
    private static double? ReadCountdown()
    {
        if (_countdown == null || !_countdown.gameObject.activeInHierarchy || _countdown._time == null)
        {
            return null;
        }

        var clock = ClockPattern().Match(_countdown._time.text ?? "");
        return clock.Success ? clock.Value.Split(':').Aggregate(0.0, (sum, part) => sum * 60 + int.Parse(part, CultureInfo.InvariantCulture)) : null;
    }

    /// <summary>False when the server does not know the address. Any other trouble is over by the next report.</summary>
    private static async Task<bool> Send(Report report, CancellationToken stop)
    {
        try
        {
            var client = RequestHandler.HttpClient;
            using var request = client.CreateNewHttpRequest(HttpMethod.Post, "/webfleagame/loading");
            request.Content = JsonContent.Create(report, options: _json);
            using var response = await client.HttpClient.SendAsync(request, stop);
            return response.StatusCode != HttpStatusCode.NotFound;
        }
        catch (HttpRequestException)
        {
            return true;
        }
    }
}
