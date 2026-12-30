import type { QuestObjective, RaidMap } from "../shared/types.ts";
import type { QuestStyle } from "./MapLayers.tsx";

type Point = { x: number; y: number; z: number };
/**
 *  A place on the map, with everything there is to do there. Radius is in metres, and 0 for a precise point: otherwise x, y and
 *  z are the middle of the circle, and exact is what it hides.
 */
export type QuestSpot = Point & { key: string; radius: number; exact: Point; objectives: QuestObjective[] };

/** Always the same two numbers from 0 to 1 for the same place, or the circle would give it away by moving around it */
function scatter(text: string) {
  let hash = 2166136261;
  for (const letter of text) hash = Math.imul(hash ^ letter.charCodeAt(0), 16777619);
  hash = Math.imul(hash ^ (hash >>> 15), 2246822519);
  hash = Math.imul(hash ^ (hash >>> 13), 3266489917);
  hash ^= hash >>> 16;
  return [(hash & 0xffff) / 0xffff, (hash >>> 16) / 0xffff] as const;
}

const keyOf = ({ x, y, z }: Point) => `${Math.round(x / 2)}/${Math.round(y / 2)}/${Math.round(z / 2)}`;
/** Inside a building forty metres would be all of it */
const radiusOf = (map: RaidMap) => (Math.max(map.sizeX, map.sizeZ) < 300 ? 14 : 45);

/** The middle of the circle a place is hidden in */
export function blur<T extends Point>(map: RaidMap, point: T): T {
  const [turn, far] = scatter(`${map.name}/${keyOf(point)}`);
  const angle = turn * Math.PI * 2;
  // Never quite in the middle, never on the edge
  const distance = radiusOf(map) * (0.25 + 0.55 * far);
  return { ...point, x: point.x + Math.cos(angle) * distance, z: point.z + Math.sin(angle) * distance };
}

export function findSpots(map: RaidMap, objectives: QuestObjective[], style: QuestStyle): QuestSpot[] {
  const spots = new Map<string, QuestSpot>();
  for (const objective of objectives)
    for (const { x, y, z } of objective.points) {
      const key = keyOf({ x, y, z });
      const known = spots.get(key);
      if (!known) spots.set(key, { key, x, y, z, radius: 0, exact: { x, y, z }, objectives: [objective] });
      else if (!known.objectives.includes(objective)) known.objectives.push(objective);
    }
  if (style === "exact") return [...spots.values()];
  return [...spots.values()].map((spot) => ({ ...blur(map, spot), radius: radiusOf(map) }));
}
