using System.Text.Json;
using SPTarkov.DI.Annotations;
using SPTarkov.Server.Core.Models.Common;
using Path = System.IO.Path;

namespace Tarkompanion;

/// <summary>How far a game is in loading a raid, as its mod says. Phase is loading, countdown, raid, or none when the player went back.</summary>
public record LoadingReport(string Phase, string Location, string? Stage, double? Progress, double Elapsed, double? Countdown);

/// <summary>Remaining is null until a first loading has been timed</summary>
public record LoadingState(string Phase, string Location, string? Stage, double? Progress, double Elapsed, double? Remaining);

/// <summary>A loading that got to the raid: when each point was reached, in seconds</summary>
public record LoadingRun(double Total, List<LoadingPoint> Points, long SavedAt);

public record LoadingPoint(string Stage, double Progress, double Seconds);

/// <summary>
///     Follows the loadings of all games. The game itself does not know how long is left, so each loading is timed and the
///     next one is compared with it: the last on the same map or, for a new map, the last on any.
/// </summary>
[Injectable(InjectionType.Singleton)]
public class LoadingStore
{
    private const int MostPoints = 400;
    private static readonly TimeSpan _wait = TimeSpan.FromSeconds(10);

    /// <summary>A game can stand still for long while it loads</summary>
    private static readonly TimeSpan _silence = TimeSpan.FromSeconds(90);
    private static readonly TimeSpan _news = TimeSpan.FromSeconds(10);
    private static readonly string _folder = Path.Combine(Path.GetDirectoryName(typeof(LoadingStore).Assembly.Location)!, "loadings");

    private readonly Lock _lock = new();
    private readonly Dictionary<string, Current> _current = [];
    private readonly Dictionary<string, Dictionary<string, LoadingRun>> _runs = [];
    private int _version;
    private TaskCompletionSource _ring = NewSource();

    private sealed class Current
    {
        public required LoadingState State;
        public DateTime Time;
        public List<LoadingPoint> Points = [];
    }

    private static TaskCompletionSource NewSource()
    {
        return new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
    }

    /// <summary>False when this is not a report</summary>
    public bool Report(MongoId profileId, LoadingReport? report)
    {
        if (
            report is not { Phase: "loading" or "countdown" or "raid" or "none", Location.Length: <= 60, Elapsed: >= 0 and < 7200 }
            || report.Stage is { Length: > 60 }
            || report.Progress is { } progress && progress is not (>= 0 and <= 1)
            || report.Countdown is { } countdown && countdown is not (>= 0 and < 3600)
        )
        {
            return false;
        }

        var id = profileId.ToString();
        lock (_lock)
        {
            if (report.Phase == "none")
            {
                _current.Remove(id);
            }
            else
            {
                if (!_current.TryGetValue(id, out var current) || current.State.Phase == "raid" || report.Elapsed < current.State.Elapsed)
                {
                    _current[id] = current = new Current { State = null! };
                }

                var point = new LoadingPoint(report.Phase == "loading" ? report.Stage ?? "" : report.Phase, report.Progress ?? 0, report.Elapsed);
                var last = current.Points.LastOrDefault();
                if (current.Points.Count < MostPoints && (last is null || last.Stage != point.Stage || point.Progress - last.Progress >= 0.02))
                {
                    current.Points.Add(point);
                }

                var remaining = report.Phase == "raid" ? 0 : report.Countdown ?? Estimate(GetRun(id, report.Location), current.Points, report.Elapsed);
                current.State = new LoadingState(report.Phase, report.Location, report.Stage, report.Progress, report.Elapsed, remaining);
                current.Time = DateTime.UtcNow;
                if (report.Phase == "raid")
                {
                    Save(id, report.Location, new LoadingRun(report.Elapsed, current.Points, DateTimeOffset.UtcNow.ToUnixTimeSeconds()));
                }
            }

            _version++;
            _ring.TrySetResult();
            _ring = NewSource();
        }

        return true;
    }

    /// <summary>Where the earlier loading was at the same point, and how long it took from there</summary>
    private static double? Estimate(LoadingRun? run, List<LoadingPoint> points, double elapsed)
    {
        if (run is null || points.Count == 0)
        {
            return null;
        }

        var here = points[^1];
        var match = run.Points.FindLastIndex(point => point.Stage == here.Stage && point.Progress <= here.Progress);
        if (match < 0)
        {
            match = run.Points.FindIndex(point => point.Stage == here.Stage);
        }

        if (match < 0)
        {
            return Math.Max(0, run.Total - elapsed);
        }

        // Slower than the other time: wait at the next point instead of going past it
        var next = match + 1 < run.Points.Count ? run.Points[match + 1].Seconds : run.Total;
        return Math.Max(0, run.Total - Math.Min(run.Points[match].Seconds + elapsed - here.Seconds, next));
    }

    private LoadingRun? GetRun(string id, string location)
    {
        var runs = GetRuns(id);
        return runs.GetValueOrDefault(location.ToLowerInvariant()) ?? runs.Values.MaxBy(run => run.SavedAt);
    }

    private Dictionary<string, LoadingRun> GetRuns(string id)
    {
        if (_runs.TryGetValue(id, out var runs))
        {
            return runs;
        }

        try
        {
            var path = Path.Combine(_folder, $"{id}.json");
            runs = File.Exists(path) ? JsonSerializer.Deserialize<Dictionary<string, LoadingRun>>(File.ReadAllText(path)) : null;
        }
        catch (Exception exception) when (exception is IOException or JsonException)
        {
            // Only times: they are taken again
        }

        return _runs[id] = runs ?? [];
    }

    private void Save(string id, string location, LoadingRun run)
    {
        var runs = GetRuns(id);
        runs[location.ToLowerInvariant()] = run;
        try
        {
            Directory.CreateDirectory(_folder);
            File.WriteAllText(Path.Combine(_folder, $"{id}.json"), JsonSerializer.Serialize(runs));
        }
        catch (Exception exception) when (exception is IOException or UnauthorizedAccessException)
        {
            // They still count until the server is closed
        }
    }

    public bool IsLoading(MongoId profileId)
    {
        lock (_lock)
        {
            return _current.TryGetValue(profileId.ToString(), out var current) && current.State.Phase != "raid" && DateTime.UtcNow - current.Time < _silence;
        }
    }

    /// <summary>All loadings under way. Holds the answer until there is something newer than the version given.</summary>
    public async Task<object> Wait(int after, CancellationToken cancellationToken)
    {
        Task? ring = null;
        lock (_lock)
        {
            if (after == _version)
            {
                ring = _ring.Task;
            }
        }

        if (ring is not null)
        {
            try
            {
                await ring.WaitAsync(_wait, cancellationToken);
            }
            catch (TimeoutException)
            {
                // Said again as it is, without those that are over
            }
        }

        lock (_lock)
        {
            var now = DateTime.UtcNow;
            foreach (var (id, current) in _current.ToList())
            {
                if (now - current.Time > (current.State.Phase == "raid" ? _news : _silence))
                {
                    _current.Remove(id);
                }
            }

            return new { Version = _version, Loadings = _current.ToDictionary(entry => entry.Key, entry => entry.Value.State) };
        }
    }
}
