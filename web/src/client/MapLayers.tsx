import { useId, useState } from "react";
import { useDropdown } from "./dropdown.ts";
import { Glyph } from "./icons.tsx";
import { t } from "./lang.ts";
import { Choice } from "./ui.tsx";

export type QuestStyle = "exact" | "area";
/** What the map shows. It stays in this browser, so each screen can have its own. */
export type Layers = { me: boolean; mates: boolean; quests: boolean; route: boolean; questStyle: QuestStyle };

const usual: Layers = { me: true, mates: true, quests: true, route: true, questStyle: "exact" };
const key = "map-layers";

export function useLayers() {
  const [layers, setLayers] = useState<Layers>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(key) ?? "{}") as Partial<Layers> | null;
      const read = (name: "me" | "mates" | "quests" | "route") => (typeof saved?.[name] === "boolean" ? saved[name] : usual[name]);
      return { me: read("me"), mates: read("mates"), quests: read("quests"), route: read("route"), questStyle: saved?.questStyle === "area" ? "area" : "exact" };
    } catch {
      return usual;
    }
  });
  const change = (part: Partial<Layers>) => {
    const next = { ...layers, ...part };
    setLayers(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // Private browsing: it lasts until the page is closed
    }
  };
  return [layers, change] as const;
}

function Switch({ label, hint, color, isOn, onChange }: { label: string; hint: string; color: string; isOn: boolean; onChange: (isOn: boolean) => void }) {
  const id = useId();
  return (
    <button type="button" role="switch" aria-checked={isOn} aria-labelledby={id} aria-describedby={`${id}-hint`} className="switch -mx-2 flex min-h-12 items-center gap-3 rounded-sm px-2 py-1 text-left transition-colors duration-150 hover:bg-raised" onClick={() => onChange(!isOn)}>
      <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />
      <span className="min-w-0 flex-1">
        <span id={id} className="block leading-tight">{label}</span>
        <span id={`${id}-hint`} className="block text-sm text-pretty text-muted">{hint}</span>
      </span>
      <span aria-hidden className="switch-track"><span className="switch-thumb" /></span>
    </button>
  );
}

export const colors = { me: "#ffd166", mates: "#5ee0c0", quests: "#dba8ff", flare: "#ff6a5a", route: "#f4f1e4", exit: "#8ff06a", exitClosed: "#ffb35c", points: "#7fd4ff" };

/** Mates is null when the game does not tell about them. Outside a raid there is nobody to show. */
export function LayerMenu({ layers, isLive, mates, quests, stops, onChange }: { layers: Layers; isLive: boolean; mates: number | null; quests: number; stops: number; onChange: (part: Partial<Layers>) => void }) {
  const { isOpen, setIsOpen, box, button, onBlur } = useDropdown();
  const hidden = [...(isLive ? [layers.me, layers.mates] : []), layers.quests, layers.route].filter((isOn) => !isOn).length;
  return (
    <div ref={box} className="relative shrink-0" onBlur={onBlur}>
      <button ref={button} type="button" aria-expanded={isOpen} className="btn-quiet flex items-center gap-2 aria-expanded:bg-raised max-sm:px-2" onClick={() => setIsOpen(!isOpen)}>
        <Glyph name="layers" />
        {t("Mostra", "Show")}
        {hidden > 0 && <span className="text-sm text-muted">{hidden === 1 ? t("1 nascosto", "1 hidden") : t(`${hidden} nascosti`, `${hidden} hidden`)}</span>}
      </button>
      <div data-open={isOpen || undefined} inert={!isOpen} className="menu absolute top-full right-0 z-30 mt-2 grid w-80 max-w-[calc(100vw-2rem)] gap-1 rounded-sm border border-line bg-panel p-4 shadow-lg shadow-black/60">
        {isLive && (<>
        <Switch
          label={t("La tua posizione", "Your position")}
          hint={layers.me ? t("La mappa può seguirti", "The map can follow you") : t("La mappa resta ferma", "The map stays still")}
          color={colors.me}
          isOn={layers.me}
          onChange={(me) => onChange({ me })}
        />
        <Switch
          label={t("Altri giocatori", "Other players")}
          hint={
            mates === null
              ? t("Serve la versione nuova della mod nel tuo Tarkov", "Your Tarkov needs the new version of the mod")
              : mates === 0
                ? t("Ora non c'è nessun altro", "Nobody else right now")
                : t(`${mates} in questa raid`, `${mates} in this raid`)
          }
          color={colors.mates}
          isOn={layers.mates}
          onChange={(isOn) => onChange({ mates: isOn })}
        />
        </>)}
        <Switch
          label={t("Percorso", "Route")}
          hint={stops === 0 ? t("Nessuna tappa su questa mappa", "No stops on this map") : stops === 1 ? t("1 tappa", "1 stop") : t(`${stops} tappe`, `${stops} stops`)}
          color={colors.route}
          isOn={layers.route}
          onChange={(route) => onChange({ route })}
        />
        <Switch
          label={t("Obiettivi delle quest", "Quest objectives")}
          hint={quests === 0 ? t("Nessuno da mostrare qui", "None to show here") : quests === 1 ? t("1 da fare qui", "1 to do here") : t(`${quests} da fare qui`, `${quests} to do here`)}
          color={colors.quests}
          isOn={layers.quests}
          onChange={(isOn) => onChange({ quests: isOn })}
        />
        <div inert={!layers.quests} className={`mt-2 grid gap-2 transition-opacity duration-150 ${layers.quests ? "" : "opacity-40"}`}>
          <Choice<QuestStyle>
            label={t("Come mostrarli", "How to show them")}
            value={layers.questStyle}
            options={[{ value: "exact", label: t("Punto preciso", "Exact point") }, { value: "area", label: t("Area circa", "Rough area") }]}
            onChange={(questStyle) => onChange({ questStyle })}
          />
          <p className="text-sm text-pretty text-muted">
            {layers.questStyle === "exact" ? t("Segna il posto esatto.", "Marks the very place.") : t("Il posto è dentro il cerchio, ma non al centro: lo cerchi tu.", "The place is inside the circle, but not in the middle: finding it is up to you.")}
          </p>
        </div>
      </div>
    </div>
  );
}
