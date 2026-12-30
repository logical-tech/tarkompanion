import { memo } from "react";
import type { PlanStop, RaidMap } from "../shared/types.ts";
import { t } from "./lang.ts";
import { colors } from "./MapLayers.tsx";
import { place } from "./MapMarks.tsx";

/** The way through the stops, drawn over the map. Those already done stay behind, faint. */
export const RouteLine = memo(function RouteLine({ map, stops, done, floor, width, height }: { map: RaidMap; stops: PlanStop[]; done: Set<string>; floor: number; width: number; height: number }) {
  const points = stops.map((stop) => {
    const spot = place(map, stop);
    return { stop, left: spot.x * width, top: spot.y * height };
  });
  return (
    <>
      <svg aria-hidden className="pointer-events-none absolute top-0 left-0 size-px overflow-visible">
        {points.slice(1).map(({ stop, left, top }, index) => {
          const from = points[index]!;
          const length = Math.hypot(left - from.left, top - from.top);
          const isOver = done.has(from.stop.id) && done.has(stop.id);
          const isAway = from.stop.floor !== floor && stop.floor !== floor;
          const turn = (Math.atan2(top - from.top, left - from.left) * 180) / Math.PI;
          return (
            <g key={`${from.stop.id}>${stop.id}`} className="enter-fade" opacity={isOver ? 0.3 : isAway ? 0.45 : 1}>
              <line x1={from.left} y1={from.top} x2={left} y2={top} stroke="#000" strokeOpacity="0.7" strokeWidth="6" strokeLinecap="round" />
              <line x1={from.left} y1={from.top} x2={left} y2={top} stroke={colors.route} strokeWidth="2.5" strokeLinecap="round" />
              {length > 60 && (
                <path d="M-5 -6 L5 0 L-5 6 Z" transform={`translate(${(from.left + left) / 2} ${(from.top + top) / 2}) rotate(${turn})`} fill={colors.route} stroke="#000" strokeWidth="1.5" strokeLinejoin="round" />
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
          className="enter-fade pointer-events-none absolute z-10 grid size-6 place-items-center rounded-full border-2 border-black text-[0.8rem] leading-none font-bold text-black tabular-nums"
          // Quests and exits have a sign of their own there, which has to stay in sight
          style={{ left: left - (stop.kind === "point" ? 12 : 24), top: top - (stop.kind === "point" ? 12 : 28), backgroundColor: colors.route, opacity: done.has(stop.id) ? 0.4 : stop.floor === floor ? 1 : 0.6 }}
        >
          {index + 1}
        </span>
      ))}
    </>
  );
});
