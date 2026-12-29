import { keepPreviousData, QueryClient, useMutation, useQuery } from "@tanstack/react-query";
import { usernameClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";
import { useEffect, useMemo, useState } from "react";
import type {
  ActionResult,
  Actions,
  AmmoTable,
  Catalog,
  CatalogItem,
  Category,
  FleaPage,
  HideoutPlan,
  HideoutState,
  ItemNeed,
  LinkableProfile,
  LiveEvent,
  LiveNews,
  Loading,
  Mail,
  Me,
  Quote,
  PlayerStats,
  QuestObjective,
  Raid,
  Stash,
  Fit,
  MountOption,
  TradeActions,
  TradePage,
} from "../shared/types.ts";
import { LANGUAGE_HEADER } from "../shared/types.ts";
import { language, t } from "./lang.ts";

export const authClient = createAuthClient({ plugins: [usernameClient()] });

export class ApiError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    readonly detail: number | null = null,
  ) {
    super(code);
  }
}

const messages: Record<string, string> = {
  spt_offline: t("Il server SPT non risponde. Controlla che sia acceso.", "The SPT server is not answering. Check that it is running."),
  signed_out: t("Sessione scaduta: accedi di nuovo.", "Your session has expired: sign in again."),
  taken: t("Questo profilo è già collegato a un altro account.", "This profile is already linked to another account."),
  already_linked: t("Il tuo account è già collegato a un profilo.", "Your account is already linked to a profile."),
  wait: t("Aspetta mezzo minuto prima di chiedere un altro codice.", "Wait half a minute before asking for another code."),
  unknown_profile: t("Questo profilo non esiste più sul server.", "This profile no longer exists on the server."),
  expired: t("Codice scaduto o provato troppe volte. Chiedine uno nuovo.", "The code has expired or was tried too many times. Ask for a new one."),
  wrong: t("Codice sbagliato. Controlla il messaggio in gioco.", "Wrong code. Check the message in game."),

  game_open: t("Ora lo stash non si può toccare: sei in raid, il gioco sta caricando, o Tarkov è aperto senza la mod Tarkompanion. Se l'hai appena chiuso, aspetta un minuto.", "The stash cannot be changed right now: you are in raid, the game is loading, or Tarkov is open without the Tarkompanion mod. If you have just closed it, wait a minute."),
  game_silent: t("Tarkov non ha risposto e non è cambiato niente. Torna al menu principale e riprova.", "Tarkov did not answer and nothing has changed. Go back to the main menu and try again."),
  offer_gone: t("Troppo tardi: questa offerta non c'è più.", "Too late: this offer is gone."),
  own_offer: t("È una tua offerta: puoi solo ritirarla.", "This is your own offer: you can only withdraw it."),
  quest_locked: t("Questo trader te lo vende solo dopo aver finito una sua missione.", "This trader only sells it to you after you finish one of their quests."),
  trader_locked: t("Non hai ancora sbloccato questo trader.", "You have not unlocked this trader yet."),
  not_enough_money: t("Non hai abbastanza soldi.", "You don't have enough money."),
  missing_items: t("Ti mancano gli oggetti chiesti in cambio. Contano solo quelli nello stash, vuoti e non bloccati.", "You are missing the items asked in return. Only those in the stash count, empty and not locked."),
  no_space: t("Non c'è abbastanza spazio.", "There is not enough space."),
  item_gone: t("Questo oggetto non è più lì.", "This item is no longer there."),
  item_locked: t("È bloccato o fissato: sbloccalo dal gioco.", "It is locked or pinned: unlock it in game."),
  attached: t("È montato su un altro oggetto: smontalo prima.", "It is mounted on another item: take it off first."),
  built_in: t("Questa parte è fissa: non si può togliere.", "This part is fixed: it cannot be removed."),
  slot_taken: t("Questo posto è già occupato.", "This slot is already taken."),
  conflict: t("Non va d'accordo con qualcos'altro che è già montato o indossato.", "It does not go together with something already fitted or worn."),
  folded: t("Prima apri il calcio dell'arma nel gioco.", "Unfold the weapon's stock in game first."),
  no_room_to_grow: t("Così l'oggetto diventa più grande e lì non ci sta: spostalo dove c'è spazio intorno.", "This makes the item bigger and it no longer fits there: move it where there is room around it."),
  magazine_full: t("Questo caricatore è già pieno.", "This magazine is already full."),
  no_rounds: t("Non ci sono colpi da togliere.", "There are no rounds to take out."),
  not_empty: t("Prima svuotalo: dentro c'è ancora qualcosa.", "Empty it first: there is still something inside."),
  not_tradable: t("Questo oggetto non si può scambiare sul flea.", "This item cannot be traded on the flea."),
  fir_only: t("Sul flea si vendono solo oggetti trovati in raid.", "Only items found in raid can be sold on the flea."),
  trader_refuses: t("Questo trader non lo compra.", "This trader does not buy it."),
  price_changed: t("Il prezzo è appena cambiato. Controllalo e riprova.", "The price has just changed. Check it and try again."),
  bad_price: t("Questo prezzo non va bene.", "This price is not valid."),
  bad_place: t("Qui non ci sta.", "It does not fit here."),
  not_accepted: t("Questo oggetto qui non può andare.", "This item cannot go here."),
  container_locked: t("Questo contenitore è chiuso a chiave.", "This container is locked."),
  inside_itself: t("Un oggetto non può finire dentro se stesso.", "An item cannot go inside itself."),
  cannot_merge: t("Questi mucchi non si possono unire.", "These stacks cannot be merged."),
  not_on_site: t("Non ha ancora un account su questo sito, quindi non può rispondere. Puoi però mandare un regalo.", "This player has no account on this site yet, so they cannot answer. You can still send a gift."),
  friend_playing: t("Ora lo stash del tuo amico non si può toccare: è in raid, o ha Tarkov aperto senza la mod Tarkompanion.", "Your friend's stash cannot be changed right now: they are in raid, or have Tarkov open without the Tarkompanion mod."),
  trade_gone: t("Questa proposta non è più in attesa.", "This offer is no longer waiting."),
  trade_changed: t("Il tuo amico non ha più quello che ti ha offerto, o l'ha modificato. Chiedi una nuova proposta.", "Your friend no longer has what they offered, or has changed it. Ask for a new offer."),
  wrong_items: t("Gli oggetti scelti non sono quelli richiesti.", "The items you picked are not the ones asked for."),
  too_many_trades: t("Hai troppe proposte in attesa. Annullane qualcuna.", "You have too many offers waiting. Cancel some."),
  bad_count: t("Questa quantità non va bene.", "This quantity is not valid."),
  no_fuel: t("Il generatore è senza carburante. Mettici prima una tanica.", "The generator is out of fuel. Put a fuel can in first."),
  no_power: t("Serve il generatore acceso.", "It needs the generator on."),
  recipe_unknown: t("Questa produzione non esiste.", "This craft does not exist."),
  recipe_locked: t("Questa produzione si sblocca con una missione.", "This craft is unlocked by a quest."),
  only_in_game: t("Questo si può fare solo dal gioco.", "This can only be done in game."),
  area_missing: t("Quest'area non è ancora costruita.", "This area is not built yet."),
  area_building: t("Qui ci sono dei lavori in corso.", "There is work in progress here."),
  area_busy: t("Qui c'è già una produzione. Ritirala prima di avviarne un'altra.", "Something is already being crafted here. Collect it before starting another."),
  area_max: t("Quest'area è già al livello massimo.", "This area is already at its highest level."),
  upgrade_needs: t("Manca ancora qualcosa per i lavori.", "Something is still missing for the work."),
  not_running: t("Questa produzione non c'è più.", "This craft is gone."),
  not_ready: t("Non è ancora pronta.", "It is not ready yet."),
  no_slot: t("Non ci sono posti liberi.", "There are no free slots."),
  not_in_raid: t("Non sei più in raid.", "You are no longer in raid."),
  refused: t("SPT ha rifiutato l'operazione. Non è cambiato niente.", "SPT refused the operation. Nothing has changed."),
};

const detailed: Record<string, (detail: number) => string> = {
  level_locked: (level) => t(`Serve il livello ${level} per scambiarlo sul flea.`, `You need level ${level} to trade it on the flea.`),
  area_level: (level) => t(`Serve il livello ${level} di quest'area.`, `This area needs to be level ${level}.`),
  loyalty_locked: (level) => t(`Serve la fedeltà ${level} con questo trader.`, `You need loyalty level ${level} with this trader.`),
  out_of_stock: (left) => (left > 0 ? t(`Ne restano solo ${left}.`, `Only ${left} left.`) : t("È finito.", "Sold out.")),
  limit_reached: (left) => (left > 0 ? t(`Per ora puoi comprarne solo altri ${left}.`, `You can only buy ${left} more for now.`) : t("Hai raggiunto il limite di acquisto. Aspetta il prossimo rifornimento.", "You have reached the purchase limit. Wait for the next restock.")),
  offers_full: (max) => t(`Hai già ${max} offerte sul flea, il massimo per la tua reputazione.`, `You already have ${max} offers on the flea, the most for your reputation.`),
};

/** What an item cannot stay together with comes after the code: "conflict:template" */
function conflictWith(tpl: string) {
  const name = queryClient.getQueryData<Catalog>(["catalog"])?.items.find((item) => item.id === tpl)?.name;
  return name && t(`Non va d'accordo con: ${name}.`, `It does not go together with: ${name}.`);
}

export const reason = (code: string, detail: number | null = null): string =>
  (code.startsWith("conflict:") && (conflictWith(code.slice(9)) || messages.conflict)) ||
  (detail !== null && detailed[code]?.(detail)) || messages[code] || t("Qualcosa è andato storto. Riprova.", "Something went wrong. Try again.");

export const explain = (error: unknown) => (error instanceof ApiError ? reason(error.code, error.detail) : reason(""));

async function call<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(
    path,
    body === undefined
      ? { headers: { [LANGUAGE_HEADER]: language } }
      : { method: "POST", headers: { "Content-Type": "application/json", [LANGUAGE_HEADER]: language }, body: JSON.stringify(body) },
  );
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(data?.error ?? "server_error", response.status, data?.detail ?? null);
  return data as T;
}

export const startLink = (profileId: string) => call("/api/link/start", { profileId });
export const confirmLink = (code: string) => call("/api/link/confirm", { code });

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 10_000,
      retry: (count, error) => !(error instanceof ApiError && error.status < 500) && count < 2,
    },
  },
});

export const useMe = () => useQuery({ queryKey: ["me"], queryFn: () => call<Me>("/api/me") });
export const useProfiles = () =>
  useQuery({ queryKey: ["profiles"], queryFn: () => call<LinkableProfile[]>("/api/profiles") });
/** Raids end and counters grow without any news from the server, so it is read again while it is on screen */
export const usePlayers = () =>
  useQuery({ queryKey: ["players"], queryFn: () => call<PlayerStats[]>("/api/players"), refetchInterval: 30_000 });
export const useStash = () => useQuery({ queryKey: ["stash"], queryFn: () => call<Stash>("/api/stash") });
/** Where an item can go now. Asked when it is picked up or looked at. */
export const useFits = (itemId: string | null) =>
  useQuery({ queryKey: ["fits", itemId], queryFn: () => call<Fit[]>(`/api/fits?item=${itemId}`), enabled: itemId !== null, staleTime: 0 });
export const useOptions = (parentId: string, slot: string) =>
  useQuery({ queryKey: ["options", parentId, slot], queryFn: () => call<MountOption[]>(`/api/options?${new URLSearchParams({ item: parentId, slot })}`), staleTime: 0 });
export const useFlea = (params: string) =>
  useQuery({
    queryKey: ["flea", params],
    queryFn: () => call<FleaPage>(`/api/flea?${params}`),
    placeholderData: keepPreviousData,
  });

export const useQuote = (itemId: string, price: number) =>
  useQuery({
    queryKey: ["quote", itemId, price],
    queryFn: () => call<Quote>(`/api/quote?${new URLSearchParams({ item: itemId, price: String(price) })}`),
    placeholderData: keepPreviousData,
  });

/** One change to the stash or the market. Even a refused one means the page may be out of date. */
export const useAct = <K extends keyof Actions>(name: K) => {
  const mutation = useMutation({
    mutationKey: ["act"],
    // One after the other, in the order they were asked
    scope: { id: "act" },
    mutationFn: (body: Actions[K]) => call<ActionResult>(`/api/act/${name}`, body),
    // Only after the last one: reading in between would show the others as not done
    onSettled: () =>
      queryClient.isMutating({ mutationKey: ["act"] }) > 1
        ? undefined
        : Promise.all(["stash", "fits", "options", "flea", "quote", "mail", "hideout", "needs"].map((key) => queryClient.invalidateQueries({ queryKey: [key] }))),
  });
  /** Unlike the callbacks of mutate, this one also runs when the item is gone and its panel with it */
  const run = (body: Actions[K], onDone: (result: ActionResult) => void) => void mutation.mutateAsync(body).then(onDone, () => {});
  return { ...mutation, run };
};

export const useMail = () => useQuery({ queryKey: ["mail"], queryFn: () => call<Mail[]>("/api/mail") });
export const useHideoutPlan = () =>
  useQuery({ queryKey: ["hideoutPlan"], queryFn: () => call<HideoutPlan>("/api/hideout/plan"), staleTime: Infinity });
export const useAmmo = () => useQuery({ queryKey: ["ammo"], queryFn: () => call<AmmoTable>("/api/ammo"), staleTime: Infinity });
/** Changes to the stash are told at once. What only moves a quest forward is not, so it is also read now and then. */
export const useNeeds = () => useQuery({ queryKey: ["needs"], queryFn: () => call<ItemNeed[]>("/api/needs"), refetchInterval: 10_000 });
/** Read again when something should be ready, and now and then because fuel and progress go on by themselves */
export const useHideout = (isOpen: boolean) =>
  useQuery({
    queryKey: ["hideout"],
    queryFn: () => call<HideoutState>("/api/hideout"),
    refetchInterval: ({ state: { data } }) => {
      const usual = isOpen ? 15 : 60;
      if (!data) return usual * 1000;
      const ends = data.running.flatMap((run) => (run.speed > 0 && run.progress < run.total ? (run.total - run.progress) / run.speed - data.age + 1 : []));
      const works = data.areas.flatMap((area) => (area.building && area.ends > data.now ? area.ends - data.now + 1 : []));
      return Math.max(2, Math.min(usual, ...ends, ...works)) * 1000;
    },
  });
/** Read again and again only while the map is on screen */
export const useRaid = () =>
  useQuery({
    queryKey: ["raid"],
    queryFn: () => call<Raid>("/api/raid"),
    staleTime: 0,
    refetchInterval: (query) => (query.state.data?.position ? 250 : 3000),
  });
/** The game looks at them every three seconds */
export const useRaidQuests = () =>
  useQuery({ queryKey: ["raidQuests"], queryFn: () => call<QuestObjective[]>("/api/raid/quests"), staleTime: 0, refetchInterval: 3000 });
export const useFlare = () => useMutation({ mutationFn: (point: { x: number; z: number; floor: number }) => call<{ ok: true }>("/api/raid/flare", point) });
/** Kept up to date by the server, see useLive */
export const useLoading = () => useQuery({ queryKey: ["loading"], queryFn: () => call<Loading | null>("/api/loading"), staleTime: Infinity });
export const useTrades = () => useQuery({ queryKey: ["trades"], queryFn: () => call<TradePage>("/api/trades") });

export const useTradeAct = <K extends keyof TradeActions>(name: K) => {
  const mutation = useMutation({
    mutationFn: (body: TradeActions[K]) => call<{ ok: true }>(`/api/trades/${name}`, body),
    onSettled: () =>
      Promise.all((name === "seen" ? ["trades"] : ["trades", "stash", "mail"]).map((key) => queryClient.invalidateQueries({ queryKey: [key] }))),
  });
  const run = (body: TradeActions[K], onDone: () => void) => void mutation.mutateAsync(body).then(onDone, () => {});
  return { ...mutation, run };
};

export type Items = { byId: Map<string, CatalogItem>; categories: Category[] };

export function useCatalog() {
  const query = useQuery({ queryKey: ["catalog"], queryFn: () => call<Catalog>("/api/catalog"), staleTime: Infinity });
  const items = useMemo<Items | null>(
    () =>
      query.data
        ? { byId: new Map(query.data.items.map((item) => [item.id, item])), categories: query.data.categories }
        : null,
    [query.data],
  );
  return { ...query, items };
}

const affected: Record<LiveEvent, string[]> = {
  profiles: ["me", "profiles", "players", "trades"],
  stash: ["stash", "fits", "options", "quote", "hideout", "needs"],
  flea: ["flea"],
  mail: ["mail"],
  trades: ["trades"],
  spt: ["me", "profiles", "players", "stash", "flea", "mail", "trades", "catalog", "hideout", "hideoutPlan", "ammo", "needs"],
};

/** A page left open while the site was updated still runs the old code, which may not understand the new data */
async function reloadIfOld() {
  const response = await fetch("/", { cache: "no-store" }).catch(() => null);
  const latest = response?.ok ? (await response.text()).match(/\/assets\/index-[\w-]+\.js/)?.[0] : null;
  if (latest && !document.querySelector(`script[src="${latest}"]`)) location.reload();
}

/** Keep the page up to date. After a lost connection everything is read again, since events may have been missed. */
export function useLive() {
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    let socket: WebSocket | null = null;
    let timer: ReturnType<typeof setTimeout>;
    let closed = false;
    let dropped = false;

    const open = () => {
      socket = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
      socket.onopen = () => {
        setConnected(true);
        if (!dropped) return;
        void queryClient.invalidateQueries();
        if (import.meta.env.PROD) void reloadIfOld();
      };
      socket.onmessage = (message) => {
        if (String(message.data).startsWith("{")) {
          queryClient.setQueryData(["loading"], (JSON.parse(message.data) as LiveNews).loading);
          return;
        }
        for (const key of affected[message.data as LiveEvent] ?? []) {
          // The page already shows the change under way, and reads everything again when it is done
          if ((key === "stash" || key === "hideout") && queryClient.isMutating({ mutationKey: ["act"] })) continue;
          void queryClient.invalidateQueries({ queryKey: [key] });
        }
      };
      socket.onclose = () => {
        if (closed) return;
        dropped = true;
        setConnected(false);
        timer = setTimeout(open, 3000);
      };
    };
    open();

    return () => {
      closed = true;
      clearTimeout(timer);
      socket?.close();
    };
  }, []);

  return connected;
}
