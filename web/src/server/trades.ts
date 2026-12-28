import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { type Stash, TRADE_LIMITS, type Trade, type TradedItem, type TradePlayer, type TradeWish } from "../shared/types.ts";
import { textFor } from "./language.ts";
import { bridge, RefusedError } from "./bridge.ts";
import { db } from "./db.ts";
import { getLinkedIds } from "./link.ts";
import { announce } from "./live.ts";
import { getCatalog } from "./market.ts";
import { trade } from "./schema.ts";

const { items: MAX_ITEMS, money: MAX_MONEY, note: MAX_NOTE, open: MAX_OPEN } = TRADE_LIMITS;
const MAX_WISHED = 9999;
const HISTORY = 30;

// Nothing is under way when the site starts, so whatever was left half way can be answered again
db.update(trade).set({ status: "pending" }).where(eq(trade.status, "busy")).run();

const refuse = (code: string) => new RefusedError(code, null);

type Picked = { id: string; count: number };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const isCount = (value: unknown, max: number): value is number => Number.isInteger(value) && (value as number) >= 1 && (value as number) <= max;

function readMoney(value: unknown) {
  if (value === undefined || value === 0) return 0;
  if (!isCount(value, MAX_MONEY)) throw refuse("bad_request");
  return value;
}

/** Entries of a list, each named once by the given key */
function readList<K extends "id" | "tpl">(value: unknown, key: K, maxCount: number) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_ITEMS) throw refuse("bad_request");
  const seen = new Set<string>();
  return value.map((entry: unknown) => {
    const name = isRecord(entry) ? entry[key] : null;
    const count = isRecord(entry) ? entry.count : null;
    if (typeof name !== "string" || !isCount(count, maxCount) || seen.has(name)) throw refuse("bad_request");
    seen.add(name);
    return { [key]: name, count } as Record<K, string> & { count: number };
  });
}

/** What the other player is shown, parts included, so that a stripped weapon is noticed */
function describe(stash: Stash, picked: Picked[]): TradedItem[] {
  return picked.map(({ id, count }) => {
    const item = stash.items.find((entry) => entry.id === id);
    if (!item || item.x == null) throw refuse("item_gone");
    if (item.fixed) throw refuse("item_locked");
    if (count > item.count) throw refuse("bad_count");

    const parts: { tpl: string; count: number }[] = [];
    const parents = [id];
    for (let parent = parents.pop(); parent; parent = parents.pop()) {
      for (const child of stash.items.filter((entry) => entry.parent === parent)) {
        if (child.x != null) throw refuse("not_empty");
        parts.push({ tpl: child.tpl, count: child.count });
        parents.push(child.id);
      }
    }
    parts.sort((a, b) => a.tpl.localeCompare(b.tpl) || a.count - b.count);
    return { id, tpl: item.tpl, count, fir: item.fir, condition: item.condition, parts };
  });
}

async function getProfile(id: string) {
  const profile = (await bridge.profiles()).find((entry) => entry.id === id);
  if (!profile) throw refuse("unknown_profile");
  return profile;
}

const tell = (...profileIds: string[]) => {
  for (const id of new Set(profileIds)) for (const event of ["trades", "mail", "stash"] as const) announce(id, event);
};

type Row = typeof trade.$inferSelect;

/** Take a pending trade out of everybody's hands, so that two answers cannot both win */
function claim(id: string, mine: "fromId" | "toId", profileId: string): Row {
  const row = db
    .update(trade)
    .set({ status: "busy" })
    .where(and(eq(trade.id, id), eq(trade[mine], profileId), eq(trade.status, "pending")))
    .returning()
    .get();
  if (!row) throw refuse("trade_gone");
  return row;
}

const close = (id: string, status: "done" | "declined" | "cancelled", unseenBy: string | null, received?: TradedItem[]) =>
  db.update(trade).set({ status, unseenBy, received, closedAt: new Date() }).where(eq(trade.id, id)).run();

const quoteNote = (note: string) => (note ? ` "${note}"` : "");

/** Gifts leave at once. Everything else waits for the other player. */
export async function propose(profileId: string, body: Record<string, unknown>) {
  const to = String(body.to ?? "");
  const give = readList(body.items, "id", Number.MAX_SAFE_INTEGER);
  const giveMoney = readMoney(body.money);
  const want = isRecord(body.want) ? body.want : {};
  const wantItems: TradeWish[] = readList(want.items, "tpl", MAX_WISHED);
  const wantMoney = readMoney(want.money);
  const note = String(body.note ?? "").trim().replace(/\s+/g, " ");
  if (note.length > MAX_NOTE || to === profileId) throw refuse("bad_request");
  const gives = give.length > 0 || giveMoney > 0;
  const wants = wantItems.length > 0 || wantMoney > 0;
  if (!gives && !wants) throw refuse("bad_request");

  const [me, other, stash, catalog] = await Promise.all([getProfile(profileId), getProfile(to), bridge.stash(profileId), getCatalog("en")]);
  if (wants && !getLinkedIds().has(to)) throw refuse("not_on_site");
  if (gives && !wants && me.blocked) throw refuse("game_open");
  if (wantItems.some((wish) => !catalog.items.some((item) => item.id === wish.tpl))) throw refuse("bad_request");
  if ((stash.money["5449016a4bdc2d6f028b456f"] ?? 0) < giveMoney) throw refuse("not_enough_money");
  const giveItems = describe(stash, give);

  const values = {
    id: crypto.randomUUID(),
    fromId: profileId,
    fromName: me.nickname,
    toId: to,
    toName: other.nickname,
    giveItems,
    giveMoney,
    wantItems,
    wantMoney,
    note,
    status: "busy" as const,
    createdAt: new Date(),
  };
  const open = db.select({ id: trade.id }).from(trade).where(and(eq(trade.fromId, profileId), eq(trade.status, "pending"))).all();
  if (open.length >= MAX_OPEN) throw refuse("too_many_trades");
  db.insert(trade).values(values).run();

  if (wants) {
    db.update(trade).set({ status: "pending" }).where(eq(trade.id, values.id)).run();
    announce(profileId, "trades");
    announce(to, "trades");
    // Who is in the game sees it there too. The proposal stands even when the message cannot be sent
    const text = textFor(
      to,
      `${me.nickname} ti propone uno scambio.${quoteNote(note)} Rispondi dal sito Tarkompanion, pagina Scambi.`,
      `${me.nickname} offers you a trade.${quoteNote(note)} Answer on the Tarkompanion site, Trades page.`,
    );
    await bridge.mail(to, text).catch(console.error);
    return;
  }

  try {
    await bridge.act(profileId, "trade", {
      to,
      give: { items: give, money: giveMoney },
      textForReceiver: textFor(to, `Regalo di ${me.nickname}.`, `Gift from ${me.nickname}.`) + quoteNote(note),
    });
  } catch (error) {
    db.delete(trade).where(eq(trade.id, values.id)).run();
    throw error;
  }
  close(values.id, "done", to);
  tell(profileId, to);
}

export async function accept(profileId: string, body: Record<string, unknown>) {
  const chosen = readList(body.items, "id", Number.MAX_SAFE_INTEGER);
  const row = claim(String(body.id ?? ""), "toId", profileId);
  try {
    const [from, me, fromStash, myStash] = await Promise.all([
      getProfile(row.fromId),
      getProfile(profileId),
      bridge.stash(row.fromId),
      bridge.stash(profileId),
    ]);
    if (me.blocked) throw refuse("game_open");
    const theyGive = row.giveItems.length > 0 || row.giveMoney > 0;
    if (theyGive && from.blocked) throw refuse("friend_playing");

    const received = describe(myStash, chosen);
    const left = new Map(row.wantItems.map((wish) => [wish.tpl, wish.count]));
    for (const item of received) left.set(item.tpl, (left.get(item.tpl) ?? 0) - item.count);
    if ([...left.values()].some((count) => count !== 0)) throw refuse("wrong_items");
    if ((myStash.money["5449016a4bdc2d6f028b456f"] ?? 0) < row.wantMoney) throw refuse("not_enough_money");

    // The items stayed with their owner until now, and must still be the ones that were shown
    const picked = row.giveItems.map(({ id, count }) => ({ id, count }));
    let now: TradedItem[] | null = null;
    try {
      now = describe(fromStash, picked);
    } catch {}
    if (JSON.stringify(now) !== JSON.stringify(row.giveItems) || (fromStash.money["5449016a4bdc2d6f028b456f"] ?? 0) < row.giveMoney)
      throw refuse("trade_changed");

    await bridge.act(row.fromId, "trade", {
      to: profileId,
      give: { items: picked, money: row.giveMoney },
      take: { items: chosen, money: row.wantMoney },
      textForReceiver: textFor(profileId, `Scambio con ${row.fromName}.`, `Trade with ${row.fromName}.`),
      textForSender: textFor(row.fromId, `Scambio con ${row.toName}.`, `Trade with ${row.toName}.`),
    });
    close(row.id, "done", row.fromId, received);
  } catch (error) {
    db.update(trade).set({ status: "pending" }).where(and(eq(trade.id, row.id), eq(trade.status, "busy"))).run();
    throw error;
  }
  tell(row.fromId, row.toId);
}

export function decline(profileId: string, body: Record<string, unknown>) {
  const row = claim(String(body.id ?? ""), "toId", profileId);
  close(row.id, "declined", row.fromId);
  announce(row.fromId, "trades");
  announce(row.toId, "trades");
}

export function cancel(profileId: string, body: Record<string, unknown>) {
  const row = claim(String(body.id ?? ""), "fromId", profileId);
  close(row.id, "cancelled", null);
  announce(row.fromId, "trades");
  announce(row.toId, "trades");
}

export function markSeen(profileId: string) {
  const seen = db.update(trade).set({ unseenBy: null }).where(eq(trade.unseenBy, profileId)).returning({ id: trade.id }).all();
  if (seen.length > 0) announce(profileId, "trades");
}

export async function listTrades(profileId: string) {
  const mine = or(eq(trade.fromId, profileId), eq(trade.toId, profileId));
  const open = inArray(trade.status, ["pending", "busy"]);
  // Times are in seconds: among equal ones the last added comes first
  const newest = sql`${trade}.rowid desc`;
  const rows = [
    ...db.select().from(trade).where(and(mine, open)).orderBy(desc(trade.createdAt), newest).all(),
    ...db.select().from(trade).where(and(mine, inArray(trade.status, ["done", "declined", "cancelled"]))).orderBy(desc(trade.closedAt), newest).limit(HISTORY).all(),
  ];
  const linked = getLinkedIds();
  const players = (await bridge.profiles())
    .filter((profile) => profile.id !== profileId)
    .map((profile): TradePlayer => ({ id: profile.id, nickname: profile.nickname, level: profile.level, onSite: linked.has(profile.id) }));
  const trades = rows.map(
    ({ unseenBy, createdAt, closedAt, status, ...row }): Trade => ({
      ...row,
      status: status === "busy" ? "pending" : status,
      isNew: unseenBy === profileId,
      createdAt: createdAt.getTime(),
      closedAt: closedAt?.getTime() ?? null,
    }),
  );
  return { trades, players };
}
