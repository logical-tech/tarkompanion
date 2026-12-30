import { index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";
import type { PlanStop, TradedItem, TradeWish } from "../shared/types.ts";

const createdAt = () => integer("created_at", { mode: "timestamp" }).notNull();
const updatedAt = () => integer("updated_at", { mode: "timestamp" }).notNull();

// Tables Better Auth reads and writes
export const user = sqliteTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: integer("email_verified", { mode: "boolean" }).notNull().default(false),
  image: text("image"),
  username: text("username").unique(),
  displayUsername: text("display_username"),
  // Unknown to Better Auth, so nobody can sign up with it
  isAdmin: integer("is_admin", { mode: "boolean" }).notNull().default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

const ownerId = () =>
  text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" });

export const session = sqliteTable(
  "session",
  {
    id: text("id").primaryKey(),
    token: text("token").notNull().unique(),
    userId: ownerId(),
    expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [index("session_user").on(table.userId)],
);

export const account = sqliteTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: ownerId(),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: integer("access_token_expires_at", { mode: "timestamp" }),
    refreshTokenExpiresAt: integer("refresh_token_expires_at", { mode: "timestamp" }),
    scope: text("scope"),
    password: text("password"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [index("account_user").on(table.userId)],
);

export const verification = sqliteTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

// A website account may have several game profiles, a profile only one account
export const profileLink = sqliteTable(
  "profile_link",
  {
    profileId: text("profile_id").primaryKey(),
    userId: ownerId(),
    createdAt: createdAt(),
  },
  (table) => [index("profile_link_user").on(table.userId)],
);

export const linkCode = sqliteTable("link_code", {
  userId: ownerId().primaryKey(),
  profileId: text("profile_id").notNull(),
  codeHash: text("code_hash").notNull(),
  attempts: integer("attempts").notNull().default(0),
  createdAt: createdAt(),
  expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
});

export const trade = sqliteTable(
  "trade",
  {
    id: text("id").primaryKey(),
    // Game profiles, which may have no account here when they only receive gifts
    fromId: text("from_id").notNull(),
    fromName: text("from_name").notNull(),
    toId: text("to_id").notNull(),
    toName: text("to_name").notNull(),
    giveItems: text("give_items", { mode: "json" }).$type<TradedItem[]>().notNull(),
    giveMoney: integer("give_money").notNull(),
    wantItems: text("want_items", { mode: "json" }).$type<TradeWish[]>().notNull(),
    wantMoney: integer("want_money").notNull(),
    received: text("received", { mode: "json" }).$type<TradedItem[]>(),
    note: text("note").notNull(),
    // Busy while SPT is moving the items
    status: text("status", { enum: ["pending", "busy", "done", "declined", "cancelled"] }).notNull(),
    unseenBy: text("unseen_by"),
    createdAt: createdAt(),
    closedAt: integer("closed_at", { mode: "timestamp" }),
  },
  (table) => [index("trade_from").on(table.fromId), index("trade_to").on(table.toId)],
);

/** The way somebody means to go on a map */
export const plan = sqliteTable(
  "plan",
  {
    userId: ownerId(),
    place: text("place").notNull(),
    stops: text("stops", { mode: "json" }).$type<PlanStop[]>().notNull(),
    updatedAt: updatedAt(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.place] })],
);
