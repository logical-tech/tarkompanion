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
  alert: "M12 4l9 16H3z M12 10v4.5 M12 17.2h.01",
  rotate: "M19 12a7 7 0 1 1-2.2-5.1 M19 4v4h-4",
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
