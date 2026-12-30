import { useEffect, useId, useState } from "react";
import type { HideoutArea, HideoutPlan, HideoutRecipe, HideoutRun, HideoutState } from "../shared/types.ts";
import { explain, type Items, useAct, useHideout, useHideoutPlan } from "./api.ts";
import { Glyph } from "./icons.tsx";
import { useListMotion } from "./motion.ts";
import { go, goToView, useRoute } from "./route.ts";
import { Action, Bones, Choice, currencyOf, format, Icon, Notice, Problem, SearchField, tintOf, toast } from "./ui.tsx";
import { locale, t } from "./lang.ts";

const GENERATOR = 4;
const WATER = 6;
const SCAV_CASE = 14;
const AIR = 17;
const BITCOIN = 20;
/** Below this the fuel is about to end */
const LOW_FUEL = 2 * 3600;

/** All a part of the page needs. At is when the state was read, since its amounts go on changing by themselves. */
type Place = { plan: HideoutPlan; state: HideoutState; at: number; catalog: Items; canChange: boolean };

export const showTime = (seconds: number) => {
  const whole = Math.max(0, Math.ceil(seconds));
  const [days, hours, minutes] = [Math.floor(whole / 86400), Math.floor((whole % 86400) / 3600), Math.floor((whole % 3600) / 60)];
  if (days > 0) return hours > 0 ? t(`${days} g ${hours} h`, `${days} d ${hours} h`) : t(`${days} g`, `${days} d`);
  if (hours > 0) return `${hours} h ${String(minutes).padStart(2, "0")} min`;
  return `${minutes}:${String(whole % 60).padStart(2, "0")}`;
};

/** Seconds since the amounts of the state were true, counted here between a read and the next */
function useSince({ state, at }: Place) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return state.age + Math.max(0, now - at) / 1000;
}

const areaName = (plan: HideoutPlan, type: number) => plan.areas.find((area) => area.type === type)?.name ?? t("Rifugio", "Hideout");
const nameOf = (catalog: Items, tpl: string) => catalog.byId.get(tpl)?.name ?? t("Oggetto", "Item");
const seeStash = { label: t("Vedi nello stash", "Show in stash"), run: () => goToView("stash") };

function describeRun(run: HideoutRun, { plan, catalog }: Place) {
  const recipe = plan.recipes.find((entry) => entry.id === run.recipeId);
  if (recipe?.tpl) return { item: catalog.byId.get(recipe.tpl), name: nameOf(catalog, recipe.tpl), count: run.stored || recipe.count };
  return { item: undefined, name: run.kind === "scav" ? t("Spedizione degli Scav", "Scav expedition") : run.kind === "circle" ? t("Rituale", "Ritual") : areaName(plan, run.area), count: 1 };
}

function Tile({ tpl, catalog, className = "size-12" }: { tpl?: string; catalog: Items; className?: string }) {
  const item = tpl ? catalog.byId.get(tpl) : undefined;
  return (
    <span className={`grid shrink-0 place-items-center border border-line ${className}`} style={{ backgroundColor: tintOf(item) }}>
      {tpl ? <Icon item={item} className="size-full" /> : <Glyph name="hideout" className="size-6 text-muted" />}
    </span>
  );
}

function Bar({ value, tone = "bg-brass" }: { value: number; tone?: string }) {
  return (
    <span aria-hidden className="block h-1.5 overflow-hidden bg-raised">
      <span className={`block h-full origin-left transition-[scale,background-color] duration-1000 ease-linear ${tone}`} style={{ scale: `${Math.min(1, Math.max(0, value))} 1` }} />
    </span>
  );
}

// ---- Power

function Power({ place, link = false }: { place: Place; link?: boolean }) {
  const { state, canChange } = place;
  const since = useSince(place);
  const power = useAct("power");
  const label = useId();
  // The switch moves at once and comes back only if the change is refused
  const on = power.isPending ? power.variables.on : state.power.on;
  const { installed, rate } = state.power;
  const fuel = Math.max(0, state.power.fuel - (state.power.on ? rate * since : 0));
  const left = rate > 0 ? fuel / rate : null;
  const isLow = left !== null && left < LOW_FUEL;
  const slots = state.areas.find((area) => area.type === GENERATOR)?.slots ?? [];
  const full = slots.reduce((sum, slot) => sum + (slot.item?.max ?? 0), 0);

  if (!installed)
    return link && (
      <section className="flex flex-wrap items-center justify-between gap-3 border border-line bg-panel p-4">
        <p className="text-pretty">{t("Il generatore non c'è ancora. Senza corrente quasi tutto resta fermo.", "There is no generator yet. Without power, almost everything stands still.")}</p>
        <button type="button" className="btn-quiet" onClick={() => go("hideout", { area: String(GENERATOR) })}>{t("Vedi cosa serve", "See what it takes")}</button>
      </section>
    );
  return (
    <section aria-labelledby={label} className="grid gap-3 border border-line bg-panel p-4">
      <div className="flex items-center gap-4">
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-labelledby={label}
          aria-busy={power.isPending}
          disabled={!canChange || power.isPending || (!on && fuel <= 0)}
          className="group grid min-h-11 shrink-0 place-items-center disabled:opacity-45 aria-busy:opacity-100"
          onClick={() => power.run({ on: !on }, () => toast(on ? t("Generatore spento.", "Generator off.") : t("Generatore acceso.", "Generator on.")))}
        >
          <span className="flex h-8 w-14 items-center rounded-full border border-line bg-ground p-1 transition-colors duration-150 group-aria-checked:border-brass group-aria-checked:bg-brass">
            <span className="size-5.5 rounded-full bg-muted transition-[translate,background-color] duration-250 ease-soft group-aria-checked:translate-x-6 group-aria-checked:bg-onbrass motion-reduce:transition-none" />
          </span>
        </button>
        <div className="min-w-0 flex-1">
          <h2 id={label} className="text-lg leading-tight font-semibold">{on ? t("Generatore acceso", "Generator on") : t("Generatore spento", "Generator off")}</h2>
          <p className={`text-sm tabular-nums ${isLow ? "text-bad" : "text-muted"}`}>
            {fuel <= 0 ? t("Senza carburante", "Out of fuel") : left === null ? t(`Carburante: ${format(fuel)}`, `Fuel: ${format(fuel)}`) : t(`Carburante per ${showTime(left)}${on ? "" : " da acceso"}`, `Fuel for ${showTime(left)}${on ? "" : " when on"}`)}
          </p>
        </div>
        {link && (
          <button type="button" aria-label={t("Carburante", "Fuel")} className="btn-quiet shrink-0" onClick={() => go("hideout", { area: String(GENERATOR) })}>
            <span className="max-sm:hidden">{t("Carburante", "Fuel")}</span>
            <Glyph name="next" className="size-5 sm:hidden" />
          </button>
        )}
      </div>
      {full > 0 && <Bar value={fuel / full} tone={isLow ? "bg-bad" : "bg-brass"} />}
      {power.isError && <Problem>{explain(power.error)}</Problem>}
    </section>
  );
}

// ---- What is being made

function Run({ run, place, showArea }: { run: HideoutRun; place: Place; showArea: boolean }) {
  const since = useSince(place);
  const harvest = useAct("harvest");
  const { name, item, count } = describeRun(run, place);
  const isFull = run.limit !== null && run.stored !== null && run.stored >= run.limit;
  // Some go on by themselves while what is done waits
  const isDone = isFull || (run.ready && run.limit === null);
  const progress = isDone ? run.total : Math.min(run.total, run.progress + run.speed * since);
  const left = run.speed > 0 ? (run.total - progress) / run.speed : null;
  const describe = () => {
    if (isFull) return t("Pieno: ritira per farla ripartire", "Full: collect to start it again");
    if (isDone) return t("Pronto", "Ready");
    if (left === null) return t("Fermo: manca la corrente o un pezzo", "Stopped: no power, or a part is missing");
    if (left <= 0) return t("Quasi pronto…", "Almost ready…");
    return `${showTime(left)}${place.state.power.on || run.speed === 1 ? "" : t(", lento senza corrente", ", slow without power")}`;
  };
  return (
    <li data-key={run.recipeId} className="grid gap-2 border-b border-line bg-ground py-3">
      <div className="flex items-center gap-3">
        <Tile tpl={item?.id} catalog={place.catalog} />
        <div className="min-w-0 flex-1">
          <p className="line-clamp-2 leading-tight font-semibold">{name}{count > 1 && ` × ${format(count)}`}</p>
          <p className="text-sm text-muted tabular-nums">
            {showArea && <>{areaName(place.plan, run.area)} · </>}
            <span className={isDone ? "text-good" : ""}>{describe()}</span>
            {run.limit !== null && t(` · ${run.stored ?? 0} su ${run.limit} da ritirare`, ` · ${run.stored ?? 0} of ${run.limit} to collect`)}
          </p>
        </div>
        {run.ready && run.kind !== "circle" && (
          <Action className="btn enter-fade shrink-0" busy={harvest.isPending} busyLabel={t("Ritiro…", "Collecting…")} disabled={!place.canChange} aria-label={t(`Ritira ${name}`, `Collect ${name}`)} onClick={() => harvest.run({ recipeId: run.recipeId }, () => toast(t(`Ritirato: ${name}.`, `Collected: ${name}.`), { action: seeStash }))}>{t("Ritira", "Collect")}</Action>
        )}
      </div>
      <Bar value={run.total > 0 ? progress / run.total : 0} tone={isDone ? "bg-good" : "bg-brass"} />
      {run.kind === "circle" && run.ready && <p className="text-sm text-muted">{t("Si ritira dal gioco.", "Collect it in game.")}</p>}
      {harvest.isError && <Problem>{explain(harvest.error)}</Problem>}
    </li>
  );
}

function Runs({ runs, place, showArea = false }: { runs: HideoutRun[]; place: Place; showArea?: boolean }) {
  const list = useListMotion<HTMLUListElement>();
  return (
    <ul ref={list} className="relative border-t border-line">
      {runs.map((run) => <Run key={run.recipeId} run={run} place={place} showArea={showArea} />)}
    </ul>
  );
}

// ---- What goes in the slots: fuel, filters, graphics cards

const slotWords: Record<number, { title: string; none: string }> = {
  [GENERATOR]: { title: t("Carburante", "Fuel"), none: t("Non hai taniche nello stash.", "You have no fuel cans in the stash.") },
  [WATER]: { title: t("Filtro dell'acqua", "Water filter"), none: t("Non hai filtri per l'acqua nello stash.", "You have no water filters in the stash.") },
  [AIR]: { title: t("Filtri dell'aria", "Air filters"), none: t("Non hai filtri per l'aria nello stash.", "You have no air filters in the stash.") },
  [BITCOIN]: { title: t("Schede video", "Graphics cards"), none: t("Non hai schede video nello stash.", "You have no graphics cards in the stash.") },
};

function Slots({ area, place, wide }: { area: HideoutArea; place: Place; wide: boolean }) {
  const { state, catalog, canChange } = place;
  const fill = useAct("fill");
  const empty = useAct("empty");
  const words = slotWords[area.type] ?? { title: t("Oggetti installati", "Installed items"), none: t("Nello stash non hai niente da metterci.", "You have nothing in the stash that fits here.") };
  const used = area.slots.filter((slot) => slot.item);
  const free = area.slots.length - used.length;
  const many = area.type === BITCOIN;
  const last = used.at(-1);
  const busy = fill.isPending || empty.isPending;
  // Those that are the same share one row
  const groups = new Map<string, HideoutState["supply"]>();
  for (const item of state.supply) {
    if (item.area !== area.type) continue;
    const key = `${item.tpl}/${Math.round(item.left)}`;
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }

  const put = (itemIds: string[], tpl: string) =>
    fill.run({ area: area.type, itemIds }, () => toast(itemIds.length > 1 ? t(`${itemIds.length} pezzi installati.`, `${itemIds.length} pieces installed.`) : t(`Installato: ${nameOf(catalog, tpl)}.`, `Installed: ${nameOf(catalog, tpl)}.`)));
  const take = (slot: number, tpl: string) => empty.run({ area: area.type, slot }, () => toast(t(`Tolto: ${nameOf(catalog, tpl)}.`, `Removed: ${nameOf(catalog, tpl)}.`), { action: seeStash }));

  return (
    <section className={`grid grid-cols-1 items-start gap-x-10 gap-y-3 ${wide ? "lg:col-span-2 lg:grid-cols-2" : ""}`}>
      <div className="grid gap-3">
        <h3 className="flex items-baseline justify-between gap-3 text-lg font-semibold">
          {words.title}
          <span className="text-sm font-normal text-muted tabular-nums">{used.length}{t(" di ", " of ")}{area.slots.length}</span>
        </h3>
        {many ? (
          <>
            <Bar value={used.length / Math.max(1, area.slots.length)} />
            {last?.item && <Action className="btn-quiet justify-self-start" busy={empty.isPending} busyLabel={t("Tolgo…", "Removing…")} disabled={!canChange || busy} onClick={() => take(last.index, last.item!.tpl)}>{t("Togline una", "Remove one")}</Action>}
          </>
        ) : (
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))] gap-2">
            {area.slots.map(({ index, item }) => (
              <li key={index} className={`grid min-h-40 gap-2 border p-2 ${item ? "content-between border-line bg-panel" : "place-items-center border-dashed border-line text-sm text-muted"}`}>
                {item ? (
                  <>
                    <Icon item={catalog.byId.get(item.tpl)} className="mx-auto h-14 w-full" />
                    <span className="grid gap-1 text-center text-sm tabular-nums">
                      <span className="truncate">{catalog.byId.get(item.tpl)?.shortName}</span>
                      {item.max > 0 && <Bar value={item.left / item.max} tone={item.left / item.max < 0.15 ? "bg-bad" : "bg-brass"} />}
                      {item.max > 0 && <span className="text-muted">{format(item.left)}/{format(item.max)}</span>}
                    </span>
                    <button type="button" className="btn-quiet px-1 text-sm" disabled={!canChange || busy} aria-label={t(`Togli ${nameOf(catalog, item.tpl)}`, `Remove ${nameOf(catalog, item.tpl)}`)} onClick={() => take(index, item.tpl)}>{t("Togli", "Remove")}</button>
                  </>
                ) : t("Vuoto", "Empty")}
              </li>
            ))}
          </ul>
        )}
        {fill.isError && <Problem>{explain(fill.error)}</Problem>}
        {empty.isError && <Problem>{explain(empty.error)}</Problem>}
      </div>
      <div className="grid gap-3">
        <h4 className="font-semibold">{t("Nello stash", "In the stash")}</h4>
        {groups.size === 0 ? (
          <p className="text-sm text-muted">{words.none}</p>
        ) : (
          <ul aria-label={t("Da installare", "To install")} className="divide-y divide-line border-y border-line">
            {[...groups].map(([key, items]) => {
              const { tpl, left, max } = items[0]!;
              const fits = many ? Math.min(free, items.length) : 1;
              return (
                <li key={key} className="flex items-center gap-3 py-2">
                  <Tile tpl={tpl} catalog={catalog} className="size-11" />
                  <p className="min-w-0 flex-1 leading-tight">
                    <span className="line-clamp-2">{nameOf(catalog, tpl)}</span>
                    <span className="text-sm text-muted tabular-nums">{[max > 0 && `${format(left)}/${format(max)}`, items.length > 1 && t(`${items.length} pezzi`, `${items.length} pieces`)].filter(Boolean).join(" · ")}</span>
                  </p>
                  {fits > 1 && <button type="button" className="btn-quiet shrink-0" disabled={!canChange || busy} onClick={() => put(items.slice(0, fits).map((item) => item.id), tpl)}>{t("Metti ", "Install ")}{fits}</button>}
                  <button type="button" className="btn-quiet shrink-0" disabled={!canChange || busy || free === 0} aria-label={t(`Metti ${nameOf(catalog, tpl)}`, `Install ${nameOf(catalog, tpl)}`)} onClick={() => put([items[0]!.id], tpl)}>{fits > 1 ? t("Metti 1", "Install 1") : t("Metti", "Install")}</button>
                </li>
              );
            })}
          </ul>
        )}
        {free === 0 && groups.size > 0 && <p className="text-sm text-muted">{t("Tutti i posti sono occupati.", "All slots are taken.")}</p>}
      </div>
    </section>
  );
}

// ---- Recipes

const haveOf = (state: HideoutState, need: HideoutRecipe["needs"][number]) => state.owned[need.assembled ? `${need.tpl}:assembled` : need.tpl] ?? 0;
const hasAll = (recipe: HideoutRecipe, state: HideoutState) => recipe.needs.every((need) => haveOf(state, need) >= need.count);

/** An item asked for. It leads to the market, where to get what is missing. */
function Need({ tpl, count, have, note, catalog }: { tpl: string; count: number; have: number; note?: string; catalog: Items }) {
  const item = catalog.byId.get(tpl);
  const enough = have >= count;
  return (
    <button type="button" title={t(`${item?.name ?? "Oggetto"}: cerca sul flea`, `${item?.name ?? "Item"}: search on the flea`)} className="flex min-h-11 items-center gap-2 border border-line bg-panel py-0.5 pr-2.5 pl-0.5 text-left text-sm transition-colors duration-150 hover:bg-raised" onClick={() => go("flea", { tpl })}>
      <span className="grid size-9 shrink-0 place-items-center" style={{ backgroundColor: tintOf(item) }}><Icon item={item} className="size-full" /></span>
      <span className="leading-tight">
        <span className="block max-w-32 truncate">{currencyOf(tpl) ? t("Contanti", "Cash") : item?.shortName || t("Oggetto", "Item")}{note && <span className="text-muted"> {note}</span>}</span>
        <span className={`tabular-nums ${enough ? "text-good" : "text-bad"}`}>
          {format(Math.min(have, count))}/{format(count)}
          <span className="sr-only">{enough ? t(" ce l'hai", " you have it") : t(" non basta", " not enough")}</span>
        </span>
      </span>
    </button>
  );
}

const range = ({ min, max }: { min: number; max: number }) => (min === max ? String(max) : `${min}-${max}`);
function describeLoot(loot: NonNullable<HideoutRecipe["loot"]>) {
  const kinds = [[t("comuni", "common"), loot.common], [t("rari", "rare"), loot.rare], [t("super rari", "super rare"), loot.superrare]] as const;
  return kinds.filter(([, amount]) => amount.max > 0).map(([name, amount]) => `${range(amount)} ${name}`).join(", ");
}

/** Why it cannot start, apart from missing items, which are plain to see */
function obstacle(recipe: HideoutRecipe, level: number, state: HideoutState) {
  if (recipe.onlyInGame) return t("Si avvia solo dal gioco", "Can only be started in game");
  if (state.closed.includes(recipe.id)) return t("Si sblocca con una missione", "Unlocked by a quest");
  if (recipe.level > level) return t(`Serve il livello ${recipe.level}`, `Needs level ${recipe.level}`);
  if (recipe.needsPower && !state.power.on) return t("Serve il generatore acceso", "Needs the generator on");
  return null;
}

function Recipe({ recipe, level, isBusy, place }: { recipe: HideoutRecipe; level: number; isBusy: boolean; place: Place }) {
  const { state, catalog, canChange } = place;
  const craft = useAct("craft");
  const why = obstacle(recipe, level, state);
  const name = recipe.tpl ? nameOf(catalog, recipe.tpl) : t("Manda gli Scav a cercare", "Send the Scavs to search");
  return (
    <li data-key={recipe.id} className="grid gap-3 border-b border-line bg-ground py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto]">
      <div className="flex min-w-0 items-center gap-3">
        <Tile tpl={recipe.tpl ?? undefined} catalog={catalog} />
        <div className="min-w-0">
          <p className="line-clamp-2 leading-tight font-semibold">{name}{recipe.count > 1 && ` × ${format(recipe.count)}`}</p>
          <p className="text-sm text-muted tabular-nums">
            {showTime(state.times[recipe.id] ?? recipe.time)}
            {recipe.loot && ` · ${describeLoot(recipe.loot)}`}
            {why && <span className="text-brass"> · {why}</span>}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2 sm:max-lg:col-span-2">
        {recipe.needs.map((need, index) => <Need key={index} tpl={need.tpl} count={need.count} have={haveOf(state, need)} note={need.tool ? t("(torna)", "(returned)") : undefined} catalog={catalog} />)}
      </div>
      <Action className="btn max-sm:w-full sm:max-lg:col-start-2 sm:max-lg:row-start-1" busy={craft.isPending} busyLabel={t("Avvio…", "Starting…")} disabled={!canChange || isBusy || why !== null || !hasAll(recipe, state)} aria-label={t(`Avvia ${name}`, `Start ${name}`)} onClick={() => craft.run({ recipeId: recipe.id }, () => toast(t(`Avviato: ${name}.`, `Started: ${name}.`)))}>{t("Avvia", "Start")}</Action>
      {craft.isError && <div className="sm:col-span-2 lg:col-span-3"><Problem>{explain(craft.error)}</Problem></div>}
    </li>
  );
}

function Recipes({ area, recipes, place }: { area: HideoutArea; recipes: HideoutRecipe[]; place: Place }) {
  const { state, catalog } = place;
  const [text, setText] = useState("");
  const [only, setOnly] = useState<"all" | "ready">("all");
  const list = useListMotion<HTMLUListElement>();
  const isBusy = state.running.some((run) => run.area === area.type && run.kind !== "continuous");
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const rank = (recipe: HideoutRecipe) => (obstacle(recipe, area.level, state) ? 2 : hasAll(recipe, state) ? 0 : 1);
  const shown = recipes
    .filter((recipe) => {
      const item = recipe.tpl ? catalog.byId.get(recipe.tpl) : undefined;
      const name = `${item?.name ?? ""} ${item?.shortName ?? ""}`.toLowerCase();
      return words.every((word) => name.includes(word)) && (only === "all" || rank(recipe) === 0);
    })
    .toSorted((a, b) => rank(a) - rank(b) || a.level - b.level);

  return (
    <section className="grid gap-3">
      <div>
        <h3 className="text-lg font-semibold">{area.type === SCAV_CASE ? t("Spedizioni", "Expeditions") : t("Cosa puoi produrre", "What you can craft")}</h3>
        <p className="max-w-prose text-sm text-muted text-pretty">
          {isBusy ? t("Qui c'è già una produzione: potrai avviarne un'altra dopo averla ritirata.", "Something is already being crafted here: collect it before starting another.") : t("Gli oggetti si prendono dallo stash. Una produzione avviata non si può annullare, come nel gioco.", "Items are taken from the stash. As in the game, a craft cannot be cancelled once started.")}
        </p>
      </div>
      {recipes.length > 6 && (
        <div className="flex flex-wrap gap-3">
          <SearchField label={t("Cerca un prodotto", "Search for a product")} value={text} onChange={setText} hotkey className="min-w-56 flex-1" />
          <Choice hideLabel label={t("Quali mostrare", "Which to show")} value={only} onChange={setOnly} options={[{ value: "all", label: t("Tutto", "All") }, { value: "ready", label: t("Ho i materiali", "I have the materials") }]} />
        </div>
      )}
      {shown.length === 0 ? (
        <Notice icon="search">{text ? t("Nessun prodotto con questo nome.", "No product with this name.") : t("Ora non hai i materiali per nessuna produzione.", "You don't have the materials for any craft right now.")}</Notice>
      ) : (
        <ul ref={list} className="relative border-t border-line">
          {shown.map((recipe) => <Recipe key={recipe.id} recipe={recipe} level={area.level} isBusy={isBusy} place={place} />)}
        </ul>
      )}
    </section>
  );
}

// ---- Upgrades

const canUpgrade = (area: HideoutArea) => !area.building && area.upgrade !== null && area.upgrade.needs.every((need) => need.have >= need.count);

function Works({ area, place }: { area: HideoutArea; place: Place }) {
  const { state, canChange } = place;
  const since = useSince(place);
  const finish = useAct("finish");
  const left = area.ends - state.now - (since - state.age);
  return (
    <section className="grid gap-3 border border-line bg-panel p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="tabular-nums"><strong className="font-semibold">{left > 0 ? t("Lavori in corso.", "Work in progress.") : t("Lavori finiti.", "Work finished.")}</strong>{left > 0 && t(` Mancano ${showTime(left)}.`, ` ${showTime(left)} left.`)}</p>
        {left <= 0 && <Action className="btn enter-fade" busy={finish.isPending} busyLabel={t("Completo…", "Completing…")} disabled={!canChange} onClick={() => finish.run({ area: area.type }, () => toast(t(`${areaName(place.plan, area.type)}: livello ${area.level + 1}.`, `${areaName(place.plan, area.type)}: level ${area.level + 1}.`)))}>{t("Completa", "Complete")}</Action>}
      </div>
      {finish.isError && <Problem>{explain(finish.error)}</Problem>}
    </section>
  );
}

function Upgrade({ area, place }: { area: HideoutArea; place: Place }) {
  const upgrade = useAct("upgrade");
  if (!area.upgrade) return null;
  const { needs, time } = area.upgrade;
  const items = needs.filter((need) => need.kind === "item");
  const rules = needs.filter((need) => need.kind !== "item");
  const isNew = area.level === 0;
  const describe = ({ kind, name, count }: (typeof rules)[number]) =>
    kind === "area" ? t(`${name}, livello ${count}`, `${name}, level ${count}`) : kind === "trader" ? t(`${name}, fedeltà ${count}`, `${name}, loyalty ${count}`) : kind === "skill" ? t(`Abilità ${name}, livello ${count}`, `${name} skill, level ${count}`) : name;
  return (
    <section className="grid gap-3">
      <div>
        <h3 className="text-lg font-semibold">{isNew ? t("Per costruirla", "To build it") : t(`Per il livello ${area.level + 1}`, `For level ${area.level + 1}`)}</h3>
        <p className="text-sm text-muted text-pretty">{time > 0 ? t(`I lavori durano ${showTime(time)}.`, `The work takes ${showTime(time)}.`) : t("I lavori finiscono subito.", "The work is done at once.")}{items.some((need) => need.fir) && t(" Dove c'è scritto FIR contano solo oggetti trovati in raid.", " Where it says FIR, only items found in raid count.")}</p>
      </div>
      {rules.length > 0 && (
        <ul className="grid gap-1">
          {rules.map((need) => {
            const done = need.have >= need.count;
            return (
              <li key={`${need.kind}/${need.id}`} className="flex items-start gap-2">
                <Glyph name={done ? "check" : "close"} className={`mt-0.5 size-5 ${done ? "text-good" : "text-bad"}`} />
                <span>{describe(need)}<span className="sr-only">{done ? t(", fatto", ", done") : t(", manca", ", missing")}</span></span>
              </li>
            );
          })}
        </ul>
      )}
      {items.length > 0 && <div className="flex flex-wrap gap-2">{items.map((need) => <Need key={need.id} tpl={need.id} count={need.count} have={need.have} note={need.fir ? "FIR" : undefined} catalog={place.catalog} />)}</div>}
      <Action className="btn justify-self-start max-sm:w-full" busy={upgrade.isPending} busyLabel={t("Avvio i lavori…", "Starting the work…")} disabled={!place.canChange || !canUpgrade(area)} onClick={() => upgrade.run({ area: area.type }, () => toast(t("Lavori avviati.", "Work started.")))}>
        {isNew ? t("Costruisci", "Build") : t(`Migliora al livello ${area.level + 1}`, `Upgrade to level ${area.level + 1}`)}
      </Action>
      {upgrade.isError && <Problem>{explain(upgrade.error)}</Problem>}
    </section>
  );
}

// ---- One area, then all of them

function AreaPage({ area, place }: { area: HideoutArea; place: Place }) {
  const { plan, state } = place;
  const facts = plan.areas.find((entry) => entry.type === area.type)!;
  const recipes = plan.recipes.filter((recipe) => recipe.area === area.type && recipe.kind !== "continuous");
  const runs = state.running.filter((run) => run.area === area.type);
  const text = facts.descriptions[Math.max(0, area.level - 1)];
  return (
    <div className="enter-right grid grid-cols-1 gap-6">
      <div className="grid gap-2">
        <button type="button" className="btn-quiet flex items-center gap-1 justify-self-start pl-1.5" onClick={() => go("hideout")}><Glyph name="back" />{t("Rifugio", "Hideout")}</button>
        <h2 className="text-2xl leading-tight font-semibold text-balance">{facts.name}</h2>
        <p className="text-muted tabular-nums">{area.level === 0 ? t("Da costruire", "Not built") : t(`Livello ${area.level} di ${facts.maxLevel}`, `Level ${area.level} of ${facts.maxLevel}`)}</p>
        {text && <p className="max-w-prose text-sm text-muted text-pretty">{text}</p>}
      </div>
      {area.type === GENERATOR && <Power place={place} />}
      {runs.length > 0 && <Runs runs={runs} place={place} />}
      {(area.slots.length > 0 || area.building || area.upgrade) && (
        <div className="grid grid-cols-1 items-start gap-x-10 gap-y-6 lg:grid-cols-2">
          {area.level > 0 && area.slots.length > 0 && <Slots area={area} place={place} wide={!area.building && !area.upgrade} />}
          {area.building ? <Works area={area} place={place} /> : <Upgrade area={area} place={place} />}
        </div>
      )}
      {area.level > 0 && recipes.length > 0 && <Recipes area={area} recipes={recipes} place={place} />}
    </div>
  );
}

function AreaRow({ area, place }: { area: HideoutArea; place: Place }) {
  const { plan, state } = place;
  const facts = plan.areas.find((entry) => entry.type === area.type)!;
  const run = state.running.find((entry) => entry.area === area.type);
  const describe = (): [string, string] | null => {
    if (run?.ready) return [t("Da ritirare", "To collect"), "text-good"];
    if (area.building) return area.ends <= state.now ? [t("Lavori finiti", "Work finished"), "text-good"] : [t("Lavori in corso", "Work in progress"), "text-muted"];
    if (canUpgrade(area)) return [area.level === 0 ? t("Si può costruire", "Can be built") : t("Si può migliorare", "Can be upgraded"), "text-brass"];
    return run ? [t("In produzione", "Crafting"), "text-muted"] : null;
  };
  const news = describe();
  return (
    <li>
      <button type="button" className="flex min-h-14 w-full items-center gap-3 border-b border-line px-2 py-2 text-left transition-colors duration-150 hover:bg-raised active:bg-raised" onClick={() => go("hideout", { area: String(area.type) })}>
        <span className="min-w-0 flex-1">
          <span className={`block truncate ${area.level === 0 ? "text-muted" : "font-semibold"}`}>{facts.name}</span>
          <span className="block text-sm text-muted tabular-nums">{area.level === 0 ? t("Da costruire", "Not built") : t(`Livello ${area.level} di ${facts.maxLevel}`, `Level ${area.level} of ${facts.maxLevel}`)}</span>
        </span>
        {news && <span key={news[0]} className={`enter-fade shrink-0 text-sm ${news[1]}`}>{news[0]}</span>}
        <Glyph name="next" className="size-4 text-muted" />
      </button>
    </li>
  );
}

function Overview({ place }: { place: Place }) {
  const { plan, state } = place;
  const known = state.areas
    .filter((area) => plan.areas.some((entry) => entry.type === area.type))
    .toSorted((a, b) => Number(a.level === 0) - Number(b.level === 0) || areaName(plan, a.type).localeCompare(areaName(plan, b.type), locale));
  const makers = new Set(plan.recipes.map((recipe) => recipe.area));
  const isStation = (area: HideoutArea) => makers.has(area.type) || area.slots.length > 0;
  const groups = [[t("Stazioni", "Stations"), known.filter(isStation)], [t("Resto del rifugio", "Rest of the hideout"), known.filter((area) => !isStation(area))]] as const;
  return (
    <div className="grid grid-cols-1 gap-8">
      <Power place={place} link />
      <section>
        <h2 className="mb-2 text-lg font-semibold">{t("In produzione", "Crafting")}</h2>
        {state.running.length > 0 ? <Runs runs={state.running} place={place} showArea /> : <p className="text-muted">{t("Non stai producendo niente. Scegli una stazione qui sotto per iniziare.", "You are not crafting anything. Pick a station below to start.")}</p>}
      </section>
      {groups.map(([title, areas]) => areas.length > 0 && (
        <section key={title}>
          <h2 className="mb-2 text-lg font-semibold">{title}</h2>
          <ul className="grid grid-cols-1 gap-x-8 border-t border-line sm:grid-cols-2 lg:grid-cols-3">
            {areas.map((area) => <AreaRow key={area.type} area={area} place={place} />)}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** The hideout: power, productions, what is installed and upgrades */
export function HideoutView({ catalog, canChange }: { catalog: Items; canChange: boolean }) {
  const plan = useHideoutPlan();
  const state = useHideout(true);
  const { params } = useRoute();
  if ((plan.isError && !plan.data) || (state.isError && !state.data)) return <Notice tone="bad">{explain(plan.error ?? state.error)}</Notice>;
  if (!plan.data || !state.data) return <div className="mx-auto max-w-[66rem]"><Bones rows={6} height="h-20" label={t("Carico il rifugio…", "Loading the hideout…")} /></div>;
  const place = { plan: plan.data, state: state.data, at: state.dataUpdatedAt, catalog, canChange };
  const area = state.data.areas.find((entry) => String(entry.type) === params.area && plan.data.areas.some((known) => known.type === entry.type));
  return <div className="mx-auto max-w-[66rem]">{area ? <AreaPage key={area.type} area={area} place={place} /> : <Overview place={place} />}</div>;
}
