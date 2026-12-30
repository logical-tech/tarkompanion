import type { BodyPart, RaidVitals, VitalEffect } from "../shared/types.ts";
import { t } from "./lang.ts";
import { Amount } from "./ui.tsx";

const partNames: Record<BodyPart, string> = {
  Head: t("Testa", "Head"),
  Chest: t("Torace", "Thorax"),
  Stomach: t("Addome", "Stomach"),
  LeftArm: t("Braccio sin.", "Left arm"),
  RightArm: t("Braccio des.", "Right arm"),
  LeftLeg: t("Gamba sin.", "Left leg"),
  RightLeg: t("Gamba des.", "Right leg"),
};

/** Seen from the front, as in the game: the right arm is on the left */
const shapes: Record<BodyPart, string> = {
  Head: "M80 6c12 0 19 9 19 21 0 13-6 24-12 28v8H73v-8c-6-4-12-15-12-28C61 15 68 6 80 6z",
  Chest: "M71 67h18c4 5 14 7 23 10 5 2 6 7 5 13l-7 55H50l-7-55c-1-6 0-11 5-13 9-3 19-5 23-10z",
  Stomach: "M51 149h58l-1 26c0 10 3 17 5 26l-27 9h-12l-27-9c2-9 5-16 5-26z",
  RightArm: "M39 81c-8 4-12 12-13 22l-5 42-8 41c-1 6-2 17 2 20 5 3 9-3 11-9l12-44 8-47z",
  LeftArm: "M121 81c8 4 12 12 13 22l5 42 8 41c1 6 2 17-2 20-5 3-9-3-11-9l-12-44-8-47z",
  RightLeg: "M46 206l31 9-2 57-5 50-1 23c0 6-19 6-20 0l1-24-6-50c-3-22-2-45 2-65z",
  LeftLeg: "M114 206l-31 9 2 57 5 50 1 23c0 6 19 6 20 0l-1-24 6-50c3-22 2-45-2-65z",
};

const isLost = (part: { now: number }) => part.now <= 0;
const shareOf = (part: { now: number; max: number }) => (part.max > 0 ? Math.min(1, Math.max(0, part.now / part.max)) : 0);
/** From red to yellow to green. The number next to it says the same. */
const colorOf = (share: number) =>
  share >= 0.5
    ? `color-mix(in oklab, var(--color-good) ${Math.round((share - 0.5) * 200)}%, var(--color-brass))`
    : `color-mix(in oklab, var(--color-brass) ${Math.round(share * 200)}%, var(--color-bad))`;

function Limb({ part, effects }: { part: RaidVitals["parts"][number]; effects: VitalEffect[] }) {
  const share = shareOf(part);
  const troubles = [...new Set(effects.map((effect) => effect.name))];
  if (part.broken && !effects.some((effect) => effect.kind === "Fracture")) troubles.push(t("Frattura", "Fracture"));
  return (
    <li className="min-w-0">
      <p className="flex flex-wrap items-baseline justify-between gap-x-2 leading-tight">
        <span className="text-sm text-muted">{partNames[part.part]}</span>
        <span className={`font-semibold ${isLost(part) ? "text-bad" : ""}`}>
          <Amount value={Math.ceil(part.now)} />
          <span className="text-sm font-normal text-muted tabular-nums">/{Math.round(part.max)}</span>
        </span>
      </p>
      <span aria-hidden className="meter mt-1 block h-1.5 overflow-hidden bg-raised">
        <span className="block size-full" style={{ transform: `scaleX(${share})`, backgroundColor: colorOf(share) }} />
      </span>
      {isLost(part) && <p className="mt-0.5 text-sm leading-tight font-semibold text-bad">{t("Distrutto", "Destroyed")}</p>}
      {troubles.length > 0 && <p className="mt-0.5 text-sm leading-tight text-pretty text-bad">{troubles.join(", ")}</p>}
    </li>
  );
}

/** The health screen of the game: the figure, and around it what each part has left */
export function BodyFigure({ parts, effects }: { parts: RaidVitals["parts"]; effects: VitalEffect[] }) {
  const listOf = (names: BodyPart[]) => (
    <ul className="grid min-w-0 content-between gap-3">
      {names.map((name) => {
        const part = parts.find((one) => one.part === name);
        return part && <Limb key={name} part={part} effects={effects.filter((effect) => effect.part === name)} />;
      })}
    </ul>
  );
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_minmax(5.5rem,8.5rem)_minmax(0,1fr)] gap-3">
      {listOf(["Head", "RightArm", "Stomach", "RightLeg"])}
      <svg viewBox="8 0 144 352" aria-hidden className="mx-auto h-64 w-full sm:h-72">
        <defs>
          <pattern id="lost" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="7" height="7" fill="var(--color-ground)" />
            <rect width="3" height="7" fill="var(--color-bad)" opacity="0.55" />
          </pattern>
        </defs>
        {parts.map((part) => {
          const color = colorOf(shareOf(part));
          return (
            <path
              key={part.part}
              d={shapes[part.part]}
              strokeWidth="1.5"
              strokeLinejoin="round"
              className="transition-[fill,stroke] duration-300"
              style={{ fill: isLost(part) ? "url(#lost)" : `color-mix(in oklab, ${color} 42%, var(--color-ground))`, stroke: isLost(part) ? "var(--color-bad)" : color }}
            />
          );
        })}
      </svg>
      {listOf(["Chest", "LeftArm", "LeftLeg"])}
    </div>
  );
}
