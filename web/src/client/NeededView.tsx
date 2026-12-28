import { useMemo, useState } from "react";
import type { CatalogItem, ItemNeed } from "../shared/types.ts";
import { explain, type Items, useNeeds } from "./api.ts";
import { fleaParams } from "./FleaView.tsx";
import { Glyph } from "./icons.tsx";
import { t } from "./lang.ts";
import { useListMotion } from "./motion.ts";
import { go, useRoute } from "./route.ts";
import { Amount, Bones, Choice, currencyOf, format, formatShort, Icon, Notice, SearchField, tintOf } from "./ui.tsx";

type Shown = "" | ItemNeed["kind"];
/** The same item for all that asks for it */
type Group = { key: string; items: (CatalogItem | undefined)[]; needs: ItemNeed[]; count: number; have: number };

function gather(needs: ItemNeed[], catalog: Items): Group[] {
  return [...Map.groupBy(needs, (need) => need.tpls.toSorted().join())].map(([key, same]) => ({
    key,
    items: same[0]!.tpls.map((tpl) => catalog.byId.get(tpl)),
    needs: same.toSorted((a, b) => Number(a.kind === "hideout") - Number(b.kind === "hideout") || Number(a.locked) - Number(b.locked)),
    count: same.reduce((sum, need) => sum + need.count, 0),
    have: same.reduce((sum, need) => sum + need.have, 0),
  }));
}

const isDone = (group: Group) => group.have >= group.count;
/** What can be finished first comes first: quests, then works that wait for nothing else, and money at the end */
const rank = (group: Group) => (currencyOf(group.needs[0]!.tpls[0]!) ? 3 : group.needs.some((need) => need.kind === "quest") ? 0 : group.needs.some((need) => !need.locked) ? 1 : 2);

function nameOf({ items }: Group) {
  const [first] = items;
  if (items.length === 1) return first?.name ?? t("Oggetto sconosciuto", "Unknown item");
  return t(`Uno di questi ${items.length} oggetti`, `Any of these ${items.length} items`);
}

function describe(need: ItemNeed) {
  const how =
    need.action === "upgrade"
      ? t(`livello ${need.level}`, `level ${need.level}`)
      : need.action === "leave"
        ? t("da piazzare in raid", "to place in raid")
        : need.action === "find"
          ? t("da trovare in raid", "to find in raid")
          : need.trader
            ? t(`da consegnare a ${need.trader}`, `to hand over to ${need.trader}`)
            : t("da consegnare", "to hand over");
  return [how, need.fir && need.action !== "find" && t("trovato in raid", "found in raid"), need.locked && t("aspetta anche altro", "waits for something else too")].filter(Boolean).join(" · ");
}

function NeedRow({ group }: { group: Group }) {
  const { items, needs, count, have } = group;
  const [first] = items;
  const money = currencyOf(needs[0]!.tpls[0]!);
  const isReady = isDone(group);
  const canBuy = !money && !isReady && items.length === 1 && !needs[0]!.questItem && needs.some((need) => !need.fir && need.have < need.count);
  const show = (value: number) => (money ? formatShort(value) : format(value));
  return (
    <li data-key={group.key} className="grid grid-cols-[3.5rem_minmax(0,1fr)_5.5rem] items-start gap-x-3 py-3 sm:grid-cols-[3.5rem_minmax(0,1fr)_7.5rem] sm:gap-x-4">
      <span className="grid size-14 place-items-center border border-line" style={{ backgroundColor: tintOf(first) }}><Icon item={first} className="size-full" /></span>
      <div className="min-w-0">
        <h3 className="text-lg leading-snug font-semibold text-pretty">{nameOf(group)}</h3>
        {items.length > 1 && <p className="line-clamp-2 text-sm text-muted">{items.map((item) => item?.shortName ?? "?").join(", ")}</p>}
        {needs[0]!.questItem && <p className="text-sm text-brass">{t("Oggetto della quest: si trova solo in raid", "Quest item: only found in raid")}</p>}
        <ul className="mt-1.5 grid gap-1">
          {needs.map((need) => (
            <li key={need.id} className="flex gap-2 leading-snug">
              <Glyph name={need.have >= need.count ? "check" : need.kind === "hideout" ? "hideout" : "info"} className={`mt-0.5 size-4 ${need.have >= need.count ? "text-good" : "text-muted"}`} />
              <p className="min-w-0 text-pretty">
                {needs.length > 1 && <span className="tabular-nums">{show(need.have)}/{show(need.count)} </span>}
                {need.source || t("Missione", "Quest")} <span className="text-sm text-muted">{describe(need)}</span>
              </p>
            </li>
          ))}
        </ul>
      </div>
      <div className="grid justify-items-end gap-2">
        <p className="leading-none whitespace-nowrap" aria-label={t(`Ne hai ${format(have)} su ${format(count)}`, `You have ${format(have)} of ${format(count)}`)}>
          <span className={`font-semibold ${money ? "text-lg" : "text-3xl"} ${isReady ? "text-good" : ""}`}>{money ? show(have) : <Amount value={have} />}</span>
          <span className={`text-muted tabular-nums ${money ? "" : "text-xl"}`}>/{show(count)}{money && ` ${money}`}</span>
        </p>
        <div aria-hidden className="meter h-1 w-full overflow-hidden bg-raised">
          <div className={`h-full ${isReady ? "bg-good" : "bg-brass"}`} style={{ transform: `scaleX(${Math.min(1, have / count)})` }} />
        </div>
        {canBuy && <button type="button" className="btn-quiet text-sm hover:border-brass" aria-label={t(`Cerca ${nameOf(group)} nel flea`, `Find ${nameOf(group)} on the flea`)} onClick={() => go("flea", fleaParams("item", needs[0]!.tpls[0]!))}>{t("Nel flea", "On the flea")}</button>}
      </div>
    </li>
  );
}

function NeedList({ groups }: { groups: Group[] }) {
  const list = useListMotion<HTMLUListElement>();
  return <ul ref={list} className="relative divide-y divide-line border-y border-line">{groups.map((group) => <NeedRow key={group.key} group={group} />)}</ul>;
}

export function NeededView({ catalog }: { catalog: Items }) {
  const query = useNeeds();
  const { params } = useRoute();
  const [text, setText] = useState("");
  const kind = (["quest", "hideout"] as const).find((value) => value === params.per) ?? "";
  const needs = query.data;

  const groups = useMemo(() => {
    const words = text.trim().toLowerCase();
    return gather((needs ?? []).filter((need) => !kind || need.kind === kind), catalog)
      .filter((group) => !words || [...group.items.map((item) => `${item?.name} ${item?.shortName}`), ...group.needs.map((need) => need.source)].some((name) => name.toLowerCase().includes(words)))
      .toSorted((a, b) => rank(a) - rank(b) || a.count - a.have - (b.count - b.have) || nameOf(a).localeCompare(nameOf(b)));
  }, [needs, kind, text, catalog]);

  if (query.isPending) return <div className="mx-auto max-w-3xl"><Bones height="h-24" label={t("Controllo quest e rifugio…", "Checking quests and hideout…")} /></div>;
  if (!needs) return <Notice tone="bad">{explain(query.error)}</Notice>;

  const missing = groups.filter((group) => !isDone(group));
  const ready = groups.filter(isDone);
  const options: { value: Shown; label: string }[] = [
    { value: "", label: t("Tutto", "All") },
    { value: "quest", label: "Quest" },
    { value: "hideout", label: t("Rifugio", "Hideout") },
  ];
  return (
    <div className="mx-auto grid max-w-3xl grid-cols-1 gap-4">
      <header>
        <h1 className="text-xl font-semibold">{missing.length ? t(`Ti mancano ${missing.length} oggetti diversi`, `You are missing ${missing.length} different items`) : t("Non ti manca niente", "You are not missing anything")}</h1>
        <p className="text-pretty text-muted">{t("Per le quest che hai attive e per il prossimo livello di ogni area del rifugio. Si aggiorna da solo.", "For the quests you have active and the next level of each hideout area. It keeps itself up to date.")}</p>
      </header>
      <div className="grid gap-3 sm:grid-cols-[auto_minmax(0,1fr)]">
        <Choice label={t("Per cosa", "What for")} hideLabel value={kind} options={options} onChange={(value) => go("needed", { per: value }, true)} />
        <SearchField hotkey label={t("Cerca un oggetto o una quest", "Search for an item or a quest")} value={text} onChange={setText} />
      </div>
      {groups.length === 0 && <Notice icon="needed">{text ? t("Niente con questo nome.", "Nothing with this name.") : t("Le tue quest attive e il rifugio non chiedono oggetti.", "Your active quests and the hideout ask for no items.")}</Notice>}
      {missing.length > 0 && <NeedList groups={missing} />}
      {ready.length > 0 && (
        <details open={missing.length === 0 || Boolean(text)} className="group">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 font-semibold transition-colors duration-150 hover:text-brass">
            <Glyph name="next" className="size-4 transition-[rotate] duration-150 group-open:rotate-90" />
            {t("Li hai già tutti", "You have all of these")} <span className="font-normal text-muted tabular-nums">{ready.length}</span>
          </summary>
          <NeedList groups={ready} />
        </details>
      )}
      <p className="text-sm text-pretty text-muted">{t("Conta stash e quello che hai addosso, contenitori compresi. Ogni oggetto vale per una sola richiesta, e quello già consegnato è tolto dal totale. Le armi da assemblare per il Meccanico non ci sono.", "It counts the stash and what you carry, containers included. Each item counts for one request only, and what you have already handed over is taken off. Mechanic's weapon builds are not here.")}</p>
    </div>
  );
}
