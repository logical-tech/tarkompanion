import type { RaidGroup } from "../shared/types.ts";
import { Glyph } from "./icons.tsx";
import { t } from "./lang.ts";
import { Amount } from "./ui.tsx";

type Kind = "player" | "boss" | "guard" | "goon" | "cultist" | "special" | "infected" | "scav" | "ignored";
const guard = t("Guardie del boss", "Boss guards");
const cultists = t("Cultisti", "Cultists");

const roles: Record<string, [Kind, string]> = {
  human: ["player", "human"],
  pmc: ["player", "PMC"],
  pmcbear: ["player", "PMC"],
  pmcusec: ["player", "PMC"],
  bossbully: ["boss", "Reshala"],
  bosskilla: ["boss", "Killa"],
  bosskillaagro: ["boss", "Killa"],
  bosskojaniy: ["boss", "Shturman"],
  bossgluhar: ["boss", "Glukhar"],
  bosssanitar: ["boss", "Sanitar"],
  bosstagilla: ["boss", "Tagilla"],
  bosstagillaagro: ["boss", "Tagilla"],
  followertagilla: ["boss", "Tagilla"],
  bosszryachiy: ["boss", "Zryachiy"],
  peacefullzryachiyevent: ["boss", "Zryachiy"],
  ravangezryachiyevent: ["boss", "Zryachiy"],
  bossboar: ["boss", "Kaban"],
  bossboarsniper: ["guard", guard],
  bosskolontay: ["boss", "Kolontay"],
  bosspartisan: ["boss", "Partisan"],
  bossknight: ["goon", "Knight"],
  followerbigpipe: ["goon", "Big Pipe"],
  followerbirdeye: ["goon", "Birdeye"],
  sectantpriest: ["cultist", t("Sacerdote", "Priest")],
  sectactpriestevent: ["cultist", t("Sacerdote", "Priest")],
  sectantwarrior: ["cultist", t("Guerrieri", "Warriors")],
  sectantpredvestnik: ["cultist", "Predvestnik"],
  sectantprizrak: ["cultist", "Prizrak"],
  sectantoni: ["cultist", "Oni"],
  pmcbot: ["special", "Raider"],
  exusec: ["special", "Rogue"],
  exusecfree: ["special", "Rogue"],
  arenafighterevent: ["special", "Bloodhound"],
  arenafighter: ["special", "Bloodhound"],
  blackdivision: ["special", "Black Division"],
  vsrf: ["special", "VSRF"],
  vsrfsniper: ["special", "VSRF"],
  vsrffight: ["special", "VSRF"],
  gifter: ["special", t("Babbo Natale", "Santa")],
  marksman: ["scav", "Sniper scav"],
  assault: ["scav", "Scav"],
  assaultgroup: ["scav", "Scav"],
  cursedassault: ["scav", "Scav"],
  crazyassaultevent: ["scav", "Scav"],
  shooterbtr: ["ignored", "BTR"],
};

/** Bosses of a later version or of another mod still show up, with the name the game files give them */
function read(role: string): [Kind, string] {
  const key = role.toLowerCase();
  const known = roles[key];
  if (known) return known;
  if (key.startsWith("infected")) return ["infected", t("Infetti", "Infected")];
  if (key.startsWith("follower")) return ["guard", guard];
  if (key.startsWith("boss")) return ["boss", role.slice(4).replace(/([a-z])([A-Z])/g, "$1 $2")];
  if (key.startsWith("sectant")) return ["cultist", cultists];
  if (key.startsWith("pmcbot")) return ["special", "Raider"];
  return ["scav", "Scav"];
}

type Tally = { name: string; alive: number; seen: number };

function sort(crowd: RaidGroup[]) {
  const kinds = new Map<Kind, Map<string, Tally>>();
  for (const { role, alive, seen } of crowd) {
    const [kind, name] = read(role);
    const names = kinds.get(kind) ?? new Map<string, Tally>();
    const tally = names.get(name) ?? { name, alive: 0, seen: 0 };
    names.set(name, { name, alive: tally.alive + alive, seen: tally.seen + seen });
    kinds.set(kind, names);
  }
  return (kind: Kind) => [...(kinds.get(kind)?.values() ?? [])];
}
const sum = (tallies: Tally[], key: "alive" | "seen") => tallies.reduce((all, tally) => all + tally[key], 0);

function Threat({ title, members }: { title?: string; members: Tally[] }) {
  if (!members.length) return null;
  const isOver = members.every((member) => member.alive === 0);
  return (
    <li className={`enter border-l-2 py-0.5 pl-3 ${isOver ? "border-line" : "border-bad"}`}>
      {title && <p className={`leading-tight font-semibold ${isOver ? "text-muted" : ""}`}>{title}</p>}
      {members.map(({ name, alive, seen }) => (
        <p key={name} className={`flex items-baseline justify-between gap-3 ${title ? "text-sm" : "font-semibold"} ${alive ? "" : "text-muted"}`}>
          <span className={alive ? "" : "line-through"}>{name}</span>
          <span className="text-sm font-normal whitespace-nowrap">{alive === 0 ? t("eliminato", "dead") : seen === 1 ? t("vivo", "alive") : t(`${alive} su ${seen} vivi`, `${alive} of ${seen} alive`)}</span>
        </p>
      ))}
    </li>
  );
}

/** Who else is in the raid. Where the bots are is never told, not even to this page. */
export function RaidCrowd({ crowd }: { crowd: RaidGroup[] | null | undefined }) {
  if (!crowd?.length)
    return <p className="border border-line bg-panel p-3 text-sm text-pretty text-muted">{t("Per sapere chi c'è in raid serve la versione nuova di Tarkompanion anche nel tuo Tarkov.", "To know who is in the raid, your Tarkov needs the new version of Tarkompanion too.")}</p>;

  const of = sort(crowd);
  const players = of("player");
  const humans = players.filter((player) => player.name === "human");
  const pmcs = players.filter((player) => player.name !== "human");
  const friends = Math.max(0, sum(humans, "alive") - 1);
  const scavs = [...of("scav"), ...of("infected")];
  const special = of("special");
  const isQuiet = !["boss", "goon", "cultist", "special"].some((kind) => of(kind as Kind).length);

  return (
    <section aria-label={t("Chi c'è in raid", "Who is in the raid")} className="grid gap-4 border border-line bg-panel p-4 sm:grid-cols-2 lg:grid-cols-1">
      <div>
        <h2 className="text-muted">{t("Giocatori vivi", "Players alive")}</h2>
        <p><span className="text-4xl leading-tight font-semibold"><Amount value={sum(players, "alive")} /></span> <span className="text-muted tabular-nums">{t(`su ${sum(players, "seen")} entrati`, `of ${sum(players, "seen")} so far`)}</span></p>
        <p className="text-sm text-muted">{[t("tu", "you"), friends === 1 ? t("1 amico", "1 friend") : friends > 1 && t(`${friends} amici`, `${friends} friends`), `${sum(pmcs, "alive")} PMC`].filter(Boolean).join(", ")}</p>
        <p className="mt-2 text-sm">{t("Scav vivi", "Scavs alive")} <strong className="font-semibold tabular-nums">{sum(scavs, "alive")}</strong> <span className="text-muted tabular-nums">{t(`su ${sum(scavs, "seen")}`, `of ${sum(scavs, "seen")}`)}</span></p>
      </div>
      <div>
        <h2 className="mb-2 text-muted">{t("Boss e minacce", "Bosses and threats")}</h2>
        {isQuiet ? (
          <p className="flex gap-2 text-sm text-pretty"><Glyph name="check" className="size-5 text-good" />{t("Per ora nessun boss, goon o cultista. Alcuni arrivano a raid iniziata.", "No boss, goon or cultist so far. Some arrive once the raid is under way.")}</p>
        ) : (
          <ul className="grid gap-2">
            {of("boss").map((boss) => <Threat key={boss.name} members={[boss]} />)}
            <Threat members={of("guard")} />
            <Threat title="Goons" members={of("goon")} />
            <Threat title={cultists} members={of("cultist")} />
            {special.map((group) => <Threat key={group.name} members={[group]} />)}
          </ul>
        )}
      </div>
    </section>
  );
}
