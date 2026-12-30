import { useEffect, useRef } from "react";
import type { StashItem } from "../shared/types.ts";
import { explain, type Items, reason, useAct, useOptions } from "./api.ts";
import type { Carry } from "./carry.tsx";
import { Grid } from "./Grid.tsx";
import { Glyph } from "./icons.tsx";
import { type Children, ItemMarks, ROUNDS, SlotShape, useItemMouse } from "./ItemMarks.tsx";
import { Bones, describeCondition, format, Icon, Notice, Problem, tintOf, toast } from "./ui.tsx";
import { t } from "./lang.ts";

/** A slot the player is choosing something for */
export type Picking = { parentId: string; slot: string };

const names: Record<string, string> = {
  earpiece: t("Cuffie", "Headset"),
  headwear: t("Testa", "Head"),
  facecover: t("Volto", "Face"),
  armband: t("Fascia", "Armband"),
  armorvest: t("Armatura", "Body armor"),
  eyewear: t("Occhi", "Eyes"),
  firstprimaryweapon: t("A tracolla", "On sling"),
  secondprimaryweapon: t("Sulla schiena", "On back"),
  holster: t("Fondina", "Holster"),
  scabbard: t("Fodero", "Sheath"),
  tacticalvest: t("Gilet tattico", "Tactical rig"),
  pockets: t("Tasche", "Pockets"),
  backpack: t("Zaino", "Backpack"),
  securedcontainer: t("Contenitore sicuro", "Secure container"),
  specialslot: t("Slot speciale", "Special slot"),
  front_plate: t("Piastra davanti", "Front plate"),
  back_plate: t("Piastra dietro", "Back plate"),
  left_side_plate: t("Piastra sinistra", "Left plate"),
  right_side_plate: t("Piastra destra", "Right plate"),
  soft_armor_front: t("Petto", "Chest"),
  soft_armor_back: t("Schiena", "Back"),
  soft_armor_left: t("Fianco sinistro", "Left side"),
  soft_armor_right: t("Fianco destro", "Right side"),
  collar: t("Collo", "Neck"),
  groin: t("Inguine", "Groin"),
  groin_back: t("Bacino", "Lower back"),
  shoulder_l: t("Spalla sinistra", "Left shoulder"),
  shoulder_r: t("Spalla destra", "Right shoulder"),
  helmet_top: t("Sommità", "Top"),
  helmet_back: t("Nuca", "Nape"),
  helmet_ears: t("Orecchie", "Ears"),
  helmet_eyes: t("Occhi", "Eyes"),
  helmet_jaw: t("Mascella", "Jaw"),
  mod_scope: t("Ottica", "Scope"),
  mod_muzzle: t("Volata", "Muzzle"),
  mod_mount: t("Supporto", "Mount"),
  mod_foregrip: t("Impugnatura davanti", "Foregrip"),
  mod_tactical: t("Torcia o laser", "Light or laser"),
  mod_flashlight: t("Torcia", "Flashlight"),
  mod_stock: t("Calcio", "Stock"),
  mod_stock_axis: t("Calcio", "Stock"),
  mod_stock_akms: t("Calcio", "Stock"),
  mod_sight_front: t("Mirino", "Front sight"),
  mod_sight_rear: t("Tacca di mira", "Rear sight"),
  mod_magazine: t("Caricatore", "Magazine"),
  mod_pistol_grip: t("Impugnatura", "Pistol grip"),
  mod_pistol_grip_akms: t("Impugnatura", "Pistol grip"),
  mod_pistolgrip: t("Impugnatura", "Pistol grip"),
  mod_barrel: t("Canna", "Barrel"),
  mod_reciever: t("Castello", "Receiver"),
  mod_handguard: t("Paramano", "Handguard"),
  mod_gas_block: t("Presa del gas", "Gas block"),
  mod_charge: t("Leva di armamento", "Charging handle"),
  mod_bipod: t("Bipiede", "Bipod"),
  mod_launcher: t("Lanciagranate", "Launcher"),
  mod_nvg: t("Visore", "Night vision"),
  mod_equipment: t("Accessorio", "Accessory"),
  mod_trigger: t("Grilletto", "Trigger"),
  mod_hammer: t("Cane", "Hammer"),
  mod_catch: t("Fermo del carrello", "Slide catch"),
  patron_in_weapon: t("Colpo in canna", "Chamber"),
  camora: t("Camera", "Chamber"),
  [ROUNDS]: t("Colpi", "Rounds"),
};

/** Slots of the same kind are numbered in the data: mod_mount_001, SpecialSlot2 */
export function slotName(slot: string) {
  const plain = slot.toLowerCase();
  const kind = plain.replace(/_?\d+$/, "");
  return names[plain] ?? names[kind] ?? kind.replace(/^mod_/, "").replaceAll("_", " ").replace(/^./, (letter) => letter.toUpperCase());
}

const HEADER = "flex h-6 w-full shrink-0 items-center gap-1 border-b border-line bg-raised pr-1 pl-1.5 text-left text-xs font-semibold uppercase";

/** One slot of the character or of an item: shows what is in it, and takes what is dropped on it. Its title chooses something else, as in the game. */
export function SlotBox(props: {
  parentId: string;
  slot: string;
  item?: StashItem;
  /** Without it the weapon does not work */
  isNeeded?: boolean;
  /** Part of the item, like soft armour: it can be looked at only */
  isBuiltIn?: boolean;
  children: Children;
  catalog: Items;
  carry: Carry;
  canChange: boolean;
  className?: string;
  onOpen: (item: StashItem) => void;
  onPick: (picking: Picking) => void;
}) {
  const { parentId, slot, item, isNeeded, isBuiltIn, catalog, carry, canChange, className = "h-24", onOpen, onPick } = props;
  const box = useRef<HTMLDivElement>(null);
  const mouse = useItemMouse(carry, canChange && !isBuiltIn, onOpen);
  useEffect(() => (isBuiltIn ? undefined : carry.registerSlot(box.current!, { parentId, slot, item })));

  const entry = item && catalog.byId.get(item.tpl);
  const label = slotName(slot);
  const target = carry.target?.grid === box.current ? carry.target : null;
  const isCarried = item !== undefined && carry.carried?.item.id === item.id;
  const isFit = carry.carried !== null && !isBuiltIn && carry.fits?.some((fit) => fit.parent === parentId && fit.slot === slot);
  const isIdle = carry.carried !== null && !isFit;
  const isMissing = isNeeded && !item;
  const look = target
    ? target.kind === "blocked" ? "border-bad bg-bad/20" : "border-good bg-good/25"
    : isFit ? "border-good/70 bg-good/10" : isMissing ? "border-bad/70" : "border-line";

  const title = <span className={`min-w-0 flex-1 truncate ${isMissing ? "text-bad" : ""}`}>{label}</span>;
  return (
    <div
      ref={box}
      data-slot={slot}
      onMouseMove={carry.point}
      onMouseLeave={carry.leave}
      className={`flex min-w-0 flex-col overflow-hidden border select-none transition-[border-color,background-color,opacity] duration-150 ${look} ${isIdle ? "opacity-60" : ""} ${className}`}
    >
      {isBuiltIn ? (
        <p className={HEADER}>{title}</p>
      ) : (
        <button
          type="button"
          aria-label={t(`${label}: scegli cosa mettere`, `${label}: choose what to put`)}
          className={`${HEADER} transition-colors duration-150 hover:text-brass`}
          onClick={() => (carry.carried ? carry.tapSlot(box.current!) : onPick({ parentId, slot }))}
        >
          {title}
          <Glyph name="next" className="size-3 text-muted" />
        </button>
      )}
      <button
        type="button"
        disabled={isBuiltIn && !item}
        title={entry?.name}
        aria-label={`${label}: ${entry?.name ?? (isMissing ? t("manca", "missing") : t("vuoto", "empty"))}`}
        onPointerDown={(event) => item && canChange && !isBuiltIn && carry.press(event, item)}
        onContextMenu={(event) => (item ? mouse.menu(event, item) : event.preventDefault())}
        onClick={(event) => {
          if (carry.carried) return carry.tapSlot(box.current!);
          if (item) mouse.click(event, item);
          else if (!isBuiltIn) onPick({ parentId, slot });
        }}
        className="hatch relative min-h-0 w-full flex-1 transition-[filter] duration-150 [-webkit-touch-callout:none] enabled:hover:brightness-125 focus-visible:-outline-offset-2"
        style={item && !target && !isFit ? { backgroundColor: tintOf(entry), backgroundImage: "none" } : undefined}
      >
        {item && isBuiltIn && <span className="absolute inset-x-1 top-1/2 -translate-y-1/2 text-center text-sm text-muted">{entry?.armor ? t(`classe ${entry.armor}`, `class ${entry.armor}`) : t("fissa", "built in")}</span>}
        {item && !isBuiltIn && (
          <>
            <Icon key={item.id} item={entry} look={item.look} large className={`enter-fade absolute inset-1 h-[calc(100%-0.5rem)] w-[calc(100%-0.5rem)] ${isCarried ? "opacity-30" : ""}`} />
            <ItemMarks item={item} entry={entry} catalog={catalog} />
          </>
        )}
        {!item && !isBuiltIn && <SlotShape slot={slot} className="absolute inset-2 m-auto h-[calc(100%-1rem)] max-h-20 w-[calc(100%-1rem)] text-muted opacity-45" />}
      </button>
    </div>
  );
}

type Shared = {
  children: Children;
  catalog: Items;
  carry: Carry;
  canChange: boolean;
  onOpen: (item: StashItem) => void;
  onPick: (picking: Picking) => void;
};

/** The pockets of an item side by side, all with cells of the same size */
export function Pouches({ item, children, catalog, carry, canChange, onOpen, cell = 3 }: Omit<Shared, "onPick"> & { item: StashItem; cell?: number }) {
  const inside = children.get(item.id) ?? [];
  return (
    <div className="flex min-w-0 flex-1 flex-wrap content-start gap-1.5">
      {catalog.byId.get(item.tpl)?.grids.map((grid) => (
        <div key={grid.name} className="max-w-full" style={{ width: `${grid.w * cell}rem` }}>
          <Grid
            parentId={item.id}
            slot={grid.name}
            width={grid.w}
            height={grid.h}
            items={inside.filter((child) => child.slot === grid.name)}
            catalog={catalog}
            carry={carry}
            canMove={canChange}
            onOpen={onOpen}
          />
        </div>
      ))}
    </div>
  );
}

const body = ["Earpiece", "Headwear", "FaceCover", "ArmBand", "ArmorVest", "Eyewear"];
const arms = [["FirstPrimaryWeapon", "Holster"], ["SecondPrimaryWeapon", "Scabbard"]] as const;

type Worn = Shared & { equipmentId: string };
const wornBy = (children: Children, equipmentId: string) => new Map((children.get(equipmentId) ?? []).map((item) => [item.slot, item]));

/** What the character wears */
export function Body({ equipmentId, ...shared }: Worn) {
  const worn = wornBy(shared.children, equipmentId);
  const box = (slot: string, className: string) => <SlotBox key={slot} {...shared} parentId={equipmentId} slot={slot} item={worn.get(slot)} className={className} />;
  return (
    <div className="grid grid-cols-3 gap-2">
      {body.map((slot) => box(slot, "h-32"))}
      {arms.map(([long, short]) => [box(long, "col-span-2 h-32"), box(short, "h-32")])}
    </div>
  );
}

/** What the character carries: each bag with its content beside it */
export function Bags({ equipmentId, ...shared }: Worn) {
  const { children, catalog } = shared;
  const worn = wornBy(children, equipmentId);
  const pockets = worn.get("Pockets");
  const special = pockets ? (catalog.byId.get(pockets.tpl)?.slots ?? []) : [];
  const bag = (slot: string) => {
    const item = worn.get(slot);
    return (
      <section key={slot} aria-label={slotName(slot)} className="flex items-start gap-2">
        <SlotBox {...shared} parentId={equipmentId} slot={slot} item={item} className="h-30 w-26 shrink-0" />
        {item ? <Pouches {...shared} item={item} /> : <p className="self-center text-sm text-muted">{t("Niente qui.", "Nothing here.")}</p>}
      </section>
    );
  };
  return (
    <div className="grid grid-cols-1 gap-4">
      {bag("TacticalVest")}
      {pockets && (
        <section className="grid grid-cols-1 gap-2">
          <h3 className="border border-line bg-raised px-1.5 text-xs leading-6 font-semibold uppercase">{slotName("Pockets")}</h3>
          <Pouches {...shared} item={pockets} />
          {special.length > 0 && (
            <div className="grid grid-cols-3 gap-2">
              {special.map(({ name }) => <SlotBox key={name} {...shared} parentId={pockets.id} slot={name} item={children.get(pockets.id)?.find((item) => item.slot === name)} className="h-22" />)}
            </div>
          )}
        </section>
      )}
      {bag("Backpack")}
      {bag("SecuredContainer")}
    </div>
  );
}

/** Every slot of an item and of the parts mounted on it, so a weapon can be built without opening part after part */
export function Parts({ item, isRoot = true, ...shared }: Shared & { item: StashItem; isRoot?: boolean }) {
  const { children, catalog } = shared;
  const entry = catalog.byId.get(item.tpl);
  const mounted = new Map((children.get(item.id) ?? []).filter((child) => child.x == null).map((child) => [child.slot, child]));
  const slots = (entry?.slots ?? []).filter((slot) => !slot.builtIn || (isRoot && mounted.has(slot.name)));
  // Plates and other things that can change come before what is sewn in
  const sorted = slots.toSorted((a, b) => Number(a.builtIn) - Number(b.builtIn));
  return (
    <>
      {sorted.length > 0 && (
        <section className="grid grid-cols-1 gap-2">
          <h3 className="truncate text-muted">{isRoot ? t("Parti", "Parts") : t(`Su ${entry?.shortName || entry?.name}`, `On ${entry?.shortName || entry?.name}`)}</h3>
          <div className="grid grid-cols-3 gap-1.5">
            {sorted.map(({ name, required, builtIn }) => <SlotBox key={name} {...shared} parentId={item.id} slot={name} item={mounted.get(name)} isNeeded={required} isBuiltIn={builtIn} />)}
          </div>
        </section>
      )}
      {sorted.map(({ name }) => {
        const part = mounted.get(name);
        return part && <Parts key={part.id} {...shared} item={part} isRoot={false} />;
      })}
    </>
  );
}

/** What the player owns for one slot */
export function Picker(props: {
  picking: Picking;
  byId: Map<string, StashItem>;
  children: Children;
  catalog: Items;
  canChange: boolean;
  onDone: () => void;
}) {
  const { picking, byId, children, catalog, canChange, onDone } = props;
  const { parentId, slot } = picking;
  const isRounds = slot === ROUNDS;
  const options = useOptions(parentId, slot);
  const mount = useAct("mount");
  const load = useAct("load");
  const act = isRounds ? load : mount;
  const nameOf = (item?: StashItem) => (item && catalog.byId.get(item.tpl)?.name) || t("Oggetto sconosciuto", "Unknown item");
  const current = isRounds ? undefined : children.get(parentId)?.find((item) => item.slot === slot);

  const whereIs = (item: StashItem) => {
    const holder = byId.get(item.parent);
    const short = holder && (catalog.byId.get(holder.tpl)?.shortName || nameOf(holder));
    if (item.x == null) return holder ? t(`montato su ${short}`, `mounted on ${short}`) : t("lo indossi", "you wear it");
    return holder ? t(`dentro ${short}`, `inside ${short}`) : t("nello stash", "in the stash");
  };
  const choose = (item: StashItem) => {
    const done = () => {
      toast(isRounds ? t(`Caricato: ${nameOf(item)}`, `Loaded: ${nameOf(item)}`) : t(`Montato: ${nameOf(item)}`, `Fitted: ${nameOf(item)}`));
      onDone();
    };
    if (isRounds) load.run({ itemId: item.id, intoId: parentId }, done);
    else mount.run({ itemId: item.id, parentId, slot, replace: true }, done);
  };

  // What can go in now comes first, then the best
  const rows = (options.data ?? [])
    .flatMap(({ id, problem }) => (byId.has(id) ? [{ item: byId.get(id)!, problem }] : []))
    .toSorted((a, b) => Number(!!a.problem) - Number(!!b.problem) || Number(a.item.x == null) - Number(b.item.x == null) || (catalog.byId.get(b.item.tpl)?.price ?? 0) - (catalog.byId.get(a.item.tpl)?.price ?? 0));

  return (
    <div className="grid grid-cols-1 gap-3">
      {current && <p className="text-sm text-pretty text-muted">{t(`Quello che c'è ora (${nameOf(current)}) torna nello stash.`, `What is there now (${nameOf(current)}) goes back to the stash.`)}</p>}
      {!canChange && <p className="text-sm text-muted">{reason("game_open")}</p>}
      {act.isError && <Problem>{explain(act.error)}</Problem>}
      {options.isPending ? (
        <Bones rows={4} height="h-14" label={t("Cerco cosa ci va…", "Looking for what fits…")} />
      ) : options.isError ? (
        <Problem>{explain(options.error)}</Problem>
      ) : rows.length === 0 ? (
        <Notice icon="search">{t("Non hai niente che vada qui.", "You own nothing that goes here.")}</Notice>
      ) : (
        <ul className="divide-y divide-line border-y border-line">
          {rows.map(({ item, problem }) => {
            const entry = catalog.byId.get(item.tpl);
            const facts = [entry?.armor ? t(`classe ${entry.armor}`, `class ${entry.armor}`) : null, describeCondition(item.condition), item.count > 1 ? t(`${format(item.count)} pezzi`, `${format(item.count)} pieces`) : null, whereIs(item)];
            return (
              <li key={item.id}>
                <button
                  type="button"
                  disabled={!canChange || problem !== null || act.isPending}
                  onClick={() => choose(item)}
                  className="flex min-h-14 w-full items-center gap-3 px-1 py-1.5 text-left transition-colors duration-150 enabled:hover:bg-raised"
                >
                  <span className={`grid size-11 shrink-0 place-items-center border border-line ${problem ? "opacity-50" : ""}`} style={{ backgroundColor: tintOf(entry) }}><Icon item={entry} look={item.look} className="size-10" /></span>
                  <span className="min-w-0 flex-1">
                    <span className={`line-clamp-2 leading-tight ${problem ? "text-muted" : ""}`}>{nameOf(item)}</span>
                    <span className="block text-sm text-muted">{facts.filter(Boolean).join(", ")}</span>
                    {problem && <span className="block text-sm text-pretty text-bad">{reason(problem)}</span>}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
