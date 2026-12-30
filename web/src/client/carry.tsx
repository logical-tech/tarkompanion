import { type MouseEvent, type PointerEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Fit, Stash, StashItem } from "../shared/types.ts";
import { explain, type Items, queryClient, useAct, useFits } from "./api.ts";
import { Glyph } from "./icons.tsx";
import { EASE, isStill } from "./motion.ts";
import { Icon, tintOf, toast } from "./ui.tsx";
import { t } from "./lang.ts";

type Cell = { x: number; y: number };
/** The item being moved. The grab point is the cell of the item under the pointer when it was picked up. */
export type Carried = {
  item: StashItem;
  rotated: boolean;
  grab: Cell;
  /** Held under the pointer, otherwise it waits for a tap on the place */
  held: boolean;
};
/** What a grid shows, for finding the place under the pointer */
export type GridInfo = { parentId: string; slot: string; width: number; height: number; items: StashItem[] };
/** A slot of the character or of an item, with what is in it */
export type SlotInfo = { parentId: string; slot: string; item?: StashItem };
/** Where the item would go if it were let go now. With a fit it is mounted or loaded, on the item under it or in the slot. */
export type Target = Cell & { grid: Element; kind: "place" | "merge" | "into" | "mount" | "blocked"; w: number; h: number; under?: StashItem; fit?: Fit };

export const sizeOf = (item: StashItem, rotated = item.rotated) => {
  const [w, h] = [item.w ?? 1, item.h ?? 1];
  return rotated ? { w: h, h: w } : { w, h };
};

const covers = (item: StashItem, cell: Cell) => {
  if (item.x == null || item.y == null) return false;
  const { w, h } = sizeOf(item);
  return cell.x >= item.x && cell.x < item.x + w && cell.y >= item.y && cell.y < item.y + h;
};

/** Best place that covers the cell pointed at, so a tap anywhere near a gap is enough */
function findPlace(carried: Carried, cell: Cell, { items, width, height }: GridInfo) {
  const { w, h } = sizeOf(carried.item, carried.rotated);
  const others = items.filter((other) => other.id !== carried.item.id && other.x != null);
  const isFree = (x: number, y: number) =>
    x >= 0 &&
    y >= 0 &&
    x + w <= width &&
    y + h <= height &&
    !others.some((other) => {
      const size = sizeOf(other);
      return x < other.x! + size.w && other.x! < x + w && y < other.y! + size.h && other.y! < y + h;
    });

  const wanted = { x: cell.x - Math.min(carried.grab.x, w - 1), y: cell.y - Math.min(carried.grab.y, h - 1) };
  const places: Cell[] = [];
  for (let dx = 0; dx < w; dx++) for (let dy = 0; dy < h; dy++) places.push({ x: cell.x - dx, y: cell.y - dy });
  const distance = (place: Cell) => Math.abs(place.x - wanted.x) + Math.abs(place.y - wanted.y);
  return { wanted, place: places.toSorted((a, b) => distance(a) - distance(b)).find((place) => isFree(place.x, place.y)) };
}

/** Change items on the page at once. The server has the last word when it answers. */
const patch = (change: (item: StashItem) => StashItem | null) => {
  void queryClient.cancelQueries({ queryKey: ["stash"] });
  queryClient.setQueryData<Stash>(["stash"], (stash) => {
    const apply = (items: StashItem[]) => items.flatMap((item) => change(item) ?? []);
    return stash && { ...stash, items: apply(stash.items), worn: apply(stash.worn) };
  });
};

/** Where on the screen an item was let go, so it can settle into its cell from there */
let letGo: { id: string; box: DOMRect } | null = null;
export function takeLetGo(id: string) {
  if (letGo?.id !== id) return null;
  const { box } = letGo;
  letGo = null;
  return box;
}

const LONG_PRESS = 320;

/** OnHold is for a finger that rests on an item and leaves without moving it */
export function useCarry(catalog: Items, onOpen: (item: StashItem) => void, onHold?: (item: StashItem, at: Cell) => void) {
  const [carried, setCarried] = useState<Carried | null>(null);
  const [target, setTarget] = useState<Target | null>(null);
  const [problem, setProblem] = useState("");
  const move = useAct("move");
  const merge = useAct("merge");
  const mount = useAct("mount");
  const load = useAct("load");
  const fits = useFits(carried?.item.id ?? null).data;

  const grids = useRef(new Map<Element, GridInfo>());
  const slots = useRef(new Map<Element, SlotInfo>());
  const preview = useRef<HTMLDivElement>(null);
  const pointer = useRef<Cell>({ x: 0, y: 0 });
  /** The listeners outlive the render that added them, so they read the state from here */
  const now = useRef({ carried, target, fits });
  now.current = { carried, target, fits };
  const wasHeld = useRef(false);
  const endPress = useRef<() => void>(() => {});

  const cellOf = (grid: Element, at: Cell) => {
    const info = grids.current.get(grid)!;
    const box = grid.getBoundingClientRect();
    const cell = box.width / info.width;
    return {
      x: Math.min(info.width - 1, Math.max(0, Math.floor((at.x - box.left) / cell))),
      y: Math.min(info.height - 1, Math.max(0, Math.floor((at.y - box.top) / cell))),
    };
  };

  const aim = (grid: Element, cell: Cell, moving: Carried): Target => {
    const info = grids.current.get(grid)!;
    const size = sizeOf(moving.item, moving.rotated);
    const under = info.items.find((item) => item.id !== moving.item.id && covers(item, cell));
    if (under) {
      const entry = catalog.byId.get(under.tpl);
      const on = { grid, under, x: under.x!, y: under.y!, ...sizeOf(under) };
      if (under.tpl === moving.item.tpl && (entry?.stack ?? 1) > 1) return { ...on, kind: "merge" };
      // Rounds go in a magazine, a part goes on the weapon under it
      const fit = now.current.fits?.find((fit) => fit.parent === under.id && !fit.taken);
      if (fit) return { ...on, kind: "into", fit };
      if (entry?.grids.length) return { ...on, kind: "into" };
    }
    const { wanted, place } = findPlace(moving, cell, info);
    return { grid, kind: place ? "place" : "blocked", ...(place ?? wanted), ...size };
  };

  const aimSlot = (element: Element, moving: Carried): Target => {
    const { parentId, slot, item } = slots.current.get(element)!;
    const known = now.current.fits;
    const fit = known?.find((fit) => fit.parent === parentId && fit.slot === slot);
    // Rounds dropped on a loaded slot go in the magazine that is there
    const inside = item && known?.find((fit) => fit.parent === item.id && !fit.taken);
    const isOwn = item?.id === moving.item.id;
    return { grid: element, x: 0, y: 0, w: 1, h: 1, ...(!isOwn && (inside || fit || !known) ? { kind: "mount", fit: inside ?? fit ?? { parent: parentId, slot, taken: item !== undefined } } : { kind: "blocked" }) };
  };

  const isSame = (a: Target | null, b: Target | null) =>
    a === b || (a && b && a.grid === b.grid && a.kind === b.kind && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h && a.fit?.slot === b.fit?.slot);
  const aimAt = (at: Cell, moving = now.current.carried) => {
    if (!moving) return;
    // A window hides what is behind it from the pointer too
    const over = document.elementsFromPoint(at.x, at.y).find((element) => grids.current.has(element) || slots.current.has(element) || element.matches("[data-window]"));
    const next = !over || over.matches("[data-window]") ? null : slots.current.has(over) ? aimSlot(over, moving) : aim(over, cellOf(over, at), moving);
    if (isSame(now.current.target, next)) return;
    // Letting go may come before the page is drawn again
    now.current.target = next;
    setTarget(next);
  };

  const cancel = () => {
    endPress.current();
    setCarried(null);
    setTarget(null);
    setProblem("");
  };
  const pick = (item: StashItem) => {
    setProblem("");
    setTarget(null);
    setCarried({ item, rotated: item.rotated, grab: { x: 0, y: 0 }, held: false });
  };
  const rotate = () => {
    const moving = now.current.carried;
    if (!moving) return;
    const next = { ...moving, rotated: !moving.rotated, grab: { x: moving.grab.y, y: moving.grab.x } };
    now.current.carried = next;
    setCarried(next);
    if (moving.held) aimAt(pointer.current, next);
    else setTarget(null);
  };

  /** Shown as done at once, and put back if the server says no */
  const send = (item: StashItem, change: Partial<StashItem>, request: () => Promise<unknown>, other?: StashItem) => {
    patch((entry) => (entry.id === item.id ? { ...entry, ...change } : entry));
    request().catch((error) => {
      patch((entry) => (entry.id === item.id ? item : other && entry.id === other.id ? other : entry));
      toast(explain(error), { tone: "bad" });
    });
  };
  const placeFirstFree = (parentId: string, moving = now.current.carried) => {
    if (!moving) return;
    const { item, rotated } = moving;
    cancel();
    // Which place it gets is for the server to say. Until then it is nowhere.
    send(item, { parent: `to ${parentId}` }, () => move.mutateAsync({ itemId: item.id, parentId, rotated }));
  };

  /** Into a slot or a magazine. What was in the slot goes back to the stash. */
  const fitInto = (item: StashItem, { parent, slot }: Fit) => {
    cancel();
    if (slot === "cartridges") return void load.mutateAsync({ itemId: item.id, intoId: parent }).catch((error) => toast(explain(error), { tone: "bad" }));
    const request = () => mount.mutateAsync({ itemId: item.id, parentId: parent, slot, replace: true });
    const { items = [], worn = [] } = queryClient.getQueryData<Stash>(["stash"]) ?? {};
    const old = [...items, ...worn].find((entry) => entry.parent === parent && entry.slot === slot);
    if (old) patch((entry) => (entry.id === old.id ? { ...entry, parent: "to stash" } : entry));
    // Of a stack only one goes in, and the server says what is left
    send(item, item.count > 1 ? {} : { parent, slot, x: null, y: null, rotated: false }, request, old);
  };

  const drop = (to: Target | null) => {
    const moving = now.current.carried;
    if (!moving || !to) return cancel();
    const { item, rotated, held } = moving;
    if (to.kind === "blocked") {
      const isOnSlot = slots.current.has(to.grid) && slots.current.get(to.grid)!.item?.id !== item.id;
      const text = isOnSlot ? t("Qui non si può mettere.", "It cannot go here.") : t("Qui non ci sta.", "It does not fit here.");
      if (!held) return setProblem(text);
      cancel();
      return isOnSlot ? toast(text, { tone: "bad" }) : undefined;
    }
    if (to.fit) return fitInto(item, to.fit);
    const info = grids.current.get(to.grid)!;
    // Let go on a case, it goes in. Tapped, the case opens to choose where.
    if (to.kind === "into") return held ? placeFirstFree(to.under!.id) : onOpen(to.under!);
    if (to.kind === "merge") {
      const under = to.under!;
      const moved = Math.min(item.count, (catalog.byId.get(under.tpl)?.stack ?? 1) - under.count);
      cancel();
      if (moved <= 0) return toast(t("Questo mucchio è già pieno.", "This stack is already full."), { tone: "bad" });
      patch((entry) => (entry.id === under.id ? { ...entry, count: entry.count + moved } : entry));
      return send(
        item,
        moved === item.count ? { parent: `to ${under.id}` } : { count: item.count - moved },
        () => merge.mutateAsync({ itemId: item.id, withId: under.id }),
        under,
      );
    }
    const box = preview.current?.getBoundingClientRect();
    cancel();
    if (item.parent === info.parentId && item.slot === info.slot && item.x === to.x && item.y === to.y && item.rotated === rotated) return;
    letGo = held && box ? { id: item.id, box } : null;
    send(item, { parent: info.parentId, slot: info.slot, x: to.x, y: to.y, rotated }, () =>
      move.mutateAsync({ itemId: item.id, parentId: info.parentId, slot: info.slot, x: to.x, y: to.y, rotated }),
    );
  };

  const place = () => {
    const { x, y } = pointer.current;
    if (preview.current) preview.current.style.transform = `translate(${x}px, ${y}px)`;
  };

  /** A press on an item may become a drag: a mouse has to move, a finger has to rest on it, or the page could not be scrolled */
  const press = (event: PointerEvent, item: StashItem) => {
    wasHeld.current = false;
    if (event.button !== 0 || item.fixed || now.current.carried) return;
    const grid = event.currentTarget.closest("[data-grid]");
    const id = event.pointerId;
    const isTouch = event.pointerType === "touch";
    const from = { x: event.clientX, y: event.clientY };
    pointer.current = from;
    const cell = grid ? cellOf(grid, from) : null;
    let isHeld = false;
    let isMoved = false;
    let frame = 0;

    const start = () => {
      isHeld = wasHeld.current = true;
      if (isTouch) navigator.vibrate?.(12);
      const moving = { item, rotated: item.rotated, grab: cell ? { x: cell.x - item.x!, y: cell.y - item.y! } : { x: 0, y: 0 }, held: true };
      now.current.carried = moving;
      setProblem("");
      setCarried(moving);
      aimAt(pointer.current, moving);
      const scroll = () => {
        const { x, y } = pointer.current;
        const near = 72;
        // The panel beside the stash scrolls by itself when the pointer is near its ends
        const panel = document.querySelector("dialog[open] [data-scroll]") ?? document.elementsFromPoint(x, y).find((element) => element.matches("[data-scroll]"));
        const box = panel?.getBoundingClientRect();
        const [top, bottom] = [Math.max(0, box?.top ?? 0), Math.min(innerHeight, box?.bottom ?? innerHeight)];
        const by = y < top + near ? y - top - near : y > bottom - near ? y - bottom + near : 0;
        if (by) {
          (panel ?? document.scrollingElement)?.scrollBy(0, by / 5);
          aimAt(pointer.current);
        }
        frame = requestAnimationFrame(scroll);
      };
      frame = requestAnimationFrame(scroll);
    };
    const timer = isTouch ? setTimeout(start, LONG_PRESS) : undefined;

    const onMove = (moved: globalThis.PointerEvent) => {
      if (moved.pointerId !== id) return;
      pointer.current = { x: moved.clientX, y: moved.clientY };
      const distance = Math.hypot(moved.clientX - from.x, moved.clientY - from.y);
      if (!isHeld) {
        if (isTouch ? distance > 10 : distance < 5) return isTouch ? stop() : undefined;
        if (isTouch) return;
        start();
      }
      isMoved ||= distance > 10;
      place();
      aimAt(pointer.current);
    };
    const onUp = (up: globalThis.PointerEvent) => {
      if (up.pointerId !== id) return;
      stop();
      if (!isHeld) return;
      if (isTouch && !isMoved && onHold) {
        cancel();
        onHold(item, pointer.current);
      } else drop(now.current.target);
      // Long enough for the click that comes with it
      setTimeout(() => (wasHeld.current = false), 50);
    };
    const onCancel = (gone: globalThis.PointerEvent) => {
      if (gone.pointerId !== id) return;
      stop();
      wasHeld.current = false;
      if (isHeld) cancel();
    };
    const stop = () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      removeEventListener("pointermove", onMove);
      removeEventListener("pointerup", onUp);
      removeEventListener("pointercancel", onCancel);
      endPress.current = () => {};
    };
    endPress.current = stop;
    addEventListener("pointermove", onMove);
    addEventListener("pointerup", onUp);
    addEventListener("pointercancel", onCancel);
  };

  /** While an item waits for its place, the grid under the mouse shows where it would go */
  const point = (event: MouseEvent) => {
    if (now.current.carried && !now.current.carried.held) aimAt({ x: event.clientX, y: event.clientY });
  };
  const tap = (event: MouseEvent, grid: Element) => {
    const moving = now.current.carried;
    if (!moving || moving.held) return;
    // A click made with the keyboard has no position, so go by the item that has the focus
    const id = event.detail === 0 ? (event.target as Element).closest<HTMLElement>("li")?.dataset.id : undefined;
    const focused = grids.current.get(grid)?.items.find((item) => item.id === id);
    drop(aim(grid, focused ? { x: focused.x!, y: focused.y! } : cellOf(grid, { x: event.clientX, y: event.clientY }), moving));
  };

  const tapSlot = (element: Element) => {
    const moving = now.current.carried;
    if (moving && !moving.held && slots.current.has(element)) drop(aimSlot(element, moving));
  };

  const active = carried !== null;
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === "r") rotate();
      if (event.key !== "Escape") return;
      event.preventDefault();
      cancel();
    };
    // A finger holding an item must not scroll the page. The grids hold it too, see Grid.
    const onSelect = (event: Event) => event.preventDefault();
    addEventListener("keydown", onKey, true);
    addEventListener("selectstart", onSelect);
    return () => {
      removeEventListener("keydown", onKey, true);
      removeEventListener("selectstart", onSelect);
    };
  }, [active]);
  useEffect(() => () => endPress.current(), []);

  const register = useMemo(
    () => (grid: Element, info: GridInfo) => {
      grids.current.set(grid, info);
      return () => void grids.current.delete(grid);
    },
    [],
  );
  const registerSlot = useMemo(
    () => (element: Element, info: SlotInfo) => {
      slots.current.set(element, info);
      return () => void slots.current.delete(element);
    },
    [],
  );
  const leave = () => !now.current.carried?.held && setTarget(null);

  return {
    carried, target, fits, problem, preview, pick, cancel, rotate, placeFirstFree, press, point, tap, tapSlot, leave, register, registerSlot, place,
    /** The click that follows a drag is not a click */
    isAfterDrag: () => wasHeld.current,
    isHeld: () => now.current.carried?.held ?? false,
  };
}

export type Carry = ReturnType<typeof useCarry>;

/** The item under the pointer, above everything else on the page */
export function Preview({ carry, catalog, cell }: { carry: Carry; catalog: Items; cell: number }) {
  const { carried, target, preview } = carry;
  const box = useRef<HTMLDivElement>(null);
  const isHeld = carried?.held ?? false;

  useLayoutEffect(() => {
    if (!isHeld) return;
    box.current?.showPopover();
    carry.place();
    if (!isStill()) preview.current?.firstElementChild?.animate([{ scale: 1 / 1.05, boxShadow: "0 0 0 rgb(0 0 0 / 0)" }, {}], { duration: 180, easing: EASE });
  }, [isHeld]);

  if (!carried?.held) return null;
  const { item, rotated, grab } = carried;
  const size = sizeOf(item, rotated);
  // The grid of an open case may have cells of another size
  const side = target && target.kind !== "mount" && target.grid.matches("[data-grid]") ? target.grid.getBoundingClientRect().width / Number((target.grid as HTMLElement).dataset.grid) : cell;
  const entry = catalog.byId.get(item.tpl);
  const tone = target?.kind === "blocked" ? "border-bad" : "border-brass";
  return (
    <div ref={box} popover="manual" className="pointer-events-none fixed inset-0 m-0 size-full max-h-none max-w-none overflow-visible bg-transparent">
      <div ref={preview} className="absolute top-0 left-0">
        <div
          className={`absolute border shadow-xl shadow-black/60 transition-[width,height,left,top,border-color] duration-150 ${tone}`}
          style={{
            scale: 1.05,
            width: size.w * side,
            height: size.h * side,
            left: -(Math.min(grab.x, size.w - 1) + 0.5) * side,
            top: -(Math.min(grab.y, size.h - 1) + 0.5) * side,
            backgroundColor: tintOf(entry),
          }}
        >
          <Icon
            item={entry}
            look={item.look}
            large
            className="absolute top-1/2 left-1/2 max-w-none -translate-1/2 transition-[rotate] duration-150"
            style={{ width: (item.w ?? 1) * side - 4, height: (item.h ?? 1) * side - 4, rotate: rotated ? "90deg" : "0deg" }}
          />
        </div>
      </div>
      <p className="enter absolute inset-x-0 bottom-6 mx-auto hidden w-fit gap-4 rounded-sm border border-line bg-raised px-3 py-2 text-sm text-ink pointer-fine:flex">
        {item.w !== item.h && <span><kbd className="font-semibold text-brass">R</kbd>{t(" ruota", " rotates")}</span>}
        <span><kbd className="font-semibold text-brass">Esc</kbd>{t(" annulla", " cancels")}</span>
      </p>
    </div>
  );
}

/** Shown while an item waits for its place, on the page and in an open container */
export function CarryBar({ carry, catalog, parentId }: { carry: Carry; catalog: Items; parentId: string }) {
  const { carried } = carry;
  if (!carried || carried.held) return null;
  const turns = carried.item.w !== carried.item.h;
  const entry = catalog.byId.get(carried.item.tpl);
  return (
    <div className="enter grid gap-3 rounded-sm border border-brass bg-raised p-3 shadow-lg shadow-black/50">
      <div className="flex items-center gap-3">
        <span className="grid size-11 shrink-0 place-items-center border border-line" style={{ backgroundColor: tintOf(entry) }}>
          <Icon item={entry} look={carried.item.look} className={`size-full transition-[rotate] duration-150 ${carried.rotated ? "rotate-90" : ""}`} />
        </span>
        <p className="min-w-0 text-pretty">
          {t("Tocca dove mettere ", "Tap where to put ")}<strong>{entry?.shortName || t("l'oggetto", "the item")}</strong>
          <span className="text-muted">{t(": una cella libera, un contenitore, un mucchio uguale o un posto segnato in verde.", ": a free cell, a container, a matching stack or a slot marked in green.")}</span>
        </p>
      </div>
      {carry.problem && <p key={carry.problem} role="alert" className="enter-shake text-bad">{carry.problem}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn" onClick={() => carry.placeFirstFree(parentId)}>{t("Primo posto libero", "First free spot")}</button>
        {turns && <button type="button" className="btn-quiet flex items-center gap-2" onClick={carry.rotate}><Glyph name="rotate" />{t("Ruota", "Rotate")}</button>}
        <button type="button" className="btn-quiet" onClick={carry.cancel}>{t("Annulla", "Cancel")}</button>
      </div>
    </div>
  );
}
