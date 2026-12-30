import type { RosterProfile } from "../shared/types.ts";
import { bridge } from "./bridge.ts";

const FRESH_MS = 2000;
let last: { at: number; list: Promise<RosterProfile[] | null> } | null = null;

/** All the profiles SPT has, or null when it does not answer. Every request asks, so the answer is kept for a moment. */
export function readRoster() {
  if (!last || Date.now() - last.at > FRESH_MS) last = { at: Date.now(), list: bridge.roster().catch(() => null) };
  return last.list;
}
