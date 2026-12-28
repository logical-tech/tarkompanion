import { useDeferredValue, useEffect, useMemo, useState } from "react";
import type { CatalogItem, Category, FleaSort, GameProfile, Offer, OfferKind } from "../shared/types.ts";
import { explain, type Items, useAct, useFlea, useStash } from "./api.ts";
import { Buy } from "./Buy.tsx";
import { Glyph } from "./icons.tsx";
import { useListMotion } from "./motion.ts";
import { backToFlea, go, useRoute } from "./route.ts";
import { Action, Bones, Choice, currencyOf, describeCondition, format, Icon, Notice, Portrait, SearchField, tintOf, toast } from "./ui.tsx";
import { locale, t } from "./lang.ts";

/** Offers of the item itself, of what goes with it, or that ask for it */
export type FleaSearch = "item" | "linked" | "needed";
export const fleaParams = (kind: FleaSearch, tpl: string): Record<string, string> => ({ [{ item: "tpl", linked: "collegati", needed: "chiede" }[kind]]: tpl });

type Shown = OfferKind | "" | "mine";
const kinds: { value: Shown; label: string }[] = [
  { value: "", label: t("Tutti", "All") },
  { value: "player", label: t("Giocatori", "Players") },
  { value: "trader", label: t("Trader", "Traders") },
  { value: "bot", label: t("Bot", "Bots") },
  { value: "mine", label: t("Le mie", "Mine") },
];
const sorts: Record<FleaSort, string> = { "price-asc": t("Prezzo più basso", "Lowest price"), "price-desc": t("Prezzo più alto", "Highest price"), ending: t("In scadenza", "Ending soon") };

type Branch = Category & { children: Branch[] };

/** Categories inside their parent, in alphabetical order */
function growTree(categories: Category[]) {
  const ids = new Set(categories.map((category) => category.id));
  const byParent = Map.groupBy(categories, (category) => (category.parent && ids.has(category.parent) ? category.parent : ""));
  const grow = (parent: string): Branch[] =>
    (byParent.get(parent) ?? []).toSorted((a, b) => a.name.localeCompare(b.name, locale)).map((category) => ({ ...category, children: grow(category.id) }));
  return grow("");
}
const flatten = (branches: Branch[], depth = 0): { id: string; label: string }[] =>
  branches.flatMap((branch) => [{ id: branch.id, label: `${"\u00a0\u00a0\u00a0".repeat(depth)}${branch.name}` }, ...flatten(branch.children, depth + 1)]);

function CategoryTree({ branches, chosen, onChoose, depth = 0 }: { branches: Branch[]; chosen: string; onChoose: (id: string) => void; depth?: number }) {
  const holds = (branch: Branch): boolean => branch.id === chosen || branch.children.some(holds);
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  return (
    <ul className="grid">
      {branches.map((branch) => {
        const isOpen = toggled[branch.id] ?? holds(branch);
        const isChosen = branch.id === chosen;
        return (
          <li key={branch.id}>
            <div className={`flex items-center rounded-sm transition-colors duration-150 hover:bg-raised ${isChosen ? "bg-raised text-brass" : ""}`}>
              <button
                type="button"
                aria-pressed={isChosen}
                className="min-h-9 min-w-0 flex-1 truncate py-1 text-left"
                style={{ paddingLeft: `${0.5 + depth * 0.85}rem` }}
                onClick={() => {
                  onChoose(isChosen ? "" : branch.id);
                  setToggled({ ...toggled, [branch.id]: true });
                }}
              >
                {branch.name}
              </button>
              {branch.children.length > 0 && (
                <button type="button" aria-expanded={isOpen} aria-label={t(`Sottocategorie di ${branch.name}`, `Subcategories of ${branch.name}`)} className="grid size-9 shrink-0 place-items-center text-muted hover:text-ink" onClick={() => setToggled({ ...toggled, [branch.id]: !isOpen })}>
                  <Glyph name="next" className={`size-4 transition-[rotate] duration-150 ${isOpen ? "rotate-90" : ""}`} />
                </button>
              )}
            </div>
            {branch.children.length > 0 && (
              <div className={`grid transition-[grid-template-rows] duration-(--base) ease-soft ${isOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}>
                <div className="min-h-0 overflow-hidden" inert={!isOpen}>
                  <CategoryTree branches={branch.children} chosen={chosen} onChoose={onChoose} depth={depth + 1} />
                </div>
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

function Price({ offer, catalog }: { offer: Offer; catalog: Items }) {
  const [first] = offer.cost;
  const symbol = offer.cost.length === 1 && first ? currencyOf(first.tpl) : undefined;
  if (first && symbol) return <strong className="text-lg font-semibold whitespace-nowrap tabular-nums">{format(Math.ceil(first.count))} {symbol}</strong>;
  return (
    <span className="grid justify-items-end gap-0.5 text-sm">
      {offer.cost.map((cost, index) => (
        <span key={index} className="flex items-center gap-1.5">
          {format(Math.ceil(cost.count))} × {catalog.byId.get(cost.tpl)?.shortName ?? "?"}
          <Icon item={catalog.byId.get(cost.tpl)} className="size-6" />
        </span>
      ))}
    </span>
  );
}

function OfferRow(props: {
  offer: Offer;
  catalog: Items;
  mine: boolean;
  now: number;
  canChange: boolean;
  /** Missing when the page is already about this item */
  onPick?: () => void;
  onBuy: () => void;
}) {
  const { offer, catalog, mine, now, canChange, onPick, onBuy } = props;
  const unlist = useAct("unlist");
  // SPT takes about a minute to send a withdrawn offer back
  const isLeaving = mine && offer.endTime - now / 1000 < 75;
  const entry = catalog.byId.get(offer.tpl);
  const name = entry?.name ?? t("Oggetto sconosciuto", "Unknown item");
  const condition = describeCondition(offer.condition);
  const seller = offer.seller ?? t("Sconosciuto", "Unknown");
  const left = (offer.endTime - now / 1000) / 60;
  const notes = [
    offer.unlimited ? t("Senza limite", "Unlimited") : t(`${format(offer.quantity)} pz`, `${format(offer.quantity)} pcs`),
    offer.pack && t("Solo in blocco", "Whole lot only"),
    condition && t(`Condizione ${condition}`, `Condition ${condition}`),
    offer.parts > 1 && t(`${offer.parts} parti`, `${offer.parts} parts`),
  ].filter(Boolean);

  return (
    <li data-key={offer.id} className="grid grid-cols-[3.5rem_minmax(0,1fr)_auto] items-center gap-3 py-2.5 transition-colors duration-150 hover:bg-raised/50 sm:-mx-2 sm:px-2">
      <button type="button" tabIndex={-1} aria-hidden className="pressable grid size-14 place-items-center border border-line" style={{ backgroundColor: tintOf(entry) }} onClick={onPick ?? onBuy}>
        <Icon item={entry} className="size-full" />
      </button>
      <div className="min-w-0">
        {onPick ? (
          <button type="button" title={t("Vedi tutte le offerte di questo oggetto", "Show all offers for this item")} onClick={onPick} className="line-clamp-2 text-left leading-snug font-semibold transition-colors duration-150 hover:text-brass">{name}</button>
        ) : (
          <p className={`font-semibold ${offer.kind === "player" ? "text-good" : offer.kind === "trader" ? "text-brass" : ""}`}>{mine ? t("La tua offerta", "Your offer") : offer.kind === "trader" ? `${seller} LL${offer.loyalty}` : seller}</p>
        )}
        <p className="text-sm text-muted">
          {onPick && (
            <span className={offer.kind === "player" ? "font-semibold text-good" : offer.kind === "trader" ? "text-brass" : ""}>
              {mine ? t("La tua offerta", "Your offer") : offer.kind === "trader" ? `${seller} LL${offer.loyalty}` : seller}
              {" · "}
            </span>
          )}
          {notes.join(" · ")}
          {" · "}
          <span className={left < 5 && !isLeaving ? "text-bad" : ""}>{isLeaving ? t("Torna per posta tra un minuto", "Comes back by mail in a minute") : timeLeft(offer, now)}</span>
        </p>
        {unlist.isError && <p role="alert" className="text-sm text-bad">{explain(unlist.error)}</p>}
      </div>
      <div className="grid justify-items-end gap-1.5 sm:flex sm:items-center sm:gap-4">
        <Price offer={offer} catalog={catalog} />
        {!mine ? (
          <button type="button" className="btn-quiet hover:border-brass" aria-label={t(`Compra ${name}`, `Buy ${name}`)} onClick={onBuy}>{t("Compra", "Buy")}</button>
        ) : (
          !isLeaving && (
            <Action className="btn-quiet" busy={unlist.isPending} busyLabel={t("Ritiro…", "Withdrawing…")} disabled={!canChange} onClick={() => unlist.run({ offerId: offer.id }, () => toast(t(`${entry?.shortName || name}: ritirato, torna per posta`, `${entry?.shortName || name}: withdrawn, coming back by mail`)))}>{t("Ritira", "Withdraw")}</Action>
          )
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
      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {offers.slice(0, 4).map((offer) => {
          const entry = catalog.byId.get(offer.tpl);
          return (
            <li key={offer.id}>
              <button type="button" className="pressable flex w-full items-center gap-3 rounded-sm border border-line bg-panel p-2 text-left hover:border-brass" onClick={() => onBuy(offer)}>
                <span className="grid size-12 shrink-0 place-items-center border border-line" style={{ backgroundColor: tintOf(entry) }}><Icon item={entry} className="size-full" /></span>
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

function ItemHeader({ item, lowest, onBack, onSearch }: { item?: CatalogItem; lowest?: Offer; onBack: () => void; onSearch: (kind: FleaSearch) => void }) {
  const stash = useStash();
  const owned = (stash.data?.items ?? []).filter((entry) => entry.tpl === item?.id).reduce((sum, entry) => sum + entry.count, 0);
  return (
    <div className="enter-right grid gap-3">
      <button type="button" className="btn-quiet flex items-center gap-1.5 justify-self-start pl-2" onClick={onBack}><Glyph name="back" />{t("Tutte le offerte", "All offers")}</button>
      <div className="flex gap-4">
        <Portrait item={item} className="size-24 sm:size-28" />
        <div className="min-w-0 content-center">
          <h1 className="text-xl leading-tight font-semibold text-balance">{item?.name ?? t("Oggetto sconosciuto", "Unknown item")}</h1>
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 text-sm tabular-nums">
            {lowest && <><dt className="text-muted">{t("Da", "From")}</dt><dd className="font-semibold">{format(Math.ceil(lowest.priceRub))} ₽</dd></>}
            <dt className="text-muted">{t("Listino", "List price")}</dt><dd>{format(item?.price ?? 0)} ₽</dd>
            {owned > 0 && <><dt className="text-muted">{t("Ne hai", "You have")}</dt><dd>{format(owned)}</dd></>}
          </dl>
        </div>
      </div>
      {item && (
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-quiet" onClick={() => onSearch("linked")}>{t("Cerca collegati", "Linked search")}</button>
          {!currencyOf(item.id) && <button type="button" className="btn-quiet" onClick={() => onSearch("needed")}>{t("Cerca richiesti", "Required search")}</button>}
        </div>
      )}
    </div>
  );
}

/** The two searches of the game that start from an item, with the way out of them */
function SearchedFor({ item, kind, onOpen, onClear }: { item?: CatalogItem; kind: FleaSearch; onOpen: () => void; onClear: () => void }) {
  return (
    <div className="enter flex items-center gap-3 border border-line bg-panel p-2">
      <button type="button" tabIndex={-1} aria-hidden className="grid size-12 shrink-0 place-items-center border border-line" style={{ backgroundColor: tintOf(item) }} onClick={onOpen}><Icon item={item} className="size-full" /></button>
      <p className="min-w-0 flex-1 text-sm text-pretty text-muted">
        {kind === "linked" ? t("Collegati a", "Linked to") : t("Baratti che chiedono", "Barters that ask for")}
        <strong className="line-clamp-2 text-base leading-tight text-ink">{item?.name ?? t("Oggetto sconosciuto", "Unknown item")}</strong>
      </p>
      <button type="button" className="btn-bare" aria-label={t("Togli questa ricerca", "Clear this search")} onClick={onClear}><Glyph name="close" /></button>
    </div>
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
  const sort = (params.ordine && params.ordine in sorts ? params.ordine : "price-asc") as FleaSort;
  const page = Math.max(0, Math.floor(Number(params.pagina ?? 1)) - 1 || 0);
  const search = useDeferredValue(text.trim());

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

  const query = new URLSearchParams({ sort, page: String(page) });
  if (tpl) query.set("tpl", tpl);
  else {
    if (search) query.set("q", search);
    if (category) query.set("category", category);
    if (linked) query.set("linked", linked);
    if (needed) query.set("needed", needed);
  }
  if (kind === "mine") query.set("mine", "1");
  else if (kind) query.set("kind", kind);

  const flea = useFlea(query.toString());
  const tree = useMemo(() => growTree(catalog.categories), [catalog]);
  const categories = useMemo(() => flatten(tree), [tree]);
  /** Items with this name, to go straight to their offers */
  const suggested = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    if (tpl || search.length < 2) return [];
    const starts = (item: CatalogItem) => Number(item.shortName.toLowerCase().startsWith(words[0]!) || item.name.toLowerCase().startsWith(words[0]!));
    return [...catalog.byId.values()]
      .filter((item) => item.category && item.fleaLevel >= 0 && words.every((word) => `${item.name} ${item.shortName}`.toLowerCase().includes(word)))
      .toSorted((a, b) => starts(b) - starts(a) || a.name.length - b.name.length)
      .slice(0, 8);
  }, [catalog, search, tpl]);

  const pages = flea.data ? Math.max(1, Math.ceil(flea.data.total / flea.data.pageSize)) : 1;
  const shown = flea.data?.page ?? 0;
  const isBare = !tpl && !search && !category && !linked && !needed && !kind && page === 0;
  const hasFilters = Boolean(search || category || linked || needed || kind);
  const lowest = tpl && sort === "price-asc" && shown === 0 && !flea.isPlaceholderData ? flea.data?.offers[0] : undefined;
  const empty =
    kind === "mine"
      ? t("Non stai vendendo niente. Scegli un oggetto nello stash e premi Vendi.", "You are not selling anything. Pick an item in the stash and press Sell.")
      : kind === "player"
        ? t("Nessun giocatore sta vendendo questo, per ora.", "No player is selling this right now.")
        : t("Nessuna offerta con questi filtri.", "No offers match these filters.");

  const order = (className: string) => (
    <select aria-label={t("Ordine", "Order")} className={`field min-w-0 ${className}`} value={sort} onChange={(event) => change({ ordine: event.target.value === "price-asc" ? "" : event.target.value })}>
      {Object.entries(sorts).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select>
  );
  const filters = (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <Choice label={t("Venditori", "Sellers")} hideLabel value={kind} options={kinds} onChange={(value) => change({ da: value })} />
      {order(tpl ? "max-sm:flex-1" : "max-sm:hidden")}
    </div>
  );

  return (
    <div className={`mx-auto grid grid-cols-1 items-start gap-x-8 gap-y-4 ${tpl ? "max-w-3xl" : "max-w-3xl lg:max-w-[66rem] lg:grid-cols-[15rem_minmax(0,1fr)]"}`}>
      {!tpl && (
        <nav aria-label={t("Categorie", "Categories")} className="sticky top-20 hidden max-h-[calc(100dvh-6rem)] overflow-y-auto pr-1 [scrollbar-width:thin] lg:block">
          <CategoryTree branches={tree} chosen={category} onChoose={(id) => change({ categoria: id })} />
        </nav>
      )}
      <div className="grid min-w-0 grid-cols-1 gap-4">
        {tpl ? (
          <ItemHeader key={tpl} item={catalog.byId.get(tpl)} lowest={lowest} onBack={backToFlea} onSearch={searchFor} />
        ) : (
          <>
            {(linked || needed) && (
              <SearchedFor
                key={linked || needed}
                item={catalog.byId.get(linked || needed)}
                kind={linked ? "linked" : "needed"}
                onOpen={() => open(linked || needed)}
                onClear={() => change({ collegati: "", chiede: "" }, false)}
              />
            )}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-1">
              <SearchField hotkey label={t("Cerca un oggetto nel flea", "Search for an item on the flea")} value={text} onChange={(value) => change({ q: value })} />
              <div className="flex gap-3 lg:hidden">
                <select aria-label={t("Categoria", "Category")} className="field min-w-0 flex-1" value={category} onChange={(event) => change({ categoria: event.target.value })}>
                  <option value="">{t("Tutte le categorie", "All categories")}</option>
                  {categories.map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
                </select>
                {order("flex-1 sm:hidden")}
              </div>
            </div>
            {suggested.length > 0 && (
              <ul aria-label={t("Oggetti con questo nome", "Items with this name")} className="enter -mx-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0">
                {suggested.map((item) => (
                  <li key={item.id} className="shrink-0">
                    <button type="button" title={item.name} className="btn-quiet flex items-center gap-2 pl-1.5 hover:border-brass" onClick={() => open(item.id)}>
                      <span className="grid size-8 place-items-center" style={{ backgroundColor: tintOf(item) }}><Icon item={item} className="size-full" /></span>
                      <span className="max-w-40 truncate">{item.shortName || item.name}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}

        {filters}
        {isBare && <FromFriends catalog={catalog} profile={profile} onBuy={setBuying} onAll={() => change({ da: "player" }, false)} />}

        {flea.isPending && <Bones rows={7} label={t("Carico le offerte…", "Loading offers…")} />}
        {flea.isError && !flea.data && <Notice tone="bad">{explain(flea.error)}</Notice>}
        {flea.data?.total === 0 && (
          <Notice icon={kind === "mine" ? "flea" : "search"}>
            <p>{empty}</p>
            {hasFilters && kind !== "mine" && <button type="button" className="btn-quiet text-ink" onClick={() => change({ q: "", categoria: "", collegati: "", chiede: "", da: "" })}>{t("Togli i filtri", "Clear filters")}</button>}
          </Notice>
        )}
        {flea.data && flea.data.total > 0 && (
          <>
            <p role="status" className="-mb-2 text-sm text-muted">{flea.data.total === 1 ? t("1 offerta", "1 offer") : t(`${format(flea.data.total)} offerte`, `${format(flea.data.total)} offers`)}</p>
            <ul ref={list} className={`relative divide-y divide-line border-y border-line transition-opacity duration-150 ${flea.isPlaceholderData ? "opacity-50 delay-100" : ""}`}>
              {flea.data.offers.map((offer) => (
                <OfferRow
                  key={offer.id}
                  offer={offer}
                  catalog={catalog}
                  now={now}
                  mine={offer.sellerId === profile?.id}
                  canChange={canChange}
                  onPick={tpl ? undefined : () => open(offer.tpl)}
                  onBuy={() => setBuying(offer)}
                />
              ))}
            </ul>
            {pages > 1 && (
              <nav aria-label={t("Pagine", "Pages")} className="flex items-center justify-between gap-3">
                <button type="button" className="btn-quiet flex items-center gap-1.5 pl-2" disabled={shown === 0} onClick={() => turn(shown - 1)}><Glyph name="back" />{t("Precedente", "Previous")}</button>
                <span className="text-muted tabular-nums">{format(shown + 1)}{t(" di ", " of ")}{format(pages)}</span>
                <button type="button" className="btn-quiet flex items-center gap-1.5 pr-2" disabled={shown + 1 >= pages} onClick={() => turn(shown + 1)}>{t("Successiva", "Next")}<Glyph name="next" /></button>
              </nav>
            )}
          </>
        )}
      </div>
      {buying && <Buy key={buying.id} offer={buying} catalog={catalog} profile={profile} canChange={canChange} onClose={() => setBuying(null)} />}
    </div>
  );
}
