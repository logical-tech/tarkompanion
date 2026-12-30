import { type ReactNode, useEffect, useRef, useState } from "react";
import type { RaidVitals, VitalBuff, VitalEffect, VitalGauge, VitalMagazine, VitalMed, VitalWeapon } from "../shared/types.ts";
import { explain, type Items, useCatalog, useMed, useVitals } from "./api.ts";
import { BodyFigure } from "./BodyFigure.tsx";
import { type Drawing, Glyph } from "./icons.tsx";
import { t } from "./lang.ts";
import { Amount, Bones, Icon, Notice, tintOf, toast } from "./ui.tsx";

/** Two clicks closer than this are a double one */
const DOUBLE = 450;
/** A game with an older mod never answers */
const PATIENCE = 6000;

const slots: Record<string, string> = {
  Pockets: t("Tasche", "Pockets"),
  TacticalVest: t("Tattico", "Rig"),
  Backpack: t("Zaino", "Backpack"),
  SecuredContainer: t("Sicuro", "Secure"),
  ArmorVest: t("Corazza", "Armor"),
  FirstPrimaryWeapon: t("In spalla", "On sling"),
  SecondPrimaryWeapon: t("Sulla schiena", "On back"),
  Holster: t("Fondina", "Holster"),
};
const slotOf = (slot: string) => slots[slot] ?? slot;

/** What helps. Everything else the game lists is a trouble. */
const helpful = new Set(["PainKiller", "Regeneration", "Berserk", "PermanentHealthBoost", "HealthBoost", "Immunity", "Antidote", "ScavRegeneration"]);
const names: Record<string, string> = {
  PainKiller: t("Sotto antidolorifici", "On painkillers"),
  Pain: t("Dolore", "Pain"),
  Fracture: t("Frattura", "Fracture"),
  Encumbered: t("Sovraccarico", "Overweight"),
  OverEncumbered: t("Molto sovraccarico", "Critically overweight"),
  Wound: t("Ferita fresca", "Fresh wound"),
};
/** The game has no text of its own for some of them */
const withName = (effect: VitalEffect) => (effect.name === effect.kind ? { ...effect, name: names[effect.kind] ?? effect.kind } : effect);

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

function Panel({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="min-w-0 border border-line bg-panel p-3">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-3">
        <h2 className="font-semibold">{title}</h2>
        {aside && <p className="text-sm text-muted">{aside}</p>}
      </div>
      {children}
    </section>
  );
}

function Gauge({ label, gauge }: { label: string; gauge: VitalGauge }) {
  const share = gauge.max > 0 ? Math.min(1, Math.max(0, gauge.now / gauge.max)) : 0;
  return (
    <div className="min-w-0">
      <p className="flex items-baseline justify-between gap-2 leading-tight">
        <span className="text-sm text-muted">{label}</span>
        <span className={`font-semibold ${share < 0.2 ? "text-bad" : ""}`}>
          <Amount value={Math.ceil(gauge.now)} />
          <span className="text-sm font-normal text-muted tabular-nums">/{Math.round(gauge.max)}</span>
        </span>
      </p>
      <span aria-hidden className="meter mt-1 block h-1.5 overflow-hidden bg-raised">
        <span className={`block size-full ${share < 0.2 ? "bg-bad" : "bg-ink"}`} style={{ transform: `scaleX(${share})` }} />
      </span>
      <p className="mt-0.5 text-sm text-muted">{gauge.rate > 0.01 ? t("in aumento", "rising") : gauge.rate < -0.01 ? t("in calo", "falling") : t("stabile", "steady")}</p>
    </div>
  );
}

function Health({ vitals, effects }: { vitals: RaidVitals; effects: VitalEffect[] }) {
  const total = (key: "now" | "max") => vitals.parts.reduce((sum, part) => sum + part[key], 0);
  return (
    <Panel
      title={t("Salute", "Health")}
      aside={
        vitals.parts.length > 0 && (
          <span className="tabular-nums">
            <strong className="text-lg font-semibold text-ink"><Amount value={Math.ceil(total("now"))} /></strong>/{Math.round(total("max"))}
          </span>
        )
      }
    >
      <BodyFigure parts={vitals.parts} effects={effects.filter((effect) => !helpful.has(effect.kind))} />
      <div className="mt-4 grid grid-cols-2 gap-4 border-t border-line pt-3">
        {vitals.energy && <Gauge label={t("Energia", "Energy")} gauge={vitals.energy} />}
        {vitals.hydration && <Gauge label={t("Idratazione", "Hydration")} gauge={vitals.hydration} />}
      </div>
    </Panel>
  );
}

type Line = { key: string; text: string; left: number | null; good: boolean };

function Lines({ title, tone, icon, lines }: { title: string; tone: string; icon: Drawing; lines: Line[] }) {
  return (
    <div className="min-w-0">
      <h3 className={`mb-1.5 flex items-center gap-1.5 text-sm font-semibold ${tone}`}>
        <Glyph name={icon} className="size-4" />
        {title}
      </h3>
      {lines.length === 0 && <p className="text-sm text-muted">{t("Niente", "None")}</p>}
      <ul className="grid gap-1">
        {lines.map((line) => (
          <li key={line.key} className="enter-fade flex items-baseline justify-between gap-3 leading-tight">
            <span className="min-w-0 text-pretty">{line.text}</span>
            {line.left !== null && <span className="shrink-0 text-sm text-muted tabular-nums">{clock(line.left)}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Effects({ effects, buffs }: { effects: VitalEffect[]; buffs: VitalBuff[] }) {
  // The same effect on two parts is one line, with the longest time
  const lines = new Map<string, Line>();
  const add = (text: string, left: number | null, good: boolean) => {
    const key = `${good}/${text}`;
    const known = lines.get(key);
    lines.set(key, { key, text, good, left: known ? (known.left === null || left === null ? null : Math.max(known.left, left)) : left });
  };
  for (const effect of effects) add(effect.name, effect.left, helpful.has(effect.kind));
  for (const buff of buffs) add(buff.text, buff.left, buff.good);
  const all = [...lines.values()];
  return (
    <Panel title={t("Effetti attivi", "Active effects")}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Lines title={t("A favore", "Helping")} tone="text-good" icon="plus" lines={all.filter((line) => line.good)} />
        <Lines title={t("Contro", "Hurting")} tone="text-bad" icon="minus" lines={all.filter((line) => !line.good)} />
      </div>
    </Panel>
  );
}

type MedState = "ready" | "armed" | "sent" | "using";

function Med({ med, state, catalog, onPress }: { med: VitalMed; state: MedState; catalog: Items; onPress: () => void }) {
  const item = catalog.byId.get(med.tpl);
  const isLit = state !== "ready";
  const place = `${slotOf(med.slot)}${med.count > 1 ? ` ×${med.count}` : ""}`;
  return (
    <button
      type="button"
      title={item?.name}
      aria-label={`${item?.name ?? med.tpl}, ${place}`}
      className={`pressable flex min-h-16 w-full touch-manipulation items-center gap-2 rounded-sm border p-1.5 text-left select-none hover:bg-raised ${isLit ? "border-brass bg-raised" : "border-line"}`}
      // Holding Enter down is not pressing it twice
      onKeyDown={(event) => event.repeat && event.key === "Enter" && event.preventDefault()}
      onClick={onPress}
    >
      <span className="grid size-12 shrink-0 place-items-center" style={{ backgroundColor: tintOf(item) }}>
        <Icon item={item} className={`size-full p-0.5 ${med.usable ? "" : "opacity-60"}`} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate leading-tight font-semibold">{item?.shortName ?? "?"}</span>
        <span role={isLit ? "status" : undefined} className={`block truncate text-sm leading-tight ${isLit ? "text-brass" : "text-muted"}`}>
          {state === "using"
            ? t("In uso…", "Using…")
            : state === "sent"
              ? t("Invio al gioco…", "Telling the game…")
              : state === "armed"
                ? t("Clicca ancora", "Click again")
                : med.usable
                  ? place
                  : t("Ora non serve", "Not needed now")}
        </span>
        {med.max !== null && med.now !== null && (
          <span className="mt-1 flex items-center gap-1.5">
            <span aria-hidden className="meter block h-1 flex-1 overflow-hidden bg-raised">
              <span className="block size-full bg-ink" style={{ transform: `scaleX(${Math.min(1, med.now / med.max)})` }} />
            </span>
            <span className="shrink-0 text-xs text-muted tabular-nums">{Math.ceil(med.now)}/{Math.round(med.max)}</span>
          </span>
        )}
      </span>
    </button>
  );
}

function Meds({ vitals, catalog }: { vitals: RaidVitals; catalog: Items }) {
  const use = useMed();
  const [armed, setArmed] = useState<string | null>(null);
  const last = useRef<{ id: string; at: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  // Counted here because the double click of the browser is missing on some phones, and from the keyboard
  const press = (med: VitalMed) => {
    const isDouble = last.current?.id === med.id && performance.now() - last.current.at < DOUBLE;
    clearTimeout(timer.current);
    if (!isDouble) {
      last.current = { id: med.id, at: performance.now() };
      setArmed(med.id);
      timer.current = setTimeout(() => setArmed(null), 1500);
      return;
    }
    last.current = null;
    setArmed(null);
    if (!use.isPending) use.mutate(med.id, { onError: (error) => toast(explain(error), { tone: "bad" }) });
  };

  const stateOf = (med: VitalMed): MedState =>
    vitals.using === med.id ? "using" : use.isPending && use.variables === med.id ? "sent" : armed === med.id ? "armed" : "ready";
  const nameOf = (med: VitalMed) => catalog.byId.get(med.tpl)?.shortName ?? "";
  const groups: [VitalMed["kind"], string][] = [
    ["med", t("Cure", "Medicine")],
    ["stim", "Stims"],
    ["food", t("Cibo e acqua", "Food and drink")],
  ];
  return (
    <Panel title={t("Da usare", "To use")} aside={t("Doppio clic: lo usa nel gioco", "Double click: uses it in the game")}>
      <div className="grid gap-4">
        {groups.map(([kind, title]) => {
          const meds = vitals.meds.filter((med) => med.kind === kind).sort((one, other) => nameOf(one).localeCompare(nameOf(other)) || one.id.localeCompare(other.id));
          if (kind === "food" && !meds.length) return null;
          return (
            <div key={kind}>
              <h3 className="mb-1.5 text-sm font-semibold text-muted">{title}</h3>
              {meds.length === 0 ? (
                <p className="text-sm text-muted">{t("Non ne hai con te", "You carry none")}</p>
              ) : (
                <ul className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-2">
                  {meds.map((med) => (
                    <li key={med.id} className="min-w-0">
                      <Med med={med} state={stateOf(med)} catalog={catalog} onPress={() => press(med)} />
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>
    </Panel>
  );
}

function Rounds({ now, max }: { now: number; max: number }) {
  const share = max > 0 ? Math.min(1, now / max) : 0;
  return (
    <span aria-hidden className="meter block h-1.5 overflow-hidden bg-raised">
      <span className={`block size-full ${share <= 0.25 ? "bg-bad" : "bg-ink"}`} style={{ transform: `scaleX(${share})` }} />
    </span>
  );
}

function Guns({ weapons, magazines, catalog }: { weapons: VitalWeapon[]; magazines: VitalMagazine[]; catalog: Items }) {
  const short = (tpl: string | null) => (tpl ? (catalog.byId.get(tpl)?.shortName ?? "?") : t("vuoto", "empty"));
  const held = weapons.find((weapon) => weapon.inHands);
  // Those for the weapon in hands first, the fullest on top
  const spares = [...magazines].sort((one, other) => Number(other.fits ?? true) - Number(one.fits ?? true) || other.now - one.now || one.id.localeCompare(other.id));
  const loaded = spares.filter((magazine) => magazine.fits !== false).reduce((sum, magazine) => sum + magazine.now, 0);
  return (
    <Panel title={t("Armi e caricatori", "Weapons and magazines")} aside={held && <span className="tabular-nums">{t(`${loaded} colpi di scorta`, `${loaded} spare rounds`)}</span>}>
      {weapons.length === 0 && <p className="text-sm text-muted">{t("Nessuna arma da fuoco con te", "You carry no firearm")}</p>}
      <ul className="grid gap-3">
        {[...weapons]
          .sort((one, other) => Number(other.inHands) - Number(one.inHands))
          .map((weapon) => {
            const item = catalog.byId.get(weapon.tpl);
            // Without a magazine, the rounds are all in the chambers
            const [now, extra] = weapon.max > 0 ? [weapon.now, weapon.chambered] : [weapon.chambered, 0];
            return (
              <li key={weapon.id} className="flex items-center gap-3">
                <Icon item={item} className={`w-20 shrink-0 ${weapon.inHands ? "h-12" : "h-9 opacity-70"}`} />
                <div className="min-w-0 flex-1">
                  <p className="flex items-baseline justify-between gap-2">
                    <span className="truncate leading-tight font-semibold">{item?.shortName ?? "?"}</span>
                    <span className={`shrink-0 whitespace-nowrap ${weapon.inHands ? "text-2xl leading-none font-semibold" : ""} ${weapon.inHands && now === 0 ? "text-bad" : ""}`}>
                      <Amount value={now} />
                      {weapon.max > 0 && <span className="text-sm font-normal text-muted tabular-nums">/{weapon.max}</span>}
                      {extra > 0 && <span className="text-sm font-normal text-muted tabular-nums"> +{extra}</span>}
                    </span>
                  </p>
                  {weapon.max > 0 && <span className="mt-1 block"><Rounds now={now} max={weapon.max} /></span>}
                  <p className="mt-0.5 truncate text-sm text-muted">
                    {[weapon.inHands ? t("In mano", "In hands") : slotOf(weapon.slot), weapon.max > 0 && short(weapon.ammo)].filter(Boolean).join(", ")}
                  </p>
                </div>
              </li>
            );
          })}
      </ul>
      <h3 className="mt-4 mb-1.5 text-sm font-semibold text-muted">{t("Caricatori di scorta", "Spare magazines")}</h3>
      {spares.length === 0 ? (
        <p className="text-sm text-muted">{t("Non ne hai con te", "You carry none")}</p>
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-2">
          {spares.map((magazine) => {
            const item = catalog.byId.get(magazine.tpl);
            const about = magazine.fits === false ? t("Altra arma", "Other weapon") : `${short(magazine.ammo)}, ${slotOf(magazine.slot)}`;
            return (
              <li key={magazine.id} title={`${item?.name ?? ""} (${about})`} className="flex min-w-0 items-center gap-2 border border-line p-1.5">
                <Icon item={item} className={`size-10 shrink-0 ${magazine.fits === false ? "opacity-60" : ""}`} />
                <div className="min-w-0 flex-1">
                  <p className={`leading-tight font-semibold ${magazine.now === 0 ? "text-bad" : ""}`}>
                    <Amount value={magazine.now} />
                    <span className="text-sm font-normal text-muted tabular-nums">/{magazine.max}</span>
                  </p>
                  <span className="mt-1 block"><Rounds now={magazine.now} max={magazine.max} /></span>
                  <p className="mt-0.5 truncate text-xs text-muted">{about}</p>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

/** The raid at a glance: how the player is, what they can use, what they can shoot, and a small map */
export function RaidOps({ map }: { map: ReactNode }) {
  const vitals = useVitals();
  const catalog = useCatalog().items;
  const isMissing = vitals.data == null;
  const [isLate, setIsLate] = useState(false);
  useEffect(() => {
    if (!isMissing) return setIsLate(false);
    const wait = setTimeout(() => setIsLate(true), PATIENCE);
    return () => clearTimeout(wait);
  }, [isMissing]);

  const data = catalog && vitals.data;
  const effects = data ? data.effects.map(withName) : [];
  return (
    <div className="grid grid-cols-1 items-start gap-3 md:grid-cols-2 md:grid-rows-[auto_auto_1fr] xl:grid-cols-[minmax(19rem,22rem)_minmax(0,1fr)_minmax(19rem,24rem)] xl:grid-rows-[auto_1fr]">
      {!data ? (
        <div className="min-w-0 md:col-start-2 md:row-span-3 md:row-start-1 xl:col-span-2 xl:col-start-1 xl:row-span-2">
          {isLate ? (
            <Notice icon="meds" tone={vitals.isError ? "bad" : "muted"}>
              {vitals.isError
                ? explain(vitals.error)
                : t(
                    "Il tuo Tarkov non manda ancora questi dati. Serve la versione 0.22.0 della mod nel gioco: se l'hai appena installata, riavvia il gioco.",
                    "Your Tarkov does not send this yet. It needs version 0.22.0 of the mod in the game: if you have just installed it, restart the game.",
                  )}
            </Notice>
          ) : (
            <Bones rows={3} height="h-32" label={t("Chiedo al gioco come stai…", "Asking the game how you are…")} />
          )}
        </div>
      ) : (
        <>
          <div className="min-w-0 xl:row-span-2">
            <Health vitals={data} effects={effects} />
          </div>
          <div className="grid min-w-0 gap-3 md:col-start-2 md:row-span-3 md:row-start-1 xl:row-span-2">
            <Meds vitals={data} catalog={catalog} />
            <Effects effects={effects} buffs={data.buffs} />
          </div>
        </>
      )}
      <div className="min-w-0 md:col-start-1 xl:col-start-3 xl:row-start-1">{map}</div>
      {data && (
        <div className="min-w-0 md:col-start-1 xl:col-start-3 xl:row-start-2">
          <Guns weapons={data.weapons} magazines={data.magazines} catalog={catalog} />
        </div>
      )}
    </div>
  );
}
