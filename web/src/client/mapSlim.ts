/**
 *  Poles, beams, fences and railings. From above only their top is measured, and a net of points laid over the heights would make
 *  a pyramid of each. So the net goes under them, and they are drawn as boxes of their own.
 */

/** For each box: left, top, width and height on the map, then how high it ends and where it starts, in metres, and what it is made of */
export const BOX = 7;
/** Boxes in the order of their cells, with the cell of each. A tile of the map finds its own next to each other. */
export type Boxes = { values: Float32Array; cells: Uint32Array };
export type Slim = {
  /** Two a pixel: height and what is there, as if nothing slim stood on it */
  under: Uint16Array;
  boxes: Boxes;
};

const TERRAIN = 32;
const ROCK = 13;
const WOOD = 6;
/** Metres. What is narrower than this is slim, when it stands out by more than the least. */
const NARROW = 1.1;
const LEAST = 0.6;
/** What is higher and long is a beam, with air under it. All else goes down to the ground. */
const BEAM = 4.2;
const BEAM_THICK = 0.45;
/** A thing on a pole, as a street lamp: so high at least, and no longer than this. The pole itself is thin. */
const LAMP = { high: 2.6, long: 3.8, thick: 0.25, pole: 0.24 };
/** Branches of tall trees are measured one by one. Of all that wood only the trunk is drawn, unless it is lower than this. */
const TREE = { high: 3, long: 6, least: 0.04, trunk: 0.36 };
/** Of a corner cut off a large thing, which still belongs to it */
const CORNER = 0.7;
/** Tops as near as this are one box */
const LEVEL = 0.25;

/** Cells side by side get numbers near each other, and the four quarters of a square follow one another */
export function cellNumber(column: number, row: number) {
  let number = 0;
  for (let bit = 0; bit < 15; bit++) number += (((column >> bit) & 1) + 2 * ((row >> bit) & 1)) * 4 ** bit;
  return number;
}

/** The least and then the highest of squares of so many pixels: what is narrower goes away */
type Slide = (values: Uint16Array, count: number, length: number, margin: number, wantsHigher: boolean, out: Uint16Array) => void;
function level(heights: Uint16Array, width: number, height: number, length: number, slide: Slide) {
  const found = heights.slice();
  const line = new Uint16Array(Math.max(width, height) + length);
  const out = new Uint16Array(line.length + length);
  // Outside the sheet nothing is known, and it must not count as low
  const before = length >> 1;
  const pass = (start: number, step: number, count: number, wantsHigher: boolean) => {
    const shift = wantsHigher ? length - 1 - before : before;
    for (let index = 0; index < count + length - 1; index++) line[index] = found[start + Math.min(count - 1, Math.max(0, index - shift)) * step]!;
    slide(line, count + length - 1, length, 0, wantsHigher, out);
    for (let index = 0; index < count; index++) found[start + index * step] = out[index]!;
  };
  for (const wantsHigher of [false, true]) {
    for (let row = 0; row < height; row++) pass(row * width, 1, width, wantsHigher);
    for (let column = 0; column < width; column++) pass(column, width, height, wantsHigher);
  }
  return found;
}

type Input = {
  what: Uint8Array;
  heights: Uint16Array;
  /** The same without what is short in every direction, see findCasters */
  casters: Uint16Array;
  /** How high the leaves over a pixel are, or zero */
  leavesAt: (index: number) => number;
  /** Whether there are any a few metres around */
  isByLeaves: (index: number) => boolean;
  width: number;
  height: number;
  /** Where the sheet starts on the map, in pixels, and how many of them around it belong to its neighbours */
  left: number;
  top: number;
  apron: number;
  /** Metres for each pixel */
  pixel: [number, number];
  /** Metres for each cell */
  cell: [number, number];
  low: number;
  unit: number;
};

/** Null when there is nothing slim */
export function findSlim(input: Input, slide: Slide): Slim | null {
  const { what, casters, leavesAt, isByLeaves, width, height, apron, pixel, cell, low, unit } = input;
  let { heights } = input;
  const metre = Math.max(pixel[0], pixel[1]);
  const floor = level(heights, width, height, Math.max(2, Math.round(NARROW / metre)), slide);

  const least = LEAST / unit;
  const slim = new Uint8Array(heights.length);
  let count = 0;
  for (let index = 0; index < slim.length; index++) {
    const kind = what[index]!;
    if (!(kind & 31) || kind & TERRAIN || (kind & 31) === ROCK || heights[index]! - floor[index]! <= least) continue;
    slim[index] = 1;
    count++;
  }
  if (!count) return null;

  // A trunk ends inside its tree
  heights = heights.slice();
  for (let index = 0; index < slim.length; index++) {
    const leaves = slim[index] ? leavesAt(index) : 0;
    if (leaves) heights[index] = Math.min(heights[index]!, Math.max(floor[index]!, leaves - 1 / unit));
  }

  // The corners of a roof are narrow too, but go on at the same height
  const near = [-1, 1, -width, width, -width - 1, -width + 1, width - 1, width + 1];
  const isInside = (index: number, shift: number) => {
    const column = (index % width) + (((shift + width + 1) % width) - 1);
    const to = index + shift;
    return column >= 0 && column < width && to >= 0 && to < slim.length;
  };
  for (let turn = Math.round(CORNER / metre); turn > 0; turn--) {
    const back: number[] = [];
    for (let index = 0; index < slim.length; index++)
      if (slim[index] && near.some((shift) => isInside(index, shift) && !slim[index + shift] && what[index + shift]! & 31 && Math.abs(heights[index + shift]! - heights[index]!) * unit < 0.35)) back.push(index);
    if (!back.length) break;
    for (const index of back) slim[index] = 0;
  }

  // Under them goes on what is around them
  const under = new Uint16Array(heights.length * 2);
  let edge: number[] = [];
  const known = new Uint8Array(heights.length);
  for (let index = 0; index < slim.length; index++) {
    under[index * 2] = slim[index] ? floor[index]! : heights[index]!;
    under[index * 2 + 1] = what[index]!;
    if (!slim[index]) known[index] = 1;
    else if (near.some((shift) => isInside(index, shift) && !slim[index + shift])) edge.push(index);
  }
  while (edge.length) {
    const next: number[] = [];
    const found: [number, number][] = [];
    for (const index of edge) {
      if (known[index]) continue;
      // The lowest one around, or the foot of a pole would be roof
      let best = -1;
      for (const shift of near) if (isInside(index, shift) && known[index + shift] && (best < 0 || under[(index + shift) * 2]! < under[best * 2]!)) best = index + shift;
      if (best >= 0) found.push([index, under[best * 2 + 1]!]);
    }
    for (const [index, kind] of found) {
      known[index] = 1;
      under[index * 2 + 1] = kind;
    }
    for (const [index] of found) for (const shift of near) if (isInside(index, shift) && !known[index + shift]) next.push(index + shift);
    edge = next;
  }

  const beam = BEAM / unit;
  /** Metres from the top down to where a box ends. Zero goes down to the ground. */
  const thick = new Float32Array(heights.length);
  for (let index = 0; index < slim.length; index++) if (slim[index] && casters[index]! - floor[index]! > beam) thick[index] = BEAM_THICK;
  const boxes: { cell: number; box: number[] }[] = [];
  const addPole = (index: number, size: number, foot: number) => {
    const [x, y] = [(input.left + (index % width) + 0.5) * pixel[0], (input.top + Math.floor(index / width) + 0.5) * pixel[1]];
    boxes.push({
      cell: cellNumber(Math.floor(x / cell[0]), Math.floor(y / cell[1])),
      box: [x - size / 2, y - size / 2, size, size, heights[index]! * unit + low, foot * unit + low - 0.15, what[index]! & 31],
    });
  };
  const isOwn = (index: number) => {
    const [column, row] = [index % width, Math.floor(index / width)];
    return column >= apron && row >= apron && column < width - apron && row < height - apron;
  };

  // What touches is one thing
  const seen = new Uint8Array(heights.length);
  for (let first = 0; first < slim.length; first++) {
    if (!slim[first] || seen[first]) continue;
    const thing = [first];
    seen[first] = 1;
    for (let at = 0; at < thing.length; at++)
      for (const shift of near) {
        const next = thing[at]! + shift;
        if (!isInside(thing[at]!, shift) || !slim[next] || seen[next]) continue;
        seen[next] = 1;
        thing.push(next);
      }
    const columns = thing.map((index) => index % width);
    const rows = thing.map((index) => Math.floor(index / width));
    // Large ones are no lamps, and too many numbers for Math.min
    if (thing.length > 4000) continue;
    const [left, right, top, bottom] = [Math.min(...columns), Math.max(...columns), Math.min(...rows), Math.max(...rows)];
    const long = Math.hypot((right - left + 1) * pixel[0], (bottom - top + 1) * pixel[1]);
    const foot = Math.min(...thing.map((index) => floor[index]!));
    const high = Math.max(...thing.map((index) => heights[index]!));
    if ((what[first]! & 31) === WOOD && long < TREE.long && (high - foot) * unit > TREE.high && thing.some(isByLeaves)) {
      for (const index of thing) slim[index] = 0;
      const top = thing.find((index) => heights[index] === high)!;
      if (thing.length * pixel[0] * pixel[1] > TREE.least && isOwn(top)) addPole(top, TREE.trunk, foot);
      continue;
    }
    if (long < 0.8 || long > LAMP.long || (high - foot) * unit < LAMP.high) continue;
    for (const index of thing) thick[index] = LAMP.thick;
    // An arm goes up from its pole, so that is at the lower end. What lies at its foot is no arm, and what is of the neighbours is theirs.
    const [middleX, middleY] = [(left + right) / 2, (top + bottom) / 2];
    const canHold = thing.filter((index) => heights[index]! - foot > (high - foot) * 0.7 && isOwn(index));
    if (!canHold.length) continue;
    const isFar = (index: number) => Math.hypot(((index % width) - middleX) * pixel[0], (Math.floor(index / width) - middleY) * pixel[1]) > long * 0.3;
    const ends = canHold.filter(isFar);
    const pole = (ends.length ? ends : canHold).reduce((best, index) => (heights[index]! < heights[best]! ? index : best));
    addPole(pole, LAMP.pole, foot);
  }

  type Run = { from: number; to: number; row: number; rows: number; low: number; high: number; foot: number; kind: number; thick: number };
  let open: Run[] = [];
  const close = ({ from, to, row, rows, high, foot, kind, thick }: Run) => {
    const x = (input.left + from) * pixel[0];
    const y = (input.top + row) * pixel[1];
    const [across, down] = [(to - from) * pixel[0], rows * pixel[1]];
    const top = high * unit + low;
    boxes.push({
      cell: cellNumber(Math.floor((x + across / 2) / cell[0]), Math.floor((y + down / 2) / cell[1])),
      box: [x, y, across, down, top, thick ? top - thick : foot * unit + low - 0.15, kind],
    });
  };
  const same = LEVEL / unit;
  for (let row = apron; row < height - apron; row++) {
    const runs: Run[] = [];
    for (let column = apron; column < width - apron; column++) {
      const index = row * width + column;
      if (!slim[index]) continue;
      const top = heights[index]!;
      const last = runs.at(-1);
      if (last && last.to === column && last.thick === thick[index] && Math.max(last.high, top) - Math.min(last.low, top) <= same) {
        last.to++;
        last.low = Math.min(last.low, top);
        last.high = Math.max(last.high, top);
        last.foot = Math.min(last.foot, floor[index]!);
      } else runs.push({ from: column, to: column + 1, row, rows: 1, low: top, high: top, foot: floor[index]!, kind: what[index]! & 31, thick: thick[index]! });
    }
    // A run just like the one above makes that box longer, as far as the cell goes
    const above = new Map(open.map((run) => [run.from, run]));
    open = runs.map((run) => {
      const before = above.get(run.from);
      const [low, high] = before ? [Math.min(before.low, run.low), Math.max(before.high, run.high)] : [0, 0];
      if (!before || before.to !== run.to || before.thick !== run.thick || high - low > same || before.rows * pixel[1] > cell[1] / 2) return run;
      above.delete(run.from);
      return Object.assign(before, { rows: before.rows + 1, low, high, foot: Math.min(before.foot, run.foot) });
    });
    for (const run of above.values()) close(run);
  }
  for (const run of open) close(run);

  boxes.sort((one, other) => one.cell - other.cell);
  return { under, boxes: { values: Float32Array.from(boxes.flatMap(({ box }) => box)), cells: Uint32Array.from(boxes, ({ cell }) => cell) } };
}
