import { Database } from "bun:sqlite";
import { join } from "node:path";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import { config } from "./config.ts";
import * as schema from "./schema.ts";

const sqlite = new Database(join(config.dataDir, "webflea.sqlite"), { create: true });
sqlite.exec("PRAGMA journal_mode = WAL;");
sqlite.exec("PRAGMA foreign_keys = ON;");

export const db = drizzle(sqlite, { schema });
migrate(db, { migrationsFolder: join(config.root, "drizzle") });
