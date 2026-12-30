import type { PlanStop } from "../shared/types.ts";
import { Glyph } from "./icons.tsx";
import { t } from "./lang.ts";
import { colors } from "./MapLayers.tsx";
import { useListMotion } from "./motion.ts";
import { distance, lengthOf } from "./planner.ts";
import { format, Problem, toast } from "./ui.tsx";

const metres = (value: number) => (value < 1000 ? `${format(Math.round(value / 5) * 5)} m` : `${(value / 1000).toFixed(1)} km`);

/** The stops of the plan, in order. Shown are the same, where the map puts them: distances must not tell more than it does. */
export function RoutePanel(props: {
  stops: PlanStop[];
  shown: PlanStop[];
  done: Set<string>;
  /** Null when not in this raid, or hidden */
  me: { x: number; z: number } | null;
  isEditing: boolean;
  isReady: boolean;
  error: string | null;
  /** How many objectives the map shows that are not in the plan */
  missing: number;
  onEdit: (isEditing: boolean) => void;
  onSave: (stops: PlanStop[]) => void;
  onAddQuests: () => void;
  onArrange: () => void;
  onLook: (stop: PlanStop) => void;
}) {
  const { stops, shown, done, me, isEditing, isReady, error, missing, onEdit, onSave, onAddQuests, onArrange, onLook } = props;
  const list = useListMotion<HTMLOListElement>();
  const next = shown.find((stop) => !done.has(stop.id));
  const over = stops.filter((stop) => done.has(stop.id)).length;

  const move = (index: number, by: number) => {
    const order = [...stops];
    const [stop] = order.splice(index, 1);
    order.splice(index + by, 0, stop!);
    onSave(order);
  };
  const clear = (left: PlanStop[], text: string) => {
    onSave(left);
    toast(text, { action: { label: t("Annulla", "Undo"), run: () => onSave(stops) } });
  };

  return (
    <section aria-label={t("Percorso", "Route")} className="grid gap-3 border border-line bg-panel p-4">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-semibold">{t("Percorso", "Route")}</h2>
          {stops.length > 1 && <p className="text-sm text-muted tabular-nums">{t(`${stops.length} tappe, ${metres(lengthOf(shown))} in linea d'aria`, `${stops.length} stops, ${metres(lengthOf(shown))} in a straight line`)}</p>}
        </div>
        <button type="button" className={`shrink-0 ${isEditing ? "btn" : "btn-quiet"}`} disabled={!isReady} onClick={() => onEdit(!isEditing)}>
          {isEditing ? t("Fatto", "Done") : stops.length ? t("Modifica", "Edit") : t("Pianifica", "Plan")}
        </button>
      </div>

      {error && <Problem>{error}</Problem>}
      {isReady && stops.length === 0 && (
        <p className="text-sm text-pretty text-muted">
          {isEditing
            ? t("Tocca sulla mappa le quest, le uscite o un punto qualsiasi: diventano le tappe, nell'ordine in cui le tocchi.", "Tap quests, exits or any point on the map: they become the stops, in the order you tap them.")
            : t("Scegli le tappe prima di partire: le ritrovi qui in raid, anche sul telefono.", "Choose the stops before you leave: you find them here in raid, on your phone too.")}
        </p>
      )}

      {stops.length > 0 && (
        <ol ref={list} className="relative -mx-2 grid">
          {stops.map((stop, index) => {
            const isDone = done.has(stop.id);
            const place = shown[index]!;
            const from = stop.id === next?.id && me ? me : shown[index - 1];
            return (
              <li key={stop.id} data-key={stop.id} className="rounded-sm">
                <button type="button" className="flex min-h-11 w-full items-start gap-2.5 rounded-sm px-2 py-1.5 text-left transition-colors duration-150 hover:bg-raised active:bg-raised" onClick={() => onLook(place)}>
                  <span
                    aria-hidden
                    className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full text-[0.8rem] leading-none font-bold text-black tabular-nums"
                    style={{ backgroundColor: isDone ? "var(--color-muted)" : colors.route }}
                  >
                    {isDone ? <Glyph name="check" className="size-4" /> : index + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={`block leading-tight text-pretty ${isDone ? "text-muted line-through" : "font-semibold"}`}>{stop.name}</span>
                    {isDone && <span className="sr-only">{t("Fatta", "Done")}</span>}
                    {stop.text && !isDone && <span className="mt-0.5 line-clamp-2 text-sm leading-snug text-muted">{stop.text}</span>}
                  </span>
                  {from && !isDone && (
                    <span className="mt-0.5 shrink-0 text-sm text-muted tabular-nums">
                      {from === me && <span className="sr-only">{t("Da te: ", "From you: ")}</span>}
                      {metres(distance(from, place))}
                    </span>
                  )}
                </button>
                {isEditing && (
                  <div className="enter-fade -mt-1 flex justify-end gap-1 px-1 pb-1">
                    <button type="button" className="btn-bare" disabled={index === 0} aria-label={t(`Sposta prima: ${stop.name}`, `Move earlier: ${stop.name}`)} onClick={() => move(index, -1)}><Glyph name="down" className="size-5 rotate-180" /></button>
                    <button type="button" className="btn-bare" disabled={index === stops.length - 1} aria-label={t(`Sposta dopo: ${stop.name}`, `Move later: ${stop.name}`)} onClick={() => move(index, 1)}><Glyph name="down" /></button>
                    <button type="button" className="btn-bare" aria-label={t(`Togli: ${stop.name}`, `Remove: ${stop.name}`)} onClick={() => onSave(stops.filter(({ id }) => id !== stop.id))}><Glyph name="close" /></button>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}

      {isReady && (missing > 0 || stops.length > 0) && (
        <div className="flex flex-wrap gap-2">
          {missing > 0 && <button type="button" className="btn-quiet" onClick={onAddQuests}>{t(`Aggiungi obiettivi (${missing})`, `Add objectives (${missing})`)}</button>}
          {stops.length > 2 && <button type="button" className="btn-quiet" onClick={onArrange}>{t("Accorcia il giro", "Shorten the way")}</button>}
          {over > 0 && <button type="button" className="btn-quiet" onClick={() => clear(stops.filter((stop) => !done.has(stop.id)), t("Tappe fatte tolte.", "Done stops removed."))}>{t("Togli le fatte", "Remove done")}</button>}
          {isEditing && stops.length > 0 && <button type="button" className="btn-quiet" onClick={() => clear([], t("Percorso svuotato.", "Route cleared."))}>{t("Svuota", "Clear")}</button>}
        </div>
      )}
    </section>
  );
}
