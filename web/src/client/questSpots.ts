import type { QuestObjective, RaidMap } from "../shared/types.ts";
import type { QuestStyle } from "./MapLayers.tsx";

/** A place on the map, with everything there is to do there. Radius is in metres, and 0 for a precise point. */
export type QuestSpot = { key: string; x: number; y: number; z: number; radius: number; objectives: QuestObjective[] };

/** Always the same two numbers from 0 to 1 for the same place, or the circle would give it away by moving around it */
function scatter(text: string) {
  let hash = 2166136261;
  for (const letter of text) hash = Math.imul(hash ^ letter.charCodeAt(0), 16777619);
  hash = Math.imul(hash ^ (hash >>> 15), 2246822519);
  hash = Math.imul(hash ^ (hash >>> 13), 3266489917);
  hash ^= hash >>> 16;
  return [(hash & 0xffff) / 0xffff, (hash >>> 16) / 0xffff] as const;
}

export function findSpots(map: RaidMap, objectives: QuestObjective[], style: QuestStyle): QuestSpot[] {
  const spots = new Map<string, QuestSpot>();
  for (const objective of objectives)
    for (const { x, y, z } of objective.points) {
      const key = `${Math.round(x / 2)}/${Math.round(y / 2)}/${Math.round(z / 2)}`;
      const known = spots.get(key);
      if (!known) spots.set(key, { key, x, y, z, radius: 0, objectives: [objective] });
      else if (!known.objectives.includes(objective)) known.objectives.push(objective);
    }
  if (style === "exact") return [...spots.values()];

  // Inside a building forty metres would be all of it
  const radius = Math.max(map.sizeX, map.sizeZ) < 300 ? 14 : 45;
  return [...spots.values()].map((spot) => {
    const [turn, far] = scatter(`${map.name}/${spot.key}`);
    const angle = turn * Math.PI * 2;
    // Never quite in the middle, never on the edge
    const distance = radius * (0.25 + 0.55 * far);
    return { ...spot, x: spot.x + Math.cos(angle) * distance, z: spot.z + Math.sin(angle) * distance, radius };
  });
}
