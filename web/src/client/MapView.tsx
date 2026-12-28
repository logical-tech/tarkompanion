import { type PointerEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { RaidExit, RaidMap, RaidPosition } from "../shared/types.ts";
import { explain, useRaid } from "./api.ts";
import { Marks, floorOf, place, unplace, useWaypoints } from "./MapMarks.tsx";
import { RaidCrowd } from "./RaidCrowd.tsx";
import { Bones, Choice, Notice } from "./ui.tsx";
import { t } from "./lang.ts";

const names: Record<string, string> = {
  bigmap: "Customs",
  woods: "Woods",
  shoreline: "Shoreline",
  interchange: "Interchange",
  rezervbase: "Reserve",
  lighthouse: "Lighthouse",
  tarkovstreets: "Streets of Tarkov",
  sandbox: "Ground Zero",
  sandbox_high: "Ground Zero",
  sandbox_start: "Ground Zero",
  terminal: "Terminal",
  factory4_day: "Factory",
  factory4_night: "Factory",
  factory4: "Factory",
  factory_event: "Factory",
  laboratory_dark: "The Lab",
  laboratory_event: "The Lab",
  laboratory: "The Lab",
  labyrinth: "The Labyrinth",
  icebreaker: "Icebreaker",
};
/** From the lowest */
const floorNames: Record<string, string[]> = {
  sandbox: [t("Sotterranei", "Underground"), t("Strade", "Streets")],
  factory4: [t("Tunnel", "Tunnels"), t("Terra", "Ground floor"), t("1° piano", "Upper floor 1"), t("2° piano", "Upper floor 2")],
  factory_event: [t("Tunnel", "Tunnels"), t("Terra", "Ground floor"), t("1° piano", "Upper floor 1"), t("2° piano", "Upper floor 2")],
  laboratory: [t("Tecnico", "Technical"), t("Terra", "Ground floor"), t("1° piano", "Upper floor 1")],
  laboratory_event: [t("Tecnico", "Technical"), t("Terra", "Ground floor"), t("1° piano", "Upper floor 1")],
};
export const nameOf = (location: string) => names[location.toLowerCase()] ?? location;

/** Pixels on screen for each metre, and the point of the map in the middle, from 0 to 1 */
type Camera = { scale: number; x: number; y: number };

const MAX_SCALE = 12;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

const noExits: RaidExit[] = [];

/** Positions come a few times a second: move between them instead of jumping */
function useSmooth(target: RaidPosition) {
  const [shown, setShown] = useState(target);
  const last = useRef(target);
  const { x, y, z, heading } = target;

  useEffect(() => {
    const from = last.current;
    const show = (position: RaidPosition) => {
      last.current = position;
      setShown(position);
    };
    // Too far to have walked there
    if (Math.hypot(x - from.x, z - from.z) > 30) return show(target);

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
  }, [x, y, z, heading]);

  return shown;
}

function MapCanvas({ map, position: latest }: { map: RaidMap; position: RaidPosition }) {
  const position = useSmooth(latest);
  const box = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [camera, setCamera] = useState<Camera | null>(null);
  const [follow, setFollow] = useState(true);
  /** A floor chosen by hand, otherwise the one of the player */
  const [chosen, setChosen] = useState<number | null>(null);
  const [waypoints, saveWaypoints] = useWaypoints(map.name);
  /** The next touch on the map sets a point there */
  const [isAdding, setIsAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const edited = waypoints.find((waypoint) => waypoint.id === editing);

  // Read again a few times a second, the same exits must not draw every name again
  const exitText = JSON.stringify(latest.exits ?? noExits);
  const exits = useMemo(() => JSON.parse(exitText) as RaidExit[], [exitText]);

  const changes = map.changes ?? [];
  const myFloor = floorOf(map, position.y);
  const floor = chosen ?? myFloor;
  const floors = changes.length ? (floorNames[map.name] ?? changes.map((_, index) => t(`Piano ${index + 1}`, `Floor ${index + 1}`))) : [];
  const [sizeX, sizeY] = map.turn % 2 ? [map.sizeZ, map.sizeX] : [map.sizeX, map.sizeZ];

  const me = place(map, position);
  const smallest = size.width ? Math.min(size.width / sizeX, size.height / sizeY) : 0.1;
  // Opens on about 300 metres around the player, less inside a building
  const wanted = camera ?? { scale: size.width / (Math.max(sizeX, sizeY) < 300 ? 100 : 300), ...me };
  const view = { ...wanted, ...(follow ? me : {}), scale: clamp(wanted.scale, smallest, MAX_SCALE) };

  useLayoutEffect(() => {
    const element = box.current!;
    const observer = new ResizeObserver(() => setSize({ width: element.clientWidth, height: element.clientHeight }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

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
  const onUp = (event: PointerEvent) => pointers.current.delete(event.pointerId);

  const width = sizeX * view.scale;
  const height = sizeY * view.scale;
  const left = size.width / 2 - view.x * width;
  const top = size.height / 2 - view.y * height;

  const onAdd = (event: PointerEvent) => {
    const area = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - area.left - left) / width;
    const y = (event.clientY - area.top - top) / height;
    if (x < 0 || x > 1 || y < 0 || y > 1) return;
    const id = String(Date.now());
    saveWaypoints([...waypoints, { id, name: t(`Punto ${waypoints.length + 1}`, `Point ${waypoints.length + 1}`), floor, ...unplace(map, { x, y }) }]);
    setIsAdding(false);
    setEditing(id);
  };

  return (
    <div className="flex h-[calc(100dvh-14rem)] min-h-80 flex-col gap-3 sm:h-[calc(100dvh-10rem)]">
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
        className={`absolute inset-0 touch-none overflow-hidden bg-[#0e1313] select-none ${isAdding ? "cursor-crosshair" : "cursor-grab active:cursor-grabbing"}`}
        onPointerDown={(event) => {
          if (isAdding) return onAdd(event);
          event.currentTarget.setPointerCapture(event.pointerId);
          pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
        }}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
      >
        <div
          className="absolute origin-top-left overflow-hidden"
          style={{ width: map.width, height: map.height, transform: `translate(${left}px, ${top}px) scale(${width / map.width}, ${height / map.height})` }}
        >
          <img
            src={`/api/maps/${map.name}?v=${map.savedAt}`}
            alt={t(`Mappa di ${nameOf(map.name)}${floors.length ? `, ${floors[floor]}` : ""}, nord in alto`, `Map of ${nameOf(map.name)}${floors.length ? `, ${floors[floor]}` : ""}, north up`)}
            draggable={false}
            className="absolute left-0 max-w-none"
            style={{ width: map.width, height: map.height * (changes.length + 1), top: -floor * map.height }}
          />
        </div>
        <div className="absolute" style={{ left, top }}>
          <Marks
            map={map}
            floor={floor}
            level={Math.round(position.y)}
            width={width}
            height={height}
            exits={exits}
            waypoints={waypoints}
            onWaypoint={setEditing}
          />
        </div>
        <div className={`pointer-events-none absolute ${floor === myFloor ? "" : "opacity-40"}`} style={{ left: left + me.x * width, top: top + me.y * height }}>
          <svg
            viewBox="-12 -12 24 24"
            role="img"
            aria-label={t("La tua posizione", "Your position")}
            className="absolute -top-4 -left-4 size-8 drop-shadow-[0_0_3px_black]"
            style={{ transform: `rotate(${position.heading - map.turn * 90}deg)` }}
          >
            <path d="M0 -10 L7 8 L0 4 L-7 8 Z" fill="#ffd166" stroke="#14110a" strokeWidth="1.5" strokeLinejoin="round" />
          </svg>
        </div>
      </div>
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
      <button
        type="button"
        className="btn-quiet absolute bottom-3 left-3 bg-panel"
        onClick={() => {
          setIsAdding(!isAdding);
          setEditing(null);
        }}
      >
        {isAdding ? t("Annulla", "Cancel") : t("Segna punto", "Mark a point")}
      </button>
      <div className="absolute right-3 bottom-3 flex gap-2">
        {(!follow || floor !== myFloor) && (
          <button type="button" className="btn" onClick={() => { setFollow(true); setChosen(null); }}>{t("Segui me", "Follow me")}</button>
        )}
        <button type="button" className="btn-quiet min-w-11 bg-panel" aria-label={t("Riduci", "Zoom out")} onClick={() => zoom(1 / 1.5)}>−</button>
        <button type="button" className="btn-quiet min-w-11 bg-panel" aria-label={t("Ingrandisci", "Zoom in")} onClick={() => zoom(1.5)}>+</button>
      </div>
      </div>
    </div>
  );
}

/** Where the player is in the raid. It lives only here, so looking at it means looking away from the game. */
export function MapView() {
  const raid = useRaid();
  if (raid.isPending) return <Bones rows={1} height="h-[60dvh]" label={t("Un attimo…", "One moment…")} />;
  if (raid.isError) return <Notice tone="bad">{explain(raid.error)}</Notice>;
  const { position, map } = raid.data;
  if (!position)
    return <Notice icon="map">{t("Quando entri in raid, qui vedi dove sei. Serve la mod Tarkompanion nel tuo Tarkov.", "When you enter a raid, you see where you are here. It needs the Tarkompanion mod in your Tarkov.")}</Notice>;
  const drawing = !position.drawable ? (
    <Notice>{nameOf(position.location)}{t(" ha troppi ponti: la sua mappa non c'è ancora.", " has too many decks: there is no map of it yet.")}</Notice>
  ) : map ? (
    <MapCanvas key={map.name} map={map} position={position} />
  ) : (
      <Notice>
        {t("È la prima raid in ", "This is the first raid on ")}{nameOf(position.location)}{t(": il gioco sta disegnando la mappa", ": the game is drawing the map")}
        {position.progress ? ` (${Math.round(position.progress * 100)}%)` : ""}{t(". Le prossime volte sarà già pronta.", ". Next time it will be ready.")}
      </Notice>
  );
  return (
    <div className="grid gap-3">
      <h1 className="text-xl font-semibold">{nameOf(position.location)}</h1>
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_17rem]">
        {drawing}
        <RaidCrowd crowd={position.crowd} />
      </div>
    </div>
  );
}
