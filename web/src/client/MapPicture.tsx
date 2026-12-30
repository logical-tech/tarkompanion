import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { RaidMap } from "../shared/types.ts";
import { useMapParts } from "./api.ts";
import { t } from "./lang.ts";
import type { Tilt } from "./mapCamera.ts";
import { MapPainter } from "./mapPaint.ts";
import type { Look } from "./mapStyles.ts";

type Props = {
  map: RaidMap;
  floor: number;
  look: Look;
  /** Null when it is seen flat, from above */
  tilt: Tilt | null;
  label: string;
  scale: number;
  left: number;
  top: number;
  width: number;
  height: number;
  /** Told who paints as soon as the map shows, and null when it goes away */
  onPainter: (painter: MapPainter | null) => void;
  onFail: () => void;
};

const none: string[] = [];
/** A phone takes the graphics card away from a page left behind: it is asked for again this many times */
const MOST_TRIES = 4;

/** A map measured by the game, painted here. It is as large as the window on the map, and only what is in sight is drawn. */
export function MapPicture({ map, floor, look, tilt, label, scale, left, top, width, height, onPainter, onFail }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const painter = useRef<MapPainter | null>(null);
  const [tries, setTries] = useState(0);
  const [isReady, setIsReady] = useState(false);
  const list = useMapParts(map).data ?? none;
  const parts = useMemo(() => new Set(list), [list]);
  const tell = useRef({ onPainter, onFail });
  useEffect(() => {
    tell.current = { onPainter, onFail };
  });

  useLayoutEffect(() => {
    let isOver = false;
    const again = () => {
      if (document.hidden || isOver) return;
      removeEventListener("visibilitychange", again, true);
      setIsReady(false);
      setTries((count) => count + 1);
    };
    const give = (reason: string) => {
      if (isOver) return;
      if (reason !== "lost" || tries >= MOST_TRIES) {
        console.warn(`The map cannot be painted: ${reason}`);
        return tell.current.onFail();
      }
      addEventListener("visibilitychange", again, true);
      again();
    };
    try {
      const made: MapPainter = new MapPainter(map, {
        ready: () => {
          setIsReady(true);
          tell.current.onPainter(made);
        },
        failed: give,
      });
      made.canvas.className = "absolute inset-0 size-full";
      box.current!.append(made.canvas);
      painter.current = made;
    } catch (error) {
      give(String(error));
    }
    return () => {
      isOver = true;
      removeEventListener("visibilitychange", again, true);
      tell.current.onPainter(null);
      painter.current?.close();
      painter.current = null;
    };
    // Its other numbers change while the game adds parts, and it is still the same map
  }, [map.name, map.savedAt, tries]);

  // Before the page is shown, so the map never lags behind what is marked on it
  useLayoutEffect(() => {
    if (width && height) painter.current?.update({ scale, left, top, width, height, floor, look, parts, tilt });
  });

  return (
    <>
      <div ref={box} role="img" aria-label={label} className="absolute inset-0" />
      {!isReady && (
        <p role="status" className="bone pointer-events-none absolute top-1/2 left-1/2 -translate-1/2 rounded-sm px-3 py-2">{t("Preparo la mappa…", "Preparing the map…")}</p>
      )}
    </>
  );
}
