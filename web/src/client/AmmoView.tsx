import { type ReactNode, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import type { CatalogItem, Plate, Round } from "../shared/types.ts";
import { explain, type Items, useAmmo, useStash } from "./api.ts";
import { fight } from "./ballistics.ts";
import { nameOfCaliber } from "./calibers.ts";
import { fleaParams } from "./FleaView.tsx";
import { Glyph } from "./icons.tsx";
import { locale, t } from "./lang.ts";
import { useIsWide, useListMotion } from "./motion.ts";
import { go, useRoute } from "./route.ts";
import { Bones, Choice, format, Icon, Notice, SearchField, Sheet, tintOf } from "./ui.tsx";

/** Slower than sound, about, so it makes no crack */
const SOUND = 340;
const DEFAULT_CLASS = "4";

type Fight = ReturnType<typeof fight>;
type Entry = Round & {
  item?: CatalogItem;
  owned: number;
  /** Against nothing first, then each class of armour */
  fights: { plate: Plate | null; result: Fight }[];
};
type Order = "best" | "damage" | "penetration";

const countShots = (shots: number) => (Number.isFinite(shots) ? String(Math.max(1, Math.ceil(shots - 0.01))) : "30+");
const total = (round: Round) => round.damage * round.pellets;
const percent = (value: number) => `${value > 0 ? "+" : ""}${format(value)}%`;

function judge(plate: Plate | null, { stopped }: Fight): { text: string; tone: string } {
  if (!plate) return { text: t("senza corazza", "no armour"), tone: "text-muted" };
  if (stopped < 1) return { text: t("passa subito", "goes straight through"), tone: "text-good" };
  if (stopped < 3) return { text: t("passa quasi subito", "goes through soon"), tone: "text-good" };
  if (stopped < 9) return { text: t("deve consumarla", "has to wear it down"), tone: "text-muted" };
  return { text: t("non passa", "does not go through"), tone: "text-bad" };
}

/** How a round does against a class, from what always goes through to what never does. The filling tells it as well as the colour. */
const looks = [
  { most: 1, face: "bg-good text-onbrass", label: t("passa subito", "goes straight through") },
  { most: 3, face: "bg-good/40 text-ink", label: t("passa quasi subito", "goes through soon") },
  { most: 9, face: "text-brass inset-ring inset-ring-brass/70", label: t("deve consumarla", "has to wear it down") },
  { most: Infinity, face: "bg-raised text-muted line-through opacity-70", label: t("non passa", "does not go through") },
];
const lookOf = ({ stopped }: Fight) => looks.find(({ most }) => stopped < most) ?? looks[3]!;

/** Penetration at a glance: its number, and the classes of armour it goes through */
function Piercing({ entry, against }: { entry: Entry; against: number }) {
  return (
    <span className="flex min-w-0 items-center gap-3">
      <span className="w-11 shrink-0 text-center">
        <span className="block text-2xl leading-none font-semibold tabular-nums">{entry.penetration}</span>
        <span className="block text-xs leading-tight text-muted">{t("penetr.", "penetr.")}</span>
      </span>
      {!entry.explosive && (
        <span className="grid min-w-0 flex-1 auto-cols-fr grid-flow-col gap-1">
          {entry.fights.map(({ plate, result }, index) => {
            if (!plate) return null;
            const look = lookOf(result);
            return (
              <span key={index} className={`grid h-8 max-w-11 place-items-center rounded-xs text-sm font-semibold tabular-nums ${look.face} ${index === against ? "outline-2 outline-offset-1 outline-ink/60" : ""}`}>
                <span className="sr-only">{t(`Classe ${plate.class}: ${look.label}. `, `Class ${plate.class}: ${look.label}. `)}</span>
                <span aria-hidden>{plate.class}</span>
              </span>
            );
          })}
        </span>
      )}
    </span>
  );
}

function Legend() {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm text-muted">
      <li>{t("Classi di corazza:", "Armour classes:")}</li>
      {looks.map((look) => (
        <li key={look.label} className="flex items-center gap-1.5"><span aria-hidden className={`grid size-5 place-items-center rounded-xs text-xs font-semibold ${look.face}`}>4</span>{look.label}</li>
      ))}
    </ul>
  );
}

function Meter({ label, value, share, strong }: { label: string; value: string; share: number; strong: boolean }) {
  return (
    <div className="min-w-0">
      <p className="flex justify-between gap-2 text-sm leading-tight">
        <span className="truncate text-muted">{label}</span>
        <span className="tabular-nums">{value}</span>
      </p>
      <div aria-hidden className="meter mt-1 h-1 overflow-hidden bg-raised">
        <div className={`h-full ${strong ? "bg-brass" : "bg-muted"}`} style={{ transform: `scaleX(${Math.min(1, share)})` }} />
      </div>
    </div>
  );
}

function RoundRow({ entry, against, isChosen, showCaliber, most, onChoose }: { entry: Entry; against: number; isChosen: boolean; showCaliber: boolean; most: number; onChoose: () => void }) {
  const { plate, result } = entry.fights[against]!;
  const verdict = judge(plate, result);
  const notes = [
    showCaliber && nameOfCaliber(entry.caliber),
    entry.owned > 0 && t(`ne hai ${format(entry.owned)}`, `you have ${format(entry.owned)}`),
    entry.speed < SOUND && !entry.explosive && t("subsonico", "subsonic"),
    entry.tracer && t("tracciante", "tracer"),
  ].filter(Boolean);
  return (
    <li data-key={entry.id} className="bg-ground">
      <button
        type="button"
        aria-pressed={isChosen}
        onClick={onChoose}
        className="grid w-full grid-cols-[3rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 border-l-2 border-transparent py-2.5 pr-1 pl-2 text-left @min-[46rem]:pr-3 transition-colors duration-150 hover:bg-raised/60 aria-pressed:border-brass aria-pressed:bg-raised @min-[46rem]:grid-cols-[3rem_minmax(0,1fr)_minmax(0,1.7fr)_8.5rem] @min-[46rem]:gap-x-5"
      >
        <span className="grid size-12 place-items-center border border-line" style={{ backgroundColor: tintOf(entry.item) }}><Icon item={entry.item} className="size-full" /></span>
        <span className="min-w-0">
          <span className="block truncate text-lg leading-tight font-semibold">{entry.item?.shortName ?? "?"}</span>
          <span className="block truncate text-sm text-muted">{notes.join(" · ")}</span>
        </span>
        <span className="col-span-3 row-start-2 grid grid-cols-[minmax(0,2.4fr)_minmax(0,1fr)] items-center gap-4 @min-[46rem]:col-span-1 @min-[46rem]:col-start-3 @min-[46rem]:row-start-1">
          <Piercing entry={entry} against={against} />
          <Meter label={t("Danno", "Damage")} value={entry.pellets > 1 ? `${entry.pellets}×${entry.damage}` : String(entry.damage)} share={total(entry) / most} strong={isChosen} />
        </span>
        <span className="text-right">
          {entry.explosive ? (
            <span className="text-sm text-muted">{t("esplosivo", "explosive")}</span>
          ) : (
            <>
              <span className="block leading-tight"><strong className="text-2xl font-semibold tabular-nums">{countShots(result.shots)}</strong> {Math.ceil(result.shots - 0.01) === 1 ? t("colpo", "shot") : t("colpi", "shots")}</span>
              <span className={`block text-sm leading-tight ${verdict.tone}`}>{verdict.text}</span>
            </>
          )}
        </span>
      </button>
    </li>
  );
}

/** Shots needed against each class. Touching one compares all rounds against it. */
function ByClass({ entry, against, onAgainst }: { entry: Entry; against: number; onAgainst: (index: number) => void }) {
  return (
    <section>
      <h3 className="font-semibold">{t("Colpi al petto per uccidere", "Chest shots to kill")}</h3>
      <ul className="mt-2 grid">
        {entry.fights.map(({ plate, result }, index) => (
          <li key={index}>
            <button
              type="button"
              aria-pressed={index === against}
              onClick={() => onAgainst(index)}
              className="group grid min-h-9 w-full grid-cols-[5.5rem_minmax(0,1fr)_2.25rem] items-center gap-3 rounded-sm px-2 text-left text-muted transition-colors duration-150 hover:bg-raised hover:text-ink aria-pressed:bg-raised aria-pressed:text-ink"
            >
              <span>{plate ? t(`Classe ${plate.class}`, `Class ${plate.class}`) : t("Senza", "None")}</span>
              <span aria-hidden className="meter block h-2 overflow-hidden rounded-r-sm">
                <span className="block h-full bg-muted group-aria-pressed:bg-brass" style={{ transform: `scaleX(${Math.min(1, result.shots / 20)})` }} />
              </span>
              <span className="text-right font-semibold text-ink tabular-nums">{countShots(result.shots)}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Damage against penetration for the whole calibre: what is up and to the right is better at both */
function Spread({ entries, chosen, onChoose }: { entries: Entry[]; chosen: string; onChoose: (id: string) => void }) {
  const [hovered, setHovered] = useState<string | null>(null);
  const [width, height, left, right, top, bottom] = [360, 220, 36, 10, 12, 38];
  const maxX = Math.max(65, ...entries.map((entry) => entry.penetration + 5));
  const damages = entries.map(total);
  const [low, high] = [Math.min(...damages), Math.max(...damages)];
  const step = [5, 10, 20, 50, 100, 200, 500].find((size) => (high - low + size) / size <= 4) ?? 1000;
  const minY = Math.max(0, Math.floor((low - step / 4) / step) * step);
  const maxY = Math.ceil((high + step / 4) / step) * step;
  const x = (value: number) => left + (value / maxX) * (width - left - right);
  const y = (value: number) => height - bottom - ((value - minY) / (maxY - minY || 1)) * (height - top - bottom);
  const named = entries.filter((entry) => entry.id === (hovered ?? chosen));

  return (
    <figure>
      <figcaption className="font-semibold">{t("Danno e penetrazione a confronto", "Damage against penetration")}</figcaption>
      <svg viewBox={`0 0 ${width} ${height}`} className="mt-2 w-full fill-muted text-[11px] tabular-nums" role="img" aria-label={t("Ogni punto è un proiettile: più a destra penetra di più, più in alto fa più danno. Gli stessi numeri sono nell'elenco.", "Each dot is a round: further right penetrates more, higher up does more damage. The list has the same numbers.")}>
        {Array.from({ length: Math.round((maxY - minY) / step) + 1 }, (_, index) => minY + index * step).map((value) => (
          <g key={value}>
            <line x1={left} x2={width - right} y1={y(value)} y2={y(value)} className="stroke-line" strokeWidth="1" strokeOpacity="0.6" />
            <text x={left - 6} y={y(value) + 4} textAnchor="end">{value}</text>
          </g>
        ))}
        {[10, 20, 30, 40, 50, 60].map((value) => <text key={value} x={x(value)} y={height - bottom + 15} textAnchor="middle">{value}</text>)}
        <text x={width - right} y={height - 4} textAnchor="end">{t("penetrazione →", "penetration →")}</text>
        <text x={left} y={height - 4}>{t("↑ danno", "↑ damage")}</text>
        {entries.toSorted((a, b) => Number(a.id === chosen) - Number(b.id === chosen)).map((entry) => (
          <g key={entry.id} className="cursor-pointer" onPointerEnter={() => setHovered(entry.id)} onPointerLeave={() => setHovered(null)} onClick={() => onChoose(entry.id)}>
            <circle cx={x(entry.penetration)} cy={y(total(entry))} r="12" fill="transparent" />
            <circle cx={x(entry.penetration)} cy={y(total(entry))} r={entry.id === chosen ? 6 : 4.5} strokeWidth="2" className={`stroke-panel transition-[fill] duration-150 ${entry.id === chosen ? "fill-brass" : entry.id === hovered ? "fill-ink" : "fill-muted"}`} />
          </g>
        ))}
        {named.map((entry) => {
          const isRight = x(entry.penetration) > width * 0.65;
          const place = { x: x(entry.penetration) + (isRight ? -11 : 11), y: y(total(entry)) + 4, textAnchor: isRight ? "end" as const : "start" as const };
          return <text key={entry.id} {...place} className="pointer-events-none fill-ink stroke-panel text-[13px] font-semibold [paint-order:stroke]" strokeWidth="4" strokeLinejoin="round">{entry.item?.shortName}</text>;
        })}
      </svg>
    </figure>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return <div className="flex justify-between gap-4 border-b border-line py-1.5 last:border-0"><dt className="text-muted">{label}</dt><dd className="text-right tabular-nums">{children}</dd></div>;
}

function Details({ entry, against, onAgainst, hasTitle }: { entry: Entry; against: number; onAgainst: (index: number) => void; hasTitle: boolean }) {
  return (
    <div className="grid gap-5">
      <div className="flex items-center gap-4">
        <span className="grid size-20 shrink-0 place-items-center border border-line" style={{ backgroundColor: tintOf(entry.item) }}><Icon item={entry.item} large className="size-full p-1" /></span>
        <div className="min-w-0">
          {hasTitle && <h2 className="text-lg leading-tight font-semibold text-balance">{entry.item?.name}</h2>}
          <p className="text-sm text-muted">
            {entry.owned > 0 ? t(`Ne hai ${format(entry.owned)}`, `You have ${format(entry.owned)}`) : t("Non ne hai", "You have none")}
            {" · "}{t("listino", "list price")} {format(entry.item?.price ?? 0)} ₽
          </p>
        </div>
      </div>
      <button type="button" className="btn-quiet justify-self-start hover:border-brass" onClick={() => go("flea", fleaParams("item", entry.id))}>{t("Vedi le offerte nel flea", "See the offers on the flea")}</button>
      {entry.explosive ? <p className="text-muted text-pretty">{t("Il danno vero è nell'esplosione, che questi numeri non raccontano.", "The real harm is in the blast, which these numbers do not tell.")}</p> : <ByClass entry={entry} against={against} onAgainst={onAgainst} />}
      <dl>
        <Fact label={t("Danno", "Damage")}>{entry.pellets > 1 ? `${entry.pellets} × ${entry.damage} = ${total(entry)}` : entry.damage}</Fact>
        <Fact label={t("Penetrazione", "Penetration")}>{entry.penetration}</Fact>
        <Fact label={t("Danno alla corazza", "Armour damage")}>{entry.armorDamage}%</Fact>
        <Fact label={t("Frammentazione", "Fragmentation")}>{format(Math.max(0, entry.fragmentation) * 100)}%</Fact>
        <Fact label={t("Velocità", "Speed")}>{format(entry.speed)} m/s</Fact>
        {entry.recoil !== 0 && <Fact label={t("Rinculo dell'arma", "Weapon recoil")}><span className={entry.recoil < 0 ? "text-good" : "text-bad"}>{percent(entry.recoil)}</span></Fact>}
        {entry.accuracy !== 0 && <Fact label={t("Precisione", "Accuracy")}><span className={entry.accuracy > 0 ? "text-good" : "text-bad"}>{percent(entry.accuracy)}</span></Fact>}
        {entry.lightBleed !== 0 && <Fact label={t("Emorragia leggera", "Light bleed")}>{percent(entry.lightBleed * 100)}</Fact>}
        {entry.heavyBleed !== 0 && <Fact label={t("Emorragia grave", "Heavy bleed")}>{percent(entry.heavyBleed * 100)}</Fact>}
      </dl>
    </div>
  );
}

export function AmmoView({ catalog }: { catalog: Items }) {
  const ammo = useAmmo();
  const stash = useStash();
  const isWide = useIsWide();
  const { params } = useRoute();
  const [text, setText] = useState("");
  const [onlyOwned, setOnlyOwned] = useState(false);
  const list = useListMotion<HTMLUListElement>();
  const nav = useRef<HTMLElement>(null);
  const search = useDeferredValue(text.trim().toLowerCase());

  const owned = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of [...(stash.data?.items ?? []), ...(stash.data?.worn ?? [])]) counts.set(item.tpl, (counts.get(item.tpl) ?? 0) + item.count);
    return counts;
  }, [stash.data]);

  /** Guns the player has, by calibre. What they carry comes first. */
  const weapons = useMemo(() => {
    const byCaliber = new Map<string, Set<string>>();
    // The slots with a weapon in hand reach come first: FirstPrimary, SecondPrimary, then the holster
    const worn = (stash.data?.worn ?? []).toSorted((a, b) => Number(!a.slot?.endsWith("PrimaryWeapon")) - Number(!b.slot?.endsWith("PrimaryWeapon")) || (a.slot ?? "").localeCompare(b.slot ?? ""));
    for (const item of [...worn, ...(stash.data?.items ?? [])]) {
      const entry = catalog.byId.get(item.tpl);
      if (entry?.caliber) byCaliber.set(entry.caliber, (byCaliber.get(entry.caliber) ?? new Set()).add(entry.shortName));
    }
    return byCaliber;
  }, [stash.data, catalog]);

  const entries = useMemo<Entry[]>(() => {
    const plates = [null, ...(ammo.data?.plates ?? [])];
    return (ammo.data?.rounds ?? []).map((round) => ({
      ...round,
      item: catalog.byId.get(round.id),
      owned: owned.get(round.id) ?? 0,
      fights: plates.map((plate) => ({ plate, result: fight(round, plate) })),
    }));
  }, [ammo.data, catalog, owned]);

  // A calibre asked for from elsewhere may be far down in its list
  const isReady = !ammo.isPending && !stash.isPending;
  useEffect(() => void nav.current?.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest" }), [isReady, params.calibro, params.colpo]);

  if (!isReady) return <div className="mx-auto max-w-3xl"><Bones label={t("Carico le munizioni…", "Loading ammo…")} /></div>;
  if (!ammo.data) return <Notice tone="bad">{explain(ammo.error)}</Notice>;

  const calibers = [...new Set(entries.map((entry) => entry.caliber))].toSorted((a, b) => nameOfCaliber(a).localeCompare(nameOfCaliber(b), locale, { numeric: true }));
  const mine = [...weapons.keys()].filter((caliber) => calibers.includes(caliber));
  const others = calibers.filter((caliber) => !weapons.has(caliber));
  const asked = entries.find((entry) => entry.id === params.colpo);
  const caliber = calibers.find((value) => value === params.calibro) ?? asked?.caliber ?? mine[0] ?? calibers[0] ?? "";
  const classes = ammo.data.plates.map((plate) => String(plate.class));
  const against = Math.max(0, ["0", ...classes].indexOf(params.classe ?? DEFAULT_CLASS));
  const order = (["damage", "penetration"] as const).find((value) => value === params.ordine) ?? "best";

  const ranks: Record<Order, (entry: Entry) => number> = {
    // The blast of a grenade cannot be compared, so those come last. Of what never kills the most piercing is best.
    best: (entry) => (entry.explosive ? 1e6 : Number.isFinite(entry.fights[against]!.result.shots) ? entry.fights[against]!.result.shots : 1000 - entry.penetration),
    damage: (entry) => -total(entry),
    penetration: (entry) => -entry.penetration,
  };
  const inCaliber = entries.filter((entry) => entry.caliber === caliber);
  const shown = (search ? entries.filter((entry) => `${entry.item?.name} ${entry.item?.shortName} ${nameOfCaliber(entry.caliber)}`.toLowerCase().includes(search)) : inCaliber)
    .filter((entry) => !onlyOwned || entry.owned > 0)
    .toSorted((a, b) => ranks[order](a) - ranks[order](b) || b.penetration - a.penetration);
  const chosen = shown.find((entry) => entry.id === params.colpo) ?? (isWide ? shown[0] : undefined);
  const most = Math.max(1, ...shown.map(total));

  const change = (next: Record<string, string>) => go("ammo", { calibro: caliber, ...(params as Record<string, string>), ...next }, true);
  const setAgainst = (index: number) => change({ classe: ["0", ...classes][index] ?? DEFAULT_CLASS });
  const chooseCaliber = (value: string) => {
    setText("");
    change({ calibro: value, colpo: "" });
  };

  const rail = (values: string[]) => values.map((value) => (
    <li key={value}>
      <button
        type="button"
        aria-current={value === caliber && !search ? "true" : undefined}
        className="grid min-h-10 w-full content-center rounded-sm border-l-2 border-transparent px-3 py-1.5 text-left transition-colors duration-150 hover:bg-raised aria-[current=true]:border-brass aria-[current=true]:bg-raised"
        onClick={() => chooseCaliber(value)}
      >
        <span className="leading-tight font-semibold">{nameOfCaliber(value)}</span>
        {weapons.has(value) && <span className="truncate text-sm leading-tight text-muted">{[...weapons.get(value)!].join(", ")}</span>}
      </button>
    </li>
  ));

  return (
    <div className="mx-auto grid max-w-3xl grid-cols-1 items-start gap-x-8 gap-y-4 lg:max-w-[88rem] lg:grid-cols-[12rem_minmax(0,1fr)_22rem]">
      <nav ref={nav} aria-label={t("Calibri", "Calibres")} className="sticky top-20 hidden max-h-[calc(100dvh-6rem)] gap-4 overflow-y-auto pr-1 [scrollbar-width:thin] lg:grid">
        {mine.length > 0 && <div><h2 className="mb-1 px-3 text-sm text-muted">{t("Le tue armi", "Your weapons")}</h2><ul>{rail(mine)}</ul></div>}
        <div><h2 className="mb-1 px-3 text-sm text-muted">{mine.length ? t("Altri calibri", "Other calibres") : t("Calibri", "Calibres")}</h2><ul>{rail(others)}</ul></div>
      </nav>

      <div className="grid min-w-0 grid-cols-1 gap-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
          <select aria-label={t("Calibro", "Calibre")} className="field lg:hidden" value={caliber} onChange={(event) => chooseCaliber(event.target.value)}>
            {mine.length > 0 && <optgroup label={t("Le tue armi", "Your weapons")}>{mine.map((value) => <option key={value} value={value}>{nameOfCaliber(value)} ({[...weapons.get(value)!].join(", ")})</option>)}</optgroup>}
            <optgroup label={t("Altri calibri", "Other calibres")}>{others.map((value) => <option key={value} value={value}>{nameOfCaliber(value)}</option>)}</optgroup>
          </select>
          <SearchField hotkey label={t("Cerca in tutti i calibri", "Search all calibres")} value={text} onChange={setText} />
        </div>
        <Choice
          label={t("Classe della corazza di chi hai davanti", "Armour class of who is in front of you")}
          value={String(against)}
          options={[{ value: "0", label: t("Nessuna", "None") }, ...classes.map((value, index) => ({ value: String(index + 1), label: value }))]}
          onChange={(value) => setAgainst(Number(value))}
        />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className={`text-xl font-semibold ${search ? "" : "max-lg:sr-only"}`}>{search ? t("Risultati", "Results") : nameOfCaliber(caliber)}</h1>
          <div className="flex min-w-0 gap-3 max-sm:w-full">
            <button type="button" aria-pressed={onlyOwned} className="btn-quiet shrink-0 aria-pressed:border-brass aria-pressed:text-brass" onClick={() => setOnlyOwned(!onlyOwned)}>{t("Solo quelli che ho", "Only what I have")}</button>
            <select aria-label={t("Ordine", "Order")} className="field min-w-0 max-sm:flex-1" value={order} onChange={(event) => change({ ordine: event.target.value === "best" ? "" : event.target.value })}>
              <option value="best">{t("Uccide in meno colpi", "Kills in fewer shots")}</option>
              <option value="damage">{t("Più danno", "Most damage")}</option>
              <option value="penetration">{t("Più penetrazione", "Most penetration")}</option>
            </select>
          </div>
        </div>
        {shown.length === 0 ? (
          <Notice icon="ammo">
            <p>{onlyOwned && !search ? t(`Non hai colpi ${nameOfCaliber(caliber)}.`, `You have no ${nameOfCaliber(caliber)} rounds.`) : t("Nessun proiettile con questo nome.", "No round has this name.")}</p>
            {onlyOwned && <button type="button" className="btn-quiet text-ink" onClick={() => setOnlyOwned(false)}>{t("Mostra tutti", "Show all")}</button>}
          </Notice>
        ) : (
          <div className="@container grid gap-3"><Legend /><ul ref={list} className="relative divide-y divide-line border-y border-line">
            {shown.slice(0, 60).map((entry) => <RoundRow key={entry.id} entry={entry} against={against} isChosen={entry.id === chosen?.id} showCaliber={Boolean(search)} most={most} onChoose={() => change({ colpo: entry.id })} />)}
          </ul></div>
        )}
        <p className="max-w-prose text-sm text-pretty text-muted">
          {t("Danno, penetrazione e gli altri numeri sono quelli del tuo SPT. I colpi per uccidere sono una nostra stima con le formule del gioco: tutti al petto, da vicino, contro una corazza nuova e tipica di quella classe.", "Damage, penetration and the other numbers are those of your SPT. The shots to kill are our estimate from the game's formulas: all in the chest, up close, against new armour typical of that class.")}
        </p>
        {!isWide && !search && inCaliber.length > 1 && <Spread entries={inCaliber} chosen={params.colpo ?? ""} onChoose={(id) => change({ colpo: id })} />}
      </div>

      {isWide && chosen && (
        <aside aria-label={chosen.item?.name} className="sticky top-20 grid max-h-[calc(100dvh-6rem)] gap-6 overflow-y-auto border border-line bg-panel p-4 [scrollbar-width:thin]">
          <div key={chosen.id} className="enter-fade"><Details entry={chosen} against={against} onAgainst={setAgainst} hasTitle /></div>
          {!chosen.explosive && <Spread entries={entries.filter((entry) => entry.caliber === chosen.caliber && !entry.explosive)} chosen={chosen.id} onChoose={(id) => change({ colpo: id })} />}
        </aside>
      )}
      {!isWide && chosen && (
        <Sheet title={chosen.item?.name ?? "?"} onClose={() => change({ colpo: "" })}>{() => <Details entry={chosen} against={against} onAgainst={setAgainst} hasTitle={false} />}</Sheet>
      )}
    </div>
  );
}
