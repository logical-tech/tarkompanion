/** One set of drawings for the whole site: 24 by 24, same stroke */
const drawings = {
  stash: "M4 4h7v7H4z M14 4h6v16h-6z M4 14h7v6H4z",
  flea: "M12.5 4H20v7.5L11.5 20 4 12.5z M16 8h.01",
  trades: "M4 8h14 M14 4l4 4-4 4 M20 16H6 M10 12l-4 4 4 4",
  mail: "M4 6h16v12H4z M4 7l8 6 8-6",
  ranking: "M4 20h16 M5 20v-7h4v7 M10 20V5h4v15 M15 20v-10h4v10",
  map: "M4 6l5-2 6 2 5-2v14l-5 2-6-2-5 2z M9 4v14 M15 6v14",
  hideout: "M3.5 20h17 M5 20V10l7-5.5 7 5.5V20 M9.5 20v-6h5v6",
  search: "M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13z M15.5 15.5L20 20",
  close: "M6 6l12 12 M18 6L6 18",
  back: "M15 5l-7 7 7 7",
  next: "M9 5l7 7-7 7",
  down: "M6 9l6 6 6-6",
  minus: "M6 12h12",
  plus: "M6 12h12 M12 6v12",
  check: "M5 12.5l4.5 4.5L19 7",
  download: "M12 4v11 M7.5 11l4.5 4.5 4.5-4.5 M5 19.5h14",
  alert: "M12 4l9 16H3z M12 10v4.5 M12 17.2h.01",
  rotate: "M19 12a7 7 0 1 1-2.2-5.1 M19 4v4h-4",
  weapon: "M3 9h13l1-1.5h4V11h-5l1 6h-3l-1.500-4H9l-1 3.500H5L5.500 13H3z",
  part: "M4 9.500h5l2-2.500h6v9h-6l-2-2.500H4z M12.500 16v3 M15.500 16v3 M17 9h3.500v5H17",
  ammo: "M9 20V10c0-3 1.500-5.500 3-6.500 1.500 1 3 3.500 3 6.500v10z M9 16.500h6",
  gear: "M8 4l2 2.500h4L16 4l3 2-1 5 1 9H5l1-9-1-5z M12 11.500V20",
  food: "M7 8h10v12H7z M7 8l1-3.500h8L17 8 M7 12h10 M7 16h10",
  meds: "M4 8h16v11H4z M9 8V5h6v3 M12 10.500v6 M9 13.500h6",
  barter: "M12 4l8 4v8l-8 4-8-4V8z M4 8l8 4 8-4 M12 12v8",
  key: "M8 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M12 12h9 M17 12v3.500 M20.500 12v2.500",
  info: "M6 4h9l3 3v13H6z M9 10h6 M9 13.500h6 M9 17h4",
  special: "M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16z M15 9l-2 4-4 2 2-4z",
  money: "M3 7h18v10H3z M12 14.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5z M6 10v4 M18 10v4",
  other: "M5 5h5.500v5.500H5z M13.500 5H19v5.500h-5.500z M5 13.500h5.500V19H5z M13.500 13.500H19V19h-5.500z",
  lock: "M6 11h12v9H6z M8.500 11V8a3.500 3.500 0 0 1 7 0v3",
  found: "M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16z M8.500 12l2.500 2.500 4.500-5",
  needed: "M9 5h11 M9 12h11 M9 19h11 M4 4.500l1 1 1.500-2 M4 11.500l1 1 1.500-2 M4.500 19h1",
  quests: "M7 4h10v16H7z M9.500 4V2.800h5V4 M10 9h4 M10 12.500h4 M10 16h2.500",
  story: "M12 6.5C10 5 7 4.500 4 5v13c3-.5 6 0 8 1.500 2-1.500 5-2 8-1.500V5c-3-.5-6 0-8 1.500z M12 6.500v13",
  kits: "M4 8h16v11H4z M9 8V5h6v3 M4 13h6 M14 13h6 M10 11.500h4v3h-4z",
  star: "M12 4l2.400 5.200 5.600.6-4.200 3.800 1.200 5.600-5-2.900-5 2.900 1.200-5.600L4 9.800l5.600-.6z",
  heart: "M12 20C7 16.500 3.500 13.300 3.500 9.300A4.300 4.300 0 0 1 7.800 5C9.500 5 11.100 5.900 12 7.400 12.900 5.900 14.500 5 16.200 5a4.300 4.300 0 0 1 4.300 4.300c0 4-3.500 7.200-8.500 10.700z",
  clock: "M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16z M12 7.500V12l3 2",
  more: "M6 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2z M12 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2z M18 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2z",
  layers: "M12 4l8.500 4.500L12 13 3.500 8.500z M4.500 12.500L12 16.500l7.500-4 M4.500 16L12 20l7.500-4",
  palette: "M12 4a8 8 0 0 0 0 16c1.500 0 2.200-1 1.900-2.200-.4-1.600.5-2.800 2.100-2.800h1.500A2.500 2.500 0 0 0 20 12.500C20 7.800 16.400 4 12 4z M8 12.500h.01 M9.500 8.500h.01 M14 8h.01",
  flare: "M12 20V9 M8.500 20h7 M12 5V3 M7.500 7L6 5.500 M16.500 7L18 5.500 M6 11H4 M20 11h-2",
  menu: "M4 7h16 M4 12h16 M4 17h16",
  admin: "M12 3l7.500 2.800v5.400c0 4.600-3 8-7.500 9.800-4.500-1.800-7.500-5.200-7.500-9.800V5.800z M9 11.800l2.200 2.200 4-4.200",
  person: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M4.5 20c.8-3.6 3.8-5.5 7.5-5.5s6.700 1.900 7.500 5.500",
} as const;
export type Drawing = keyof typeof drawings;

export function Glyph({ name, className = "size-5", drawn = false }: { name: Drawing; className?: string; drawn?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={`shrink-0 ${className}`} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d={drawings[name]} pathLength={drawn ? 1 : undefined} className={drawn ? "check-path" : undefined} />
    </svg>
  );
}

/** Kinds of items as the game sorts them, from the handbook */
export const kindDrawings: Record<string, Drawing> = {
  "5b5f78dc86f77409407a7f8e": "weapon",
  "5b5f71a686f77447ed5636ab": "part",
  "5b47574386f77428ca22b346": "ammo",
  "5b47574386f77428ca22b33f": "gear",
  "5b47574386f77428ca22b344": "meds",
  "5b47574386f77428ca22b340": "food",
  "5b47574386f77428ca22b342": "key",
  "5b47574386f77428ca22b33e": "barter",
  "5b47574386f77428ca22b341": "info",
  "5b47574386f77428ca22b345": "special",
  "5b47574386f77428ca22b343": "map",
  "5b5f78b786f77447ed5636af": "money",
};
