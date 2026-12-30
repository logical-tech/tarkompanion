/**
 *  New versions, from the releases on GitHub. Nothing is asked until the administrator has chosen so, and nothing about this
 *  server is sent. The files of a mod in use cannot change under it: they are put in place when the SPT server closes.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import type { UpdateMode, UpdateState } from "../shared/types.ts";
import { config } from "./config.ts";
import { readArchive } from "./zip.ts";

const HOME = "https://github.com/logical-tech/tarkompanion/releases";
/** Another address is only for trying this without publishing anything */
const LATEST = process.env.TARKOMPANION_RELEASES ?? "https://api.github.com/repos/logical-tech/tarkompanion/releases/latest";
const DOWNLOADS = process.env.TARKOMPANION_RELEASES ? new URL("/", LATEST).href : `${HOME}/download/`;
const EVERY = 12 * 60 * 60_000;
const LARGEST = 400 * 1024 * 1024;
const OLD = ".before-update";

const folder = join(config.dataDir, "update");
const statePath = join(folder, "state.json");
const game = resolve(config.sptDir, "..");
/** The only places an update may write to */
const places = ["SPT_Runtime/user/mods/Tarkompanion/", "BepInEx/plugins/Tarkompanion/"] as const;

type Release = { version: string; url: string; size: number; sha256: string; /** Why it has to be done by hand */ byHand: "files" | "spt" | null };
type Saved = { mode: UpdateMode | null; checkedAt: number | null; latest: Release | null; ready: { version: string; sha256: string } | null; installed: { version: string; at: number } | null };

const saved: Saved = { mode: null, checkedAt: null, latest: null, ready: null, installed: null };
let work: UpdateState["work"] = null;
let progress = 0;
let problem: UpdateState["problem"] = null;

try {
  Object.assign(saved, JSON.parse(readFileSync(statePath, "utf8")));
} catch {
  // The first time there is none
}
const save = () => {
  mkdirSync(folder, { recursive: true });
  writeFileSync(statePath, JSON.stringify(saved, null, 2));
};

const isNewer = (version: string) => Bun.semver.order(version, config.version) > 0;
const archiveOf = (version: string) => join(folder, `Tarkompanion-${version}.zip`);

export function getUpdates(): UpdateState {
  const { mode, checkedAt, latest, ready, installed } = saved;
  const next = latest && isNewer(latest.version) ? latest : null;
  return {
    current: config.version,
    mode,
    checkedAt,
    latest: next && { version: next.version, size: next.size, notes: `${HOME}/tag/${next.version}`, byHand: config.isPacked ? next.byHand : "source" },
    ready: ready?.version ?? null,
    installed: installed?.version === config.version ? installed : null,
    work,
    progress,
    problem,
  };
}

/** Something the administrator should look at: the first choice, or a version that waits for them */
export const hasUpdateNews = () => saved.mode === null || (!!saved.latest && isNewer(saved.latest.version) && !saved.ready);

/** The one of the SPT server beside, without what comes after a dash */
function readSpt() {
  try {
    return /"SPT\.Server\/(\d+\.\d+\.\d+)/.exec(readFileSync(join(config.sptDir, "SPT.Server.deps.json"), "utf8"))?.[1] ?? null;
  } catch {
    return null;
  }
}

const ask = async (address: string) => {
  const answer = await fetch(address, { headers: { "User-Agent": "Tarkompanion", Accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
  if (!answer.ok) throw new Error(`${address} answered ${answer.status}`);
  return (await answer.json()) as unknown;
};

async function findRelease(): Promise<Release> {
  const release = (await ask(LATEST)) as { tag_name: string; assets: { name: string; size: number; digest?: string | null; browser_download_url: string }[] };
  const version = release.tag_name.replace(/^v/, "");
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`strange version: ${version}`);
  const zip = release.assets.find((asset) => asset.name === `Tarkompanion-${version}.zip`);
  const about = release.assets.find((asset) => asset.name === "update.json");
  const found: Release = { version, url: zip?.browser_download_url ?? "", size: zip?.size ?? 0, sha256: "", byHand: "files" };
  if (!zip || !about || zip.size > LARGEST || ![zip, about].every((asset) => asset.browser_download_url.startsWith(DOWNLOADS))) return found;

  const { sha256, spt } = (await ask(about.browser_download_url)) as { sha256: string; spt: string };
  if (!/^[0-9a-f]{64}$/.test(sha256) || (zip.digest && zip.digest !== `sha256:${sha256}`)) return found;
  const installed = readSpt();
  return { ...found, sha256, byHand: installed && Bun.semver.satisfies(installed, spt) ? null : "spt" };
}

/** One thing at a time. What goes wrong is told on the page, and tried again at the next round. */
async function run(kind: NonNullable<typeof work>, job: () => Promise<void>) {
  if (work) return;
  [work, problem, progress] = [kind, null, 0];
  try {
    await job();
  } catch (error) {
    console.error(`update: ${error}`);
    problem = kind;
  } finally {
    work = null;
    save();
  }
}

export async function check() {
  await run("check", async () => {
    saved.latest = await findRelease();
    saved.checkedAt = Date.now();
  });
  if (saved.mode === "install") await download();
}

async function download() {
  const release = saved.latest;
  if (!config.isPacked || !release || release.byHand || !isNewer(release.version) || saved.ready?.version === release.version) return;
  await run("download", async () => {
    mkdirSync(folder, { recursive: true });
    const path = archiveOf(release.version);
    const part = `${path}.part`;
    const answer = await fetch(release.url, { headers: { "User-Agent": "Tarkompanion" }, signal: AbortSignal.timeout(30 * 60_000) });
    if (!answer.ok || !answer.body) throw new Error(`the archive answered ${answer.status}`);
    const writer = Bun.file(part).writer();
    const hash = new Bun.CryptoHasher("sha256");
    let size = 0;
    for await (const piece of answer.body as unknown as AsyncIterable<Uint8Array>) {
      size += piece.length;
      if (size > release.size) throw new Error("the archive is longer than it should be");
      hash.update(piece);
      writer.write(piece);
      await writer.flush();
      progress = size / release.size;
    }
    await writer.end();
    if (hash.digest("hex") !== release.sha256) throw new Error("the archive is not the one that was published");
    dropArchives();
    renameSync(part, path);
    saved.ready = { version: release.version, sha256: release.sha256 };
    console.log(`Tarkompanion ${release.version} is ready: it is installed when the SPT server closes`);
  });
}

function dropArchives() {
  for (const name of existsSync(folder) ? readdirSync(folder) : []) if (name.endsWith(".zip")) rmSync(join(folder, name), { force: true });
}

export function choose(mode: string) {
  if (mode !== "never" && mode !== "tell" && mode !== "install") return;
  saved.mode = mode;
  if (mode === "never") forget();
  save();
  // Not waited for: the page follows it on its own
  if (mode !== "never") void check();
}
export function installNow() {
  void download();
}
export function forget() {
  saved.ready = null;
  dropArchives();
  save();
}

/** Where a file of the archive goes, or null when it is not one of ours */
function placeOf(name: string) {
  const place = places.find((start) => name.startsWith(start));
  if (!place || name.endsWith("/")) return null;
  const root = place.startsWith("SPT_Runtime") ? join(config.sptDir, "user/mods/Tarkompanion") : join(game, "BepInEx/plugins/Tarkompanion");
  // The server may be on a PC without the game
  if (place.startsWith("BepInEx") && !existsSync(join(game, "BepInEx"))) return null;
  const path = resolve(root, name.slice(place.length));
  if (!path.startsWith(root + sep) || path.startsWith(resolve(config.dataDir) + sep)) throw new Error(`a file out of place: ${name}`);
  return path;
}

/**
 *  All of the new files are written beside the old ones first. Then they change names, which also works for a program that is
 *  running. If one of them cannot, everything goes back as it was.
 */
export function applyUpdate() {
  if (!config.isPacked || !saved.ready) return false;
  const { version, sha256 } = saved.ready;
  const changed: string[] = [];
  const written: string[] = [];
  try {
    const bytes = readFileSync(archiveOf(version));
    if (new Bun.CryptoHasher("sha256").update(bytes).digest("hex") !== sha256) throw new Error("the archive has changed since it was downloaded");
    for (const { name, read } of readArchive(bytes)) {
      const path = placeOf(name);
      if (!path) continue;
      mkdirSync(dirname(path), { recursive: true });
      written.push(path);
      writeFileSync(`${path}.new`, read());
    }
    if (!written.some((path) => path.endsWith("Tarkompanion.dll")) || !written.some((path) => path.toLowerCase() === resolve(process.execPath).toLowerCase())) throw new Error("the archive is not complete");
    for (const path of written) {
      rmSync(path + OLD, { force: true });
      if (existsSync(path)) renameSync(path, path + OLD);
      changed.push(path);
      renameSync(`${path}.new`, path);
    }
  } catch (error) {
    for (const path of changed) {
      rmSync(path, { force: true });
      if (existsSync(path + OLD)) renameSync(path + OLD, path);
    }
    for (const path of written) rmSync(`${path}.new`, { force: true });
    console.error(`update: ${error}. Everything is as before.`);
    problem = "install";
    return false;
  }
  [saved.ready, saved.installed] = [null, { version, at: Date.now() }];
  dropArchives();
  save();
  console.log(`Tarkompanion ${version} is installed`);
  return true;
}

/** What the last update has left. Files of a program that was still running could not go away then. */
function sweep() {
  for (const root of [join(config.sptDir, "user/mods/Tarkompanion"), join(game, "BepInEx/plugins/Tarkompanion")]) {
    if (!existsSync(root)) continue;
    for (const name of new Bun.Glob(`**/*${OLD}`).scanSync(root)) {
      try {
        rmSync(join(root, name), { force: true });
      } catch {
        // At the next start
      }
    }
  }
}

export function startUpdates() {
  if (config.isPacked) sweep();
  if (saved.ready && !isNewer(saved.ready.version)) forget();
  const round = () => {
    if (saved.mode && saved.mode !== "never") void check();
  };
  // Not in the middle of the start of SPT
  setTimeout(round, 15_000);
  setInterval(round, EVERY);
}
