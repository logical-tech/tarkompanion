import { createHash, randomInt } from "node:crypto";
import { and, desc, eq, gt } from "drizzle-orm";
import type { Language, RosterProfile } from "../shared/types.ts";
import { bridge } from "./bridge.ts";
import { db } from "./db.ts";
import { readRoster } from "./roster.ts";
import { linkCode, profileLink } from "./schema.ts";

const CODE_MINUTES = 10;
const COOLDOWN_SECONDS = 30;
const MAX_ATTEMPTS = 5;

export type LinkErrorCode = "taken" | "wait" | "unknown_profile" | "expired" | "wrong" | "no_user" | "is_admin" | "bad_name" | "bad_password" | "name_taken";

export class LinkError extends Error {
  constructor(
    readonly code: LinkErrorCode,
    readonly status = 400,
  ) {
    super(code);
  }
}

const hash = (userId: string, code: string) => createHash("sha256").update(`${userId}:${code}`).digest("hex");

/** The profiles of an account, the last linked first */
export const getProfileIds = (userId: string) =>
  db.select().from(profileLink).where(eq(profileLink.userId, userId)).orderBy(desc(profileLink.createdAt)).all().map((row) => row.profileId);

const cookieName = (userId: string) => `tarkompanion_profile_${userId}`;
const YEAR = 60 * 60 * 24 * 365;

/** Remembers the profile in use on this browser. Only one of the account counts, whatever the cookie says. */
export const useProfile = (userId: string, profileId: string) => ({ "Set-Cookie": `${cookieName(userId)}=${profileId}; Max-Age=${YEAR}; Path=/; HttpOnly; SameSite=Lax` });

/** The profile in use. One deleted in the launcher is passed over, or its account would be stuck with it. */
export async function getActiveProfile(userId: string, request: Request) {
  const roster = await readRoster();
  const owned = getProfileIds(userId).filter((id) => !roster || roster.some((profile) => profile.id === id));
  const chosen = new Bun.CookieMap(request.headers.get("cookie") ?? "").get(cookieName(userId));
  return owned.find((id) => id === chosen) ?? owned[0] ?? null;
}

export function unlinkProfile(userId: string, profileId: string) {
  db.delete(profileLink).where(and(eq(profileLink.userId, userId), eq(profileLink.profileId, profileId))).run();
}

export function getLinkedIds() {
  return new Set(db.select().from(profileLink).all().map((row) => row.profileId));
}

/** One without a character has nothing in it and cannot get mail. A new one is still free for an hour. */
const needsNoCode = (profile: RosterProfile) => profile.isNew || !profile.hasCharacter;

/** Profiles that need no code and that nobody has linked yet, the last one first. The administrator needs none for any. */
export async function listNewcomers(isAdmin: boolean) {
  const roster = await bridge.roster();
  const linked = getLinkedIds();
  return roster.filter((profile) => (isAdmin || needsNoCode(profile)) && !linked.has(profile.id)).sort((a, b) => b.id.localeCompare(a.id));
}

export async function claimNewcomer(userId: string, profileId: string, isAdmin: boolean) {
  const roster = await bridge.roster();
  // Nothing waits from here on, so two at the same time cannot both get it
  if (getLinkedIds().has(profileId)) throw new LinkError("taken", 409);
  if (!roster.some((profile) => profile.id === profileId && (isAdmin || needsNoCode(profile)))) throw new LinkError("unknown_profile", 404);
  db.insert(profileLink).values({ userId, profileId, createdAt: new Date() }).run();
}

/** Mail a code to the profile. Only who can open that profile in game can read it. */
export async function startLink(userId: string, profileId: string, language: Language) {
  if (getLinkedIds().has(profileId)) throw new LinkError("taken", 409);

  const profiles = await bridge.profiles();
  if (!profiles.some((profile) => profile.id === profileId)) throw new LinkError("unknown_profile", 404);

  const since = new Date(Date.now() - COOLDOWN_SECONDS * 1000);
  const recent = db.select().from(linkCode).where(gt(linkCode.createdAt, since)).all();
  if (recent.some((row) => row.userId === userId || row.profileId === profileId)) throw new LinkError("wait", 429);

  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const values = {
    profileId,
    codeHash: hash(userId, code),
    attempts: 0,
    createdAt: new Date(),
    expiresAt: new Date(Date.now() + CODE_MINUTES * 60_000),
  };
  db.insert(linkCode)
    .values({ userId, ...values })
    .onConflictDoUpdate({ target: linkCode.userId, set: values })
    .run();

  await bridge.mail(
    profileId,
    language === "it"
      ? `Tarkompanion: il tuo codice è ${code}. Vale ${CODE_MINUTES} minuti. Se non l'hai chiesto tu, ignoralo e non darlo a nessuno.`
      : `Tarkompanion: your code is ${code}. It is valid for ${CODE_MINUTES} minutes. If you did not ask for it, ignore it and do not give it to anybody.`,
  );
}

/** Returns the profile. A problem is returned too instead of thrown, or the counted attempt would be rolled back. */
export function confirmLink(userId: string, code: string) {
  return db.transaction((tx) => {
    const pending = tx
      .select()
      .from(linkCode)
      .where(and(eq(linkCode.userId, userId), gt(linkCode.expiresAt, new Date())))
      .get();
    if (!pending || pending.attempts >= MAX_ATTEMPTS) return new LinkError("expired");

    if (pending.codeHash !== hash(userId, code)) {
      tx.update(linkCode).set({ attempts: pending.attempts + 1 }).where(eq(linkCode.userId, userId)).run();
      return new LinkError("wrong");
    }

    const taken = tx.select().from(profileLink).where(eq(profileLink.profileId, pending.profileId)).get();
    if (taken) return new LinkError("taken", 409);

    tx.insert(profileLink).values({ userId, profileId: pending.profileId, createdAt: new Date() }).run();
    tx.delete(linkCode).where(eq(linkCode.userId, userId)).run();
    return pending.profileId;
  });
}
