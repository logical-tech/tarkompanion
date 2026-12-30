import { type ReactNode, useDeferredValue, useEffect, useMemo, useState } from "react";
import type { CatalogItem, Category, FleaItem, FleaItemSort, FleaSort, GameProfile, Offer, OfferKind } from "../shared/types.ts";
import { explain, type Items, useAct, useFlea, useFleaItems, useStash } from "./api.ts";
import { Buy } from "./Buy.tsx";
import { Glyph, kindDrawings } from "./icons.tsx";
import { useListMotion } from "./motion.ts";
import { backToFlea, go, useRoute } from "./route.ts";
import { Action, Bones, Choice, currencyOf, describeCondition, format, formatShort, Icon, Notice, Portrait, SearchField, tintOf, toast } from "./ui.tsx";
import { locale, t } from "./lang.ts";

/** Offers of the item itself, of what goes with it, or that ask for it */
export type FleaSearch = "item" | "linked" | "needed";
export const fleaParams = (kind: FleaSearch, tpl: string): Record<string, string> => ({ [{ item: "tpl", linked: "collegati", needed: "chiede" }[kind]]: tpl });

type Shown = OfferKind | "" | "mine";
const kinds: { value: Shown; label: string }[] = [
  { value: "", label: t("Tutti", "All") },
  { value: "trader", label: t("Trader", "Traders") },
  { value: "bot", label: t("Bot", "Bots") },
  { value: "player", label: t("Giocatori", "Players") },
  { value: "mine", label: t("Le mie", "Mine") },
];
const sorts: Record<FleaSort, string> = { "price-asc": t("Prezzo più basso", "Lowest price"), "price-desc": t("Prezzo più alto", "Highest price"), ending: t("In scadenza", "Ending soon") };
const itemSorts: Record<FleaItemSort, string> = { best: t("Più pertinenti", "Best match"), offers: t("Più offerte", "Most offers"), name: t("Nome", "Name"), "price-asc": t("Prezzo più basso", "Lowest price"), "price-desc": t("Prezzo più alto", "Highest price") };

type Branch = Category & { count: number; children: Branch[] };

/** Categories inside their parent, in alphabetical order. The empty ones are left out, but for the chosen one and what it is in. */
function growTree(categories: Category[], counts: Record<string, number> | undefined, chosen: string) {
  const ids = new Set(categories.map((category) => category.id));
  const byParent = Map.groupBy(categories, (category) => (category.parent && ids.has(category.parent) ? category.parent : ""));
  const holds = (branch: Branch): boolean => branch.id === chosen || branch.children.some(holds);
  const grow = (parent: string): Branch[] =>
    (byParent.get(parent) ?? [])
      .filter((category) => category.name)
      .toSorted((a, b) => a.name.localeCompare(b.name, locale))
      .map((category) => {
        const children = grow(category.id);
        return { ...category, children, count: children.reduce((sum, child) => sum + child.count, counts?.[category.id] ?? 0) };
      })
      .filter((branch) => !counts || branch.count > 0 || holds(branch));
  return grow("");
}
const flatten = (branches: Branch[], depth = 0): { id: string; label: string }[] =>
  branches.flatMap((branch) => [{ id: branch.id, label: `${"\u00a0\u00a0\u00a0".repeat(depth)}${branch.name}${branch.count ? ` (${format(branch.count)})` : ""}` }, ...flatten(branch.children, depth + 1)]);

function CategoryRow({ label, count, isChosen, depth = 0, icon, onClick }: { label: string; count?: number; isChosen: boolean; depth?: number; icon?: ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-current={isChosen || undefined}
      className="flex min-h-9 w-full items-center gap-2.5 rounded-sm py-1 pr-2 text-left leading-tight transition-colors duration-150 hover:bg-raised aria-[current]:bg-raised aria-[current]:text-brass"
      style={{ paddingLeft: `${depth ? 2.125 + depth * 0.75 : 0.5}rem` }}
      onClick={onClick}
    >
      {icon}
      <span className="min-w-0 flex-1">{label}</span>
      {count !== undefined && <span className="text-sm text-muted tabular-nums">{format(count)}</span>}
    </button>
  );
}

/** Choosing a category opens it. Only the way to the chosen one is open, so the list stays short. */
function CategoryTree({ branches, chosen, onChoose, depth = 0 }: { branches: Branch[]; chosen: string; onChoose: (id: string) => void; depth?: number }) {
  const holds = (branch: Branch): boolean => branch.id === chosen || branch.children.some(holds);
  return (
    <ul className="grid">
      {branches.map((branch) => {
        const isOpen = holds(branch);
        return (
          <li key={branch.id}>
            <CategoryRow label={branch.name} count={branch.count} depth={depth} isChosen={branch.id === chosen} icon={depth === 0 && <Glyph name={kindDrawings[branch.id] ?? "other"} className={`size-5 ${isOpen ? "text-brass" : "text-muted"}`} />} onClick={() => onChoose(branch.id)} />
            {branch.children.length > 0 && (
              <div className="unfold" data-open={isOpen || undefined}>
                <div inert={!isOpen}><CategoryTree branches={branch.children} chosen={chosen} onChoose={onChoose} depth={depth + 1} /></div>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function timeLeft(offer: Offer, now: number) {
  const minutes = Math.max(0, Math.round((offer.endTime - now / 1000) / 60));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** What an offer asks for. Barter goods come with their picture. */
function Price({ offer, catalog }: { offer: Offer; catalog: Items }) {
  const [first] = offer.cost;
  const symbol = offer.cost.length === 1 && first ? currencyOf(first.tpl) : undefined;
  if (first && symbol) return <strong className="text-lg font-semibold whitespace-nowrap tabular-nums">{format(Math.ceil(first.count))} {symbol}</strong>;
  return (
    <span className="grid justify-items-end gap-0.5 text-sm">
      {offer.cost.map((cost, index) => (
        <span key={index} className="flex items-center gap-1.5 whitespace-nowrap">
          {format(Math.ceil(cost.count))} × {catalog.byId.get(cost.tpl)?.shortName ?? "?"}
          <Icon item={catalog.byId.get(cost.tpl)} className="size-7 border border-line" />
        </span>
      ))}
    </span>
  );
}

const Tile = ({ item }: { item?: CatalogItem }) => <span className="grid size-12 shrink-0 place-items-center border border-line" style={{ backgroundColor: tintOf(item) }}><Icon item={item} className="size-full" /></span>;

function Seller({ offer, mine = false }: { offer: Offer; mine?: boolean }) {
  if (mine) return <span className="font-semibold">{t("La tua offerta", "Your offer")}</span>;
  const name = offer.seller ?? t("Sconosciuto", "Unknown");
  if (offer.kind === "trader") return <span className="text-brass">{name} <span className="text-sm whitespace-nowrap">LL{offer.loyalty}</span></span>;
  return <span className={offer.kind === "player" ? "font-semibold text-good" : ""}>{name}</span>;
}

/** A heading of the table that also puts it in order */
function SortBy({ label, sorts, current, onSort, className = "" }: { label: string; /** The second one comes with another press */ sorts: string[]; current: string; onSort: (sort: string) => void; className?: string }) {
  const place = sorts.indexOf(current);
  const next = sorts[(place + 1) % sorts.length]!;
  const isUp = current === "price-asc" || current === "name" || current === "ending";
  return (
    <button type="button" aria-pressed={place >= 0} title={t("Ordina", "Sort")} className={`-mx-1.5 flex min-h-9 items-center gap-1 rounded-sm px-1.5 transition-colors duration-150 hover:text-ink aria-pressed:text-ink ${className}`} onClick={() => onSort(next)}>
      {label}
      <Glyph name="down" className={`size-4 transition-[rotate,opacity] duration-150 ${isUp ? "rotate-180" : ""} ${place >= 0 ? "text-brass" : "opacity-0"}`} />
    </button>
  );
}

const itemColumns = "grid grid-cols-[3rem_minmax(0,1fr)_auto] items-center gap-x-3 @2xl:grid-cols-[3rem_minmax(0,1fr)_9rem_4.5rem_9.5rem_1rem] @2xl:gap-x-4 @2xl:px-3";

function ItemRow({ item, catalog, onOpen }: { item: FleaItem; catalog: Items; onOpen: () => void }) {
  const entry = catalog.byId.get(item.tpl);
  const category = useMemo(() => catalog.categories.find((one) => one.id === entry?.category)?.name, [catalog, entry]);
  const offers = item.offers === 1 ? t("1 offerta", "1 offer") : t(`${format(item.offers)} offerte`, `${format(item.offers)} offers`);
  const isBarter = item.lowest.cost.some((cost) => !currencyOf(cost.tpl));
  return (
    <li data-key={item.tpl}>
      <button type="button" className={`${itemColumns} group w-full py-1.5 text-left transition-colors duration-150 hover:bg-raised active:bg-raised`} onClick={onOpen}>
        <Tile item={entry} />
        <span className="min-w-0">
          <span className="line-clamp-2 leading-snug font-semibold @2xl:line-clamp-1">{entry?.name ?? t("Oggetto sconosciuto", "Unknown item")}</span>
          <span className="block truncate text-sm text-muted">
            <span className="@2xl:hidden">{offers}</span>
            <span className="hidden @2xl:inline">{[category, item.hasBarter && !isBarter && t("anche baratto", "also barter")].filter(Boolean).join(" · ")}</span>
          </span>
        </span>
        <span className="hidden min-w-0 truncate @2xl:block"><Seller offer={item.lowest} /></span>
        <span className="hidden text-right text-muted tabular-nums @2xl:block"><span aria-hidden>{format(item.offers)}</span><span className="sr-only">{offers}</span></span>
        <span className="justify-self-end"><Price offer={item.lowest} catalog={catalog} /></span>
        <Glyph name="next" className="hidden size-4 text-line transition-colors duration-150 group-hover:text-brass @2xl:block" />
      </button>
    </li>
  );
}

const offerColumns = (withItem: boolean, withCondition: boolean) =>
  withItem
    ? "grid grid-cols-[3rem_minmax(0,1fr)_auto] items-center gap-x-3 @2xl:grid-cols-[3rem_minmax(0,1fr)_9rem_6rem_9rem_6.5rem] @2xl:gap-x-4 @2xl:px-3"
    : `grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 ${withCondition ? "@2xl:grid-cols-[minmax(0,1fr)_5rem_6rem_6rem_9rem_6.5rem]" : "@2xl:grid-cols-[minmax(0,1fr)_5rem_6rem_9rem_6.5rem]"} @2xl:gap-x-4 @2xl:px-3`;

function OfferRow(props: {
  offer: Offer;
  catalog: Items;
  mine: boolean;
  now: number;
  canChange: boolean;
  withCondition: boolean;
  /** Missing when the page is already about this item */
  onPick?: () => void;
  onBuy: () => void;
}) {
  const { offer, catalog, mine, now, canChange, withCondition, onPick, onBuy } = props;
  const unlist = useAct("unlist");
  // SPT takes about a minute to send a withdrawn offer back
  const isLeaving = mine && offer.endTime - now / 1000 < 75;
  const entry = catalog.byId.get(offer.tpl);
  const name = entry?.name ?? t("Oggetto sconosciuto", "Unknown item");
  const condition = describeCondition(offer.condition);
  const left = (offer.endTime - now / 1000) / 60;
  const count = offer.unlimited ? t("Senza limite", "Unlimited") : t(`${formatShort(offer.quantity)} pz`, `${formatShort(offer.quantity)} pcs`);
  const time = <span className={left < 5 && !isLeaving ? "text-bad" : ""}>{isLeaving ? t("Torna per posta", "Coming by mail") : timeLeft(offer, now)}</span>;
  const extra = [offer.pack && t("Solo in blocco", "Whole lot only"), offer.parts > 1 && t(`${offer.parts} parti montate`, `${offer.parts} parts on it`)].filter(Boolean).join(" · ");
  const worn = condition && t(`condizione ${condition}`, `condition ${condition}`);

  return (
    <li data-key={offer.id} className={`${offerColumns(Boolean(onPick), withCondition)} min-h-15 py-1.5 transition-colors duration-150 hover:bg-raised/60`}>
      {onPick && <button type="button" tabIndex={-1} aria-hidden className="pressable" onClick={onPick}><Tile item={entry} /></button>}
      <div className="min-w-0">
        {onPick ? <button type="button" title={t("Vedi tutte le offerte di questo oggetto", "Show all offers for this item")} onClick={onPick} className="line-clamp-2 text-left leading-snug font-semibold transition-colors duration-150 hover:text-brass @2xl:line-clamp-1">{name}</button> : <Seller offer={offer} mine={mine} />}
        <p className="text-sm text-muted @2xl:hidden">
          {onPick && <><Seller offer={offer} mine={mine} />{"\u00a0· "}</>}
          {[count, worn, extra].filter(Boolean).join("\u00a0· ")}{"\u00a0· "}{time}
        </p>
        <p className="hidden truncate text-sm text-muted empty:hidden @2xl:block">{[onPick && count, onPick && worn, extra].filter(Boolean).join(" · ")}</p>
        {unlist.isError && <p role="alert" className="text-sm text-bad">{explain(unlist.error)}</p>}
      </div>
      {onPick ? <span className="hidden min-w-0 truncate @2xl:block"><Seller offer={offer} mine={mine} /></span> : <span className="hidden text-right whitespace-nowrap text-muted tabular-nums @2xl:block">{offer.unlimited ? "∞" : formatShort(offer.quantity)}</span>}
      {!onPick && withCondition && <span className="hidden text-right text-muted tabular-nums @2xl:block">{condition ?? ""}</span>}
      <span className="hidden text-right text-sm text-muted tabular-nums @2xl:block">{time}</span>
      <div className="grid justify-items-end gap-1.5 @2xl:contents">
        <span className="justify-self-end"><Price offer={offer} catalog={catalog} /></span>
        {!mine ? (
          <button type="button" className="btn-quiet hover:border-brass @2xl:w-full" aria-label={t(`Compra ${name}`, `Buy ${name}`)} onClick={onBuy}>{t("Compra", "Buy")}</button>
        ) : isLeaving ? (
          <span className="hidden @2xl:block" />
        ) : (
          <Action className="btn-quiet @2xl:w-full" busy={unlist.isPending} busyLabel={t("Ritiro…", "Taking…")} disabled={!canChange} onClick={() => unlist.run({ offerId: offer.id }, () => toast(t(`${entry?.shortName || name}: ritirato, torna per posta`, `${entry?.shortName || name}: withdrawn, coming back by mail`)))}>{t("Ritira", "Withdraw")}</Action>
        )}
      </div>
    </li>
  );
}

/** What friends are selling, before thousands of offers from bots */
function FromFriends({ catalog, profile, onBuy, onAll }: { catalog: Items; profile: GameProfile | null; onBuy: (offer: Offer) => void; onAll: () => void }) {
  const flea = useFlea(new URLSearchParams({ sort: "ending", page: "0", kind: "player" }).toString());
  const offers = (flea.data?.offers ?? []).filter((offer) => offer.kind === "player" && offer.sellerId !== profile?.id);
  if (flea.isPlaceholderData || !offers.length) return null;
  return (
    <section className="enter grid grid-cols-1 gap-2">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-semibold">{t("Dai tuoi amici", "From your friends")}</h2>
        {offers.length > 4 && <button type="button" className="btn-quiet" onClick={onAll}>{t("Vedi tutte", "Show all")}</button>}
      </div>
      <ul className="grid grid-cols-1 gap-2 @2xl:grid-cols-2">
        {offers.slice(0, 4).map((offer) => {
          const entry = catalog.byId.get(offer.tpl);
          return (
            <li key={offer.id}>
              <button type="button" className="pressable flex w-full items-center gap-3 rounded-sm border border-line bg-panel p-2 text-left hover:border-brass" onClick={() => onBuy(offer)}>
                <Tile item={entry} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{entry?.name ?? t("Oggetto sconosciuto", "Unknown item")}</span>
                  <span className="block truncate text-sm text-good">{offer.seller}</span>
                </span>
                <Price offer={offer} catalog={catalog} />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** What the offers beside it are about */
function ItemCard({ item, lowest, level, onSearch }: { item?: CatalogItem; lowest?: Offer; level: number; onSearch: (kind: FleaSearch) => void }) {
  const stash = useStash();
  const owned = (stash.data?.items ?? []).filter((entry) => entry.tpl === item?.id).reduce((sum, entry) => sum + entry.count, 0);
  const needed = item?.fleaLevel ?? 0;
  return (
    <section className="enter grid grid-cols-[6rem_minmax(0,1fr)] gap-4 rounded-sm border border-line bg-panel p-3 @4xl:sticky @4xl:top-20 @4xl:grid-cols-1">
      <Portrait item={item} className="h-24 w-full @4xl:h-36" />
      <div className="grid min-w-0 content-center gap-2">
        <h1 className="text-xl leading-tight font-semibold text-balance">{item?.name ?? t("Oggetto sconosciuto", "Unknown item")}</h1>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-sm tabular-nums @4xl:[&_dd]:text-right">
          {lowest && <><dt className="text-muted">{t("Da", "From")}</dt><dd className="font-semibold">{format(Math.ceil(lowest.priceRub))} ₽</dd></>}
          <dt className="text-muted">{t("Listino", "List price")}</dt><dd>{format(item?.price ?? 0)} ₽</dd>
          {owned > 0 && <><dt className="text-muted">{t("Ne hai", "You have")}</dt><dd>{format(owned)}</dd></>}
          {needed !== 0 && <><dt className="text-muted">{t("Sul flea", "On the flea")}</dt><dd className={needed < 0 || needed > level ? "text-bad" : ""}>{needed < 0 ? t("solo dai trader", "traders only") : t(`dal livello ${needed}`, `from level ${needed}`)}</dd></>}
        </dl>
      </div>
      {item && (
        <div className="col-span-full grid grid-cols-2 gap-2 @4xl:grid-cols-1">
          <button type="button" className="btn-quiet" onClick={() => onSearch("linked")}>{t("Cerca collegati", "Linked search")}</button>
          {!currencyOf(item.id) && <button type="button" className="btn-quiet" onClick={() => onSearch("needed")}>{t("Cerca richiesti", "Required search")}</button>}
        </div>
      )}
    </section>
  );
}

/** The two searches of the game that start from an item, with the way out of them */
function SearchedFor({ item, kind, onOpen, onClear }: { item?: CatalogItem; kind: FleaSearch; onOpen: () => void; onClear: () => void }) {
  return (
    <div className="enter flex items-center gap-3 rounded-sm border border-line bg-panel p-2">
      <button type="button" tabIndex={-1} aria-hidden className="grid size-12 shrink-0 place-items-center border border-line" style={{ backgroundColor: tintOf(item) }} onClick={onOpen}><Icon item={item} className="size-full" /></button>
      <p className="min-w-0 flex-1 text-sm text-pretty text-muted">
        {kind === "linked" ? t("Collegati a", "Linked to") : t("Baratti che chiedono", "Barters that ask for")}
        <strong className="line-clamp-2 text-base leading-tight text-ink">{item?.name ?? t("Oggetto sconosciuto", "Unknown item")}</strong>
      </p>
      <button type="button" className="btn-bare" aria-label={t("Togli questa ricerca", "Clear this search")} onClick={onClear}><Glyph name="close" /></button>
    </div>
  );
}

function Pager({ shown, pages, onTurn }: { shown: number; pages: number; onTurn: (page: number) => void }) {
  if (pages <= 1) return null;
  return (
    <nav aria-label={t("Pagine", "Pages")} className="flex items-center justify-between gap-3">
      <button type="button" className="btn-quiet flex items-center gap-1.5 pl-2" disabled={shown === 0} onClick={() => onTurn(shown - 1)}><Glyph name="back" />{t("Precedente", "Previous")}</button>
      <span className="text-muted tabular-nums">{format(shown + 1)}{t(" di ", " of ")}{format(pages)}</span>
      <button type="button" className="btn-quiet flex items-center gap-1.5 pr-2" disabled={shown + 1 >= pages} onClick={() => onTurn(shown + 1)}>{t("Successiva", "Next")}<Glyph name="next" /></button>
    </nav>
  );
}

export function FleaView(props: { catalog: Items; profile: GameProfile | null; canChange: boolean }) {
  const { catalog, profile, canChange } = props;
  const { params } = useRoute();
  const [buying, setBuying] = useState<Offer | null>(null);
  const [now, setNow] = useState(Date.now);
  const list = useListMotion<HTMLUListElement>();

  const { tpl = "", q: text = "", categoria: category = "", collegati: linked = "", chiede: needed = "" } = params;
  const kind = kinds.find((entry) => entry.value === params.da)?.value ?? "";
  const page = Math.max(0, Math.floor(Number(params.pagina ?? 1)) - 1 || 0);
  const search = useDeferredValue(text.trim());
  /** One line for each item, but where each offer counts: those of an item, of people, or that ask for something */
  const isByItem = !tpl && !needed && kind !== "mine" && kind !== "player";
  const names: Record<string, string> = isByItem ? itemSorts : sorts;
  const usual = isByItem ? (search ? "best" : "offers") : "price-asc";
  const sort = params.ordine && params.ordine in names && (params.ordine !== "best" || search) ? params.ordine : usual;

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  /** Any change of filter starts again from the first page */
  const change = (next: Record<string, string>, replace = true) => go("flea", { ...(params as Record<string, string>), pagina: "", ...next }, replace);
  const open = (id: string) => {
    go("flea", { tpl: id });
    scrollTo(0, 0);
  };
  const searchFor = (kind: FleaSearch) => {
    go("flea", fleaParams(kind, tpl));
    scrollTo(0, 0);
  };
  const turn = (to: number) => {
    change({ pagina: to > 0 ? String(to + 1) : "" }, false);
    scrollTo(0, 0);
  };
  const choose = (id: string) => {
    change({ categoria: id });
    scrollTo(0, 0);
  };
  const sortBy = (next: string) => change({ ordine: next === usual ? "" : next });

  const query = new URLSearchParams();
  if (tpl) query.set("tpl", tpl);
  else {
    if (search) query.set("q", search);
    if (category) query.set("category", category);
    if (linked) query.set("linked", linked);
    if (needed) query.set("needed", needed);
  }
  if (kind === "mine") query.set("mine", "1");
  else if (kind) query.set("kind", kind);
  const asked = `${query}&sort=${sort}&page=${page}`;

  // The categories say how much there is in them, also beside a list of offers
  const items = useFleaItems(isByItem ? asked : query.toString(), !tpl);
  const offers = useFlea(asked, !isByItem);
  // A withdrawn offer is known by the little time it has left, so the clock must not be behind
  useEffect(() => setNow(Date.now()), [offers.dataUpdatedAt]);
  const shownQuery = isByItem ? items : offers;
  const data = shownQuery.data;

  const tree = useMemo(() => growTree(catalog.categories, items.data?.counts, category), [catalog, items.data?.counts, category]);
  const options = useMemo(() => flatten(tree), [tree]);
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const shown = data?.page ?? 0;
  const isBare = !tpl && !search && !category && !linked && !needed && !kind && page === 0;
  const hasFilters = Boolean(search || category || linked || needed || kind);
  const lowest = tpl && sort === "price-asc" && shown === 0 && !offers.isPlaceholderData ? offers.data?.offers.find((offer) => offer.cost.every((cost) => currencyOf(cost.tpl))) : undefined;
  const withCondition = Boolean(tpl && offers.data?.offers.some((offer) => describeCondition(offer.condition)));
  const all = Object.values(items.data?.counts ?? {}).reduce((sum, count) => sum + count, 0);
  const empty =
    kind === "mine"
      ? t("Non stai vendendo niente. Scegli un oggetto nello stash e premi Vendi.", "You are not selling anything. Pick an item in the stash and press Sell.")
      : kind === "player"
        ? t("Nessun giocatore sta vendendo questo, per ora.", "No player is selling this right now.")
        : t("Nessuna offerta con questi filtri.", "No offers match these filters.");

  const total = data && (isByItem
    ? data.total === 1 ? t("1 oggetto", "1 item") : t(`${format(data.total)} oggetti`, `${format(data.total)} items`)
    : data.total === 1 ? t("1 offerta", "1 offer") : t(`${format(data.total)} offerte`, `${format(data.total)} offers`));
  const title = tpl ? t("Offerte", "Offers") : needed && !search ? t("Baratti", "Barters") : search ? t(`Risultati per “${search}”`, `Results for “${search}”`) : (catalog.categories.find((one) => one.id === category)?.name ?? kinds.find((one) => one.value === kind && kind)?.label ?? t("Tutto il flea", "The whole flea"));
  const Title = tpl ? "h2" : "h1";
  const setKind = (value: string) => change({ da: value, ordine: "" });

  return (
    <div className="@container mx-auto max-w-[84rem]">
      <div className="grid grid-cols-1 items-start gap-5 @4xl:grid-cols-[15rem_minmax(0,1fr)]">
        <div className="col-span-full flex flex-wrap items-center gap-3">
          {tpl ? (
            <button type="button" className="btn-quiet mr-auto flex items-center gap-1.5 pl-2" onClick={backToFlea}><Glyph name="back" />{t("Torna al flea", "Back to the flea")}</button>
          ) : (
            <SearchField hotkey className="min-w-0 flex-[1_1_16rem]" label={t("Cerca un oggetto nel flea", "Search for an item on the flea")} value={text} onChange={(value) => change({ q: value })} />
          )}
          <div className="hidden @2xl:block"><Choice label={t("Venditori", "Sellers")} hideLabel value={kind} options={kinds} onChange={setKind} /></div>
          <div className={`flex gap-3 ${tpl ? "@2xl:hidden" : "w-full @4xl:hidden"}`}>
            {!tpl && (
              <select aria-label={t("Categoria", "Category")} className="field min-w-0 flex-1" value={category} onChange={(event) => choose(event.target.value)}>
                <option value="">{t("Tutte le categorie", "All categories")}</option>
                {options.map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
              </select>
            )}
            <select aria-label={t("Venditori", "Sellers")} className="field min-w-0 flex-1 @2xl:hidden" value={kind} onChange={(event) => setKind(event.target.value)}>
              {kinds.map(({ value, label }) => <option key={value} value={value}>{value ? label : t("Tutti i venditori", "All sellers")}</option>)}
            </select>
          </div>
        </div>

        {tpl ? (
          <ItemCard key={tpl} item={catalog.byId.get(tpl)} lowest={lowest} level={profile?.level ?? 0} onSearch={searchFor} />
        ) : (
          <nav aria-label={t("Categorie", "Categories")} className="sticky top-20 hidden max-h-[calc(100dvh-6rem)] overflow-y-auto overscroll-contain rounded-sm border border-line bg-panel p-1.5 [scrollbar-width:thin] @4xl:block">
            <CategoryRow label={t("Tutto", "Everything")} count={items.data && all} isChosen={!category} icon={<Glyph name="flea" className={`size-5 ${category ? "text-muted" : "text-brass"}`} />} onClick={() => choose("")} />
            <CategoryTree branches={tree} chosen={category} onChoose={choose} />
          </nav>
        )}

        <div className="@container grid min-w-0 grid-cols-1 gap-4">
          {(linked || needed) && !tpl && (
            <SearchedFor key={linked || needed} item={catalog.byId.get(linked || needed)} kind={linked ? "linked" : "needed"} onOpen={() => open(linked || needed)} onClear={() => change({ collegati: "", chiede: "" }, false)} />
          )}
          {isBare && <FromFriends catalog={catalog} profile={profile} onBuy={setBuying} onAll={() => setKind("player")} />}

          <section className="grid grid-cols-1">
            <div className="flex min-h-11 items-center gap-3 max-md:pb-2">
              <div className="mr-auto min-w-0 @2xl:flex @2xl:items-baseline @2xl:gap-3">
                <Title className="truncate text-lg leading-snug font-semibold">{title}</Title>
              <p role="status" className="text-sm whitespace-nowrap text-muted tabular-nums">{total}</p>
              </div>
              {hasFilters && !tpl && <button type="button" className="hidden min-h-9 shrink-0 rounded-sm px-2 text-sm text-muted @2xl:block transition-colors duration-150 hover:bg-raised hover:text-ink" onClick={() => go("flea")}>{t("Togli i filtri", "Clear filters")}</button>}
              <select aria-label={t("Ordine", "Order")} className="field w-auto shrink-0 @2xl:hidden" value={sort} onChange={(event) => sortBy(event.target.value)}>
                {Object.entries(names).filter(([value]) => value !== "best" || search).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </div>

            {shownQuery.isPending && <Bones rows={8} height="h-15" label={t("Carico le offerte…", "Loading offers…")} />}
            {shownQuery.isError && !data && <Notice tone="bad">{explain(shownQuery.error)}</Notice>}
            {data?.total === 0 && (
              <Notice icon={kind === "mine" ? "flea" : "search"}>
                <p>{empty}</p>
                {hasFilters && kind !== "mine" && <button type="button" className="btn-quiet text-ink" onClick={() => (tpl ? setKind("") : go("flea"))}>{t("Togli i filtri", "Clear filters")}</button>}
              </Notice>
            )}
            {data && data.total > 0 && (
              <>
                {isByItem ? (
                  <div className={`${itemColumns} hidden! border-b border-line text-sm text-muted @2xl:grid!`}>
                    <span />
                    <SortBy label={t("Oggetto", "Item")} sorts={["name"]} current={sort} onSort={sortBy} className="justify-self-start" />
                    <span>{t("Il più economico", "Cheapest from")}</span>
                    <SortBy label={t("Offerte", "Offers")} sorts={["offers"]} current={sort} onSort={sortBy} className="mr-0 flex-row-reverse justify-self-end pr-0 whitespace-nowrap" />
                    <SortBy label={t("Prezzo da", "Price from")} sorts={["price-asc", "price-desc"]} current={sort} onSort={sortBy} className="mr-0 flex-row-reverse justify-self-end pr-0" />
                    <span />
                  </div>
                ) : (
                  <div className={`${offerColumns(!tpl, withCondition)} hidden! border-b border-line text-sm text-muted @2xl:grid!`}>
                    {!tpl && <><span /><span>{t("Oggetto", "Item")}</span></>}
                    <span>{t("Venditore", "Seller")}</span>
                    {tpl && <span className="text-right">{t("Pezzi", "Pieces")}</span>}
                    {withCondition && <span className="text-right">{t("Condizione", "Condition")}</span>}
                    <SortBy label={t("Scade tra", "Ends in")} sorts={["ending"]} current={sort} onSort={sortBy} className="mr-0 flex-row-reverse justify-self-end pr-0 whitespace-nowrap" />
                    <SortBy label={t("Prezzo", "Price")} sorts={["price-asc", "price-desc"]} current={sort} onSort={sortBy} className="mr-0 flex-row-reverse justify-self-end pr-0" />
                    <span />
                  </div>
                )}
                <ul ref={list} className={`relative divide-y divide-line border-b border-line transition-opacity duration-150 max-md:border-t ${shownQuery.isPlaceholderData ? "opacity-50 delay-100" : ""}`}>
                  {isByItem
                    ? items.data?.items.map((item) => <ItemRow key={item.tpl} item={item} catalog={catalog} onOpen={() => open(item.tpl)} />)
                    : offers.data?.offers.map((offer) => (
                        <OfferRow key={offer.id} offer={offer} catalog={catalog} now={now} mine={offer.sellerId === profile?.id} canChange={canChange} withCondition={withCondition} onPick={tpl ? undefined : () => open(offer.tpl)} onBuy={() => setBuying(offer)} />
                      ))}
                </ul>
              </>
            )}
          </section>
          {data && <Pager shown={shown} pages={pages} onTurn={turn} />}
        </div>
      </div>
      {buying && <Buy key={buying.id} offer={buying} catalog={catalog} profile={profile} canChange={canChange} onClose={() => setBuying(null)} />}
    </div>
  );
}
