using System.Collections.Concurrent;
using System.Globalization;
using System.Text.Json;
using SPTarkov.DI.Annotations;
using SPTarkov.Server.Core.DI;
using SPTarkov.Server.Core.DI.Routing;
using SPTarkov.Server.Core.Models.Common;
using SPTarkov.Server.Core.Models.Eft.Common.Request;
using SPTarkov.Server.Core.Models.Eft.Common.Tables;
using SPTarkov.Server.Core.Models.Eft.ItemEvent;
using SPTarkov.Server.Core.Servers;
using SPTarkov.Server.Core.Servers.Http;

namespace Tarkompanion;

/// <summary>What the game must own after a change. Without Gone the item is there, with this count and place, or in this slot.</summary>
public record ItemCheck(string Id, bool Gone, double? Count, int? X, int? Y, string? Parent = null, string? Slot = null);

/// <summary>
///     What the game has to do by itself after a change of the hideout, since the answer to an event does not say it: power,
///     harvest, slots, or reload to read its whole profile again. Filled is how many slots must hold something at the end.
/// </summary>
public record GameStep(string Kind, bool? On = null, int? Area = null, string? Recipe = null, List<GameSlot>? Slots = null, int? Filled = null);

/// <summary>Without an item the slot becomes empty</summary>
public record GameSlot(int Index, string? ItemId);

/// <summary>
///     How a running game takes part in a change made from the web. The game keeps its own copy of the stash, and only
///     updates it with the answers to its own requests. So the mod inside the game keeps a request waiting here; when a
///     change is due it is told to send an ordinary item event, and the answer to that event carries the change.
/// </summary>
[Injectable(InjectionType.Singleton)]
public class GameLink
{
    private static readonly TimeSpan _wait = TimeSpan.FromSeconds(20);
    private static readonly TimeSpan _arrive = TimeSpan.FromSeconds(8);

    /// <summary>Between two waiting requests the game is busy with what it was told, or stands still while it loads something</summary>
    private static readonly TimeSpan _grace = TimeSpan.FromSeconds(15);
    private static readonly TimeSpan _memory = TimeSpan.FromMinutes(30);

    private readonly ConcurrentDictionary<MongoId, Line> _lines = new();

    private sealed class Line
    {
        public DateTime LastSeen;

        /// <summary>The last request of any kind, from a raid too</summary>
        public DateTime LastHeard;
        public int Waiting;
        public TaskCompletionSource Ring = NewSource();
        public Visit? Visit;

        /// <summary>Moved items: taken away by the first answer, they come back in their new place with the second</summary>
        public List<Item>? Rest;
        public List<ItemCheck> Checks = [];
        public GameStep? Step;
    }

    /// <summary>A game whose item event is being held while a change is made</summary>
    public sealed class Visit(MongoId profileId)
    {
        public MongoId ProfileId { get; } = profileId;
        public TaskCompletionSource Arrived { get; } = NewSource();
        public TaskCompletionSource Done { get; } = NewSource();
    }

    private static TaskCompletionSource NewSource()
    {
        return new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
    }

    public bool IsListening(MongoId profileId)
    {
        if (!_lines.TryGetValue(profileId, out var line))
        {
            return false;
        }

        lock (line)
        {
            return line.Waiting > 0 || DateTime.UtcNow - line.LastSeen < _grace;
        }
    }

    public void Hear(MongoId profileId)
    {
        var line = _lines.GetOrAdd(profileId, _ => new Line());
        lock (line)
        {
            line.LastHeard = DateTime.UtcNow;
        }
    }

    /// <summary>The game has the mod, even if it does not listen right now</summary>
    public bool HasMod(MongoId profileId)
    {
        if (!_lines.TryGetValue(profileId, out var line))
        {
            return false;
        }

        lock (line)
        {
            return DateTime.UtcNow - line.LastHeard < _memory;
        }
    }

    /// <summary>Hold the request of a game until a change is due. False means nothing happened, ask again.</summary>
    public async Task<bool> WaitForCall(MongoId profileId, CancellationToken cancellationToken)
    {
        var line = _lines.GetOrAdd(profileId, _ => new Line());
        Task ring;
        lock (line)
        {
            line.LastSeen = DateTime.UtcNow;
            if (IsDue(line))
            {
                return true;
            }

            line.Waiting++;
            ring = line.Ring.Task;
        }

        try
        {
            await ring.WaitAsync(_wait, cancellationToken);
        }
        catch (TimeoutException)
        {
            return false;
        }
        finally
        {
            lock (line)
            {
                line.Waiting--;
                line.LastSeen = DateTime.UtcNow;
            }
        }

        return true;
    }

    private static bool IsDue(Line line)
    {
        return line.Rest is not null || line.Visit is { Arrived.Task.IsCompleted: false };
    }

    /// <summary>Ask a game to send its event. End the visit in any case, or the game stays waiting.</summary>
    public Visit Call(MongoId profileId)
    {
        var line = _lines.GetOrAdd(profileId, _ => new Line());
        var visit = new Visit(profileId);
        lock (line)
        {
            line.Visit = visit;
            line.Ring.TrySetResult();
            line.Ring = NewSource();
        }

        return visit;
    }

    public static async Task<bool> HasArrived(Visit visit, CancellationToken cancellationToken)
    {
        try
        {
            await visit.Arrived.Task.WaitAsync(_arrive, cancellationToken);
            return true;
        }
        catch (TimeoutException)
        {
            return false;
        }
    }

    public void SetRest(MongoId profileId, List<Item> rest, List<ItemCheck> checks)
    {
        var line = _lines.GetOrAdd(profileId, _ => new Line());
        lock (line)
        {
            line.Rest = rest.Count > 0 ? rest : null;
            line.Checks = checks;
        }
    }

    /// <summary>Only a game that is taking part in a change gets it. One that is closed reads everything when it starts.</summary>
    public void SetStep(MongoId profileId, GameStep? step)
    {
        if (_lines.TryGetValue(profileId, out var line))
        {
            lock (line)
            {
                line.Step = line.Visit is null ? null : step;
            }
        }
    }

    public void End(Visit visit)
    {
        if (_lines.TryGetValue(visit.ProfileId, out var line))
        {
            lock (line)
            {
                if (line.Visit == visit)
                {
                    line.Visit = null;
                }
            }
        }

        visit.Done.TrySetResult();
    }

    /// <summary>The event of the game is here. It is answered once the change is written in its output.</summary>
    public async Task Arrive(MongoId profileId, ItemEventRouterResponse output)
    {
        if (!_lines.TryGetValue(profileId, out var line))
        {
            return;
        }

        Visit? visit;
        lock (line)
        {
            line.LastSeen = DateTime.UtcNow;
            if (line.Rest is { } rest)
            {
                output.ProfileChanges[profileId].Items!.NewItems!.AddRange(rest);
                line.Rest = null;
                return;
            }

            visit = line.Visit;
        }

        if (visit is not null && visit.Arrived.TrySetResult())
        {
            await visit.Done.Task;
        }
    }

    /// <summary>What the game should find after its last event, or that another event is needed first</summary>
    public (bool Again, List<ItemCheck> Items, GameStep? Step) TakeChecks(MongoId profileId)
    {
        if (!_lines.TryGetValue(profileId, out var line))
        {
            return (false, [], null);
        }

        lock (line)
        {
            line.LastSeen = DateTime.UtcNow;
            if (line.Rest is not null)
            {
                return (true, [], null);
            }

            var checks = line.Checks;
            line.Checks = [];
            var step = line.Step;
            line.Step = null;
            return (false, checks, step);
        }
    }
}

public record TarkompanionEventRequest : BaseInteractionRequestData;

/// <summary>The item event sent by the mod inside the game</summary>
[Injectable(TypePriority = OnLoadOrder.Routers)]
public sealed class GameEventRouter(GameLink link)
    : ItemEventRouter([
        new ItemRouteAction<TarkompanionEventRequest>(
            "WebFlea",
            async (_, _, _, sessionId, output, _) =>
            {
                await link.Arrive(sessionId, output);
                return output;
            }
        ),
    ]) { }

/// <summary>Requests of the mod inside the game. Like any other of the game, they say who they are with the session cookie.</summary>
[Injectable]
public class GameListener(GameLink link, MapStore maps, LoadingStore loadings, RaidQuests quests, People people, Flares flares, LookStore looks, VitalsDesk vitals, SaveServer saveServer) : IHttpListener
{
    public bool CanHandle(HttpContext context)
    {
        return context.Request.Path.StartsWithSegments("/webfleagame");
    }

    public async Task HandleAsync(MongoId sessionId, HttpContext context, CancellationToken cancellationToken = default)
    {
        object? answer = null;
        if (!sessionId.IsEmpty)
        {
            if (saveServer.ProfileExists(sessionId))
            {
                link.Hear(sessionId);
            }

            try
            {
                switch (context.Request.Path.Value)
                {
                    case "/webfleagame/wait":
                        using (var either = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken, context.RequestAborted))
                        {
                            answer = new { call = await link.WaitForCall(sessionId, either.Token) };
                        }

                        break;
                    case "/webfleagame/looks" when IsPost(sessionId, context):
                        using (var either = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken, context.RequestAborted))
                        {
                            answer = new { look = await looks.WaitForWanted(sessionId, either.Token) };
                        }

                        break;
                    case "/webfleagame/look" when IsPost(sessionId, context):
                        if (await looks.Save(sessionId, context.Request.Query["look"].ToString(), context.Request.Body, cancellationToken))
                        {
                            answer = new { ok = true };
                        }

                        break;
                    case "/webfleagame/check":
                        var (again, items, step) = link.TakeChecks(sessionId);
                        answer = new
                        {
                            again,
                            items,
                            step,
                        };
                        break;
                    case "/webfleagame/position" when IsPost(sessionId, context):
                        var position = await context.Request.ReadFromJsonAsync<RaidPosition>(cancellationToken);
                        if (MapStore.GetName(position?.Location) == "hideout")
                        {
                            // Mods before 0.22.0 took it for a raid
                            answer = new { hasMap = true };
                        }
                        else if (maps.SetPosition(sessionId, position))
                        {
                            answer = new
                            {
                                // Mods before 0.25.0 paint maps by themselves, in a way that is not kept any more
                                hasMap = true,
                                map = MapStore.Version,
                                people = people.GetNames().Keys,
                                flares = flares.Read(sessionId),
                                watched = vitals.IsWatched(sessionId),
                                use = vitals.Take(sessionId),
                            };
                        }

                        break;
                    case "/webfleagame/vitals" when IsPost(sessionId, context):
                        if (vitals.Report(sessionId, await context.Request.ReadFromJsonAsync<RaidVitals>(cancellationToken)))
                        {
                            answer = new { ok = true };
                        }

                        break;
                    case "/webfleagame/used" when IsPost(sessionId, context):
                        // Late answers count for nothing
                        answer = new { ok = vitals.Answer(sessionId, await context.Request.ReadFromJsonAsync<UseAnswer>(cancellationToken)) };
                        break;
                    case "/webfleagame/quests" when IsPost(sessionId, context):
                        answer = new { targets = quests.GetTargets(sessionId) };
                        break;
                    case "/webfleagame/questplaces" when IsPost(sessionId, context):
                        if (quests.Report(sessionId, await context.Request.ReadFromJsonAsync<QuestReport>(cancellationToken)))
                        {
                            answer = new { ok = true };
                        }

                        break;
                    case "/webfleagame/loading" when IsPost(sessionId, context):
                        if (loadings.Report(sessionId, await context.Request.ReadFromJsonAsync<LoadingReport>(cancellationToken)))
                        {
                            answer = new { ok = true };
                        }

                        break;
                    case "/webfleagame/left" when IsPost(sessionId, context):
                        maps.Leave(sessionId);
                        quests.Leave(sessionId);
                        vitals.Leave(sessionId);
                        answer = new { ok = true };
                        break;
                    case "/webfleagame/mapneed" when IsPost(sessionId, context):
                        answer = maps.GetNeed(sessionId, context.Request.Query["location"], ReadWhole(context.Request.Query, "version"), ReadWhole(context.Request.Query, "levels"), ReadWhole(context.Request.Query, "floors"));
                        break;
                    case "/webfleagame/mappart" when IsPost(sessionId, context):
                        var query = context.Request.Query;
                        var part = new PartKey(Math.Max(0, ReadWhole(query, "level")), ReadWhole(query, "floor"), ReadWhole(query, "column"), ReadWhole(query, "row"));
                        if (await maps.SavePart(query["location"], ReadWhole(query, "version"), part, context.Request.Body, cancellationToken))
                        {
                            answer = new { ok = true };
                        }

                        break;
                    case "/webfleagame/map" when IsPost(sessionId, context):
                        if (await maps.Save(ReadMapInfo(context.Request.Query), context.Request.Body, cancellationToken))
                        {
                            answer = new { ok = true };
                        }

                        break;
                }
            }
            catch (OperationCanceledException)
            {
                // The game was closed
                return;
            }
            catch (JsonException)
            {
                // Not something the mod sends: answer like to an unknown address
            }
        }

        context.Response.StatusCode = answer is null ? 404 : 200;
        await context.Response.WriteAsJsonAsync(answer ?? new { error = "not_found" }, cancellationToken);
    }

    private bool IsPost(MongoId sessionId, HttpContext context)
    {
        return context.Request.Method == "POST" && saveServer.ProfileExists(sessionId);
    }

    private static int ReadWhole(IQueryCollection query, string name)
    {
        return int.TryParse(query[name], NumberStyles.None, CultureInfo.InvariantCulture, out var value) ? value : -1;
    }

    private static MapInfo ReadMapInfo(IQueryCollection query)
    {
        double Read(string name)
        {
            return Parse(query[name]);
        }

        static double Parse(string? text)
        {
            return double.TryParse(text, NumberStyles.Float, CultureInfo.InvariantCulture, out var value) ? value : double.NaN;
        }

        return new MapInfo(
            query["location"].ToString(),
            ReadWhole(query, "width"),
            ReadWhole(query, "height"),
            Read("minX"),
            Read("minZ"),
            Read("sizeX"),
            Read("sizeZ"),
            ReadWhole(query, "turn"),
            [.. query["change"].Select(Parse)],
            ReadWhole(query, "version"),
            DetailWidth: ReadWhole(query, "detailWidth"),
            DetailHeight: ReadWhole(query, "detailHeight"),
            Inside: Building.Create([.. query["inside"].Select(Parse)], [.. query["area"].Select(text => (text ?? "").Split(',').Select(Parse).ToArray())])
        );
    }
}
