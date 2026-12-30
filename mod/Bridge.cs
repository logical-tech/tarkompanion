using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using SPTarkov.Common.Models.Logging;
using SPTarkov.DI.Annotations;
using SPTarkov.Server.Core.DI;
using SPTarkov.Server.Core.Extensions;
using SPTarkov.Server.Core.Helpers.Items;
using SPTarkov.Server.Core.Helpers.Profile;
using SPTarkov.Server.Core.Models.Common;
using SPTarkov.Server.Core.Models.Eft.Common.Tables;
using SPTarkov.Server.Core.Models.Enums;
using SPTarkov.Server.Core.Models.Spt.Tables;
using SPTarkov.Server.Core.Servers;
using SPTarkov.Server.Core.Servers.Http;
using SPTarkov.Server.Core.Servers.Ws;
using SPTarkov.Server.Core.Services.Commerce;
using SPTarkov.Server.Core.Services.Locales;
using SPTarkov.Server.Core.Services.Profile;
using SPTarkov.Server.Core.Services.Ragfair;
using Path = System.IO.Path;

namespace Tarkompanion;

/// <summary>Secret shared with the web app. Both run on the same PC, so a file is enough.</summary>
[Injectable(InjectionType.Singleton, TypePriority = OnLoadOrder.PostLoad + 1)]
public class BridgeKey(ISptLogger<BridgeKey> logger) : IOnLoad
{
    private byte[] _key = [];

    public Task OnLoadAsync(CancellationToken cancellationToken)
    {
        var folder = Path.GetDirectoryName(typeof(BridgeKey).Assembly.Location)!;
        var path = Path.Combine(folder, "bridge.key");
        if (!File.Exists(path))
        {
            File.WriteAllText(path, Convert.ToHexString(RandomNumberGenerator.GetBytes(32)));
        }

        _key = Encoding.UTF8.GetBytes(File.ReadAllText(path).Trim());
        logger.Success("[Tarkompanion] bridge ready");
        return Task.CompletedTask;
    }

    public bool Matches(string? candidate)
    {
        return _key.Length > 0
            && candidate is not null
            && CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(candidate), _key);
    }
}

/// <summary>Local JSON API used by the web app. It only answers this PC, and only with the key.</summary>
[Injectable]
public class Bridge(
    ISptLogger<Bridge> logger,
    BridgeKey key,
    SaveServer saveServer,
    TemplateTable templateTable,
    LocaleService localeService,
    InventoryHelper inventoryHelper,
    PresetHelper presetHelper,
    RagfairOfferService offerService,
    SptWebSocketConnectionHandler gameSocket,
    MailSendService mailSendService,
    Actions actions,
    MapStore maps,
    LoadingStore loadings,
    HideoutDesk hideout,
    RagfairLinkedItemService linkedItems,
    NeedList needs,
    RaidQuests raidQuests,
    Atlas atlas,
    QuestDesk quests,
    Flares flares,
    LookStore looks,
    VitalsDesk vitals,
    Roster roster,
    GlobalTable globalTable
) : IHttpListener
{
    private const string Prefix = "/tarkompanion/";
    private static readonly JsonSerializerOptions _json = new(JsonSerializerDefaults.Web);
    private static readonly Lock _linkedLock = new();

    public bool CanHandle(HttpContext context)
    {
        return context.Request.Path.StartsWithSegments("/tarkompanion");
    }

    public async Task HandleAsync(MongoId sessionId, HttpContext context, CancellationToken cancellationToken = default)
    {
        var address = context.Connection.RemoteIpAddress;
        if (address is null || !IPAddress.IsLoopback(address) || !key.Matches(context.Request.Headers["X-Tarkompanion-Key"]))
        {
            // Look like any unknown address to everybody else
            context.Response.StatusCode = 404;
            return;
        }

        try
        {
            var parts = (context.Request.Path.Value ?? "")[Prefix.Length..].Split('/', StringSplitOptions.RemoveEmptyEntries);
            if (context.Request.Method == "GET" && parts is ["maps", var name] && maps.GetPicture(name) is { } picture)
            {
                context.Response.ContentType = "image/png";
                await context.Response.SendFileAsync(picture, cancellationToken);
                return;
            }

            var sheets = (context.Request.Method, parts) switch
            {
                ("GET", ["maps", var place, "whole"]) => maps.GetWhole(place),
                ("GET", ["maps", var place, "parts", var part]) => maps.GetPart(place, part),
                _ => null,
            };
            if (sheets is not null)
            {
                context.Response.ContentType = "application/octet-stream";
                await context.Response.SendFileAsync(sheets, cancellationToken);
                return;
            }

            if (context.Request.Method == "GET" && parts is ["pictures", var kind, var picked] && quests.GetPicture(kind, picked) is { } image)
            {
                context.Response.ContentType = Path.GetExtension(image).ToLowerInvariant() == ".png" ? "image/png" : "image/jpeg";
                await context.Response.SendFileAsync(image, cancellationToken);
                return;
            }

            if (context.Request.Method == "GET" && parts is ["looks", var look] && looks.GetPicture(look) is { } drawn)
            {
                context.Response.ContentType = "image/png";
                await context.Response.SendFileAsync(drawn, cancellationToken);
                return;
            }

            var result = (context.Request.Method, parts) switch
            {
                ("GET", ["status"]) => new { ok = true },
                ("GET", ["catalog"]) => GetCatalog(context.Request.Query["lang"]),
                ("GET", ["profiles"]) => GetProfiles(),
                ("GET", ["roster"]) => Retry(roster.GetList),
                ("GET", ["hideout"]) => hideout.GetPlan(context.Request.Query["lang"]),
                ("GET", ["players"]) => Retry(GetPlayers),
                ("GET", ["loadings"]) => await loadings.Wait(
                    int.TryParse(context.Request.Query["after"], out var after) ? after : -1,
                    context.RequestAborted
                ),
                ("GET", ["offers"]) => Retry(GetOffers),
                ("GET", ["ammo"]) => GetAmmo(),
                ("GET", ["linked", var template]) when MongoId.IsValidMongoId(template) => GetLinked(new MongoId(template)),
                ("GET", ["profiles", var id, "stash"]) when Exists(id) => Retry(() => GetStash(new MongoId(id))),
                ("GET", ["profiles", var id, "items", var item, "quote"]) when Exists(id) => Retry(() =>
                    actions.GetQuote(new MongoId(id), item, int.TryParse(context.Request.Query["price"], out var price) ? price : 0)
                ),
                ("GET", ["profiles", var id, "items", var item, "fits"]) when Exists(id) => Retry(() => actions.GetFits(new MongoId(id), item)),
                ("GET", ["profiles", var id, "items", var item, "slots", var slot]) when Exists(id) => Retry(() =>
                    actions.GetOptions(new MongoId(id), item, slot)
                ),
                ("GET", ["profiles", var id, "mail"]) when Exists(id) => Retry(() => GetMail(new MongoId(id), context.Request.Query["lang"])),
                ("GET", ["profiles", var id, "hideout"]) when Exists(id) => await hideout.GetState(
                    new MongoId(id),
                    context.Request.Query["lang"],
                    cancellationToken
                ),
                ("GET", ["profiles", var id, "needs"]) when Exists(id) => Retry(() => needs.Read(new MongoId(id), context.Request.Query["lang"])),
                ("GET", ["profiles", var id, "quests"]) when Exists(id) => await quests.GetList(
                    new MongoId(id),
                    context.Request.Query["lang"],
                    cancellationToken
                ),
                ("GET", ["profiles", var id, "quests", var quest]) when Exists(id) && MongoId.IsValidMongoId(quest) => await quests.GetQuest(
                    new MongoId(id),
                    new MongoId(quest),
                    context.Request.Query["lang"],
                    cancellationToken
                ),
                ("GET", ["profiles", var id, "story"]) when Exists(id) => await quests.GetStory(new MongoId(id), cancellationToken),
                ("GET", ["profiles", var id, "kits", var state, var aim, var quiet]) when Exists(id) => await actions.GetKits(new MongoId(id), state == "used", new Wish(aim, quiet), cancellationToken),
                ("GET", ["profiles", var id, "kits", var state, var aim, var quiet, var weapon, var style]) when Exists(id) => await actions.GetKit(new MongoId(id), state == "used", new Wish(aim, quiet), weapon, style, cancellationToken),
                ("GET", ["profiles", var id, "kits", var state, var aim, var quiet, var weapon, var style, var magazine, var count]) when Exists(id) && int.TryParse(count, out var magazines) =>
                    await actions.GetKit(new MongoId(id), state == "used", new Wish(aim, quiet, magazine, magazines), weapon, style, cancellationToken),
                ("GET", ["profiles", var id, "kitset", var state, var key, var magazine, var count]) when Exists(id) && int.TryParse(count, out var spares) =>
                    await actions.GetKitSet(new MongoId(id), state == "used", key, magazine, spares, cancellationToken),
                ("GET", ["profiles", var id, "looks", var awaited]) when Exists(id) => new { Drawn = looks.IsDrawn(awaited), Drawing = looks.IsDrawing(new MongoId(id), awaited) },
                ("GET", ["profiles", var id, "raid"]) when Exists(id) => GetRaid(new MongoId(id)),
                ("GET", ["profiles", var id, "raid", "vitals"]) when Exists(id) => vitals.Read(new MongoId(id)),
                ("GET", ["profiles", var id, "raid", "quests"]) when Exists(id) => Retry(() => raidQuests.Read(new MongoId(id), context.Request.Query["lang"])),
                ("GET", ["profiles", var id, "atlas"]) when Exists(id) => Retry(() => raidQuests.GetAtlas(new MongoId(id))),
                ("GET", ["profiles", var id, "atlas", var place]) when Exists(id) && atlas.Names.Contains(place) => Retry(() =>
                    raidQuests.ReadPlace(new MongoId(id), place, context.Request.Query["lang"])
                ),
                ("GET", ["maps", var place, "parts"]) => maps.GetPartNames(place),
                ("GET", ["sketches", var place]) when atlas.Names.Contains(place) => atlas.GetLevel(place)?.Dots ?? [],
                ("POST", ["profiles", var id, var action]) when Exists(id) => await Act(
                    new MongoId(id),
                    action,
                    context.Request,
                    cancellationToken
                ),
                _ => null,
            };

            context.Response.StatusCode = result is null ? 404 : 200;
            await context.Response.WriteAsJsonAsync(result ?? new { error = "not_found" }, _json, cancellationToken);
        }
        catch (RefusedException refused)
        {
            context.Response.StatusCode = 409;
            await context.Response.WriteAsJsonAsync(new { error = refused.Code, refused.Detail }, _json, cancellationToken);
        }
        catch (Exception exception) when (exception is not OperationCanceledException)
        {
            logger.Error($"[Tarkompanion] {context.Request.Method} {context.Request.Path} failed: {exception}");
            if (!context.Response.HasStarted)
            {
                context.Response.StatusCode = 500;
                await context.Response.WriteAsJsonAsync(new { error = "bridge_error" }, _json, cancellationToken);
            }
        }
    }

    private static readonly MongoId _softArmorId = new("65649eb40bf0ed77b8044453");
    private const string FlareCaliber = "Caliber26x75";

    private static double GetMedian(IEnumerable<double> values)
    {
        var sorted = values.Order().ToList();
        return sorted.Count == 0 ? 0 : sorted[sorted.Count / 2];
    }

    /// <summary>What the installed SPT says about each round a weapon can fire and about the plates that stop it, other mods included</summary>
    private object GetAmmo()
    {
        var known = templateTable.Handbook.Items.Select(item => item.Id).ToHashSet();
        var templates = templateTable.Items.Values.Where(template => known.Contains(template.Id) && template.Properties is not null).ToList();

        // Splinters of grenades are rounds too, but nothing takes them
        var fired = templates
            .SelectMany(template => (template.Properties!.Chambers ?? []).Concat(template.Properties.Cartridges ?? []))
            .SelectMany(slot => slot.Properties?.Filters ?? [])
            .SelectMany(filter => filter.Filter ?? [])
            .ToHashSet();
        var rounds = templates
            .Where(template => fired.Contains(template.Id) && template.Properties is { Caliber: { Length: > 0 } and not FlareCaliber, PenetrationPower: not null })
            .Select(template =>
            {
                var round = template.Properties!;
                return new
                {
                    Id = template.Id.ToString(),
                    Caliber = round.Caliber!.Replace("Caliber", ""),
                    Damage = round.Damage ?? 0,
                    Pellets = Math.Max(1, (int)(round.ProjectileCount ?? 1)),
                    Penetration = round.PenetrationPower ?? 0,
                    ArmorDamage = round.ArmorDamage ?? 0,
                    Fragmentation = round.FragmentationChance ?? 0,
                    Speed = round.InitialSpeed ?? 0,
                    Recoil = round.AmmoRec ?? 0,
                    Accuracy = round.AmmoAccr ?? 0,
                    LightBleed = round.LightBleedingDelta ?? 0,
                    HeavyBleed = round.HeavyBleedingDelta ?? 0,
                    Tracer = round.Tracer ?? false,
                    // Its harm is in the blast, which these numbers do not tell
                    Explosive = round.AmmoType == "grenade",
                };
            })
            .ToList();

        var materials = globalTable.Configuration.ArmorMaterials;
        var plates = templateTable
            .Items.Values.Where(template => template.Properties is { ArmorClass: >= 1 and <= 6, MaxDurability: > 0, ArmorMaterial: not null })
            .Select(template => (Data: template.Properties!, IsPlate: template.Properties!.ArmorPlateColliders?.Any() == true, IsSoft: template.Parent == _softArmorId))
            .Where(armor => armor.IsPlate || armor.IsSoft)
            .GroupBy(armor => armor.Data.ArmorClass!.Value)
            .OrderBy(group => group.Key)
            .Select(group =>
            {
                // There are hardly any plates of the low classes: those are soft vests
                var isPlate = group.Count(armor => armor.IsPlate) >= 3;
                var typical = group.Where(armor => armor.IsPlate == isPlate).Select(armor => armor.Data).ToList();
                return new
                {
                    Class = group.Key,
                    IsPlate = isPlate,
                    Durability = GetMedian(typical.Select(armor => armor.MaxDurability!.Value)),
                    Destructibility = GetMedian(typical.Select(armor => materials.GetValueOrDefault(armor.ArmorMaterial!.Value)?.Destructibility ?? 0.5)),
                    Blunt = GetMedian(typical.Select(armor => armor.BluntThroughput ?? 0)),
                };
            })
            .ToList();
        return new { Rounds = rounds, Plates = plates };
    }

    /// <summary>What goes on or in an item, and what it goes on: the linked search of the game</summary>
    private object GetLinked(MongoId template)
    {
        // SPT builds the table the first time it is asked, and is not ready for two at once
        lock (_linkedLock)
        {
            return (linkedItems.GetLinkedItems(template) ?? []).Select(id => id.ToString()).ToList();
        }
    }

    private bool Exists(string id)
    {
        return MongoId.IsValidMongoId(id) && saveServer.ProfileExists(new MongoId(id));
    }

    /// <summary>The game can change a list while it is being read. Reading again is enough.</summary>
    private static object Retry(Func<object> read)
    {
        for (var attempt = 0; ; attempt++)
        {
            try
            {
                return read();
            }
            catch (Exception exception) when (attempt < 4 && (exception is InvalidOperationException or ArgumentException))
            {
                Thread.Sleep(20);
            }
        }
    }

    private async Task<object?> Act(MongoId id, string action, HttpRequest request, CancellationToken cancellationToken)
    {
        async Task<T> Read<T>()
        {
            try
            {
                return await request.ReadFromJsonAsync<T>(_json, cancellationToken) ?? throw new RefusedException("bad_request");
            }
            catch (JsonException)
            {
                throw new RefusedException("bad_request");
            }
        }

        return action switch
        {
            "mail" => await SendMail(id, await Read<MailRequest>(), cancellationToken),
            "flare" => flares.Fire(id, await Read<FlareRequest>()),
            "use" => await vitals.Use(id, await Read<UseRequest>(), cancellationToken),
            "buy" => await actions.Buy(id, await Read<BuyRequest>(), cancellationToken),
            "sell" => await actions.SellToTrader(id, await Read<SellRequest>(), cancellationToken),
            "list" => await actions.ListOnFlea(id, await Read<ListRequest>(), cancellationToken),
            "unlist" => await actions.RemoveOffer(id, await Read<OfferIdRequest>(), cancellationToken),
            "move" => await actions.Move(id, await Read<MoveRequest>(), cancellationToken),
            "merge" => await actions.Merge(id, await Read<MergeRequest>(), cancellationToken),
            "mount" => await actions.Mount(id, await Read<MountRequest>(), cancellationToken),
            "load" => await actions.Load(id, await Read<LoadRequest>(), cancellationToken),
            "unload" => await actions.Unload(id, await Read<ItemRequest>(), cancellationToken),
            "unseal" => await actions.Unseal(id, await Read<ItemRequest>(), cancellationToken),
            "split" => await actions.Split(id, await Read<SplitRequest>(), cancellationToken),
            "collect" => await actions.Collect(id, await Read<CollectRequest>(), cancellationToken),
            "power" => await hideout.SwitchPower(id, await Read<PowerRequest>(), cancellationToken),
            "craft" => await hideout.Craft(id, await Read<RecipeRequest>(), cancellationToken),
            "harvest" => await hideout.Harvest(id, await Read<RecipeRequest>(), cancellationToken),
            "fill" => await hideout.Fill(id, await Read<FillRequest>(), cancellationToken),
            "empty" => await hideout.Empty(id, await Read<EmptyRequest>(), cancellationToken),
            "upgrade" => await hideout.StartUpgrade(id, await Read<AreaRequest>(), cancellationToken),
            "finish" => await hideout.FinishUpgrade(id, await Read<AreaRequest>(), cancellationToken),
            "questaccept" => await quests.Accept(id, await Read<QuestRequest>(), cancellationToken),
            "questacceptall" => await quests.AcceptAll(id, await Read<QuestsRequest>(), cancellationToken),
            "questcompleteall" => await quests.CompleteAll(id, await Read<QuestsRequest>(), cancellationToken),
            "questhandover" => await quests.HandOver(id, await Read<QuestGiveRequest>(), cancellationToken),
            "questcomplete" => await quests.Complete(id, await Read<QuestRequest>(), cancellationToken),
            "questreplace" => await quests.Replace(id, await Read<QuestRequest>(), cancellationToken),
            "kit" => await actions.BuyKit(id, await Read<KitRequest>(), cancellationToken),
            "trade" => await actions.Trade(id, await Read<TradeRequest>(), cancellationToken),
            _ => null,
        };
    }

    private object GetProfiles()
    {
        return saveServer
            .GetProfiles()
            .Where(entry => !string.IsNullOrEmpty(entry.Value.CharacterData?.PmcData?.Info?.Nickname))
            .Select(entry =>
            {
                var info = entry.Value.CharacterData!.PmcData!.Info!;
                return new
                {
                    Id = entry.Key.ToString(),
                    info.Nickname,
                    Side = info.Side?.ToString(),
                    Level = info.Level ?? 1,
                    Online = gameSocket.IsWebSocketConnected(entry.Key),
                    InRaid = actions.IsInRaid(entry.Key),
                    Playing = actions.IsPlaying(entry.Key),
                    State = actions.GetGameState(entry.Key),
                    Blocked = actions.IsBlocked(entry.Key),
                };
            })
            .ToList();
    }

    /// <summary>What everybody has done so far, for the leaderboard. The game keeps these counters in the profile.</summary>
    private object GetPlayers()
    {
        var prices = templateTable.Handbook.Items.ToDictionary(item => item.Id, item => item.Price ?? 0);
        return saveServer
            .GetProfiles()
            .Where(entry => !string.IsNullOrEmpty(entry.Value.CharacterData?.PmcData?.Info?.Nickname))
            .Select(entry =>
            {
                var pmc = entry.Value.CharacterData!.PmcData!;
                var info = pmc.Info!;
                var stats = pmc.Stats?.Eft;
                var counters = stats?.OverallCounters?.Items?.ToList() ?? [];

                double Count(params string[] key)
                {
                    return counters.FirstOrDefault(counter => counter.Key is { } parts && parts.Count == key.Length && key.All(parts.Contains))?.Value ?? 0;
                }

                return new
                {
                    Id = entry.Key.ToString(),
                    info.Nickname,
                    Side = info.Side?.ToString(),
                    Level = info.Level ?? 1,
                    Online = gameSocket.IsWebSocketConnected(entry.Key),
                    InRaid = actions.IsInRaid(entry.Key),
                    Playing = actions.IsPlaying(entry.Key),
                    Experience = info.Experience ?? 0,
                    Prestige = info.PrestigeLevel ?? 0,
                    Registered = info.RegistrationDate ?? 0,
                    PlaySeconds = stats?.TotalInGameTime ?? 0,
                    Raids = Count("Sessions", "Pmc"),
                    Survived = Count("ExitStatus", "Survived", "Pmc"),
                    Deaths = Count("Deaths"),
                    Kills = Count("Kills"),
                    PmcKills = Count("KilledPmc"),
                    BossKills = Count("KilledBoss"),
                    Headshots = Count("HeadShots"),
                    Shots = Count("AmmoUsed"),
                    Hits = Count("AmmoReached"),
                    // Kept in centimetres
                    LongestShot = Count("LongestKillShot") / 100,
                    KillStreak = Count("LongestKillStreak"),
                    Distance = Count("Pedometer"),
                    Quests = pmc.Quests?.Count(quest => quest.Status == QuestStatusEnum.Success) ?? 0,
                    Achievements = pmc.Achievements?.Count ?? 0,
                    FleaRating = pmc.RagfairInfo?.Rating ?? 0,
                    Wealth = pmc.Inventory?.Items?.Sum(item => prices.GetValueOrDefault(item.Template) * (item.Upd?.StackObjectsCount ?? 1)) ?? 0,
                };
            })
            .ToList();
    }

    private object GetRaid(MongoId profileId)
    {
        var position = maps.GetPosition(profileId);
        var place = MapStore.GetName(position?.Location);
        return new
        {
            Position = position,
            Place = place,
            Map = place is null ? null : maps.GetMap(place) ?? atlas.GetLevel(place)?.Sketch,
            Flares = position is null ? [] : flares.Read(profileId),
        };
    }

    private object GetStash(MongoId profileId)
    {
        var pmc = saveServer.GetProfile(profileId).CharacterData!.PmcData!;
        var inventory = pmc.Inventory!;
        var stashId = inventory.Stash!.Value.ToString();
        var all = inventory.Items!.ToList();
        var size = inventoryHelper.GetStashSize(pmc);
        var hash = all.GetInventoryItemHash();

        // The stash and the character. The hideout has its own roots.
        var children = all.Where(item => item.ParentId is not null).ToLookup(item => item.ParentId!);
        var equipmentId = inventory.Equipment?.ToString() ?? "";

        List<object> GetInside(string root)
        {
            var queue = new Queue<string>([root]);
            List<object> items = [];
            while (queue.TryDequeue(out var parent))
            {
                foreach (var item in children[parent])
                {
                    queue.Enqueue(item.Id.ToString());
                    var location = item.Location?.Value as ItemLocation;
                    var itemSize = inventoryHelper.GetItemSizeFromHash(item.Template, item.Id, hash);

                    items.Add(
                        new
                        {
                            Id = item.Id.ToString(),
                            Tpl = item.Template.ToString(),
                            Parent = parent,
                            Slot = item.SlotId,
                            X = location?.X,
                            Y = location?.Y,
                            Rotated = location?.R == ItemRotation.Vertical,
                            W = itemSize.Width,
                            H = itemSize.Height,
                            Count = item.Upd?.StackObjectsCount ?? 1,
                            Fir = item.Upd?.SpawnedInSession ?? false,
                            Fixed = item.Upd?.PinLockState is PinLockState.Locked or PinLockState.Pinned,
                            Condition = GetCondition(item),
                            Look = looks.Find(profileId, item, children),
                        }
                    );
                }
            }

            return items;
        }

        return new
        {
            StashId = stashId,
            EquipmentId = equipmentId,
            size.Width,
            size.Height,
            Money = Money.GetMoneyTpls().ToDictionary(tpl => tpl.ToString(), tpl => Actions.GetMoney(pmc, tpl)),
            Items = GetInside(stashId),
            Worn = GetInside(equipmentId),
        };
    }

    private object GetMail(MongoId profileId, string? language)
    {
        var locale = localeService.GetLocaleDb(language);
        return actions
            .GetWaitingMail(profileId)
            // Times are in seconds: among equal ones the last added comes first
            .AsEnumerable()
            .Reverse()
            .OrderByDescending(entry => entry.Message.DateTime)
            .Select(entry =>
            {
                var message = entry.Message;
                var text = string.IsNullOrEmpty(message.TemplateId) ? message.Text : locale.GetValueOrDefault(message.TemplateId);
                return new
                {
                    Id = message.Id.ToString(),
                    Sender = locale.GetValueOrDefault($"{entry.Sender} Nickname"),
                    Text = text ?? "",
                    Time = message.DateTime ?? 0,
                    // Zero means it never expires
                    Expires = message.MaxStorageTime is { } seconds and > 0 ? (message.DateTime ?? 0) + seconds : 0,
                    Items = Actions
                        .GetRoots(message.Items!.Data!)
                        .Select(item => new { Tpl = item.Template.ToString(), Count = item.Upd?.StackObjectsCount ?? 1 })
                        .ToList(),
                };
            })
            .ToList();
    }

    private object GetOffers()
    {
        // Everybody shares one list, and traders are called the same in English and Italian
        var locale = localeService.GetLocaleDb("en");
        return offerService
            .GetOffers()
            .Where(offer => offer.Items is { Count: > 0 })
            .Select(offer =>
            {
                var root = offer.Items![0];
                var isTrader = offer.IsTraderOffer();
                return new
                {
                    Id = offer.Id.ToString(),
                    Tpl = root.Template.ToString(),
                    Kind = isTrader ? "trader" : offer.IsPlayerOffer() ? "player" : "bot",
                    SellerId = offer.User.Id.ToString(),
                    Seller = isTrader ? locale.GetValueOrDefault($"{offer.User.Id} Nickname") : offer.User.Nickname,
                    offer.User.Rating,
                    offer.Quantity,
                    Unlimited = offer.UnlimitedCount ?? false,
                    Pack = offer.SellInOnePiece ?? false,
                    PriceRub = offer.RequirementsCost ?? 0,
                    Cost = (offer.Requirements ?? []).Select(cost => new { Tpl = cost.TemplateId.ToString(), Count = cost.Count ?? 0 }).ToList(),
                    EndTime = offer.EndTime ?? 0,
                    Loyalty = offer.LoyaltyLevel ?? 0,
                    Parts = offer.Items.Count,
                    Condition = GetCondition(root),
                };
            })
            .ToList();
    }

    private static object? GetCondition(Item item)
    {
        var upd = item.Upd;
        return upd switch
        {
            { Repairable: { } value } => new { Now = value.Durability, Max = value.MaxDurability },
            { MedKit.HpResource: { } value } => new { Now = (double?)value, Max = (double?)null },
            { FoodDrink.HpPercent: { } value } => new { Now = (double?)value, Max = (double?)null },
            { Resource.Value: { } value } => new { Now = (double?)value, Max = (double?)null },
            _ => null,
        };
    }

    private object GetCatalog(string? language)
    {
        var locale = localeService.GetLocaleDb(language);
        var handbook = templateTable.Handbook;
        var prices = handbook.Items.ToDictionary(item => item.Id);

        return new
        {
            Categories = (handbook.Categories ?? [])
                .Select(category => new
                {
                    Id = category.Id.ToString(),
                    Parent = category.ParentId?.ToString(),
                    Name = locale.GetValueOrDefault(category.Id.ToString()) ?? category.Id.ToString(),
                })
                .ToList(),
            Items = templateTable
                .Items.Values.Where(template => template.Type != "Node")
                .Select(template =>
                {
                    var id = template.Id.ToString();
                    var entry = prices.GetValueOrDefault(template.Id);
                    var properties = template.Properties;
                    return new
                    {
                        Id = id,
                        Name = locale.GetValueOrDefault($"{id} Name") ?? template.Name ?? id,
                        ShortName = locale.GetValueOrDefault($"{id} ShortName") ?? "",
                        Category = entry?.ParentId.ToString(),
                        Price = entry?.Price ?? 0,
                        Color = properties?.BackgroundColor ?? "default",
                        Stack = properties?.StackMaxSize ?? 1,
                        FleaLevel = actions.GetFleaLevel(template.Id),
                        // A weapon alone is a bare receiver, so its picture is the one of the default build
                        Picture = presetHelper.GetDefaultPreset(template.Id)?.Id.ToString() ?? id,
                        Armor = properties?.ArmorClass ?? 0,
                        // Rounds a magazine or an ammo pack holds
                        Rounds = (int)(properties?.Cartridges?.FirstOrDefault()?.MaxCount ?? properties?.StackSlots?.FirstOrDefault()?.MaxCount ?? 0),
                        IsPack = properties?.StackSlots?.Any() == true,
                        // Ammo packs have a calibre too, but only weapons show it
                        Caliber = string.IsNullOrEmpty(properties?.WeapClass) ? null : properties.AmmoCaliber?.Replace("Caliber", ""),
                        IsSealed = actions.IsSealed(template.Id),
                        Slots = (properties?.Slots ?? [])
                            .Concat(properties?.Chambers ?? [])
                            .Select(slot => new
                            {
                                slot.Name,
                                slot.Required,
                                // Sewn in: soft armour
                                BuiltIn = slot.Properties?.Filters?.Any(filter => filter.Locked == true) == true,
                            })
                            .ToList(),
                        Grids = (properties?.Grids ?? [])
                            .Select(grid => new
                            {
                                grid.Name,
                                W = grid.Properties?.CellsH ?? 0,
                                H = grid.Properties?.CellsV ?? 0,
                            })
                            .ToList(),
                    };
                })
                .ToList(),
        };
    }

    private async Task<object> SendMail(MongoId profileId, MailRequest body, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(body.Message) || body.Message.Length > 500)
        {
            throw new RefusedException("bad_request");
        }

        mailSendService.SendSystemMessageToPlayer(profileId, body.Message, null);
        await saveServer.SaveProfileAsync(profileId, cancellationToken);
        return new { ok = true };
    }

    private record MailRequest(string Message);
}
