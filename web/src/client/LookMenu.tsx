import { type ReactNode, useId } from "react";
import { MEASURED, type RaidMap } from "../shared/types.ts";
import { useDropdown } from "./dropdown.ts";
import { Glyph } from "./icons.tsx";
import { t } from "./lang.ts";
import { colorOf, getUsual, type Look, ranges, styleLabels, styleNames, type StyleName, styles, tintLabels, tints } from "./mapStyles.ts";

/** Grass, road, roof, water and a wood: enough to tell a style from another */
function Swatch({ style }: { style: StyleName }) {
  const { ground, roof, leaves, ramp } = styles[style];
  const [low, middle, high] = ramp ? [ramp[0], ramp[1], ramp[3]] : [ground[1], ground[2], leaves];
  return (
    <svg aria-hidden viewBox="0 0 48 28" preserveAspectRatio="xMidYMid slice" className="block h-9 w-full">
      <rect width="48" height="28" fill={low} />
      <path d="M0 0h20L8 28H0z" fill={middle} />
      <path d="M30 0h18v14z" fill={high} />
      <path d="M33 28c2-7 8-9 15-9v9z" fill={ground[9]} />
      <path d="M21 0h5L16 28h-5z" fill={ground[3]} />
      <path d="M27.500 9.500h9v8h-9z" fill="rgb(0 0 0 / 0.45)" />
      <path d="M26 8h9v8h-9z" fill={roof} />
    </svg>
  );
}

function Styles({ value, onChange }: { value: StyleName; onChange: (style: StyleName) => void }) {
  const name = useId();
  return (
    <fieldset>
      <legend className="mb-2 font-semibold">{t("Stile", "Style")}</legend>
      <div className="grid grid-cols-3 gap-2">
        {styleNames.map((style) => (
          <label
            key={style}
            className="cursor-pointer overflow-hidden rounded-sm border border-line text-muted transition-colors duration-150 hover:border-muted hover:text-ink has-checked:border-brass has-checked:bg-raised has-checked:text-ink has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-brass"
          >
            <input type="radio" name={name} className="sr-only" checked={value === style} onChange={() => onChange(style)} />
            <Swatch style={style} />
            <span className="block px-1 py-1.5 text-center text-sm leading-tight">{styleLabels[style]}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function Toggle({ label, isOn, onChange }: { label: string; isOn: boolean; onChange: (isOn: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={isOn} className="switch -mx-2 flex min-h-11 items-center gap-3 rounded-sm px-2 text-left transition-colors duration-150 hover:bg-raised" onClick={() => onChange(!isOn)}>
      <span className="min-w-0 flex-1">{label}</span>
      <span aria-hidden className="switch-track"><span className="switch-thumb" /></span>
    </button>
  );
}

function Slider({ label, value, range, step = 5, show, onChange }: { label: string; value: number; range: readonly [number, number]; step?: number; show: (value: number) => string; onChange: (value: number) => void }) {
  const id = useId();
  const [least, most] = range;
  return (
    <div>
      <div className="flex justify-between gap-3 text-sm">
        <label htmlFor={id}>{label}</label>
        <span aria-hidden className="text-muted tabular-nums">{show(value)}</span>
      </div>
      <input
        id={id}
        type="range"
        className="range"
        min={least}
        max={most}
        step={step}
        value={value}
        aria-valuetext={show(value)}
        style={{ ["--part" as string]: (value - least) / (most - least) }}
        onChange={(event) => onChange(event.target.valueAsNumber)}
      />
    </div>
  );
}

/** What belongs to a switch goes away with it */
function Under({ isOpen, children }: { isOpen: boolean; children: ReactNode }) {
  return (
    <div className="unfold" data-open={isOpen || undefined} inert={!isOpen}>
      <div className="grid gap-1 pb-2">{children}</div>
    </div>
  );
}

const percent = (value: number) => `${value}%`;
const winds = [t("nord", "north"), t("nord-est", "north-east"), t("est", "east"), t("sud-est", "south-east"), t("sud", "south"), t("sud-ovest", "south-west"), t("ovest", "west"), t("nord-ovest", "north-west")];
const windOf = (value: number) => winds[Math.round(value / 45) % 8]!;
const degrees = (value: number) => `${value}°`;

/** How the map is painted. Every change shows at once on the map behind. */
export function LookMenu({ map, look, is3d, isChanged, onChange, onReset }: { map: RaidMap | null; look: Look; is3d: boolean; isChanged: boolean; onChange: (part: Partial<Look>) => void; onReset: () => void }) {
  const { isOpen, setIsOpen, box, button, onBlur } = useDropdown();
  return (
    <div ref={box} className="shrink-0 sm:relative" onBlur={onBlur}>
      <button ref={button} type="button" aria-expanded={isOpen} className="btn-quiet flex items-center gap-2 aria-expanded:bg-raised max-sm:px-2" onClick={() => setIsOpen(!isOpen)}>
        <Glyph name="palette" />
        {t("Aspetto", "Look")}
      </button>
      <div data-open={isOpen || undefined} inert={!isOpen} className="menu look-menu absolute top-full right-0 z-30 mt-2 w-88 max-w-[calc(100vw-2rem)] overflow-y-auto overscroll-contain rounded-sm border border-line bg-panel shadow-lg shadow-black/60">
        <div className="grid gap-5 p-4">
          {map && map.version < MEASURED && (
            <p role="status" className="text-sm text-pretty text-muted">
              {map.savedAt === 0
                ? t("Di questa mappa c'è solo lo schizzo: queste scelte si vedranno dopo la prima raid qui.", "This map is only a sketch: these choices will show after the first raid here.")
                : t("Questa mappa è ancora un'immagine del vecchio tipo: queste scelte si vedranno dopo la prossima raid qui.", "This map is still a picture of the old kind: these choices will show after the next raid here.")}
            </p>
          )}
          <Styles value={look.style} onChange={(style) => onChange({ style })} />
          <section className="grid">
            <h3 className="mb-1 font-semibold">{t("Luce", "Light")}</h3>
            <Toggle label={t("Ombre", "Shadows")} isOn={look.shadows} onChange={(shadows) => onChange({ shadows })} />
            <Under isOpen={look.shadows}>
              <Slider label={t("Intensità", "Strength")} value={look.shadowDepth} range={ranges.shadowDepth} show={percent} onChange={(shadowDepth) => onChange({ shadowDepth })} />
            </Under>
            <Toggle label={t("Rilievo del terreno", "Shape of the ground")} isOn={look.relief} onChange={(relief) => onChange({ relief })} />
            <Under isOpen={look.relief}>
              <Slider label={t("Intensità", "Strength")} value={look.reliefDepth} range={ranges.reliefDepth} step={10} show={percent} onChange={(reliefDepth) => onChange({ reliefDepth })} />
            </Under>
            <Under isOpen={look.shadows || look.relief}>
              <Slider label={t("Il sole sta a", "The sun is to the")} value={look.sunFrom} range={ranges.sunFrom} step={15} show={windOf} onChange={(sunFrom) => onChange({ sunFrom })} />
              <Slider label={t("Altezza del sole", "Height of the sun")} value={look.sunHeight} range={ranges.sunHeight} show={degrees} onChange={(sunHeight) => onChange({ sunHeight })} />
            </Under>
          </section>
          <section className="grid">
            <h3 className="mb-1 font-semibold">{t("Elementi", "Details")}</h3>
            <Toggle label={t("Alberi", "Trees")} isOn={look.trees} onChange={(trees) => onChange({ trees })} />
            <Toggle label={t("Curve di livello", "Height lines")} isOn={look.contours} onChange={(contours) => onChange({ contours })} />
            <Toggle label={t("Bordi di edifici e oggetti", "Outlines of buildings and things")} isOn={look.edges} onChange={(edges) => onChange({ edges })} />
            <Toggle label={t("Profondità dell'acqua", "Depth of the water")} isOn={look.waterDepth} onChange={(waterDepth) => onChange({ waterDepth })} />
            <Toggle label={t("Trama del terreno", "Texture of the ground")} isOn={look.grain} onChange={(grain) => onChange({ grain })} />
            <Under isOpen={is3d}>
              <Slider label={t("Altezze nella vista 3D", "Heights in the 3D view")} value={look.tall} range={ranges.tall} step={10} show={percent} onChange={(tall) => onChange({ tall })} />
            </Under>
          </section>
          <section className="grid gap-1">
            <h3 className="mb-1 font-semibold">{t("Colori", "Colours")}</h3>
            <Slider label={t("Luminosità", "Brightness")} value={look.brightness} range={ranges.brightness} show={percent} onChange={(brightness) => onChange({ brightness })} />
            <Slider label={t("Saturazione", "Saturation")} value={look.saturation} range={ranges.saturation} step={10} show={percent} onChange={(saturation) => onChange({ saturation })} />
            <div className="mt-2 grid grid-cols-4 gap-2">
              {tints.map((tint) => (
                <label key={tint} className="grid cursor-pointer gap-1 text-center text-sm">
                  <input type="color" className="well" value={look.tints[tint] ?? colorOf(look.style, tint)} onChange={(event) => onChange({ tints: { ...look.tints, [tint]: event.target.value } })} />
                  {tintLabels[tint]}
                </label>
              ))}
            </div>
            <button type="button" className="btn-quiet mt-2 text-sm" disabled={!Object.keys(look.tints).length} onClick={() => onChange({ tints: getUsual().tints })}>{t("Usa i colori dello stile", "Use the colours of the style")}</button>
          </section>
          <button type="button" className="btn-quiet" disabled={!isChanged} onClick={onReset}>{t("Rimetti tutto com'era", "Put everything back")}</button>
        </div>
      </div>
    </div>
  );
}
