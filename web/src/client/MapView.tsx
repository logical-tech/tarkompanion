import { type PointerEvent, type Ref, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type AtlasPlace, PLAN_LIMIT, type PlanStop, type QuestObjective, type RaidExit, type RaidFlare, type RaidMap, type RaidMate, type RaidPosition } from "../shared/types.ts";
import { explain, useAtlas, useAtlasPlace, useFlare, usePlan, useRaid, useRaidQuests, useSketch } from "./api.ts";
import { Glyph } from "./icons.tsx";
import { colors, LayerMenu, type Layers, useLayers } from "./MapLayers.tsx";
import { Marks, floorOf, place, unplace, useWaypoints } from "./MapMarks.tsx";
import { floorNames, nameOf } from "./mapNames.ts";
import { MapPicker } from "./MapPicker.tsx";
import { RouteLine } from "./MapRoute.tsx";
import { addQuests, arrange, exitStop, questStop, questStopId } from "./planner.ts";
import { blur, findSpots, type QuestSpot } from "./questSpots.ts";
import { RaidCrowd } from "./RaidCrowd.tsx";
import { RaidOps } from "./RaidOps.tsx";
import { go, useRoute } from "./route.ts";
import { RoutePanel } from "./RoutePanel.tsx";
import { Bones, Choice, Notice, toast } from "./ui.tsx";
import { t } from "./lang.ts";

/** Pixels on screen for each metre, and the point of the map in the middle, from 0 to 1 */
type Camera = { scale: number; x: number; y: number };

const MAX_SCALE = 12;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const noExits: RaidExit[] = [];
const noObjectives: QuestObjective[] = [];
const noSpots: QuestSpot[] = [];
const noStops: PlanStop[] = [];
const noFlares: RaidFlare[] = [];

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

function Arrow({ turn, color, label }: { turn: number; color: string; label: string }) {
  return (
    <svg viewBox="-12 -12 24 24" role="img" aria-label={label} className="absolute -top-4 -left-4 size-8 drop-shadow-[0_0_3px_black]" style={{ transform: `rotate(${turn}deg)` }}>
      <path d="M0 -10 L7 8 L0 4 L-7 8 Z" fill={color} stroke="#14110a" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}

function Mate({ mate, map, floor, width, height }: { mate: RaidMate; map: RaidMap; floor: number; width: number; height: number }) {
  const shown = useSmooth(mate) ?? mate;
  const spot = place(map, shown);
  return (
    <div className={`enter-fade absolute transition-opacity duration-150 ${floorOf(map, mate.y) === floor ? "" : "opacity-45"}`} style={{ left: spot.x * width, top: spot.y * height }}>
      <Arrow turn={shown.heading - map.turn * 90} color={colors.mates} label={mate.name} />
      <span aria-hidden className="absolute top-4 -translate-x-1/2 bg-black/75 px-1 text-[0.8rem] leading-tight font-semibold whitespace-nowrap" style={{ color: colors.mates }}>{mate.name}</span>
    </div>
  );
}

function Flare({ flare, map, floor, width, height }: { flare: RaidFlare; map: RaidMap; floor: number; width: number; height: number }) {
  const spot = place(map, flare);
  return (
    <div role="img" aria-label={t(`Flare di ${flare.name}`, `Flare by ${flare.name}`)} className={`enter-fade absolute ${flare.floor === floor ? "" : "opacity-55"}`} style={{ left: spot.x * width, top: spot.y * height, color: colors.flare }}>
      <span className="flare-ring absolute -top-8 -left-8 size-16 rounded-full border-[3px] border-current" />
      <span className="absolute -top-2 -left-2 size-4 rounded-full border-2 border-black bg-current shadow-[0_0_12px_3px_currentColor]" />
      <span className="absolute top-3.5 -translate-x-1/2 bg-black/75 px-1 text-[0.8rem] leading-tight font-semibold whitespace-nowrap">{flare.name}</span>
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
      if (floorOf(map, dots[index + 1]!) !== floor) continue;
      const spot = place(map, { x: dots[index]!, z: dots[index + 2]! });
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
  const { ref, map, position: latest, flares, layers, exits, spots, stops, done, isPlanning, isSmall, onTogglePlan, onStop } = props;
  const position = useSmooth(latest);
  const box = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [camera, setCamera] = useState<Camera | null>(null);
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
  const lastHeight = useRef(position?.y ?? null);
  if (layers.me && position) lastHeight.current = position.y;
  // The ground, when there is nobody to follow
  const myFloor = floorOf(map, lastHeight.current ?? 1.5);
  const floor = chosen ?? myFloor;
  const floors = changes.length ? (floorNames[map.name] ?? changes.map((_, index) => t(`Piano ${index + 1}`, `Floor ${index + 1}`))) : [];
  const [sizeX, sizeY] = map.turn % 2 ? [map.sizeZ, map.sizeX] : [map.sizeX, map.sizeZ];

  const me = position && layers.me ? place(map, position) : null;
  const smallest = size.width ? Math.min(size.width / sizeX, size.height / sizeY) : 0.1;
  // Opens on about 300 metres around the player, less inside a building
  const wanted = camera ?? (me ? { scale: size.width / (Math.max(sizeX, sizeY) < 300 ? 100 : 300), ...me } : { scale: smallest, x: 0.5, y: 0.5 });
  const view = { ...wanted, ...(follow && me ? me : {}), scale: clamp(wanted.scale, smallest, MAX_SCALE) };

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
    const scale = clamp(view.scale * factor, smallest, MAX_SCALE);
    const shift = follow ? 0 : 1 / view.scale - 1 / scale;
    setCamera({ scale, x: view.x + (atX * shift) / sizeX, y: view.y + (atY * shift) / sizeY });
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

  const onMove = (event: PointerEvent) => {
    const before = pointers.current.get(event.pointerId);
    if (!before) return;
    const now = { x: event.clientX, y: event.clientY };
    // A finger is never quite still
    if (press.current && Math.hypot(now.x - press.current.x, now.y - press.current.y) < 8) return;
    press.current = null;
    const other = [...pointers.current].find(([id]) => id !== event.pointerId)?.[1];
    pointers.current.set(event.pointerId, now);
    if (other) {
      const distance = (point: typeof now) => Math.max(1, Math.hypot(point.x - other.x, point.y - other.y));
      zoom(distance(now) / distance(before));
      return;
    }
    setFollow(false);
    setCamera({
      scale: view.scale,
      x: clamp(view.x - (now.x - before.x) / view.scale / sizeX, 0, 1),
      y: clamp(view.y - (now.y - before.y) / view.scale / sizeY, 0, 1),
    });
  };

  const width = sizeX * view.scale;
  const height = sizeY * view.scale;
  const left = size.width / 2 - view.x * width;
  const top = size.height / 2 - view.y * height;

  /** Null outside the map */
  const pointAt = (event: PointerEvent) => {
    const area = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - area.left - left) / width;
    const y = (event.clientY - area.top - top) / height;
    return x < 0 || x > 1 || y < 0 || y > 1 ? null : unplace(map, { x, y });
  };
  const onCancel = (event: PointerEvent) => {
    pointers.current.delete(event.pointerId);
    press.current = null;
  };
  const onUp = (event: PointerEvent) => {
    const point = press.current && pointAt(event);
    onCancel(event);
    if (!point) return;
    if (isFlaring) return flare.mutate({ ...point, floor });
    onStop({ id: `point:${Date.now()}`, kind: "point", name: t("Punto", "Point"), text: "", y: 0, floor, objectives: [], ...point });
  };

  const onAdd = (event: PointerEvent) => {
    const point = pointAt(event);
    if (!point) return;
    const id = String(Date.now());
    saveWaypoints([...waypoints, { id, name: t(`Punto ${waypoints.length + 1}`, `Point ${waypoints.length + 1}`), floor, ...point }]);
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
        className={`absolute inset-0 touch-none overflow-hidden bg-[#0e1313] select-none ${isAdding || isFlaring || isPlanning ? "cursor-crosshair" : "cursor-grab active:cursor-grabbing"}`}
        onPointerDown={(event) => {
          if (isAdding) return onAdd(event);
          event.currentTarget.setPointerCapture(event.pointerId);
          pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
          // Two fingers are there to zoom
          press.current = (isFlaring || isPlanning) && pointers.current.size === 1 ? { x: event.clientX, y: event.clientY } : null;
        }}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onCancel}
      >
        <div
          className="absolute origin-top-left overflow-hidden"
          style={{ width: map.width, height: map.height, transform: `translate(${left}px, ${top}px) scale(${width / map.width}, ${height / map.height})` }}
        >
          {map.savedAt === 0 ? <Sketch map={map} floor={floor} /> : <img
            src={`/api/maps/${map.name}?v=${map.savedAt}`}
            alt={t(`Mappa di ${nameOf(map.name)}${floors.length ? `, ${floors[floor]}` : ""}, nord in alto`, `Map of ${nameOf(map.name)}${floors.length ? `, ${floors[floor]}` : ""}, north up`)}
            draggable={false}
            className="absolute left-0 max-w-none"
            style={{ width: map.width, height: map.height * (changes.length + 1), top: -floor * map.height }}
          />}
        </div>
        {/* While a touch chooses a place, what is marked there must not take it */}
        <div className={`absolute isolate ${isAdding || isFlaring ? "pointer-events-none" : ""}`} style={{ left, top }}>
          {stops.length > 0 && <RouteLine map={map} stops={stops} done={done} floor={floor} width={width} height={height} />}
          <Marks
            map={map}
            floor={floor}
            level={lastHeight.current === null ? null : Math.round(lastHeight.current)}
            width={width}
            height={height}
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
        </div>
        {latest && layers.mates && (
          <div className="pointer-events-none absolute" style={{ left, top }}>
            {latest.mates?.map((mate) => <Mate key={mate.id} mate={mate} map={map} floor={floor} width={width} height={height} />)}
          </div>
        )}
        {me && position && (
          <div className={`enter-fade pointer-events-none absolute ${floor === myFloor ? "" : "opacity-40"}`} style={{ left: left + me.x * width, top: top + me.y * height }}>
            <Arrow turn={position.heading - map.turn * 90} color={colors.me} label={t("La tua posizione", "Your position")} />
          </div>
        )}
        <div className="pointer-events-none absolute" style={{ left, top }}>
          {flares.map((one) => <Flare key={one.id} flare={one} map={map} floor={floor} width={width} height={height} />)}
        </div>
      </div>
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
function MapDesk({ name, map, position, flares, place: known, layers, isOps }: { name: string; isOps: boolean; map: RaidMap; position: RaidPosition | null; flares: RaidFlare[]; place: AtlasPlace | undefined; layers: Layers }) {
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
  const [mode, setMode] = useState<Mode>(() => (readSaved(MODE) === "ops" ? "ops" : "map"));
  const changeMode = (next: Mode) => {
    setMode(next);
    try {
      localStorage.setItem(MODE, next);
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
        <LayerMenu layers={layers} isLive={isLive} mates={position?.mates?.length ?? null} quests={(place.data?.objectives ?? noObjectives).length} stops={plan.stops.length} onChange={setLayers} />
      </div>
      {map ? (
        <MapDesk key={name} isOps={isLive && mode === "ops"} name={name} map={map} position={position} flares={(isLive && raid.data?.flares) || noFlares} place={place.data} layers={layers} />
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
