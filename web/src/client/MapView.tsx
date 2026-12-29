import { type PointerEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { QuestObjective, RaidExit, RaidFlare, RaidMap, RaidMate, RaidPosition } from "../shared/types.ts";
import { explain, useFlare, useRaid, useRaidQuests } from "./api.ts";
import { Glyph } from "./icons.tsx";
import { colors, LayerMenu, useLayers } from "./MapLayers.tsx";
import { Marks, floorOf, place, unplace, useWaypoints } from "./MapMarks.tsx";
import { findSpots } from "./questSpots.ts";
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
const noObjectives: QuestObjective[] = [];

type Moving = { x: number; y: number; z: number; heading: number };

/** Positions come a few times a second: move between them instead of jumping */
function useSmooth<T extends Moving>(target: T) {
  const [shown, setShown] = useState(target);
  const last = useRef(target);
  const { x, y, z, heading } = target;

  useEffect(() => {
    const from = last.current;
    const show = (position: T) => {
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

function Arrow({ turn, color, label }: { turn: number; color: string; label: string }) {
  return (
    <svg viewBox="-12 -12 24 24" role="img" aria-label={label} className="absolute -top-4 -left-4 size-8 drop-shadow-[0_0_3px_black]" style={{ transform: `rotate(${turn}deg)` }}>
      <path d="M0 -10 L7 8 L0 4 L-7 8 Z" fill={color} stroke="#14110a" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}

function Mate({ mate, map, floor, width, height }: { mate: RaidMate; map: RaidMap; floor: number; width: number; height: number }) {
  const shown = useSmooth(mate);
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

function MapCanvas({ map, position: latest, flares }: { map: RaidMap; position: RaidPosition; flares: RaidFlare[] }) {
  const position = useSmooth(latest);
  const box = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [camera, setCamera] = useState<Camera | null>(null);
  const [layers, setLayers] = useLayers();
  const [wantsFollow, setFollow] = useState(true);
  // Kept in the middle, a hidden player would still be easy to find
  const follow = wantsFollow && layers.me;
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
  const quests = useRaidQuests();
  const objectives = quests.data ?? noObjectives;
  const spots = useMemo(() => (layers.quests ? findSpots(map, objectives, layers.questStyle) : []), [map, objectives, layers.quests, layers.questStyle]);
  const [chosenSpot, setChosenSpot] = useState<string | null>(null);
  const read = spots.find((spot) => spot.key === chosenSpot);
  const openSpot = useCallback((key: string) => {
    setChosenSpot((open) => (open === key ? null : key));
    setEditing(null);
  }, []);
  const openWaypoint = useCallback((id: string) => {
    setEditing(id);
    setChosenSpot(null);
  }, []);

  // Read again a few times a second, the same exits must not draw every name again
  const exitText = JSON.stringify(latest.exits ?? noExits);
  const exits = useMemo(() => JSON.parse(exitText) as RaidExit[], [exitText]);

  const changes = map.changes ?? [];
  // Neither the floor nor the names of the places may tell where a hidden player went
  const lastHeight = useRef(position.y);
  if (layers.me) lastHeight.current = position.y;
  const myFloor = floorOf(map, lastHeight.current);
  const floor = chosen ?? myFloor;
  const floors = changes.length ? (floorNames[map.name] ?? changes.map((_, index) => t(`Piano ${index + 1}`, `Floor ${index + 1}`))) : [];
  const [sizeX, sizeY] = map.turn % 2 ? [map.sizeZ, map.sizeX] : [map.sizeX, map.sizeZ];

  const me = place(map, position);
  const smallest = size.width ? Math.min(size.width / sizeX, size.height / sizeY) : 0.1;
  // Opens on about 300 metres around the player, less inside a building
  const wanted = camera ?? (layers.me ? { scale: size.width / (Math.max(sizeX, sizeY) < 300 ? 100 : 300), ...me } : { scale: smallest, x: 0.5, y: 0.5 });
  const view = { ...wanted, ...(follow ? me : {}), scale: clamp(wanted.scale, smallest, MAX_SCALE) };

  useLayoutEffect(() => {
    const element = box.current!;
    const observer = new ResizeObserver(() => setSize({ width: element.clientWidth, height: element.clientHeight }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const changeLayers = (part: Partial<typeof layers>) => {
    if (part.me === false) setCamera(view);
    if (part.me) {
      setFollow(true);
      setChosen(null);
    }
    setLayers(part);
  };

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
    if (point) flare.mutate({ ...point, floor });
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
    <div className="flex h-[calc(100dvh-14rem)] min-h-80 flex-col gap-3 sm:h-[calc(100dvh-10rem)]">
      <div className="flex flex-wrap items-center gap-3">
        {floors.length > 0 && (
          <Choice
            label={t("Piano", "Floor")}
            hideLabel
            value={String(floor)}
            options={floors.map((label, index) => ({ value: String(index), label }))}
            onChange={(value) => setChosen(Number(value))}
          />
        )}
        <LayerMenu layers={layers} mates={latest.mates?.length ?? null} quests={objectives.length} onChange={changeLayers} />
      </div>
      <div className="relative min-h-0 flex-1 border border-line">
      <div
        ref={box}
        className={`absolute inset-0 touch-none overflow-hidden bg-[#0e1313] select-none ${isAdding || isFlaring ? "cursor-crosshair" : "cursor-grab active:cursor-grabbing"}`}
        onPointerDown={(event) => {
          if (isAdding) return onAdd(event);
          event.currentTarget.setPointerCapture(event.pointerId);
          pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
          // Two fingers are there to zoom
          press.current = isFlaring && pointers.current.size === 1 ? { x: event.clientX, y: event.clientY } : null;
        }}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onCancel}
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
        {/* While a touch chooses a place, what is marked there must not take it */}
        <div className={`absolute ${isAdding || isFlaring ? "pointer-events-none" : ""}`} style={{ left, top }}>
          <Marks
            map={map}
            floor={floor}
            level={Math.round(lastHeight.current)}
            width={width}
            height={height}
            exits={exits}
            waypoints={waypoints}
            spots={spots}
            chosenSpot={chosenSpot}
            onWaypoint={openWaypoint}
            onSpot={openSpot}
          />
        </div>
        {layers.mates && (
          <div className="pointer-events-none absolute" style={{ left, top }}>
            {latest.mates?.map((mate) => <Mate key={mate.id} mate={mate} map={map} floor={floor} width={width} height={height} />)}
          </div>
        )}
        {layers.me && (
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
      {read && !isAdding && !isFlaring && (
        <section aria-label={t("Obiettivo della quest", "Quest objective")} className="enter absolute inset-x-3 top-3 flex max-h-[60%] items-start gap-2 overflow-y-auto border border-line bg-panel py-2 pr-1 pl-4 sm:right-auto sm:w-96">
          <ul className="grid min-w-0 flex-1 gap-3 py-1.5">
            {read.objectives.map(({ id, quest, text }) => (
              <li key={id}>
                <p className="leading-tight font-semibold" style={{ color: colors.quests }}>{quest ?? t("Storia", "Story")}</p>
                <p className="mt-0.5 text-pretty">{text ?? t("Il gioco non descrive questo obiettivo.", "The game does not describe this objective.")}</p>
              </li>
            ))}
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
        <button
          type="button"
          className="btn-quiet bg-panel"
          onClick={() => {
            setIsAdding(!isAdding);
            setIsFlaring(false);
            setEditing(null);
            setChosenSpot(null);
          }}
        >
          {isAdding ? t("Annulla", "Cancel") : t("Segna punto", "Mark a point")}
        </button>
        {/* An older mod in the game could not show it. It is the same that does not tell about the others. */}
        {latest.mates && (
          <button
            type="button"
            aria-pressed={isFlaring}
            className="btn-quiet flex items-center gap-2 bg-panel aria-pressed:border-[#ff6a5a] aria-pressed:bg-[#4a1c17] aria-pressed:text-white"
            onClick={() => {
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
        {layers.me && (!follow || floor !== myFloor) && (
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
  const { position, map, flares } = raid.data;
  if (!position)
    return <Notice icon="map">{t("Quando entri in raid, qui vedi dove sei. Serve la mod Tarkompanion nel tuo Tarkov.", "When you enter a raid, you see where you are here. It needs the Tarkompanion mod in your Tarkov.")}</Notice>;
  const drawing = !position.drawable ? (
    <Notice>{nameOf(position.location)}{t(" ha troppi ponti: la sua mappa non c'è ancora.", " has too many decks: there is no map of it yet.")}</Notice>
  ) : map ? (
    <MapCanvas key={map.name} map={map} position={position} flares={flares ?? []} />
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
