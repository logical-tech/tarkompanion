import { join } from "node:path";
import type { ActionResult, AmmoTable, Catalog, GameProfile, Fit, HideoutPlan, ItemNeed, Language, Loading, Mail, MountOption, Offer, PlayerStats, QuestObjective, Quote, Raid, Stash } from "../shared/types.ts";
import { config } from "./config.ts";

export class SptOfflineError extends Error {}

/** SPT is there, but the rules do not allow what was asked */
export class RefusedError extends Error {
  constructor(
    readonly code: string,
    readonly detail: number | null,
  ) {
    super(code);
  }
}

type Connection = { base: string; key: string; ca: string };
let connection: Promise<Connection> | null = null;

async function connect(): Promise<Connection> {
  const [http, key, ca] = await Promise.all([
    Bun.file(join(config.sptDir, "SPT_Data/configs/http.json")).json() as Promise<{ port: number }>,
    Bun.file(join(config.sptDir, "user/mods/Tarkompanion/bridge.key")).text(),
    Bun.file(join(config.sptDir, "user/certs/server.crt")).text(),
  ]);
  return { base: `https://127.0.0.1:${http.port}/tarkompanion/`, key: key.trim(), ca };
}

async function send(path: string, init: RequestInit = {}) {
  let response: Response;
  try {
    connection ??= connect();
    const { base, key, ca } = await connection;
    response = await fetch(base + path, {
      ...init,
      headers: { "X-Tarkompanion-Key": key, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(15_000),
      // SPT signs its own certificate. Trust that one only, whatever name it carries
      tls: { ca, checkServerIdentity: () => undefined },
    });
  } catch (error) {
    // The key, port or certificate may change when SPT restarts, so read them again next time
    connection = null;
    throw new SptOfflineError("SPT server is not reachable", { cause: error });
  }
  if (response.status === 409) {
    const { error, detail } = (await response.json()) as { error: string; detail: number | null };
    throw new RefusedError(error, detail);
  }
  // A change that broke half way was undone, and SPT is still up
  if (response.status === 500 && init.method === "POST") throw new RefusedError("refused", null);
  if (!response.ok) {
    if (response.status === 404) connection = null;
    throw new SptOfflineError(`SPT answered ${response.status} for ${path}`);
  }
  return response;
}

const request = async (path: string, init?: RequestInit) => (await send(path, init)).text();

export const bridge = {
  catalog: async (language: Language) => JSON.parse(await request(`catalog?lang=${language}`)) as Catalog,
  profiles: async () => JSON.parse(await request("profiles")) as GameProfile[],
  players: async () => JSON.parse(await request("players")) as Omit<PlayerStats, "linked">[],
  /** Raw text: comparing it is how changes are noticed */
  stashText: (profileId: string) => request(`profiles/${profileId}/stash`),
  stash: async (profileId: string) => JSON.parse(await request(`profiles/${profileId}/stash`)) as Stash,
  waitingMailText: (profileId: string) => request(`profiles/${profileId}/mail`),
  waitingMail: async (profileId: string, language: Language) =>
    JSON.parse(await request(`profiles/${profileId}/mail?lang=${language}`)) as Mail[],
  hideoutPlan: async (language: Language) => JSON.parse(await request(`hideout?lang=${language}`)) as HideoutPlan,
  hideoutText: (profileId: string, language: Language) => request(`profiles/${profileId}/hideout?lang=${language}`),
  ammo: async () => JSON.parse(await request("ammo")) as AmmoTable,
  needs: async (profileId: string, language: Language) => JSON.parse(await request(`profiles/${profileId}/needs?lang=${language}`)) as ItemNeed[],
  raid: async (profileId: string) => JSON.parse(await request(`profiles/${profileId}/raid`)) as Raid,
  raidQuests: async (profileId: string, language: Language) => JSON.parse(await request(`profiles/${profileId}/raid/quests?lang=${language}`)) as QuestObjective[],
  /** Answers when something is newer than the version given, or after a while */
  loadings: async (after: number) =>
    JSON.parse(await request(`loadings?after=${after}`)) as { version: number; loadings: Record<string, Loading> },
  mapPicture: async (name: string) => (await send(`maps/${name}`)).arrayBuffer(),
  offers: async () => JSON.parse(await request("offers")) as Offer[],
  linked: async (tpl: string) => JSON.parse(await request(`linked/${tpl}`)) as string[],
  quote: async (profileId: string, itemId: string, price: number) =>
    JSON.parse(await request(`profiles/${profileId}/items/${encodeURIComponent(itemId)}/quote?price=${price}`)) as Quote,
  fits: async (profileId: string, itemId: string) =>
    JSON.parse(await request(`profiles/${profileId}/items/${encodeURIComponent(itemId)}/fits`)) as Fit[],
  options: async (profileId: string, itemId: string, slot: string) =>
    JSON.parse(await request(`profiles/${profileId}/items/${encodeURIComponent(itemId)}/slots/${encodeURIComponent(slot)}`)) as MountOption[],
  act: async (profileId: string, action: string, body: unknown) =>
    JSON.parse(await request(`profiles/${profileId}/${action}`, { method: "POST", body: JSON.stringify(body) })) as ActionResult,
  flare: (profileId: string, body: unknown) => request(`profiles/${profileId}/flare`, { method: "POST", body: JSON.stringify(body) }),
  mail: (profileId: string, message: string) =>
    request(`profiles/${profileId}/mail`, { method: "POST", body: JSON.stringify({ message }) }),
};
