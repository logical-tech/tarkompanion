import { keepPreviousData, QueryClient, useMutation, useQuery } from "@tanstack/react-query";
import { usernameClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";
import { useEffect, useMemo, useState } from "react";
import type {
  ActionResult,
  AdminData,
  Actions,
  AmmoTable,
  AtlasList,
  AtlasPlace,
  Catalog,
  CatalogItem,
  Category,
  FleaItems,
  FleaPage,
  HideoutPlan,
  HideoutState,
  ItemNeed,
  KitAim, KitDetail, KitQuiet, Kits, KitSetRoom, KitState, KitStyle,
  LinkableProfile,
  LiveEvent,
  LiveNews,
  Loading,
  Mail,
  Me,
  Quote,
  PlanStop,
  PlayerStats,
  Quest,
  QuestList,
  QuestObjective,
  Raid, RaidMap,
  RaidVitals,
  RosterProfile,
  Stash,
  StoryProgress,
  Fit,
  MountOption,
  TradeActions,
  TradePage,
  UpdateMode,
  UpdateState,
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
  not_admin: t("Questa parte è solo per l'amministratore.", "This part is only for the administrator."),
  no_user: t("Questo account non esiste più.", "This account no longer exists."),
  is_admin: t("L'amministratore si cambia solo nel file tarkompanion.json.", "The administrator is changed only in the file tarkompanion.json."),
  bad_name: t("Il nome deve avere da 3 a 24 caratteri: lettere, numeri, punti e trattini bassi.", "The name needs 3 to 24 characters: letters, numbers, dots and underscores."),
  bad_password: t("La password deve avere da 8 a 128 caratteri.", "The password needs 8 to 128 characters."),
  name_taken: t("Questo nome è già in uso.", "This name is already taken."),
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
  quest_gone: t("Questa quest non è più disponibile così com'era. L'elenco è stato aggiornato.", "This quest is no longer as it was. The list has been updated."),
  quest_in_game: t("Questa quest va avanti solo parlando con il mercante nel gioco.", "This quest only goes on by talking to the trader in game."),
  quest_unfinished: t("Manca ancora qualche obiettivo.", "Some objectives are still missing."),
  objective_closed: t("Questo obiettivo non accetta più oggetti.", "This objective does not take items any more."),
  kit_changed: t("Prezzi o pezzi sono cambiati mentre guardavi. Non ho comprato niente: controlla di nuovo e riprova.", "Prices or parts changed while you were looking. Nothing was bought: check again and retry."),
  not_in_raid: t("Non sei più in raid.", "You are no longer in raid."),
  med_gone: t("Non ce l'hai più con te.", "You no longer carry it."),
  hands_busy: t("Hai le mani occupate: aspetta che finisca e riprova.", "Your hands are busy: wait until you are done and try again."),
  not_needed: t("Ora non servirebbe a niente: il gioco non te lo fa usare.", "It would do nothing now: the game does not let you use it."),
  raid_silent: t("Tarkov non ha risposto. Guarda nel gioco se l'ha usato, prima di riprovare.", "Tarkov did not answer. Look in the game whether it was used before you try again."),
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

/** The code is for what has no error of its own */
export const explain = (error: unknown, code = "") => (error instanceof ApiError ? reason(error.code, error.detail) : reason(code));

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
export const claimLink = (profileId: string) => call("/api/link/claim", { profileId });
export const confirmLink = (code: string) => call("/api/link/confirm", { code });

export const useOwnProfile = (profileId: string) => call("/api/profile/use", { profileId });
export const unlinkProfile = (profileId: string) => call("/api/profile/unlink", { profileId });
export const adminAct = {
  create: (body: { username: string; password: string }) => call("/api/admin/create", body),
  password: (body: { userId: string; password: string }) => call("/api/admin/password", body),
  remove: (body: { userId: string }) => call("/api/admin/remove", body),
  assign: (body: { profileId: string; userId: string | null }) => call("/api/admin/assign", body),
  "updates/mode": (body: { mode: UpdateMode }) => call("/api/admin/updates/mode", body),
  "updates/check": (body: object) => call("/api/admin/updates/check", body),
  "updates/install": (body: object) => call("/api/admin/updates/install", body),
  "updates/cancel": (body: object) => call("/api/admin/updates/cancel", body),
};

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 10_000,
      retry: (count, error) => !(error instanceof ApiError && error.status < 500) && count < 2,
    },
  },
});

/** News of a change can get lost, above all on a phone that was asleep. While the page is held back it asks more often. */
export const useMe = () =>
  useQuery({
    queryKey: ["me"],
    queryFn: () => call<Me>("/api/me"),
    refetchInterval: ({ state: { data } }) => (data && (data.awaited || !data.sptOnline || data.profile?.blocked) ? 4000 : 30_000),
  });
/** Profiles come from the launcher and accounts from other pages, without any news */
export const useAdmin = () => useQuery({ queryKey: ["admin"], queryFn: () => call<AdminData>("/api/admin"), refetchInterval: 5000 });
/** A download goes on without any news, so it is looked at closely until it is over */
export const useUpdates = () => useQuery({ queryKey: ["updates"], queryFn: () => call<UpdateState>("/api/admin/updates"), refetchInterval: ({ state: { data } }) => (data?.work ? 700 : 5000) });
/** Somebody may be making one in the launcher right now */
export const useNewcomers = () => useQuery({ queryKey: ["newcomers"], queryFn: () => call<RosterProfile[]>("/api/newcomers"), refetchInterval: 3000 });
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
export const useFlea = (params: string, enabled = true) =>
  useQuery({
    queryKey: ["flea", params],
    queryFn: () => call<FleaPage>(`/api/flea?${params}`),
    placeholderData: keepPreviousData,
    enabled,
  });
/** One line for each item, and how many there are in each category */
export const useFleaItems = (params: string, enabled = true) =>
  useQuery({
    queryKey: ["flea", "items", params],
    queryFn: () => call<FleaItems>(`/api/flea?items&${params}`),
    placeholderData: keepPreviousData,
    enabled,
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
        : Promise.all(["stash", "fits", "options", "flea", "quote", "mail", "hideout", "needs", "quests", "atlas", "kits", "story"].map((key) => queryClient.invalidateQueries({ queryKey: [key] }))),
  });
  /** Unlike the callbacks of mutate, this one also runs when the item is gone and its panel with it */
  const run = (body: Actions[K], onDone: (result: ActionResult) => void) => void mutation.mutateAsync(body).then(onDone, () => {});
  return { ...mutation, run };
};

/** SPT takes a while for each quest, so many are sent a group at a time. Counts those done, also when a later group is refused. */
const QUEST_GROUP = 100;
export function useManyQuests(name: "questacceptall" | "questcompleteall") {
  const [done, setDone] = useState(0);
  const act = useAct(name);
  const [isRunning, setIsRunning] = useState(false);
  const run = async (questIds: string[], onDone: (done: number) => void) => {
    let count = 0;
    setDone(0);
    setIsRunning(true);
    try {
      for (let start = 0, tries = 0; start < questIds.length; ) {
        try {
          count += (await act.mutateAsync({ questIds: questIds.slice(start, start + QUEST_GROUP) })).done ?? 0;
          setDone(count);
          start += QUEST_GROUP;
          tries = 0;
        } catch (error) {
          // An open game reads its profile again after each group, and does not answer meanwhile
          const isBusy = start > 0 && error instanceof ApiError && ["game_silent", "game_open"].includes(error.code);
          if (!isBusy || ++tries > 4) throw error;
          await new Promise((resolve) => setTimeout(resolve, 3000));
        }
      }
    } catch {
      // The page shows it
    } finally {
      setIsRunning(false);
    }
    if (count) onDone(count);
  };
  return { run, done, isRunning, error: isRunning ? null : act.error, reset: act.reset };
}

export const useMail = () => useQuery({ queryKey: ["mail"], queryFn: () => call<Mail[]>("/api/mail") });
export const useHideoutPlan = () =>
  useQuery({ queryKey: ["hideoutPlan"], queryFn: () => call<HideoutPlan>("/api/hideout/plan"), staleTime: Infinity });
export const useAmmo = () => useQuery({ queryKey: ["ammo"], queryFn: () => call<AmmoTable>("/api/ammo"), staleTime: Infinity });
/** Working out all the builds takes SPT a second or two */
export const useKits = (state: KitState, aim: KitAim, quiet: KitQuiet) =>
  useQuery({ queryKey: ["kits", state, aim, quiet], queryFn: () => call<Kits>(`/api/kits?${new URLSearchParams({ state, aim, quiet })}`), staleTime: 60_000, placeholderData: keepPreviousData });
/** One weapon with a certain sight and certain magazines, and all those it takes */
export const useKit = (weapon: string | null, style: KitStyle, state: KitState, aim: KitAim, quiet: KitQuiet, magazine: string, count: string) =>
  useQuery({
    queryKey: ["kits", state, aim, quiet, weapon, style, magazine, count],
    queryFn: () => call<KitDetail>(`/api/kits?${new URLSearchParams({ state, aim, quiet, weapon: weapon!, style, magazine, count })}`),
    enabled: weapon !== null,
    staleTime: 60_000,
    // Another sight on the same weapon: the list of sights stays while the new build comes
    placeholderData: (before, query) => (query?.queryKey[4] === weapon && query.queryKey[5] === style && query.queryKey[1] === state && query.queryKey[3] === quiet ? before : undefined),
  });
/** Whether the game has drawn a picture, or is still at it. It is asked again as long as it is. */
export function useDrawn(name: string | null) {
  const { data, isError } = useQuery({
    queryKey: ["looks", name],
    queryFn: () => call<{ drawn: boolean; drawing: boolean }>(`/api/looks/${name}/state`),
    enabled: name !== null,
    refetchInterval: (query) => (query.state.data && (query.state.data.drawn || !query.state.data.drawing) ? false : 1000),
  });
  return { isDrawn: data?.drawn ?? false, isDrawing: name !== null && !isError && (!data || (data.drawing && !data.drawn)) };
}
/** The set with a rig for the spare magazines */
export const useKitSet = (isOn: boolean, state: KitState, key: string, magazine: string, count: number) =>
  useQuery({
    queryKey: ["kits", "set", state, key, magazine, count],
    queryFn: () => call<KitSetRoom>(`/api/kitset?${new URLSearchParams({ state, key, magazine, count: String(count) })}`),
    enabled: isOn,
    staleTime: 60_000,
    placeholderData: (before, query) => (query?.queryKey[2] === state && query.queryKey[3] === key ? before : undefined),
  });
export const useStory = () => useQuery({ queryKey: ["story"], queryFn: () => call<StoryProgress>("/api/story"), refetchInterval: 15_000 });
/** Changes to the stash are told at once. What only moves a quest forward is not, so it is also read now and then. */
export const useNeeds = () => useQuery({ queryKey: ["needs"], queryFn: () => call<ItemNeed[]>("/api/needs"), refetchInterval: 10_000 });
/** The game moves quests forward by itself, so they are read again now and then */
export const useQuests = () => useQuery({ queryKey: ["quests"], queryFn: () => call<QuestList>("/api/quests"), refetchInterval: 10_000 });
/** What is known right now, for who has to compare it with what comes next */
export const readQuests = () => queryClient.getQueryData<QuestList>(["quests"]);
export const useQuest = (id: string | null) =>
  useQuery({ queryKey: ["quests", id], queryFn: () => call<Quest>(`/api/quests/${id}`), enabled: id !== null, refetchInterval: 10_000 });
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
/** The game only sends it while somebody asks */
export const useVitals = () =>
  useQuery({ queryKey: ["vitals"], queryFn: () => call<RaidVitals | null>("/api/raid/vitals"), staleTime: 0, refetchInterval: 500 });
/** Use something on oneself in the game, by the id of the item */
export const useMed = () =>
  useMutation({ mutationFn: (item: string) => call<{ ok: true }>("/api/raid/use", { item }), onSettled: () => queryClient.invalidateQueries({ queryKey: ["vitals"] }) });
/** The game looks at them every three seconds */
export const useRaidQuests = (enabled: boolean) =>
  useQuery({ queryKey: ["raidQuests"], queryFn: () => call<QuestObjective[]>("/api/raid/quests"), staleTime: 0, refetchInterval: 3000, enabled });
/** The first time the server needs some seconds to read all the maps */
export const useAtlas = () =>
  useQuery({ queryKey: ["atlas"], queryFn: () => call<AtlasList>("/api/atlas"), refetchInterval: (query) => (query.state.data?.complete === false ? 1500 : 30_000) });
export const useAtlasPlace = (name: string | null, isLive: boolean) =>
  useQuery({
    queryKey: ["atlas", name],
    queryFn: () => call<AtlasPlace>(`/api/atlas/${name}`),
    enabled: name !== null,
    refetchInterval: (query) => (query.state.data?.complete === false ? 1500 : isLive ? 3000 : 15_000),
  });
/** The fine parts of a map there are. More come while somebody plays there, and their count tells when. */
export const useMapParts = (map: RaidMap) =>
  useQuery({
    queryKey: ["map-parts", map.name, map.savedAt, map.done, map.fineDone],
    queryFn: () => call<string[]>(`/api/maps/${map.name}/parts`),
    enabled: map.done + (map.fineDone ?? 0) > 0,
    staleTime: Infinity,
    gcTime: 10_000,
    placeholderData: keepPreviousData,
  });
export const useSketch = (name: string) => useQuery({ queryKey: ["sketch", name], queryFn: () => call<number[]>(`/api/sketches/${name}`), staleTime: Infinity });

const noStops: PlanStop[] = [];
/** The stops of a map, the same on every device of the account. A change shows at once and is saved behind it. */
export function usePlan(place: string | null) {
  const key = ["plan", place];
  const query = useQuery({ queryKey: key, queryFn: () => call<PlanStop[]>(`/api/plans/${place}`), enabled: place !== null });
  const mutation = useMutation({
    mutationKey: ["plan"],
    // One after the other, or an older plan could be saved last
    scope: { id: "plan" },
    mutationFn: (stops: PlanStop[]) => call<{ ok: true }>(`/api/plans/${place}`, { stops }),
    onSettled: () => (queryClient.isMutating({ mutationKey: ["plan"] }) > 1 ? undefined : queryClient.invalidateQueries({ queryKey: ["plan"] })),
  });
  const save = (stops: PlanStop[]) => {
    // Put back by default, what was there before the reading would undo this change
    void queryClient.cancelQueries({ queryKey: key }, { revert: false });
    queryClient.setQueryData(key, stops);
    mutation.mutate(stops);
  };
  /** The stops as they are now: two quick taps can come before the page is drawn again */
  const read = () => queryClient.getQueryData<PlanStop[]>(key) ?? noStops;
  return { stops: query.data ?? noStops, isReady: query.isSuccess, error: mutation.error ?? query.error, read, save };
}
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
  stash: ["stash", "fits", "options", "quote", "hideout", "needs", "quests", "atlas", "kits", "story"],
  flea: ["flea"],
  mail: ["mail"],
  trades: ["trades"],
  plans: ["plan"],
  spt: ["me", "profiles", "players", "stash", "flea", "mail", "trades", "catalog", "hideout", "hideoutPlan", "ammo", "needs", "quests", "atlas", "sketch"],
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
          if (key === "plan" && queryClient.isMutating({ mutationKey: ["plan"] })) continue;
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

    // A phone that was asleep comes back with a dead connection, and with what it knew before
    let hiddenAt = 0;
    const onShow = () => {
      if (document.hidden) {
        hiddenAt = Date.now();
        return;
      }
      if (socket?.readyState === WebSocket.CLOSED) {
        clearTimeout(timer);
        open();
      } else if (Date.now() - hiddenAt > 30_000) {
        // It may only look alive: closing it opens a new one, and everything is read again
        socket?.close();
      }
      void queryClient.invalidateQueries({ queryKey: ["me"] });
    };
    document.addEventListener("visibilitychange", onShow);

    return () => {
      closed = true;
      document.removeEventListener("visibilitychange", onShow);
      clearTimeout(timer);
      socket?.close();
    };
  }, []);

  return connected;
}
