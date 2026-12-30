using System.Net;
using System.Text.Json;
using BepInEx;
using BepInEx.Logging;
using BepInEx.Unity.IL2CPP;
using Comfort.Common;
using EFT;
using EFT.InventoryLogic;
using Newtonsoft.Json.Linq;
using SPTushonka.Common.Http;
using SPTushonka.Reflection.Il2Cpp;
using SPTushonka.Reflection.Utils;

namespace Tarkompanion.Client;

/// <summary>
///     Lets the stash change from the web while the game is open. It keeps a request waiting on the server; when a change is
///     due it sends an item event like those of the game, whose answer carries the change, and the game applies it by itself.
/// </summary>
[BepInPlugin(Identity.Guid, Identity.User + "-Tarkompanion", Identity.Version)]
[BepInDependency("com.sptushonka.core")]
public partial class Plugin : BasePlugin
{
    internal static ManualLogSource Logger { get; private set; } = null!;

    private const int MostEvents = 4;
    private static readonly TimeSpan _eventLimit = TimeSpan.FromSeconds(30);
    private static readonly JsonSerializerOptions _json = new(JsonSerializerDefaults.Web);

    private record WaitAnswer(bool Call);

    private record CheckAnswer(bool Again, List<ItemCheck> Items, GameStep? Step);

    private record ItemCheck(string Id, bool Gone, double? Count, int? X, int? Y, string? Parent, string? Slot);

    public override void Load()
    {
        // The core mod has made awaits come back on the main thread, where the game has to be touched
        Logger = Log;
        _ = Run(MainThread.ShutdownToken);
        _ = new RaidWatch().Run(MainThread.ShutdownToken);
        try
        {
            RaidLoading.Enable();
            _ = new RaidLoading().Run(MainThread.ShutdownToken);
        }
        catch (Exception exception)
        {
            Log.LogWarning($"raid loading not followed: {exception}");
        }

        try
        {
            IntroSkip.Enable();
        }
        catch (Exception exception)
        {
            Log.LogWarning($"the introduction cannot be skipped: {exception}");
        }

        if (Config.Bind("Pictures", "DrawForTheSite", true, "Out of raids, the game draws the pictures of weapons with their attachments that the site is missing").Value)
        {
            _ = new LookDrawer().Run(MainThread.ShutdownToken);
        }

        EnableDevTools();
    }

    /// <summary>Does nothing here: what helps while developing is not in the repository</summary>
    partial void EnableDevTools();

    private async Task Run(CancellationToken stop)
    {
        var wasConnected = false;
        while (!stop.IsCancellationRequested)
        {
            try
            {
                if (GetReadySession() is null)
                {
                    await Task.Delay(1000, stop);
                    continue;
                }

                var wait = await Ask<WaitAnswer>("/webfleagame/wait", stop);
                if (wait is null)
                {
                    // This server does not have the mod
                    await Task.Delay(30_000, stop);
                    continue;
                }

                if (!wasConnected)
                {
                    wasConnected = true;
                    Log.LogInfo("connected: the stash can change from the web");
                }

                if (wait.Call && GetReadySession() is { } session)
                {
                    await Update(session, stop);
                }
            }
            catch (OperationCanceledException) when (stop.IsCancellationRequested)
            {
                return;
            }
            catch (Exception exception)
            {
                wasConnected = false;
                Log.LogWarning($"will try again: {exception.Message}");
                await Task.Delay(5000, CancellationToken.None);
            }
        }
    }

    /// <summary>The session, when the menu or the hideout is up and the stash is not in use by a raid</summary>
    internal static IEftSession? GetReadySession()
    {
        var app = ClientAppUtils.GetMainApp();
        if (app is null || app._menuOperation is null)
        {
            return null;
        }

        if (Singleton<GameWorld>.Instantiated && !IsHideout(Singleton<GameWorld>.Instance))
        {
            return null;
        }

        return ClientAppUtils.GetClientApp().GetClientBackEndSession();
    }

    /// <summary>The world of the hideout is not always of the class made for it, but it always has this name</summary>
    internal static bool IsHideout(GameWorld? world)
    {
        return world != null && (world.TryCast<HideoutGameWorld>() is not null || "hideout".Equals(world.LocationId, StringComparison.OrdinalIgnoreCase));
    }

    private async Task Update(IEftSession session, CancellationToken stop)
    {
        // What goes in a slot of the hideout leaves the inventory with the event, but is needed after it
        var before = GetItems(session);
        for (var sent = 0; sent < MostEvents; sent++)
        {
            await SendEvent(session);
            if (await Ask<CheckAnswer>("/webfleagame/check", stop) is not { } check)
            {
                return;
            }

            if (check.Again)
            {
                continue;
            }

            var isRight = Matches(session, check.Items);
            if (!isRight)
            {
                Log.LogWarning("the stash is not what the server says");
            }

            if (!isRight || !Follow(check.Step, before))
            {
                // The game has its own way to read the whole profile again
                Log.LogInfo("reading the profile again");
                session.Cast<IClientSession>().RequireProfileRecovery();
            }

            return;
        }
    }

    private bool Follow(GameStep? step, Dictionary<string, Item> before)
    {
        if (step is null)
        {
            return true;
        }

        try
        {
            var done = HideoutSteps.Apply(step, before);
            Log.LogInfo($"hideout {step.Kind}: {(done ? "done" : "left to the profile")}");
            return done;
        }
        catch (Exception exception)
        {
            Log.LogWarning($"hideout {step.Kind} failed: {exception}");
            return false;
        }
    }

    internal static Dictionary<string, Item> GetItems(IEftSession session)
    {
        Dictionary<string, Item> items = [];
        var inventory = session.Cast<IProfileSession>().Profile.Inventory;
        foreach (var item in inventory.GetPlayerItems(EPlayerItems.All).ToManagedList())
        {
            items[item.Id] = item;
        }

        return items;
    }

    private static async Task SendEvent(IEftSession session)
    {
        var done = new TaskCompletionSource<string?>(TaskCreationOptions.RunContinuationsAsynchronously);
        Action<IResult> callback = result => done.TrySetResult(result.Failed ? result.Error ?? "unknown error" : null);
        session.Cast<IClientSession>().SendOperationRightNow(JObject.Parse("""{"Action":"WebFlea"}"""), callback);
        if (await done.Task.WaitAsync(_eventLimit) is { } error)
        {
            throw new InvalidOperationException($"the event was refused: {error}");
        }
    }

    private bool Matches(IEftSession session, List<ItemCheck> checks)
    {
        if (checks.Count == 0)
        {
            return true;
        }

        var items = GetItems(session);
        var matches = true;
        foreach (var check in checks)
        {
            var found = items.TryGetValue(check.Id, out var item);
            if (found == check.Gone)
            {
                Log.LogWarning($"item {check.Id} should be {(check.Gone ? "gone" : "there")}");
                matches = false;
            }
            else if (found && check.Count is { } count && item!.StackObjectsCount != (int)count)
            {
                Log.LogWarning($"item {check.Id} should be {count} and is {item.StackObjectsCount}");
                matches = false;
            }
            else if (found && check.Slot is { } slot && item!.CurrentAddress?.Container is var container && (container?.ID != slot || container.ParentItem?.Id != check.Parent))
            {
                Log.LogWarning($"item {check.Id} should be in {slot} and is in {container?.ID}");
                matches = false;
            }
            else if (found && check.X is { } x && check.Y is { } y)
            {
                // The player may have moved it in the meantime, so this alone is only worth a note
                var place = item!.CurrentAddress?.TryCast<GridItemAddress>()?.LocationInGrid;
                if (place is null || place.x != x || place.y != y)
                {
                    Log.LogInfo($"item {check.Id} should be at {x},{y} and is at {place?.x},{place?.y}");
                }
            }
        }

        return matches;
    }

    /// <summary>Null when the server does not know the address</summary>
    private static async Task<T?> Ask<T>(string path, CancellationToken stop)
        where T : class
    {
        var client = RequestHandler.HttpClient;
        using var request = client.CreateNewHttpRequest(HttpMethod.Get, path);
        using var response = await client.HttpClient.SendAsync(request, stop);
        if (response.StatusCode == HttpStatusCode.NotFound)
        {
            return null;
        }

        response.EnsureSuccessStatusCode();
        return JsonSerializer.Deserialize<T>(await response.Content.ReadAsStringAsync(stop), _json);
    }
}
