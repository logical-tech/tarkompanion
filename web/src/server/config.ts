import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

/** In the package the site is a program of its own, inside the mod: user/mods/Tarkompanion/site */
const isPacked = /~BUN|\$bunfs/.test(import.meta.dir);
const root = isPacked ? dirname(process.execPath) : resolve(import.meta.dir, "../..");

/** What can be chosen in settings.json, next to the program */
const settings = {
  port: 3210,
  /** False keeps the site on this PC only */
  openToLan: true,
  /** Of the messages in game to who has not opened the page yet: "en", "it" or "auto", as this PC */
  language: "auto",
  /** Item pictures from assets.tarkov.dev, downloaded once */
  downloadPictures: true,
};
if (isPacked) {
  const path = join(root, "settings.json");
  if (!existsSync(path)) writeFileSync(path, JSON.stringify(settings, null, 2));
  try {
    Object.assign(settings, JSON.parse(readFileSync(path, "utf8")));
  } catch (error) {
    console.error(`settings.json cannot be read, using the usual settings: ${error}`);
  }
}

/** Written into the program when it is packed, see scripts/release.ts */
const version = process.env.TARKOMPANION_VERSION ?? /Version = "([^"]+)"/.exec(readFileSync(join(root, "../Identity.cs"), "utf8"))![1]!;

export const config = {
  root,
  version,
  isPacked,
  port: Number(process.env.PORT ?? settings.port),
  host: process.env.HOST ?? (settings.openToLan ? "0.0.0.0" : "127.0.0.1"),
  language: process.env.TARKOMPANION_LANG ?? settings.language,
  downloadPictures: settings.downloadPictures,
  sptDir: resolve(process.env.SPT_DIR ?? join(root, isPacked ? "../../../.." : "../../../SPT_Runtime")),
  dataDir: resolve(process.env.DATA_DIR ?? join(root, "data")),
};

mkdirSync(join(config.dataDir, "icons"), { recursive: true });

/** Signs the session cookies. Made once and kept, or a restart would sign everybody out. */
export function readSecret() {
  const path = join(config.dataDir, "auth.secret");
  if (!existsSync(path)) writeFileSync(path, randomBytes(32).toString("hex"));
  return readFileSync(path, "utf8").trim();
}
