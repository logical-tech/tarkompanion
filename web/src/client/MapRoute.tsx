import { memo } from "react";
import type { PlanStop } from "../shared/types.ts";
import { t } from "./lang.ts";
import { colors } from "./MapLayers.tsx";
import { LIFT, type Project } from "./MapMarks.tsx";

/** The way through the stops, drawn over the map. Those already done stay behind, faint. */
export const RouteLine = memo(function RouteLine({ project, stops, done, floor, isStanding }: { project: Project; stops: PlanStop[]; done: Set<string>; floor: number; isStanding: boolean }) {
  // A point set by hand has no height of its own
  const points = stops.map((stop) => ({ stop, ...project(stop, stop.kind === "point" ? null : stop.y) }));
  return (
    <>
      <svg aria-hidden className="pointer-events-none absolute top-0 left-0 size-px overflow-visible">
        {points.slice(1).map(({ stop, left, top, isBehind }, index) => {
          const from = points[index]!;
          if (isBehind || from.isBehind) return null;
          const length = Math.hypot(left - from.left, top - from.top);
          const isOver = done.has(from.stop.id) && done.has(stop.id);
          const isAway = from.stop.floor !== floor && stop.floor !== floor;
          const turn = (Math.atan2(top - from.top, left - from.left) * 180) / Math.PI;
          return (
            <g key={`${from.stop.id}>${stop.id}`} className="enter-fade" opacity={isOver ? 0.3 : isAway ? 0.45 : 1}>
              <line x1={from.left} y1={from.top} x2={left} y2={top} stroke="#000" strokeOpacity="0.8" strokeWidth="8" strokeLinecap="round" />
              <line x1={from.left} y1={from.top} x2={left} y2={top} stroke={colors.route} strokeWidth="4" strokeLinecap="round" />
              {length > 60 && (
                <path d="M-7 -9 L8 0 L-7 9 Z" transform={`translate(${(from.left + left) / 2} ${(from.top + top) / 2}) rotate(${turn})`} fill={colors.route} stroke="#000" strokeWidth="1.5" strokeLinejoin="round" />
              )}
            </g>
          );
        })}
      </svg>
      {points.map(({ stop, left, top }, index) => (
        <span
          key={stop.id}
          role="img"
          aria-label={t(`Tappa ${index + 1}: ${stop.name}`, `Stop ${index + 1}: ${stop.name}`)}
          className="enter-fade pointer-events-none absolute z-10 grid size-7 place-items-center rounded-full border-2 border-black text-[0.9375rem] leading-none font-bold text-black tabular-nums shadow-[0_0_0_1.5px_#fff,0_1px_4px_2px_rgb(0_0_0/0.6)]"
          // Quests and exits have a sign of their own there, which has to stay in sight
          style={{ left: left - (stop.kind === "point" ? 14 : 32), top: top - (stop.kind === "point" ? 14 : 32 + (isStanding ? LIFT : 0)), backgroundColor: colors.route, opacity: done.has(stop.id) ? 0.4 : stop.floor === floor ? 1 : 0.6 }}
        >
          {index + 1}
        </span>
      ))}
    </>
  );
});
