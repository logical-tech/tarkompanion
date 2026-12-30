import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import type { AdminUser } from "../shared/types.ts";
import { auth } from "./auth.ts";
import { config } from "./config.ts";
import { db } from "./db.ts";
import { LinkError } from "./link.ts";
import { closeSockets } from "./live.ts";
import { account, profileLink, session, user } from "./schema.ts";

/** Holds the email and password of the administrator. Beside the mod, so an update of the site leaves it alone. */
const path = join(config.sptDir, "user/mods/Tarkompanion/tarkompanion.json");
const SHORTEST = 8;
const LONGEST = 128;

let known: string | null = null;
let running: Promise<void> | null = null;

/** Makes the administrator what tarkompanion.json says. Looked at now and then, and before each sign in. */
export const syncAdmin = () =>
  (running ??= sync()
    .catch((error) => console.error(`tarkompanion.json: ${error}`))
    .finally(() => (running = null)));

async function sync() {
  // Deleting the file is a way to start over
  if (!existsSync(path)) writeFileSync(path, JSON.stringify({ email: "admin@tarkompanion.local", password: randomBytes(9).toString("base64url") }, null, 2));
  const text = readFileSync(path, "utf8");
  if (text === known) return;
  // Also when it turns out wrong, or the same complaint would come every few seconds
  known = text;

  // Notepad may put a mark at the start
  const wanted = JSON.parse(text.replace(/^\uFEFF/, "")) as { email?: unknown; password?: unknown };
  const email = String(wanted.email ?? "").trim().toLowerCase();
  const password = String(wanted.password ?? "");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("the email is not valid, so the administrator stays as before");
  if (password.length < SHORTEST || password.length > LONGEST) throw new Error(`the password needs ${SHORTEST} to ${LONGEST} characters, so the administrator stays as before`);

  const now = new Date();
  const owner = db.select().from(user).where(eq(user.email, email)).get();
  const current = db.select().from(user).where(eq(user.isAdmin, true)).get();
  if (current && owner && owner.id !== current.id) throw new Error("another account has this email, so the administrator stays as before");
  const id = (current ?? owner)?.id ?? randomBytes(16).toString("hex");
  if (current ?? owner) db.update(user).set({ email, isAdmin: true, updatedAt: now }).where(eq(user.id, id)).run();
  else db.insert(user).values({ id, name: "Admin", email, isAdmin: true, createdAt: now, updatedAt: now }).run();

  if (!(await hasPassword(id, password))) await setPassword(id, password);
}

const credentials = (userId: string) => and(eq(account.userId, userId), eq(account.providerId, "credential"));

async function hasPassword(userId: string, password: string) {
  const hash = db.select().from(account).where(credentials(userId)).get()?.password;
  return !!hash && (await (await auth.$context).password.verify({ hash, password }));
}

/** Who was in with the old one has to sign in again */
async function setPassword(userId: string, password: string) {
  const hash = await (await auth.$context).password.hash(password);
  const now = new Date();
  db.transaction((tx) => {
    const changed = tx.update(account).set({ password: hash, updatedAt: now }).where(credentials(userId)).returning().all();
    if (!changed.length) tx.insert(account).values({ id: randomBytes(16).toString("hex"), accountId: userId, providerId: "credential", userId, password: hash, createdAt: now, updatedAt: now }).run();
    tx.delete(session).where(eq(session.userId, userId)).run();
  });
  closeSockets(userId);
}

export const isAdmin = (userId: string) => db.select().from(user).where(eq(user.id, userId)).get()?.isAdmin ?? false;

export function listUsers(): AdminUser[] {
  const links = db.select().from(profileLink).all();
  const sessions = db.select().from(session).all();
  return db
    .select()
    .from(user)
    .all()
    .map((entry) => ({
      id: entry.id,
      name: entry.displayUsername ?? entry.name,
      email: entry.isAdmin ? entry.email : null,
      isAdmin: entry.isAdmin,
      createdAt: entry.createdAt.getTime(),
      devices: sessions.filter((one) => one.userId === entry.id && one.expiresAt > new Date()).length,
      profileIds: links.filter((link) => link.userId === entry.id).map((link) => link.profileId),
    }))
    .sort((a, b) => Number(b.isAdmin) - Number(a.isAdmin) || a.name.localeCompare(b.name));
}

/** The administrator is changed in tarkompanion.json only, which would win anyway */
function getOrdinary(userId: string) {
  const found = db.select().from(user).where(eq(user.id, userId)).get();
  if (!found) throw new LinkError("no_user", 404);
  if (found.isAdmin) throw new LinkError("is_admin", 409);
  return found;
}

function checkPassword(password: string) {
  if (password.length < SHORTEST || password.length > LONGEST) throw new LinkError("bad_password");
}

export async function createUser(username: string, password: string) {
  if (!/^[A-Za-z0-9_.]{3,24}$/.test(username)) throw new LinkError("bad_name");
  checkPassword(password);
  const email = `${username.toLowerCase()}@webflea.local`;
  const isTaken = () => db.select().from(user).all().some((entry) => entry.username === username.toLowerCase() || entry.email === email);
  if (isTaken()) throw new LinkError("name_taken", 409);
  const made = await auth.api.signUpEmail({ body: { email, password, name: username, username } }).catch((error) => {
    throw isTaken() ? new LinkError("name_taken", 409) : error;
  });
  // Signing up also signs in, and nobody is there to use it
  db.delete(session).where(eq(session.userId, made.user.id)).run();
}

export async function resetPassword(userId: string, password: string) {
  checkPassword(password);
  await setPassword(getOrdinary(userId).id, password);
}

/** The game profiles stay as they are, and can be linked again */
export function removeUser(userId: string) {
  db.delete(user).where(eq(user.id, getOrdinary(userId).id)).run();
  closeSockets(userId);
}

/** Gives a profile to an account, taking it from who has it. Without an account it is only taken away. */
export function assignProfile(profileId: string, userId: string | null) {
  if (userId && !db.select().from(user).where(eq(user.id, userId)).get()) throw new LinkError("no_user", 404);
  db.transaction((tx) => {
    tx.delete(profileLink).where(eq(profileLink.profileId, profileId)).run();
    if (userId) tx.insert(profileLink).values({ userId, profileId, createdAt: new Date() }).run();
  });
}
