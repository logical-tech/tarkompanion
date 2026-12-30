/** From where the map is looked at. Places are in metres from its top left corner, heights in those of the game. */

/** Degrees. Yaw is what is ahead, from north going right. Pitch goes from the horizon to straight down. */
export type Tilt = { yaw: number; pitch: number };
export const LEAST_PITCH = 18;
export const FROM_ABOVE = 90;

export type Spot = { left: number; top: number; isBehind: boolean };
type Vector = readonly [x: number, height: number, y: number];

const radians = (degrees: number) => (degrees * Math.PI) / 180;
const dot = (one: Vector, other: Vector) => one[0] * other[0] + one[1] * other[1] + one[2] * other[2];

/** What a drag of so many pixels is on the ground, in metres */
export function toGround({ yaw, pitch }: Tilt, scale: number, right: number, down: number) {
  const along = down / Math.max(0.35, Math.sin(radians(pitch)));
  const [sin, cos] = [Math.sin(radians(yaw)), Math.cos(radians(yaw))];
  return { x: (right * cos - along * sin) / scale, y: (right * sin + along * cos) / scale };
}

type View = {
  tilt: Tilt;
  /** Size of the window, in pixels */
  width: number;
  height: number;
  /** Pixels for each metre at the place in the middle */
  scale: number;
  x: number;
  y: number;
  ground: number;
  /** Heights are drawn this many times taller, from the base up */
  tall: number;
  base: number;
};

export class Camera {
  /** Pixels for each metre, at a metre from the eye */
  readonly focus: number;
  readonly eye: Vector;
  private readonly right: Vector;
  private readonly up: Vector;
  private readonly ahead: Vector;
  private readonly middle: number;

  constructor(readonly view: View) {
    const { tilt, width, height, scale, x, y } = view;
    const [sin, cos] = [Math.sin(radians(tilt.yaw)), Math.cos(radians(tilt.yaw))];
    const [high, flat] = [Math.sin(radians(tilt.pitch)), Math.cos(radians(tilt.pitch))];
    this.right = [cos, 0, sin];
    this.ahead = [sin * flat, -high, -cos * flat];
    this.up = [sin * high, flat, -cos * high];
    this.focus = Math.max(width, height) * 1.25;
    const far = this.focus / scale;
    this.middle = this.lift(view.ground);
    this.eye = [x - this.ahead[0] * far, this.middle - this.ahead[1] * far, y - this.ahead[2] * far];
  }

  lift(height: number) {
    return this.view.base + (height - this.view.base) * this.view.tall;
  }

  project(x: number, y: number, height: number): Spot {
    const way: Vector = [x - this.eye[0], this.lift(height) - this.eye[1], y - this.eye[2]];
    const depth = dot(way, this.ahead);
    if (depth < 0.5) return { left: -9999, top: -9999, isBehind: true };
    const near = this.focus / depth;
    return { left: this.view.width / 2 + dot(way, this.right) * near, top: this.view.height / 2 - dot(way, this.up) * near, isBehind: false };
  }

  /** Metres to the nearest place of a part of the map */
  distanceTo(left: number, top: number, width: number, height: number) {
    const x = Math.max(left - this.eye[0], 0, this.eye[0] - left - width);
    const y = Math.max(top - this.eye[2], 0, this.eye[2] - top - height);
    return Math.max(1, Math.hypot(x, y, this.eye[1] - this.middle));
  }

  /** False when a box is all on one side out of the window */
  sees(left: number, top: number, width: number, height: number, low: number, high: number) {
    const { width: wide, height: tall } = this.view;
    const out = [0, 0, 0, 0, 0];
    for (let corner = 0; corner < 8; corner++) {
      const way: Vector = [left + (corner & 1 ? width : 0) - this.eye[0], this.lift(corner & 2 ? high : low) - this.eye[1], top + (corner & 4 ? height : 0) - this.eye[2]];
      const depth = dot(way, this.ahead);
      const x = dot(way, this.right) * this.focus;
      const y = dot(way, this.up) * this.focus;
      if (x < (-wide / 2) * depth) out[0]!++;
      if (x > (wide / 2) * depth) out[1]!++;
      if (y < (-tall / 2) * depth) out[2]!++;
      if (y > (tall / 2) * depth) out[3]!++;
      if (depth < 0) out[4]!++;
    }
    return out.every((count) => count < 8);
  }

  /** For the graphics card, column after column. It takes heights already lifted. */
  toMatrix(farthest: number) {
    const { width, height } = this.view;
    const far = this.focus / this.view.scale;
    const near = Math.max(0.3, far * 0.04);
    const end = far + farthest;
    const rows = [
      [this.right, (2 * this.focus) / width],
      [this.up, (2 * this.focus) / height],
      [this.ahead, (end + near) / (end - near)],
      [this.ahead, 1],
    ] as const;
    const matrix = new Float32Array(16);
    rows.forEach(([way, size], row) => {
      for (let column = 0; column < 3; column++) matrix[column * 4 + row] = way[column]! * size;
      matrix[12 + row] = -dot(way, this.eye) * size;
    });
    matrix[14]! -= (2 * end * near) / (end - near);
    return matrix;
  }

  /** The first place met going from the eye through a point of the window. Heights are null outside the map. */
  pick(left: number, top: number, heightAt: (x: number, y: number) => number | null) {
    const [right, up] = [(left - this.view.width / 2) / this.focus, (this.view.height / 2 - top) / this.focus];
    const way = [0, 1, 2].map((axis) => this.ahead[axis]! + this.right[axis]! * right + this.up[axis]! * up) as unknown as Vector;
    const at = (far: number) => ({ x: this.eye[0] + way[0] * far, y: this.eye[2] + way[2] * far, height: this.eye[1] + way[1] * far });
    const isUnder = (far: number) => {
      const place = at(far);
      const height = heightAt(place.x, place.y);
      return height !== null && place.height <= this.lift(height);
    };
    const step = Math.max(0.25, this.focus / this.view.scale / 400);
    for (let far = step; far < 6000; far += step) {
      if (!isUnder(far)) continue;
      let [out, under] = [far - step, far];
      for (let turn = 0; turn < 6; turn++) {
        const half = (out + under) / 2;
        if (isUnder(half)) under = half;
        else out = half;
      }
      return at(under);
    }
    return null;
  }
}