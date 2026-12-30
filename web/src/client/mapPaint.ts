import type { RaidMap } from "../shared/types.ts";
import { Camera, type Tilt } from "./mapCamera.ts";
import { place } from "./MapMarks.tsx";
import { APRON, METRE, PART, type Ground, type Sheet, type Whole } from "./mapSheet.ts";
import type { SheetAnswer, SheetJob } from "./mapSheet.worker.ts";
import { boxPaintCode, boxPlaceCode, paintCode, quadCode, reliefPaintCode, reliefPlaceCode, showCode, showQuadCode } from "./mapShaders.ts";
import { BOX, cellNumber } from "./mapSlim.ts";
import { type Look, styles } from "./mapStyles.ts";

/** What to show: pixels of the page for each metre, and where the top left corner of the map is. With a tilt it is seen standing up. */
export type MapScene = { scale: number; left: number; top: number; width: number; height: number; floor: number; look: Look; parts: ReadonlySet<string>; tilt: Tilt | null };

type Area = { x: number; y: number; width: number; height: number };
/** A sheet on the graphics card: what was measured, and the picture made of it */
type Layer = {
  sheet: Sheet;
  ground: { texture: WebGLTexture; columns: number; rows: number; cell: number; heights: Float32Array } | null;
  surface: WebGLTexture;
  cover: WebGLTexture | null;
  /** The same without poles, beams and fences, and those as boxes */
  slim: { under: WebGLTexture; points: WebGLVertexArrayObject; values: WebGLBuffer; cells: Uint32Array } | null;
  /** Metres of the map it covers, without the pixels measured around it */
  area: Area;
  /** What the picture shows of it, in pixels measured, counted from the corner of the map */
  crop: Area;
  /** Only a piece of the picture of a whole floor, painted finer: what was measured belongs to the floor */
  isDraft: boolean;
  metres: [number, number];
  picture: WebGLTexture | null;
  /** Pixels of the picture for each one measured, on each side */
  factor: number;
  /** The look the picture was made with */
  painted: number;
  /** A picture being made, a few rows at a time. It takes the place of the old one when it is whole. */
  next: { picture: WebGLTexture; look: Look; lookId: number; isFlat: boolean; factor: number; row: number } | null;
  shownSince: number;
  usedAt: number;
  /** The highest thing in it, in metres */
  high: number;
  /** Heights of a whole floor, to know what is under a finger. None for a part. */
  heights: Uint16Array | null;
};
type Uniforms = Map<string, WebGLUniformLocation>;
type Program = { program: WebGLProgram; at: Uniforms };
/** A square of the map standing up, as a net of so many steps each way */
type Tile = Area & { layer: Layer; steps: number; far: number; depth: number; column: number; row: number };

const LOADING = 4;
const FADE = 220;
const FAINT = 0.22;
/** Of what is around a building, while one of its floors is shown: flat, and standing up */
const AROUND = 0.4;
const AROUND_DIM = 0.5;
const isTouch = matchMedia("(pointer: coarse)").matches;
const MOST_PARTS = isTouch ? 28 : 90;
/** Of memory for the parts, more or less */
const MOST_BYTES = (isTouch ? 160 : 640) * 1024 * 1024;
/** The picture gets finer than what was measured when seen from near, so that edges stay sharp */
const MOST_FACTOR = isTouch ? 2 : 3;
const MOST_DRAFT = isTouch ? 4 : 8;
/** Pixels measured that are painted all around a draft, so that no line shows between two */
const DRAFT_EDGE = 3;
/** Pixels painted in one frame, or the page would stop under the finger. Each graphics card finds its own number. */
const BUDGET = { first: isTouch ? 150_000 : 400_000, least: 40_000, most: 2_000_000 };
/** Steps of a net, and how many pixels of the screen one of them takes */
const NETS = [8, 16, 32, 64, 128];
const FINEST_NET = 128;
const STEP = isTouch ? 3.2 : 1.8;
/** How often a part is cut in four: down to single fine pixels */
const DEEPEST = 3;
/** On each side of a part, as many as the smallest tiles. Boxes are kept in order of these. */
const CELLS = 2 ** DEEPEST;
/** Metres of earth under the lowest place, where the map is cut */
const SLAB = 6;
/** Metres of wall that are shown, so that one can look into the rooms */
const WALL = 2.3;
const quarters = [0, 1, 2, 3];

/** Pixels of the screen for each one of the page */
const getDensity = () => Math.min(2, devicePixelRatio || 1);
/** Names of the parts as the mod on the server gives them, see PartKey in mod/Maps.cs */
const keyOf = (level: number, floor: number, column: number, row: number) => (level ? `${level}-${floor}-${column}-${row}` : `${floor}-${column}-${row}`);
const isFine = (key: string) => /^1-\d+-\d+-\d+$/.test(key);
/** The piece of a whole floor where the game has not measured that part yet */
const draftOf = (floor: number, column: number, row: number) => `draft-${floor}-${column}-${row}`;
/** One of the four finer parts that lie over a part */
const childOf = (floor: number, column: number, row: number, index: number) => keyOf(1, floor, column * 2 + (index & 1), row * 2 + (index >> 1));

const toRgb = (hex: string) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255);

/**
 *  Draws a measured map with the graphics card. First the whole of it, coarse, then over it the fine parts that are in sight.
 *  Each sheet is painted once for each look and then only moved, so following the player costs next to nothing. The same
 *  pictures are laid over the heights when the map stands up.
 */
export class MapPainter {
  readonly canvas = document.createElement("canvas");
  private readonly gl: WebGL2RenderingContext;
  private readonly paint: Program;
  private readonly show: Program;
  private readonly relief: Program;
  private readonly box: Program;
  private readonly nets = new Map<number, { points: WebGLVertexArrayObject; count: number }>();
  private readonly sharpen: EXT_texture_filter_anisotropic | null;
  private readonly target: WebGLFramebuffer;
  private readonly workers = Array.from({ length: (navigator.hardwareConcurrency ?? 2) > 4 ? 2 : 1 }, () => new Worker(new URL("./mapSheet.worker.ts", import.meta.url), { type: "module" }));
  private readonly asked = new Map<number, string>();
  private readonly failed = new Set<string>();
  private readonly parts = new Map<string, Layer>();
  private readonly nothing: WebGLTexture;
  private readonly noGround: WebGLTexture;
  private readonly largest: number;
  private readonly sizeX: number;
  private readonly sizeY: number;
  /** Metres of the map a building takes, and how many floors it has there */
  private readonly inside: (Area & { floors: number })[];
  private wholes: Layer[] = [];
  private range: [number, number] = [0, 10];
  private scene: MapScene | null = null;
  private lookText = "";
  private lookId = 0;
  private lastJob = 0;
  private frame = 0;
  private budget = BUDGET.first;
  /** When the last frame that painted something started */
  private paintedAt = 0;
  private isOver = false;
  /** Something is painted, and the page may stop saying to wait */
  private isShown = false;

  constructor(
    private readonly map: RaidMap,
    private readonly tell: { ready: () => void; failed: (reason: string) => void },
  ) {
    const gl = this.canvas.getContext("webgl2", { alpha: true, antialias: true, depth: true, premultipliedAlpha: true });
    if (!gl) throw new Error("no WebGL 2");
    this.gl = gl;
    this.canvas.addEventListener("webglcontextlost", (event) => {
      event.preventDefault();
      if (!this.isOver) this.tell.failed("lost");
    });
    [this.sizeX, this.sizeY] = map.turn % 2 ? [map.sizeZ, map.sizeX] : [map.sizeX, map.sizeZ];
    this.inside = (map.inside?.areas ?? []).map(([minX, minZ, maxX, maxZ, floors]) => {
      const [one, other] = [place(map, { x: minX!, z: minZ! }), place(map, { x: maxX!, z: maxZ! })];
      return { x: Math.min(one.x, other.x) * this.sizeX, y: Math.min(one.y, other.y) * this.sizeY, width: Math.abs(one.x - other.x) * this.sizeX, height: Math.abs(one.y - other.y) * this.sizeY, floors: floors! };
    });
    this.paint = this.build(quadCode, paintCode);
    this.show = this.build(showQuadCode, showCode);
    this.relief = this.build(reliefPlaceCode, reliefPaintCode);
    this.box = this.build(boxPlaceCode, boxPaintCode);
    this.sharpen = gl.getExtension("EXT_texture_filter_anisotropic");
    this.largest = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    this.target = gl.createFramebuffer()!;
    this.nothing = this.upload(gl.RGBA16UI, gl.RGBA_INTEGER, gl.UNSIGNED_SHORT, 1, 1, new Uint16Array(4));
    this.noGround = this.upload(gl.R32F, gl.RED, gl.FLOAT, 1, 1, new Float32Array(1));
    for (const worker of this.workers) {
      worker.onmessage = ({ data }: MessageEvent<SheetAnswer>) => this.receive(data);
      worker.onerror = () => this.tell.failed("worker");
    }
    this.ask("whole", `/api/maps/${map.name}/whole?v=${map.savedAt}`, map.width, map.height, true);
  }

  /** At once, so that the map moves together with what is marked on it */
  update(scene: MapScene) {
    this.scene = scene;
    // Trees and poles that stand are not painted on the ground too
    const lookText = JSON.stringify([scene.look, scene.tilt !== null]);
    if (lookText !== this.lookText) {
      this.lookText = lookText;
      this.lookId++;
    }
    this.draw();
    this.wake();
  }

  close() {
    this.isOver = true;
    cancelAnimationFrame(this.frame);
    for (const worker of this.workers) worker.terminate();
    this.gl.getExtension("WEBGL_lose_context")?.loseContext();
    this.canvas.remove();
  }

  /** Width and height are those of the whole floor, in pixels like those of the sheet */
  private ask(key: string, path: string, width: number, height: number, isWhole: boolean) {
    const metres = this.sizeX / width;
    const id = ++this.lastJob;
    this.asked.set(id, key);
    const [spanX, spanY] = this.getSpan();
    const grid = { pixel: [metres, (metres * this.sizeY * width) / (this.sizeX * height)] as [number, number], cell: [spanX / CELLS, spanY / CELLS] as [number, number], apron: isWhole ? 0 : APRON };
    this.workers[id % this.workers.length]!.postMessage({ id, url: new URL(path, location.href).href, grid, isWhole } satisfies SheetJob);
  }

  private receive({ id, whole, part, error }: SheetAnswer) {
    const key = this.asked.get(id);
    this.asked.delete(id);
    if (this.isOver || !key) return;
    if (whole) this.receiveWhole(whole);
    else if (part) {
      const finer = isFine(key) ? 2 : 1;
      this.parts.set(key, this.load(part, null, this.map.detailWidth * finer, this.map.detailHeight * finer, APRON, false));
    } else if (key === "whole") return this.tell.failed(error ?? "");
    else this.failed.add(key);
    this.wake();
  }

  private receiveWhole(whole: Whole) {
    this.range = whole.range;
    this.wholes = whole.sheets.map(({ sheet, ground }) => this.load(sheet, ground, this.map.width, this.map.height, 0, true));
  }

  private load(sheet: Sheet, ground: Ground | null, width: number, height: number, apron: number, isWhole: boolean): Layer {
    const { gl } = this;
    const { surface } = sheet;
    const metres: [number, number] = [this.sizeX / width, this.sizeY / height];
    const heights = isWhole ? new Uint16Array(surface.length / 4) : null;
    let highest = 0;
    for (let index = 0; index < surface.length; index += 4) {
      if (heights) heights[index >> 2] = sheet.slim ? sheet.slim.under[index >> 1]! : surface[index]!;
      if (surface[index + 1]! & 31 && surface[index + 3]! > highest) highest = surface[index + 3]!;
    }
    return {
      sheet: { ...sheet, surface: new Uint16Array(0), cover: sheet.cover && { ...sheet.cover, cells: new Uint16Array(0) }, slim: null },
      slim: sheet.slim && {
        under: this.upload(gl.RG16UI, gl.RG_INTEGER, gl.UNSIGNED_SHORT, sheet.width, sheet.height, sheet.slim.under),
        ...this.loadBoxes(sheet.slim.boxes.values),
        cells: sheet.slim.boxes.cells,
      },
      surface: this.upload(gl.RGBA16UI, gl.RGBA_INTEGER, gl.UNSIGNED_SHORT, sheet.width, sheet.height, surface),
      cover: sheet.cover && this.upload(gl.RGBA16UI, gl.RGBA_INTEGER, gl.UNSIGNED_SHORT, sheet.cover.width, sheet.cover.height, sheet.cover.cells),
      ground: ground && { ...ground, texture: this.upload(gl.R32F, gl.RED, gl.FLOAT, ground.columns, ground.rows, ground.heights) },
      area: {
        x: (sheet.left + apron) * metres[0],
        y: (sheet.top + apron) * metres[1],
        width: (sheet.width - 2 * apron) * metres[0],
        height: (sheet.height - 2 * apron) * metres[1],
      },
      metres,
      crop: { x: sheet.left, y: sheet.top, width: sheet.width, height: sheet.height },
      isDraft: false,
      picture: null,
      factor: 1,
      painted: 0,
      next: null,
      shownSince: 0,
      usedAt: performance.now(),
      high: highest / METRE + sheet.low,
      heights,
    };
  }

  private loadBoxes(list: Float32Array) {
    const { gl } = this;
    const points = gl.createVertexArray()!;
    const values = gl.createBuffer()!;
    gl.bindVertexArray(points);
    gl.bindBuffer(gl.ARRAY_BUFFER, values);
    gl.bufferData(gl.ARRAY_BUFFER, list, gl.STATIC_DRAW);
    for (const place of [0, 1]) {
      gl.enableVertexAttribArray(place);
      gl.vertexAttribDivisor(place, 1);
    }
    gl.bindVertexArray(null);
    return { points, values };
  }

  private addDraft(key: string) {
    const [floor, column, row] = key.split("-").slice(1).map(Number) as [number, number, number];
    const whole = this.wholes[floor]!;
    const [spanX, spanY] = this.getSpan();
    const area = { x: column * spanX, y: row * spanY, width: Math.min(spanX, this.sizeX - column * spanX), height: Math.min(spanY, this.sizeY - row * spanY) };
    const crop = {
      x: area.x / whole.metres[0] - DRAFT_EDGE,
      y: area.y / whole.metres[1] - DRAFT_EDGE,
      width: area.width / whole.metres[0] + 2 * DRAFT_EDGE,
      height: area.height / whole.metres[1] + 2 * DRAFT_EDGE,
    };
    this.parts.set(key, { ...whole, area, crop, isDraft: true, picture: null, next: null, painted: 0, factor: 1, shownSince: 0, heights: null });
  }

  private upload(internal: number, format: number, type: number, width: number, height: number, data: ArrayBufferView | null) {
    const { gl } = this;
    const texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, width, height, 0, format, type, data);
    for (const name of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, name, gl.NEAREST);
    for (const name of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, name, gl.CLAMP_TO_EDGE);
    return texture;
  }

  private build(vertex: string, fragment: string): Program {
    const { gl } = this;
    const program = gl.createProgram()!;
    for (const [type, code] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, code);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(shader) ?? "shader");
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(program) ?? "program");
    const at: Uniforms = new Map();
    for (let index = 0; index < (gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) ?? 0); index++) {
      const name = gl.getActiveUniform(program, index)!.name;
      at.set(name.replace("[0]", ""), gl.getUniformLocation(program, name)!);
    }
    return { program, at };
  }

  /** Where a floor of the building takes the place of the level around it */
  private getHoles(floor: number) {
    return floor > 0 ? this.inside.filter(({ floors }) => floors >= floor) : [];
  }

  /** Until the floor is painted the roof stays, or there would be nothing at all */
  private getOpenHoles(floor: number) {
    return this.wholes[floor]?.picture ? this.getHoles(floor) : [];
  }

  /** A sheet of the inside of a building is only as large as the building */
  private isOn(floor: number, { x, y, width, height }: Area) {
    const area = this.wholes[floor]?.area;
    return area !== undefined && x < area.x + area.width && y < area.y + area.height && x + width > area.x && y + height > area.y;
  }

  /** The sheets that make a floor, from below. What is under the streets lies over a faint picture of them, and a building in one of what is around. */
  private getWholes(floor: number): { layer: Layer; alpha: number }[] {
    const layer = this.wholes[floor];
    if (!layer) return [];
    if (floor > 0 && this.inside.length) return [{ layer: this.wholes[0]!, alpha: AROUND }, { layer, alpha: 1 }];
    const streets = this.wholes[floor + 1];
    return layer.sheet.kind === "under" && streets ? [{ layer: streets, alpha: FAINT }, { layer, alpha: 1 }] : [{ layer, alpha: 1 }];
  }

  /** Size of a part, in metres */
  private getSpan(): [number, number] {
    return [(PART * this.sizeX) / this.map.detailWidth, (PART * this.sizeY) / this.map.detailHeight];
  }

  /** The parts in sight, from the middle of the screen. Finer ones come after those they lie over. */
  private getWanted(scene: MapScene): string[] {
    const { detailWidth, detailHeight, width } = this.map;
    const near = scene.scale * getDensity();
    // Smaller than this the whole map has pixels enough
    if (!detailWidth || near * (this.sizeX / width) < 1.2) return [];
    const [spanX, spanY] = this.getSpan();
    const found: { key: string; far: number; level: number }[] = [];
    for (const level of near * (this.sizeX / detailWidth) < 1.1 ? [0] : [0, 1]) {
      const finer = level + 1;
      const across = (spanX * scene.scale) / finer;
      const down = (spanY * scene.scale) / finer;
      const first = [Math.max(0, Math.floor(-scene.left / across)), Math.max(0, Math.floor(-scene.top / down))] as const;
      const last = [
        Math.min(Math.ceil((detailWidth * finer) / PART) - 1, Math.floor((scene.width - scene.left) / across)),
        Math.min(Math.ceil((detailHeight * finer) / PART) - 1, Math.floor((scene.height - scene.top) / down)),
      ] as const;
      for (let row = first[1]; row <= last[1]; row++)
        for (let column = first[0]; column <= last[0]; column++) {
          const key = keyOf(level, scene.floor, column, row);
          const canUse = scene.parts.has(key) && !this.failed.has(key);
          const far = Math.hypot((column + 0.5) * across + scene.left - scene.width / 2, (row + 0.5) * down + scene.top - scene.height / 2);
          if (level === 0 && near * (this.sizeX / width) > 2.5) {
            // One already painted stays until what takes its place is
            const draft = draftOf(scene.floor, column, row);
            if (this.isOn(scene.floor, { x: column * spanX, y: row * spanY, width: spanX, height: spanY }) && (!canUse || (this.parts.has(draft) && !this.parts.get(key)?.picture))) found.push({ key: draft, level: -1, far });
          }
          if (!canUse) continue;
          if (level === 0 && quarters.every((index) => this.parts.get(childOf(scene.floor, column, row, index))?.picture)) continue;
          found.push({ key, level, far });
        }
    }
    return found
      .sort((one, other) => one.level - other.level || one.far - other.far)
      .slice(0, MOST_PARTS)
      .map(({ key }) => key);
  }

  /** How high the ground is, without what stands on it. Zero until the map is there. */
  private groundAt(x: number, y: number, floor: number) {
    const layer = this.wholes[floor];
    if (!layer) return 0;
    const { ground, sheet, metres } = layer;
    if (!ground) return sheet.ground;
    const at = (value: number, metre: number, count: number) => Math.min(count - 1, Math.max(0, value / (metre * ground.cell) - 0.5));
    const [column, row] = [at(x, metres[0], ground.columns), at(y, metres[1], ground.rows)];
    const [left, top] = [Math.floor(column), Math.floor(row)];
    const read = (shiftX: number, shiftY: number) => ground.heights[Math.min(ground.rows - 1, top + shiftY) * ground.columns + Math.min(ground.columns - 1, left + shiftX)]!;
    const mix = (one: number, other: number, part: number) => one + (other - one) * part;
    return mix(mix(read(0, 0), read(1, 0), column - left), mix(read(0, 1), read(1, 1), column - left), row - top);
  }

  /** The highest thing at a place of the map, or null outside it */
  heightAt(x: number, y: number, floor: number): number | null {
    const layer = this.wholes[floor];
    if (!layer?.heights || !(x >= 0 && y >= 0 && x < this.sizeX && y < this.sizeY)) return null;
    if (floor > 0 && this.inside.length && !this.getHoles(floor).some((hole) => x > hole.x && y > hole.y && x < hole.x + hole.width && y < hole.y + hole.height)) return this.heightAt(x, y, 0);
    if (layer.sheet.kind === "floor") return layer.sheet.ground;
    return layer.heights[Math.floor(y / layer.metres[1]) * layer.sheet.width + Math.floor(x / layer.metres[0])]! / METRE + layer.sheet.low;
  }

  /** The place in the middle of the window is the same with a tilt and without */
  cameraOf(scene: Pick<MapScene, "scale" | "left" | "top" | "width" | "height" | "floor">, tilt: Tilt, tall: number) {
    const x = (scene.width / 2 - scene.left) / scene.scale;
    const y = (scene.height / 2 - scene.top) / scene.scale;
    return new Camera({ tilt, width: scene.width, height: scene.height, scale: scene.scale, x, y, ground: this.groundAt(x, y, scene.floor), tall, base: this.range[0] });
  }

  /** Cuts what is in sight in tiles, the smaller the nearer, and says which parts would make them finer */
  private layOut(scene: MapScene, camera: Camera): { tiles: Tile[]; wanted: string[] } {
    const main = this.wholes[scene.floor];
    if (!main) return { tiles: [], wanted: [] };
    const [spanX, spanY] = this.getSpan();
    const partPixel = this.sizeX / this.map.detailWidth;
    const tiles: Tile[] = [];
    const wanted = new Map<string, number>();
    const density = getDensity();
    const canUse = (key: string) => scene.parts.has(key) && !this.failed.has(key);

    const visit = (floor: number, depth: number, column: number, row: number) => {
      const whole = this.wholes[floor]!;
      const [across, down] = [spanX / 2 ** depth, spanY / 2 ** depth];
      const area = { x: column * across, y: row * down, width: Math.min(across, this.sizeX - column * across), height: Math.min(down, this.sizeY - row * down) };
      if (area.width < 0.01 || area.height < 0.01 || !this.isOn(floor, area)) return;
      if (!camera.sees(area.x, area.y, area.width, area.height, whole.sheet.low - SLAB, Math.max(whole.high, whole.sheet.ground + 3))) return;
      const far = camera.distanceTo(area.x, area.y, area.width, area.height);
      /** Metres that one step of the net should be here */
      const step = (STEP * far) / (camera.focus * density);

      const key = keyOf(0, floor, column >> depth, row >> depth);
      const fineKey = depth ? keyOf(1, floor, column >> (depth - 1), row >> (depth - 1)) : null;
      const hasFine = fineKey ? canUse(fineKey) : quarters.some((index) => canUse(childOf(floor, column, row, index)));
      if (floor === scene.floor) {
        if (step < whole.metres[0] && canUse(key)) wanted.set(key, Math.min(far, wanted.get(key) ?? Infinity));
        const draft = draftOf(floor, column >> depth, row >> depth);
        if (step < whole.metres[0] * 0.7 && (!canUse(key) || (this.parts.has(draft) && !this.parts.get(key)?.picture))) wanted.set(draft, Math.min(far, wanted.get(draft) ?? Infinity));
        if (step < partPixel && fineKey && hasFine) wanted.set(fineKey, Math.min(far, wanted.get(fineKey) ?? Infinity));
      }

      const layer = [fineKey && this.parts.get(fineKey), this.parts.get(key), this.parts.get(draftOf(floor, column >> depth, row >> depth))].find((one) => one && one.picture) || whole;
      // A little finer than what was measured, with what lies between read as a curve
      const finest = layer.metres[0] / (isTouch ? 1 : layer === whole || layer.isDraft ? 4 : 2);
      const coarse = across / FINEST_NET;
      if (depth < DEEPEST && coarse > step * 1.4 && (coarse > finest * 1.01 || (!depth && hasFine && step < partPixel))) {
        for (const index of quarters) visit(floor, depth + 1, column * 2 + (index & 1), row * 2 + (index >> 1));
        return;
      }
      if (layer.picture) tiles.push({ ...area, layer, far, depth, column, row, steps: NETS.find((steps) => across / steps <= Math.max(step, finest * 1.01)) ?? FINEST_NET });
    };
    // Through the holes of a floor those below are seen, and around a building the level it stands in
    for (let floor = main.sheet.kind === "floor" ? 0 : scene.floor; floor <= scene.floor; floor++)
      for (let row = 0; row * spanY < this.sizeY; row++) for (let column = 0; column * spanX < this.sizeX; column++) visit(floor, 0, column, row);
    const keys = [...wanted].sort(([one, far], [other, further]) => Number(isFine(one)) - Number(isFine(other)) || far - further);
    return { tiles, wanted: keys.slice(0, MOST_PARTS).map(([key]) => key) };
  }

  private wake() {
    if (!this.frame && !this.isOver) this.frame = requestAnimationFrame(() => this.work());
  }

  /** What is still to be read and painted, a little in each frame */
  private work() {
    this.frame = 0;
    const { scene } = this;
    if (!scene || !this.wholes.length || this.gl.isContextLost()) return;
    const wanted = scene.tilt ? this.layOut(scene, this.cameraOf(scene, scene.tilt, scene.look.tall / 100)).wanted : this.getWanted(scene);

    const waiting = new Set(this.asked.values());
    for (const key of wanted) {
      if (this.parts.has(key) || waiting.has(key)) continue;
      if (key.startsWith("draft")) this.addDraft(key);
      else if (this.asked.size < LOADING) {
        const finer = isFine(key) ? 2 : 1;
        this.ask(key, `/api/maps/${this.map.name}/parts/${key}?v=${this.map.savedAt}`, this.map.detailWidth * finer, this.map.detailHeight * finer, false);
      }
    }

    const now = performance.now();
    const passed = now - this.paintedAt;
    if (passed < 21) this.budget = Math.min(BUDGET.most, this.budget * 1.2);
    else if (passed > 30 && passed < 400) this.budget = Math.max(BUDGET.least, this.budget * 0.6);
    let { budget } = this;
    const isStack = scene.tilt !== null && this.wholes[scene.floor]?.sheet.kind === "floor";
    const wholes = isStack ? this.wholes.slice(0, scene.floor + 1).reverse() : this.getWholes(scene.floor).map(({ layer }) => layer);
    const parts = wanted.flatMap((key) => this.parts.get(key) ?? []);
    // After a change of look, first what is in sight
    const layers = wholes.every(({ picture }) => picture) ? [...parts, ...wholes] : [...wholes, ...parts];
    let isBusy = false;
    for (const layer of layers) {
      layer.usedAt = now;
      const wish = this.getFactor(layer, scene);
      if (layer.painted === this.lookId && layer.factor >= wish) {
        isBusy ||= now - layer.shownSince < FADE;
        continue;
      }
      isBusy = true;
      if (budget <= 0) continue;
      budget -= this.paintSome(layer, scene, wish, budget);
      this.paintedAt = now;
    }
    this.forget(new Set(wanted));
    this.draw();
    if (isBusy) this.wake();
  }

  /** How much finer than measured a picture is worth being painted, as it is seen now */
  private getFactor(layer: Layer, scene: MapScene) {
    const near = layer.metres[0] * scene.scale * getDensity();
    if (layer.isDraft) return near < 5 ? Math.min(4, MOST_DRAFT) : MOST_DRAFT;
    if (near < 1.25) return 1;
    if (layer.heights) return isTouch || Math.max(layer.sheet.width, layer.sheet.height) * 2 > this.largest ? 1 : 2;
    return near < 2.5 ? 2 : MOST_FACTOR;
  }

  /** Bytes of a part on the graphics card */
  private weigh({ crop, isDraft, slim, factor, next }: Layer) {
    return crop.width * crop.height * ((isDraft ? 0 : slim ? 14 : 10) + 5.4 * (factor * factor + (next ? next.factor * next.factor : 0)));
  }

  private forget(wanted: Set<string>) {
    let bytes = 0;
    for (const layer of this.parts.values()) bytes += this.weigh(layer);
    const old = [...this.parts].filter(([key]) => !wanted.has(key)).sort(([, one], [, other]) => one.usedAt - other.usedAt);
    for (const [key, layer] of old) {
      if (this.parts.size <= MOST_PARTS && bytes <= MOST_BYTES) return;
      bytes -= this.weigh(layer);
      for (const texture of [layer.isDraft ? null : layer.surface, layer.isDraft ? null : layer.cover, layer.picture, layer.next?.picture]) if (texture) this.gl.deleteTexture(texture);
      if (layer.slim && !layer.isDraft) {
        this.gl.deleteTexture(layer.slim.under);
        this.gl.deleteBuffer(layer.slim.values);
        this.gl.deleteVertexArray(layer.slim.points);
      }
      this.parts.delete(key);
    }
  }

  /** Answers how many pixels it has painted */
  private paintSome(layer: Layer, scene: MapScene, factor: number, budget: number) {
    const { gl } = this;
    // One already begun is finished first, or nothing would ever show while a slider moves
    layer.next ??= {
      picture: this.upload(gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, Math.round(layer.crop.width * factor), Math.round(layer.crop.height * factor), null),
      look: scene.look,
      lookId: this.lookId,
      isFlat: scene.tilt === null,
      factor,
      row: 0,
    };
    const { next } = layer;
    const width = Math.round(layer.crop.width * next.factor);
    const height = Math.round(layer.crop.height * next.factor);
    const rows = Math.min(height - next.row, Math.max(8, Math.ceil(budget / width)));

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.target);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, next.picture, 0);
    gl.viewport(0, 0, width, height);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, next.row, width, rows);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    this.setPaint(this.paint, layer, next.look, next.isFlat);
    gl.uniform1f(this.paint.at.get("uFactor") ?? null, next.factor);
    gl.uniform2f(this.paint.at.get("uPicture") ?? null, width, height);
    gl.uniform1i(this.paint.at.get("uCrowns") ?? null, next.isFlat ? 1 : 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    next.row += rows;
    if (next.row >= height) {
      gl.bindTexture(gl.TEXTURE_2D, next.picture);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      if (this.sharpen) gl.texParameterf(gl.TEXTURE_2D, this.sharpen.TEXTURE_MAX_ANISOTROPY_EXT, isTouch ? 2 : 8);
      if (layer.picture) gl.deleteTexture(layer.picture);
      else layer.shownSince = matchMedia("(prefers-reduced-motion: reduce)").matches ? -FADE : performance.now();
      layer.picture = next.picture;
      layer.painted = next.lookId;
      layer.factor = next.factor;
      layer.next = null;
      if (!this.isShown) {
        this.isShown = true;
        this.tell.ready();
      }
    }
    return rows * width;
  }

  /** What both the painting and the standing map have to know of a sheet and of a look */
  private setPaint({ program, at }: Program, layer: Layer, look: Look, isFlat: boolean) {
    const { gl } = this;
    gl.useProgram(program);
    // The whole floor tells what lies beyond the edges of a part, and where the ground is
    const wide = layer.heights ? layer : this.wholes[this.floorOf(layer)]!;
    gl.uniform4f(at.get("uCrop") ?? null, layer.crop.x, layer.crop.y, layer.crop.width, layer.crop.height);
    const textures = [
      ["uSheet", layer.surface],
      ["uCover", layer.cover ?? this.nothing],
      ["uWide", wide.surface],
      ["uGround", wide.ground?.texture ?? this.noGround],
      ["uUnder", layer.slim?.under ?? this.nothing],
    ] as const;
    textures.forEach(([name, texture], unit) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.uniform1i(at.get(name) ?? null, unit);
    });
    gl.activeTexture(gl.TEXTURE0);

    const style = styles[look.style];
    const inks = style.ground.map((color, index) => toRgb((index === 3 && look.tints.road) || (index === 9 && look.tints.water) || (index === 13 && look.tints.rock) || color));
    const number = (name: string, value: number) => gl.uniform1f(at.get(name) ?? null, value);
    const flag = (name: string, value: boolean) => gl.uniform1i(at.get(name) ?? null, value ? 1 : 0);
    const color = (name: string, value: string) => gl.uniform3fv(at.get(name) ?? null, toRgb(value));
    const whole = (name: string, x: number, y: number) => gl.uniform2i(at.get(name) ?? null, x, y);

    const { sheet } = layer;
    gl.uniform1i(at.get("uKind") ?? null, ["open", "floor", "under"].indexOf(sheet.kind));
    whole("uOrigin", sheet.left, sheet.top);
    whole("uSize", sheet.width, sheet.height);
    whole("uWideOrigin", wide.sheet.left, wide.sheet.top);
    whole("uWideSize", wide.sheet.width, wide.sheet.height);
    gl.uniform2fv(at.get("uPixel") ?? null, layer.metres);
    gl.uniform2fv(at.get("uWidePixel") ?? null, wide.metres);
    number("uLow", sheet.low);
    number("uWideLow", wide.sheet.low);
    number("uUnit", 1 / METRE);
    number("uFloor", sheet.ground);
    flag("uHasCover", layer.cover !== null);
    flag("uHasUnder", !isFlat && layer.slim !== null);
    whole("uGroundSize", wide.ground?.columns ?? 1, wide.ground?.rows ?? 1);
    number("uGroundCell", wide.ground?.cell ?? 1);

    gl.uniform3fv(at.get("uInk") ?? null, inks.flat());
    color("uRoof", look.tints.roof ?? style.roof);
    color("uThing", style.thing);
    color("uWall", style.wall);
    color("uLeaves", style.leaves);
    color("uLine", style.line);
    color("uContour", style.contour);
    color("uUnseen", style.unseen);
    number("uRoofing", look.tints.roof ? Math.max(0.8, style.roofing) : style.roofing);
    flag("uHasRamp", style.ramp !== undefined);
    gl.uniform3fv(at.get("uRamp") ?? null, (style.ramp ?? [style.roof, style.roof, style.roof, style.roof]).flatMap(toRgb));
    gl.uniform2fv(at.get("uRange") ?? null, this.range);

    const from = (look.sunFrom * Math.PI) / 180;
    const slope = Math.tan((look.sunHeight * Math.PI) / 180);
    gl.uniform2f(at.get("uSun") ?? null, Math.sin(from), -Math.cos(from));
    number("uSunSlope", slope);
    number("uShadow", look.shadows ? look.shadowDepth / 100 : 0);
    number("uReach", Math.min(160, 90 / slope));
    number("uRelief", look.relief ? look.reliefDepth / 100 : 0);
    flag("uTrees", look.trees);
    flag("uGrain", look.grain);
    flag("uContours", look.contours);
    flag("uEdges", look.edges);
    flag("uWaterDepth", look.waterDepth);
    number("uBrightness", look.brightness / 100);
    number("uSaturation", look.saturation / 100);
  }

  private floorOf(layer: Layer) {
    for (const [key, one] of this.parts) if (one === layer) return Number(key.split("-").at(-3));
    return Math.max(0, this.wholes.indexOf(layer));
  }

  /** Points of a net and the triangles between them, with one more row all around that hangs down */
  private getNet(steps: number) {
    const known = this.nets.get(steps);
    if (known) return known;
    const { gl } = this;
    const across = steps + 3;
    const list = new Uint16Array((across - 1) ** 2 * 6);
    let at = 0;
    for (let row = 0; row < across - 1; row++)
      for (let column = 0; column < across - 1; column++) {
        const first = row * across + column;
        list.set([first, first + 1, first + across, first + 1, first + across + 1, first + across], at);
        at += 6;
      }
    const net = { points: gl.createVertexArray()!, count: list.length };
    gl.bindVertexArray(net.points);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, list, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    this.nets.set(steps, net);
    return net;
  }

  /** Poles, beams and fences of the tiles that lie over them */
  private drawBoxes(layer: Layer, tiles: Tile[], camera: Camera, prepare: (program: Program) => void) {
    if (!layer.slim) return;
    const { gl } = this;
    const { at } = this.box;
    const { points, values, cells } = layer.slim;
    this.setPaint(this.box, layer, this.scene!.look, false);
    prepare(this.box);
    gl.bindVertexArray(points);
    gl.bindBuffer(gl.ARRAY_BUFFER, values);
    const find = (cell: number) => {
      let [from, to] = [0, cells.length];
      while (from < to) {
        const half = (from + to) >> 1;
        if (cells[half]! < cell) from = half + 1;
        else to = half;
      }
      return from;
    };
    for (const { depth, column, row, far } of tiles) {
      const size = (CELLS >> depth) ** 2;
      const first = find(cellNumber(column, row) * size);
      const count = find((cellNumber(column, row) + 1) * size) - first;
      if (!count) continue;
      // Never thinner than a pixel of the screen, or they would twinkle
      gl.uniform1f(at.get("uLeast") ?? null, (1.1 * far) / (camera.focus * getDensity()));
      gl.vertexAttribPointer(0, 4, gl.FLOAT, false, BOX * 4, first * BOX * 4);
      gl.vertexAttribPointer(1, BOX - 4, gl.FLOAT, false, BOX * 4, (first * BOX + 4) * 4);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 30, count);
    }
  }

  private drawRelief(scene: MapScene, tilt: Tilt) {
    const { gl } = this;
    const { program, at } = this.relief;
    const { look } = scene;
    const tall = look.tall / 100;
    const camera = this.cameraOf(scene, tilt, tall);
    const byLayer = new Map<Layer, Tile[]>();
    // What is near hides what is far, which then costs little
    for (const tile of this.layOut(scene, camera).tiles.sort((one, other) => one.far - other.far)) {
      const own = byLayer.get(tile.layer);
      if (own) own.push(tile);
      else byLayer.set(tile.layer, [tile]);
    }

    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    const matrix = camera.toMatrix(Math.hypot(this.sizeX, this.sizeY) * 1.5);
    const holes = this.getOpenHoles(scene.floor);
    const corners = new Float32Array(holes.flatMap(({ x, y, width, height }) => [x, y, x + width, y + height]));
    /** What is around a building makes room for it, and is darker than it */
    const setAround = ({ at }: Program, layer: Layer) => {
      const isAround = this.inside.length > 0 && scene.floor > 0 && layer.sheet.kind === "open";
      if (corners.length) gl.uniform4fv(at.get("uHoles") ?? null, corners);
      gl.uniform1i(at.get("uHoleCount") ?? null, isAround ? holes.length : 0);
      gl.uniform1f(at.get("uDim") ?? null, isAround ? AROUND_DIM : 1);
    };
    const prepare = ({ at }: Program) => {
      gl.uniformMatrix4fv(at.get("uEye") ?? null, false, matrix);
      gl.uniform2f(at.get("uArea") ?? null, this.sizeX, this.sizeY);
      gl.uniform1f(at.get("uTall") ?? null, tall);
      gl.uniform1f(at.get("uBase") ?? null, this.range[0]);
    };
    gl.useProgram(program);
    prepare(this.relief);
    gl.uniform1f(at.get("uSlab") ?? null, (this.wholes[this.inside.length ? 0 : scene.floor]?.sheet.low ?? 0) - SLAB);
    for (const [layer, tiles] of byLayer) {
      this.drawBoxes(layer, tiles, camera, (program) => {
        prepare(program);
        setAround(program, layer);
      });
      this.setPaint(this.relief, layer, look, false);
      setAround(this.relief, layer);
      gl.activeTexture(gl.TEXTURE5);
      gl.bindTexture(gl.TEXTURE_2D, layer.picture);
      gl.uniform1i(at.get("uPicture") ?? null, 5);
      // Of the floors below only as much as it takes to know where one is
      const floor = this.floorOf(layer);
      const isUnder = layer.sheet.kind === "floor" && floor < scene.floor;
      if (isUnder) gl.uniform1f(at.get("uDim") ?? null, 0.4);
      // Its walls end where the floor above begins
      gl.uniform1f(at.get("uWallTop") ?? null, isUnder ? Math.min(WALL, Math.max(0.2, this.wholes[floor + 1]!.sheet.ground - layer.sheet.ground - 0.4)) : WALL);
      gl.activeTexture(gl.TEXTURE0);
      const passes = !look.trees || !layer.sheet.cover?.hasLeaves ? [0] : isTouch ? [0, 1] : [0, 1, 2];
      for (const pass of passes) {
        gl.uniform1i(at.get("uPass") ?? null, pass);
        for (const tile of tiles) {
          const net = this.getNet(tile.steps);
          gl.bindVertexArray(net.points);
          gl.uniform1i(at.get("uSteps") ?? null, tile.steps);
          gl.uniform1f(at.get("uFactor") ?? null, (layer.metres[0] * tile.steps) / tile.width);
          gl.uniform1f(at.get("uStep") ?? null, tile.width / tile.steps);
          gl.uniform4f(at.get("uTile") ?? null, tile.x, tile.y, tile.width, tile.height);
          gl.uniform1f(at.get("uHang") ?? null, layer.sheet.kind === "open" ? Math.max(1, (tile.width / tile.steps) * 3) : 0.1);
          gl.drawElements(gl.TRIANGLES, net.count, gl.UNSIGNED_SHORT, 0);
        }
      }
    }
    gl.bindVertexArray(null);
    gl.disable(gl.DEPTH_TEST);
  }

  private draw() {
    const { gl, scene } = this;
    if (!scene || gl.isContextLost()) return;
    const density = getDensity();
    const width = Math.max(1, Math.round(scene.width * density));
    const height = Math.max(1, Math.round(scene.height * density));
    if (this.canvas.width !== width || this.canvas.height !== height) Object.assign(this.canvas, { width, height });
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (scene.tilt) return this.drawRelief(scene, scene.tilt);

    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const { program, at } = this.show;
    gl.useProgram(program);
    gl.uniform1i(at.get("uPicture") ?? null, 0);

    const now = performance.now();
    const put = (layer: Layer, alpha: number) => {
      if (!layer.picture) return;
      const { area, metres, crop, factor } = layer;
      gl.bindTexture(gl.TEXTURE_2D, layer.picture);
      gl.uniform4f(
        at.get("uPlace") ?? null,
        ((scene.left + area.x * scene.scale) / scene.width) * 2 - 1,
        1 - ((scene.top + area.y * scene.scale) / scene.height) * 2,
        ((area.width * scene.scale) / scene.width) * 2,
        (-(area.height * scene.scale) / scene.height) * 2,
      );
      gl.uniform4f(
        at.get("uPart") ?? null,
        (area.x / metres[0] - crop.x) / crop.width,
        (area.y / metres[1] - crop.y) / crop.height,
        area.width / metres[0] / crop.width,
        area.height / metres[1] / crop.height,
      );
      gl.uniform2f(at.get("uTexels") ?? null, Math.round(crop.width * factor), Math.round(crop.height * factor));
      gl.uniform1i(at.get("uIsLarge") ?? null, (metres[0] / factor) * scene.scale * density > 1.05 ? 1 : 0);
      gl.uniform1f(at.get("uAlpha") ?? null, alpha * Math.min(1, Math.max(0, (now - layer.shownSince) / FADE)));
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };
    const holes = this.getOpenHoles(scene.floor);
    for (const { layer, alpha } of this.getWholes(scene.floor)) {
      put(layer, alpha);
      if (!holes.length || layer !== this.wholes[0]) continue;
      // The roof would show through the rooms
      gl.enable(gl.SCISSOR_TEST);
      for (const hole of holes) {
        const [from, to] = [hole.x, hole.x + hole.width].map((x) => Math.round((scene.left + x * scene.scale) * density)) as [number, number];
        const [upper, lower] = [hole.y, hole.y + hole.height].map((y) => Math.round((scene.top + y * scene.scale) * density)) as [number, number];
        gl.scissor(from, height - lower, to - from, lower - upper);
        gl.clear(gl.COLOR_BUFFER_BIT);
      }
      gl.disable(gl.SCISSOR_TEST);
    }
    for (const key of this.getWanted(scene)) {
      const layer = this.parts.get(key);
      if (layer) put(layer, 1);
    }
  }
}
