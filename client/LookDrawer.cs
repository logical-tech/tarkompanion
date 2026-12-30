using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;
using Comfort.Common;
using EFT;
using EFT.InventoryLogic;
using EFT.UI.DragAndDrop;
using GraphicHelpers;
using Il2CppInterop.Runtime.InteropTypes.Arrays;
using JsonType;
using UnityEngine;

namespace Tarkompanion.Client;

/// <summary>
///     Draws the pictures the site is missing: items with their parts, owned or only planned. The game does it as for its own
///     windows, one at a time and only out of raids, and the picture goes to the server.
/// </summary>
internal class LookDrawer
{
    private static readonly TimeSpan _limit = TimeSpan.FromSeconds(15);
    private static readonly TimeSpan _pause = TimeSpan.FromMilliseconds(250);
    private static readonly JsonSerializerOptions _json = new(JsonSerializerDefaults.Web);

    private record Answer(Wanted? Look);

    /// <summary>An item of the player, or parts to put together. The first is the one that holds the others.</summary>
    private record Wanted(string Look, string? ItemId, List<Part>? Parts);

    private record Part(string Id, string Tpl, string? Parent, string? Slot);

    public async Task Run(CancellationToken stop)
    {
        while (!stop.IsCancellationRequested)
        {
            try
            {
                if (Plugin.GetReadySession() is null)
                {
                    await Task.Delay(1000, stop);
                    continue;
                }

                using var response = await RaidWatch.Send("/webfleagame/looks", null, stop);
                if (response.StatusCode == HttpStatusCode.NotFound)
                {
                    // This server does not collect them
                    await Task.Delay(30_000, stop);
                    continue;
                }

                response.EnsureSuccessStatusCode();
                var wanted = JsonSerializer.Deserialize<Answer>(await response.Content.ReadAsStringAsync(stop), _json)?.Look;
                // A raid may have begun while waiting
                if (wanted is null || Plugin.GetReadySession() is not { } session)
                {
                    continue;
                }

                await Tell(wanted.Look, await TryDraw(session, wanted, stop), stop);
                await Task.Delay(_pause, stop);
            }
            catch (OperationCanceledException) when (stop.IsCancellationRequested)
            {
                return;
            }
            catch (Exception exception)
            {
                Plugin.Logger.LogDebug($"pictures: will try again: {exception.Message}");
                await Task.Delay(5000, CancellationToken.None);
            }
        }
    }

    private static async Task<byte[]?> TryDraw(IEftSession session, Wanted wanted, CancellationToken stop)
    {
        try
        {
            return await Draw(session, wanted, stop);
        }
        catch (Exception exception) when (exception is not OperationCanceledException)
        {
            Plugin.Logger.LogWarning($"picture {wanted.Look} not drawn: {exception}");
            return null;
        }
    }

    private static async Task<byte[]?> Draw(IEftSession session, Wanted wanted, CancellationToken stop)
    {
        var item = wanted.ItemId is { } id ? Plugin.GetItems(session).GetValueOrDefault(id) : Build(wanted.Parts ?? []);
        if (item is null)
        {
            return null;
        }

        // The number is that of the item as the server knows it: another one means it has changed, or is made in another way
        var hash = IconsHash.GetItemHash(item).ToString();
        if (hash != wanted.Look)
        {
            Plugin.Logger.LogInfo($"picture {wanted.Look} of {item.TemplateId} is {hash} here");
            return null;
        }

        var icon = ItemViewFactory.LoadItemIcon(item);
        var start = DateTime.UtcNow;
        while (icon.Sprite == null)
        {
            if (DateTime.UtcNow - start > _limit)
            {
                Plugin.Logger.LogInfo($"picture {wanted.Look} of {item.TemplateId} did not come");
                return null;
            }

            await Task.Delay(100, stop);
        }

        var texture = icon.Sprite.texture;
        var copy = AssetsIsReadableHelper.GetReadableTextureCopy(texture);
        try
        {
            return ImageConversion.EncodeToPNG(copy);
        }
        finally
        {
            if (copy.Pointer != texture.Pointer)
            {
                UnityEngine.Object.Destroy(copy);
            }
        }
    }

    /// <summary>An item that is in no inventory: it is only looked at</summary>
    private static Item? Build(List<Part> parts)
    {
        if (parts.Count == 0 || !Singleton<ItemFactory>.Instantiated)
        {
            return null;
        }

        var flat = new Il2CppReferenceArray<FlatItem>(parts.Count);
        for (var index = 0; index < parts.Count; index++)
        {
            var part = parts[index];
            var item = new FlatItem { _id = new MongoID(part.Id), _tpl = new MongoID(part.Tpl) };
            if (part.Parent is not null)
            {
                item.StringParentId = part.Parent;
                item.slotId = part.Slot;
            }

            flat[index] = item;
        }

        var built = Singleton<ItemFactory>.Instance.FlatItemsToTree(flat, true, null);
        return built.Items.TryGetValue(parts[0].Id, out var root) ? root : null;
    }

    private static async Task Tell(string look, byte[]? png, CancellationToken stop)
    {
        // Empty when it could not be drawn
        var content = new ByteArrayContent(png ?? []);
        content.Headers.ContentType = new MediaTypeHeaderValue("image/png");
        using var response = await RaidWatch.Send($"/webfleagame/look?look={Uri.EscapeDataString(look)}", content, stop);
        if (png is not null)
        {
            Plugin.Logger.LogInfo($"picture {look} drawn: {png.Length / 1024} KB{(response.IsSuccessStatusCode ? "" : ", refused")}");
        }
    }
}
