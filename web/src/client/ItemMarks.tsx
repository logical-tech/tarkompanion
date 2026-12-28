import { createContext, type MouseEvent, useContext } from "react";
import type { Carry } from "./carry.tsx";
import type { CatalogItem, StashItem } from "../shared/types.ts";
import type { Items } from "./api.ts";
import { nameOfCaliber } from "./calibers.ts";
import { Glyph } from "./icons.tsx";
import { describeCondition, formatShort } from "./ui.tsx";

export type Children = Map<string, StashItem[]>;
/** Where loaded rounds are kept in a magazine */
export const ROUNDS = "cartridges";

/** What every cell of the page needs to know, wherever it is drawn */
export const Belongings = createContext<{
  children: Children;
  selectedId?: string | null;
  /** With a mouse one click selects and two open, as in the game */
  needsDouble?: boolean;
  onSelect?: (item: StashItem) => void;
  onMenu?: (item: StashItem, at: { x: number; y: number }) => void;
}>({ children: new Map() });

/** What a click and the right button do on an item, the same in grids and slots */
export function useItemMouse(carry: Carry, canMove: boolean, onOpen: (item: StashItem) => void) {
  const { needsDouble, onSelect, onMenu } = useContext(Belongings);
  return {
    click: (event: MouseEvent, item: StashItem) => {
      // A click made with the keyboard never follows a drag, and counts no clicks
      if (event.detail !== 0 && carry.isAfterDrag()) return;
      if (needsDouble && event.detail === 1 && (event.nativeEvent as PointerEvent).pointerType === "mouse") onSelect?.(item);
      else onOpen(item);
    },
    menu: (event: MouseEvent, item: StashItem) => {
      event.preventDefault();
      // A finger that can pick the item up gets the menu when it leaves, see useCarry
      const isLifting = (event.nativeEvent as PointerEvent).pointerType === "touch" && canMove && !item.fixed;
      if (isLifting || carry.carried) return;
      onSelect?.(item);
      onMenu?.(item, { x: event.clientX, y: event.clientY });
    },
  };
}

const sum = (items: StashItem[]) => items.reduce((total, item) => total + item.count, 0);
export const loadedIn = (children: Children, id: string) => sum((children.get(id) ?? []).filter((child) => child.slot === ROUNDS || child.slot?.startsWith("camora")));

/** How many rounds fit. Cylinders of revolvers may only list their chambers. */
export const roomOf = (entry?: CatalogItem) => entry?.rounds || (entry?.slots.filter((slot) => slot.name.startsWith("camora")).length ?? 0);

/** Rounds in a magazine, or in the magazine and the chamber of a weapon: 30/30, 30+1/30 */
export function describeRounds(item: StashItem, entry: CatalogItem | undefined, children: Children, catalog: Items) {
  if (!entry) return null;
  if (roomOf(entry)) return `${loadedIn(children, item.id)}/${roomOf(entry)}`;
  if (!entry.caliber) return null;
  const inside = children.get(item.id) ?? [];
  const chambers = entry.slots.filter((slot) => slot.name.startsWith("patron_in_weapon"));
  const chambered = sum(inside.filter((child) => child.slot?.startsWith("patron_in_weapon")));
  // Double-barrelled guns and the like have chambers only
  if (!entry.slots.some((slot) => slot.name === "mod_magazine")) return `${chambered}/${chambers.length}`;
  const magazine = inside.find((child) => child.slot === "mod_magazine");
  const room = magazine ? roomOf(catalog.byId.get(magazine.tpl)) : 0;
  return `${magazine ? loadedIn(children, magazine.id) : 0}${chambered ? `+${chambered}` : ""}/${room}`;
}

/** What the game writes on an item: its name, and how much is left of it */
export function ItemMarks({ item, entry, catalog }: { item: StashItem; entry?: CatalogItem; catalog: Items }) {
  const { children } = useContext(Belongings);
  const rounds = describeRounds(item, entry, children, catalog);
  const value = item.count > 1 ? formatShort(item.count) : (rounds ?? describeCondition(item.condition));
  const isEmpty = rounds !== null && /^0\/[1-9]/.test(rounds);
  return (
    <span aria-hidden className="@container pointer-events-none absolute inset-0">
      <span className="absolute inset-0 text-[0.62rem] leading-tight [text-shadow:0_1px_2px_#000,0_0_3px_#000] @min-[2.9rem]:text-xs">
        <span className="absolute inset-x-0.5 top-0 hidden overflow-hidden text-right whitespace-nowrap @min-[2.2rem]:block">{entry?.shortName}</span>
        {entry?.caliber && <span className="absolute bottom-0 left-1 hidden @min-[6rem]:block">{nameOfCaliber(entry.caliber)}</span>}
        <span className="absolute right-0 bottom-0 flex items-center gap-0.5 px-0.5">
          {item.fixed && <Glyph name="lock" className="size-3 text-brass" />}
          {item.fir && <Glyph name="found" className="hidden size-3 @min-[3.4rem]:block" />}
          {value && <span className={`tabular-nums ${isEmpty ? "text-bad" : ""}`}>{value}</span>}
        </span>
      </span>
    </span>
  );
}

const outlines: Record<string, string> = {
  earpiece: "M10 27v-4a14 14 0 0 1 28 0v4 M7 26h7v13H7z M34 26h7v13h-7z",
  headwear: "M8 30c0-12 6-19 16-19s16 7 16 19z M6 30h36v4H6z",
  facecover: "M14 10c3-4 17-4 20 0 3 5 3 17 0 23-3 6-6 8-10 8s-7-2-10-8c-3-6-3-18 0-23z M17 20h5 M26 20h5 M20 32h8",
  armband: "M8 18l30-4 2 14-30 5z M17 17l2 14 M29 15l2 14",
  armorvest: "M15 8l4 4h10l4-4 5 4-2 10 2 18H10l2-18-2-10z M18 20h12v12H18z",
  eyewear: "M6 18h36v8c0 4-3 6-7 6-6 0-7-5-11-5s-5 5-11 5c-4 0-7-2-7-6z",
  holster: "M6 14h34v8H26l-2 4h-5l-4 13H7l3-17H6z",
  scabbard: "M4 25c7-5 15-7 24-7v9H12z M28 14v17 M28 19h16v7H28z",
  tacticalvest: "M15 7l2 10 M33 7l-2 10 M9 17h30v23H9z M9 26h30 M19 26v14 M29 26v14",
  backpack: "M17 11c0-6 14-6 14 0 M12 13c2-3 22-3 24 0l2 27H10z M15 26h18v10H15z M12 20h24",
  securedcontainer: "M6 16h36v24H6z M18 16v-5h12v5 M6 25h36 M21 22h6v6h-6z",
};
const rifle = "M4 14h28l4-4h38v4h40v4H78v4H63l4 14h-9l-5-12h-9l-4 10h-7l3-12-14 2-18 6z";

/** The shape of what goes in an empty slot */
export function SlotShape({ slot, className = "" }: { slot: string; className?: string }) {
  const isLong = slot.endsWith("PrimaryWeapon");
  const drawing = isLong ? rifle : outlines[slot.toLowerCase()];
  return drawing ? (
    <svg viewBox={isLong ? "0 0 120 44" : "0 0 48 48"} aria-hidden className={className} fill="currentColor" fillOpacity="0.25" stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round" strokeLinecap="round">
      <path d={drawing} />
    </svg>
  ) : null;
}
