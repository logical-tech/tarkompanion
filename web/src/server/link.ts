import { createHash, randomInt } from "node:crypto";
import { and, eq, gt } from "drizzle-orm";
import type { Language } from "../shared/types.ts";
import { bridge } from "./bridge.ts";
import { db } from "./db.ts";
import { linkCode, profileLink } from "./schema.ts";

const CODE_MINUTES = 10;
const COOLDOWN_SECONDS = 30;
const MAX_ATTEMPTS = 5;

export type LinkErrorCode = "taken" | "wait" | "unknown_profile" | "expired" | "wrong" | "already_linked";

export class LinkError extends Error {
  constructor(
    readonly code: LinkErrorCode,
    readonly status = 400,
  ) {
    super(code);
  }
}

const hash = (userId: string, code: string) => createHash("sha256").update(`${userId}:${code}`).digest("hex");

export function getLinkedProfile(userId: string) {
  return db.select().from(profileLink).where(eq(profileLink.userId, userId)).get()?.profileId ?? null;
}

export function getLinkedIds() {
  return new Set(db.select().from(profileLink).all().map((row) => row.profileId));
}

/** Mail a code to the profile. Only who can open that profile in game can read it. */
export async function startLink(userId: string, profileId: string, language: Language) {
  if (getLinkedProfile(userId)) throw new LinkError("already_linked", 409);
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

/** Returns the problem instead of throwing it, or the counted attempt would be rolled back */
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
    return null;
  });
}
