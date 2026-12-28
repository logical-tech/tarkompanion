import { useEffect, useLayoutEffect, useRef } from "react";
import type { StashItem } from "../shared/types.ts";
import type { Items } from "./api.ts";
import { type Carry, sizeOf, takeLetGo } from "./carry.tsx";
import { EASE, isStill } from "./motion.ts";
import { format, formatShort, Icon, tintOf } from "./ui.tsx";
import { t } from "./lang.ts";

const outlines = {
  place: "border-good bg-good/20",
  merge: "border-brass bg-brass/25",
  into: "border-brass bg-brass/25",
  blocked: "border-bad bg-bad/20",
};

export function Grid(props: {
  parentId: string;
  slot: string;
  width: number;
  height: number;
  items: StashItem[];
  catalog: Items;
  carry: Carry;
  /** False while the game is open */
  canMove: boolean;
  matches?: (item: StashItem) => boolean;
  selectedId?: string | null;
  /** Items that came in since the stash was last seen */
  arrived?: Set<string>;
  onOpen: (item: StashItem) => void;
}) {
  const { parentId, slot, width, height, items, catalog, carry, canMove, matches, selectedId, arrived, onOpen } = props;
  const { carried } = carry;
  const list = useRef<HTMLUListElement>(null);
  const target = carry.target?.grid === list.current ? carry.target : null;

  useEffect(() => carry.register(list.current!, { parentId, slot, width, height, items }));

  // Chrome decides whether to scroll at the first movement of the finger, and only a listener that may say no is asked
  useEffect(() => {
    const element = list.current!;
    const hold = (event: Event) => carry.isHeld() && event.preventDefault();
    element.addEventListener("touchmove", hold, { passive: false });
    return () => element.removeEventListener("touchmove", hold);
  }, []);

  // Items slide to a new place instead of jumping, and one let go settles from where it was let go
  const before = useRef(new Map<string, { x: number; y: number; rotated: boolean }>());
  useLayoutEffect(() => {
    const element = list.current!;
    const old = before.current;
    before.current = new Map(items.flatMap((item) => (item.x == null || item.y == null ? [] : [[item.id, { x: item.x, y: item.y, rotated: item.rotated }] as const])));
    if (isStill()) return;
    for (const [id, { x, y, rotated }] of before.current) {
      const was = old.get(id);
      const isNew = old.size > 0 && !was;
      if (!isNew && was?.x === x && was.y === y && was.rotated === rotated) continue;
      const node = element.querySelector<HTMLElement>(`:scope > [data-id="${id}"]`);
      if (!node) continue;
      const dropped = takeLetGo(id);
      if (dropped) {
        const box = node.getBoundingClientRect();
        const [dx, dy] = [dropped.left + dropped.width / 2 - box.left - box.width / 2, dropped.top + dropped.height / 2 - box.top - box.height / 2];
        node.animate([{ translate: `${dx}px ${dy}px`, scale: 1.05, zIndex: 5 }, { translate: "0 0", scale: 1, zIndex: 5 }], { duration: 220, easing: EASE });
      } else if (was && (was.x !== x || was.y !== y)) {
        const cell = element.clientWidth / width;
        node.animate([{ translate: `${(was.x - x) * cell}px ${(was.y - y) * cell}px`, zIndex: 5 }, { translate: "0 0", zIndex: 5 }], { duration: 250, easing: EASE });
      } else if (isNew) node.animate([{ opacity: 0, scale: 0.9 }, {}], { duration: 250, easing: EASE });
    }
  }, [items]);

  const box = (x: number, y: number, w: number, h: number) => ({
    left: `calc(var(--cell) * ${x})`,
    top: `calc(var(--cell) * ${y})`,
    width: `calc(var(--cell) * ${w})`,
    height: `calc(var(--cell) * ${h})`,
  });

  return (
    <div className="@container w-full" style={{ maxWidth: width * 64 }}>
      <ul
        ref={list}
        data-grid={width}
        className={`stash-grid relative border-r border-b border-line bg-panel select-none ${carried ? "cursor-pointer" : ""}`}
        style={{ ["--cell" as string]: `${100 / width}cqw`, height: `calc(var(--cell) * ${height})` }}
        onClick={(event) => carry.tap(event, event.currentTarget)}
        onMouseMove={carry.point}
        onMouseLeave={carry.leave}
      >
        {items.map((item) => {
          if (item.x == null || item.y == null) return null;
          const entry = catalog.byId.get(item.tpl);
          const { w, h } = sizeOf(item);
          const name = entry?.name ?? t("Oggetto sconosciuto", "Unknown item");
          const isCarried = carried?.item.id === item.id;
          const isDim = matches && !matches(item);
          return (
            <li
              key={item.id}
              data-id={item.id}
              className={`absolute p-px transition-opacity duration-150 ${isCarried ? "opacity-30" : isDim ? "opacity-15" : ""} ${arrived?.has(item.id) ? "just-arrived" : ""}`}
              style={box(item.x, item.y, w, h)}
            >
              <button
                type="button"
                title={carried ? undefined : `${name}${entry?.price ? t(`\n${format(entry.price * item.count)} ₽ di listino`, `\n${format(entry.price * item.count)} ₽ list price`) : ""}`}
                aria-label={item.count > 1 ? t(`${name}, ${format(item.count)} pezzi`, `${name}, ${format(item.count)} pieces`) : name}
                aria-pressed={selectedId === undefined ? undefined : selectedId === item.id}
                onPointerDown={(event) => canMove && carry.press(event, item)}
                // On a phone a long press picks the item up, so the menu of the browser must not come too
                onContextMenu={(event) => (event.nativeEvent as PointerEvent).pointerType === "touch" && event.preventDefault()}
                // A click made with the keyboard never follows a drag
                onClick={(event) => !carried && (event.detail === 0 || !carry.isAfterDrag()) && onOpen(item)}
                className={`relative block size-full overflow-hidden border transition-[border-color,filter] duration-150 [-webkit-touch-callout:none] hover:border-brass hover:brightness-125 aria-pressed:border-brass ${isCarried ? "border-dashed border-brass" : "border-line"}`}
                style={{ backgroundColor: tintOf(entry) }}
              >
                <Icon
                  item={entry}
                  large
                  className="absolute top-1/2 left-1/2 max-w-none -translate-1/2"
                  // Pictures are drawn lying down, so a turned item keeps its own size and is spun
                  style={{
                    width: `calc(var(--cell) * ${item.w ?? 1} - 4px)`,
                    height: `calc(var(--cell) * ${item.h ?? 1} - 4px)`,
                    rotate: item.rotated ? "90deg" : undefined,
                  }}
                />
                {item.count > 1 && (
                  <span className="absolute right-0 bottom-0 bg-ground/80 px-0.5 text-[clamp(0.6rem,2.2cqw,0.8rem)] leading-tight tabular-nums">
                    {formatShort(item.count)}
                  </span>
                )}
              </button>
            </li>
          );
        })}
        {target && (
          <li
            aria-hidden
            className={`pointer-events-none absolute border-2 transition-[left,top,width,height,background-color,border-color] duration-100 ease-out ${outlines[target.kind]}`}
            style={box(target.x, target.y, target.w, target.h)}
          />
        )}
      </ul>
    </div>
  );
}
