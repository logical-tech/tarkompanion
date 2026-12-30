import { PLAN_LIMIT, type PlanStop, type QuestObjective, type RaidExit, type RaidMap } from "../shared/types.ts";
import { t } from "./lang.ts";
import { floorOf } from "./MapMarks.tsx";
import type { QuestSpot } from "./questSpots.ts";

type Point = { x: number; z: number };
export const distance = (one: Point, other: Point) => Math.hypot(one.x - other.x, one.z - other.z);
export const lengthOf = (points: Point[]) => points.reduce((sum, point, index) => (index ? sum + distance(points[index - 1]!, point) : 0), 0);

export const questStopId = (spot: QuestSpot) => `quest:${spot.key}`;
export const exitStopId = (exit: RaidExit) => `exit:${Math.round(exit.x)}/${Math.round(exit.z)}`;

export function questStop(map: RaidMap, spot: QuestSpot): PlanStop {
  const names = [...new Set(spot.objectives.map(({ quest }) => quest ?? t("Storia", "Story")))];
  return {
    id: questStopId(spot),
    kind: "quest",
    name: names.join(", ").slice(0, 200),
    text: spot.objectives.flatMap(({ text }) => text ?? []).join(" · ").slice(0, 300),
    ...spot.exact,
    floor: floorOf(map, spot.exact.y),
    objectives: spot.objectives.map(({ id }) => id).slice(0, 50),
  };
}
export const exitStop = (map: RaidMap, exit: RaidExit): PlanStop => ({ id: exitStopId(exit), kind: "exit", name: exit.name, text: "", x: exit.x, y: exit.y, z: exit.z, floor: floorOf(map, exit.y), objectives: [] });

/** Turns stretches around while that makes the way shorter. The first and the last can be held still. */
function untangle<T extends Point>(way: T[], holdFirst: boolean, holdLast: boolean) {
  const path = [...way];
  const between = (one?: T, other?: T) => (one && other ? distance(one, other) : 0);
  for (let round = 0, isBetter = true; isBetter && round < 50; round++) {
    isBetter = false;
    for (let from = holdFirst ? 1 : 0; from < path.length - 1; from++)
      for (let to = from + 1; to < path.length - (holdLast ? 1 : 0); to++) {
        const before = between(path[from - 1], path[from]) + between(path[to], path[to + 1]);
        const after = between(path[from - 1], path[to]) + between(path[from], path[to + 1]);
        if (after > before - 0.01) continue;
        path.splice(from, to - from + 1, ...path.slice(from, to + 1).reverse());
        isBetter = true;
      }
  }
  return path;
}

/**
 *  A short way through all the stops, in a straight line. It starts from the player, or else from the first stop when that was
 *  put there by hand, and an exit at the end stays at the end.
 */
export function arrange(stops: PlanStop[], me: Point | null): PlanStop[] {
  const last = stops.length > 1 && stops.at(-1)!.kind === "exit" ? stops.at(-1)! : null;
  const middle = last ? stops.slice(0, -1) : stops;
  const isHeld = !me && middle[0]?.kind === "point";
  const starts: Point[] = me ? [me] : isHeld ? [middle[0]!] : middle;

  let best: Point[] = [];
  let shortest = Infinity;
  for (const start of starts) {
    const left = middle.filter((stop) => stop !== start);
    const way: Point[] = [start];
    while (left.length) {
      const here = way.at(-1)!;
      const next = left.reduce((nearest, stop) => (distance(here, stop) < distance(here, nearest) ? stop : nearest));
      left.splice(left.indexOf(next), 1);
      way.push(next);
    }
    if (last) way.push(last);
    const path = untangle(way, me !== null || isHeld, last !== null);
    const length = lengthOf(path);
    if (length < shortest) [best, shortest] = [path, length];
  }
  return best.filter((point): point is PlanStop => point !== me);
}

/** An item lies in one of a few places, so all of them are worth a look. Of many, or of the areas that will do, one is enough. */
const FEW_PLACES = 6;

/** The plan with all the quests of the map in it, in a short order */
export function addQuests(map: RaidMap, stops: PlanStop[], objectives: QuestObjective[], spots: QuestSpot[], me: Point | null): PlanStop[] {
  const taken = new Map(stops.map((stop) => [stop.id, stop]));
  const planned = new Set(stops.flatMap((stop) => stop.objectives));
  const near: Point[] = me ? [me, ...stops] : [...stops];
  const fresh: PlanStop[] = [];
  // Those with no choice first: the others are then chosen close to them
  for (const objective of [...objectives].sort((one, other) => one.points.length - other.points.length)) {
    if (planned.has(objective.id)) continue;
    const options = spots.filter((spot) => spot.objectives.some(({ id }) => id === objective.id));
    const reach = (spot: QuestSpot) => (near.length ? Math.min(...near.map((point) => distance(point, spot.exact))) : 0);
    const chosen = objective.isItem && options.length <= FEW_PLACES ? options : options.length ? [options.reduce((nearest, spot) => (reach(spot) < reach(nearest) ? spot : nearest))] : [];
    for (const spot of chosen) {
      const stop = questStop(map, spot);
      if (taken.has(stop.id)) continue;
      taken.set(stop.id, stop);
      fresh.push(stop);
      near.push(stop);
      for (const id of stop.objectives) if (chosen.length === 1) planned.add(id);
    }
    planned.add(objective.id);
  }
  // The exit stays the last one
  const end = stops.at(-1)?.kind === "exit" ? stops.slice(-1) : [];
  const start = end.length ? stops.slice(0, -1) : stops;
  return arrange([...start, ...fresh.slice(0, PLAN_LIMIT - stops.length), ...end], me);
}
