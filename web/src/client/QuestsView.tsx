import { type ReactNode, useMemo, useState } from "react";
import type { CatalogItem, Quest, QuestItem, QuestList, QuestReward, QuestRow, QuestState, QuestStep, QuestTrader } from "../shared/types.ts";
import { explain, type Items, readQuests, useAct, useManyQuests, useQuest, useQuests } from "./api.ts";
import { fleaParams } from "./FleaView.tsx";
import { showTime } from "./HideoutView.tsx";
import { type Drawing, Glyph } from "./icons.tsx";
import { locale, t } from "./lang.ts";
import { useIsWide } from "./motion.ts";
import { go, goToView, useRoute } from "./route.ts";
import { Action, Amount, Bones, Choice, currencyOf, format, Icon, Notice, Problem, SearchField, Sheet, tintOf, toast } from "./ui.tsx";

/** All a part of the page needs */
type Place = { catalog: Items; traders: Map<string, QuestTrader>; canChange: boolean };

const decimals = new Intl.NumberFormat(locale, { maximumFractionDigits: 2, signDisplay: "exceptZero" });
const plain = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
const roman = ["", "I", "II", "III", "IV"];
/** More pictures than this say less than the text */
const MOST_PICTURES = 8;

const states: Record<QuestState, { label: string; tone: string; icon: Drawing }> = {
  ready: { label: t("Da completare", "Ready to complete"), tone: "text-good", icon: "check" },
  active: { label: t("Attiva", "Active"), tone: "text-brass", icon: "quests" },
  available: { label: t("Disponibile", "Available"), tone: "text-ink", icon: "plus" },
  waiting: { label: t("In arrivo", "Coming soon"), tone: "text-muted", icon: "clock" },
  done: { label: t("Completata", "Completed"), tone: "text-good", icon: "found" },
  failed: { label: t("Fallita", "Failed"), tone: "text-bad", icon: "close" },
};
const sections: { key: string; label: string; holds: (quest: QuestRow) => boolean }[] = [
  { key: "timed", label: t("Giornaliere e settimanali", "Daily and weekly"), holds: (quest) => quest.group !== null },
  { key: "ready", label: t("Da completare", "Ready to complete"), holds: (quest) => quest.state === "ready" },
  { key: "active", label: t("Attive", "Active"), holds: (quest) => quest.state === "active" },
  { key: "available", label: t("Disponibili", "Available"), holds: (quest) => quest.state === "available" || quest.canRestart },
  { key: "waiting", label: t("In arrivo", "Coming soon"), holds: (quest) => quest.state === "waiting" },
];
const groupNames: Record<string, string> = {
  Daily: t("Giornaliera", "Daily"),
  Weekly: t("Settimanale", "Weekly"),
  Daily_Savage: t("Giornaliera Scav", "Scav daily"),
};
const nameOfGroup = (group: string) => groupNames[group] ?? t("A tempo", "Timed");
const isOver = (quest: { state: QuestState; canRestart: boolean }) => (quest.state === "done" || quest.state === "failed") && !quest.canRestart;
const secondsTo = (time: number) => time - Date.now() / 1000;
const seeMail = { label: t("Vedi posta", "See mail"), run: () => goToView("mail") };

/** A picture SPT keeps for the game. Without one the space stays, so nothing moves. */
function Picture({ kind, name, className = "" }: { kind: "quest" | "trader"; name: string; className?: string }) {
  const [failed, setFailed] = useState("");
  return (
    <span className={`grid shrink-0 place-items-center overflow-hidden bg-raised ${className}`}>
      {name && failed !== name ? (
        <img src={`/api/pictures/${kind}/${name}`} alt="" loading="lazy" draggable={false} className="size-full object-cover [filter:var(--picture)]" onError={() => setFailed(name)} />
      ) : (
        <Glyph name={kind === "trader" ? "person" : "quests"} className="size-1/2 max-h-8 text-muted" />
      )}
    </span>
  );
}

// ---- Traders

function Traders({ list, chosen, onChoose }: { list: QuestList; chosen: string; onChoose: (id: string) => void }) {
  const face = "relative grid w-20 shrink-0 cursor-pointer grid-cols-1 content-start border border-line bg-panel text-left text-sm transition-[border-color,background-color] duration-150 hover:bg-raised aria-pressed:border-brass aria-pressed:bg-raised";
  const ready = (id: string) => list.quests.filter((quest) => quest.trader === id && quest.state === "ready" && !quest.onlyInGame).length;
  return (
    <div role="group" aria-label={t("Mercanti", "Traders")} className="-mx-4 flex gap-2 overflow-x-auto px-4 py-0.5 [scrollbar-width:thin]">
      <button type="button" aria-pressed={!chosen} className={face} onClick={() => onChoose("")}>
        <span className="grid aspect-square w-full place-items-center bg-raised"><Glyph name="layers" className="size-8 text-muted" /></span>
        <span className="truncate px-1.5 py-1 font-semibold">{t("Tutti", "All")}</span>
      </button>
      {list.traders.map((trader) => {
        const count = ready(trader.id);
        return (
          <button key={trader.id} type="button" aria-pressed={chosen === trader.id} title={trader.name} className={face} onClick={() => onChoose(chosen === trader.id ? "" : trader.id)}>
            <Picture kind="trader" name={trader.id} className="aspect-square w-full" />
            {count > 0 && (
              <span className="absolute top-1 right-1 min-w-5 rounded-full bg-good px-1 text-center text-xs leading-5 font-semibold text-onbrass tabular-nums">
                {count}<span className="sr-only">{t(" da completare", " ready to complete")}</span>
              </span>
            )}
            <span className="flex items-baseline justify-between gap-1 px-1.5 py-1">
              <span className="truncate font-semibold">{trader.name}</span>
              {!trader.onlyInRaid && <span className="shrink-0 text-xs text-muted"><span className="sr-only">{t("livello ", "level ")}</span>{roman[trader.level] ?? trader.level}</span>}
            </span>
          </button>
        );
      })}
    </div>
  );
}

// ---- List

function Row({ quest, trader, isChosen, onChoose }: { quest: QuestRow; trader?: QuestTrader; isChosen: boolean; onChoose: () => void }) {
  const look = states[quest.state];
  const note =
    quest.state === "waiting" ? t(`tra ${showTime(secondsTo(quest.until))}`, `in ${showTime(secondsTo(quest.until))}`)
      : quest.canRestart ? t("si può ritentare", "can be tried again")
        : quest.canGive ? t("hai oggetti da consegnare", "you have items to hand over")
          : null;
  return (
    <li className="[contain-intrinsic-size:auto_4rem] [content-visibility:auto]">
      <button type="button" aria-current={isChosen || undefined} className="grid min-h-16 w-full grid-cols-[2.75rem_minmax(0,1fr)_auto] items-center gap-3 border-b border-line px-2 py-2 text-left transition-colors duration-150 hover:bg-panel aria-[current]:bg-raised" onClick={onChoose}>
        <Picture kind="trader" name={quest.trader} className="size-11 border border-line" />
        <span className="min-w-0">
          <span className={`line-clamp-2 leading-tight font-semibold ${isChosen ? "text-brass" : ""}`}>{quest.name}</span>
          <span className="block truncate text-sm text-muted">
            {[quest.group ? nameOfGroup(quest.group) : trader?.name, quest.location].filter(Boolean).join(" · ")}
            {note && <span className={quest.canGive ? "text-brass" : ""}> · {note}</span>}
          </span>
        </span>
        <span className={`flex items-center gap-1.5 text-sm tabular-nums ${look.tone}`}>
          {quest.state === "active" && <span aria-label={t(`${quest.done} obiettivi su ${quest.steps}`, `${quest.done} of ${quest.steps} objectives`)}>{quest.done}/{quest.steps}</span>}
          <Glyph name={look.icon} />
          <span className="sr-only">{look.label}</span>
        </span>
      </button>
    </li>
  );
}

function Rows({ quests, place, chosen, onChoose }: { quests: QuestRow[]; place: Place; chosen: string | null; onChoose: (id: string) => void }) {
  return (
    <ul className="border-t border-line">
      {quests.map((quest) => <Row key={quest.id} quest={quest} trader={place.traders.get(quest.trader)} isChosen={quest.id === chosen} onChoose={() => onChoose(quest.id)} />)}
    </ul>
  );
}

/** What can be done for many quests at once. What asks for a choice stays to be done one by one. */
function Together({ ready, available, canChange }: { ready: QuestRow[]; available: QuestRow[]; canChange: boolean }) {
  const complete = useManyQuests("questcompleteall");
  const accept = useManyQuests("questacceptall");
  const free = ready.filter((quest) => !quest.exclusive);
  const left = ready.length - free.length;
  const busy = complete.isRunning || accept.isRunning;
  const error = complete.error ?? accept.error;
  if (!free.length && !available.length && !left && !error) return null;
  const ids = (quests: QuestRow[]) => quests.map((quest) => quest.id);
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap gap-2">
        {(free.length > 0 || complete.isRunning) && (
          <Action busy={complete.isRunning} busyLabel={complete.done ? t(`Completate ${complete.done}…`, `${complete.done} completed…`) : t("Completo…", "Completing…")} disabled={!canChange || busy} onClick={() => { accept.reset(); void complete.run(ids(free), (done) => toast(done === 1 ? t("1 quest completata.", "1 quest completed.") : t(`${done} quest completate.`, `${done} quests completed.`), { action: seeMail })); }}>
            {t(`Completa tutte (${free.length})`, `Complete all (${free.length})`)}
          </Action>
        )}
        {(available.length > 0 || accept.isRunning) && (
          <Action className="btn-quiet" busy={accept.isRunning} busyLabel={t("Accetto…", "Accepting…")} disabled={!canChange || busy} onClick={() => { complete.reset(); void accept.run(ids(available), (done) => toast(done === 1 ? t("1 quest accettata.", "1 quest accepted.") : t(`${done} quest accettate.`, `${done} quests accepted.`))); }}>
            {t(`Accetta tutte (${available.length})`, `Accept all (${available.length})`)}
          </Action>
        )}
      </div>
      {left > 0 && <p className="text-sm text-pretty text-muted">{left === 1 ? t("1 quest pronta ne esclude un'altra: completala dalla sua pagina.", "1 ready quest closes another one: complete it from its page.") : t(`${left} quest pronte ne escludono altre: completale dalla loro pagina.`, `${left} ready quests close others: complete them from their pages.`)}</p>}
      {error && <Problem>{explain(error)}</Problem>}
    </div>
  );
}

// ---- Objectives

function describeItem(item: QuestItem) {
  return [
    item.fir ? t("trovato in raid", "found in raid") : t("non trovato in raid", "not found in raid"),
    item.durability !== null && t(`durabilità ${plain.format(item.durability)}`, `durability ${plain.format(item.durability)}`),
    item.parts > 0 && (item.parts === 1 ? t("va via anche il pezzo montato", "its mounted part goes too") : t(`vanno via anche i ${item.parts} pezzi montati`, `its ${item.parts} mounted parts go too`)),
  ].filter(Boolean).join(" · ");
}

/** Choose what to part with. The best to give away are chosen already. */
function GiveSheet({ quest, step, catalog, onClose }: { quest: Quest; step: QuestStep; catalog: Items; onClose: () => void }) {
  const give = useAct("questhandover");
  const left = step.wanted - step.now;
  const [picked, setPicked] = useState<string[]>(() => {
    let missing = left;
    return step.gifts.flatMap((item) => {
      if (missing <= 0) return [];
      missing -= item.count;
      return item.id;
    });
  });
  /** In the order they were picked, until there is enough */
  const counts = new Map<string, number>();
  let missing = left;
  for (const id of picked) {
    const item = step.gifts.find((gift) => gift.id === id);
    if (!item || missing <= 0) continue;
    counts.set(id, Math.min(missing, item.count));
    missing -= counts.get(id)!;
  }
  const total = left - missing;
  return (
    <Sheet title={t("Consegna", "Hand over")} onClose={onClose}>
      {(close) => (
        <div className="grid gap-4">
          <p className="text-pretty text-muted">{step.text}</p>
          {step.gifts.length === 0 && <p>{t("Non hai più oggetti adatti.", "You have no suitable items left.")}</p>}
          <ul className="divide-y divide-line border-y border-line">
            {step.gifts.map((item) => {
              const count = counts.get(item.id) ?? 0;
              const info = catalog.byId.get(item.tpl);
              return (
                <li key={item.id}>
                  <label className="flex min-h-16 cursor-pointer items-center gap-3 py-2 transition-colors duration-150 hover:bg-raised has-disabled:cursor-default has-disabled:opacity-50 has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-brass">
                    <input
                      type="checkbox"
                      className="peer sr-only"
                      checked={count > 0}
                      disabled={give.isPending || (count === 0 && missing === 0)}
                      onChange={() => setPicked(count > 0 ? picked.filter((id) => id !== item.id) : [...picked.filter((id) => counts.has(id)), item.id])}
                    />
                    <span aria-hidden className={`grid size-6 shrink-0 place-items-center rounded-sm border transition-colors duration-150 ${count > 0 ? "border-brass bg-brass text-onbrass" : "border-muted"}`}>{count > 0 && <Glyph name="check" drawn />}</span>
                    <span className="grid size-12 shrink-0 place-items-center border border-line" style={{ backgroundColor: tintOf(info) }}><Icon item={info} className="size-full" /></span>
                    <span className="min-w-0 flex-1 leading-tight">
                      <span className="line-clamp-2 font-semibold">{info?.name ?? t("Oggetto della quest", "Quest item")}</span>
                      <span className={`text-sm ${item.parts > 0 ? "text-brass" : "text-muted"}`}>{describeItem(item)}</span>
                    </span>
                    {item.count > 1 && <span className="shrink-0 text-sm text-muted tabular-nums">{format(count || item.count)}{count > 0 && count < item.count && `/${format(item.count)}`}</span>}
                  </label>
                </li>
              );
            })}
          </ul>
          <div className="sticky bottom-0 -mb-4 grid gap-3 border-t border-line bg-panel py-4">
            {give.isError && <Problem>{explain(give.error)}</Problem>}
            <p className="text-sm text-pretty text-muted">
              {total >= left ? t("Così l'obiettivo è completo. Gli oggetti consegnati non tornano indietro.", "This completes the objective. Items you hand over do not come back.") : t(`Ne mancheranno ancora ${format(missing)}. Gli oggetti consegnati non tornano indietro.`, `${format(missing)} will still be missing. Items you hand over do not come back.`)}
            </p>
            <Action
              busy={give.isPending}
              busyLabel={t("Consegno…", "Handing over…")}
              disabled={total === 0}
              onClick={() =>
                give.run({ questId: quest.id, objectiveId: step.id, items: [...counts].map(([id, count]) => ({ id, count })) }, () => {
                  toast(t(`Consegnati: ${format(total)}.`, `Handed over: ${format(total)}.`));
                  close();
                })
              }
            >
              {total > 0 ? t(`Consegna ${format(total)} di ${format(left)}`, `Hand over ${format(total)} of ${format(left)}`) : t("Scegli cosa consegnare", "Choose what to hand over")}
            </Action>
          </div>
        </div>
      )}
    </Sheet>
  );
}

function Asked({ step, items }: { step: QuestStep; items: CatalogItem[] }) {
  const canBuy = step.kind === "HandoverItem" && !step.fir && !step.done;
  return (
    <ul className="mt-2 flex flex-wrap gap-2">
      {items.map((item) => {
        const face = <Icon item={item} className="size-full" />;
        const look = "grid size-12 place-items-center border border-line";
        return (
          <li key={item.id}>
            {canBuy ? (
              <button type="button" title={t(`${item.name}: cerca sul flea`, `${item.name}: search on the flea`)} aria-label={t(`Cerca ${item.name} sul flea`, `Search ${item.name} on the flea`)} className={`${look} transition-colors duration-150 hover:border-brass`} style={{ backgroundColor: tintOf(item) }} onClick={() => go("flea", fleaParams("item", item.id))}>{face}</button>
            ) : (
              <span title={item.name} className={look} style={{ backgroundColor: tintOf(item) }}>{face}<span className="sr-only">{item.name}</span></span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function Step({ step, quest, place, onGive }: { step: QuestStep; quest: Quest; place: Place; onGive: () => void }) {
  const isRunning = quest.state === "active" || quest.state === "ready";
  const hasCount = step.wanted > 1 && step.kind !== "TraderStanding";
  const items = step.tpls.length <= MOST_PICTURES ? step.tpls.flatMap((tpl) => place.catalog.byId.get(tpl) ?? []) : [];
  const owned = step.gifts.reduce((sum, item) => sum + item.count, 0);
  const notes = [
    step.optional && t("facoltativo", "optional"),
    step.kind === "HandoverItem" && step.fir && !/\braid\b/i.test(step.text ?? "") && t("solo trovati in raid", "found in raid only"),
    step.minDurability > 0 && t(`durabilità almeno ${plain.format(step.minDurability)}%`, `durability at least ${plain.format(step.minDurability)}%`),
    step.dogtagLevel > 0 && t(`piastrine dal livello ${step.dogtagLevel}`, `dog tags from level ${step.dogtagLevel}`),
    step.kind === "WeaponAssembly" && isRunning && !step.done && t("l'arma si consegna nel gioco", "the weapon is handed over in game"),
    step.canGive && (owned > 0 ? t(`ne hai ${format(owned)} da consegnare`, `you have ${format(owned)} to hand over`) : t("non ne hai", "you have none")),
  ].filter(Boolean);
  return (
    <li className="grid grid-cols-[1.5rem_minmax(0,1fr)_auto] gap-x-3 border-b border-line py-3">
      <span aria-hidden className={`mt-0.5 grid size-6 place-items-center rounded-sm border ${step.done ? "border-good bg-good text-onbrass" : "border-muted"}`}>{step.done && <Glyph name="check" />}</span>
      <div className="min-w-0">
        <p className={`text-pretty ${step.done ? "text-muted" : ""}`}>
          {step.done && <span className="sr-only">{t("Fatto: ", "Done: ")}</span>}
          {step.text ?? t("Obiettivo segreto", "Secret objective")}
        </p>
        {notes.length > 0 && <p className="text-sm text-muted">{notes.join(" · ")}</p>}
        {items.length > 0 && <Asked step={step} items={items} />}
      </div>
      <div className="grid content-start justify-items-end gap-2">
        {hasCount && <p className={`tabular-nums ${step.done ? "text-good" : ""}`}><Amount value={Math.floor(step.now)} /><span className="text-muted">/{format(step.wanted)}</span></p>}
        {step.canGive && owned > 0 && <button type="button" className="btn-quiet border-brass text-brass" disabled={!place.canChange} onClick={onGive}>{t("Consegna", "Hand over")}</button>}
      </div>
      {hasCount && isRunning && !step.done && (
        <div aria-hidden className="meter col-start-2 col-end-4 mt-2 h-1 overflow-hidden bg-raised">
          <div className="h-full bg-brass" style={{ transform: `scaleX(${Math.min(1, step.now / step.wanted)})` }} />
        </div>
      )}
    </li>
  );
}

// ---- Rewards

function describeReward(reward: QuestReward, place: Place): { icon: Drawing; text: ReactNode; note?: string } {
  const item = reward.tpl ? place.catalog.byId.get(reward.tpl)?.name : undefined;
  const secret = t("Sorpresa", "A surprise");
  const trader = (reward.trader && place.traders.get(reward.trader)?.name) || reward.name;
  switch (reward.kind) {
    case "experience":
      return { icon: "star", text: `+${format(reward.value)}`, note: t("esperienza", "experience") };
    case "standing":
      return { icon: "person", text: decimals.format(reward.value), note: t(`reputazione con ${reward.name ?? "?"}`, `standing with ${reward.name ?? "?"}`) };
    case "skill":
      return { icon: "special", text: decimals.format(reward.value), note: t(`livelli di ${reward.name}`, `levels of ${reward.name}`) };
    case "offer":
      return { icon: "flea", text: item ?? secret, note: trader ? t(`in vendita da ${trader}, livello ${roman[reward.level] ?? reward.level}`, `sold by ${trader}, level ${roman[reward.level] ?? reward.level}`) : t("nuova offerta", "new offer") };
    case "recipe":
      return { icon: "hideout", text: item ?? secret, note: t(`si produce nel rifugio${reward.name ? `: ${reward.name} ${reward.level}` : ""}`, `made in the hideout${reward.name ? `: ${reward.name} ${reward.level}` : ""}`) };
    case "achievement":
      return { icon: "ranking", text: reward.name ?? secret, note: t("obiettivo del profilo", "achievement") };
    case "look":
      return { icon: "layers", text: reward.name ?? secret, note: t("aspetto", "customisation") };
    case "trader":
      return { icon: "person", text: reward.name ?? secret, note: t("nuovo mercante", "new trader") };
    case "location":
      return { icon: "map", text: reward.name ?? secret, note: t("nuova zona", "new location") };
    case "stash":
      return { icon: "stash", text: `+${format(reward.value)}`, note: t("righe nello stash", "stash rows") };
    case "pockets":
      return { icon: "gear", text: t("Tasche nuove", "New pockets") };
    default:
      return { icon: "barter", text: item ?? secret };
  }
}

function Rewards({ title, rewards, place }: { title: string; rewards: QuestReward[]; place: Place }) {
  if (rewards.length === 0) return null;
  const items = rewards.filter((reward) => reward.kind === "item");
  const others = rewards.filter((reward) => reward.kind !== "item");
  return (
    <section>
      <h3 className="mb-2 text-lg font-semibold">{title}</h3>
      {others.length > 0 && (
        <ul className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
          {others.map((reward, index) => {
            const { icon, text, note } = describeReward(reward, place);
            return (
              <li key={index} className="flex gap-2.5 leading-snug">
                <Glyph name={icon} className="mt-0.5 size-5 text-brass" />
                <span className="min-w-0"><span className="font-semibold">{text}</span>{note && <span className="text-muted"> {note}</span>}</span>
              </li>
            );
          })}
        </ul>
      )}
      {items.length > 0 && (
        <ul className={`grid grid-cols-[repeat(auto-fill,minmax(7rem,1fr))] gap-2 ${others.length > 0 ? "mt-3" : ""}`}>
          {items.map((reward, index) => {
            const item = reward.tpl ? place.catalog.byId.get(reward.tpl) : undefined;
            const money = reward.tpl ? currencyOf(reward.tpl) : undefined;
            const name = reward.unknown ? t("Sorpresa", "A surprise") : (item?.name ?? t("Oggetto", "Item"));
            return (
              <li key={index} className="grid content-start border border-line bg-panel" title={name}>
                <span className="relative grid h-20 place-items-center p-1.5" style={{ backgroundColor: tintOf(item) }}>
                  {reward.unknown ? <span aria-hidden className="text-3xl text-muted">?</span> : <Icon item={item} className="size-full min-h-0" />}
                  {(money || reward.value > 1) && <span className="absolute right-1 bottom-0.5 text-sm font-semibold tabular-nums">{money ? `${format(reward.value)} ${money}` : `×${format(reward.value)}`}</span>}
                </span>
                <span className="line-clamp-2 px-1.5 py-1 text-sm leading-tight">{name}</span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

// ---- One quest

function Buttons({ quest, place, keep }: { quest: Quest; place: Place; keep: (id: string) => void }) {
  const accept = useAct("questaccept");
  const complete = useAct("questcomplete");
  const replace = useAct("questreplace");
  const [isSure, setIsSure] = useState(false);
  const busy = accept.isPending || complete.isPending || replace.isPending;
  const error = accept.error ?? complete.error ?? replace.error;
  const trader = place.traders.get(quest.trader)?.name ?? t("il mercante", "the trader");
  if (quest.onlyInGame)
    return isOver(quest) ? null : (
      <p className="flex gap-2 text-pretty text-muted"><Glyph name="info" className="mt-0.5 size-5" />{t(`Si accetta e si completa solo nel gioco, parlando con ${trader}.`, `It can only be accepted and completed in game, by talking to ${trader}.`)}</p>
    );

  const canAccept = quest.state === "available" || quest.canRestart;
  const change = quest.change;
  if (!canAccept && quest.state !== "ready" && !change) return null;
  const price = change && !change.free ? change.cost.map((cost) => `${format(cost.count)} ${currencyOf(cost.tpl) ?? place.catalog.byId.get(cost.tpl)?.shortName ?? ""}`).join(" + ") : null;
  /** The new one is the only one that was not there before */
  const changeIt = () => {
    const known = new Set(readQuests()?.quests.map((entry) => entry.id));
    replace.run({ questId: quest.id }, () => {
      toast(t("Al suo posto c'è una quest nuova.", "There is a new quest in its place."));
      keep(readQuests()?.quests.find((entry) => entry.group === quest.group && !known.has(entry.id))?.id ?? "");
    });
  };
  const finish = () => {
    if (quest.closes.length > 0 && !isSure) return setIsSure(true);
    keep(quest.id);
    complete.run({ questId: quest.id }, () => toast(t(`Quest completata: ${quest.name}.`, `Quest completed: ${quest.name}.`), { action: quest.rewards.some((reward) => reward.kind === "item") ? seeMail : undefined }));
  };
  return (
    <div className="grid gap-3">
      {isSure && quest.state === "ready" && (
        <p role="alert" className="enter-fade flex gap-2 text-pretty text-bad">
          <Glyph name="alert" className="mt-0.5 size-5" />
          <span>{t(`Se la completi non potrai più fare: ${quest.closes.join(", ")}.`, `If you complete it you can no longer do: ${quest.closes.join(", ")}.`)}</span>
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {canAccept && (
          <Action busy={accept.isPending} busyLabel={t("Accetto…", "Accepting…")} disabled={!place.canChange || busy} onClick={() => { keep(quest.id); accept.run({ questId: quest.id }, () => toast(t(`Quest accettata: ${quest.name}.`, `Quest accepted: ${quest.name}.`), { action: quest.start.some((reward) => reward.kind === "item") ? seeMail : undefined })); }}>
            {quest.canRestart ? t("Ritenta", "Try again") : t("Accetta", "Accept")}
          </Action>
        )}
        {quest.state === "ready" && (
          <Action busy={complete.isPending} busyLabel={t("Completo…", "Completing…")} disabled={!place.canChange || busy} onClick={finish}>
            {isSure ? t("Completa lo stesso", "Complete anyway") : t("Completa", "Complete")}
          </Action>
        )}
        {isSure && quest.state === "ready" && <button type="button" className="btn-quiet" disabled={busy} onClick={() => setIsSure(false)}>{t("Annulla", "Cancel")}</button>}
        {change && (
          <Action className="btn-quiet" busy={replace.isPending} busyLabel={t("Cambio…", "Changing…")} disabled={!place.canChange || busy} onClick={() => changeIt()}>
            {price ? t(`Cambia per ${price}`, `Change for ${price}`) : t("Cambia gratis", "Change for free")}
          </Action>
        )}
      </div>
      {change && (
        <p className="text-sm text-pretty text-muted">
          {change.free
            ? t(`Cambi gratis rimasti: ${change.left}.`, `Free changes left: ${change.left}.`)
            : change.standing > 0 && t(`Cambiarla costa anche ${plain.format(change.standing)} di reputazione con ${trader}.`, `Changing it also costs ${plain.format(change.standing)} standing with ${trader}.`)}
          {quest.state === "active" && t(" Quello che hai già fatto va perso.", " What you have already done is lost.")}
        </p>
      )}
      {error && <Problem>{explain(error)}</Problem>}
    </div>
  );
}

function Detail({ quest, place, keep }: { quest: Quest; place: Place; keep: (id: string) => void }) {
  const [giving, setGiving] = useState<string | null>(null);
  const look = states[quest.state];
  const trader = place.traders.get(quest.trader);
  const step = quest.objectives.find((objective) => objective.id === giving);
  return (
    <article className="enter-fade grid grid-cols-1 gap-6">
      <header className="grid gap-4 sm:grid-cols-[14rem_minmax(0,1fr)] sm:gap-5">
        <Picture kind="quest" name={quest.picture} className="aspect-[16/9] w-full border border-line sm:aspect-[4/3]" />
        <div className="grid content-start gap-3">
          <div>
            <h2 className="text-2xl leading-tight font-semibold text-balance">{quest.name}</h2>
            <p className="mt-1 text-muted">{[trader?.name, quest.typeName !== quest.name && quest.typeName, quest.location ?? t("Qualsiasi zona", "Any location")].filter(Boolean).join(" · ")}</p>
          </div>
          <p className={`flex flex-wrap items-center gap-x-2 ${look.tone}`}>
            <span className="flex items-center gap-1.5 font-semibold"><Glyph key={quest.state} name={look.icon} drawn={quest.state === "done"} />{look.label}</span>
            {quest.state === "waiting" && <span className="text-muted">{t(`si potrà accettare tra ${showTime(secondsTo(quest.until))}`, `can be accepted in ${showTime(secondsTo(quest.until))}`)}</span>}
            {quest.group && quest.ends > 0 && <span className="text-muted">{nameOfGroup(quest.group)}, {secondsTo(quest.ends) > 0 ? t(`scade tra ${showTime(secondsTo(quest.ends))}`, `ends in ${showTime(secondsTo(quest.ends))}`) : t("scaduta", "ended")}</span>}
          </p>
          <Buttons key={quest.id} quest={quest} place={place} keep={keep} />
        </div>
      </header>

      {quest.ending && (
        <blockquote className="flex gap-3 border border-line bg-panel p-4">
          <Picture kind="trader" name={quest.trader} className="size-11" />
          <p className="max-w-[70ch] whitespace-pre-line text-pretty">{quest.ending}</p>
        </blockquote>
      )}
      {quest.description && <p className={`max-w-[70ch] whitespace-pre-line text-pretty ${isOver(quest) ? "text-muted" : ""}`}>{quest.description}</p>}

      <section>
        <h3 className="mb-2 text-lg font-semibold">{t("Obiettivi", "Objectives")}</h3>
        <ul className="border-t border-line">
          {quest.objectives.map((objective) => <Step key={objective.id} step={objective} quest={quest} place={place} onGive={() => setGiving(objective.id)} />)}
        </ul>
        {quest.hidden > 0 && <p className="mt-2 text-sm text-muted">{quest.hidden === 1 ? t("Un altro obiettivo si scoprirà andando avanti.", "One more objective will show up as you go on.") : t(`Altri ${quest.hidden} obiettivi si scopriranno andando avanti.`, `${quest.hidden} more objectives will show up as you go on.`)}</p>}
        {quest.fails.length > 0 && !isOver(quest) && (
          <div className="mt-3 flex gap-2 text-sm text-bad">
            <Glyph name="alert" className="size-5" />
            <p className="text-pretty">{t("Fallisce se: ", "It fails if: ")}{quest.fails.join("; ")}</p>
          </div>
        )}
      </section>

      <Rewards title={t("Subito, quando la accetti", "Right away, when you accept it")} rewards={quest.start} place={place} />
      <Rewards title={t("Ricompense", "Rewards")} rewards={quest.rewards} place={place} />
      {step && giving && <GiveSheet key={giving} quest={quest} step={step} catalog={place.catalog} onClose={() => setGiving(null)} />}
    </article>
  );
}

function Shown({ id, place, keep }: { id: string; place: Place; keep: (id: string) => void }) {
  const query = useQuest(id);
  if (query.data) return <Detail key={id} quest={query.data} place={place} keep={keep} />;
  if (query.isError) return <Notice tone="bad">{explain(query.error)}</Notice>;
  return <Bones height="h-24" rows={4} label={t("Carico la quest…", "Loading the quest…")} />;
}

// ---- Page

export function QuestsView({ catalog, canChange }: { catalog: Items; canChange: boolean }) {
  const query = useQuests();
  const isWide = useIsWide();
  const { params } = useRoute();
  const [text, setText] = useState("");
  const list = query.data;
  const trader = list?.traders.some((entry) => entry.id === params.trader) ? params.trader! : "";
  const over = params.vista === "finite";
  const place = useMemo<Place>(() => ({ catalog, canChange, traders: new Map((list?.traders ?? []).map((entry) => [entry.id, entry])) }), [catalog, canChange, list]);

  const shown = useMemo(() => {
    const words = text.trim().toLowerCase();
    return (list?.quests ?? [])
      .filter((quest) => (!trader || quest.trader === trader) && isOver(quest) === over && (!words || `${quest.name} ${quest.location ?? ""} ${place.traders.get(quest.trader)?.name ?? ""}`.toLowerCase().includes(words)))
      .toSorted((a, b) => Number(a.onlyInGame) - Number(b.onlyInGame) || Number(b.canGive) - Number(a.canGive) || a.name.localeCompare(b.name));
  }, [list, trader, over, text, place]);
  const groups = useMemo(() => {
    let rest = shown;
    return sections.map((section) => {
      const quests = rest.filter(section.holds);
      rest = rest.filter((quest) => !section.holds(quest));
      return { ...section, quests };
    });
  }, [shown]);

  if (query.isPending) return <div className="mx-auto max-w-3xl"><Bones height="h-16" label={t("Carico le quest…", "Loading the quests…")} /></div>;
  if (!list) return <Notice tone="bad">{explain(query.error)}</Notice>;

  // On a wide screen there is always one open, as in the game
  const first = over ? shown[0] : groups.find((group) => group.quests.length > 0)?.quests[0];
  const chosen = params.quest ?? (isWide ? (first?.id ?? null) : null);
  const keepParams = { trader, vista: over ? "finite" : "" };
  const choose = (id: string) => {
    go("quests", { ...keepParams, quest: id }, isWide);
    if (isWide) scrollTo({ top: 0 });
  };
  const keep = (id: string) => go("quests", { ...keepParams, quest: id }, true);

  if (!isWide && chosen)
    return (
      <div className="enter-right mx-auto grid max-w-3xl grid-cols-1 gap-4">
        <button type="button" className="btn-quiet flex items-center gap-2 justify-self-start" onClick={() => go("quests", keepParams)}><Glyph name="back" />{t("Tutte le quest", "All quests")}</button>
        <Shown id={chosen} place={place} keep={keep} />
      </div>
    );

  const count = (state: QuestState) => list.quests.filter((quest) => quest.state === state).length;
  return (
    <div className="mx-auto grid max-w-[80rem] grid-cols-1 gap-4">
      <header className="flex flex-wrap items-baseline justify-between gap-x-6">
        <h1 className="text-xl font-semibold">{t("Quest", "Quests")}</h1>
        <p className="text-muted tabular-nums">{t(`${format(count("ready"))} da completare, ${format(count("active"))} attive, ${format(count("available"))} disponibili`, `${format(count("ready"))} ready to complete, ${format(count("active"))} active, ${format(count("available"))} available`)}</p>
      </header>
      <Traders list={list} chosen={trader} onChoose={(id) => go("quests", { trader: id, vista: keepParams.vista }, true)} />
      <div className="grid grid-cols-1 items-start gap-x-8 gap-y-4 lg:grid-cols-[23rem_minmax(0,1fr)]">
        <div className="grid grid-cols-1 gap-3 lg:sticky lg:top-20 lg:max-h-[calc(100dvh-6rem)] lg:grid-rows-[auto_auto_auto_minmax(0,1fr)]">
          <SearchField hotkey label={t("Cerca una quest o una zona", "Search for a quest or a location")} value={text} onChange={setText} />
          <Choice label={t("Quali quest", "Which quests")} hideLabel value={over ? "finite" : ""} options={[{ value: "", label: t("Da fare", "To do") }, { value: "finite", label: t("Finite", "Finished") }]} onChange={(vista) => go("quests", { trader, vista }, true)} />
          {!over && <Together ready={shown.filter((quest) => quest.state === "ready" && !quest.onlyInGame)} available={shown.filter((quest) => quest.state === "available" && !quest.onlyInGame && quest.group === null)} canChange={canChange} />}
          <div className="lg:row-start-4 lg:overflow-y-auto lg:overscroll-contain">
            {shown.length === 0 && (
              <Notice icon="quests">
                {text ? t("Nessuna quest con questo nome.", "No quest with this name.") : over ? t("Qui finiscono le quest completate e quelle fallite.", "Completed and failed quests end up here.") : t("Niente da fare per ora. Salendo di livello e completando altre quest ne arriveranno di nuove.", "Nothing to do for now. New ones will come as you level up and complete other quests.")}
              </Notice>
            )}
            {over
              ? shown.length > 0 && <Rows quests={shown} place={place} chosen={chosen} onChoose={choose} />
              : groups.map((group) => group.quests.length > 0 && (
                  <details key={group.key} open className="group">
                    <summary className="sticky top-0 z-10 flex min-h-11 cursor-pointer list-none items-center gap-2 bg-ground font-semibold transition-colors duration-150 hover:text-brass max-lg:static">
                      <Glyph name="next" className="size-4 transition-[rotate] duration-150 group-open:rotate-90" />
                      {group.label} <span className="font-normal text-muted tabular-nums">{format(group.quests.length)}</span>
                    </summary>
                    <Rows quests={group.quests} place={place} chosen={chosen} onChoose={choose} />
                  </details>
                ))}
          </div>
        </div>
        {isWide && chosen && <Shown id={chosen} place={place} keep={keep} />}
      </div>
    </div>
  );
}
