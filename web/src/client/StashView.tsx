import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { StashItem } from "../shared/types.ts";
import { explain, type Items, reason, useAct, useStash } from "./api.ts";
import { type Carry, CarryBar, Preview, useCarry } from "./carry.tsx";
import { Grid } from "./Grid.tsx";
import { Glyph } from "./icons.tsx";
import { useIsWide, useLast } from "./motion.ts";
import { Sell } from "./Sell.tsx";
import { Action, Amount, currencyOf, describeCondition, format, Icon, Notice, NumberField, Portrait, Problem, SearchField, Sheet, toast } from "./ui.tsx";
import { t } from "./lang.ts";

type Children = Map<string, StashItem[]>;

/** Items seen so far. Whatever comes later is pointed out, also when it came while another section was open. */
let known: Set<string> | null = null;
export const rememberStash = (items: StashItem[]) => void (known ??= new Set(items.map((item) => item.id)));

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
  /** Where to go back to, for something inside something else */
  onUp?: () => void;
  onOpen: (item: StashItem) => void;
  onClose: () => void;
  onFindInFlea: (tpl: string) => void;
  onTrade: (item: StashItem) => void;
}) {
  const { item, children, catalog, carry, canChange, onUp, onOpen, onClose, onFindInFlea, onTrade } = props;
  const [panel, setPanel] = useState<"info" | "sell" | "split" | null>(null);
  const entry = catalog.byId.get(item.tpl);
  const inside = children.get(item.id) ?? [];
  const loose = inside.filter((child) => child.x == null);
  const condition = describeCondition(item.condition);
  const facts = [
    [t("Quantità", "Quantity"), format(item.count)],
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

  const isStuck = !canChange || item.fixed;
  // A mounted part has no place of its own: it follows what it is mounted on
  const isPlaced = item.x != null;
  const canTrade = isPlaced && !item.fixed && currencyOf(item.tpl) !== "₽" && !inside.some((child) => child.x != null);
  return (
    <div key="info" className={`grid grid-cols-1 gap-5 ${panel === "info" ? "enter-left" : ""}`}>
      {carry.carried && !carry.carried.held ? (
        <CarryBar carry={carry} catalog={catalog} parentId={item.id} />
      ) : (
        <>
          {onUp && <button type="button" className="btn-quiet flex items-center gap-1.5 justify-self-start pl-2" onClick={onUp}><Glyph name="back" />{t("Torna al contenitore", "Back to the container")}</button>}
          <Portrait item={entry} />
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
            {facts.map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="text-muted">{label}</dt>
                <dd className="text-right tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
          <div className="grid gap-2">
            {isPlaced && (
              <div className="flex gap-2 *:flex-1">
                <button type="button" className="btn" disabled={isStuck} onClick={() => setPanel("sell")}>{t("Vendi", "Sell")}</button>
                <button type="button" className="btn-quiet" disabled={isStuck} onClick={() => { carry.pick(item); onClose(); }}>{t("Sposta", "Move")}</button>
                {item.count > 1 && <button type="button" className="btn-quiet" disabled={isStuck} onClick={() => setPanel("split")}>{t("Dividi", "Split")}</button>}
              </div>
            )}
            {item.fixed && <p className="text-sm text-muted">{reason("item_locked")}</p>}
            {!canChange && <p className="text-sm text-muted">{reason("game_open")}</p>}
            {canTrade && <button type="button" className="btn-quiet" onClick={() => onTrade(item)}>{t("Regala o scambia", "Gift or trade")}</button>}
            <button type="button" className="btn-quiet" onClick={() => onFindInFlea(item.tpl)}>{t("Vedi offerte nel flea", "See flea offers")}</button>
          </div>
        </>
      )}

      {entry?.grids.map((grid) => (
        <section key={grid.name} className="grid gap-2">
          <h3 className="text-muted">{t("Contenuto", "Contents")}</h3>
          <Grid
            parentId={item.id}
            slot={grid.name}
            width={grid.w}
            height={grid.h}
            items={inside.filter((child) => child.slot === grid.name)}
            catalog={catalog}
            carry={carry}
            canMove={canChange}
            onOpen={onOpen}
          />
        </section>
      ))}

      {loose.length > 0 && (
        <section className="grid grid-cols-1 gap-2">
          <h3 className="text-muted">{t("Parti montate", "Mounted parts")}</h3>
          <ul className="divide-y divide-line border-y border-line">
            {loose.map((child) => (
              <li key={child.id}>
                <button type="button" onClick={() => onOpen(child)} className="flex min-h-11 w-full items-center gap-3 px-1 py-1.5 text-left transition-colors duration-150 hover:bg-raised">
                  <Icon item={catalog.byId.get(child.tpl)} className="size-9 shrink-0" />
                  <span className="min-w-0 flex-1 truncate">{catalog.byId.get(child.tpl)?.name ?? t("Oggetto sconosciuto", "Unknown item")}</span>
                  {child.count > 1 && <span className="tabular-nums">{format(child.count)}</span>}
                  <Glyph name="next" className="size-4 text-muted" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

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
  onFindInFlea: (tpl: string) => void;
  onTrade: (item: StashItem) => void;
}) {
  const { catalog, canChange, onFindInFlea, onTrade } = props;
  const stash = useStash();
  const isWide = useIsWide();
  const [search, setSearch] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const open = (item: StashItem) => setOpenId(item.id);
  const carry = useCarry(catalog, open);
  const gridBox = useRef<HTMLDivElement>(null);
  const [cell, setCell] = useState(64);

  const items = stash.data?.items;
  const children = useMemo<Children>(() => Map.groupBy(items ?? [], (item) => item.parent), [items]);
  const worth = useMemo(() => (items ?? []).reduce((sum, item) => sum + (catalog.byId.get(item.tpl)?.price ?? 0) * item.count, 0), [items, catalog]);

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
    const observer = new ResizeObserver(() => setCell(element.clientWidth / width));
    observer.observe(element);
    return () => observer.disconnect();
  }, [stash.data?.width]);

  const byId = useMemo(() => new Map(items?.map((item) => [item.id, item])), [items]);
  const opened = openId ? byId.get(openId) : undefined;
  // Sold or moved away while it was open: the panel still needs something to show on its way out
  const lastOpened = useLast(opened);

  if (stash.isPending) return <div className="mx-auto grid max-w-[66rem] gap-4 lg:grid-cols-[minmax(0,40rem)_minmax(0,1fr)]"><StashBones /></div>;
  if (!stash.data) return <Notice tone="bad">{explain(stash.error)}</Notice>;

  const text = search.trim().toLowerCase();
  const matchesText = (item: StashItem): boolean => {
    const entry = catalog.byId.get(item.tpl);
    // A case stays lit when what you look for is inside it
    return `${entry?.name} ${entry?.shortName}`.toLowerCase().includes(text) || (children.get(item.id) ?? []).some(matchesText);
  };
  const root = children.get(stash.data.stashId) ?? [];
  const found = text ? root.filter(matchesText) : null;
  const nameOf = (item: StashItem) => catalog.byId.get(item.tpl)?.name ?? t("Oggetto sconosciuto", "Unknown item");

  const details = (item: StashItem, close: () => void) => {
    const parent = byId.get(item.parent);
    return (
      <Details
        key={item.id}
        item={item}
        children={children}
        catalog={catalog}
        carry={carry}
        canChange={canChange}
        onUp={parent && (() => setOpenId(parent.id))}
        onOpen={open}
        onClose={close}
        onFindInFlea={onFindInFlea}
        onTrade={onTrade}
      />
    );
  };

  return (
    <div className="mx-auto grid max-w-[66rem] grid-cols-1 items-start gap-x-6 gap-y-4 lg:grid-cols-[minmax(0,40rem)_minmax(0,1fr)]">
      <div className="mx-auto grid w-full max-w-[40rem] grid-cols-1 gap-3">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
          <SearchField hotkey label={t("Cerca nello stash", "Search the stash")} className="w-full sm:w-72" value={search} onChange={setSearch} />
          <p role="status" className="text-sm text-muted">
            {found
              ? found.length === 1 ? t("1 oggetto trovato", "1 item found") : t(`${format(found.length)} oggetti trovati`, `${format(found.length)} items found`)
              : <>{t("Vale ", "Worth ")}<Amount value={worth} />{t(" ₽ di listino", " ₽ at list price")}</>}
          </p>
        </div>
        {carry.carried && !carry.carried.held && !opened && (
          <div className="sticky top-2 z-20 lg:top-18">
            <CarryBar carry={carry} catalog={catalog} parentId={stash.data.stashId} />
          </div>
        )}
        <div ref={gridBox}>
          <Grid
            parentId={stash.data.stashId}
            slot="hideout"
            width={stash.data.width}
            height={stash.data.height}
            items={root}
            catalog={catalog}
            carry={carry}
            canMove={canChange}
            matches={text ? matchesText : undefined}
            selectedId={isWide ? openId : undefined}
            arrived={arrived}
            onOpen={(item) => (isWide && item.id === openId ? setOpenId(null) : open(item))}
          />
        </div>
        <p className="text-sm text-muted pointer-fine:hidden">{t("Tieni premuto un oggetto per trascinarlo.", "Press and hold an item to drag it.")}</p>
      </div>

      {isWide ? (
        <aside aria-label={t("Oggetto scelto", "Selected item")} className="sticky top-20 max-h-[calc(100dvh-6rem)] overflow-y-auto border border-line bg-panel [scrollbar-width:thin]">
          {opened ? (
            <div key={opened.id} className="enter-fade p-4">
              <div className="mb-3 flex items-start justify-between gap-3">
                <h2 className="pt-1.5 text-xl leading-tight font-semibold text-balance">{nameOf(opened)}</h2>
                <button type="button" className="btn-bare -mt-1 -mr-2" aria-label={t("Chiudi", "Close")} onClick={() => setOpenId(null)}><Glyph name="close" /></button>
              </div>
              {details(opened, () => setOpenId(null))}
            </div>
          ) : (
            <div className="enter-fade grid gap-4 p-6 text-muted">
              <p className="text-pretty text-ink">{t("Scegli un oggetto per venderlo, dividerlo o scambiarlo.", "Pick an item to sell, split or trade it.")}</p>
              <ul className="grid gap-2 text-sm">
                <li>{t("Trascina per spostare, anche dentro un contenitore.", "Drag to move, into a container too.")}</li>
                <li><kbd className="font-semibold text-brass">R</kbd>{t(" ruota mentre trascini, ", " rotates while dragging, ")}<kbd className="font-semibold text-brass">Esc</kbd>{t(" annulla.", " cancels.")}</li>
                <li><kbd className="font-semibold text-brass">/</kbd>{t(" porta alla ricerca.", " goes to the search.")}</li>
              </ul>
            </div>
          )}
        </aside>
      ) : (
        openId && lastOpened && (
          <Sheet title={nameOf(lastOpened)} onClose={() => setOpenId(null)}>
            {(close) => details(lastOpened, close)}
          </Sheet>
        )
      )}
      <Preview carry={carry} catalog={catalog} cell={cell} />
    </div>
  );
}
