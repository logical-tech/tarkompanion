import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ActionResult, Category, Fit, StashItem } from "../shared/types.ts";
import { explain, type Items, reason, useAct, useAmmo, useFits, useStash } from "./api.ts";
import { type Carry, CarryBar, Preview, useCarry } from "./carry.tsx";
import type { FleaSearch } from "./FleaView.tsx";
import { Bags, Body, Parts, Picker, type Picking, Pouches, slotName } from "./Gear.tsx";
import { Grid } from "./Grid.tsx";
import { type Drawing, Glyph } from "./icons.tsx";
import { Belongings, type Children, describeRounds, loadedIn, roomOf, ROUNDS } from "./ItemMarks.tsx";
import { useIsWide, useLast } from "./motion.ts";
import { Sell } from "./Sell.tsx";
import { Action, Amount, Choice, currencyOf, describeCondition, format, Icon, Notice, NumberField, Portrait, Problem, SearchField, Sheet, toast } from "./ui.tsx";
import { nameOfCaliber } from "./calibers.ts";
import { FloatingWindow, ItemMenu, type MenuEntry, type OpenWindow, useWindows } from "./Windows.tsx";
import { t } from "./lang.ts";

/** Items seen so far. Whatever comes later is pointed out, also when it came while another section was open. */
let known: Set<string> | null = null;
export const rememberStash = (items: StashItem[]) => void (known ??= new Set(items.map((item) => item.id)));

/** Where it can be worn: a free place first, otherwise the one that would be replaced */
function wearAt(item: StashItem, fits: Fit[] | undefined, equipmentId: string) {
  const places = item.parent === equipmentId ? [] : (fits ?? []).filter((fit) => fit.parent === equipmentId);
  return places.find((fit) => !fit.taken) ?? places[0];
}
const canGive = (item: StashItem, children: Children, isStored: boolean) =>
  isStored && item.x != null && !item.fixed && currencyOf(item.tpl) !== "₽" && !(children.get(item.id) ?? []).some((child) => child.x != null);

function Split({ item, onDone }: { item: StashItem; onDone: () => void }) {
  const [count, setCount] = useState(Math.floor(item.count / 2));
  const split = useAct("split");
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        split.run({ itemId: item.id, count }, () => {
          toast(t(`${format(count)} pezzi messi in un nuovo mucchio`, `${format(count)} pieces moved to a new stack`));
          onDone();
        });
      }}
    >
      <NumberField label={t("Pezzi da separare", "Pieces to split off")} value={count} max={item.count - 1} steps onChange={setCount} hint={t(`Ne restano ${format(item.count - count)}.`, `${format(item.count - count)} left.`)} />
      {split.isError && <Problem>{explain(split.error)}</Problem>}
      <Action type="submit" busy={split.isPending} busyLabel={t("Divido…", "Splitting…")} disabled={count < 1}>{t("Dividi", "Split")}</Action>
    </form>
  );
}

function Details(props: {
  item: StashItem;
  children: Children;
  catalog: Items;
  carry: Carry;
  canChange: boolean;
  /** Lies in the stash, not on the character */
  isStored: boolean;
  stashId: string;
  equipmentId: string;
  /** In a window of its own, with the content in another */
  isWindow: boolean;
  first?: "sell" | "split";
  /** Where to go back to, for something inside something else */
  onUp?: () => void;
  onOpen: (item: StashItem) => void;
  onPick: (picking: Picking) => void;
  onClose: () => void;
  onFindInFlea: (tpl: string, kind: FleaSearch) => void;
  onTrade: (item: StashItem) => void;
}) {
  const { item, children, catalog, carry, canChange, isStored, stashId, equipmentId, isWindow, first, onUp, onOpen, onPick, onClose, onFindInFlea, onTrade } = props;
  const [panel, setPanel] = useState<"info" | "sell" | "split" | null>(first ?? null);
  const entry = catalog.byId.get(item.tpl);
  const inside = children.get(item.id) ?? [];
  // The last loaded is fired first
  const rounds = inside.filter((child) => child.slot === ROUNDS).toReversed();
  const fits = useFits(item.id);
  const move = useAct("move");
  const mount = useAct("mount");
  const unload = useAct("unload");
  const unseal = useAct("unseal");
  const failed = [move, mount, unload, unseal].find((act) => act.isError);
  const name = entry?.name ?? t("Oggetto sconosciuto", "Unknown item");
  const condition = describeCondition(item.condition);
  const shots = describeRounds(item, entry, children, catalog);
  const facts = [
    ...(item.count > 1 ? [[t("Quantità", "Quantity"), format(item.count)]] : []),
    ...(entry?.caliber ? [[t("Calibro", "Caliber"), nameOfCaliber(entry.caliber)]] : []),
    ...(shots ? [[t("Colpi", "Rounds"), shots]] : []),
    ...(entry?.armor ? [[t("Classe di protezione", "Armor class"), String(entry.armor)]] : []),
    [t("Valore di listino", "List value"), `${format((entry?.price ?? 0) * item.count)} ₽`],
    ...(condition ? [[t("Condizione", "Condition"), condition]] : []),
    [t("Trovato in raid", "Found in raid"), item.fir ? t("Sì", "Yes") : t("No", "No")],
  ];

  if (panel === "sell" || panel === "split")
    return (
      <div key={panel} className="enter-right grid grid-cols-1 gap-5">
        <button type="button" className="btn-quiet flex items-center gap-1.5 justify-self-start pl-2" onClick={() => setPanel("info")}><Glyph name="back" />{t("Indietro", "Back")}</button>
        {panel === "sell" ? <Sell item={item} entry={entry} onDone={onClose} /> : <Split item={item} onDone={onClose} />}
      </div>
    );

  function entryOfHolder() {
    for (const list of children.values()) for (const other of list) if (other.id === item.parent) return catalog.byId.get(other.tpl);
  }
  const isStuck = !canChange || item.fixed;
  // A mounted part has no place of its own: it follows what it is mounted on
  const isPlaced = item.x != null;
  const holder = entryOfHolder();
  const isBuiltIn = !isPlaced && (item.parent === equipmentId ? ["Pockets", "Dogtag"].includes(item.slot ?? "") : (holder?.slots.find((slot) => slot.name === item.slot)?.builtIn ?? false));
  const canTakeOff = !isPlaced && !isBuiltIn && item.slot !== ROUNDS;
  const place = wearAt(item, fits.data, equipmentId);
  const room = roomOf(entry);
  const canLoad = room > 0 && (isPlaced || !entry?.isPack);
  /** Something else is the first thing to do with it */
  const main = place !== undefined || canLoad || (entry?.isSealed ?? false);
  return (
    <div key="info" className={`grid grid-cols-1 gap-5 ${panel === "info" ? "enter-left" : ""}`}>
      {!isWindow && carry.carried && !carry.carried.held ? (
        <CarryBar carry={carry} catalog={catalog} parentId={item.id} />
      ) : (
        <>
          {onUp && <button type="button" className="btn-quiet flex items-center gap-1.5 justify-self-start pl-2" onClick={onUp}><Glyph name="back" />{isPlaced ? t("Torna al contenitore", "Back to the container") : t("Torna all'oggetto intero", "Back to the whole item")}</button>}
          <Portrait item={entry} look={item.look} />
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
            {facts.map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="text-muted">{label}</dt>
                <dd className="text-right tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
          <div className="grid gap-2">
            {entry?.isSealed && isPlaced && (
              <Action busy={unseal.isPending} busyLabel={t("Apro…", "Opening…")} disabled={isStuck} onClick={() => unseal.run({ itemId: item.id }, () => { toast(t("Aperta: il contenuto è nello stash.", "Opened: what was inside is in the stash.")); onClose(); })}>{t("Apri la cassa", "Open the case")}</Action>
            )}
            {place && (
              <>
                <Action busy={mount.isPending} busyLabel={t("Un attimo…", "One moment…")} disabled={isStuck} onClick={() => mount.run({ itemId: item.id, parentId: equipmentId, slot: place.slot, replace: true }, () => { toast(t(`Equipaggiato: ${name}`, `Equipped: ${name}`)); onClose(); })}>{t("Equipaggia", "Equip")}</Action>
                {place.taken && <p className="text-sm text-muted">{t("Quello che indossi ora torna nello stash.", "What you wear now goes back to the stash.")}</p>}
              </>
            )}
            {canLoad && (
              <div className="flex gap-2 *:flex-1">
                {!entry?.isPack && <button type="button" className="btn" disabled={!canChange || loadedIn(children, item.id) >= room} onClick={() => onPick({ parentId: item.id, slot: ROUNDS })}>{t("Carica", "Load")}</button>}
                {rounds.length > 0 && <Action className={entry?.isPack ? "btn" : "btn-quiet"} busy={unload.isPending} busyLabel={t("Tolgo…", "Taking out…")} disabled={!canChange} onClick={() => unload.run({ itemId: item.id }, () => { toast(t("I colpi sono nello stash.", "The rounds are in the stash.")); if (entry?.isPack) onClose(); })}>{entry?.isPack ? t("Apri la scatola", "Open the pack") : t("Togli i colpi", "Unload")}</Action>}
              </div>
            )}
            {canTakeOff && (
              <div className="flex gap-2 *:flex-1">
                <Action busy={move.isPending} busyLabel={t("Tolgo…", "Taking off…")} disabled={isStuck} onClick={() => move.run({ itemId: item.id, parentId: stashId, rotated: false }, () => { toast(t(`Nello stash: ${name}`, `In the stash: ${name}`)); (onUp ?? onClose)(); })}>{t("Togli", "Take off")}</Action>
                {item.parent !== equipmentId || !place ? <button type="button" className="btn-quiet" disabled={isStuck} onClick={() => onPick({ parentId: item.parent, slot: item.slot! })}>{t("Cambia", "Replace")}</button> : null}
              </div>
            )}
            {isBuiltIn && <p className="text-sm text-muted">{reason("built_in")}</p>}
            {failed && <Problem>{explain(failed.error)}</Problem>}
            {isPlaced && (
              <div className="flex gap-2 *:flex-1">
                {isStored && <button type="button" className={main ? "btn-quiet" : "btn"} disabled={isStuck} onClick={() => setPanel("sell")}>{t("Vendi", "Sell")}</button>}
                <button type="button" className="btn-quiet" disabled={isStuck} onClick={() => { carry.pick(item); onClose(); }}>{t("Sposta", "Move")}</button>
                {item.count > 1 && <button type="button" className="btn-quiet" disabled={isStuck} onClick={() => setPanel("split")}>{t("Dividi", "Split")}</button>}
              </div>
            )}
            {item.fixed && <p className="text-sm text-muted">{reason("item_locked")}</p>}
            {!canChange && <p className="text-sm text-muted">{reason("game_open")}</p>}
            {canGive(item, children, isStored) && <button type="button" className="btn-quiet" onClick={() => onTrade(item)}>{t("Regala o scambia", "Gift or trade")}</button>}
            {isWindow && (entry?.grids.length ?? 0) > 0 && <button type="button" className="btn-quiet" onClick={() => onOpen(item)}>{t("Vedi il contenuto", "See the contents")}</button>}
            <div className="grid gap-2">
              <h3 className="mt-2 text-muted">{t("Nel flea", "On the flea")}</h3>
              <div className="flex flex-wrap gap-2 *:flex-auto">
                {fleaSearches(item.tpl).map(({ kind, label }) => <button key={kind} type="button" className="btn-quiet" onClick={() => onFindInFlea(item.tpl, kind)}>{label}</button>)}
              </div>
            </div>
          </div>
        </>
      )}

      {rounds.length > 0 && (
        <section className="grid grid-cols-1 gap-2">
          <h3 className="text-muted">{t("Colpi caricati", "Loaded rounds")}</h3>
          <ul className="divide-y divide-line border-y border-line">
            {rounds.map((child) => (
              <li key={child.id} className="flex min-h-11 items-center gap-3 px-1 py-1.5">
                <Icon item={catalog.byId.get(child.tpl)} className="size-9 shrink-0" />
                <span className="min-w-0 flex-1">{catalog.byId.get(child.tpl)?.name ?? t("Oggetto sconosciuto", "Unknown item")}</span>
                <span className="tabular-nums">{format(child.count)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {!isWindow && (entry?.grids.length ?? 0) > 0 && (
        <section className="grid grid-cols-1 gap-2">
          <h3 className="text-muted">{t("Contenuto", "Contents")}</h3>
          <Pouches item={item} children={children} catalog={catalog} carry={carry} canChange={canChange} onOpen={onOpen} />
        </section>
      )}

      <Parts item={item} children={children} catalog={catalog} carry={carry} canChange={canChange} onOpen={onOpen} onPick={onPick} />
    </div>
  );
}

/** With the names the game gives them */
const fleaSearches = (tpl: string): { kind: FleaSearch; label: string }[] => [
  { kind: "item", label: t("Filtra per oggetto", "Filter by item") },
  { kind: "linked", label: t("Cerca collegati", "Linked search") },
  // Every offer asks for money
  ...(currencyOf(tpl) ? [] : [{ kind: "needed" as const, label: t("Cerca richiesti", "Required search") }]),
];

/** Kinds of items as the game sorts them, from the handbook */
const kindDrawings: Record<string, Drawing> = {
  "5b5f78dc86f77409407a7f8e": "weapon",
  "5b5f71a686f77447ed5636ab": "part",
  "5b47574386f77428ca22b346": "ammo",
  "5b47574386f77428ca22b33f": "gear",
  "5b47574386f77428ca22b344": "meds",
  "5b47574386f77428ca22b340": "food",
  "5b47574386f77428ca22b342": "key",
  "5b47574386f77428ca22b33e": "barter",
  "5b47574386f77428ca22b341": "info",
  "5b47574386f77428ca22b345": "special",
  "5b47574386f77428ca22b343": "map",
  "5b5f78b786f77447ed5636af": "money",
};

/** The kind at the top of the tree each category is in */
function rootsOf(categories: Category[]) {
  const parents = new Map(categories.map((category) => [category.id, category.parent]));
  const climb = (id: string): string => {
    const parent = parents.get(id);
    return parent && parents.has(parent) ? climb(parent) : id;
  };
  return new Map(categories.map(({ id }) => [id, climb(id)]));
}

/** The column of icons beside the stash. Chosen again, the whole stash is lit. */
function Kinds({ kinds, chosen, onChoose }: { kinds: { id: string; name: string }[]; chosen: string; onChoose: (id: string) => void }) {
  return (
    <div role="group" aria-label={t("Tipo di oggetti", "Kind of items")} className="flex shrink-0 gap-1 overflow-x-auto [scrollbar-width:none] lg:sticky lg:top-0 lg:flex-col lg:self-start lg:overflow-visible">
      {kinds.map(({ id, name }) => (
        <button
          key={id}
          type="button"
          title={name}
          aria-label={name}
          aria-pressed={chosen === id}
          onClick={() => onChoose(chosen === id ? "" : id)}
          className="pressable grid size-11 shrink-0 place-items-center border border-line text-muted hover:text-ink aria-pressed:border-brass aria-pressed:bg-raised aria-pressed:text-brass lg:size-9"
        >
          <Glyph name={kindDrawings[id] ?? "other"} className="size-5" />
        </button>
      ))}
    </div>
  );
}

/** A panel of the page, with the title bar of the game */
function Panel({ title, side, isWide, className = "", children }: { title: string; side?: ReactNode; isWide: boolean; className?: string; children: ReactNode }) {
  return (
    <section aria-label={title} className={`flex min-h-0 min-w-0 flex-col lg:border lg:border-line lg:bg-panel ${className}`}>
      <header className="hidden min-h-11 shrink-0 items-center justify-between gap-4 border-b border-line bg-raised px-3 lg:flex">
        <h2 className="font-semibold uppercase">{title}</h2>
        {side}
      </header>
      <div data-scroll={isWide || undefined} className="min-h-0 flex-1 lg:overflow-y-auto lg:p-3 lg:[scrollbar-width:thin]">{children}</div>
    </section>
  );
}

/** Enough columns to be a little wider than tall, however many pouches there are */
function widthOf(grids: { w: number; h: number }[], cell: number) {
  const area = grids.reduce((sum, grid) => sum + grid.w * grid.h, 0);
  const all = grids.reduce((sum, grid) => sum + grid.w, 0);
  const columns = Math.min(all, Math.max(...grids.map((grid) => grid.w), Math.ceil(Math.sqrt(area * 1.8))));
  // Room for the gaps between pouches, the padding and the scroll bar
  return `calc(${columns * cell}rem + ${(grids.length - 1) * 6 + 28}px)`;
}

/** How far down the stash was, for when its section is opened again */
let stashScroll = 0;

function StashBones() {
  // The shapes of a stash, so the page does not change size when the real one comes
  const shapes = [[0, 0, 1, 1], [1, 0, 1, 1], [2, 0, 1, 2], [3, 0, 2, 1], [5, 0, 1, 1], [6, 0, 2, 2], [8, 0, 2, 4], [0, 1, 2, 2], [3, 1, 3, 2], [0, 3, 5, 3], [5, 3, 3, 3], [8, 4, 2, 2]];
  return (
    <div role="status" className="@container w-full max-w-[40rem]">
      <span className="sr-only">{t("Carico lo stash…", "Loading the stash…")}</span>
      <div className="stash-grid relative h-[60dvh] overflow-hidden border-r border-b border-line bg-panel [--cell:10cqw]">
        {shapes.map(([x, y, w, h]) => (
          <div key={`${x}/${y}`} className="absolute p-0.5" style={{ left: `calc(var(--cell) * ${x})`, top: `calc(var(--cell) * ${y})`, width: `calc(var(--cell) * ${w})`, height: `calc(var(--cell) * ${h})` }}>
            <div className="bone size-full" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function StashView(props: {
  catalog: Items;
  canChange: boolean;
  onCompareAmmo: (params: Record<string, string>) => void;
  onFindInFlea: (tpl: string, kind: FleaSearch) => void;
  onTrade: (item: StashItem) => void;
}) {
  const { catalog, canChange, onFindInFlea, onCompareAmmo, onTrade } = props;
  const ammo = useAmmo();
  const knownRounds = useMemo(() => new Set(ammo.data?.rounds.map((round) => round.id)), [ammo.data]);
  const stash = useStash();
  const isWide = useIsWide();
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ item: StashItem; x: number; y: number } | null>(null);
  /** On a phone there is room for one of them */
  const [side, setSide] = useState<"stash" | "gear">("stash");
  const control = useWindows(isWide);
  const { windows } = control;

  const inspect = (item: StashItem) => control.open("inspect", item.id);
  const open = (item: StashItem) => (catalog.byId.get(item.tpl)?.grids.length ? control.open("open", item.id) : inspect(item));
  const pickFor = ({ parentId, slot }: Picking) => control.open("pick", parentId, { slot });
  const showMenu = (item: StashItem, { x, y }: { x: number; y: number }) => {
    setSelectedId(item.id);
    // The release of the button or finger that asked for it would close it at once
    setTimeout(() => setMenu({ item, x, y }));
  };
  const carry = useCarry(catalog, open, showMenu);
  const menuFits = useFits(menu?.item.id ?? null);
  const move = useAct("move");
  const mount = useAct("mount");
  const unload = useAct("unload");
  const unseal = useAct("unseal");

  const gridBox = useRef<HTMLDivElement>(null);
  const [cell, setCell] = useState(64);

  const items = useMemo(() => stash.data && [...stash.data.items, ...stash.data.worn], [stash.data]);
  const children = useMemo<Children>(() => Map.groupBy(items ?? [], (item) => item.parent), [items]);
  const worth = useMemo(() => (stash.data?.items ?? []).reduce((sum, item) => sum + (catalog.byId.get(item.tpl)?.price ?? 0) * item.count, 0), [items, catalog]);
  const roots = useMemo(() => rootsOf(catalog.categories), [catalog]);
  const kindOf = (item: StashItem) => roots.get(catalog.byId.get(item.tpl)?.category ?? "") ?? "";
  const kinds = useMemo(() => {
    const owned = new Set((stash.data?.items ?? []).filter((item) => item.x != null).map(kindOf));
    const order = Object.keys(kindDrawings);
    const place = (id: string) => (order.indexOf(id) + order.length + 1) % (order.length + 1);
    return catalog.categories.filter(({ id }) => owned.has(id)).toSorted((a, b) => place(a.id) - place(b.id));
  }, [items, catalog]);

  // Kept until the next change, so the glow has the time to end
  const [arrived, setArrived] = useState<Set<string>>();
  useEffect(() => {
    if (!items) return;
    const fresh = known ? items.filter((item) => !known!.has(item.id)).map((item) => item.id) : [];
    known = new Set(items.map((item) => item.id));
    if (!fresh.length) return;
    setArrived(new Set(fresh));
    // Something bought or collected may have landed further down
    const element = gridBox.current?.querySelector(fresh.map((id) => `[data-id="${id}"]`).join());
    element?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [items]);

  useLayoutEffect(() => {
    const element = gridBox.current;
    const width = stash.data?.width;
    if (!element || !width) return;
    const observer = new ResizeObserver(() => element.clientWidth && setCell(element.clientWidth / width));
    observer.observe(element);
    const panel = element.closest<HTMLElement>("[data-scroll]");
    if (panel) panel.scrollTop = stashScroll;
    const keep = () => void (stashScroll = panel?.scrollTop ?? 0);
    panel?.addEventListener("scroll", keep, { passive: true });
    return () => {
      observer.disconnect();
      panel?.removeEventListener("scroll", keep);
    };
  }, [stash.data?.width, isWide]);

  const byId = useMemo(() => new Map(items?.map((item) => [item.id, item])), [items]);
  // Sold or used up: its window goes with it. On a phone the sheet leaves by itself, still showing it.
  useEffect(() => {
    if (!items || !isWide || carry.carried) return;
    for (const { key, id } of windows) if (!byId.has(id)) control.close(key);
  }, [items, windows, isWide]);

  const frontWindow = windows.reduce<OpenWindow | undefined>((top, entry) => (!top || entry.z > top.z ? entry : top), undefined);
  useEffect(() => {
    if (!isWide || !frontWindow) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector("dialog[open], [data-menu]:popover-open")) return;
      control.close(frontWindow.key);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [isWide, frontWindow?.key]);
  const lastTop = useLast(frontWindow && byId.has(frontWindow.id) ? { entry: frontWindow, item: byId.get(frontWindow.id)! } : undefined);

  if (stash.isPending) return <div className="mx-auto max-w-[40rem]"><StashBones /></div>;
  if (!stash.data) return <Notice tone="bad">{explain(stash.error)}</Notice>;

  const text = search.trim().toLowerCase();
  const matchesText = (item: StashItem) => {
    const entry = catalog.byId.get(item.tpl);
    return `${entry?.name} ${entry?.shortName}`.toLowerCase().includes(text);
  };
  // A case stays lit when what you look for is inside it. What is mounted on something is not of its own kind.
  const matches = (item: StashItem): boolean =>
    (matchesText(item) && (!kind || (item.x != null && kindOf(item) === kind))) || (children.get(item.id) ?? []).some(matches);
  const isFiltered = Boolean(text || kind);
  const root = children.get(stash.data.stashId) ?? [];
  const found = isFiltered ? root.filter(matches) : null;
  const entryOf = (item?: StashItem) => item && catalog.byId.get(item.tpl);
  const nameOf = (item?: StashItem) => entryOf(item)?.name ?? t("Oggetto sconosciuto", "Unknown item");

  const stored = new Set(stash.data.items.map((item) => item.id));
  const { stashId, equipmentId } = stash.data;
  const shared = { children, catalog, carry, canChange, onOpen: open, onPick: pickFor };

  /** From the menu there is no panel to show a refusal in */
  const act = (request: Promise<ActionResult>, done: string) => void request.then(() => toast(done), (error) => toast(explain(error), { tone: "bad" }));
  const menuEntries = (item: StashItem): MenuEntry[] => {
    const entry = entryOf(item);
    const isPlaced = item.x != null;
    const isOff = !canChange || item.fixed;
    const holder = byId.get(item.parent);
    const isBuiltIn = !isPlaced && (item.parent === equipmentId ? ["Pockets", "Dogtag"].includes(item.slot ?? "") : (entryOf(holder)?.slots.find((slot) => slot.name === item.slot)?.builtIn ?? false));
    const place = wearAt(item, menuFits.data, equipmentId);
    const rounds = loadedIn(children, item.id);
    const magazine = children.get(item.id)?.find((child) => child.slot === "mod_magazine");
    const toStash = (what: StashItem, done: string) => act(move.mutateAsync({ itemId: what.id, parentId: stashId, rotated: false }), done);
    /** The round itself, or the one a magazine holds */
    const round = [item, ...(children.get(item.id) ?? []).filter((child) => child.slot === ROUNDS)].find((one) => knownRounds.has(one.tpl))?.tpl;
    const groups: (MenuEntry | false | undefined)[][] = [
      [
        (entry?.grids.length ?? 0) > 0 && { label: t("Apri", "Open"), run: () => open(item) },
        entry?.isSealed && isPlaced && { label: t("Apri la cassa", "Open the case"), isOff, run: () => act(unseal.mutateAsync({ itemId: item.id }), t("Aperta: il contenuto è nello stash.", "Opened: what was inside is in the stash.")) },
        { label: t("Ispeziona", "Inspect"), run: () => inspect(item) },
      ],
      [
        place && { label: t("Equipaggia", "Equip"), isOff, run: () => act(mount.mutateAsync({ itemId: item.id, parentId: equipmentId, slot: place.slot, replace: true }), t(`Equipaggiato: ${nameOf(item)}`, `Equipped: ${nameOf(item)}`)) },
        roomOf(entry) > 0 && !entry?.isPack && { label: t("Carica colpi", "Load rounds"), isOff: !canChange || rounds >= roomOf(entry), run: () => pickFor({ parentId: item.id, slot: ROUNDS }) },
        rounds > 0 && (isPlaced || !entry?.isPack) && { label: entry?.isPack ? t("Apri la scatola", "Open the pack") : t("Togli i colpi", "Unload"), isOff: !canChange, run: () => act(unload.mutateAsync({ itemId: item.id }), t("I colpi sono nello stash.", "The rounds are in the stash.")) },
        entry?.caliber != null && magazine && { label: t("Togli il caricatore", "Remove the magazine"), isOff, run: () => toStash(magazine, t("Il caricatore è nello stash.", "The magazine is in the stash.")) },
        item.count > 1 && isPlaced && { label: t("Dividi", "Split"), isOff, run: () => control.open("inspect", item.id, { panel: "split" }) },
        item.parent !== stashId && !isBuiltIn && item.slot !== ROUNDS && {
          label: isPlaced ? t("Metti nello stash", "Move to the stash") : t("Togli", "Take off"),
          isOff,
          run: () => toStash(item, t(`Nello stash: ${nameOf(item)}`, `In the stash: ${nameOf(item)}`)),
        },
      ],
      [
        ...fleaSearches(item.tpl).map(({ kind, label }) => ({ label, run: () => onFindInFlea(item.tpl, kind) })),
        round !== undefined && { label: t("Confronta le munizioni", "Compare ammo"), run: () => onCompareAmmo({ colpo: round }) },
        round === undefined && entry?.caliber != null && { label: t("Confronta le munizioni", "Compare ammo"), run: () => onCompareAmmo({ calibro: entry.caliber! }) },
      ],
      [
        isPlaced && stored.has(item.id) && { label: t("Vendi", "Sell"), isOff, run: () => control.open("inspect", item.id, { panel: "sell" }) },
        canGive(item, children, stored.has(item.id)) && { label: t("Regala o scambia", "Gift or trade"), run: () => onTrade(item) },
      ],
    ];
    return groups.flatMap((group, index) => group.filter((entry) => !!entry).map((entry, place) => ({ ...entry, isApart: index > 0 && place === 0 })));
  };

  const picker = (entry: OpenWindow, done: () => void) => (
    <Picker key={entry.key} picking={{ parentId: entry.id, slot: entry.slot! }} byId={byId} children={children} catalog={catalog} canChange={canChange} onDone={done} />
  );
  const details = (entry: OpenWindow, item: StashItem, close: () => void) => {
    const parent = byId.get(item.parent);
    return (
      <Details
        key={`${item.id}/${entry.panel}`}
        item={item}
        children={children}
        catalog={catalog}
        carry={carry}
        canChange={canChange}
        isStored={stored.has(item.id)}
        stashId={stashId}
        equipmentId={equipmentId}
        isWindow={isWide}
        first={entry.panel}
        onUp={!isWide && parent ? () => control.replace(entry.key, "inspect", parent.id) : undefined}
        onOpen={open}
        onPick={pickFor}
        onClose={close}
        onFindInFlea={onFindInFlea}
        onTrade={onTrade}
      />
    );
  };

  const floating = (entry: OpenWindow) => {
    const item = byId.get(entry.id);
    // The character itself has slots to fill, but is not among its things
    if (!item && entry.id !== equipmentId) return null;
    const close = () => control.close(entry.key);
    if (entry.kind === "pick")
      return (
        <FloatingWindow key={entry.key} entry={entry} control={control} title={item ? `${slotName(entry.slot!)}, ${entryOf(item)?.shortName}` : slotName(entry.slot!)} className="w-[25rem]">
          <div className="p-3">{picker(entry, close)}</div>
        </FloatingWindow>
      );
    if (!item) return null;
    if (entry.kind === "inspect")
      return (
        <FloatingWindow key={entry.key} entry={entry} control={control} title={nameOf(item)} className="w-[27rem]">
          <div className="p-4">{details(entry, item, close)}</div>
        </FloatingWindow>
      );
    const inspectLabel = t(`Ispeziona ${nameOf(item)}`, `Inspect ${nameOf(item)}`);
    return (
      <FloatingWindow
        key={entry.key}
        entry={entry}
        control={control}
        title={entryOf(item)?.shortName || nameOf(item)}
        tools={<button type="button" title={t("Ispeziona", "Inspect")} aria-label={inspectLabel} className="pressable grid h-9 w-10 shrink-0 place-items-center text-muted hover:text-ink" onClick={() => inspect(item)}><Glyph name="search" className="size-4.5" /></button>}
      >
        <div className="max-w-full p-2" style={{ width: widthOf(entryOf(item)?.grids ?? [], 3.5) }}>
          <Pouches item={item} children={children} catalog={catalog} carry={carry} canChange={canChange} onOpen={open} cell={3.5} />
        </div>
      </FloatingWindow>
    );
  };

  const itemMenu = menu && !menuFits.isPending && byId.has(menu.item.id) && (
    <ItemMenu key={`${menu.item.id}/${menu.x}/${menu.y}`} title={nameOf(menu.item)} x={menu.x} y={menu.y} entries={menuEntries(byId.get(menu.item.id)!)} onClose={() => setMenu(null)} />
  );
  const isSheetOpen = !isWide && frontWindow !== undefined;
  const carryBar = carry.carried && !carry.carried.held && !isSheetOpen && <CarryBar carry={carry} catalog={catalog} parentId={stashId} />;
  const summary = (
    <p role="status" className="text-sm text-muted">
      {found
        ? found.length === 1 ? t("1 oggetto trovato", "1 item found") : t(`${format(found.length)} oggetti trovati`, `${format(found.length)} items found`)
        : <>{t("Vale ", "Worth ")}<Amount value={worth} />{t(" ₽ di listino", " ₽ at list price")}</>}
    </p>
  );

  const body = <Body {...shared} equipmentId={equipmentId} />;
  const bags = <Bags {...shared} equipmentId={equipmentId} />;
  const stashGrid = (
    <div className="flex flex-col gap-2 lg:flex-row">
      <Kinds kinds={kinds} chosen={kind} onChoose={setKind} />
      <div ref={gridBox} className="min-w-0 flex-1">
        <Grid
          parentId={stashId}
          slot="hideout"
          width={stash.data.width}
          height={stash.data.height}
          items={root}
          catalog={catalog}
          carry={carry}
          canMove={canChange}
          matches={isFiltered ? matches : undefined}
          arrived={arrived}
          onOpen={open}
        />
      </div>
    </div>
  );
  const searchField = <SearchField hotkey label={t("Cerca nello stash", "Search the stash")} className="w-full lg:my-1.5 lg:max-w-64" value={search} onChange={setSearch} />;

  return (
    <Belongings value={{ children, selectedId: isWide ? selectedId : undefined, needsDouble: isWide, onSelect: (item) => setSelectedId(item.id), onMenu: showMenu }}>
      {isWide ? (
        <div className="-mb-8 grid h-[calc(100dvh-6.25rem)] min-h-[32rem] grid-cols-[minmax(20rem,1fr)_minmax(0,43rem)] justify-center gap-3 min-[96rem]:grid-cols-[25rem_minmax(22rem,34rem)_minmax(40rem,46rem)]">
          <Panel title={t("Personaggio", "Character")} isWide className="min-[96rem]:hidden"><div className="grid grid-cols-1 gap-4">{body}{bags}</div></Panel>
          <Panel title={t("Personaggio", "Character")} isWide className="max-[95.99rem]:hidden">{body}</Panel>
          <Panel title={t("Addosso", "Carried")} isWide className="max-[95.99rem]:hidden">{bags}</Panel>
          <Panel title="Stash" isWide side={<><div className="hidden flex-1 justify-end xl:flex">{summary}</div>{searchField}</>}>{stashGrid}</Panel>
        </div>
      ) : (
        <div className="mx-auto grid max-w-[40rem] grid-cols-1 gap-4">
          <Choice label={t("Cosa vedere", "What to see")} hideLabel value={side} options={[{ value: "stash", label: "Stash" }, { value: "gear", label: t("Equipaggiamento", "Gear") }]} onChange={setSide} />
          {carryBar && <div className="sticky top-16 z-20">{carryBar}</div>}
          {side === "gear" ? (
            <div className="enter-fade grid grid-cols-1 gap-5">{body}{bags}</div>
          ) : (
            <div className="enter-fade grid grid-cols-1 gap-3">
              {searchField}
              {summary}
              {stashGrid}
            </div>
          )}
          <p className="text-sm text-pretty text-muted">{t("Tieni premuto un oggetto per trascinarlo, o lascialo subito per il menu.", "Press and hold an item to drag it, or let go at once for the menu.")}</p>
        </div>
      )}

      {isWide && windows.map(floating)}
      {isWide && carryBar && <div className="fixed inset-x-0 bottom-6 z-30 mx-auto w-full max-w-lg px-4">{carryBar}</div>}
      {isSheetOpen && (lastTop || frontWindow.kind === "pick") && (
        <Sheet
          key="sheet"
          title={frontWindow.kind === "pick" ? slotName(frontWindow.slot!) : nameOf(byId.get(frontWindow.id) ?? lastTop?.item)}
          onClose={control.closeAll}
        >
          {(leave) => (
            <>
              {frontWindow.kind === "pick" ? (
                <div className="enter-right grid grid-cols-1 gap-4">
                  {windows.length > 1 && <button type="button" className="btn-quiet flex items-center gap-1.5 justify-self-start pl-2" onClick={() => control.close(frontWindow.key)}><Glyph name="back" />{t("Indietro", "Back")}</button>}
                  {picker(frontWindow, windows.length > 1 ? () => control.close(frontWindow.key) : leave)}
                </div>
              ) : lastTop && (
                details(byId.has(frontWindow.id) ? frontWindow : lastTop.entry, byId.get(frontWindow.id) ?? lastTop.item, leave)
              )}
              {itemMenu}
            </>
          )}
        </Sheet>
      )}
      {!isSheetOpen && itemMenu}
      <Preview carry={carry} catalog={catalog} cell={cell} />
    </Belongings>
  );
}
