import { and, eq } from "drizzle-orm";
import { PLAN_LIMIT, type PlanStop } from "../shared/types.ts";
import { db } from "./db.ts";
import { plan } from "./schema.ts";

export const isPlace = (name: string) => /^[a-z0-9_]{1,40}$/.test(name);

export const readPlan = (userId: string, place: string): PlanStop[] =>
  db.select().from(plan).where(and(eq(plan.userId, userId), eq(plan.place, place))).get()?.stops ?? [];

const isText = (value: unknown, longest: number): value is string => typeof value === "string" && value.length <= longest;

/** Null when it is not a plan */
function parseStops(value: unknown): PlanStop[] | null {
  if (!Array.isArray(value) || value.length > PLAN_LIMIT) return null;
  const stops: PlanStop[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") return null;
    const { id, kind, name, text, x, y, z, floor, objectives } = entry as Record<string, unknown>;
    if (!isText(id, 80) || !isText(name, 200) || !isText(text, 1000) || (kind !== "quest" && kind !== "exit" && kind !== "point")) return null;
    if (![x, y, z].every(Number.isFinite) || !Number.isInteger(floor)) return null;
    if (!Array.isArray(objectives) || objectives.length > 50 || !objectives.every((objective) => isText(objective, 60))) return null;
    stops.push({ id, kind, name, text, x: x as number, y: y as number, z: z as number, floor: floor as number, objectives });
  }
  return new Set(stops.map((stop) => stop.id)).size === stops.length ? stops : null;
}

/** False when it is not a plan */
export function savePlan(userId: string, place: string, value: unknown) {
  const stops = parseStops(value);
  if (!stops) return false;
  const updatedAt = new Date();
  if (stops.length) db.insert(plan).values({ userId, place, stops, updatedAt }).onConflictDoUpdate({ target: [plan.userId, plan.place], set: { stops, updatedAt } }).run();
  else db.delete(plan).where(and(eq(plan.userId, userId), eq(plan.place, place))).run();
  return true;
}
