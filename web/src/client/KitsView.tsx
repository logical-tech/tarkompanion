import { type ReactNode, useMemo, useState } from "react";
import type { CatalogItem, KitAim, KitBackpack, KitPart, KitQuiet, KitSet, KitSight, KitState, KitStyle, KitWeapon } from "../shared/types.ts";
import { explain, type Items, useAct, useAmmo, useDrawn, useKit, useKits, useKitSet, useStash } from "./api.ts";
import { fight } from "./ballistics.ts";
import { nameOfCaliber } from "./calibers.ts";
import { Glyph } from "./icons.tsx";
import { t } from "./lang.ts";
import { useIsWide, useListMotion } from "./motion.ts";
import { KitPicker, type Pick, type PickGroup } from "./KitPicker.tsx";
import { go, useRoute } from "./route.ts";
import { Action, Amount, Bones, Choice, currencyOf, format, Icon, Notice, Portrait, Problem, Sheet, tintOf, toast } from "./ui.tsx";

/** The armour a build is judged against: what is met most from the middle of the game on */
const AGAINST = 5;
const one = new Intl.NumberFormat(t("it-IT", "en-US"), { maximumFractionDigits: 1 });
const format1 = (value: number) => one.format(value);
const decimals = new Intl.NumberFormat(t("it-IT", "en-US"), { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const styles: { value: KitStyle; label: string }[] = [
  { value: "recoil", label: t("Meno rinculo", "Least recoil") },
  { value: "balanced", label: t("Equilibrata", "Balanced") },
  { value: "cheap", label: t("Spendi poco", "Low cost") },
];

const kinds: Record<string, string> = {
  assaultRifle: t("Fucili d'assalto", "Assault rifles"),
  assaultCarbine: t("Carabine", "Carbines"),
  smg: t("Mitragliette", "SMGs"),
  machinegun: t("Mitragliatrici", "Machine guns"),
  marksmanRifle: t("Fucili di precisione", "Marksman rifles"),
  sniperRifle: t("Fucili da cecchino", "Sniper rifles"),
  shotgun: t("Fucili a pompa", "Shotguns"),
  pistol: t("Pistole", "Pistols"),
};

const sets: Record<KitSet["key"], { name: string; about: string; kind: string; style: KitStyle }> = {
  max: { name: t("Protezione massima", "Most protection"), about: t("La corazza più resistente che puoi comprare. Pesante e cara.", "The toughest armour you can buy. Heavy and expensive."), kind: "assaultRifle", style: "recoil" },
  light: { name: t("Leggero", "Light"), about: t("Buone piastre e poco peso, per muoverti in fretta.", "Good plates and little weight, to move fast."), kind: "smg", style: "balanced" },
  long: { name: t("Da lontano", "Long range"), about: t("Un fucile con ottica e una corazza che non rallenta.", "A scoped rifle and armour that does not slow you down."), kind: "marksmanRifle", style: "recoil" },
  cheap: { name: t("Economico", "Low cost"), about: t("Quanto basta per combattere, senza pensarci se lo perdi.", "Enough to fight, and no regrets if you lose it."), kind: "assaultRifle", style: "cheap" },
};

const slots: Record<string, string> = {
  ArmorVest: t("Corazza", "Armour"),
  TacticalVest: t("Gilet tattico", "Rig"),
  Headwear: t("Casco", "Helmet"),
  Earpiece: t("Cuffie", "Headset"),
  Backpack: t("Zaino", "Backpack"),
};

type Entry = KitWeapon & { name: string; /** Shots to the chest and seconds they take */ shots: number; time: number; score: number };
type Order = "best" | "recoil" | "ergonomics" | "rate" | "price";

/** In the address and for the server */
const states = [{ value: "new", label: t("Solo nuove", "Only new") }, { value: "used", label: t("Anche usate buone", "Good used too") }] satisfies { value: KitState; label: string }[];
const aims = [{ value: "auto", label: t("Mirino consigliato", "Recommended sight") }, { value: "close", label: t("Punto rosso", "Red dot") }, { value: "long", label: t("Ottica da lontano", "Long range scope") }] satisfies { value: KitAim; label: string }[];
const quiets = [{ value: "any", label: t("Silenziata o no", "Suppressed or not") }, { value: "yes", label: t("Silenziata: sì", "Suppressed: yes") }, { value: "no", label: t("Silenziata: no", "Suppressed: no") }] satisfies { value: KitQuiet; label: string }[];
const sightKinds: Record<KitSight["kind"], string> = { close: t("Punti rossi e olografici", "Red dots and holographic"), long: t("Ottiche", "Scopes"), special: t("Notturni e termici", "Night and thermal") };
const ALL = "tutti";
const nothing: KitWeapon[] = [];

function useWeapons(data: KitWeapon[], catalog: Items) {
  const ammo = useAmmo();
  return useMemo<Entry[]>(() => {
    const plate = ammo.data?.plates.find((one) => one.class === AGAINST) ?? null;
    const rounds = new Map(ammo.data?.rounds.map((round) => [round.id, round]));
    const names = new Map<string, Set<string>>();
    for (const { id } of data) {
      const short = catalog.byId.get(id)?.shortName ?? "?";
      names.set(short, (names.get(short) ?? new Set()).add(id));
    }
    /** Some short names belong to two weapons: those get the long one */
    const nameOf = (id: string) => {
      const item = catalog.byId.get(id);
      return (item && (names.get(item.shortName)?.size ?? 0) > 1 ? item.name : item?.shortName) ?? "?";
    };
    return data.map((weapon) => {
      const round = weapon.round && rounds.get(weapon.round.tpl);
      const shots = round ? Math.max(1, Math.ceil(fight(round, plate).shots - 0.01)) : Infinity;
      const time = ((shots - 1) * 60) / Math.max(1, weapon.rate);
      // Recoil spoils the shots after the first, and handling is felt before it
      const score = (time + 0.25) * (1 + weapon.recoil / 200) * (1.3 - weapon.ergonomics / 300);
      return { ...weapon, name: nameOf(weapon.id), shots, time, score: Number.isFinite(score) ? score : 1e6 + weapon.recoil };
    });
  }, [data, ammo.data, catalog]);
}

const modeNames: Record<string, string> = { fullauto: t("Automatica", "Full auto"), burst: t("Raffica", "Burst"), single: t("Colpo singolo", "Single shot"), semiauto: t("Semiautomatica", "Semi-auto"), doublet: t("Doppietta", "Both barrels"), doubleaction: t("Doppia azione", "Double action") };
const isAuto = (weapon: KitWeapon) => weapon.modes?.some((mode) => mode === "fullauto" || mode === "burst") ?? false;
/** Full auto first, as it is what one looks for */
const describeModes = (weapon: KitWeapon) => (weapon.isBolt ? [t("Otturatore manuale", "Bolt action")] : Object.keys(modeNames).filter((mode) => weapon.modes?.includes(mode)).map((mode) => modeNames[mode]!));
const describeRate = (weapon: KitWeapon) => (isAuto(weapon) ? t(`${weapon.rate} colpi/min`, `${weapon.rate} rpm`) : "");
const describeFire = (weapon: KitWeapon) => [describeModes(weapon)[0], describeRate(weapon)].filter(Boolean).join(", ");

/** Weapons by kind, in the order they come, to choose one from its picture */
function groupWeapons(weapons: Entry[], catalog: Items): PickGroup[] {
  return Object.entries(kinds)
    .map(([key, label]) => ({
      key,
      label,
      picks: weapons
        .filter((weapon) => weapon.kind === key)
        .map<Pick>((weapon) => ({ id: weapon.id, item: catalog.byId.get(weapon.id), name: weapon.name, about: [weapon.caliber ? nameOfCaliber(weapon.caliber) : "", describeFire(weapon)].filter(Boolean), price: weapon.total, words: label, look: weapon.look, mounted: weapon.look ? undefined : sightOf(weapon, catalog) })),
    }))
    .filter((group) => group.picks.length > 0);
}

/** What the weapons tab shows, all from the address: the loadouts start from the same weapon */
function readBuild(weapons: Entry[], params: Record<string, string | undefined>) {
  const style = styles.find(({ value }) => value === params.stile)?.value ?? "recoil";
  const found = [...new Set(weapons.map((weapon) => weapon.kind))];
  const calibers = [...new Set(weapons.map((weapon) => weapon.caliber ?? ""))].filter(Boolean).toSorted((a, b) => nameOfCaliber(a).localeCompare(nameOfCaliber(b), undefined, { numeric: true }));
  const caliber = calibers.find((value) => value === params.calibro) ?? "";
  const kind = params.tipo === ALL ? ALL : (found.find((value) => value === params.tipo) ?? (caliber ? ALL : found.includes("assaultRifle") ? "assaultRifle" : found[0]));
  const fire = params.fuoco === "auto" || params.fuoco === "singolo" ? params.fuoco : "";
  const order = (["recoil", "ergonomics", "rate", "price"] as const).find((value) => value === params.ordine) ?? "best";
  const all = weapons.filter((weapon) => weapon.style === style);
  /** Of any kind, for the window that has the kinds side by side */
  const ofAll = all
    .filter((weapon) => (!caliber || weapon.caliber === caliber) && (!fire || isAuto(weapon) === (fire === "auto")))
    .toSorted((a, b) => orders[order](a) - orders[order](b));
  const shown = ofAll.filter((weapon) => kind === ALL || weapon.kind === kind);
  const chosen = shown.find((weapon) => weapon.id === params.arma) ?? shown[0];
  return { style, found, calibers, caliber, kind, fire, order, ofAll, shown, chosen, parts: { sight: chosen?.id === params.arma ? (params.ottica ?? "") : "", magazine: chosen?.id === params.arma ? (params.caricatore ?? "") : "", count: /^([1-9]|10)$/.test(params.quanti ?? "") ? params.quanti! : "" } satisfies Parts };
}

/** What was picked by hand for a weapon, empty where it is left to us. Count is of all the magazines. */
type Parts = { sight: string; magazine: string; count: string };
const noParts: Parts = { sight: "", magazine: "", count: "" };
/** As they are called in the address */
const partsToParams = (parts: Partial<Parts>) => ({ ...(parts.sight !== undefined && { ottica: parts.sight }), ...(parts.magazine !== undefined && { caricatore: parts.magazine }), ...(parts.count !== undefined && { quanti: parts.count }) });

type Build = ReturnType<typeof readBuild>;

/** A weapon chosen from the window: the list moves to its kind, unless it shows them all */
const pickWeapon = (weapon: Entry | undefined, build: Build) => ({ arma: weapon?.id ?? "", ottica: "", caricatore: "", ...(build.kind !== ALL && { tipo: weapon?.kind ?? "" }) });

/** The same fields in the tab and in the window. Children go after the caliber. */
function Filters({ build, aim, quiet, onChange, children }: { build: Build; aim: KitAim; quiet: KitQuiet; onChange: (next: Record<string, string>) => void; children: ReactNode }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:max-w-3xl sm:grid-cols-3">
      <select aria-label={t("Calibro", "Caliber")} className="field min-w-0" value={build.caliber} onChange={(event) => onChange({ calibro: event.target.value, ...(event.target.value && { tipo: ALL }) })}>
        <option value="">{t("Tutti i calibri", "All calibers")}</option>
        {build.calibers.map((value) => <option key={value} value={value}>{nameOfCaliber(value)}</option>)}
      </select>
      {children}
      <select aria-label={t("Modalità di fuoco", "Fire mode")} className="field min-w-0" value={build.fire} onChange={(event) => onChange({ fuoco: event.target.value })}>
        <option value="">{t("Automatiche o no", "Automatic or not")}</option>
        <option value="auto">{t("Automatica: sì", "Automatic: yes")}</option>
        <option value="singolo">{t("Automatica: no", "Automatic: no")}</option>
      </select>
      <select aria-label={t("Mirino", "Sight")} className="field min-w-0" value={aim} onChange={(event) => onChange({ ottica: "", mirino: event.target.value === "auto" ? "" : event.target.value })}>
        {aims.map((one) => <option key={one.value} value={one.value}>{one.label}</option>)}
      </select>
      <select aria-label={t("Silenziatore", "Suppressor")} className="field min-w-0" value={quiet} onChange={(event) => onChange({ silenziata: event.target.value === "any" ? "" : event.target.value })}>
        {quiets.map((one) => <option key={one.value} value={one.value}>{one.label}</option>)}
      </select>
      <select aria-label={t("Ordine", "Order")} className="field min-w-0" value={build.order} onChange={(event) => onChange({ ordine: event.target.value === "best" ? "" : event.target.value })}>
        <option value="best">{t("Le migliori", "The best")}</option>
        <option value="recoil">{t("Meno rinculo", "Least recoil")}</option>
        <option value="ergonomics">{t("Più ergonomia", "Most ergonomics")}</option>
        <option value="rate">{t("Più cadenza", "Fastest firing")}</option>
        <option value="price">{t("Meno care", "Cheapest")}</option>
      </select>
    </div>
  );
}

/** The sight of a build, for the corner of its picture: that is of the weapon as it is sold */
const sightOf = (weapon: Entry, catalog: Items) => (weapon.sight ? catalog.byId.get(weapon.sight) : undefined);

function WeaponPicker({ build, chosen, aim, quiet, isStale, catalog, onChange, onPick, onClose }: { build: Build; chosen: string; aim: KitAim; quiet: KitQuiet; isStale: boolean; catalog: Items; onChange: (next: Record<string, string>) => void; onPick: (next: Record<string, string>) => void; onClose: () => void }) {
  return (
    <KitPicker
      title={t("Scegli un'arma", "Choose a weapon")}
      search={t("Cerca per nome, calibro o tipo", "Search by name, caliber or kind")}
      groups={groupWeapons(build.ofAll, catalog)}
      chosen={chosen}
      isBusy={isStale}
      filters={
        <Filters build={build} aim={aim} quiet={quiet} onChange={onChange}>
          <select aria-label={t("Come montarla", "How to build it")} className="field min-w-0" value={build.style} onChange={(event) => onChange({ stile: event.target.value })}>
            {styles.map((one) => <option key={one.value} value={one.value}>{one.label}</option>)}
          </select>
        </Filters>
      }
      onPick={(id) => onPick(pickWeapon(build.ofAll.find((weapon) => weapon.id === id), build))}
      onClose={onClose}
    />
  );
}

/** The thing chosen now, with its picture. It opens the window to choose another. */
function PickButton({ label, item, empty = "weapon", name, note, disabled, busy, onOpen }: { label: string; item?: CatalogItem; /** The drawing without an item */ empty?: "weapon" | "gear" | "ammo"; name: string; note?: string; disabled?: boolean; busy?: boolean; onOpen: () => void }) {
  return (
    <button type="button" aria-haspopup="dialog" aria-busy={busy} disabled={disabled} onClick={onOpen} className="pressable flex min-h-16 w-full items-center gap-3 rounded-sm border border-line p-2 text-left hover:bg-raised disabled:opacity-60">
      <span className="grid size-12 shrink-0 place-items-center border border-line" style={{ backgroundColor: tintOf(item) }}>{item ? <Icon item={item} className="size-full min-h-0" /> : <Glyph name={empty} className="size-6 text-muted" />}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm leading-tight text-muted">{label}</span>
        <span className="block truncate leading-tight font-semibold" title={name}>{name}</span>
        {note && <span className="block truncate text-sm leading-tight text-muted">{note}</span>}
      </span>
      <span className="shrink-0 pr-1 text-sm text-brass">{t("Cambia", "Change")}</span>
    </button>
  );
}

/** The magazines by how many rounds they hold */
const magazineSizes = [
  { key: "small", label: t("Fino a 20 colpi", "Up to 20 rounds"), most: 20 },
  { key: "medium", label: t("Da 21 a 40", "21 to 40"), most: 40 },
  { key: "large", label: t("Oltre 40", "Over 40"), most: Infinity },
];
const describeJam = (jam: number) => (jam < 0.1 ? t("Affidabile", "Reliable") : jam < 0.2 ? t("S'inceppa a volte", "Jams at times") : t("S'inceppa spesso", "Jams often"));
const signed = (value: number) => `${value > 0 ? "+" : ""}${format1(value).replace("-", "−")}`;

/** A weapon of the list with the sight and the magazines that were picked for it, and the fields to pick them */
function useParts(listed: Entry | undefined, state: KitState, aim: KitAim, quiet: KitQuiet, catalog: Items, wanted: Parts, onWant: (next: Partial<Parts>) => void) {
  const detail = useKit(listed?.id ?? null, listed?.style ?? "recoil", state, wanted.sight || aim, quiet, wanted.magazine || "auto", wanted.count || "0");
  /** The lists come only here, and are the same for any number of magazines. Without a choice it is the same request. */
  const lists = useKit(listed?.id ?? null, listed?.style ?? "recoil", state, aim, quiet, "auto", "0").data;
  const built = detail.data?.weapon;
  const [entry] = useWeapons(useMemo(() => (built ? [built] : nothing), [built]), catalog);
  const isChanged = wanted.sight !== "" || wanted.magazine !== "" || wanted.count !== "";
  const isBusy = isChanged && (detail.isPending || detail.isPlaceholderData);
  const isRefused = isChanged && !isBusy && (!built || (wanted.sight !== "" && built.sight !== wanted.sight) || (wanted.magazine !== "" && built.magazine !== wanted.magazine));
  const weapon = listed && isChanged && !isRefused && entry ? { ...entry, name: listed.name } : listed;
  const sights = lists?.sights ?? [];
  const magazines = lists?.magazines ?? [];
  const nameOf = (tpl: string) => catalog.byId.get(tpl)?.name ?? "?";
  const [open, setOpen] = useState<"sight" | "magazine" | null>(null);
  const irons = t("Mire di serie", "Iron sights");
  const own = listed?.sight ? catalog.byId.get(listed.sight) : undefined;
  const current = wanted.sight && !isRefused ? catalog.byId.get(wanted.sight) : own;
  const ownMagazine = listed?.magazine ? catalog.byId.get(listed.magazine) : undefined;
  const magazine = wanted.magazine && !isRefused ? catalog.byId.get(wanted.magazine) : ownMagazine;
  const rounds = (count: number) => t(`${count} colpi`, `${count} rounds`);
  const magazineGroups = magazineSizes
    .map<PickGroup>(({ key, label, most }, index) => ({
      key,
      label,
      picks: magazines
        .filter((one) => one.capacity <= most && one.capacity > (magazineSizes[index - 1]?.most ?? 0))
        .toSorted((a, b) => a.capacity - b.capacity || b.ergonomics - a.ergonomics || a.price - b.price)
        .map((one) => ({
          id: one.tpl,
          item: catalog.byId.get(one.tpl),
          name: nameOf(one.tpl),
          about: [t(`Ergonomia ${signed(one.ergonomics)}`, `Ergonomics ${signed(one.ergonomics)}`), t(`Tempo per riempirlo ${signed(one.loading)}%`, `Time to fill it ${signed(one.loading)}%`), describeJam(one.jam)],
          price: one.price,
          badge: rounds(one.capacity),
        })),
    }))
    .filter((group) => group.picks.length > 0);
  const zoomOf = (zoom?: number) => (zoom && zoom > 1 ? `${format1(zoom)}x` : undefined);
  const groups = (Object.keys(sightKinds) as KitSight["kind"][])
    .map<PickGroup>((kind) => ({
      key: kind,
      label: sightKinds[kind],
      picks: sights
        .filter((sight) => sight.kind === kind)
        .toSorted((a, b) => a.zoom - b.zoom || nameOf(a.tpl).localeCompare(nameOf(b.tpl)))
        .map((sight) => ({ id: sight.tpl, item: catalog.byId.get(sight.tpl), name: nameOf(sight.tpl), about: [], price: sight.price, badge: zoomOf(sight.zoom) })),
    }))
    .filter((group) => group.picks.length > 0);
  const field = (
    <div className="grid grid-cols-1 gap-1.5">
      <PickButton label={wanted.sight && !isRefused ? t("Mirino", "Sight") : t("Mirino consigliato", "Recommended sight")} item={current} name={current?.name ?? irons} note={zoomOf(sights.find((sight) => sight.tpl === current?.id)?.zoom)} disabled={!lists && !detail.isError} busy={isBusy} onOpen={() => setOpen("sight")} />
      {magazine && magazines.length > 0 && <PickButton label={wanted.magazine && !isRefused ? t("Caricatore", "Magazine") : t("Caricatore consigliato", "Recommended magazine")} item={magazine} empty="ammo" name={magazine.name} note={weapon && rounds(weapon.capacity)} busy={isBusy} onOpen={() => setOpen("magazine")} />}
      {weapon?.canSwap && <MagazineCount weapon={weapon} wanted={isBusy ? Number(wanted.count) : 0} onChange={(count) => onWant({ count: String(count) })} />}
      {isRefused && <span className="text-sm text-bad">{detail.isError ? explain(detail.error) : t("Quello che hai scelto ora non si può montare insieme: restano i pezzi consigliati.", "What you chose cannot be fitted together now: the recommended parts stay.")}</span>}
      {open === "sight" && (
        <KitPicker
          title={t(`Mirini per ${listed?.name}`, `Sights for ${listed?.name}`)}
          search={t("Cerca un mirino", "Search a sight")}
          groups={groups}
          first={[{ id: "", item: own, name: own?.name ?? irons, about: [t("Consigliato", "Recommended")], price: 0 }]}
          chosen={isRefused ? "" : wanted.sight}
          onPick={(sight) => onWant({ sight })}
          onClose={() => setOpen(null)}
        />
      )}
      {open === "magazine" && (
        <KitPicker
          title={t(`Caricatori per ${listed?.name}`, `Magazines for ${listed?.name}`)}
          search={t("Cerca un caricatore", "Search a magazine")}
          groups={magazineGroups}
          first={[{ id: "", item: ownMagazine, name: ownMagazine?.name ?? "?", about: [t("Consigliato", "Recommended")], price: 0, badge: listed && rounds(listed.capacity) }]}
          chosen={isRefused ? "" : wanted.magazine}
          onPick={(magazine) => onWant({ magazine })}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
  const picked = isRefused ? noParts : wanted;
  // The answer may be about the build before, or about one that was refused
  const isFresh = !detail.isPlaceholderData && !isRefused && built != null;
  const drawing = (isFresh && detail.data?.drawing) || null;
  const { isDrawn, isDrawing } = useDrawn(drawing);
  const look = isFresh ? (built.look ?? (isDrawn ? drawing : null)) : isBusy ? null : listed?.look;
  return { look, isDrawing, weapon, field, isBusy, held: detail.data?.worn?.held, order: { sight: picked.sight || aim, quiet, ...(picked.magazine && { magazine: picked.magazine }), ...(picked.count && { magazines: Number(picked.count) }) } };
}

/** How many magazines in all, with the one in the weapon */
function MagazineCount({ weapon, wanted, onChange }: { weapon: Entry; wanted: number; onChange: (count: number) => void }) {
  const most = weapon.mostMagazines ?? 1;
  const count = Math.min(most, wanted || weapon.spares + 1);
  const step = "btn-quiet grid w-11 shrink-0 place-items-center px-0";
  return (
    <div role="group" aria-label={t("Quanti caricatori", "How many magazines")} className="flex items-center gap-3 rounded-sm border border-line py-2 pr-2 pl-3">
      <span className="min-w-0 flex-1">
        <span className="block leading-tight">{t("Quanti caricatori", "How many magazines")}</span>
        <span className="block text-sm leading-tight text-pretty text-muted">{t(`Uno nell'arma${count > 1 ? `, ${count - 1} di scorta` : ""}: ${count * weapon.capacity} colpi`, `One in the weapon${count > 1 ? `, ${count - 1} spare` : ""}: ${count * weapon.capacity} rounds`)}</span>
        {!wanted && weapon.round && weapon.round.count < count * weapon.capacity && <span className="block text-sm leading-tight text-bad">{t(`In vendita ci sono solo ${weapon.round.count} colpi così.`, `Only ${weapon.round.count} of these rounds are on sale.`)}</span>}
        {count === most && most < 10 && <span className="block text-sm leading-tight text-muted">{t("Non ce ne sono altri in vendita.", "No more of them on sale.")}</span>}
      </span>
      <button type="button" className={step} aria-label={t("Uno in meno", "One less")} disabled={count <= 1} onClick={() => onChange(count - 1)}><Glyph name="minus" /></button>
      <output className="w-6 text-center text-lg font-semibold tabular-nums">{count}</output>
      <button type="button" className={step} aria-label={t("Uno in più", "One more")} disabled={count >= most} onClick={() => onChange(count + 1)}><Glyph name="plus" /></button>
    </div>
  );
}

/** Where the spare magazines go, from the address: in the rig unless told otherwise */
const readCarry = (params: Record<string, string | undefined>) => ({ inRig: params.magtattico !== "no", inBackpack: params.magzaino === "si" });

/** Held is how many go in the rig, nothing without a rig, and undefined while it is not known */
function Carry({ spares, held, takesNone, onChange }: { spares: number; held: number | null | undefined; /** The backpack only takes meds */ takesNone?: boolean; onChange: (next: Record<string, string>) => void }) {
  const { params } = useRoute();
  const { inRig, inBackpack } = readCarry(params);
  if (spares === 0) return null;
  const fit = inRig ? Math.min(held ?? 0, spares) : 0;
  const left = spares - fit;
  const isKnown = !inRig || held !== undefined;
  const canPack = inBackpack && !takesNone;
  const parts = [
    inRig && held === null && t("Ora non indossi un tattico.", "You wear no rig now."),
    fit > 0 && (left === 0 ? t(`Ci ${spares === 1 ? "sta" : "stanno tutti"} nel tattico.`, `${spares === 1 ? "It fits" : "They all fit"} in the rig.`) : t(`${fit} nel tattico.`, `${fit} in the rig.`)),
    left > 0 && (canPack ? t(`${left} nello zaino, se c'è posto.`, `${left} in the backpack, if there is room.`) : t(`${left} ${left === 1 ? "resta" : "restano"} nello stash.`, `${left} ${left === 1 ? "stays" : "stay"} in the stash.`)),
    inBackpack && takesNone && t("Lo zaino medico non prende caricatori.", "The medical backpack takes no magazines."),
  ].filter(Boolean);
  const box = "flex min-h-11 cursor-pointer items-center gap-3";
  return (
    <fieldset className="rounded-sm border border-line px-3 py-1">
      <legend className="sr-only">{t("Dove vanno i caricatori di scorta", "Where the spare magazines go")}</legend>
      <label className={box}><input type="checkbox" className="size-5 accent-brass" checked={inRig} onChange={() => onChange({ magtattico: inRig ? "no" : "" })} />{t("Mags nel tattico", "Mags in the rig")}</label>
      <label className={box}><input type="checkbox" className="size-5 accent-brass" checked={inBackpack} onChange={() => onChange({ magzaino: inBackpack ? "" : "si" })} />{t("Anche nello zaino", "In the backpack too")}</label>
      <p aria-live="polite" className={`min-h-6 pb-1 text-sm text-pretty ${isKnown && left > 0 && !canPack ? "text-bad" : "text-muted"}`}>{isKnown ? parts.join(" ") : t("Guardo se ci stanno…", "Checking whether they fit…")}</p>
    </fieldset>
  );
}

const orders: Record<Order, (weapon: Entry) => number> = {
  best: (weapon) => weapon.score,
  recoil: (weapon) => weapon.recoil,
  ergonomics: (weapon) => -weapon.ergonomics,
  // Those that fire by themselves first: the others are as fast as the finger
  rate: (weapon) => -(isAuto(weapon) ? weapon.rate : weapon.rate / 1e4),
  price: (weapon) => weapon.total,
};

const seconds = (weapon: Entry) => (weapon.shots === 1 ? t("1 colpo", "1 shot") : Number.isFinite(weapon.shots) ? t(`${weapon.shots} colpi in ${decimals.format(weapon.time)} s`, `${weapon.shots} shots in ${decimals.format(weapon.time)} s`) : t("non passa", "does not go through"));

function PartRow({ part, catalog, note, isInner }: { part: KitPart; catalog: Items; note?: string; isInner?: boolean }) {
  const item = catalog.byId.get(part.tpl);
  return (
    <li className={`flex min-h-12 items-center gap-3 py-1 ${isInner ? "pl-6" : ""}`}>
      <span className={`grid shrink-0 place-items-center border border-line ${isInner ? "size-8" : "size-11"}`} style={{ backgroundColor: tintOf(item) }}><Icon item={item} className="size-full min-h-0" /></span>
      <span className="min-w-0 flex-1">
        <span className="block truncate leading-tight" title={item?.name}>{item?.name ?? "?"}{part.count > 1 && <span className="text-muted tabular-nums"> ×{part.count}</span>}</span>
        <span className="block truncate text-sm leading-tight text-muted">{[note, part.seller ?? t("già compreso", "comes with it"), part.state < 100 && t(`usato, ${part.state}%`, `used, ${part.state}%`)].filter(Boolean).join(" · ")}</span>
      </span>
      {part.price > 0 && <span className="shrink-0 text-sm tabular-nums"><Amount value={part.price} /> ₽</span>}
    </li>
  );
}

/** The price in each currency, what is missing, and the button that does it all */
function Checkout({ bills, canChange, equip, onEquip, note, label, onBuy, busy, error }: { bills: { costs: Record<string, number>; total: number }[]; canChange: boolean; equip: boolean; onEquip?: (equip: boolean) => void; note: ReactNode; label: string; onBuy: () => void; busy: boolean; error: unknown }) {
  const stash = useStash();
  const costs = new Map<string, number>();
  for (const bill of bills) for (const [tpl, count] of Object.entries(bill.costs)) costs.set(tpl, (costs.get(tpl) ?? 0) + count);
  const missing = [...costs].filter(([tpl, count]) => stash.data && (stash.data.money[tpl] ?? 0) < count);
  const show = ([tpl, count]: [string, number]) => `${format(count)} ${currencyOf(tpl) ?? ""}`;
  return (
    <div className="grid gap-3 border-t border-line pt-4">
      <p className="flex flex-wrap items-baseline justify-between gap-x-4">
        <span className="text-muted">{t("In tutto", "In all")}</span>
        <strong className="text-xl font-semibold tabular-nums">{[...costs].toSorted((a, b) => b[1] - a[1]).map(show).join(" + ")}</strong>
      </p>
      {onEquip && (
        <Choice<"yes" | "no"> label={t("Dopo l'acquisto", "After buying")} value={equip ? "yes" : "no"} onChange={(value) => onEquip(value === "yes")} options={[{ value: "yes", label: t("Equipaggia", "Equip") }, { value: "no", label: t("Metti nello stash", "Put in the stash") }]} />
      )}
      <Action busy={busy} busyLabel={t("Compro e monto…", "Buying and fitting…")} disabled={!canChange || busy || missing.length > 0} onClick={onBuy}>{label}</Action>
      {missing.length > 0 && <Problem>{t(`Non hai abbastanza soldi: servono ${missing.map(show).join(" + ")}.`, `You don't have enough money: it takes ${missing.map(show).join(" + ")}.`)}</Problem>}
      {error ? <Problem>{explain(error)}</Problem> : null}
      <p className="text-sm text-pretty text-muted">{note}</p>
    </div>
  );
}

function Change({ label, from, to, isGood }: { label: string; from: number; to: number; isGood: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-line py-1.5">
      <dt className="text-muted">{label}</dt>
      <dd className="tabular-nums">{from !== to && <span className="text-muted">{from} → </span>}<strong className={`font-semibold ${from === to ? "" : isGood ? "text-good" : "text-bad"}`}>{to}</strong></dd>
    </div>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return <div className="flex justify-between gap-4 border-b border-line py-1.5"><dt className="text-muted">{label}</dt><dd className="min-w-0 truncate text-right tabular-nums">{children}</dd></div>;
}

function WeaponFacts({ weapon, catalog }: { weapon: Entry; catalog: Items }) {
  const ammo = useAmmo();
  const round = weapon.round && catalog.byId.get(weapon.round.tpl);
  const shot = ammo.data?.rounds.find((one) => one.id === weapon.round?.tpl);
  const modes = describeModes(weapon);
  return (
    <div className="grid gap-4">
      {modes.length > 0 && (
        <div className="grid grid-cols-2 divide-x divide-line border border-line">
          <p className="grid content-center px-3 py-2"><span className="text-sm text-muted">{t("Fuoco", "Fire")}</span><strong className={`leading-tight font-semibold ${isAuto(weapon) ? "text-brass" : ""}`}>{modes[0]}</strong>{modes.length > 1 && <span className="text-sm leading-tight text-muted">{modes.slice(1).join(", ")}</span>}</p>
          <p className="grid content-center px-3 py-2"><span className="text-sm text-muted">{t("Cadenza", "Fire rate")}</span>{isAuto(weapon) ? <strong className="leading-tight font-semibold tabular-nums">{describeRate(weapon)}</strong> : <span className="leading-tight">{weapon.isBolt ? t("Un colpo per volta", "One at a time") : t("Quanto premi tu", "As fast as you pull")}</span>}</p>
        </div>
      )}
      <dl>
        <Change label={t("Rinculo verticale", "Vertical recoil")} from={weapon.stockRecoil} to={weapon.recoil} isGood={weapon.recoil < weapon.stockRecoil} />
        {weapon.recoilBack !== undefined && <Fact label={t("Rinculo orizzontale", "Horizontal recoil")}>{weapon.recoilBack}</Fact>}
        <Change label={t("Ergonomia", "Ergonomics")} from={weapon.stockErgonomics} to={weapon.ergonomics} isGood={weapon.ergonomics > weapon.stockErgonomics} />
        {weapon.weight !== undefined && <Fact label={t("Peso senza colpi", "Weight without rounds")}>{decimals.format(weapon.weight)} kg</Fact>}
        {weapon.range ? <Fact label={t("Distanza efficace", "Effective distance")}>{weapon.range} m</Fact> : null}
        <Fact label={t("Laser o torcia", "Laser or light")}>{weapon.tactical ? catalog.byId.get(weapon.tactical)?.shortName : t("Nessun attacco adatto", "No place for one")}</Fact>
        <Fact label={t("Silenziata", "Suppressed")}>{weapon.isQuiet ? t("Sì", "Yes") : "No"}</Fact>
        {weapon.capacity > 0 && <Fact label={t("Caricatore", "Magazine")}>{t(`${weapon.capacity} colpi`, `${weapon.capacity} rounds`)}{weapon.spares > 0 && t(`, ${weapon.spares} di scorta`, `, ${weapon.spares} spare`)}</Fact>}
        <Fact label={t("Colpi", "Rounds")}>{round ? `${round.shortName} ×${weapon.round!.count}` : t("Nessuno in vendita", "None on sale")}</Fact>
        {shot && <Fact label={t("Danno e penetrazione", "Damage and penetration")}>{shot.pellets > 1 && `${shot.pellets}×`}{shot.damage} · {shot.penetration}</Fact>}
        {weapon.speed ? <Fact label={t("Velocità del colpo", "Muzzle velocity")}>{weapon.speed} m/s</Fact> : null}
        <Fact label={t(`Contro classe ${AGAINST}`, `Against class ${AGAINST}`)}>{seconds(weapon)}</Fact>
      </dl>
    </div>
  );
}

function WeaponParts({ weapon, catalog }: { weapon: Entry; catalog: Items }) {
  const magazine = weapon.magazine && catalog.byId.get(weapon.magazine)?.shortName;
  return (
    <ul className="divide-y divide-line/60">
      <PartRow part={weapon.base} catalog={catalog} />
      {weapon.parts.map((part, index) => <PartRow key={index} part={part} catalog={catalog} isInner />)}
      {weapon.round && <PartRow part={weapon.round} catalog={catalog} note={weapon.spares > 0 ? t(`${weapon.spares} caricatori di scorta (${magazine})`, `${weapon.spares} spare magazines (${magazine})`) : undefined} />}
    </ul>
  );
}

function WeaponDetail({ listed, wanted, onWant, state, aim, quiet, catalog, canChange, hasTitle }: { listed: Entry; wanted: Parts; onWant: (next: Partial<Parts>) => void; state: KitState; aim: KitAim; quiet: KitQuiet; catalog: Items; canChange: boolean; hasTitle: boolean }) {
  const { params } = useRoute();
  const { look, isDrawing, weapon: built, field, isBusy, held, order } = useParts(listed, state, aim, quiet, catalog, wanted, onWant);
  const weapon = built ?? listed;
  const item = catalog.byId.get(weapon.id);
  const act = useAct("kit");
  const [equip, setEquip] = useState(false);
  const buy = () =>
    act.run({ weapon: weapon.id, style: weapon.style, weaponMark: weapon.mark, equip, total: weapon.total, used: state === "used", ...order, ...readCarry(params) }, () =>
      toast(equip ? t(`${weapon.name} comprata, montata e in mano.`, `${weapon.name} bought, fitted and in hand.`) : t(`${weapon.name} comprata e montata: è nello stash.`, `${weapon.name} bought and fitted: it is in the stash.`)),
    );
  return (
    <div className="grid grid-cols-1 gap-4">
      {hasTitle && <h2 className="text-lg leading-tight font-semibold text-balance">{item?.name}</h2>}
      <Portrait key={look} item={item} look={look} mounted={look ? undefined : sightOf(weapon, catalog)} isDrawing={isDrawing} className="enter-fade h-28" />
      {field}
      <div aria-busy={isBusy} className={`transition-opacity duration-150 ${isBusy ? "opacity-50" : ""}`}><WeaponFacts weapon={weapon} catalog={catalog} /></div>
      <details className="group">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 font-semibold hover:text-brass"><Glyph name="down" className="size-4 transition-[rotate] duration-150 group-open:rotate-180" />{t(`Tutti i pezzi (${weapon.parts.length + 1})`, `All the parts (${weapon.parts.length + 1})`)}</summary>
        <WeaponParts weapon={weapon} catalog={catalog} />
      </details>
      {equip && <Carry spares={weapon.spares} held={isBusy ? undefined : held} onChange={(next) => go("kits", { ...(params as Record<string, string>), ...next }, true)} />}
      <Checkout
        bills={[weapon]}
        canChange={canChange && !isBusy}
        equip={equip}
        onEquip={setEquip}
        label={equip ? t("Compra ed equipaggia", "Buy and equip") : t("Compra e monta", "Buy and fit")}
        onBuy={buy}
        busy={act.isPending}
        error={act.error}
        note={equip
          ? t("L'arma che hai ora va nello stash. I colpi sfusi finiscono nel tattico, nelle tasche o nello zaino.", "The weapon you carry now goes to the stash. Loose rounds go in the rig, the pockets or the backpack.")
          : t("Arriva montata, con il caricatore pieno. I pezzi di serie avanzati restano nello stash.", "It comes fitted, with a full magazine. Leftover stock parts stay in the stash.")}
      />
    </div>
  );
}

function WeaponRow({ weapon, catalog, place, isChosen, onChoose }: { weapon: Entry; catalog: Items; place: number; isChosen: boolean; onChoose: () => void }) {
  const item = catalog.byId.get(weapon.id);
  const round = weapon.round && catalog.byId.get(weapon.round.tpl)?.shortName;
  return (
    <li data-key={weapon.id} className="bg-ground">
      <button type="button" aria-pressed={isChosen} onClick={onChoose} className="grid w-full grid-cols-[1.5rem_5.5rem_minmax(0,1fr)_auto] items-center gap-3 border-l-2 border-transparent py-2.5 pr-2 pl-2 text-left transition-colors duration-150 hover:bg-raised/60 aria-pressed:border-brass aria-pressed:bg-raised @min-[44rem]:grid-cols-[1.5rem_7rem_minmax(0,1.3fr)_4.5rem_4.5rem_minmax(0,1fr)_6rem]">
        <span className="text-right text-sm text-muted tabular-nums">{place}</span>
        <Portrait item={item} look={weapon.look} mounted={weapon.look ? undefined : sightOf(weapon, catalog)} className="h-12" />
        <span className="min-w-0">
          <span className="block truncate text-lg leading-tight font-semibold">{weapon.name}</span>
          <span className="block truncate text-sm text-muted">{[weapon.caliber && nameOfCaliber(weapon.caliber), round].filter(Boolean).join(" · ")}</span>
          <span className="block truncate text-sm text-muted">{describeFire(weapon)}</span>
          <span className="block truncate text-sm text-muted @min-[44rem]:hidden">{t(`rinc. ${weapon.recoil}, ergon. ${weapon.ergonomics}`, `recoil ${weapon.recoil}, ergon. ${weapon.ergonomics}`)}</span>
        </span>
        <span className="hidden text-center @min-[44rem]:block"><strong className="block text-lg leading-tight font-semibold tabular-nums">{weapon.recoil}</strong><span className="text-xs text-muted">{t("rinculo", "recoil")}</span></span>
        <span className="hidden text-center @min-[44rem]:block"><strong className="block text-lg leading-tight font-semibold tabular-nums">{weapon.ergonomics}</strong><span className="text-xs text-muted">{t("ergon.", "ergon.")}</span></span>
        <span className="hidden min-w-0 truncate text-sm @min-[44rem]:block">{seconds(weapon)}</span>
        <span className="text-right font-semibold tabular-nums"><Amount value={weapon.total} short /> ₽</span>
      </button>
    </li>
  );
}

function Weapons({ weapons, isStale, state, aim, quiet, catalog, canChange }: { weapons: Entry[]; isStale: boolean; state: KitState; aim: KitAim; quiet: KitQuiet; catalog: Items; canChange: boolean }) {
  const { params } = useRoute();
  const isWide = useIsWide();
  const [isPicking, setIsPicking] = useState(false);
  /** On a phone the detail is a sheet: closing it must not forget the weapon */
  const [isOpen, setIsOpen] = useState(false);
  const list = useListMotion<HTMLUListElement>();
  const build = readBuild(weapons, params);
  const { style, found, caliber, kind, shown, chosen, parts } = build;
  const change = (next: Record<string, string>) => go("kits", { ...(params as Record<string, string>), ...next }, true);
  const want = (next: Partial<Parts>) => change({ arma: chosen?.id ?? "", ...partsToParams(next) });
  return (
    <div className="grid grid-cols-1 items-start gap-x-8 gap-y-4 lg:grid-cols-[minmax(0,1fr)_23rem]">
      <div className="grid min-w-0 grid-cols-1 gap-4">
        <div className="flex flex-wrap items-end gap-x-8 gap-y-4">
          <Choice<KitStyle> label={t("Come montarla", "How to build it")} value={style} options={styles} onChange={(value) => change({ stile: value })} />
          <button type="button" aria-haspopup="dialog" className="btn-quiet flex items-center gap-2" onClick={() => setIsPicking(true)}><Glyph name="search" className="size-5" />{t("Scegli dalle immagini", "Choose from pictures")}</button>
        </div>
        <Filters build={build} aim={aim} quiet={quiet} onChange={change}>
          <select aria-label={t("Tipo di arma", "Kind of weapon")} className="field min-w-0" value={kind} onChange={(event) => change({ tipo: event.target.value, ...(event.target.value !== ALL && !weapons.some((weapon) => weapon.kind === event.target.value && weapon.caliber === caliber) && { calibro: "" }) })}>
            <option value={ALL}>{t("Tutti i tipi", "All kinds")}</option>
            {Object.keys(kinds).filter((value) => found.includes(value)).map((value) => <option key={value} value={value}>{kinds[value]}</option>)}
          </select>
        </Filters>
        {shown.length === 0 && <Notice icon="weapon">{t("Nessuna arma con questi filtri.", "No weapon with these filters.")}</Notice>}
        <div className="@container"><ul ref={list} className="relative divide-y divide-line border-y border-line">
          {shown.map((weapon, index) => <WeaponRow key={weapon.id} weapon={weapon} catalog={catalog} place={index + 1} isChosen={weapon === chosen} onChoose={() => { change({ arma: weapon.id, ...(weapon !== chosen && { ottica: "", caricatore: "" }) }); setIsOpen(true); }} />)}
        </ul></div>
      </div>
      {isWide && chosen && (
        <aside aria-label={chosen.name} className="sticky top-20 max-h-[calc(100dvh-6rem)] overflow-y-auto border border-line bg-panel p-4 [scrollbar-width:thin]">
          <div key={`${chosen.id}/${style}/${aim}/${quiet}`} className="enter-fade"><WeaponDetail listed={chosen} wanted={parts} onWant={want} state={state} aim={aim} quiet={quiet} catalog={catalog} canChange={canChange} hasTitle /></div>
        </aside>
      )}
      {isPicking && <WeaponPicker build={build} chosen={chosen?.id ?? ""} aim={aim} quiet={quiet} isStale={isStale} catalog={catalog} onChange={change} onPick={(next) => { change(next); setIsOpen(true); }} onClose={() => setIsPicking(false)} />}
      {!isWide && isOpen && !isPicking && chosen && <Sheet title={catalog.byId.get(chosen.id)?.name ?? "?"} onClose={() => setIsOpen(false)}>{() => <WeaponDetail key={`${style}/${aim}/${quiet}`} listed={chosen} wanted={parts} onWant={want} state={state} aim={aim} quiet={quiet} catalog={catalog} canChange={canChange} hasTitle={false} />}</Sheet>}
    </div>
  );
}

const NO_BAG = "nessuno";
const roomOf = (bag: KitBackpack) => bag.grids.reduce((sum, [width, height]) => sum + width * height, 0);
/** What matters for a weapon or an armour, that must go in whole */
const describeBlock = (bag: KitBackpack) => bag.grids.toSorted((a, b) => b[0] * b[1] - a[0] * a[1])[0]?.join("×") ?? "0";
const percent = (value: number) => `${format1(value).replace("-", "−")}%`;
const cells = (count: number) => t(`${count} caselle`, `${count} cells`);
const sizes = [
  { key: "large", label: t("Grandi, da 35 caselle", "Large, from 35 cells"), least: 35 },
  { key: "medium", label: t("Medi, da 20 a 34", "Medium, 20 to 34"), least: 20 },
  { key: "small", label: t("Piccoli, sotto 20", "Small, under 20"), least: 0 },
  { key: "limited", label: t("Solo per medicinali", "Only for meds"), least: 0 },
];
const sizeOf = (bag: KitBackpack) => (bag.isLimited ? "limited" : sizes.find(({ least }) => roomOf(bag) >= least)!.key);
const bagOrders = {
  room: { label: t("Più spazio", "Most room"), of: (bag: KitBackpack) => -roomOf(bag) },
  ergonomics: { label: t("Più ergonomia", "Most ergonomics"), of: (bag: KitBackpack) => -bag.ergonomics },
  speed: { label: t("Più velocità", "Most speed"), of: (bag: KitBackpack) => -bag.speed },
  weight: { label: t("Meno peso", "Least weight"), of: (bag: KitBackpack) => bag.weight },
  price: { label: t("Meno cari", "Cheapest"), of: (bag: KitBackpack) => bag.total },
};
type BagOrder = keyof typeof bagOrders;

/** All the backpacks on sale by size, in the order that matters now */
function BagPicker({ bags, own, chosen, catalog, onPick, onClose }: { bags: KitBackpack[]; own?: KitBackpack | null; chosen: string; catalog: Items; onPick: (id: string) => void; onClose: () => void }) {
  const [order, setOrder] = useState<BagOrder>("room");
  const [least, setLeast] = useState(0);
  const toPick = (bag: KitBackpack, id: string, isOwn = false): Pick => {
    const item = catalog.byId.get(bag.base.tpl);
    return {
      id,
      item,
      name: item?.name ?? "?",
      about: [
        ...(isOwn ? [t("Consigliato", "Recommended")] : []),
        t(`Blocco più grande ${describeBlock(bag)}`, `Largest block ${describeBlock(bag)}`),
        t(`Ergonomia ${percent(bag.ergonomics)}`, `Ergonomics ${percent(bag.ergonomics)}`),
        t(`Velocità ${percent(bag.speed)}`, `Speed ${percent(bag.speed)}`),
        `${decimals.format(bag.weight)} kg`,
      ],
      price: bag.total,
      badge: cells(roomOf(bag)),
    };
  };
  const sorted = bags.filter((bag) => bag.ergonomics >= least || least === 0).toSorted((a, b) => bagOrders[order].of(a) - bagOrders[order].of(b) || roomOf(b) - roomOf(a) || a.total - b.total);
  const groups = sizes
    .map<PickGroup>(({ key, label }) => ({ key, label, picks: sorted.filter((bag) => sizeOf(bag) === key).map((bag) => toPick(bag, bag.base.tpl)) }))
    .filter((group) => group.picks.length > 0);
  return (
    <KitPicker
      title={t("Scegli lo zaino", "Choose the backpack")}
      search={t("Cerca uno zaino", "Search a backpack")}
      groups={groups}
      first={[...(own ? [toPick(own, "", true)] : []), { id: NO_BAG, name: t("Nessuno", "None"), about: [t("Resta quello che indossi", "What you wear stays")], price: 0 }]}
      chosen={chosen}
      filters={
        <div className="grid grid-cols-2 gap-3 sm:max-w-3xl sm:grid-cols-3">
          <select aria-label={t("Ordine", "Order")} className="field min-w-0" value={order} onChange={(event) => setOrder(event.target.value as BagOrder)}>
            {Object.entries(bagOrders).map(([value, { label }]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <select aria-label={t("Ergonomia persa", "Ergonomics lost")} className="field min-w-0" value={least} onChange={(event) => setLeast(Number(event.target.value))}>
            <option value={0}>{t("Ogni ergonomia", "Any ergonomics")}</option>
            {[-1, -2, -3, -4].map((value) => <option key={value} value={value}>{t(`Fino a ${percent(value)}`, `Down to ${percent(value)}`)}</option>)}
          </select>
        </div>
      }
      onPick={onPick}
      onClose={onClose}
    />
  );
}

function BagFacts({ bag }: { bag: KitBackpack }) {
  const facts = [
    [t("Spazio", "Room"), cells(roomOf(bag))],
    [t("Blocco più grande", "Largest block"), describeBlock(bag)],
    [t("Ergonomia", "Ergonomics"), percent(bag.ergonomics)],
    [t("Velocità", "Speed"), percent(bag.speed)],
    [t("Girarsi", "Turning"), percent(bag.turning)],
    [t("Peso", "Weight"), `${decimals.format(bag.weight)} kg`],
  ];
  return (
    <dl className="grid grid-cols-2 gap-px border border-line bg-line sm:grid-cols-3">
      {facts.map(([label, value]) => <div key={label} className="bg-ground px-3 py-2"><dt className="text-sm leading-tight text-muted">{label}</dt><dd className="leading-tight font-semibold tabular-nums">{value}</dd></div>)}
    </dl>
  );
}

/** Where the weapon of a loadout comes from: the build of the other tab, our advice, or nowhere */
type From = "mia" | "consigliata" | "nessuna";
const froms: { value: From; label: string }[] = [{ value: "mia", label: t("La tua build", "Your build") }, { value: "consigliata", label: t("Consigliata", "Recommended") }, { value: "nessuna", label: t("Nessuna", "None") }];
/** What tells that the weapons tab was used */
const touched = ["arma", "stile", "tipo", "calibro", "fuoco", "mirino", "silenziata"];

function Loadout({ set: plain, bags, weapons, isStale, state, aim, quiet, from, catalog, canChange }: { set: KitSet; bags?: KitBackpack[]; weapons: Entry[]; isStale: boolean; state: KitState; aim: KitAim; quiet: KitQuiet; from: From; catalog: Items; canChange: boolean }) {
  const rule = sets[plain.key];
  const act = useAct("kit");
  const { params } = useRoute();
  /** What the weapon came from when the window was opened, to go back to it if none is chosen */
  const [picking, setPicking] = useState<From | null>(null);
  const mine = readBuild(weapons, params);
  const choices = weapons.filter((weapon) => weapon.style === rule.style).toSorted((a, b) => (rule.style === "cheap" ? a.score * a.total - b.score * b.total : a.score - b.score));
  const best = choices.find((weapon) => weapon.kind === rule.kind) ?? choices[0];
  const listed = from === "nessuna" ? undefined : from === "mia" ? mine.chosen : best;
  // For the recommended weapon the sight is only for here: the build of the other tab stays as it was
  const [other, setOther] = useState(noParts);
  const change = (next: Record<string, string>) => go("kits", { ...(params as Record<string, string>), ...next }, true);
  const { look, isDrawing, weapon, field, isBusy: isBuilding, order } = useParts(listed, state, aim, quiet, catalog, from === "mia" ? mine.parts : other, (next) => (from === "mia" ? change({ arma: listed?.id ?? "", ...partsToParams(next) }) : setOther({ ...other, ...next })));
  const carry = readCarry(params);
  const isCarrying = carry.inRig && weapon !== undefined && weapon.canSwap !== undefined && weapon.spares > 0;
  /** The rig has to be one with enough room */
  const room = useKitSet(isCarrying, state, plain.key, weapon?.magazine ?? "", weapon?.spares ?? 0);
  const isFitting = isCarrying && (room.isPending || room.isPlaceholderData);
  const set = (isCarrying && room.data?.set) || plain;
  const isBusy = isBuilding || isFitting;
  const [isPacking, setIsPacking] = useState(false);
  const wantedBag = params.zaino ?? "";
  const pickedBag = bags?.find((one) => one.base.tpl === wantedBag);
  const bag = !bags || wantedBag === NO_BAG ? undefined : (pickedBag ?? set.backpack ?? undefined);
  const bagItem = bag && catalog.byId.get(bag.base.tpl);
  const bills = [set, bag, weapon].filter((bill) => bill !== undefined);
  const buy = () =>
    act.run(
      { set: set.key, setMark: set.mark, ...(weapon && { weapon: weapon.id, style: weapon.style, weaponMark: weapon.mark, ...order, ...carry }), ...(bag && { backpack: pickedBag ? pickedBag.base.tpl : "auto", backpackMark: bag.mark }), used: state === "used", equip: true, total: bills.reduce((sum, bill) => sum + bill.total, 0) },
      () => toast(t(`Completo "${rule.name}" comprato e addosso.`, `"${rule.name}" bought and worn.`)),
    );
  return (
    <div className="grid grid-cols-1 items-start gap-x-10 gap-y-6 lg:grid-cols-[minmax(0,1fr)_23rem]">
      <div className="grid min-w-0 grid-cols-1 gap-6">
        <header>
          <h2 className="text-xl font-semibold">{rule.name}</h2>
          <p className="max-w-[60ch] text-pretty text-muted">{rule.about}</p>
        </header>
        {bags && (
          <section className="grid grid-cols-1 gap-2">
            <h3 className="font-semibold">{t("Zaino", "Backpack")}</h3>
            <PickButton
              label={bag ? (pickedBag ? t("Scelto da te", "Your choice") : t("Consigliato", "Recommended")) : t("Resta quello che indossi", "What you wear stays")}
              item={bagItem}
              empty="gear"
              name={bagItem?.name ?? t("Nessuno", "None")}
              note={bag && [`${format(Math.round(bag.total))} ₽`, bag.base.seller, bag.base.state < 100 && t(`usato, ${bag.base.state}%`, `used, ${bag.base.state}%`)].filter(Boolean).join(" · ")}
              onOpen={() => setIsPacking(true)}
            />
            {wantedBag && wantedBag !== NO_BAG && !pickedBag && <p className="text-sm text-bad">{t("Lo zaino che avevi scelto ora non è in vendita per te: resta quello consigliato.", "The backpack you chose is not on sale for you now: the recommended one stays.")}</p>}
            {bag && <BagFacts bag={bag} />}
            {bag?.isLimited && <p className="text-sm text-muted">{t("Attenzione: dentro ci stanno solo medicinali.", "Mind that it only takes meds.")}</p>}
            {isPacking && <BagPicker bags={bags} own={set.backpack} chosen={pickedBag || wantedBag === NO_BAG ? wantedBag : ""} catalog={catalog} onPick={(id) => change({ zaino: id })} onClose={() => setIsPacking(false)} />}
          </section>
        )}
        <section>
          <h3 className="mb-1 font-semibold">{t("Addosso", "Worn")}</h3>
          <ul className="divide-y divide-line/60 border-y border-line">
            {set.pieces.map((piece) => (
              <li key={piece.slot}>
                <ul>
                  <PartRow part={piece.base} catalog={catalog} note={[slots[piece.slot], piece.class > 0 && t(`classe ${piece.class}`, `class ${piece.class}`)].filter(Boolean).join(", ")} />
                  {piece.parts.map((part, index) => <PartRow key={index} part={part} catalog={catalog} isInner />)}
                </ul>
              </li>
            ))}
          </ul>
        </section>
        {set.supplies.length > 0 && (
          <section>
            <h3 className="mb-1 font-semibold">{t("In tasca", "Carried")}</h3>
            <ul className="divide-y divide-line/60 border-y border-line">{set.supplies.map((part) => <PartRow key={part.tpl} part={part} catalog={catalog} />)}</ul>
          </section>
        )}
      </div>
      <aside className="grid min-w-0 grid-cols-1 gap-4 border border-line bg-panel p-4 lg:sticky lg:top-20">
        <Choice<From> label={t("Arma", "Weapon")} value={from} options={froms} onChange={(value) => change({ con: value })} />
        {weapon && (
          <>
            <PickButton label={kinds[weapon.kind] ?? ""} item={catalog.byId.get(weapon.id)} name={weapon.name} note={[from === "mia" && styles.find(({ value }) => value === weapon.style)?.label, describeFire(weapon)].filter(Boolean).join(" · ")} onOpen={() => { setPicking(from); change({ con: "mia" }); }} />
            <Portrait key={look} item={catalog.byId.get(weapon.id)} look={look} mounted={look ? undefined : sightOf(weapon, catalog)} isDrawing={isDrawing} className="enter-fade h-24" />
            {field}
            <Carry spares={weapon.spares} held={isFitting || isBuilding ? undefined : room.data?.held} takesNone={bag?.isLimited} onChange={change} />
            <div aria-busy={isBuilding} className={`transition-opacity duration-150 ${isBuilding ? "opacity-50" : ""}`}><WeaponFacts weapon={weapon} catalog={catalog} /></div>
          </>
        )}
        {from === "mia" && !weapon && <p className="text-pretty text-muted">{t("Con i filtri della scheda Armi non resta nessuna arma.", "The filters of the Weapons tab leave no weapon.")}</p>}
        {picking && (
          <WeaponPicker
            build={mine}
            chosen={picking === "mia" ? (mine.chosen?.id ?? "") : (best?.id ?? "")}
            aim={aim}
            quiet={quiet}
            isStale={isStale}
            catalog={catalog}
            onChange={change}
            onPick={(next) => { change(next); setPicking("mia"); }}
            onClose={() => { if (picking !== "mia") change({ con: picking }); setPicking(null); }}
          />
        )}
        <Checkout
          bills={bills}
          canChange={canChange && !isBusy && (from !== "mia" || weapon !== undefined)}
          equip
          label={t("Compra ed equipaggia", "Buy and equip")}
          onBuy={buy}
          busy={act.isPending}
          error={act.error ?? (isCarrying ? room.error : null)}
          note={t("Quello che indossi ora va nello stash così com'è, con quello che c'è dentro. Contenitore sicuro, tasche e arma bianca restano al loro posto.", "What you wear now goes to the stash as it is, with what is in it. Secure container, pockets and melee weapon stay where they are.")}
        />
      </aside>
    </div>
  );
}

export function KitsView({ catalog, canChange }: { catalog: Items; canChange: boolean }) {
  const { params } = useRoute();
  const isLoadouts = params.vista === "completi";
  const state: KitState = params.stato === "usato" ? "used" : "new";
  const from: From = froms.find(({ value }) => value === params.con)?.value ?? (touched.some((name) => params[name]) ? "mia" : "consigliata");
  const isMine = !isLoadouts || from === "mia";
  const aim = (isMine && aims.find(({ value }) => value === params.mirino)?.value) || "auto";
  const quiet = (isMine && quiets.find(({ value }) => value === params.silenziata)?.value) || "any";
  const kits = useKits(state, aim, quiet);
  const weapons = useWeapons(kits.data?.weapons ?? nothing, catalog);
  const isStale = kits.isPlaceholderData;
  const change = (next: Record<string, string>) => go("kits", { ...(params as Record<string, string>), ...next }, true);
  if (kits.isPending) return <div className="mx-auto max-w-3xl"><Bones label={t("Provo tutte le combinazioni di pezzi…", "Trying all the combinations of parts…")} /></div>;
  if (!kits.data) return <Notice tone="bad">{explain(kits.error)}</Notice>;

  const set = kits.data.sets.find((one) => one.key === params.completo) ?? kits.data.sets[0];
  return (
    <div className="mx-auto grid max-w-3xl grid-cols-1 gap-5 lg:max-w-[84rem]">
      <header className="grid gap-3">
        <h1 className="text-2xl font-semibold">Kits</h1>
        <p className="max-w-[72ch] text-pretty text-muted">
          {t("Le combinazioni migliori con i numeri del tuo SPT e con quello che i trader e il flea ti vendono in questo momento. Le compri e le monti con un clic.", "The best combinations from your SPT's numbers and from what the traders and the flea sell you right now. Buy and fit them in one click.")}
          {kits.data.notSold > 0 && ` ${t(`${kits.data.notSold} armi mancano perché ora non puoi comprarle${quiet === "any" ? "" : " montate così"}.`, `${kits.data.notSold} weapons are missing because you cannot buy them${quiet === "any" ? "" : " built this way"} now.`)}`}
        </p>
        <div className="flex flex-wrap gap-x-8 gap-y-4">
          <Choice<"armi" | "completi"> label={t("Cosa ti serve", "What you need")} value={isLoadouts ? "completi" : "armi"} options={[{ value: "armi", label: t("Armi", "Weapons") }, { value: "completi", label: t("Equipaggiamento completo", "Full loadout") }]} onChange={(value) => change({ vista: value === "armi" ? "" : value })} />
          <Choice<KitState> label={t("Condizioni", "Condition")} value={state} options={states} onChange={(value) => change({ stato: value === "used" ? "usato" : "" })} />
        </div>
        <p className="-mt-1 text-sm text-pretty text-muted">{state === "new" ? t("Tutto alla durabilità massima, come appena uscito di fabbrica.", "Everything at full durability, fresh from the factory.") : t("Anche armi, piastre e medicinali usati, se hanno almeno l'85% della durabilità di uno nuovo.", "Used weapons, plates and meds too, if they have at least 85% of the durability of a new one.")}</p>
      </header>
      <div aria-busy={isStale} className={`grid grid-cols-1 gap-5 transition-opacity duration-150 ${isStale ? "opacity-50 delay-100" : ""}`}>
      {isLoadouts ? (
        set ? (
          <>
            <ul className="grid grid-cols-2 gap-2 lg:grid-cols-4">
              {kits.data.sets.map((one) => (
                <li key={one.key}>
                  <button type="button" aria-pressed={one === set} className="pressable grid h-full min-h-16 w-full content-center gap-0.5 rounded-sm border border-line px-4 py-3 text-left hover:bg-raised aria-pressed:border-brass aria-pressed:bg-raised" onClick={() => change({ completo: one.key })}>
                    <span className="leading-tight font-semibold">{sets[one.key].name}</span>
                    <span className="text-sm leading-tight text-muted tabular-nums"><Amount value={one.total + (one.backpack?.total ?? 0)} /> ₽ {t("senza arma", "without weapon")}</span>
                  </button>
                </li>
              ))}
            </ul>
            <div key={set.key} className="enter-fade"><Loadout set={set} bags={kits.data.backpacks} weapons={weapons} isStale={isStale} state={state} aim={aim} quiet={quiet} from={from} catalog={catalog} canChange={canChange && !isStale} /></div>
          </>
        ) : <Notice icon="gear">{t("Ora non c'è niente in vendita per te.", "Nothing is on sale for you now.")}</Notice>
      ) : weapons.length > 0 || aim !== "auto" || quiet !== "any" ? (
        <Weapons weapons={weapons} isStale={isStale} state={state} aim={aim} quiet={quiet} catalog={catalog} canChange={canChange && !isStale} />
      ) : (
        <Notice icon="weapon">{t("I trader che hai sbloccato non ti vendono nessuna arma. Sblocca Prapor, Skier o Mechanic, o arriva al livello del flea.", "The traders you have unlocked sell you no weapons. Unlock Prapor, Skier or Mechanic, or reach the flea level.")}</Notice>
      )}
      </div>
      <p className="max-w-[72ch] text-sm text-pretty text-muted">
        {t(`L'ordine "Le migliori" è una nostra stima: tempo per uccidere al petto contro una corazza di classe ${AGAINST}, corretto con rinculo ed ergonomia.`, `"The best" order is our estimate: time to kill in the chest against class ${AGAINST} armour, adjusted for recoil and ergonomics.`)}
      </p>
    </div>
  );
}
