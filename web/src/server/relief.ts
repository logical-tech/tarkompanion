/**
 *  The land behind the sign in page: a map this server has already measured, much coarser. It is asked for before anybody has
 *  signed in, so there is nothing in it but the shape of the land and the name of the place.
 */

import { existsSync, statSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { ReliefHead } from "../shared/types.ts";
import { config } from "./config.ts";

const folder = join(config.sptDir, "user/mods/Tarkompanion/maps");
/** Points on the longer side */
const LONGEST = 512;
/** Centimetres for each step of a height: finer would only weigh more */
const STEP = 5;

type Sizes = { SizeX: number; SizeZ: number; Turn: number };
const made = new Map<string, { changedAt: number; file: Promise<Uint8Array<ArrayBuffer> | null> }>();

/** One that was asked for, if it is there, or any other */
export async function getRelief(wanted: string | null) {
  const names = existsSync(folder) ? (await readdir(folder)).filter((name) => name.endsWith(".bin")).map((name) => name.slice(0, -4)) : [];
  const others = names.filter((name) => name !== wanted).sort(() => Math.random() - 0.5);
  for (const name of wanted !== null && names.includes(wanted) ? [wanted, ...others] : others) {
    const changedAt = statSync(join(folder, `${name}.bin`)).mtimeMs;
    let found = made.get(name);
    if (found?.changedAt !== changedAt) {
      found = { changedAt, file: make(name).catch(() => null) };
      made.set(name, found);
    }
    const file = await found.file;
    if (file) return file;
  }
  return null;
}

/** Null inside a building, where there is no land to see. The file is described in client/Map/SheetFile.cs. */
async function make(name: string) {
  const bytes = Bun.gunzipSync(await readFile(join(folder, `${name}.bin`)));
  const sizes = JSON.parse(await readFile(join(folder, `${name}.json`), "utf8")) as Sizes;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (new TextDecoder().decode(bytes.subarray(0, 4)) !== "TKM1") return null;

  for (let sheet = 0, at = 8; sheet < view.getUint16(4, true); sheet++) {
    const [width, height] = [view.getUint16(at + 4, true), view.getUint16(at + 6, true)];
    const count = width * height;
    if (view.getUint8(at) !== 0) {
      const over = ((width + 1) >> 1) * ((height + 1) >> 1);
      at += 24 + count * 3 + (view.getUint8(at + 1) ? over * 3 : 0);
      continue;
    }
    const start = at + 24;
    const what = bytes.subarray(start, start + count);
    const heights = new Uint16Array(count);
    for (let index = 0; index < count; index++) heights[index] = (bytes[start + count + index]! | (bytes[start + 2 * count + index]! << 8)) + (index < width ? 0 : heights[index - width]!);
    // Turned by a quarter, the width of the picture is the depth of the level
    const metres = (sizes.Turn % 2 ? sizes.SizeZ : sizes.SizeX) / width;
    return shrink(name, what, heights, width, height, metres);
  }
  return null;
}

function shrink(name: string, what: Uint8Array, heights: Uint16Array, width: number, height: number, metresPerPixel: number) {
  const step = Math.max(1, Math.ceil(Math.max(width, height) / LONGEST));
  const [columns, rows, metres] = [Math.floor(width / step), Math.floor(height / step), metresPerPixel * step];
  const land = new Uint16Array(columns * rows);
  const near = new Uint16Array(step * step);
  for (let row = 0; row < rows; row++)
    for (let column = 0; column < columns; column++) {
      let count = 0;
      for (let y = 0; y < step; y++)
        for (let x = 0; x < step; x++) {
          const index = (row * step + y) * width + column * step + x;
          if (what[index]) near[count++] = heights[index]!;
        }
      // A little below the middle one: poles and branches do not count, roofs do
      land[row * columns + column] = count ? near.subarray(0, count).sort()[Math.floor(count * 0.4)]! : 0;
    }

  // Without the few places that are far lower or higher, such as a hole or a chimney
  const sorted = land.filter((value) => value > 0).sort();
  if (!sorted.length) return null;
  const [low, high] = [sorted[Math.floor(sorted.length * 0.01)]!, sorted[Math.floor(sorted.length * 0.997)]!];
  for (let index = 0; index < land.length; index++) land[index] = Math.round((Math.min(high, Math.max(low, land[index]!)) - low) / STEP);

  const head = { place: name, columns, rows, metres, step: STEP / 100, spots: findSpots(land, columns, rows, metres) } satisfies ReliefHead;
  // Each height as the difference from the one before: hardly any weight once compressed
  const rises = new Int16Array(land.length);
  for (let index = 0; index < land.length; index++) rises[index] = land[index]! - (index % columns ? land[index - 1]! : 0);
  const text = new TextEncoder().encode(JSON.stringify(head));
  const start = Math.ceil((4 + text.length) / 2) * 2;
  const file = new Uint8Array(start + rises.byteLength);
  new DataView(file.buffer).setUint32(0, text.length, true);
  file.set(text, 4);
  file.set(new Uint8Array(rises.buffer), start);
  return Bun.gzipSync(file);
}

/** Where most is built, far from each other and from the edges: that is worth looking at. In metres from the middle. */
function findSpots(land: Uint16Array, columns: number, rows: number, metres: number) {
  const block = Math.max(1, Math.round(60 / metres));
  const away = Math.round(Math.min(130, Math.min(columns, rows) * metres * 0.25) / metres);
  const found: { x: number; z: number; value: number }[] = [];
  // The lowest of each block, to tell a roof from a field
  const across = Math.ceil(columns / block);
  const lowest = new Uint16Array(across * Math.ceil(rows / block)).fill(65535);
  for (let index = 0; index < land.length; index++) {
    const at = Math.floor(Math.floor(index / columns) / block) * across + Math.floor((index % columns) / block);
    lowest[at] = Math.min(lowest[at]!, land[index]!);
  }
  const groundAt = (column: number, row: number) => {
    let least = 65535;
    for (const y of [-1, 0, 1]) for (const x of [-1, 0, 1]) least = Math.min(least, lowest[(Math.floor(row / block) + y) * across + Math.floor(column / block) + x] ?? 65535);
    return least;
  };
  for (let top = away; top + block < rows - away; top += block >> 1 || 1)
    for (let left = away; left + block < columns - away; left += block >> 1 || 1) {
      let value = 0;
      const ground = groundAt(left + (block >> 1), top + (block >> 1));
      for (let row = top; row < top + block; row++)
        for (let column = left; column < left + block; column++) {
          const index = row * columns + column;
          const rise = Math.max(Math.abs(land[index]! - land[index + 1]!), Math.abs(land[index]! - land[index + columns]!)) * (STEP / 100);
          const height = (land[index]! - ground) * (STEP / 100);
          // Walls go up at once and roofs are flat and high. Hills are neither.
          if (rise > 2) value += Math.min(rise, 8);
          else if (rise < 0.15 && height > 5) value += 1.5;
        }
      found.push({ x: (left + block / 2 - columns / 2) * metres, z: (top + block / 2 - rows / 2) * metres, value });
    }
  const chosen: typeof found = [];
  for (const spot of found.sort((one, other) => other.value - one.value))
    if (chosen.length < 3 && chosen.every(({ x, z }) => Math.hypot(x - spot.x, z - spot.z) > 170)) chosen.push(spot);
  return chosen.map(({ x, z }): [number, number] => [Math.round(x), Math.round(z)]);
}
