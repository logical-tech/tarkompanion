import { type ReactNode, useEffect, useRef, useState } from "react";
import type { Loading } from "../shared/types.ts";
import { useLoading } from "./api.ts";
import { Glyph } from "./icons.tsx";
import { nameOf } from "./MapView.tsx";
import { useLast } from "./motion.ts";
import { goToView } from "./route.ts";
import { leave } from "./ui.tsx";
import { t } from "./lang.ts";

/** How long the news of the start stays on screen */
const NEWS = 8000;

const stages: Record<string, string> = {
  GameWorldCreating: t("Creo il mondo", "Creating the world"),
  BundlesLoading: t("Carico i file", "Loading files"),
  PoolsCreating: t("Preparo gli oggetti", "Preparing items"),
  MapLoading: t("Carico la mappa", "Loading the map"),
  DataCaching: t("Preparo i dati", "Preparing data"),
  PlayersSearching: t("Cerco i giocatori", "Looking for players"),
  ServerSearching: t("Cerco il server", "Looking for a server"),
  ServerStartAwaiting: t("Aspetto il server", "Waiting for the server"),
  GamePreparing: t("Preparo la partita", "Preparing the match"),
  ServerConnecting: t("Mi collego al server", "Connecting to the server"),
  ServerResponseAwaiting: t("Aspetto il server", "Waiting for the server"),
  LootBundlesLoading: t("Carico il loot", "Loading loot"),
  LootPoolsCreating: t("Preparo il loot", "Preparing loot"),
  SessionStartAwaiting: t("Aspetto l'inizio", "Waiting for the start"),
  LocalGameStarting: t("Avvio la raid", "Starting the raid"),
  PlayersAwaiting: t("Aspetto i giocatori", "Waiting for players"),
  SynchronizationWithOtherPlayers: t("Aspetto i giocatori", "Waiting for players"),
};
const stageOf = (loading: Loading) => (loading.phase === "countdown" ? t("Si parte", "Here we go") : (stages[loading.stage ?? ""] ?? t("Preparo la raid", "Preparing the raid")));

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

/** Seconds left and gone, still running while the game is too busy to say anything */
function useClock(loading: Loading | null, updatedAt: number) {
  const [, tick] = useState(0);
  const shown = useRef<number | null>(null);
  useEffect(() => {
    if (!loading) return;
    const timer = setInterval(() => tick((count) => count + 1), 250);
    return () => clearInterval(timer);
  }, [!loading]);

  if (!loading) {
    shown.current = null;
    return { left: null, gone: 0 };
  }
  const since = Math.max(0, Date.now() - updatedAt) / 1000;
  const gone = Math.floor(loading.elapsed + since);
  if (loading.remaining === null) return { left: null, gone };
  const left = Math.ceil(Math.max(0, loading.remaining - since));
  // A small correction must not make the clock step back
  if (shown.current === null || left < shown.current || left > shown.current + 3) shown.current = left;
  return { left: shown.current, gone };
}

function Bar({ value }: { value: number | null }) {
  return (
    <div className="h-1.5 overflow-hidden bg-raised">
      {value === null ? (
        <div className="bone h-full bg-brass" />
      ) : (
        <div className="h-full origin-left bg-brass transition-transform duration-500 ease-linear" style={{ transform: `scaleX(${value})` }} />
      )}
    </div>
  );
}

function Popup({ label, wanted, onReduce, onGone, children }: { label: string; wanted: boolean; onReduce: () => void; onGone: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  useEffect(() => {
    if (!wanted && dialog.current) leave(dialog.current);
  }, [wanted]);
  return (
    <dialog
      ref={dialog}
      // Focus on the window itself: nobody asked for a button
      autoFocus
      tabIndex={-1}
      aria-label={label}
      onCancel={(event) => {
        event.preventDefault();
        onReduce();
      }}
      onClose={onGone}
      onClick={(event) => event.target === dialog.current && onReduce()}
      className="popup m-auto w-[min(26rem,calc(100vw-2rem))] rounded-sm border border-line bg-panel text-ink shadow-lg shadow-black/60 outline-none"
    >
      {children}
    </dialog>
  );
}

/** Opens by itself when the game starts loading a raid. Made smaller, it stays as a line under the header. */
export function RaidLoading({ title }: { title: string }) {
  const query = useLoading();
  const live = query.data ?? null;
  const [isSmall, setIsSmall] = useState(false);
  const [isOver, setIsOver] = useState(false);
  const [popup, setPopup] = useState({ mounted: false, turn: 0 });
  const furthest = useRef(0);
  const { left, gone } = useClock(live, query.dataUpdatedAt);
  const last = useLast(live);

  const phase = live?.phase ?? null;
  useEffect(() => {
    if (phase === null) {
      setIsSmall(false);
      setIsOver(false);
    }
    if (phase !== "raid") return;
    const timer = setTimeout(() => setIsOver(true), NEWS);
    return () => clearTimeout(timer);
  }, [phase]);

  const isActive = live !== null && !isOver;
  const wanted = isActive && !isSmall;
  if (wanted && !popup.mounted) setPopup({ ...popup, mounted: true });

  if (!live) furthest.current = 0;
  else if (left !== null) furthest.current = Math.max(furthest.current, gone / Math.max(1, gone + left));

  const inRaid = last?.phase === "raid";
  const place = last?.location ? nameOf(last.location) : "Raid";
  const time = left === null ? null : left > 0 ? clock(left) : t("Ci siamo quasi", "Almost there");
  const tab = !isActive ? title : inRaid ? `IN RAID · ${place}` : `${time ?? t("Carico", "Loading")} · ${place}`;
  useEffect(() => {
    document.title = tab;
  }, [tab]);

  const line = inRaid ? "IN RAID" : left === null ? stageOf(last ?? { phase: "loading" } as Loading) : left > 0 ? t(`mancano circa ${clock(left)}`, `about ${clock(left)} left`) : t("ci siamo quasi", "almost there");

  return (
    <>
      {isActive && isSmall && (
        <button type="button" className="enter-fade flex min-h-11 w-full items-center justify-center gap-2 border-b border-line bg-raised px-4 text-sm transition-colors duration-150 hover:text-brass" onClick={() => setIsSmall(false)}>
          <span className="font-semibold">{place}</span>
          <span className={`tabular-nums ${inRaid ? "font-semibold text-brass" : "text-muted"}`}>{line}</span>
          <Glyph name="down" className="size-4 text-muted" />
        </button>
      )}
      {popup.mounted && last && (
        <Popup
          key={popup.turn}
          label={inRaid ? "In raid" : t("Caricamento della raid", "Raid loading")}
          wanted={wanted}
          onReduce={() => (inRaid ? setIsOver(true) : setIsSmall(true))}
          onGone={() => setPopup((now) => ({ mounted: false, turn: now.turn + 1 }))}
        >
          <div className="flex items-center justify-between gap-3 pt-2 pr-2 pl-5">
            <h2 className="truncate text-xl font-semibold">{place}</h2>
            <button type="button" className="btn-bare" aria-label={inRaid ? t("Chiudi", "Close") : t("Riduci", "Minimise")} onClick={() => (inRaid ? setIsOver(true) : setIsSmall(true))}>
              <Glyph name={inRaid ? "close" : "minus"} />
            </button>
          </div>
          {inRaid ? (
            <div key="raid" className="enter grid gap-6 px-5 pt-4 pb-5 text-center">
              <p role="status" className="py-4 text-6xl leading-none font-semibold text-brass">IN RAID</p>
              <button type="button" className="btn" onClick={() => { setIsOver(true); goToView("map"); }}>{t("Apri la mappa", "Open the map")}</button>
            </div>
          ) : (
            <div key="loading" className="grid gap-5 px-5 pt-4 pb-6">
              <div role="timer" className="text-center">
                <p className="text-muted">{left === null ? t("Tempo trascorso", "Time elapsed") : left > 0 ? t("Mancano circa", "About this long left") : t("Più lento dell'altra volta", "Slower than last time")}</p>
                <p className={`font-semibold tabular-nums ${left === 0 ? "py-3 text-4xl leading-none" : "text-7xl leading-none"}`}>{time ?? clock(gone)}</p>
              </div>
              <Bar value={left === null ? last.progress : furthest.current} />
              <p className="flex justify-between gap-4">
                <span key={stageOf(last)} className="enter-fade">{stageOf(last)}</span>
                {last.progress !== null && <span className="text-muted tabular-nums">{Math.round(last.progress * 100)}%</span>}
              </p>
              {left === null && <p className="text-sm text-muted text-pretty">{t("Sto misurando questo caricamento: dal prossimo ti dico anche quanto manca.", "I am timing this load: from the next one on, you also see how long is left.")}</p>}
            </div>
          )}
        </Popup>
      )}
    </>
  );
}
