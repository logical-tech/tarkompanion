using SPTarkov.Common.Models.Logging;
using SPTarkov.DI.Annotations;
using SPTarkov.Server.Core.Controllers;
using SPTarkov.Server.Core.Extensions;
using SPTarkov.Server.Core.Helpers.Commerce;
using SPTarkov.Server.Core.Helpers.Items;
using SPTarkov.Server.Core.Helpers.Profile;
using SPTarkov.Server.Core.Helpers.Ragfair;
using SPTarkov.Server.Core.Helpers.Traders;
using SPTarkov.Server.Core.Models.Common;
using SPTarkov.Server.Core.Models.Eft.Common;
using SPTarkov.Server.Core.Models.Eft.Common.Request;
using SPTarkov.Server.Core.Models.Eft.Common.Tables;
using SPTarkov.Server.Core.Models.Eft.Inventory;
using SPTarkov.Server.Core.Models.Eft.ItemEvent;
using SPTarkov.Server.Core.Models.Eft.Profile;
using SPTarkov.Server.Core.Models.Eft.Ragfair;
using SPTarkov.Server.Core.Models.Eft.Trade;
using SPTarkov.Server.Core.Models.Enums;
using SPTarkov.Server.Core.Models.Spt.Config;
using SPTarkov.Server.Core.Models.Spt.Tables;
using SPTarkov.Server.Core.Routers;
using SPTarkov.Server.Core.Servers;
using SPTarkov.Server.Core.Servers.Ws;
using SPTarkov.Server.Core.Services.Commerce;
using SPTarkov.Server.Core.Services.Locales;
using SPTarkov.Server.Core.Services.Profile;
using SPTarkov.Server.Core.Services.Ragfair;
using SPTarkov.Server.Core.Utils;
using SPTarkov.Server.Core.Utils.Cloners;

namespace Tarkompanion;

/// <summary>An action the rules do not allow. The code reaches the web page, which explains it.</summary>
public class RefusedException(string code, double? detail = null) : Exception(code)
{
    public string Code { get; } = code;
    public double? Detail { get; } = detail;
}

public record BuyRequest(string OfferId, int Count);

public record SellRequest(string ItemId, string TraderId, double Price);

public record ListRequest(string ItemId, int Price, double Fee, bool PlayersOnly);

public record OfferIdRequest(string OfferId);

/// <summary>Without X and Y the first free place of the container is used</summary>
public record MoveRequest(string ItemId, string ParentId, string? Slot, int? X, int? Y, bool Rotated);

public record MergeRequest(string ItemId, string WithId);

public record SplitRequest(string ItemId, int Count);

/// <summary>Without a message everything in the mail is taken</summary>
public record CollectRequest(string? MessageId);

public record TradeItem(string Id, int Count);

public record TradeSide(List<TradeItem>? Items, int Money);

/// <summary>What one profile gives to another and what comes back, with the text of the mail each of them gets</summary>
public record TradeRequest(string To, TradeSide? Give, TradeSide? Take, string TextForReceiver, string? TextForSender);

/// <summary>
///     Changes to a profile asked by the web app. SPT trusts what the game sends, so everything a page could get wrong is
///     checked here first.
/// </summary>
[Injectable]
public partial class Actions(
    ISptLogger<Actions> logger,
    SaveServer saveServer,
    EventOutputHolder outputHolder,
    TradeController tradeController,
    RagfairController ragfairController,
    InventoryController inventoryController,
    InventoryHelper inventoryHelper,
    ItemHelper itemHelper,
    HandbookHelper handbookHelper,
    TradeHelper tradeHelper,
    TraderHelper traderHelper,
    TraderAssortHelper traderAssortHelper,
    TradersTable tradersTable,
    FenceService fenceService,
    RagfairOfferService offerService,
    RagfairOfferHelper offerHelper,
    RagfairLevelService levelService,
    RagfairPriceService priceService,
    RagfairTaxService taxService,
    RagfairConfig ragfairConfig,
    GlobalTable globalTable,
    LocaleService localeService,
    MailSendService mailSendService,
    ProfileActivityService activityService,
    SptWebSocketConnectionHandler gameSocket,
    TimeUtil timeUtil,
    JsonUtil jsonUtil,
    GameLink gameLink,
    Gunsmith gunsmith,
    LookStore looks,
    MapStore maps,
    LoadingStore loadings,
    ICloner cloner
)
{
    private const int TradeMailSeconds = 60 * 24 * 60 * 60;
    private const int MostMoneyStacks = 100;
    private static readonly HashSet<MongoId> _currencies = [Money.ROUBLES, Money.DOLLARS, Money.EUROS];

    // Profiles and the event output are not made for several writers at once
    private static readonly SemaphoreSlim _writing = new(1, 1);

    /// <summary>
    ///     A game that is starting has no socket yet but does make requests, and one that crashed in raid stays flagged.
    /// </summary>
    public bool IsPlaying(MongoId profileId)
    {
        return gameSocket.IsWebSocketConnected(profileId)
            || gameLink.IsListening(profileId)
            || activityService.ActiveWithinLastMinutes(profileId, activityService.IsInRaid(profileId) ? 5 : 1);
    }

    /// <summary>With Fika the server is not always told that a raid has begun, but the mod in the game knows</summary>
    public bool IsInRaid(MongoId profileId)
    {
        return activityService.IsInRaid(profileId) || maps.GetPosition(profileId) is not null;
    }

    /// <summary>
    ///     What the game is doing: closed, ready for changes, raid, loading one, switching (just opened or just closed), busy
    ///     (it has the mod but is not listening right now) or apart (it has never been heard)
    /// </summary>
    public string GetGameState(MongoId profileId)
    {
        return !IsPlaying(profileId) ? "closed"
            : IsInRaid(profileId) ? "raid"
            : loadings.IsLoading(profileId) ? "loading"
            : gameLink.IsListening(profileId) ? "ready"
            : !gameSocket.IsWebSocketConnected(profileId) ? "switching"
            : gameLink.HasMod(profileId) ? "busy"
            : "apart";
    }

    /// <summary>
    ///     The game keeps its own copy of the stash, so while it is open a profile can only change with the help of the mod
    ///     inside the game, and never during a raid.
    /// </summary>
    public bool IsBlocked(MongoId profileId)
    {
        return GetGameState(profileId) is not ("closed" or "ready");
    }

    public Task<object> Buy(MongoId profileId, BuyRequest request, CancellationToken cancellationToken)
    {
        return Change(
            profileId,
            pmc =>
            {
                var seller = Purchase(profileId, pmc, Id(request.OfferId) is { } offerId ? offerService.GetOfferByOfferId(offerId) : null, request.Count);
                return (new { ok = true }, seller);
            },
            cancellationToken
        );
    }

    /// <summary>Buy from an offer. When it is of another player, tells who: their profile changed too.</summary>
    private MongoId? Purchase(MongoId profileId, PmcData pmc, RagfairOffer? offer, int wanted)
    {
        var isTrader = offer?.IsTraderOffer() ?? false;
        if (offer?.Items is not { Count: > 0 } || (!isTrader && offer.EndTime <= timeUtil.GetTimeStamp()))
        {
            throw new RefusedException("offer_gone");
        }

        var isPlayer = offer.IsPlayerOffer();
        var isPack = offer.SellInOnePiece ?? false;
        var count = isPack ? offer.Quantity : wanted;
        if (count < 1 || count > offer.Quantity)
        {
            throw new RefusedException("out_of_stock", offer.Quantity);
        }

        if (isPlayer && offer.User.Id == profileId)
        {
            throw new RefusedException("own_offer");
        }

        if (isPlayer && !saveServer.ProfileExists(offer.User.Id))
        {
            throw new RefusedException("offer_gone");
        }

        if (isTrader)
        {
            CheckTraderOffer(profileId, pmc, offer, count);
        }
        else
        {
            CheckFleaLevel(pmc, offer.Items);
        }

        var size = inventoryHelper.GetStashSize(pmc);
        var stackMax = Math.Max(1, itemHelper.GetItem(offer.Items[0].Template).Value?.Properties?.StackMaxSize ?? 1);
        if (count / stackMax > size.Width * size.Height)
        {
            throw new RefusedException("no_space");
        }

        var payment = GetPayment(pmc, offer, isPack ? 1 : count);
        var output = outputHolder.GetOutput(profileId);
        if (isPlayer && isPack)
        {
            // The controller would pay the seller the price of the pack once for every piece in it
            var purchase = new ProcessBuyTradeRequestData
            {
                Action = "TradingConfirm",
                Type = "buy_from_ragfair_pmc",
                TransactionId = offer.User.Id,
                ItemId = offer.Id,
                Count = count,
                SchemeId = 0,
                SchemeItems = payment,
            };
            tradeHelper.BuyItem(pmc, purchase, profileId, ragfairConfig.Dynamic.PurchasesAreFoundInRaid, output);
            ThrowIfRefused(output);
            offerHelper.CompleteOffer(offer.User.Id, offer, 1);
        }
        else
        {
            var purchase = new ProcessRagfairTradeRequestData
            {
                Action = "RagFairBuyOffer",
                Offers = [new OfferRequest { Id = offer.Id.ToString(), Count = count, Items = payment }],
            };
            ThrowIfRefused(tradeController.ConfirmRagfairTrading(pmc, purchase, profileId));
        }

        return isPlayer ? offer.User.Id : (MongoId?)null;
    }

    public object GetQuote(MongoId profileId, string itemId, int price)
    {
        var pmc = GetPmc(profileId);
        var item = FindItem(pmc, itemId);
        var problem = GetListingProblem(pmc, item);
        var locale = localeService.GetLocaleDb("en");

        return new
        {
            Traders = HasContents(pmc, item)
                ? []
                : GetTraderPrices(pmc, item)
                    .OrderByDescending(entry => entry.Roubles)
                    .Select(entry => new
                    {
                        Id = entry.Trader.Id.ToString(),
                        Name = locale.GetValueOrDefault($"{entry.Trader.Id} Nickname") ?? entry.Trader.Nickname,
                        Currency = entry.Currency.ToString(),
                        entry.Price,
                    })
                    .ToList(),
            Flea = new
            {
                Problem = problem?.Code,
                problem?.Detail,
                Fee = problem is null && price > 0 ? GetFee(pmc, item, price) : (double?)null,
            },
        };
    }

    public Task<object> SellToTrader(MongoId profileId, SellRequest request, CancellationToken cancellationToken)
    {
        return Change(
            profileId,
            pmc =>
            {
                var item = FindItem(pmc, request.ItemId);
                CheckCanLeave(pmc, item);
                var offered = GetTraderPrices(pmc, item).FirstOrDefault(entry => entry.Trader.Id.ToString() == request.TraderId);
                if (offered is null)
                {
                    throw new RefusedException("trader_refuses");
                }

                if (Math.Abs(offered.Price - request.Price) > 0.5)
                {
                    throw new RefusedException("price_changed", offered.Price);
                }

                var sale = new ProcessSellTradeRequestData
                {
                    Action = "TradingConfirm",
                    Type = "sell_to_trader",
                    TransactionId = offered.Trader.Id,
                    Price = offered.Price,
                    Items = [new SoldItem { Id = item.Id, Count = item.GetItemStackSize(), SchemeId = 0 }],
                };
                ThrowIfRefused(tradeController.ConfirmTrading(pmc, sale, profileId));
                return (new { ok = true }, null);
            },
            cancellationToken
        );
    }

    public Task<object> ListOnFlea(MongoId profileId, ListRequest request, CancellationToken cancellationToken)
    {
        return Change(
            profileId,
            pmc =>
            {
                var item = FindItem(pmc, request.ItemId);
                if (GetListingProblem(pmc, item) is { } problem)
                {
                    throw problem;
                }

                if (request.Price < 1)
                {
                    throw new RefusedException("bad_price");
                }

                var fee = GetFee(pmc, item, request.Price);
                if (fee > request.Fee + 0.5)
                {
                    throw new RefusedException("price_changed", fee);
                }

                if (GetMoney(pmc, Money.ROUBLES) < fee)
                {
                    throw new RefusedException("not_enough_money", fee);
                }

                // The game may have left the fee of an earlier try here, and it would be used instead of the one just shown
                taxService.ClearStoredOfferTaxById(item.Id);
                var listing = new AddOfferRequestData
                {
                    Action = "RagFairAddOffer",
                    SellInOnePiece = false,
                    Items = [item.Id],
                    Requirements = [new Requirement { Template = Money.ROUBLES, Count = request.Price, OnlyFunctional = false }],
                };
                var output = ragfairController.AddPlayerOffer(pmc, listing, profileId);
                ThrowIfRefused(output);

                var offer = output.ProfileChanges[profileId].RagFairOffers!.Last();
                if (request.PlayersOnly)
                {
                    // Bots buy when one of these comes due, so without any the offer waits for a player
                    offer.SellResults = [];
                }

                return (new { ok = true, OfferId = offer.Id.ToString() }, null);
            },
            cancellationToken
        );
    }

    public Task<object> RemoveOffer(MongoId profileId, OfferIdRequest request, CancellationToken cancellationToken)
    {
        return Change(
            profileId,
            pmc =>
            {
                var offer = pmc.RagfairInfo?.Offers?.FirstOrDefault(offer => offer.Id.ToString() == request.OfferId);
                if (offer is null)
                {
                    throw new RefusedException("offer_gone");
                }

                ThrowIfRefused(ragfairController.FlagOfferForRemoval(offer.Id, profileId));
                return (new { ok = true }, null);
            },
            cancellationToken
        );
    }

    public Task<object> Move(MongoId profileId, MoveRequest request, CancellationToken cancellationToken)
    {
        return Change(
            profileId,
            pmc =>
            {
                var item = FindOwned(pmc, request.ItemId);
                CheckCanTake(pmc, item);
                var target = FindPlace(pmc, item, request);
                var move = new InventoryMoveRequestData
                {
                    Action = "Move",
                    Item = item.Id,
                    To = new SPTarkov.Server.Core.Models.Eft.Inventory.To
                    {
                        Id = target.Parent,
                        Container = target.Slot,
                        Location = new ItemLocationOrIndex(target.Location),
                    },
                };
                var output = outputHolder.GetOutput(profileId);
                inventoryController.MoveItem(pmc, move, profileId, output);
                ThrowIfRefused(output);
                return (new { ok = true }, null);
            },
            cancellationToken
        );
    }

    /// <summary>Put a stack on another one. What does not fit stays where it was.</summary>
    public Task<object> Merge(MongoId profileId, MergeRequest request, CancellationToken cancellationToken)
    {
        return Change(
            profileId,
            pmc =>
            {
                var source = FindPlaced(pmc, request.ItemId);
                var target = FindPlaced(pmc, request.WithId);
                CheckCanMove(source);
                CheckCanMove(target);
                var stackMax = itemHelper.GetItem(source.Template).Value?.Properties?.StackMaxSize ?? 1;
                var room = stackMax - target.GetItemStackSize();
                if (source.Id == target.Id || source.Template != target.Template || room <= 0)
                {
                    throw new RefusedException("cannot_merge");
                }

                var output = outputHolder.GetOutput(profileId);
                if (source.GetItemStackSize() <= room)
                {
                    var merge = new InventoryMergeRequestData { Action = "Merge", Item = source.Id, With = target.Id };
                    inventoryController.MergeItem(pmc, merge, profileId, output);
                }
                else
                {
                    var transfer = new InventoryTransferRequestData { Action = "Transfer", Item = source.Id, With = target.Id, Count = room };
                    inventoryController.TransferItem(pmc, transfer, profileId, output);
                    if (source.Upd?.SpawnedInSession != true && target.Upd?.SpawnedInSession == true)
                    {
                        // Same rule a full merge follows
                        target.Upd.SpawnedInSession = false;
                    }
                }

                ThrowIfRefused(output);
                return (new { ok = true }, null);
            },
            cancellationToken
        );
    }

    public Task<object> Split(MongoId profileId, SplitRequest request, CancellationToken cancellationToken)
    {
        return Change(
            profileId,
            pmc =>
            {
                var item = FindPlaced(pmc, request.ItemId);
                CheckCanMove(item);
                if (request.Count < 1 || request.Count >= item.GetItemStackSize())
                {
                    throw new RefusedException("bad_count");
                }

                var target = FindFreePlace(pmc, item, pmc.Inventory!.Items!.First(parent => parent.Id.ToString() == item.ParentId))
                    ?? FindFreePlace(pmc, item, GetStashItem(pmc))
                    ?? throw new RefusedException("no_space");
                var split = new InventorySplitRequestData
                {
                    Action = "Split",
                    SplitItem = item.Id,
                    NewItem = new MongoId(),
                    Count = request.Count,
                    Container = new Container
                    {
                        Id = target.Parent,
                        ContainerName = target.Slot,
                        Location = new ItemLocationOrIndex(target.Location),
                    },
                };
                var output = outputHolder.GetOutput(profileId);
                inventoryController.SplitItem(pmc, split, profileId, output);
                ThrowIfRefused(output);
                return (new { ok = true }, null);
            },
            cancellationToken
        );
    }

    /// <summary>Take what is attached to one message or to all of them. What does not fit in the stash stays in the mail.</summary>
    public Task<object> Collect(MongoId profileId, CollectRequest request, CancellationToken cancellationToken)
    {
        return Change(
            profileId,
            pmc =>
            {
                var waiting = GetWaitingMail(profileId)
                    .Select(entry => entry.Message)
                    .Where(message => request.MessageId is null || message.Id.ToString() == request.MessageId)
                    .SelectMany(message => GetRoots(message.Items!.Data!).Select(root => (Message: message, Root: root)))
                    // Money first, since it can go on stacks that are already there. Then the largest, which are harder to place
                    .OrderByDescending(entry => _currencies.Contains(entry.Root.Template))
                    .ThenByDescending(entry =>
                    {
                        var size = inventoryHelper.GetItemSizeFromHash(
                            entry.Root.Template,
                            entry.Root.Id,
                            entry.Message.Items!.Data!.GetInventoryItemHash()
                        );
                        return size.Width * size.Height;
                    })
                    .ToList();
                if (waiting.Count == 0)
                {
                    throw new RefusedException("item_gone");
                }

                var output = outputHolder.GetOutput(profileId);
                var taken = waiting.Count(entry => TakeFromMail(profileId, pmc, entry.Message, entry.Root, output));
                if (taken == 0)
                {
                    throw new RefusedException("no_space");
                }

                return (new { ok = true, Left = waiting.Count - taken }, null);
            },
            cancellationToken
        );
    }

    /// <summary>False when there is no place for it</summary>
    private bool TakeFromMail(MongoId profileId, PmcData pmc, Message message, Item root, ItemEventRouterResponse output)
    {
        var owner = new OwnerInfo { Id = message.Id, Type = "Mail" };
        if (_currencies.Contains(root.Template))
        {
            var stackMax = itemHelper.GetItem(root.Template).Value?.Properties?.StackMaxSize ?? 1;
            var stack = pmc.Inventory!.Items!.FirstOrDefault(item =>
                item.Template == root.Template
                && item.ParentId == pmc.Inventory.Stash!.Value.ToString()
                && !IsLocked(item)
                && item.GetItemStackSize() + root.GetItemStackSize() <= stackMax
            );
            if (stack is not null)
            {
                var merge = new InventoryMergeRequestData { Action = "Merge", Item = root.Id, With = stack.Id, FromOwner = owner };
                inventoryController.MergeItem(pmc, merge, profileId, output);
                ThrowIfRefused(output);
                return true;
            }
        }

        var forQuests = inventoryHelper.BelongsInQuestStash(root.Template) && pmc.Inventory!.QuestStashItems is not null;
        var place = forQuests
            ? FindQuestPlace(pmc, message.Items!.Data!.GetItemWithChildren(root.Id))
            : FindFreePlace(pmc, root, GetStashItem(pmc), message.Items!.Data);
        if (place is null)
        {
            return false;
        }

        var move = new InventoryMoveRequestData
        {
            Action = "Move",
            Item = root.Id,
            FromOwner = owner,
            To = new SPTarkov.Server.Core.Models.Eft.Inventory.To
            {
                Id = place.Parent,
                Container = place.Slot,
                Location = new ItemLocationOrIndex(place.Location),
            },
        };
        inventoryController.MoveItem(pmc, move, profileId, output);
        ThrowIfRefused(output);
        return true;
    }

    /// <summary>Quest items and story notes are kept apart from the stash, and SPT has its own way to place them</summary>
    private Place? FindQuestPlace(PmcData pmc, List<Item> family)
    {
        var copy = cloner.Clone(family)!;
        return inventoryHelper.PlaceItemInQuestStash(pmc, copy) && copy[0].Location?.Value is ItemLocation location
            ? new Place(copy[0].ParentId!, copy[0].SlotId!, location)
            : null;
    }

    /// <summary>Messages whose items can still be taken</summary>
    public List<(MongoId Sender, Message Message)> GetWaitingMail(MongoId profileId)
    {
        var now = timeUtil.GetTimeStamp();
        return (saveServer.GetProfile(profileId).DialogueRecords ?? [])
            .SelectMany(entry => (entry.Value.Messages ?? []).Select(message => (entry.Key, message)))
            .Where(entry => entry.message.RewardCollected != true && entry.message.Items?.Data is { Count: > 0 } && !entry.message.HasExpired(now))
            .ToList();
    }

    public static List<Item> GetRoots(List<Item> items)
    {
        var ids = items.Select(item => item.Id.ToString()).ToHashSet();
        return items.Where(item => item.ParentId is null || !ids.Contains(item.ParentId)).ToList();
    }

    /// <summary>
    ///     Pass items and roubles between two profiles, all or nothing. They travel by mail, which the game accepts while it
    ///     is open, so only who gives something has to have it closed.
    /// </summary>
    public async Task<object> Trade(MongoId fromId, TradeRequest request, CancellationToken cancellationToken)
    {
        if (Id(request.To) is not { } toId || !saveServer.ProfileExists(toId))
        {
            throw new RefusedException("unknown_profile");
        }

        var givesAny = GivesAny(request.Give);
        var takesAny = GivesAny(request.Take);
        if (toId == fromId || !(givesAny || takesAny) || request.TextForReceiver is not { Length: > 0 and <= 500 } || request.TextForSender is { Length: > 500 })
        {
            throw new RefusedException("bad_request");
        }

        List<MongoId> givers = [];
        if (givesAny)
        {
            givers.Add(fromId);
        }

        if (takesAny)
        {
            givers.Add(toId);
        }

        return await Write(
            givers,
            [fromId, toId],
            () =>
            {
                var given = TakeOut(fromId, request.Give);
                var returned = TakeOut(toId, request.Take);
                if (given.Count > 0)
                {
                    mailSendService.SendSystemMessageToPlayer(toId, request.TextForReceiver, given, TradeMailSeconds);
                }

                if (returned.Count > 0)
                {
                    mailSendService.SendSystemMessageToPlayer(fromId, request.TextForSender ?? request.TextForReceiver, returned, TradeMailSeconds);
                }

                return (new { ok = true }, null);
            },
            cancellationToken
        );
    }

    private static bool GivesAny(TradeSide? side)
    {
        return side is not null && (side.Money != 0 || side.Items is { Count: > 0 });
    }

    /// <summary>Remove one side of a trade from its stash and return it ready to be mailed</summary>
    private List<Item> TakeOut(MongoId profileId, TradeSide? side)
    {
        List<Item> result = [];
        if (!GivesAny(side))
        {
            return result;
        }

        var pmc = GetPmc(profileId);
        var parent = new MongoId().ToString();
        foreach (var wanted in side!.Items ?? [])
        {
            // The same item twice is not found the second time
            var item = FindItem(pmc, wanted.Id);
            CheckCanMove(item);
            CheckCanLeave(pmc, item);
            var stack = item.GetItemStackSize();
            if (wanted.Count < 1 || wanted.Count > stack)
            {
                throw new RefusedException("bad_count");
            }

            var family = cloner.Clone(wanted.Count < stack ? [item] : pmc.Inventory!.Items!.GetItemWithChildren(item.Id))!;
            if (wanted.Count < stack)
            {
                family[0].Upd!.StackObjectsCount = wanted.Count;
                item.Upd!.StackObjectsCount = stack - wanted.Count;
            }
            else
            {
                inventoryHelper.RemoveItem(pmc, item.Id, profileId);
            }

            family[0].ParentId = parent;
            family[0].SlotId = "main";
            family[0].Location = null;
            result.AddRange(family);
        }

        if (side.Money != 0)
        {
            var stackMax = Math.Max(1, itemHelper.GetItem(Money.ROUBLES).Value?.Properties?.StackMaxSize ?? 1);
            if (side.Money < 0 || side.Money > (long)stackMax * MostMoneyStacks)
            {
                throw new RefusedException("bad_count");
            }

            TakeMoney(profileId, pmc, side.Money);
            for (var left = side.Money; left > 0; left -= stackMax)
            {
                result.Add(
                    new Item
                    {
                        Id = new MongoId(),
                        Template = Money.ROUBLES,
                        ParentId = parent,
                        SlotId = "main",
                        Upd = new Upd { StackObjectsCount = Math.Min(left, stackMax) },
                    }
                );
            }
        }

        return result;
    }

    private void TakeMoney(MongoId profileId, PmcData pmc, int amount)
    {
        if (GetMoney(pmc, Money.ROUBLES) < amount)
        {
            throw new RefusedException("not_enough_money");
        }

        double left = amount;
        var stacks = pmc
            .Inventory!.Items!.Where(item => item.Template == Money.ROUBLES && !IsLocked(item))
            .OrderByDescending(item => IsInStash(pmc, item))
            .ThenBy(item => item.GetItemStackSize())
            .ToList();
        foreach (var stack in stacks)
        {
            var size = stack.GetItemStackSize();
            if (size > left)
            {
                stack.Upd!.StackObjectsCount = size - left;
                return;
            }

            inventoryHelper.RemoveItem(pmc, stack.Id, profileId);
            left -= size;
            if (left <= 0)
            {
                return;
            }
        }
    }

    /// <summary>Remember what a change can touch. Calling the result puts it back.</summary>
    private Action TakeSnapshot(MongoId profileId)
    {
        var profile = saveServer.GetProfile(profileId);
        var pmc = GetPmc(profileId);
        var items = cloner.Clone(pmc.Inventory!.Items);
        var insured = cloner.Clone(pmc.InsuredItems);
        var traders = cloner.Clone(pmc.TradersInfo);
        var counters = cloner.Clone(pmc.TaskConditionCounters);
        var mail = cloner.Clone(profile.DialogueRecords);
        var hideout = cloner.Clone(pmc.Hideout);
        var bonuses = cloner.Clone(pmc.Bonuses);
        var skills = cloner.Clone(pmc.Skills);
        var info = cloner.Clone(pmc.Info);
        var undoQuests = TakeQuestSnapshot(profile, pmc);
        return () =>
        {
            pmc.Inventory.Items = items;
            pmc.InsuredItems = insured;
            pmc.TradersInfo = traders;
            pmc.TaskConditionCounters = counters;
            profile.DialogueRecords = mail;
            pmc.Hideout = hideout;
            pmc.Bonuses = bonuses;
            pmc.Skills = skills;
            pmc.Info = info;
            undoQuests();
        };
    }

    /// <summary>Quests, and all that their rewards can unlock</summary>
    private Action TakeQuestSnapshot(SptProfile profile, PmcData pmc)
    {
        var quests = cloner.Clone(pmc.Quests);
        var repeated = cloner.Clone(pmc.RepeatableQuests);
        var variables = cloner.Clone(pmc.Variables);
        var notes = cloner.Clone(pmc.QuestNotes);
        var completable = cloner.Clone(pmc.CompletableItems);
        var locations = cloner.Clone(pmc.UnlockedLocations);
        var unlocked = cloner.Clone(pmc.UnlockedInfo);
        var achievements = cloner.Clone(pmc.Achievements);
        var customisation = cloner.Clone(profile.CustomisationUnlocks);
        var refreshes = cloner.Clone(profile.SptData?.FreeRepeatableRefreshUsedCount);
        var scav = profile.CharacterData?.ScavData;
        var scavQuests = cloner.Clone(scav?.Quests);
        var scavAchievements = cloner.Clone(scav?.Achievements);
        return () =>
        {
            pmc.Quests = quests;
            pmc.RepeatableQuests = repeated;
            pmc.Variables = variables;
            pmc.QuestNotes = notes;
            pmc.CompletableItems = completable;
            pmc.UnlockedLocations = locations;
            pmc.UnlockedInfo = unlocked;
            pmc.Achievements = achievements;
            profile.CustomisationUnlocks = customisation;
            if (profile.SptData is not null)
            {
                profile.SptData.FreeRepeatableRefreshUsedCount = refreshes;
            }

            if (scav is not null)
            {
                scav.Quests = scavQuests;
                scav.Achievements = scavAchievements;
            }
        };
    }

    /// <summary>Money a profile can spend, wherever it is. Locked stacks do not count.</summary>
    public static double GetMoney(PmcData pmc, MongoId currency)
    {
        return pmc.Inventory!.Items!.Where(item => item.Template == currency && !IsLocked(item)).Sum(item => item.GetItemStackSize());
    }

    internal Task<object> Change(
        MongoId profileId,
        Func<PmcData, (object Result, MongoId? Other)> change,
        CancellationToken cancellationToken
    )
    {
        return Write([profileId], [profileId], () => change(GetPmc(profileId)), cancellationToken);
    }

    internal ItemEventRouterResponse GetOutput(MongoId profileId)
    {
        return outputHolder.GetOutput(profileId);
    }

    /// <summary>Do something while no change is being made. It is not saved: SPT does that by itself every now and then.</summary>
    internal async Task<object> Alone(Func<object> work, CancellationToken cancellationToken)
    {
        await _writing.WaitAsync(cancellationToken);
        try
        {
            return work();
        }
        finally
        {
            _writing.Release();
        }
    }

    /// <summary>
    ///     Run one change at a time and save it. SPT stops half way when something goes wrong, for example with items given
    ///     and not paid, so a failed change is undone. Of the profiles in stashes the inventory changes: when their game is
    ///     open it is held meanwhile, and gets the change with the answer.
    /// </summary>
    private async Task<object> Write(
        List<MongoId> stashes,
        List<MongoId> touched,
        Func<(object Result, MongoId? Other)> change,
        CancellationToken cancellationToken
    )
    {
        await _writing.WaitAsync(cancellationToken);
        List<GameLink.Visit> visits = [];
        try
        {
            if (stashes.Any(IsBlocked))
            {
                throw new RefusedException("game_open");
            }

            foreach (var id in stashes.Where(IsPlaying))
            {
                visits.Add(gameLink.Call(id));
            }

            foreach (var visit in visits)
            {
                if (!await GameLink.HasArrived(visit, cancellationToken))
                {
                    throw new RefusedException("game_silent");
                }
            }

            var undo = touched.Select(TakeSnapshot).ToList();
            var outputs = visits.Select(visit => new HeldOutput(visit.ProfileId, GetPmc(visit.ProfileId), outputHolder, gameLink, jsonUtil, cloner)).ToList();
            var free = touched.Where(id => visits.All(visit => visit.ProfileId != id)).ToList();

            // Messages left by an earlier action would be taken for a failure of this one
            free.ForEach(outputHolder.ResetOutput);
            (object Result, MongoId? Other) done;
            try
            {
                done = change();
                outputs.ForEach(output => output.Finish());
            }
            catch (Exception exception)
            {
                undo.ForEach(restore => restore());
                outputs.ForEach(output => output.Undo());
                if (exception is not RefusedException)
                {
                    logger.Error($"[Tarkompanion] change of {string.Join(" and ", touched)} undone: {exception}");
                }

                throw;
            }
            finally
            {
                free.ForEach(outputHolder.ResetOutput);
            }

            // The change is done: a page that went away must not stop it from being saved
            foreach (var id in done.Other is { } other ? touched.Append(other).Distinct() : touched)
            {
                await saveServer.SaveProfileAsync(id, CancellationToken.None);
            }

            return done.Result;
        }
        finally
        {
            visits.ForEach(gameLink.End);
            _writing.Release();
        }
    }

    internal void ThrowIfRefused(ItemEventRouterResponse output)
    {
        if (output.Warnings is not { Count: > 0 } warnings)
        {
            return;
        }

        var message = string.Join("; ", warnings.Select(warning => warning.ErrorMessage));
        logger.Warning($"[Tarkompanion] SPT refused: {message}");
        throw new RefusedException(warnings.Any(warning => warning.Code == BackendErrorCodes.NotEnoughSpace) ? "no_space" : "refused");
    }

    internal PmcData GetPmc(MongoId profileId)
    {
        return saveServer.GetProfile(profileId).CharacterData?.PmcData is { Inventory.Items: not null } pmc
            ? pmc
            : throw new RefusedException("unknown_profile");
    }

    private static MongoId? Id(string? value)
    {
        return value is not null && MongoId.IsValidMongoId(value) ? new MongoId(value) : (MongoId?)null;
    }

    private static bool IsLocked(Item item)
    {
        return item.Upd?.PinLockState == PinLockState.Locked;
    }

    // ---- Stash

    private static Item GetStashItem(PmcData pmc)
    {
        return pmc.Inventory!.Items!.First(item => item.Id == pmc.Inventory.Stash);
    }

    /// <summary>An item lying in the stash or in one of its containers. Worn gear and mounted parts are not reachable.</summary>
    private static Item FindItem(PmcData pmc, string itemId)
    {
        var item = pmc.Inventory!.Items!.FirstOrDefault(item => item.Id.ToString() == itemId);
        if (item is null || !IsInStash(pmc, item))
        {
            throw new RefusedException("item_gone");
        }

        return item.Location?.Value is ItemLocation ? item : throw new RefusedException("attached");
    }

    private static bool IsInStash(PmcData pmc, Item item)
    {
        return IsUnder(pmc, item, pmc.Inventory!.Stash!.Value.ToString());
    }

    private static bool IsUnder(PmcData pmc, Item item, string rootId)
    {
        for (var depth = 0; depth < 64 && item.ParentId is not null; depth++)
        {
            if (item.ParentId == rootId)
            {
                return true;
            }

            if (GetParent(pmc, item) is not { } parent)
            {
                return false;
            }

            item = parent;
        }

        return false;
    }

    /// <summary>Whether something is stored in the item. Mounted parts and loaded rounds have no place in a grid.</summary>
    private static bool HasContents(PmcData pmc, Item item)
    {
        return pmc.Inventory!.Items!.GetItemWithChildren(item.Id).Any(child => child.Id != item.Id && child.Location?.Value is ItemLocation);
    }

    private static void CheckCanMove(Item item)
    {
        if (item.Upd?.PinLockState is PinLockState.Locked or PinLockState.Pinned)
        {
            throw new RefusedException("item_locked");
        }
    }

    private static void CheckCanLeave(PmcData pmc, Item item)
    {
        if (pmc.Inventory!.Items!.GetItemWithChildren(item.Id).Any(IsLocked))
        {
            throw new RefusedException("item_locked");
        }

        if (HasContents(pmc, item))
        {
            throw new RefusedException("not_empty");
        }
    }

    private record Place(string Parent, string Slot, ItemLocation Location);

    private record Space(string Name, int Width, int Height, IEnumerable<GridFilter> Filters);

    private List<Space> GetSpaces(PmcData pmc, Item container)
    {
        if (container.Id == pmc.Inventory!.Stash)
        {
            var size = inventoryHelper.GetStashSize(pmc);
            return [new Space("hideout", size.Width, size.Height, [])];
        }

        return (itemHelper.GetItem(container.Template).Value?.Properties?.Grids ?? [])
            .Select(grid => new Space(
                grid.Name ?? "",
                grid.Properties?.CellsH ?? 0,
                grid.Properties?.CellsV ?? 0,
                grid.Properties?.Filters ?? []
            ))
            .ToList();
    }

    private bool Accepts(Space space, Item item)
    {
        return space.Filters.All(filter =>
            (filter.Filter is not { Count: > 0 } allowed || allowed.Contains(item.Template) || itemHelper.IsOfBaseclasses(item.Template, allowed))
            && (
                filter.ExcludedFilter is not { Count: > 0 } excluded
                || !(excluded.Contains(item.Template) || itemHelper.IsOfBaseclasses(item.Template, excluded))
            )
        );
    }

    /// <summary>Cells of one grid that are taken by items other than the one given</summary>
    private bool[,] GetTaken(PmcData pmc, Item container, Space space, MongoId? except)
    {
        var taken = new bool[space.Width, space.Height];
        var all = pmc.Inventory!.Items!;
        var hash = all.GetInventoryItemHash();
        var parent = container.Id.ToString();
        foreach (var other in all)
        {
            if (other.ParentId != parent || other.SlotId != space.Name || other.Id == except || other.Location?.Value is not ItemLocation at)
            {
                continue;
            }

            var size = inventoryHelper.GetItemSizeFromHash(other.Template, other.Id, hash);
            var turned = at.R == ItemRotation.Vertical;
            for (var x = 0; x < (turned ? size.Height : size.Width); x++)
            {
                for (var y = 0; y < (turned ? size.Width : size.Height); y++)
                {
                    var (cellX, cellY) = ((at.X ?? 0) + x, (at.Y ?? 0) + y);
                    if (cellX >= 0 && cellX < space.Width && cellY >= 0 && cellY < space.Height)
                    {
                        taken[cellX, cellY] = true;
                    }
                }
            }
        }

        return taken;
    }

    private static bool Fits(bool[,] taken, int x, int y, int width, int height)
    {
        if (x < 0 || y < 0 || x > taken.GetLength(0) - width || y > taken.GetLength(1) - height)
        {
            return false;
        }

        for (var column = x; column < x + width; column++)
        {
            for (var row = y; row < y + height; row++)
            {
                if (taken[column, row])
                {
                    return false;
                }
            }
        }

        return true;
    }

    private static Place MakePlace(Item container, Space space, int x, int y, bool rotated)
    {
        var location = new ItemLocation
        {
            X = x,
            Y = y,
            R = rotated ? ItemRotation.Vertical : ItemRotation.Horizontal,
            Rotation = rotated,
            IsSearched = true,
        };
        return new Place(container.Id.ToString(), space.Name, location);
    }

    private Place FindPlace(PmcData pmc, Item item, MoveRequest request)
    {
        var all = pmc.Inventory!.Items!;
        var container =
            request.ParentId == pmc.Inventory.Stash!.Value.ToString() ? GetStashItem(pmc) : FindOwned(pmc, request.ParentId);
        if (all.GetItemWithChildren(item.Id).Any(child => child.Id == container.Id))
        {
            throw new RefusedException("inside_itself");
        }

        if (container.Upd?.Lockable?.Locked == true)
        {
            throw new RefusedException("container_locked");
        }

        if (request.X is not { } x || request.Y is not { } y)
        {
            return FindFreePlace(pmc, item, container)
                ?? throw new RefusedException(GetSpaces(pmc, container).Any(space => Accepts(space, item)) ? "no_space" : "not_accepted");
        }

        var space = GetSpaces(pmc, container).FirstOrDefault(space => space.Name == request.Slot);
        if (space is null)
        {
            throw new RefusedException("bad_place");
        }

        if (!Accepts(space, item))
        {
            throw new RefusedException("not_accepted");
        }

        var size = inventoryHelper.GetItemSizeFromHash(item.Template, item.Id, all.GetInventoryItemHash());
        var (width, height) = request.Rotated ? (size.Height, size.Width) : (size.Width, size.Height);
        return Fits(GetTaken(pmc, container, space, item.Id), x, y, width, height)
            ? MakePlace(container, space, x, y, request.Rotated)
            : throw new RefusedException("bad_place");
    }

    /// <summary>First place where the item, or a part split from it, fits. The item itself keeps its cells.</summary>
    private Place? FindFreePlace(PmcData pmc, Item item, Item container, List<Item>? itemOwner = null)
    {
        var size = inventoryHelper.GetItemSizeFromHash(item.Template, item.Id, (itemOwner ?? pmc.Inventory!.Items!).GetInventoryItemHash());
        foreach (var space in GetSpaces(pmc, container).Where(space => Accepts(space, item)))
        {
            var taken = GetTaken(pmc, container, space, null);
            for (var y = 0; y < space.Height; y++)
            {
                for (var x = 0; x < space.Width; x++)
                {
                    if (Fits(taken, x, y, size.Width, size.Height))
                    {
                        return MakePlace(container, space, x, y, false);
                    }

                    if (size.Width != size.Height && Fits(taken, x, y, size.Height, size.Width))
                    {
                        return MakePlace(container, space, x, y, true);
                    }
                }
            }
        }

        return null;
    }

    // ---- Buying

    /// <summary>Level needed to trade an item with other players, -1 when it never can be</summary>
    public int GetFleaLevel(MongoId tpl)
    {
        var level = (int)globalTable.Configuration.RagFair.MinUserLevel;
        if (levelService.Enabled)
        {
            // It names one lock at a time, so climb until none is left
            while (levelService.IsTemplateLocked(tpl, level, out var needed))
            {
                if (needed < 0)
                {
                    return -1;
                }

                level = needed;
            }
        }

        return level;
    }

    private void CheckFleaLevel(PmcData pmc, IEnumerable<Item> items)
    {
        if (levelService.IsLocked(items, pmc.Info?.Level ?? 0, out var level))
        {
            throw level < 0 ? new RefusedException("not_tradable") : new RefusedException("level_locked", level);
        }
    }

    private void CheckTraderOffer(MongoId profileId, PmcData pmc, RagfairOffer offer, int count)
    {
        var info = pmc.TradersInfo?.GetValueOrDefault(offer.User.Id);
        if (info is null || info.Unlocked == false)
        {
            throw new RefusedException("trader_locked");
        }

        if (!pmc.ProfileMeetsTraderLoyaltyLevelToBuyOffer(offer))
        {
            throw new RefusedException("loyalty_locked", offer.LoyaltyLevel);
        }

        // What the trader sells to this profile: goods behind a quest are left out
        var goods = traderAssortHelper.GetAssort(profileId, offer.User.Id).Items?.FirstOrDefault(item => item.Id == offer.Root);
        if (goods is null)
        {
            throw new RefusedException("quest_locked");
        }

        if (goods.Upd?.StackObjectsCount is { } stock && stock < count)
        {
            throw new RefusedException("out_of_stock", stock);
        }

        if (goods.Upd?.BuyRestrictionMax is { } max and > 0)
        {
            var left = traderHelper.GetAccountTypeAdjustedTraderPurchaseLimit(max, pmc.Info?.GameVersion ?? "") - (goods.Upd.BuyRestrictionCurrent ?? 0);
            if (count > left)
            {
                throw new RefusedException("limit_reached", Math.Max(0, left));
            }
        }
    }

    /// <summary>Build the payment from the offer itself. SPT takes whatever amount it is told.</summary>
    private static List<IdWithCount> GetPayment(PmcData pmc, RagfairOffer offer, int times)
    {
        List<IdWithCount> payment = [];
        HashSet<MongoId> used = [];
        foreach (var cost in (offer.Requirements ?? []).GroupBy(cost => (cost.TemplateId, cost.Level, cost.Side, cost.OnlyFunctional)))
        {
            var tpl = cost.Key.TemplateId;
            var left = Math.Ceiling(cost.Sum(entry => entry.Count ?? 0) * times);
            if (left < 1)
            {
                throw new RefusedException("refused");
            }

            if (Money.GetMoneyTpls().Contains(tpl))
            {
                if (GetMoney(pmc, tpl) < left)
                {
                    throw new RefusedException("not_enough_money");
                }

                payment.Add(new IdWithCount { Id = tpl, Count = left });
                continue;
            }

            // Never give away something with parts or contents, and keep what was found in raid for last
            var parents = pmc.Inventory!.Items!.Select(item => item.ParentId).ToHashSet();
            var candidates = pmc.Inventory.Items!
                .Where(item =>
                    item.Template == tpl
                    && item.Location?.Value is ItemLocation
                    && !used.Contains(item.Id)
                    && item.Upd?.PinLockState is null or PinLockState.Free
                    && !parents.Contains(item.Id.ToString())
                    && (item.Upd?.Dogtag?.Level ?? 0) >= (cost.Key.Level ?? 0)
                    && IsInStash(pmc, item)
                )
                .OrderBy(item => item.Upd?.SpawnedInSession ?? false)
                .ThenBy(item => item.GetItemStackSize());
            foreach (var item in candidates)
            {
                var given = Math.Min(left, item.GetItemStackSize());
                payment.Add(new IdWithCount { Id = item.Id, Count = given });
                used.Add(item.Id);
                left -= given;
                if (left <= 0)
                {
                    break;
                }
            }

            if (left > 0)
            {
                throw new RefusedException("missing_items");
            }
        }

        return payment.Count > 0 ? payment : throw new RefusedException("refused");
    }

    // ---- Selling

    private RefusedException? GetListingProblem(PmcData pmc, Item item)
    {
        try
        {
            CheckCanLeave(pmc, item);
            var family = pmc.Inventory!.Items!.GetItemWithChildren(item.Id);
            CheckFleaLevel(pmc, family);
            if (itemHelper.GetItem(item.Template).Value?.Properties?.CanSellOnRagfair != true)
            {
                return new RefusedException("not_tradable");
            }

            var rules = globalTable.Configuration.RagFair;
            if (rules.IsOnlyFoundInRaidAllowed && item.Upd?.SpawnedInSession != true)
            {
                return new RefusedException("fir_only");
            }

            var rating = pmc.RagfairInfo?.Rating ?? 0;
            var step = rules.MaxActiveOfferCount.FirstOrDefault(step => rating >= step.From && rating < step.To);
            var special = pmc.Info?.GameVersion is GameEditions.EDGE_OF_DARKNESS or GameEditions.UNHEARD or GameEditions.EDGE_OF_DARKNESS_TO_UNHEARD;
            var max = (special ? step?.CountForSpecialEditions : step?.Count) ?? 3;
            return (pmc.RagfairInfo?.Offers?.Count ?? 0) >= max ? new RefusedException("offers_full", max) : null;
        }
        catch (RefusedException problem)
        {
            return problem;
        }
    }

    private double GetFee(PmcData pmc, Item item, int price)
    {
        if (!ragfairConfig.Sell.Fees)
        {
            return 0;
        }

        // The calculation fills in missing details of the item, so give it a copy
        var fee = taxService.CalculateTax(cloner.Clone(item)!, pmc, price, item.GetItemStackSize(), false);
        return double.IsFinite(fee) ? Math.Max(0, Math.Round(fee)) : throw new RefusedException("bad_price");
    }

    private record TraderPrice(TraderBase Trader, MongoId Currency, double Price, double Roubles);

    /// <summary>What each trader pays for the item, the way the game values it</summary>
    private List<TraderPrice> GetTraderPrices(PmcData pmc, Item item)
    {
        List<TraderPrice> result = [];
        if (item.Template == Money.ROUBLES || item.Template == Money.DOLLARS || item.Template == Money.EUROS)
        {
            return result;
        }

        var prices = priceService.GetAllStaticPrices();
        var family = pmc.Inventory!.Items!.GetItemWithChildren(item.Id);
        foreach (var (traderId, trader) in tradersTable)
        {
            var info = pmc.TradersInfo?.GetValueOrDefault(traderId);
            if (
                info is null
                || info.Unlocked == false
                || trader.Base.Currency is not { } currency
                || trader.Base.LoyaltyLevels is not { Count: > 0 }
                || !traderHelper.TraderBuysItem(trader.Base, item.Template)
            )
            {
                continue;
            }

            var worth = family.Sum(part =>
                GetWorth(part, prices)
                * (traderHelper.TraderBuysItem(trader.Base, part.Template) ? 1 : (trader.Base.ProhibitedItemsSellModifier ?? 0) / 100d)
            );
            var roubles = Math.Floor(worth * Math.Round(1 - traderHelper.GetLoyaltyLevel(traderId, pmc).BuyPriceCoefficient / 100, 3));
            if (traderId == Traders.FENCE)
            {
                roubles = Math.Floor(roubles / Math.Round(fenceService.GetFenceInfo(pmc)?.PriceModifier ?? 1, 3));
            }

            var currencyTpl = currency.GetCurrencyTpl();
            var course = handbookHelper.InRoubles(1, currencyTpl);
            var price = course > 0 ? Math.Floor(roubles / course) : 0;
            if (price >= 1)
            {
                result.Add(new TraderPrice(trader.Base, currencyTpl, price, roubles));
            }
        }

        return result;
    }

    /// <summary>
    ///     Handbook price of an item in its present condition, for the whole stack. Same steps as
    ///     TradeController.GetScavSellBasePrice, which other classes cannot call.
    /// </summary>
    private double GetWorth(Item item, Dictionary<MongoId, double> prices)
    {
        if (!prices.TryGetValue(item.Template, out var price) || price < float.Epsilon)
        {
            return 0;
        }

        var properties = itemHelper.GetItem(item.Template).Value?.Properties;
        var upd = item.Upd;
        if (properties is null || upd is null)
        {
            return price;
        }

        if (upd.Repairable is not null && properties.Durability > 0)
        {
            var max = Math.Ceiling(upd.Repairable.MaxDurability ?? 0);
            var repair = properties.RepairCost * (max - Math.Ceiling(upd.Repairable.Durability ?? 0));
            price = price * (max / properties.Durability.Value + (max == 0 ? 0.01 : 0)) - repair;
        }

        if (upd.Buff?.Value is { } buff)
        {
            var settings = globalTable.Configuration.RepairSettings.ItemEnhancementSettings;
            var modifier = upd.Buff.BuffType switch
            {
                RepairBuffType.DamageReduction => settings.DamageReduction.PriceModifierValue,
                RepairBuffType.MalfunctionProtections => settings.MalfunctionProtections.PriceModifierValue,
                RepairBuffType.WeaponSpread => settings.WeaponSpread.PriceModifierValue,
                _ => 0d,
            };
            price *= 1 + Math.Abs(buff - 1) * modifier;
        }

        if (upd.Dogtag is not null)
        {
            price *= upd.Dogtag.Level ?? 0;
        }

        if (upd.Key is not null && properties.MaximumNumberOfUsage is { } uses and > 0)
        {
            price = price / uses * (uses - (upd.Key.NumberOfUsages ?? 0));
        }

        if (properties.MaxResource is { } resource and > 0)
        {
            if (upd.Resource?.Value is { } fuel)
            {
                price = price * 0.1 + price * 0.9 / resource * fuel;
            }

            if (upd.SideEffect?.Value is { } effect)
            {
                price = price * 0.1 + price * 0.9 / resource * effect;
            }

            if (upd.FoodDrink?.HpPercent is { } food)
            {
                price = price / resource * food;
            }
        }

        if (upd.MedKit?.HpResource is { } health && properties.MaxHpResource > 0)
        {
            price = price / properties.MaxHpResource.Value * health;
        }

        if (upd.RepairKit?.Resource is { } kit && properties.MaxRepairResource > 0)
        {
            price = price / properties.MaxRepairResource.Value * Math.Max(kit, 1);
        }

        return Math.Max(0, price) * (upd.StackObjectsCount ?? 1);
    }
}
