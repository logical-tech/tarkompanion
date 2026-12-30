/** Reads what a game has measured of a level, see client/Map/SheetFile.cs. There are no colours in it: mapPaint.ts gives them. */

import { findSlim, type Slim } from "./mapSlim.ts";

export const PART = 512;
/** Pixels measured around a part, to see slopes and edges there too */
export const APRON = 2;
export const METRE = 100;

export type SheetKind = "open" | "floor" | "under";
/** Numbers as the graphics card takes them. Heights are centimetres above low. */
export type Sheet = {
  kind: SheetKind;
  width: number;
  height: number;
  /** Where it starts, in pixels of the whole floor */
  left: number;
  top: number;
  /** Height of the floor, inside a building */
  ground: number;
  low: number;
  /** Four a pixel: height, what is there, and what casts a shadow without trees and with them */
  surface: Uint16Array;
  /** Four for every two pixels each way: height, water or leaves, how low the leaves around come, and where they end just next to here */
  cover: { width: number; height: number; cells: Uint16Array; hasLeaves: boolean } | null;
  /** Poles, beams and fences, out in the open */
  slim: Slim | null;
};
/** The height of the ground under roofs and things, in metres, a value for each cell of so many pixels */
export type Ground = { columns: number; rows: number; cell: number; heights: Float32Array };
export type Whole = { sheets: { sheet: Sheet; ground: Ground | null }[]; range: [low: number, high: number] };

/** Metres for each pixel and for each cell of the map, and pixels around the sheet that are of its neighbours */
export type Grid = { pixel: [number, number]; cell: [number, number]; apron: number };

export const WATER = 9;
const TERRAIN = 32;

const kinds: SheetKind[] = ["open", "floor", "under"];

export function readSheets(bytes: Uint8Array, grid: Grid): Sheet[] {
  const metresPerPixel = grid.pixel[0];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (new TextDecoder().decode(bytes.subarray(0, 4)) !== "TKM1") throw new Error("not a map");
  let at = 8;
  const take = (length: number) => {
    if (at + length > bytes.length) throw new Error("the map is cut short");
    at += length;
    return bytes.subarray(at - length, at);
  };
  const takeHeights = (width: number, height: number) => {
    const count = width * height;
    const lows = take(count);
    const highs = take(count);
    const heights = new Uint16Array(count);
    for (let index = 0; index < count; index++) heights[index] = (lows[index]! | (highs[index]! << 8)) + (index < width ? 0 : heights[index - width]!);
    return heights;
  };

  return Array.from({ length: view.getUint16(4, true) }, () => {
    const start = at;
    take(24);
    const width = view.getUint16(start + 4, true);
    const height = view.getUint16(start + 6, true);
    const what = take(width * height);
    const heights = takeHeights(width, height);
    let cover: Sheet["cover"] = null;
    if (view.getUint8(start + 1)) {
      const size = { width: (width + 1) >> 1, height: (height + 1) >> 1 };
      const over = take(size.width * size.height);
      const overHeights = takeHeights(size.width, size.height);
      cover = { ...size, ...findCrowns(over, overHeights, size.width, size.height, metresPerPixel * 2) };
    }

    const kind = kinds[view.getUint8(start)] ?? "open";
    const casters = kind === "open" ? findCasters(what, heights, width, height, metresPerPixel) : heights;
    const surface = new Uint16Array(width * height * 4);
    for (let index = 0; index < what.length; index++) {
      const caster = casters[index]!;
      let withTrees = caster;
      if (cover) {
        const over = (Math.floor(index / width) >> 1) * cover.width + ((index % width) >> 1);
        const kindOver = cover.cells[over * 4 + 1]!;
        if (kindOver && kindOver !== WATER) withTrees = Math.max(caster, cover.cells[over * 4]!);
      }
      surface.set([heights[index]!, what[index]!, caster, withTrees], index * 4);
    }
    const [left, top, low] = [view.getInt32(start + 8, true), view.getInt32(start + 12, true), view.getFloat32(start + 20, true)];
    /** Of the pixel or of those next to it, the lowest */
    const leavesAt = (index: number) => {
      if (!cover?.hasLeaves) return 0;
      let least = 0;
      const [column, row] = [(index % width) >> 1, Math.floor(index / width) >> 1];
      for (let y = Math.max(0, row - 1); y <= Math.min(cover.height - 1, row + 1); y++)
        for (let x = Math.max(0, column - 1); x <= Math.min(cover.width - 1, column + 1); x++) {
          const at = (y * cover.width + x) * 4;
          if (cover.cells[at + 1]! && cover.cells[at + 1] !== WATER && (!least || cover.cells[at]! < least)) least = cover.cells[at]!;
        }
      return least;
    };
    const isByLeaves = (index: number) => cover !== null && cover.cells[((Math.floor(index / width) >> 1) * cover.width + ((index % width) >> 1)) * 4 + 2]! > 0;
    const slim = kind === "open" ? findSlim({ ...grid, what, heights, casters, leavesAt, isByLeaves, width, height, left, top, low, unit: 1 / METRE }, slide) : null;
    return { kind, width, height, left, top, ground: view.getFloat32(start + 16, true), low, surface, cover, slim };
  });
}

/**
 *  The highest or the lowest of each stretch of so many values. With a margin the stretches also start before the first value
 *  and end after the last, where nothing counts. Every value is looked at three times, however long the stretches are.
 */
let padded = new Uint16Array(0);
let before = new Uint16Array(0);
let after = new Uint16Array(0);
function slide(values: Uint16Array, count: number, length: number, margin: number, wantsHigher: boolean, out: Uint16Array) {
  const total = count + 2 * margin;
  if (padded.length < total) [padded, before, after] = [new Uint16Array(total), new Uint16Array(total), new Uint16Array(total)];
  padded.fill(wantsHigher ? 0 : 65535, 0, total);
  for (let index = 0; index < count; index++) padded[index + margin] = values[index]!;
  const isBetter = wantsHigher ? (one: number, other: number) => one > other : (one: number, other: number) => one < other;
  for (let index = 0; index < total; index++) before[index] = index % length && isBetter(before[index - 1]!, padded[index]!) ? before[index - 1]! : padded[index]!;
  for (let index = total - 1; index >= 0; index--) after[index] = index < total - 1 && (index + 1) % length && isBetter(after[index + 1]!, padded[index]!) ? after[index + 1]! : padded[index]!;
  for (let index = 0; index + length <= total; index++) out[index] = isBetter(after[index]!, before[index + length - 1]!) ? after[index]! : before[index + length - 1]!;
}

/**
 *  From above only the upper half of a tree top is seen. Where it ends, at its widest, tells how far down the other half goes:
 *  that is the lowest of the leaves around. Right outside the leaves it is where their edge is.
 */
function findCrowns(kinds: Uint8Array, heights: Uint16Array, width: number, height: number, metresPerCell: number) {
  const NONE = 65535;
  const cells = new Uint16Array(kinds.length * 4);
  const leaves = new Uint16Array(kinds.length).fill(NONE);
  let hasLeaves = false;
  for (let index = 0; index < kinds.length; index++) {
    cells[index * 4] = heights[index]!;
    cells[index * 4 + 1] = kinds[index]!;
    if (!kinds[index] || kinds[index] === WATER) continue;
    leaves[index] = heights[index]!;
    hasLeaves = true;
  }
  if (!hasLeaves) return { cells, hasLeaves };
  const line = new Uint16Array(Math.max(width, height));
  const least = new Uint16Array(line.length);
  for (const [metres, channel] of [[3.5, 2], [1.2, 3]] as const) {
    const reach = Math.max(1, Math.round(metres / metresPerCell));
    const found = leaves.slice();
    const along = (start: number, step: number, count: number) => {
      for (let index = 0; index < count; index++) line[index] = found[start + index * step]!;
      slide(line, count, 2 * reach + 1, reach, false, least);
      for (let index = 0; index < count; index++) found[start + index * step] = least[index]!;
    };
    for (let row = 0; row < height; row++) along(row * width, 1, width);
    for (let column = 0; column < width; column++) along(column, width, height);
    for (let index = 0; index < found.length; index++) cells[index * 4 + channel] = found[index] === NONE ? 0 : found[index]!;
  }
  return { cells, hasLeaves };
}

/**
 *  Trunks and poles would draw long thin scratches. What casts a shadow is at least two metres and a half long in one direction,
 *  so a fence does and a pole does not.
 */
function findCasters(what: Uint8Array, heights: Uint16Array, width: number, height: number, metresPerPixel: number) {
  const solid = new Uint16Array(heights.length);
  for (let index = 0; index < heights.length; index++) solid[index] = what[index]! & 31 ? heights[index]! : 0;
  const best = new Uint16Array(heights.length);
  const length = Math.max(3, Math.round(2.5 / metresPerPixel));
  const line = new Uint16Array(Math.max(width, height));
  const low = new Uint16Array(line.length + length);
  const high = new Uint16Array(line.length);

  const open = (start: number, step: number, count: number) => {
    for (let index = 0; index < count; index++) line[index] = solid[start + index * step]!;
    // The lowest of each stretch that touches the line, then the highest of the stretches over each place
    slide(line, count, length, length - 1, false, low);
    slide(low, count + length - 1, length, 0, true, high);
    for (let index = 0; index < count; index++) {
      const at = start + index * step;
      if (high[index]! > best[at]!) best[at] = high[index]!;
    }
  };

  for (let row = 0; row < height; row++) open(row * width, 1, width);
  for (let column = 0; column < width; column++) open(column, width, height);
  for (let column = 0; column < width; column++) {
    open(column, width + 1, Math.min(width - column, height));
    open(column, width - 1, Math.min(column + 1, height));
  }
  for (let row = 1; row < height; row++) {
    open(row * width, width + 1, Math.min(width, height - row));
    open(row * width + width - 1, width - 1, Math.min(width, height - row));
  }
  return best;
}

/**
 *  The lowest point around each place, then the highest of those: what is narrower than the reach disappears, while a slope
 *  stays as it is.
 */
export function findGround({ width, height, surface, low }: Sheet, metresPerPixel: number): Ground {
  const REACH = 15;
  const cell = Math.max(1, Math.round(2 / metresPerPixel));
  const columns = Math.ceil(width / cell);
  const rows = Math.ceil(height / cell);
  let heights = new Float32Array(columns * rows).fill(NaN);
  for (let row = 0; row < height; row++)
    for (let column = 0; column < width; column++) {
      const index = (row * width + column) * 4;
      if (!(surface[index + 1]! & 31)) continue;
      const at = Math.floor(row / cell) * columns + Math.floor(column / cell);
      const value = surface[index]! / METRE + low;
      if (!(heights[at]! <= value)) heights[at] = value;
    }

  // Along rows when the stride is one, along columns otherwise
  const spread = (stride: number, wantsHigher: boolean) => {
    const next = new Float32Array(heights.length);
    const length = stride === 1 ? columns : rows;
    for (let index = 0; index < heights.length; index++) {
      const place = stride === 1 ? index % columns : Math.floor(index / columns);
      let best = NaN;
      for (let shift = -Math.min(REACH, place); shift <= Math.min(REACH, length - 1 - place); shift++) {
        const value = heights[index + shift * stride]!;
        if (Number.isNaN(best) || (wantsHigher ? value > best : value < best)) best = value;
      }
      next[index] = best;
    }
    heights = next;
  };
  for (const wantsHigher of [false, true]) {
    spread(1, wantsHigher);
    spread(columns, wantsHigher);
  }
  // Far from anything, the lowest of all will do
  return { columns, rows, cell, heights: heights.map((value) => (Number.isNaN(value) ? low : value)) };
}

/** From the valleys to the hills, without the few places that are far lower or higher */
export function findRange(sheets: Sheet[]): [number, number] {
  const found: number[] = [];
  for (const { surface, low } of sheets)
    for (let index = 0; index < surface.length; index += 4 * 61) if (surface[index + 1]! & TERRAIN) found.push(surface[index]! / METRE + low);
  if (found.length < 20) return [0, 10];
  const sorted = Float32Array.from(found).sort();
  const low = sorted[Math.floor(sorted.length * 0.02)]!;
  return [low, Math.max(low + 5, sorted[Math.floor(sorted.length * 0.98)]!)];
}
