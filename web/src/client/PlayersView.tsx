import { useState } from "react";
import type { PlayerStats } from "../shared/types.ts";
import { explain, usePlayers } from "./api.ts";
import { Glyph } from "./icons.tsx";
import { useIsWide, useLast, useListMotion } from "./motion.ts";
import { go, useRoute } from "./route.ts";
import { Bones, format, formatDay, formatShort, Notice, Sheet } from "./ui.tsx";
import { locale, t } from "./lang.ts";

const decimal = new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const percent = (part: number, whole: number) => (whole > 0 ? Math.min(1, part / whole) : null);
const showPercent = (value: number) => `${Math.round(value * 100)}%`;
const showTime = (seconds: number) => {
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${format(Math.floor(minutes / 60))} h ${minutes % 60} min`;
};

type Metric = {
  id: string;
  label: string;
  /** Short enough for the head of a column */
  column: string;
  /** Null when there is nothing to measure yet, which puts the player last */
  value: (player: PlayerStats) => number | null;
  show: (value: number) => string;
};
const metrics: Metric[] = [
  { id: "livello", label: t("Livello", "Level"), column: t("Livello", "Level"), value: (player) => player.experience, show: () => "" },
  { id: "raid", label: t("Raid giocate", "Raids played"), column: t("Raid", "Raids"), value: (player) => player.raids, show: format },
  { id: "sopravvivenza", label: t("Sopravvivenza", "Survival"), column: t("Soprav.", "Surv."), value: (player) => percent(player.survived, player.raids), show: showPercent },
  { id: "uccisioni", label: t("Uccisioni", "Kills"), column: t("Uccisioni", "Kills"), value: (player) => player.kills, show: format },
  { id: "pmc", label: t("PMC uccisi", "PMC kills"), column: "PMC", value: (player) => player.pmcKills, show: format },
  // Without deaths it counts as one, like in the game
  { id: "kd", label: t("Uccisioni per morte", "Kills per death"), column: "K/D", value: (player) => (player.raids > 0 ? player.kills / Math.max(1, player.deaths) : null), show: (value) => decimal.format(value) },
  { id: "tiro", label: t("Uccisione più lontana", "Longest kill"), column: t("Più lontana", "Longest"), value: (player) => player.longestShot || null, show: (value) => `${format(value)} m` },
  { id: "patrimonio", label: t("Patrimonio", "Net worth"), column: t("Patrimonio", "Net worth"), value: (player) => player.wealth, show: (value) => `${formatShort(value)} ₽` },
  { id: "tempo", label: t("Tempo in raid", "Time in raid"), column: t("Tempo", "Time"), value: (player) => player.playSeconds, show: showTime },
];
const showMetric = (metric: Metric, player: PlayerStats) => {
  // Ordered by experience, which tells apart two players of the same level
  if (metric.id === "livello") return String(player.level);
  const value = metric.value(player);
  return value === null ? "–" : metric.show(value);
};

/** Players from the best, equal ones with the same place */
function rank(players: PlayerStats[], metric: Metric) {
  const value = (player: PlayerStats) => metric.value(player) ?? -1;
  const sorted = players.toSorted((a, b) => value(b) - value(a) || a.nickname.localeCompare(b.nickname, locale));
  return sorted.map((player) => ({ player, place: sorted.findIndex((other) => value(other) === value(player)) + 1 }));
}

const stateOf = (player: PlayerStats) => (player.inRaid ? "In raid" : player.online || player.playing ? t("In gioco", "In game") : null);

function Name({ player, isMe }: { player: PlayerStats; isMe: boolean }) {
  const state = stateOf(player);
  return (
    <span className="block min-w-0">
      <span className="flex items-center gap-2">
        <span className="truncate font-semibold">{player.nickname}</span>
        {isMe && <span className="shrink-0 text-sm text-brass">{t("Tu", "You")}</span>}
      </span>
      <span className="flex items-center gap-1.5 text-sm text-muted">
        {state && <span aria-hidden className="size-2 shrink-0 rounded-full bg-good" />}
        <span className="truncate">{[state, player.side?.toUpperCase(), player.prestige > 0 && t(`prestigio ${player.prestige}`, `prestige ${player.prestige}`)].filter(Boolean).join(" · ")}</span>
      </span>
    </span>
  );
}

const Place = ({ place }: { place: number }) => <span className={`text-lg font-semibold tabular-nums ${place === 1 ? "text-brass" : "text-muted"}`}>{place}</span>;

type Ranked = { ranking: ReturnType<typeof rank>; metric: Metric; myId: string | null; onOpen: (id: string) => void };

function Table({ ranking, metric, myId, onOpen, onSort }: Ranked & { onSort: (id: string) => void }) {
  const body = useListMotion<HTMLTableSectionElement>();
  return (
    <table className="w-full border-collapse">
      <thead>
        <tr className="border-b border-line text-sm">
          <th scope="col" className="w-12 text-left font-normal text-muted"><span className="sr-only">{t("Posto", "Rank")}</span></th>
          <th scope="col" className="text-left font-normal text-muted">{t("Giocatore", "Player")}</th>
          {metrics.map((entry) => (
            <th key={entry.id} scope="col" aria-sort={entry === metric ? "descending" : undefined} className="p-0">
              <button
                type="button"
                title={t(`Ordina per: ${entry.label}`, `Sort by: ${entry.label}`)}
                className={`ml-auto flex min-h-11 items-center gap-0.5 pl-3 whitespace-nowrap transition-colors duration-150 hover:text-ink ${entry === metric ? "font-semibold text-brass" : "font-normal text-muted"}`}
                onClick={() => onSort(entry.id)}
              >
                {entry === metric && <Glyph name="down" className="enter-fade size-4" />}
                {entry.column}
              </button>
            </th>
          ))}
        </tr>
      </thead>
      <tbody ref={body} className="relative">
        {ranking.map(({ player, place }) => (
          <tr key={player.id} data-key={player.id} className={`cursor-pointer border-b border-line transition-colors duration-150 hover:bg-raised ${player.id === myId ? "bg-panel" : ""}`} onClick={() => onOpen(player.id)}>
            <td className="pl-2"><Place place={place} /></td>
            <th scope="row" className="max-w-52 py-2.5 text-left font-normal">
              <button type="button" className="block w-full text-left" aria-label={t(`Statistiche di ${player.nickname}`, `Statistics of ${player.nickname}`)}><Name player={player} isMe={player.id === myId} /></button>
            </th>
            {metrics.map((entry) => (
              <td key={entry.id} className={`pl-3 text-right whitespace-nowrap tabular-nums transition-colors duration-150 last:pr-2 ${entry === metric ? "font-semibold text-ink" : "text-muted"}`}>{showMetric(entry, player)}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function List({ ranking, metric, myId, onOpen }: Ranked) {
  const list = useListMotion<HTMLOListElement>();
  return (
    <ol ref={list} className="relative divide-y divide-line border-y border-line">
      {ranking.map(({ player, place }) => (
        <li key={player.id} data-key={player.id} className={player.id === myId ? "bg-panel" : "bg-ground"}>
          <button type="button" className="grid min-h-16 w-full grid-cols-[1.75rem_minmax(0,1fr)_auto_auto] items-center gap-2 px-2 py-2 text-left transition-colors duration-150 hover:bg-raised active:bg-raised" onClick={() => onOpen(player.id)}>
            <Place place={place} />
            <Name player={player} isMe={player.id === myId} />
            <strong key={metric.id} className="enter-fade text-lg font-semibold whitespace-nowrap tabular-nums">{showMetric(metric, player)}</strong>
            <Glyph name="next" className="size-4 text-muted" />
          </button>
        </li>
      ))}
    </ol>
  );
}

function Details({ player }: { player: PlayerStats }) {
  const survival = percent(player.survived, player.raids);
  const accuracy = percent(player.hits, player.shots);
  const headshots = percent(player.headshots, player.kills);
  const groups: [string, [string, string][]][] = [
    [t("Raid", "Raids"), [
      [t("Giocate", "Played"), format(player.raids)],
      [t("Sopravvissuto", "Survived"), survival === null ? "–" : `${format(player.survived)} (${showPercent(survival)})`],
      [t("Morti", "Deaths"), format(player.deaths)],
      [t("Tempo in raid", "Time in raid"), showTime(player.playSeconds)],
      [t("Strada fatta", "Distance covered"), `${decimal.format(player.distance / 1000)} km`],
    ]],
    [t("Combattimento", "Combat"), [
      [t("Uccisioni", "Kills"), format(player.kills)],
      ["PMC", format(player.pmcKills)],
      ["Boss", format(player.bossKills)],
      [t("Colpi alla testa", "Headshots"), headshots === null ? "–" : `${format(player.headshots)} (${showPercent(headshots)})`],
      [t("Precisione", "Accuracy"), accuracy === null ? "–" : showPercent(accuracy)],
      [t("Uccisione più lontana", "Longest kill"), player.longestShot > 0 ? `${format(player.longestShot)} m` : "–"],
      [t("Uccisioni di fila", "Kill streak"), format(player.killStreak)],
    ]],
    [t("Progressi", "Progress"), [
      [t("Livello", "Level"), String(player.level)],
      [t("Esperienza", "Experience"), format(player.experience)],
      [t("Missioni completate", "Quests completed"), format(player.quests)],
      [t("Obiettivi sbloccati", "Achievements unlocked"), format(player.achievements)],
      [t("Patrimonio", "Net worth"), `${format(player.wealth)} ₽`],
      [t("Reputazione sul flea", "Flea reputation"), decimal.format(player.fleaRating)],
      ...(player.registered > 0 ? [[t("Nel server dal", "On the server since"), formatDay(player.registered * 1000)] as [string, string]] : []),
    ]],
  ];
  return (
    <div className="grid grid-cols-1 gap-6">
      <p className="text-muted">{[stateOf(player) ?? t("Non in gioco", "Not in game"), player.side?.toUpperCase(), player.linked ? t("ha un account sul sito", "has an account on the site") : t("senza account sul sito", "no account on the site")].filter(Boolean).join(" · ")}</p>
      {groups.map(([title, facts]) => (
        <section key={title}>
          <h3 className="mb-1 font-semibold">{title}</h3>
          <dl className="divide-y divide-line border-y border-line">
            {facts.map(([label, value]) => (
              <div key={label} className="flex justify-between gap-4 py-2">
                <dt className="text-muted">{label}</dt>
                <dd className="text-right tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}

/** Everybody who plays on this server, in order of what is chosen */
export function PlayersView({ profileId }: { profileId: string | null }) {
  const players = usePlayers();
  const { params } = useRoute();
  const isWide = useIsWide();
  const [openId, setOpenId] = useState<string | null>(null);
  const opened = useLast(players.data?.find((player) => player.id === openId));

  if (players.isPending) return <div className="mx-auto max-w-[66rem]"><Bones rows={5} label={t("Carico la classifica…", "Loading the ranking…")} /></div>;
  if (!players.data) return <Notice tone="bad">{explain(players.error)}</Notice>;
  if (players.data.length === 0) return <Notice icon="ranking">{t("Nessuno ha ancora creato un personaggio su questo server.", "Nobody has created a character on this server yet.")}</Notice>;

  const metric = metrics.find((entry) => entry.id === params.per) ?? metrics[0]!;
  const sort = (id: string) => go("players", { per: id === metrics[0]!.id ? "" : id }, true);
  const total = (value: (player: PlayerStats) => number) => players.data.reduce((sum, player) => sum + value(player), 0);
  const ranked = { ranking: rank(players.data, metric), metric, myId: profileId, onOpen: setOpenId };
  const sums = [
    [t("Giocatori", "Players"), format(players.data.length)],
    [t("Raid giocate", "Raids played"), format(total((player) => player.raids))],
    [t("Uccisioni", "Kills"), format(total((player) => player.kills))],
    [t("Tempo in raid", "Time in raid"), showTime(total((player) => player.playSeconds))],
  ];

  return (
    <div className="mx-auto grid max-w-3xl grid-cols-1 gap-5 lg:max-w-[66rem]">
      <dl aria-label={t("Tutto il server", "Whole server")} className="grid grid-cols-2 gap-x-6 gap-y-3 sm:flex sm:gap-x-10">
        {sums.map(([label, value]) => (
          <div key={label}>
            <dt className="text-sm text-muted">{label}</dt>
            <dd className="text-lg font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {isWide ? (
        <Table {...ranked} onSort={sort} />
      ) : (
        <>
          <label className="grid gap-1.5 sm:max-w-72">
            {t("Classifica per", "Rank by")}
            <select className="field" value={metric.id} onChange={(event) => sort(event.target.value)}>
              {metrics.map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
            </select>
          </label>
          <List {...ranked} />
        </>
      )}
      {openId && opened && (
        <Sheet title={opened.nickname} onClose={() => setOpenId(null)}>
          {() => <Details player={opened} />}
        </Sheet>
      )}
    </div>
  );
}
