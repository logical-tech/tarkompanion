import type { AtlasEntry } from "../shared/types.ts";
import { useDropdown } from "./dropdown.ts";
import { Glyph } from "./icons.tsx";
import { t } from "./lang.ts";
import { nameOf } from "./mapNames.ts";

/** The name of the map, which opens the list of all of them. Here is the one of the raid under way. */
export function MapPicker({ places, name, here, onPick }: { places: AtlasEntry[]; name: string; here: string | null; onPick: (name: string) => void }) {
  const { isOpen, setIsOpen, box, button, onBlur } = useDropdown();
  const sorted = [...places].sort((one, other) => nameOf(one.name).localeCompare(nameOf(other.name)));
  return (
    <div ref={box} className="relative -ml-2 min-w-0" onBlur={onBlur}>
      <h1>
        <button ref={button} type="button" aria-expanded={isOpen} className="pressable flex min-h-11 max-w-full items-center gap-2 rounded-sm px-2 text-xl font-semibold hover:bg-raised aria-expanded:bg-raised" onClick={() => setIsOpen(!isOpen)}>
          <span className="truncate">{nameOf(name)}</span>
          <span className="sr-only">{t(", cambia mappa", ", change map")}</span>
          <Glyph name="down" className={`size-5 text-muted transition-[rotate] duration-150 ${isOpen ? "rotate-180" : ""}`} />
        </button>
      </h1>
      <ul data-open={isOpen || undefined} inert={!isOpen} className="menu absolute top-full left-2 z-30 mt-2 grid max-h-[70dvh] w-80 max-w-[calc(100vw-2rem)] origin-top-left! overflow-y-auto overscroll-contain rounded-sm border border-line bg-panel p-1 shadow-lg shadow-black/60">
        {sorted.map((place) => (
          <li key={place.name}>
            <button
              type="button"
              aria-current={place.name === name ? "true" : undefined}
              className="flex min-h-11 w-full items-center gap-3 rounded-sm px-3 text-left transition-colors duration-150 hover:bg-raised active:bg-raised aria-[current=true]:text-brass"
              onClick={() => {
                setIsOpen(false);
                button.current?.focus();
                onPick(place.name);
              }}
            >
              <span className="min-w-0 flex-1 truncate font-semibold">{nameOf(place.name)}</span>
              {place.name === here && <span className="shrink-0 text-sm font-semibold text-good">In raid</span>}
              {place.quests > 0 && <span className="shrink-0 text-sm text-muted tabular-nums">{place.quests === 1 ? t("1 quest", "1 quest") : t(`${place.quests} quest`, `${place.quests} quests`)}</span>}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
