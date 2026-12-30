import { type KeyboardEvent, type PointerEvent, type Ref, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type AtlasPlace, MEASURED, PLAN_LIMIT, type PlanStop, type QuestObjective, type RaidExit, type RaidFlare, type RaidMap, type RaidMate, type RaidPosition } from "../shared/types.ts";
import { explain, useAtlas, useAtlasPlace, useFlare, usePlan, useRaid, useRaidQuests, useSketch } from "./api.ts";
import { Glyph } from "./icons.tsx";
import { LookMenu } from "./LookMenu.tsx";
import { Camera as Eye, FROM_ABOVE, LEAST_PITCH, type Tilt, toGround } from "./mapCamera.ts";
import { colors, LayerMenu, type Layers, useLayers } from "./MapLayers.tsx";
import { Marks, countFloors, floorNear, floorOf, floorUnder, place, plate, type Project, unplace, useWaypoints } from "./MapMarks.tsx";
import { floorNames, nameOf } from "./mapNames.ts";
import type { MapPainter } from "./mapPaint.ts";
import { MapPicker } from "./MapPicker.tsx";
import { MapPicture } from "./MapPicture.tsx";
import { RouteLine } from "./MapRoute.tsx";
import { type Look, useLook } from "./mapStyles.ts";
import { addQuests, arrange, exitStop, questStop, questStopId } from "./planner.ts";
import { blur, findSpots, type QuestSpot } from "./questSpots.ts";
import { RaidCrowd } from "./RaidCrowd.tsx";
import { RaidOps } from "./RaidOps.tsx";
import { go, useRoute } from "./route.ts";
import { RoutePanel } from "./RoutePanel.tsx";
import { Bones, Choice, Notice, toast } from "./ui.tsx";
import { locale, t } from "./lang.ts";

const megabytes = new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** Pixels on screen for each metre, and the point of the map in the middle, from 0 to 1 */
type Camera = { scale: number; x: number; y: number };

/** Closer than this there is nothing more to see, unless the map has finer pixels */
const maxScale = (map: RaidMap) => (map.detailWidth ? clamp((4.5 * map.detailWidth) / (map.turn % 2 ? map.sizeZ : map.sizeX), 12, 44) : 12);
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const noExits: RaidExit[] = [];
const noObjectives: QuestObjective[] = [];
const noSpots: QuestSpot[] = [];
const noStops: PlanStop[] = [];
const noFlares: RaidFlare[] = [];

/** How the map stands when nobody has turned it */
const usualTilt: Tilt = { yaw: 0, pitch: 50 };
const turnTo = (tilt: Tilt, yaw: number, pitch: number): Tilt => ({ ...tilt, yaw: ((yaw % 360) + 540) % 360 - 180, pitch: clamp(pitch, LEAST_PITCH, FROM_ABOVE) });
const isStill = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The tilt of the map, which rises when the 3D view is chosen and lies down again when it is left. Null while it is flat. */
function useTilt(is3d: boolean) {
  const [tilt, setTilt] = useState<Tilt | null>(is3d ? usualTilt : null);
  const now = useRef(tilt);
  /** As it was left, for the next time */
  const kept = useRef(usualTilt);
  const frame = useRef(0);
  const show = (next: Tilt | null) => {
    now.current = next;
    setTilt(next);
  };
  const glide = (to: Tilt, onEnd?: () => void) => {
    cancelAnimationFrame(frame.current);
    const from = now.current ?? { yaw: to.yaw, pitch: FROM_ABOVE };
    const start = performance.now();
    const step = (time: number) => {
      const part = isStill() ? 1 : clamp((time - start) / 550, 0, 1);
      const eased = 1 - (1 - part) ** 3;
      show({ yaw: from.yaw + (to.yaw - from.yaw) * eased, pitch: from.pitch + (to.pitch - from.pitch) * eased });
      if (part < 1) frame.current = requestAnimationFrame(step);
      else onEnd?.();
    };
    step(start);
  };
  useEffect(() => {
    if (is3d === (now.current !== null)) return;
    if (is3d) return glide(kept.current);
    kept.current = now.current ?? usualTilt;
    glide({ yaw: 0, pitch: FROM_ABOVE }, () => show(null));
  }, [is3d]);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  return {
    tilt,
    turn: (yaw: number, pitch: number) => {
      if (!now.current) return;
      cancelAnimationFrame(frame.current);
      show(turnTo(now.current, now.current.yaw + yaw, now.current.pitch + pitch));
    },
    toNorth: () => now.current && glide({ ...now.current, yaw: 0 }),
  };
}

const KNOWS = "map-3d-known";

type Moving = { x: number; y: number; z: number; heading: number };

/** Positions come a few times a second: move between them instead of jumping. Outside a raid there is none. */
function useSmooth<T extends Moving>(target: T | null): T | null {
  const [shown, setShown] = useState(target);
  const last = useRef(target);
  const { x, y, z, heading } = target ?? { x: 0, y: 0, z: 0, heading: 0 };

  useEffect(() => {
    const from = last.current;
    const show = (position: T | null) => {
      last.current = position;
      setShown(position);
    };
    // Too far to have walked there
    if (!target || !from || Math.hypot(x - from.x, z - from.z) > 30) return show(target);

    // The short way round, from 350 to 10 degrees too
    const turn = ((((heading - from.heading) % 360) + 540) % 360) - 180;
    const start = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const part = clamp((now - start) / 300, 0, 1);
      show({ ...target, x: from.x + (x - from.x) * part, z: from.z + (z - from.z) * part, heading: from.heading + turn * part });
      if (part < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
    // The same place read again is a new object, and must not start over
  }, [x, y, z, heading, !target]);

  return target && shown;
}

/** Always the same function, which does what the last one given would */
function useStable<A extends unknown[]>(run: (...args: A) => void) {
  const latest = useRef(run);
  useLayoutEffect(() => {
    latest.current = run;
  });
  return useCallback((...args: A) => latest.current(...args), []);
}

/** Flat is how much of its length is left going up the page, when it lies on a map seen from the side */
function Arrow({ turn, flat, color, label }: { turn: number; flat: number; color: string; label: string }) {
  return (
    <svg viewBox="-16 -16 32 32" role="img" aria-label={label} className="absolute -top-6 -left-6 size-12 drop-shadow-[0_1px_4px_black]" style={{ transform: `scaleY(${Math.max(0.55, flat)}) rotate(${turn}deg)` }}>
      <circle r="14" fill={color} fillOpacity="0.28" stroke={color} strokeOpacity="0.9" strokeWidth="1" />
      {["#fff", "#14110a", color].map((ink, index) => (
        <path key={ink} d="M0 -10 L7 8 L0 4 L-7 8 Z" fill={ink} stroke={ink} strokeWidth={5 - index * 2.2} strokeLinejoin="round" />
      ))}
    </svg>
  );
}

type Sight = { project: Project; yaw: number; flat: number };

function Mate({ mate, map, floor, sight }: { mate: RaidMate; map: RaidMap; floor: number; sight: Sight }) {
  const shown = useSmooth(mate) ?? mate;
  const { left, top } = sight.project(shown, shown.y);
  return (
    <div className={`enter-fade absolute transition-opacity duration-150 ${floorOf(map, mate) === floor ? "" : "opacity-45"}`} style={{ left, top }}>
      <Arrow turn={shown.heading - map.turn * 90 - sight.yaw} flat={sight.flat} color={colors.mates} label={mate.name} />
      <span aria-hidden className={`absolute top-6 -translate-x-1/2 ${plate}`} style={{ color: colors.mates }}>{mate.name}</span>
    </div>
  );
}

function Flare({ flare, floor, project }: { flare: RaidFlare; floor: number; project: Project }) {
  const { left, top } = project(flare, null);
  return (
    <div role="img" aria-label={t(`Flare di ${flare.name}`, `Flare by ${flare.name}`)} className={`enter-fade absolute ${flare.floor === floor ? "" : "opacity-55"}`} style={{ left, top, color: colors.flare }}>
      <span className="flare-ring absolute -top-8 -left-8 size-16 rounded-full border-[3px] border-current" />
      <span className="absolute -top-3 -left-3 size-6 rounded-full border-2 border-white bg-current shadow-[0_0_0_2px_#0c0e0a,0_0_16px_6px_currentColor]" />
      <span className={`absolute top-4.5 -translate-x-1/2 ${plate}`}>{flare.name}</span>
    </div>
  );
}

/** A map no game has drawn yet: where loot lies tells the shape of buildings and roads. Lines are 100 metres apart. */
function Sketch({ map, floor }: { map: RaidMap; floor: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const dots = useSketch(map.name).data;
  useEffect(() => {
    const paint = canvas.current?.getContext("2d");
    if (!paint) return;
    paint.clearRect(0, 0, map.width, map.height);
    const metre = map.width / (map.turn % 2 ? map.sizeZ : map.sizeX);
    paint.strokeStyle = "rgb(230 227 211 / 0.09)";
    paint.lineWidth = Math.max(1, metre * 0.4);
    paint.beginPath();
    for (let x = 100 * metre; x < map.width; x += 100 * metre) paint.rect(x, -1, 0, map.height + 2);
    for (let y = 100 * metre; y < map.height; y += 100 * metre) paint.rect(-1, y, map.width + 2, 0);
    paint.stroke();
    paint.fillStyle = "rgb(190 200 178 / 0.5)";
    for (let index = 0; dots && index < dots.length; index += 3) {
      const dot = { x: dots[index]!, y: dots[index + 1]!, z: dots[index + 2]! };
      if (floorOf(map, dot) !== floor) continue;
      const spot = place(map, dot);
      paint.beginPath();
      paint.arc(spot.x * map.width, spot.y * map.height, Math.max(1.5, metre * 0.9), 0, Math.PI * 2);
      paint.fill();
    }
  }, [map, floor, dots]);
  return <canvas ref={canvas} width={map.width} height={map.height} role="img" aria-label={t(`Schizzo di ${nameOf(map.name)}, nord in alto`, `Sketch of ${nameOf(map.name)}, north up`)} className="enter-fade absolute inset-0" />;
}

type CanvasControls = { look: (stop: PlanStop) => void };

function MapCanvas(props: {
  ref: Ref<CanvasControls>;
  map: RaidMap;
  /** Null outside the raid of this map */
  position: RaidPosition | null;
  flares: RaidFlare[];
  layers: Layers;
  look: Look;
  is3d: boolean;
  exits: RaidExit[];
  spots: QuestSpot[];
  stops: PlanStop[];
  done: Set<string>;
  isPlanning: boolean;
  /** Next to the state of the player, with only what is needed while playing */
  isSmall: boolean;
  onTogglePlan: () => void;
  /** Puts a stop in the route, or takes it out when it is already there */
  onStop: (stop: PlanStop) => void;
}) {
  const { ref, map, position: latest, flares, layers, look, is3d, exits, spots, stops, done, isPlanning, isSmall, onTogglePlan, onStop } = props;
  const position = useSmooth(latest);
  const box = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [camera, setCamera] = useState<Camera | null>(null);
  const [cannotPaint, setCannotPaint] = useState(false);
  /** Knows how high the map is, once it is there */
  const [painter, setPainter] = useState<MapPainter | null>(null);
  const { tilt, turn, toNorth } = useTilt(is3d && !cannotPaint);
  /** The pointer that turns the map instead of moving it */
  const turning = useRef<number | null>(null);
  const [needsHint, setNeedsHint] = useState(() => readSaved(KNOWS) === null);
  const turnByHand = (yaw: number, pitch: number) => {
    turn(yaw, pitch);
    if (!needsHint) return;
    setNeedsHint(false);
    try {
      localStorage.setItem(KNOWS, "1");
    } catch {
      // Private browsing: it is told again next time
    }
  };
  const [wantsFollow, setFollow] = useState(true);
  // Kept in the middle, a hidden player would still be easy to find
  const follow = wantsFollow && layers.me && position !== null;
  /** A floor chosen by hand, otherwise the one of the player */
  const [chosen, setChosen] = useState<number | null>(null);
  const [waypoints, saveWaypoints] = useWaypoints(map.name);
  /** The next touch on the map sets a point there */
  const [isAdding, setIsAdding] = useState(false);
  /** Every touch on the map fires a flare there, a drag still moves it */
  const [isFlaring, setIsFlaring] = useState(false);
  const flare = useFlare();
  const press = useRef<{ x: number; y: number } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const edited = waypoints.find((waypoint) => waypoint.id === editing);
  const [chosenSpot, setChosenSpot] = useState<string | null>(null);
  const read = spots.find((spot) => spot.key === chosenSpot);
  const planned = useMemo(() => new Set(stops.map(({ id }) => id)), [stops]);
  const openSpot = useStable((key: string) => {
    const spot = spots.find((one) => one.key === key);
    if (isPlanning && spot) return onStop(questStop(map, spot));
    setChosenSpot((open) => (open === key ? null : key));
    setEditing(null);
  });
  const openWaypoint = useStable((id: string) => {
    const waypoint = waypoints.find((one) => one.id === id);
    if (isPlanning && waypoint) return onStop({ id: `point:${id}`, kind: "point", name: waypoint.name || t("Punto", "Point"), text: "", x: waypoint.x, y: 0, z: waypoint.z, floor: waypoint.floor, objectives: [] });
    setEditing(id);
    setChosenSpot(null);
  });
  const openExit = useStable((exit: RaidExit) => onStop(exitStop(map, exit)));

  // One touch can only mean one thing
  useEffect(() => {
    if (!isPlanning) return;
    setIsAdding(false);
    setIsFlaring(false);
    setEditing(null);
    setChosenSpot(null);
  }, [isPlanning]);

  const changes = map.changes ?? [];
  // Neither the floor nor the names of the places may tell where a hidden player went
  const lastPlace = useRef(position);
  if (layers.me && position) lastPlace.current = position;
  const lastFloor = useRef<number | null>(null);
  // The ground, when there is nobody to follow
  const myFloor = lastPlace.current ? floorNear(map, lastPlace.current, lastFloor.current) : floorOf(map, { x: NaN, y: 1.5, z: NaN });
  const floor = chosen ?? myFloor;
  const floorCount = countFloors(map);
  const floors = floorCount > 1 ? (floorNames[map.name] ?? Array.from({ length: floorCount }, (_, index) => t(`Piano ${index + 1}`, `Floor ${index + 1}`))) : [];
  // One looked at by hand stays until the player who is followed takes the stairs
  useEffect(() => {
    if (lastFloor.current !== null && lastFloor.current !== myFloor && follow) setChosen(null);
    lastFloor.current = myFloor;
  }, [myFloor, follow]);
  const [sizeX, sizeY] = map.turn % 2 ? [map.sizeZ, map.sizeX] : [map.sizeX, map.sizeZ];

  const me = position && layers.me ? place(map, position) : null;
  const smallest = size.width ? Math.min(size.width / sizeX, size.height / sizeY) : 0.1;
  // Opens on about 300 metres around the player, less inside a building
  const wanted = camera ?? (me ? { scale: size.width / (Math.max(sizeX, sizeY) < 300 ? 100 : 300), ...me } : { scale: smallest, x: 0.5, y: 0.5 });
  const view = { ...wanted, ...(follow && me ? me : {}), scale: clamp(wanted.scale, smallest, maxScale(map)) };

  useLayoutEffect(() => {
    const element = box.current!;
    const measure = () => setSize({ width: element.clientWidth, height: element.clientHeight });
    // Before the first drawing, or the map would show up tiny for a moment
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Hidden, the player leaves the map where it was. Shown again, it is followed again.
  const wasShown = useRef(layers.me);
  const seen = useRef(view);
  useLayoutEffect(() => {
    if (wasShown.current === layers.me) {
      seen.current = view;
      return;
    }
    wasShown.current = layers.me;
    if (!layers.me) return setCamera(seen.current);
    setFollow(true);
    setChosen(null);
  });
  useImperativeHandle(ref, () => ({
    look: (stop) => {
      setFollow(false);
      setChosen(stop.floor);
      setCamera({ ...place(map, stop), scale: Math.max(view.scale, size.width / (Math.max(sizeX, sizeY) < 300 ? 100 : 300)) });
    },
  }));

  /** Zoom keeping still what is under a point, given in pixels from the middle */
  const zoom = (factor: number, atX = 0, atY = 0) => {
    const scale = clamp(view.scale * factor, smallest, maxScale(map));
    const shift = follow ? 0 : 1 / view.scale - 1 / scale;
    const at = tilt ? toGround(tilt, 1, atX, atY) : { x: atX, y: atY };
    setCamera({ scale, x: clamp(view.x + (at.x * shift) / sizeX, 0, 1), y: clamp(view.y + (at.y * shift) / sizeY, 0, 1) });
  };

  // React listens to the wheel passively, which would let the page scroll too
  const onWheel = useRef(zoom);
  useEffect(() => {
    onWheel.current = zoom;
  });
  useEffect(() => {
    const element = box.current!;
    const listen = (event: WheelEvent) => {
      event.preventDefault();
      const area = element.getBoundingClientRect();
      onWheel.current(Math.exp(-event.deltaY / 400), event.clientX - area.left - area.width / 2, event.clientY - area.top - area.height / 2);
    };
    element.addEventListener("wheel", listen, { passive: false });
    return () => element.removeEventListener("wheel", listen);
  }, []);

  /** By so many pixels */
  const move = (right: number, down: number) => {
    const on = tilt ? toGround(tilt, view.scale, right, down) : { x: right / view.scale, y: down / view.scale };
    setFollow(false);
    setCamera({ scale: view.scale, x: clamp(view.x - on.x / sizeX, 0, 1), y: clamp(view.y - on.y / sizeY, 0, 1) });
  };

  const onKey = (event: KeyboardEvent) => {
    if (event.target !== event.currentTarget || event.altKey || event.ctrlKey || event.metaKey) return;
    const way = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[event.key];
    if (way && event.shiftKey && tilt) turnByHand(way[0]! * -10, way[1]! * 6);
    else if (way) move(way[0]! * 80, way[1]! * 80);
    else if (event.key === "+" || event.key === "=") zoom(1.5);
    else if (event.key === "-") zoom(1 / 1.5);
    else return;
    event.preventDefault();
  };

  const onMove = (event: PointerEvent) => {
    const before = pointers.current.get(event.pointerId);
    if (!before) return;
    const now = { x: event.clientX, y: event.clientY };
    // A finger is never quite still
    if (press.current && Math.hypot(now.x - press.current.x, now.y - press.current.y) < 8) return;
    press.current = null;
    const other = [...pointers.current].find(([id]) => id !== event.pointerId)?.[1];
    pointers.current.set(event.pointerId, now);
    if (turning.current === event.pointerId) return turnByHand((before.x - now.x) * 0.35, (now.y - before.y) * 0.3);
    if (other) {
      if (tilt) {
        const angle = (point: typeof now) => (Math.atan2(point.y - other.y, point.x - other.x) * 180) / Math.PI;
        const twist = ((angle(now) - angle(before) + 540) % 360) - 180;
        turnByHand(-twist, (now.y - before.y) * 0.15);
      }
      const distance = (point: typeof now) => Math.max(1, Math.hypot(point.x - other.x, point.y - other.y));
      zoom(distance(now) / distance(before));
      return;
    }
    move(now.x - before.x, now.y - before.y);
  };

  const width = sizeX * view.scale;
  const height = sizeY * view.scale;
  const left = size.width / 2 - view.x * width;
  const top = size.height / 2 - view.y * height;

  const isFlat = tilt === null;
  const eye: Eye | null = tilt && painter ? painter.cameraOf({ scale: view.scale, left, top, ...size, floor }, tilt, look.tall / 100) : null;
  // Always the same while the flat map only moves, so what is marked on it is not made again
  const projectFlat = useCallback<Project>((point) => {
    const spot = place(map, point);
    return { left: spot.x * width, top: spot.y * height, isBehind: false };
  }, [map, width, height]);
  const project: Project = !eye || !painter ? projectFlat : (point, high) => {
    const spot = place(map, point);
    const [x, y] = [spot.x * sizeX, spot.y * sizeY];
    return eye.project(x, y, high ?? painter.heightAt(x, y, floor) ?? 0);
  };
  /** Where the marks are counted from: the corner of the map, or that of the window when the map stands up */
  const origin = isFlat ? { left, top } : { left: 0, top: 0 };
  const sight: Sight = { project, yaw: tilt?.yaw ?? 0, flat: tilt ? Math.sin((tilt.pitch * Math.PI) / 180) : 1 };
  const canMark = isFlat || eye !== null;

  const pictureLabel = t(`Mappa di ${nameOf(map.name)}${floors.length ? `, ${floors[floor]}` : ""}, nord in alto`, `Map of ${nameOf(map.name)}${floors.length ? `, ${floors[floor]}` : ""}, north up`);

  /** Null outside the map */
  const pointAt = (event: PointerEvent) => {
    const area = event.currentTarget.getBoundingClientRect();
    let x = (event.clientX - area.left - left) / width;
    let y = (event.clientY - area.top - top) / height;
    if (!isFlat) {
      const spot = painter && eye?.pick(event.clientX - area.left, event.clientY - area.top, (atX, atY) => painter.heightAt(atX, atY, floor));
      if (!spot) return null;
      [x, y] = [spot.x / sizeX, spot.y / sizeY];
    }
    return x < 0 || x > 1 || y < 0 || y > 1 ? null : unplace(map, { x, y });
  };
  const onCancel = (event: PointerEvent) => {
    pointers.current.delete(event.pointerId);
    press.current = null;
    turning.current = null;
  };
  const onUp = (event: PointerEvent) => {
    const point = press.current && pointAt(event);
    onCancel(event);
    if (!point) return;
    const own = floorUnder(map, floor, point);
    if (isFlaring) return flare.mutate({ ...point, floor: own });
    onStop({ id: `point:${Date.now()}`, kind: "point", name: t("Punto", "Point"), text: "", y: 0, floor: own, objectives: [], ...point });
  };

  const onAdd = (event: PointerEvent) => {
    const point = pointAt(event);
    if (!point) return;
    const id = String(Date.now());
    saveWaypoints([...waypoints, { id, name: t(`Punto ${waypoints.length + 1}`, `Point ${waypoints.length + 1}`), floor: floorUnder(map, floor, point), ...point }]);
    setIsAdding(false);
    openWaypoint(id);
  };

  return (
    <div className={`flex flex-col gap-3 ${isSmall ? "h-80 xl:h-96" : "h-[calc(100dvh-14rem)] min-h-80 sm:h-[calc(100dvh-10rem)]"}`}>
        {floors.length > 0 && (
          <Choice
            label={t("Piano", "Floor")}
            hideLabel
            value={String(floor)}
            options={floors.map((label, index) => ({ value: String(index), label }))}
            onChange={(value) => setChosen(Number(value))}
          />
        )}
      <div className="relative min-h-0 flex-1 border border-line">
      <div
        ref={box}
        tabIndex={0}
        role="group"
        aria-label={isFlat ? t("Mappa: le frecce la spostano, più e meno la ingrandiscono e riducono", "Map: arrows move it, plus and minus zoom") : t("Mappa in 3D: le frecce la spostano, con maiuscole la girano e inclinano, più e meno la ingrandiscono e riducono", "3D map: arrows move it, with shift they turn and tilt it, plus and minus zoom")}
        onKeyDown={onKey}
        onContextMenu={(event) => !isFlat && event.preventDefault()}
        className={`absolute inset-0 touch-none overflow-hidden bg-ground select-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brass ${isAdding || isFlaring || isPlanning ? "cursor-crosshair" : "cursor-grab active:cursor-grabbing"}`}
        onPointerDown={(event) => {
          const isTurning = !isFlat && (event.button === 2 || event.shiftKey || event.ctrlKey);
          if (isAdding && !isTurning) return onAdd(event);
          if (isTurning) turning.current = event.pointerId;
          event.currentTarget.setPointerCapture(event.pointerId);
          pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
          // Two fingers are there to zoom
          press.current = (isFlaring || isPlanning) && !isTurning && pointers.current.size === 1 ? { x: event.clientX, y: event.clientY } : null;
        }}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onCancel}
      >
        {map.version >= MEASURED && !cannotPaint ? <MapPicture
          map={map}
          floor={floor}
          look={look}
          tilt={tilt}
          onPainter={setPainter}
          label={pictureLabel}
          scale={view.scale}
          left={left}
          top={top}
          width={size.width}
          height={size.height}
          onFail={() => setCannotPaint(true)}
        /> : <div
          className="absolute origin-top-left overflow-hidden"
          style={{ width: map.width, height: map.height, transform: `translate(${left}px, ${top}px) scale(${width / map.width}, ${height / map.height})` }}
        >
          {map.savedAt === 0 || cannotPaint ? <Sketch map={map} floor={floor} /> : <img
            src={`/api/maps/${map.name}?v=${map.savedAt}`}
            alt={pictureLabel}
            draggable={false}
            className="absolute left-0 max-w-none"
            style={{ width: map.width, height: map.height * (changes.length + 1), top: -floor * map.height }}
          />}
        </div>}
        {/* While a touch chooses a place, what is marked there must not take it */}
        {canMark && <div className={`absolute isolate ${isAdding || isFlaring ? "pointer-events-none" : ""}`} style={origin}>
          {stops.length > 0 && <RouteLine project={project} stops={stops} done={done} floor={floor} isStanding={!isFlat} />}
          <Marks
            map={map}
            floor={floor}
            level={lastPlace.current && Math.round(lastPlace.current.y)}
            project={project}
            metre={view.scale}
            flat={sight.flat}
            isStanding={!isFlat}
            windowLeft={!isFlat ? 0 : width <= size.width + 1 ? -left : null}
            windowRight={!isFlat ? size.width : width <= size.width + 1 ? size.width - left : null}
            exits={exits}
            waypoints={waypoints}
            spots={spots}
            chosenSpot={chosenSpot}
            onWaypoint={openWaypoint}
            onSpot={openSpot}
            isPlanning={isPlanning}
            planned={planned}
            onExit={openExit}
          />
        </div>}
        {canMark && latest && layers.mates && (
          <div className="pointer-events-none absolute" style={origin}>
            {latest.mates?.map((mate) => <Mate key={mate.id} mate={mate} map={map} floor={floor} sight={sight} />)}
          </div>
        )}
        {canMark && me && position && (
          <div className={`enter-fade pointer-events-none absolute ${floor === myFloor ? "" : "opacity-40"}`} style={isFlat ? { left: left + me.x * width, top: top + me.y * height } : { left: project(position, position.y).left, top: project(position, position.y).top }}>
            <Arrow turn={position.heading - map.turn * 90 - sight.yaw} flat={sight.flat} color={colors.me} label={t("La tua posizione", "Your position")} />
          </div>
        )}
        {canMark && <div className="pointer-events-none absolute" style={origin}>
          {flares.map((one) => <Flare key={one.id} flare={one} floor={floor} project={project} />)}
        </div>}
      </div>
      {cannotPaint && !isFlaring && !isPlanning && !isAdding && !read && !edited && (
        <p role="status" className="enter-fade pointer-events-none absolute inset-x-3 top-3 border border-line bg-panel px-3 py-2 text-center text-pretty">
          {t("Questo browser non riesce a dipingere la mappa: resta lo schizzo. Prova a ricaricare la pagina o ad accendere l'accelerazione grafica.", "This browser cannot paint the map: the sketch stays. Try to reload the page or to turn on graphics acceleration.")}
        </p>
      )}
      {is3d && !cannotPaint && needsHint && !isFlaring && !isPlanning && !isAdding && !read && !edited && (
        <p role="status" className="enter-fade pointer-events-none absolute inset-x-3 top-3 border border-line bg-panel px-3 py-2 text-center text-pretty">
          {t("Tasto destro, o due dita, per girare e inclinare la mappa", "Right button, or two fingers, to turn and tilt the map")}
        </p>
      )}
      {isFlaring && (
        <p role="status" className={`enter-fade pointer-events-none absolute inset-x-3 top-3 border border-line bg-panel px-3 py-2 text-center text-pretty ${flare.isError ? "text-bad" : ""}`}>
          {flare.isError ? explain(flare.error) : t("Tocca la mappa: tutti nella raid vedono lì un raggio di luce", "Tap the map: everybody in the raid sees a beam of light there")}
        </p>
      )}
      {isPlanning && (
        <p role="status" className="enter-fade pointer-events-none absolute inset-x-3 top-3 border border-line bg-panel px-3 py-2 text-center text-pretty">
          {stops.length >= PLAN_LIMIT ? t(`Sono già ${PLAN_LIMIT} tappe, il massimo`, `There are ${PLAN_LIMIT} stops already, the most there can be`) : t("Tocca quest, uscite o un punto della mappa. Tocca di nuovo per togliere.", "Tap quests, exits or a point of the map. Tap again to remove.")}
        </p>
      )}
      {read && !isAdding && !isFlaring && !isPlanning && (
        <section aria-label={t("Obiettivo della quest", "Quest objective")} className="enter absolute inset-x-3 top-3 flex max-h-[60%] items-start gap-2 overflow-y-auto border border-line bg-panel py-2 pr-1 pl-4 sm:right-auto sm:w-96">
          <ul className="grid min-w-0 flex-1 gap-3 py-1.5">
            {read.objectives.map(({ id, quest, text }) => (
              <li key={id}>
                <p className="leading-tight font-semibold" style={{ color: colors.quests }}>{quest ?? t("Storia", "Story")}</p>
                <p className="mt-0.5 text-pretty">{text ?? t("Il gioco non descrive questo obiettivo.", "The game does not describe this objective.")}</p>
              </li>
            ))}
            <li>
              <button type="button" className="btn-quiet" onClick={() => onStop(questStop(map, read))}>{planned.has(questStopId(read)) ? t("Togli dal percorso", "Remove from the route") : t("Aggiungi al percorso", "Add to the route")}</button>
            </li>
          </ul>
          <button type="button" className="btn-bare" aria-label={t("Chiudi", "Close")} onClick={() => setChosenSpot(null)}><Glyph name="close" /></button>
        </section>
      )}
      {isAdding && (
        <p role="status" className="absolute inset-x-3 top-3 border border-line bg-panel px-3 py-2 text-center">{t("Tocca la mappa dove vuoi il punto", "Tap the map where you want the point")}</p>
      )}
      {edited && (
        <form
          key={edited.id}
          className="absolute inset-x-3 top-3 flex gap-2 border border-line bg-panel p-2 sm:right-auto sm:w-96"
          onSubmit={(event) => {
            event.preventDefault();
            setEditing(null);
          }}
        >
          <input
            className="field min-w-0 flex-1"
            aria-label={t("Nome del punto", "Name of the point")}
            maxLength={30}
            value={edited.name}
            onChange={(event) => saveWaypoints(waypoints.map((waypoint) => (waypoint.id === edited.id ? { ...waypoint, name: event.target.value } : waypoint)))}
          />
          <button type="button" className="btn-quiet" onClick={() => { saveWaypoints(waypoints.filter((waypoint) => waypoint.id !== edited.id)); setEditing(null); }}>{t("Elimina", "Delete")}</button>
          <button type="submit" className="btn">{t("Fatto", "Done")}</button>
        </form>
      )}
      <div className="absolute bottom-3 left-3 flex flex-col-reverse items-start gap-2 sm:flex-row">
        {!isSmall && <button
          type="button"
          className="btn-quiet bg-panel"
          onClick={() => {
            if (isPlanning) onTogglePlan();
            setIsAdding(!isAdding);
            setIsFlaring(false);
            setEditing(null);
            setChosenSpot(null);
          }}
        >
          {isAdding ? t("Annulla", "Cancel") : t("Segna punto", "Mark a point")}
        </button>}
        {/* An older mod in the game could not show it. It is the same that does not tell about the others. */}
        {latest?.mates && (
          <button
            type="button"
            aria-pressed={isFlaring}
            className="btn-quiet flex items-center gap-2 bg-panel aria-pressed:border-[#ff6a5a] aria-pressed:bg-[#4a1c17] aria-pressed:text-white"
            onClick={() => {
              if (isPlanning) onTogglePlan();
              setIsFlaring(!isFlaring);
              setIsAdding(false);
              setEditing(null);
              setChosenSpot(null);
              flare.reset();
            }}
          >
            <Glyph name="flare" />
            Flare
          </button>
        )}
      </div>
      <div className="absolute right-3 bottom-3 flex gap-2">
        {me && (!follow || floor !== myFloor) && (
          <button type="button" className="btn" onClick={() => { setFollow(true); setChosen(null); }}>{t("Segui me", "Follow me")}</button>
        )}
        {tilt && (
          <button type="button" className="btn-quiet grid min-w-11 place-items-center bg-panel px-0" aria-label={t("Nord in alto", "North up")} title={t("Nord in alto", "North up")} onClick={toNorth}>
            <svg viewBox="-12 -12 24 24" aria-hidden className="size-7" style={{ transform: `rotate(${-tilt.yaw}deg)` }}>
              <path d="M0 -10 L4 0 H-4 Z" fill="#e2574c" />
              <path d="M0 10 L4 0 H-4 Z" fill="currentColor" opacity="0.55" />
            </svg>
          </button>
        )}
        <button type="button" className="btn-quiet min-w-11 bg-panel" aria-label={t("Riduci", "Zoom out")} onClick={() => zoom(1 / 1.5)}>−</button>
        <button type="button" className="btn-quiet min-w-11 bg-panel" aria-label={t("Ingrandisci", "Zoom in")} onClick={() => zoom(1.5)}>+</button>
      </div>
      </div>
    </div>
  );
}

/** What there is to do on this map that cannot be drawn */
function Elsewhere({ objectives }: { objectives: QuestObjective[] }) {
  if (!objectives.length) return null;
  return (
    <section className="grid gap-3 border border-line bg-panel p-4">
      <h2 className="font-semibold">{t("Da fare qui, senza un punto", "To do here, without a point")}</h2>
      <ul className="grid gap-3">
        {objectives.map(({ id, quest, text, hasPlace }) => (
          <li key={id}>
            <p className="leading-tight font-semibold">{quest ?? t("Storia", "Story")}</p>
            <p className="mt-0.5 text-sm text-pretty text-muted">{text ?? t("Il gioco non descrive questo obiettivo.", "The game does not describe this objective.")}</p>
            {hasPlace && <p className="mt-0.5 text-sm">{t("Il posto non è ancora noto", "The place is not known yet")}</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** One map with all that is on it, the same in the raid and before it */
function MapDesk({ name, map, position, flares, place: known, layers, look, is3d, isOps }: { name: string; look: Look; is3d: boolean; isOps: boolean; map: RaidMap; position: RaidPosition | null; flares: RaidFlare[]; place: AtlasPlace | undefined; layers: Layers }) {
  const isLive = position !== null;
  const raidQuests = useRaidQuests(isLive);
  // The game itself knows best. One with an older mod says nothing.
  const objectives = (isLive && raidQuests.data?.length ? raidQuests.data : known?.objectives) ?? noObjectives;
  const spots = useMemo(() => findSpots(map, objectives, layers.questStyle), [map, objectives, layers.questStyle]);
  // Read again a few times a second, the same exits must not draw every name again
  const exitText = JSON.stringify((position?.exits?.length ? position.exits : known?.exits) ?? noExits);
  const exits = useMemo(() => JSON.parse(exitText) as RaidExit[], [exitText]);

  const plan = usePlan(name);
  const [isPlanning, setIsPlanning] = useState(false);
  const { stops } = plan;
  const shown = useMemo(() => (layers.questStyle === "area" ? stops.map((stop) => (stop.kind === "quest" ? blur(map, stop) : stop)) : stops), [map, stops, layers.questStyle]);
  const openText = known?.open.join();
  const done = useMemo(() => {
    const open = new Set(openText?.split(","));
    return new Set(openText === undefined ? [] : stops.filter((stop) => stop.objectives.length > 0 && !stop.objectives.some((id) => open.has(id))).map(({ id }) => id));
  }, [stops, openText]);
  const planned = new Set(stops.flatMap((stop) => stop.objectives));
  const missing = objectives.filter((objective) => objective.points.length > 0 && !planned.has(objective.id)).length;

  const me = layers.me ? position : null;
  const canvas = useRef<CanvasControls>(null);
  const box = useRef<HTMLDivElement>(null);
  const toggleStop = (stop: PlanStop) => {
    if (!plan.isReady) return;
    const stops = plan.read();
    if (stops.some(({ id }) => id === stop.id)) return plan.save(stops.filter(({ id }) => id !== stop.id));
    if (stops.length >= PLAN_LIMIT) return toast(t(`Al massimo ${PLAN_LIMIT} tappe.`, `${PLAN_LIMIT} stops at most.`), { tone: "bad" });
    const count = stops.filter(({ kind }) => kind === "point").length;
    plan.save([...stops, stop.kind === "point" && stop.name === t("Punto", "Point") ? { ...stop, name: `${stop.name} ${count + 1}` } : stop]);
  };

  const isDrawing = isPlanning && !isOps;
  const drawn = (
    <MapCanvas
      key={`${map.name}/${map.savedAt}`}
      ref={canvas}
      map={map}
      position={position}
      flares={flares}
      layers={layers}
      look={look}
      is3d={is3d}
      exits={exits}
      spots={layers.quests ? spots : noSpots}
      stops={layers.route || isDrawing ? shown : noStops}
      done={done}
      isPlanning={isDrawing}
      isSmall={isOps}
      onTogglePlan={() => setIsPlanning(!isPlanning)}
      onStop={toggleStop}
    />
  );
  if (isOps) return <RaidOps map={drawn} />;

  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div ref={box} className="scroll-mt-20">{drawn}</div>
      <aside className="grid gap-4">
        <RoutePanel
          stops={stops}
          shown={shown}
          done={done}
          me={me}
          isEditing={isPlanning}
          isReady={plan.isReady}
          error={plan.error && explain(plan.error)}
          missing={missing}
          onEdit={setIsPlanning}
          onSave={plan.save}
          onAddQuests={() => plan.save(addQuests(map, stops, objectives, spots, me))}
          onArrange={() => {
            const order = arrange(stops, me);
            if (order.every((stop, index) => stop.id === stops[index]?.id)) return toast(t("È già il giro più corto che trovo.", "This is already the shortest way I can find."));
            plan.save(order);
          }}
          onLook={(stop) => {
            canvas.current?.look(stop);
            // On a phone the list is below the map
            box.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
          }}
        />
        {position && <RaidCrowd crowd={position.crowd} />}
        <Elsewhere objectives={known?.placeless ?? noObjectives} />
        {map.savedAt === 0 && (
          <p className="text-sm text-pretty text-muted">
            {!position
              ? t("Questo è uno schizzo: i puntini sono i posti del loot. La mappa vera la disegna il gioco alla prima raid qui.", "This is a sketch: the dots are where loot lies. The game draws the real map on the first raid here.")
              : !position.drawable
                ? t("Questa mappa ha troppi ponti per disegnarla: resta lo schizzo, con i posti del loot.", "This map has too many decks to be drawn: the sketch stays, with where loot lies.")
                : t("Il gioco sta disegnando la mappa vera", "The game is drawing the real map") + (position.progress ? ` (${Math.round(position.progress * 100)}%).` : ".")}
          </p>
        )}
        {map.savedAt > 0 && map.version < MEASURED && (
          <p className="text-sm text-pretty text-muted">
            {position
              ? t("Il gioco sta ridisegnando questa mappa, più nitida", "The game is drawing this map again, sharper") + (position.progress ? ` (${Math.round(position.progress * 100)}%).` : ".")
              : t("Questa mappa è del vecchio tipo: alla prossima raid qui il gioco la rifà più nitida.", "This map is of the old kind: on the next raid here the game makes it again, sharper.")}
          </p>
        )}
        {name === "interchange" && map.savedAt > 0 && !map.inside && (
          <p className="text-sm text-pretty text-muted">
            {t("L'interno del centro commerciale non è ancora misurato: lo fa il gioco durante la prossima raid qui.", "The inside of the mall has not been measured yet: the game does it during the next raid here.")}
          </p>
        )}
        {map.done < map.total && (
          <p className="text-sm text-pretty text-muted tabular-nums">
            {position
              ? t(`Il gioco sta aggiungendo i dettagli, da quelli vicino a te: ${Math.floor((map.done / map.total) * 100)}%.`, `The game is adding details, from those near you: ${Math.floor((map.done / map.total) * 100)}%.`)
              : t(`I dettagli sono al ${Math.floor((map.done / map.total) * 100)}%: arrivano gli altri nelle prossime raid qui.`, `Details are at ${Math.floor((map.done / map.total) * 100)}%: the others come in the next raids here.`)}
          </p>
        )}
        {map.done >= map.total && (map.fineDone ?? 0) < (map.fineTotal ?? 0) && (
          <p className="text-sm text-pretty text-muted tabular-nums">
            {position
              ? t(`Il gioco sta aggiungendo i dettagli più fini, da quelli vicino a te: ${Math.floor((map.fineDone! / map.fineTotal!) * 100)}%.`, `The game is adding the finest details, from those near you: ${Math.floor((map.fineDone! / map.fineTotal!) * 100)}%.`)
              : t(`I dettagli più fini sono al ${Math.floor((map.fineDone! / map.fineTotal!) * 100)}%: arrivano gli altri nelle prossime raid qui.`, `The finest details are at ${Math.floor((map.fineDone! / map.fineTotal!) * 100)}%: the others come in the next raids here.`)}
          </p>
        )}
        {!position && known && (
          <p className="text-sm text-pretty text-muted">
            {known.explored
              ? t("Le uscite sono quelle viste nelle raid passate: ogni volta ne hai solo alcune, secondo da dove parti.", "Extracts are those seen in past raids: each time you only have some of them, depending on where you start.")
              : t("Uscite e zone delle quest compaiono dopo la prossima raid qui con il tuo PMC.", "Extracts and quest areas appear after the next raid here with your PMC.")}
          </p>
        )}
      </aside>
    </div>
  );
}

const LAST = "map-last";
const MODE = "map-mode";
const VIEW = "map-view";
type Mode = "map" | "ops";
const readSaved = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const readLast = () => readSaved(LAST);
/** The map of the last raid this page has jumped to */
let followed: string | null = null;

/** All the maps, and where the player is in the one of the raid. It lives only here, so looking at it means looking away from the game. */
export function MapView() {
  const raid = useRaid();
  const atlas = useAtlas();
  const { params } = useRoute();
  const [layers, setLayers] = useLayers();
  const { look, isChanged, change: changeLook, reset: resetLook } = useLook();
  const [mode, setMode] = useState<Mode>(() => (readSaved(MODE) === "ops" ? "ops" : "map"));
  const changeMode = (next: Mode) => {
    setMode(next);
    try {
      localStorage.setItem(MODE, next);
    } catch {
      // Private browsing: it lasts until the page is closed
    }
  };
  const [wants3d, setWants3d] = useState(() => readSaved(VIEW) === "3d");
  const changeView = (next: "2d" | "3d") => {
    setWants3d(next === "3d");
    try {
      localStorage.setItem(VIEW, next);
    } catch {
      // Private browsing: it lasts until the page is closed
    }
  };
  const here = raid.data?.position ? raid.data.place : null;

  // A raid that starts takes the page to its map, once
  const isNew = here !== null && here !== followed;
  useEffect(() => {
    if (raid.data) followed = here;
    if (isNew && params.zona) go("map", {}, true);
  }, [here, !raid.data]);

  const places = atlas.data?.places ?? [];
  const has = (one: string | null | undefined): one is string => one != null && (one === here || places.some((entry) => entry.name === one));
  const busiest = places.reduce<string | null>((best, entry) => (entry.quests > (places.find(({ name }) => name === best)?.quests ?? 0) ? entry.name : best), null);
  const name = [isNew ? here : params.zona, here, readLast(), busiest, "bigmap", places[0]?.name].find(has) ?? null;
  const isLive = name !== null && name === here;
  const place = useAtlasPlace(name, isLive);
  const plan = usePlan(name);
  useEffect(() => {
    if (!name) return;
    try {
      localStorage.setItem(LAST, name);
    } catch {
      // Private browsing: it opens on the usual one
    }
  }, [name]);

  if (raid.isPending || (!name && atlas.isPending)) return <Bones rows={1} height="h-[60dvh]" label={t("Un attimo…", "One moment…")} />;
  if (raid.isError && !raid.data) return <Notice tone="bad">{explain(raid.error)}</Notice>;
  if (!name) return atlas.isError ? <Notice tone="bad">{explain(atlas.error)}</Notice> : <Notice icon="map">{t("Questo server non ha mappe da mostrare.", "This server has no maps to show.")}</Notice>;

  const entry = places.find((one) => one.name === name);
  const map = (isLive ? raid.data?.map : null) ?? place.data?.map ?? entry?.map ?? null;
  const position = isLive ? raid.data!.position : null;
  // An old picture has no heights
  const canStand = map !== null && map.version >= MEASURED;
  const is3d = wants3d && canStand;
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <MapPicker places={places} name={name} here={here} onPick={(picked) => go("map", { zona: picked })} />
        {isLive ? (
          <>
            <span className="text-sm font-semibold text-good">In raid</span>
            <Choice<Mode>
              label={t("Modalità", "Mode")}
              hideLabel
              value={mode}
              options={[{ value: "map", label: t("Mappa", "Map") }, { value: "ops", label: t("Operativa", "Tactical") }]}
              onChange={changeMode}
            />
          </>
        ) : here ? (
          <button type="button" className="btn enter-fade" onClick={() => go("map", { zona: here })}>{t("Torna alla raid", "Back to the raid")}</button>
        ) : null}
        <div className="relative ml-auto flex shrink-0 items-center gap-1.5 max-[23rem]:[&_button[aria-expanded]>svg]:hidden sm:gap-2">
          {/* A server with an older mod does not say it, and a sketch takes no room */}
          {!!map?.bytes && (
            <span className="text-xs whitespace-nowrap text-muted tabular-nums sm:mr-1 sm:text-sm" title={t("Spazio che questa mappa occupa sul disco del server", "Room this map takes on the disk of the server")}>
              <span className="sr-only">{t("Spazio su disco: ", "Room on the disk: ")}</span>
              {/* On a phone there is no room for more */}
              <span className="sm:hidden">{Math.max(1, Math.round(map.bytes / 1024 ** 2))} MB</span>
              <span className="max-sm:hidden">{megabytes.format(map.bytes / 1024 ** 2)} MB</span>
            </span>
          )}
          {canStand && (
            <Choice<"2d" | "3d">
              label={t("Vista", "View")}
              hideLabel
              value={is3d ? "3d" : "2d"}
              options={[{ value: "2d", label: "2D" }, { value: "3d", label: "3D" }]}
              onChange={changeView}
            />
          )}
          <LookMenu map={map} look={look} is3d={is3d} isChanged={isChanged} onChange={changeLook} onReset={resetLook} />
          <LayerMenu layers={layers} isLive={isLive} mates={position?.mates?.length ?? null} quests={(place.data?.objectives ?? noObjectives).length} stops={plan.stops.length} onChange={setLayers} />
        </div>
      </div>
      {map ? (
        <MapDesk key={name} isOps={isLive && mode === "ops"} name={name} map={map} position={position} flares={(isLive && raid.data?.flares) || noFlares} place={place.data} layers={layers} look={look} is3d={is3d} />
      ) : isLive && mode === "ops" ? (
        <RaidOps map={<Notice icon="map">{t("Di questa mappa non c'è ancora un disegno.", "There is no drawing of this map yet.")}</Notice>} />
      ) : place.isError ? (
        <Notice tone="bad">{explain(place.error)}</Notice>
      ) : atlas.data?.complete === false || place.isPending ? (
        <Bones rows={1} height="h-[60dvh]" label={t("Leggo le mappe…", "Reading the maps…")} />
      ) : (
        <Notice icon="map">{t("Di questa mappa non si sa ancora niente: comparirà dopo la prima raid.", "Nothing is known about this map yet: it will appear after the first raid.")}</Notice>
      )}
    </div>
  );
}
