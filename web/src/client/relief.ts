/** The land behind the sign in page, drawn as lines of equal height. It answers to what is typed. */

import type { ReliefHead } from "../shared/types.ts";
import { isStill } from "./motion.ts";

export type Land = ReliefHead & { heights: Float32Array };
/** What the camera looks at: everything, one of the three places worth it, or that same place from very near */
export type Aim = "all" | "first" | "second" | "third" | "dive";

const REMEMBERED = "relief";
/** Heights are a little taller than they are, or from up there everything would look flat */
const TALLER = 1.3;
const WAVES = 6;

/** The same one again after the page has loaded once more. Without any map, hills that are nowhere. */
export async function loadLand(): Promise<Land> {
  try {
    const last = sessionStorage.getItem(REMEMBERED);
    const answer = await fetch(`/api/relief${last ? `?place=${encodeURIComponent(last)}` : ""}`);
    if (answer.status !== 200) return inventLand();
    const file = await answer.arrayBuffer();
    const length = new DataView(file).getUint32(0, true);
    const head = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 4, length))) as ReliefHead;
    const rises = new Int16Array(file, Math.ceil((4 + length) / 2) * 2);
    const heights = new Float32Array(rises.length);
    for (let index = 0, height = 0; index < rises.length; index++) {
      height = rises[index]! + (index % head.columns ? height : 0);
      heights[index] = height * head.step;
    }
    sessionStorage.setItem(REMEMBERED, head.place);
    return { ...head, heights: smooth(heights, head.columns) };
  } catch {
    return inventLand();
  }
}

/** Heights come in steps, which on flat ground would show as ragged lines. Walls stay sharp. */
function smooth(heights: Float32Array, columns: number) {
  let now = heights;
  for (let round = 0; round < 3; round++) {
    const next = now.slice();
    for (let index = columns + 1; index < now.length - columns - 1; index++) {
      const height = now[index]!;
      let [sum, count] = [height, 1];
      for (const other of [now[index - 1]!, now[index + 1]!, now[index - columns]!, now[index + columns]!, now[index - columns - 1]!, now[index - columns + 1]!, now[index + columns - 1]!, now[index + columns + 1]!])
        if (Math.abs(other - height) < 0.6) [sum, count] = [sum + other, count + 1];
      next[index] = sum / count;
    }
    now = next;
  }
  return now;
}

function inventLand(): Land {
  const [columns, rows, metres] = [360, 240, 2.9];
  const seed = Math.random() * 1000;
  const dice = (x: number, y: number) => {
    const value = Math.sin(x * 127.1 + y * 311.7 + seed) * 43758.5453;
    return value - Math.floor(value);
  };
  const noise = (x: number, y: number) => {
    const [left, top] = [Math.floor(x), Math.floor(y)];
    const [a, b] = [x - left, y - top].map((part) => part * part * (3 - 2 * part)) as [number, number];
    return (dice(left, top) * (1 - a) + dice(left + 1, top) * a) * (1 - b) + (dice(left, top + 1) * (1 - a) + dice(left + 1, top + 1) * a) * b;
  };
  const heights = Float32Array.from({ length: columns * rows }, (_, index) => {
    const [x, y] = [(index % columns) / 62, Math.floor(index / columns) / 62];
    return 62 * noise(x, y) ** 1.6 + 17 * noise(x * 2.7, y * 2.7) + 4 * noise(x * 7, y * 7);
  });
  return { place: "", columns, rows, metres, step: 1, spots: [[-150, -20], [40, 60], [240, -40]], heights };
}

const vertexShader = `#version 300 es
precision highp float;
uniform highp sampler2D uLand;
uniform mat4 uCamera;
uniform vec2 uSize;
uniform float uFront;
uniform ivec2 uNet;
out vec3 vPlace;
out vec2 vCell;
void main() {
  ivec2 size = textureSize(uLand, 0);
  ivec2 cell = min(ivec2(gl_VertexID % uNet.x, gl_VertexID / uNet.x) * uNet.y, size - 1);
  vec2 at = (vec2(cell) / vec2(size - 1) - 0.5) * uSize;
  float height = texelFetch(uLand, cell, 0).r * smoothstep(0.0, 1.0, clamp((uFront - length(at)) / 220.0, 0.0, 1.0));
  vPlace = vec3(at.x, height, at.y);
  vCell = vec2(cell);
  gl_Position = uCamera * vec4(at.x, height * ${TALLER}, at.y, 1.0);
}`;

const pixelShader = `#version 300 es
precision highp float;
uniform highp sampler2D uLand;
uniform vec2 uSize;
uniform float uFront;
uniform vec3 uSun;
uniform vec3 uEye;
uniform vec3 uGround;
uniform vec3 uLit;
uniform vec3 uLine;
uniform vec3 uBad;
/** Where each wave started, how far it is, and how strong. Below zero it says that something is wrong. */
uniform vec4 uWaves[${WAVES}];
in vec3 vPlace;
in vec2 vCell;
out vec4 color;

float heightAt(vec2 at) {
  ivec2 size = textureSize(uLand, 0);
  at = clamp(at, vec2(0), vec2(size) - 1.001);
  ivec2 cell = ivec2(at);
  vec2 part = at - vec2(cell);
  return mix(
    mix(texelFetch(uLand, cell, 0).r, texelFetch(uLand, cell + ivec2(1, 0), 0).r, part.x),
    mix(texelFetch(uLand, cell + ivec2(0, 1), 0).r, texelFetch(uLand, cell + ivec2(1), 0).r, part.x),
    part.y);
}

/** One line each whole value, as thin near as far. Where they would touch each other there are none. */
float lineAt(float value, float width) {
  float step = fwidth(value);
  return (1.0 - smoothstep(0.0, width * step, abs(fract(value - 0.5) - 0.5))) * (1.0 - smoothstep(0.35, 0.9, step));
}

void main() {
  float metres = uSize.x / float(textureSize(uLand, 0).x);
  vec3 normal = normalize(vec3(
    heightAt(vCell - vec2(1, 0)) - heightAt(vCell + vec2(1, 0)),
    2.0 * metres / ${TALLER},
    heightAt(vCell - vec2(0, 1)) - heightAt(vCell + vec2(0, 1))));
  float light = max(dot(normal, uSun), 0.0);
  vec3 paint = mix(uGround * 0.55, uLit, light * light) + uLine * (1.0 - normal.y) * light * 0.56;
  // A little off the round numbers, where floors made by hand like to be
  float level = vPlace.y - 0.37;
  paint += uLine * (lineAt(level / 1.5, 1.1) * 0.26 + lineAt(level / 7.5, 1.6) * 0.5);

  float away = length(vPlace.xz);
  paint += uLine * exp(-pow((away - uFront + 60.0) / 26.0, 2.0)) * 0.9;
  for (int index = 0; index < ${WAVES}; index++) {
    vec4 wave = uWaves[index];
    if (abs(wave.w) < 0.01) continue;
    float from = length(vPlace.xz - wave.xy) - wave.z;
    float strength = exp(-from * from / 90.0) + exp(min(from, 0.0) / 38.0) * step(from, 0.0) * 0.22;
    paint += (wave.w < 0.0 ? uBad : uLine) * strength * abs(wave.w);
  }

  vec2 inside = min(vPlace.xz + uSize * 0.5, uSize * 0.5 - vPlace.xz);
  float shown = smoothstep(0.0, min(130.0, min(uSize.x, uSize.y) * 0.18), min(inside.x, inside.y)) * exp(-pow(length(uEye - vPlace) / 900.0, 3.0)) * smoothstep(uFront + 20.0, uFront - 40.0, away);
  color = vec4(mix(uGround, paint, shown), 1.0);
}`;

/** Where it looks, from how far, how far down, and from which side */
type Camera = { x: number; y: number; z: number; far: number; tilt: number; turn: number };
type Wave = { x: number; z: number; strength: number; speed: number; from: number };

const multiply = (one: number[], other: number[]) =>
  Float32Array.from({ length: 16 }, (_, index) => [0, 1, 2, 3].reduce((sum, step) => sum + one[step * 4 + (index % 4)]! * other[(index >> 2) * 4 + step]!, 0));

export class Relief {
  private readonly gl: WebGL2RenderingContext;
  private readonly program: WebGLProgram;
  private readonly places = new Map<string, WebGLUniformLocation | null>();
  private readonly count: number;
  private readonly isStill = isStill();
  private readonly startedAt = performance.now();
  private readonly watcher: ResizeObserver;
  private readonly size: [number, number];
  private waves: Wave[] = [];
  private aim: Aim = "all";
  private last: Aim = "first";
  private camera: Camera;
  private pointer = [0, 0];
  private lean = [0, 0];
  private frame = 0;
  private drawnAt = performance.now();
  /** Pixels for each one of the page. It goes down where the graphics card cannot keep up. */
  private density: number;
  private slow = 0;

  /** Throws where there is no WebGL 2: the page is fine without */
  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly land: Land,
    /** After the first time the land is already up */
    private readonly isCalm: boolean,
  ) {
    const gl = canvas.getContext("webgl2", { antialias: true, powerPreference: "low-power" });
    if (!gl) throw new Error("no WebGL 2");
    this.gl = gl;
    this.size = [land.columns * land.metres, land.rows * land.metres];
    const isTouch = matchMedia("(pointer: coarse)").matches;
    this.density = Math.min(devicePixelRatio, isTouch ? 1.5 : 2);

    this.program = gl.createProgram();
    for (const [kind, text] of [[gl.VERTEX_SHADER, vertexShader], [gl.FRAGMENT_SHADER, pixelShader]] as const) {
      const shader = gl.createShader(kind)!;
      gl.shaderSource(shader, text);
      gl.compileShader(shader);
      gl.attachShader(this.program, shader);
    }
    gl.linkProgram(this.program);
    if (!gl.getProgramParameter(this.program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(this.program) ?? "shader");
    gl.useProgram(this.program);

    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, land.columns, land.rows, 0, gl.RED, gl.FLOAT, land.heights);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

    const step = isTouch ? 2 : 1;
    const [columns, rows] = [Math.ceil(land.columns / step), Math.ceil(land.rows / step)];
    this.count = (columns - 1) * (rows - 1) * 6;
    const net = new Uint32Array(this.count);
    for (let row = 0, at = 0; row < rows - 1; row++)
      for (let column = 0; column < columns - 1; column++, at += 6) {
        const corner = row * columns + column;
        net.set([corner, corner + 1, corner + columns, corner + 1, corner + columns + 1, corner + columns], at);
      }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, net, gl.STATIC_DRAW);
    gl.enable(gl.DEPTH_TEST);
    gl.uniform2i(this.at("uNet"), columns, step);
    gl.uniform2f(this.at("uSize"), ...this.size);

    const style = getComputedStyle(document.documentElement);
    const read = (name: string) => [1, 3, 5].map((start) => parseInt(spell(style.getPropertyValue(name)).slice(start, start + 2), 16) / 255) as [number, number, number];
    const ground = read("--color-ground");
    gl.uniform3f(this.at("uGround"), ...ground);
    gl.clearColor(...ground, 1);
    gl.uniform3f(this.at("uLit"), ...(read("--color-line").map((value) => value * 1.2) as [number, number, number]));
    gl.uniform3f(this.at("uLine"), ...read("--color-brass"));
    gl.uniform3f(this.at("uBad"), ...read("--color-bad"));

    const rest = this.findCamera("all");
    this.camera = this.isStill || isCalm ? rest : { ...rest, far: rest.far * 1.5, tilt: 0.95, turn: rest.turn - 0.4 };
    this.watcher = new ResizeObserver(() => this.isStill && this.draw(performance.now()));
    this.watcher.observe(canvas);
    if (!this.isStill) {
      addEventListener("pointermove", this.follow);
      this.frame = requestAnimationFrame(this.go);
    }
  }

  dispose() {
    cancelAnimationFrame(this.frame);
    removeEventListener("pointermove", this.follow);
    this.watcher.disconnect();
  }

  look(aim: Aim) {
    if (aim !== "all" && aim !== "dive") this.last = aim;
    this.aim = aim;
  }

  /** From what is being looked at. Every letter starts from a place of its own nearby. */
  wave(letter = 0, isBad = false) {
    if (this.isStill) return;
    const { x, z } = this.findCamera(this.aim);
    const shift = isBad ? 0 : 1;
    this.waves.push({ x: x + Math.sin(letter * 2.4) * 60 * shift, z: z + Math.cos(letter * 2.4) * 45 * shift, strength: isBad ? -0.8 : 0.5, speed: isBad ? 260 : 330, from: performance.now() });
    this.waves = this.waves.slice(-WAVES);
  }

  private at(name: string) {
    if (!this.places.has(name)) this.places.set(name, this.gl.getUniformLocation(this.program, name));
    return this.places.get(name)!;
  }

  private follow = (event: PointerEvent) => {
    if (event.pointerType === "mouse") this.pointer = [event.clientX / innerWidth - 0.5, event.clientY / innerHeight - 0.5];
  };

  private findCamera(aim: Aim): Camera {
    const spots = this.land.spots;
    const spot = (index: number) => spots[index] ?? spots[0] ?? ([0, 0] as [number, number]);
    const cameras: Record<Aim, Omit<Camera, "x" | "y" | "z"> & { spot: [number, number] }> = {
      all: { spot: [spot(0)[0] * 0.35, spot(0)[1] * 0.35], far: Math.min(...this.size) * 0.7, tilt: 0.62, turn: -0.35 },
      first: { spot: spot(0), far: 300, tilt: 0.7, turn: -0.75 },
      second: { spot: spot(1), far: 270, tilt: 0.64, turn: 0.05 },
      third: { spot: spot(2), far: 330, tilt: 0.6, turn: 0.55 },
      dive: { spot: spot(["first", "second", "third"].indexOf(this.last)), far: 80, tilt: 0.42, turn: 0.4 },
    };
    const { spot: [x, z], ...rest } = cameras[aim];
    const column = Math.round(x / this.land.metres + this.land.columns / 2);
    const row = Math.round(z / this.land.metres + this.land.rows / 2);
    return { x, z, y: (this.land.heights[row * this.land.columns + column] ?? 0) * TALLER, ...rest };
  }

  private go = (now: number) => {
    const passed = Math.min(0.05, (now - this.drawnAt) / 1000);
    this.slow = now - this.drawnAt > 26 && now - this.drawnAt < 200 ? this.slow + 1 : Math.max(0, this.slow - 1);
    if (this.slow > 30 && this.density > 0.75) [this.density, this.slow] = [this.density * 0.75, 0];
    this.drawnAt = now;

    const wanted = this.findCamera(this.aim);
    const share = 1 - Math.exp(-passed * (this.aim === "dive" ? 3.4 : 1.9));
    for (const key of Object.keys(wanted) as (keyof Camera)[]) this.camera[key] += (wanted[key] - this.camera[key]) * share;
    this.lean = this.lean.map((value, index) => value + (this.pointer[index]! - value) * (1 - Math.exp(-passed * 4)));
    this.draw(now);
    this.frame = requestAnimationFrame(this.go);
  };

  private draw(now: number) {
    const { gl, canvas, camera } = this;
    const [width, height] = [canvas.clientWidth, canvas.clientHeight];
    if (!width || !height) return;
    const [across, down] = [Math.round(width * this.density), Math.round(height * this.density)];
    if (canvas.width !== across || canvas.height !== down) [canvas.width, canvas.height] = [across, down];
    const seconds = (now - this.startedAt) / 1000;

    const turn = camera.turn + (this.isStill ? 0 : Math.sin(seconds * 0.09) * 0.16) + this.lean[0]! * 0.12;
    const tilt = camera.tilt + this.lean[1]! * 0.05;
    const back = [Math.sin(turn) * Math.cos(tilt), Math.sin(tilt), Math.cos(turn) * Math.cos(tilt)] as const;
    const eye = [camera.x + back[0] * camera.far, camera.y + back[1] * camera.far, camera.z + back[2] * camera.far] as const;
    const side = [Math.cos(turn), 0, -Math.sin(turn)] as const;
    const up = [back[1] * side[2], back[2] * side[0] - back[0] * side[2], -back[1] * side[0]] as const;
    const shift = (axis: readonly [number, number, number]) => -(axis[0] * eye[0] + axis[1] * eye[1] + axis[2] * eye[2]);
    const view = [side[0], up[0], back[0], 0, side[1], up[1], back[1], 0, side[2], up[2], back[2], 0, shift(side), shift(up), shift(back), 1];
    // What is looked at stays clear of the form: to its right, or above it on a phone
    const isWide = width >= 768;
    const zoom = 1 / Math.tan(0.42);
    const [near, far] = [2, 3000];
    const lens = [(zoom * height) / width, 0, 0, 0, 0, zoom, 0, 0, isWide ? -0.34 : 0, isWide ? 0 : -0.42, -(far + near) / (far - near), -1, 0, 0, (-2 * far * near) / (far - near), 0];

    gl.viewport(0, 0, across, down);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniformMatrix4fv(this.at("uCamera"), false, multiply(lens, view));
    gl.uniform3f(this.at("uEye"), ...eye);
    gl.uniform1f(this.at("uFront"), this.isStill || this.isCalm ? 5000 : 20 + Math.max(0, seconds - 0.15) ** 1.5 * 330);
    const hour = 0.9 + (this.isStill ? 0 : seconds * 0.11);
    gl.uniform3f(this.at("uSun"), Math.cos(hour) * 0.72, 0.62, Math.sin(hour) * 0.72);
    const waves = new Float32Array(WAVES * 4);
    this.waves.forEach(({ x, z, strength, speed, from }, index) => {
      const age = (now - from) / 1000;
      waves.set([x, z, age * speed, strength * Math.max(0, 1 - age / 1.5) ** 2], index * 4);
    });
    gl.uniform4fv(this.at("uWaves"), waves);
    gl.drawElements(gl.TRIANGLES, this.count, gl.UNSIGNED_INT, 0);
  }
}

/** The build shortens colours: #000 is #000000 */
const spell = (color: string) => {
  const text = color.trim();
  return text.length === 4 ? `#${[...text.slice(1)].map((digit) => digit + digit).join("")}` : text;
};
