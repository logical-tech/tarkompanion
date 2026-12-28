import { memo, useState } from "react";
import type { RaidExit, RaidMap } from "../shared/types.ts";
import { places } from "./places.ts";
import { t } from "./lang.ts";

/** A point set by hand. It stays in this browser. */
export type Waypoint = { id: string; name: string; x: number; z: number; floor: number };

export const floorOf = (map: RaidMap, height: number) => (map.changes ?? []).filter((change) => height >= change).length;

/** From the axes of the world to the picture, which has north at the top */
export function place(map: RaidMap, point: { x: number; z: number }) {
  const x = (point.x - map.minX) / map.sizeX;
  const z = (point.z - map.minZ) / map.sizeZ;
  if (map.turn === 1) return { x: 1 - z, y: 1 - x };
  if (map.turn === 2) return { x: 1 - x, y: z };
  if (map.turn === 3) return { x: z, y: x };
  return { x, y: 1 - z };
}

/** The other way round */
export function unplace(map: RaidMap, point: { x: number; y: number }) {
  let [x, z] = [point.x, 1 - point.y];
  if (map.turn === 1) [x, z] = [1 - point.y, 1 - point.x];
  if (map.turn === 2) [x, z] = [1 - point.x, point.y];
  if (map.turn === 3) [x, z] = [point.y, point.x];
  return { x: map.minX + x * map.sizeX, z: map.minZ + z * map.sizeZ };
}

export function useWaypoints(name: string) {
  const key = `waypoints:${name}`;
  const [waypoints, setWaypoints] = useState<Waypoint[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? "[]");
    } catch {
      return [];
    }
  });
  const save = (next: Waypoint[]) => {
    setWaypoints(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // Private browsing: they last until the page is closed
    }
  };
  return [waypoints, save] as const;
}

type Area = { left: number; right: number; top: number; bottom: number };
const outline = "[text-shadow:0_0_3px_#000,0_0_3px_#000,0_0_5px_#000]";

/** Names of the places, exits and own points. Names that would cover each other wait for a closer view. */
export const Marks = memo(function Marks(props: {
  map: RaidMap;
  floor: number;
  /** Height of the player, only for places one above the other on a map without floors */
  level: number;
  width: number;
  height: number;
  exits: RaidExit[];
  waypoints: Waypoint[];
  onWaypoint: (id: string) => void;
}) {
  const { map, floor, level, width, height, exits, waypoints, onWaypoint } = props;
  const changes = map.changes ?? [];
  const at = (point: { x: number; z: number }) => {
    const spot = place(map, point);
    return { left: spot.x * width, top: spot.y * height };
  };

  const taken: Area[] = [];
  const claim = (left: number, right: number, top: number, bottom: number) => {
    const isFree = taken.every((area) => right < area.left || left > area.right || bottom < area.top || top > area.bottom);
    if (isFree) taken.push({ left, right, top, bottom });
    return isFree;
  };

  const shownExits = exits.map((exit) => {
    const spot = at(exit);
    claim(spot.left - 9, spot.left + 14 + exit.name.length * 7, spot.top - 9, spot.top + 9);
    return { ...exit, spot, isHere: floorOf(map, exit.y) === floor };
  });
  const shownWaypoints = waypoints.map((waypoint) => {
    const spot = at(waypoint);
    claim(spot.left - 9, spot.left + 14 + waypoint.name.length * 7, spot.top - 22, spot.top + 2);
    return { ...waypoint, spot };
  });

  const low = changes[floor - 1] ?? -Infinity;
  const high = changes[floor] ?? Infinity;
  const shownPlaces = (places[map.name] ?? [])
    .filter(({ from = -Infinity, to = Infinity }) => (changes.length ? from < high && to > low : level >= from && level < to))
    .map((spot) => ({ ...spot, spot: at(spot) }))
    .filter(({ name, spot }) => {
      const half = (name.length * 6.5) / 2 + 3;
      return claim(spot.left - half, spot.left + half, spot.top - 8, spot.top + 8);
    });

  return (
    <>
      {shownPlaces.map(({ name, x, z, spot }) => (
        <span key={`${name}${x}/${z}`} className={`pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 text-xs font-semibold whitespace-nowrap text-white ${outline}`} style={spot}>
          {name}
        </span>
      ))}
      {shownExits.map(({ name, x, z, ready, isHere, spot }) => (
        <span
          key={`${name}${x}/${z}`}
          className={`pointer-events-none absolute flex -translate-y-1/2 items-center gap-1 text-[0.8rem] font-semibold whitespace-nowrap ${outline} ${ready ? "text-[#8ff06a]" : "text-[#ffb35c]"} ${isHere ? "" : "opacity-55"}`}
          style={{ ...spot, marginLeft: -8 }}
        >
          <svg viewBox="0 0 16 16" className="size-4 shrink-0" aria-hidden>
            <path d="M8 1 L15 8 L8 15 L1 8 Z" fill="currentColor" stroke="#000" strokeWidth="1.5" />
          </svg>
          <span className="sr-only">{t("Uscita ", "Extract ")}</span>
          {name}
          {!ready && <span className="sr-only">{t(" (ha una condizione)", " (has a condition)")}</span>}
        </span>
      ))}
      {shownWaypoints.map(({ id, name, floor: own, spot }) => (
        <button
          key={id}
          type="button"
          aria-label={t(`Punto ${name}`, `Point ${name}`)}
          // The map underneath would take the press as the start of a drag
          onPointerDown={(event) => event.stopPropagation()}
          onClick={() => onWaypoint(id)}
          className={`absolute flex -translate-y-full items-center gap-0.5 py-1 text-[0.8rem] font-semibold whitespace-nowrap text-[#7fd4ff] ${outline} ${own === floor ? "" : "opacity-55"}`}
          style={{ ...spot, marginLeft: -10, marginTop: 4 }}
        >
          <svg viewBox="0 0 20 20" className="size-5 shrink-0" aria-hidden>
            <path d="M10 19 C10 19 16 12 16 7.5 A6 6 0 0 0 4 7.5 C4 12 10 19 10 19 Z" fill="currentColor" stroke="#000" strokeWidth="1.5" />
          </svg>
          {name}
        </button>
      ))}
    </>
  );
});
