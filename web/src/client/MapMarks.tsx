import { memo, useState } from "react";
import type { RaidExit, RaidMap } from "../shared/types.ts";
import { colors } from "./MapLayers.tsx";
import type { Spot } from "./mapCamera.ts";
import type { QuestSpot } from "./questSpots.ts";
import { type Place, places } from "./places.ts";
import { t } from "./lang.ts";

/** A point set by hand. It stays in this browser. */
export type Waypoint = { id: string; name: string; x: number; z: number; floor: number };

/** Where a point of the world is on the page. Without a height it is on top of what is there. */
export type Project = (point: { x: number; z: number }, height: number | null) => Spot;

type Point = { x: number; y: number; z: number };
export const countFloors = (map: RaidMap) => (map.inside ? map.inside.changes.length + 2 : (map.changes?.length ?? 0) + 1);
const areaOf = (map: RaidMap, { x, z }: { x: number; z: number }) => map.inside?.areas.find(([minX, minZ, maxX, maxZ]) => x >= minX! && x <= maxX! && z >= minZ! && z <= maxZ!);

/** The floor a place of the world is on. Around a building it is always the first, however high. */
export function floorOf(map: RaidMap, point: Point) {
  const count = (changes: number[]) => changes.filter((change) => point.y >= change).length;
  if (!map.inside) return count(map.changes ?? []);
  const area = areaOf(map, point);
  return area ? Math.min(1 + count(map.inside.changes), area[4]!) : 0;
}

/** The same for who walks about: at the turn of the stairs, or on a doorstep, the floor stays the one it was */
export function floorNear(map: RaidMap, point: Point, last: number | null) {
  const floor = floorOf(map, point);
  if (last === null || floor === last) return floor;
  const [x, y, z] = [point.x, point.y, point.z];
  const around = [{ x, y: y - 0.4, z }, { x, y: y + 0.4, z }, ...(map.inside ? [{ x: x - 1.5, y, z }, { x: x + 1.5, y, z }, { x, y, z: z - 1.5 }, { x, y, z: z + 1.5 }] : [])];
  return around.some((near) => floorOf(map, near) === last) ? last : floor;
}

/** Where a point chosen on a floor of a building belongs: outside of it there is only the open */
export function floorUnder(map: RaidMap, floor: number, point: { x: number; z: number }) {
  return map.inside ? Math.min(floor, areaOf(map, point)?.[4] ?? 0) : floor;
}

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
/** Where a name goes, next to the sign it belongs to */
type Side = "right" | "left" | "below" | "above";
const around: Side[] = ["right", "left", "below", "above"];
/** Pixels a place without a sign may move up or down to find room */
const shifts = [0, 24, -24, 40, -40];

/** Pixels from a point to the middle of its sign, when the map stands up: over what is around, with a stem down to the ground */
export const LIFT = 36;
/** Half a sign, and half a plate with a name */
const SIGN = 17;
const PLATE = 13;
const letters = document.createElement("canvas").getContext("2d");
const widths = new Map<string, number>();
/** Pixels a name takes with its plate */
function widthOf(name: string) {
  let width = widths.get(name);
  if (width === undefined) {
    if (letters) letters.font = `600 15px ${getComputedStyle(document.body).fontFamily}`;
    width = (letters?.measureText(name).width ?? name.length * 8) + 14;
    widths.set(name, width);
  }
  return width;
}

/** Dark under every name, so it can be read on snow as on asphalt */
export const plate = "rounded-[3px] border border-white/20 bg-[rgb(12_14_10/0.86)] px-1.5 py-0.5 text-[0.9375rem] leading-tight font-semibold whitespace-nowrap shadow-[0_1px_4px_rgb(0_0_0/0.6)]";
const sides: Record<Side, string> = {
  right: "left-full top-1/2 -translate-y-1/2 -ml-1",
  left: "right-full top-1/2 -translate-y-1/2 -mr-1",
  below: "top-full left-1/2 -translate-x-1/2 -mt-1",
  above: "bottom-full left-1/2 -translate-x-1/2 -mb-1",
};

/** What to call a spot in a few words */
function titleOf({ objectives }: QuestSpot) {
  const [first] = objectives;
  const name = first?.quest ?? first?.text ?? t("Storia", "Story");
  const short = name.length > 28 ? `${name.slice(0, 27).trimEnd()}…` : name;
  return objectives.length > 1 ? `${short} +${objectives.length - 1}` : short;
}

/** From the sign down to the ground it stands on */
function Stem({ color }: { color: string }) {
  return (
    <span aria-hidden className="absolute top-1/2 left-1/2 -z-10" style={{ height: LIFT, color }}>
      <span className="absolute top-0 -left-[2.5px] h-full w-[5px] rounded-full bg-black/80" />
      <span className="absolute top-0 -left-px h-full w-[2px] bg-current" />
      <span className="absolute -bottom-1 -left-1 size-2 rounded-full border border-black bg-current" />
    </span>
  );
}

/** Names of the places, exits, quests and own points. Every sign is shown, a name that finds no room waits for a closer view. */
export const Marks = memo(function Marks(props: {
  map: RaidMap;
  floor: number;
  /** Height of the player, only for places one above the other on a map without floors. Null shows them all. */
  level: number | null;
  project: Project;
  /** Pixels for each metre, and how much shorter it gets going up the page when the map is seen from the side */
  metre: number;
  flat: number;
  /** The map stands up, and signs with it */
  isStanding: boolean;
  /** Where the window ends, for names that would be cut. Null while the map is larger than that and moves under it. */
  windowLeft: number | null;
  windowRight: number | null;
  exits: RaidExit[];
  waypoints: Waypoint[];
  spots: QuestSpot[];
  /** Key of the one that is being read about */
  chosenSpot: string | null;
  onWaypoint: (id: string) => void;
  onSpot: (key: string) => void;
  /** While a route is being drawn exits can be chosen too, and what is in it stands out. Holds the ids of its stops. */
  isPlanning: boolean;
  planned: ReadonlySet<string>;
  onExit: (exit: RaidExit) => void;
}) {
  const { map, floor, level, project, metre, flat, isStanding, windowLeft, windowRight, exits, waypoints, spots, chosenSpot, onWaypoint, onSpot, isPlanning, planned, onExit } = props;
  const lift = isStanding ? LIFT : 0;
  const at = (point: { x: number; z: number }, height: number | null = null) => {
    const { left, top } = project(point, height);
    return { left, top };
  };

  const taken: Area[] = [];
  const cover = (left: number, top: number, half: number, down = half) => taken.push({ left: left - half, right: left + half, top: top - down, bottom: top + down });
  /** Takes the room for a plate, when there is */
  const claim = (width: number, left: number, top: number) => {
    const area = { left: left - width / 2, right: left + width / 2, top: top - PLATE, bottom: top + PLATE };
    if (!taken.every((other) => area.right < other.left || area.left > other.right || area.bottom < other.top || area.top > other.bottom)) return false;
    taken.push(area);
    return true;
  };
  const fits = (from: number, to: number) => (windowLeft === null || from >= windowLeft) && (windowRight === null || to <= windowRight);
  /** The first side with room for a name, counted from the middle of its sign. Null when there is none. */
  const seat = (name: string, left: number, top: number): Side | null => {
    const width = widthOf(name);
    const spots = around.map((side) => ({
      side,
      left: side === "right" ? left + SIGN + 1 + width / 2 : side === "left" ? left - SIGN - 1 - width / 2 : left,
      top: side === "below" ? top + SIGN + 1 + PLATE : side === "above" ? top - SIGN - 1 - PLATE : top,
    }));
    const isWhole = (spot: (typeof spots)[number]) => fits(spot.left - width / 2, spot.left + width / 2);
    // Half a name is better than none
    return [...spots.filter(isWhole), ...spots.filter((spot) => !isWhole(spot))].find((spot) => claim(width, spot.left, spot.top))?.side ?? null;
  };

  // First all the signs, then their names, and those of the places where there is still room
  const signedExits = exits.map((exit) => ({ exit, spot: at(exit, exit.y), isHere: floorOf(map, exit) === floor }));
  const signedSpots = spots.map((spot) => ({ ...spot, spot: at(spot, spot.y), title: titleOf(spot), isHere: floorOf(map, spot) === floor }));
  const signedWaypoints = waypoints.map((waypoint) => ({ ...waypoint, spot: at(waypoint) }));
  for (const { spot } of [...signedExits, ...signedSpots]) {
    cover(spot.left, spot.top - lift, SIGN);
    if (isStanding) taken.push({ left: spot.left - 4, right: spot.left + 4, top: spot.top - lift, bottom: spot.top + 5 });
  }
  for (const { spot } of signedWaypoints) cover(spot.left, spot.top - 19, 14, 19);
  const shownExits = signedExits.map((one) => ({ ...one, side: seat(one.exit.name, one.spot.left, one.spot.top - lift) }));
  const shownWaypoints = signedWaypoints.map((one) => ({ ...one, side: one.name ? seat(one.name, one.spot.left, one.spot.top - 19) : null }));
  const shownSpots = [...signedSpots]
    .sort((one, other) => Number(other.key === chosenSpot) - Number(one.key === chosenSpot))
    .map((one) => ({ ...one, side: seat(one.title, one.spot.left, one.spot.top - lift) ?? (one.key === chosenSpot ? ("right" as const) : null) }));

  const changes = map.changes ?? [];
  const low = changes[floor - 1] ?? -Infinity;
  const high = changes[floor] ?? Infinity;
  const isOnFloor = ({ x, z, from = -Infinity, to = Infinity, isLarge }: Place) => {
    if (map.inside) {
      if (from === -Infinity && to === Infinity) return true;
      const own = floorOf(map, { x, y: (Math.max(from, -1000) + Math.min(to, 1000)) / 2, z });
      // From the sky only the largest shops are told, each has a roof of its own
      return floor === 0 ? own === 0 || isLarge === true : own === floor;
    }
    return changes.length ? from < high && to > low : level === null || (level >= from && level < to);
  };
  const shownPlaces = (places[map.name] ?? [])
    .filter(isOnFloor)
    .map((one) => ({ ...one, spot: at(one) }))
    .flatMap((one) => {
      const width = widthOf(one.name);
      // One at the edge of the window moves in as far as it takes
      const inside = Math.min(windowRight === null ? Infinity : windowRight - width / 2 - 2, Math.max(windowLeft === null ? -Infinity : windowLeft + width / 2 + 2, one.spot.left));
      const left = Math.abs(inside - one.spot.left) < width / 2 ? inside : one.spot.left;
      const shift = shifts.find((down) => claim(width, left, one.spot.top + down));
      return shift === undefined ? [] : { ...one, spot: { left, top: one.spot.top + shift } };
    });

  const nameTag = (side: Side | null, name: string) => side && <span className={`absolute ${sides[side]} ${plate}`}>{name}</span>;

  return (
    <>
      {shownSpots.map(({ key, radius, spot, isHere }) =>
        radius > 0 ? (
          <span
            key={key}
            aria-hidden
            className={`enter-fade pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-dashed transition-[opacity,background-color] duration-150 ${isHere ? "" : "opacity-45"}`}
            style={{ ...spot, width: radius * 2 * metre, height: radius * 2 * metre * flat, borderColor: colors.quests, backgroundColor: `color-mix(in srgb, ${colors.quests}, transparent ${key === chosenSpot ? 65 : 80}%)` }}
          />
        ) : null,
      )}
      {shownPlaces.map(({ name, x, z, spot }) => (
        <span key={`${name}${x}/${z}`} className={`pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 text-white ${plate}`} style={spot}>
          {name}
        </span>
      ))}
      {shownExits.map(({ exit, isHere, spot, side }) => {
        const { name, x, z, ready } = exit;
        const isPlanned = planned.has(`exit:${Math.round(x)}/${Math.round(z)}`);
        const color = ready ? colors.exit : colors.exitClosed;
        return (
          <button
            key={`${name}${x}/${z}`}
            type="button"
            disabled={!isPlanning}
            aria-label={t(`Uscita ${name}${ready ? "" : " (ha una condizione)"}`, `Extract ${name}${ready ? "" : " (has a condition)"}`)}
            aria-pressed={isPlanning ? isPlanned : undefined}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => onExit(exit)}
            className={`absolute isolate grid size-11 -translate-x-1/2 -translate-y-1/2 place-items-center disabled:pointer-events-none ${isHere ? "" : "opacity-65"}`}
            style={{ left: spot.left, top: spot.top - lift, color }}
          >
            {isStanding && <Stem color={color} />}
            {/* A door one walks out of. What asks for something first has a mark. */}
            <svg viewBox="0 0 34 34" className="size-[34px] drop-shadow-[0_1px_3px_rgb(0_0_0/0.8)]" aria-hidden>
              <rect x="2" y="2" width="30" height="30" rx="6" fill="#fff" />
              <rect x="3.500" y="3.500" width="27" height="27" rx="4.500" fill="#0c0e0a" />
              <rect x="5" y="5" width="24" height="24" rx="3" fill="currentColor" />
              {ready ? (
                <path d="M15 10h-4.500v14H15 M14.500 17h10 M20.500 12.500l4.500 4.500-4.500 4.500" fill="none" stroke="#0c0e0a" strokeWidth="2.800" strokeLinecap="round" strokeLinejoin="round" />
              ) : (
                <path d="M17 9.500v9 M17 24v.2" fill="none" stroke="#0c0e0a" strokeWidth="3.800" strokeLinecap="round" />
              )}
            </svg>
            {nameTag(side, name)}
          </button>
        );
      })}
      {shownSpots.map(({ key, title, objectives, radius, spot, isHere, side }) => {
        const isChosen = isPlanning ? planned.has(`quest:${key}`) : key === chosenSpot;
        return (
          <button
            key={key}
            type="button"
            aria-label={radius > 0 ? t(`Quest, area circa: ${title}`, `Quest, rough area: ${title}`) : `Quest: ${title}`}
            aria-pressed={isChosen}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => onSpot(key)}
            className={`enter-fade absolute isolate grid size-11 -translate-x-1/2 -translate-y-1/2 place-items-center ${isChosen ? "z-[1]" : isHere ? "" : "opacity-65"}`}
            style={{ left: spot.left, top: spot.top - lift, color: colors.quests }}
          >
            {isStanding && <Stem color={colors.quests} />}
            <svg viewBox="0 0 34 34" className={`size-[34px] drop-shadow-[0_1px_3px_rgb(0_0_0/0.8)] transition-transform duration-150 motion-reduce:transition-none ${isChosen ? "scale-125" : ""}`} aria-hidden>
              <circle cx="17" cy="17" r="15" fill="#fff" />
              <circle cx="17" cy="17" r="13.500" fill="#0c0e0a" />
              <circle cx="17" cy="17" r="12" fill="currentColor" />
              {/* A box to pick up, a flag to reach */}
              <path d={objectives.every((objective) => objective.isItem) ? "M10.500 13.500l6.500-3 6.500 3v7.500l-6.500 3-6.500-3z M10.500 13.500l6.500 3 6.500-3 M17 16.500v7.500" : "M13 25V10h9.500l-2.300 4 2.300 4H13"} fill="none" stroke="#1c0f26" strokeWidth="2.300" strokeLinejoin="round" strokeLinecap="round" />
            </svg>
            {nameTag(side, title)}
          </button>
        );
      })}
      {shownWaypoints.map(({ id, name, floor: own, spot, side }) => (
        <button
          key={id}
          type="button"
          aria-label={t(`Punto ${name}`, `Point ${name}`)}
          // The map underneath would take the press as the start of a drag
          onPointerDown={(event) => event.stopPropagation()}
          onClick={() => onWaypoint(id)}
          className={`absolute grid size-11 -translate-x-1/2 -translate-y-1/2 place-items-center ${own === floor ? "" : "opacity-65"}`}
          style={{ left: spot.left, top: spot.top - 19, color: colors.points }}
        >
          <svg viewBox="0 0 30 40" className="h-10 w-[30px] drop-shadow-[0_1px_3px_rgb(0_0_0/0.8)]" aria-hidden>
            <path d="M15 39C15 39 28.500 24 28.500 14.500A13.500 13.500 0 0 0 1.500 14.500C1.500 24 15 39 15 39Z" fill="#fff" />
            <path d="M15 36.500C15 36.500 27 23 27 14.500A12 12 0 0 0 3 14.500C3 23 15 36.500 15 36.500Z" fill="#0c0e0a" />
            <path d="M15 34C15 34 25.500 22 25.500 14.500A10.500 10.500 0 0 0 4.500 14.500C4.500 22 15 34 15 34Z" fill="currentColor" />
            <circle cx="15" cy="14.500" r="4.500" fill="#0c0e0a" />
          </svg>
          {nameTag(side, name)}
        </button>
      ))}
    </>
  );
});
