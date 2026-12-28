import { QueryClientProvider } from "@tanstack/react-query";
import { type ReactNode, StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Me, StashItem } from "../shared/types.ts";
import { LinkProfile, SignIn } from "./Access.tsx";
import { authClient, explain, queryClient, useCatalog, useHideout, useLive, useMail, useMe, useStash, useTrades } from "./api.ts";
import { FleaView } from "./FleaView.tsx";
import { HideoutView } from "./HideoutView.tsx";
import { type Drawing, Glyph } from "./icons.tsx";
import { MailView } from "./MailView.tsx";
import { MapView } from "./MapView.tsx";
import { PlayersView } from "./PlayersView.tsx";
import { type Theme, useSlider, useTheme } from "./motion.ts";
import { go, goToView, useRoute, useScroll, type View } from "./route.ts";
import { rememberStash, StashView } from "./StashView.tsx";
import { RaidLoading } from "./RaidLoading.tsx";
import "./style.css";
import { TradesView } from "./TradesView.tsx";
import { Amount, Bones, Choice, currencyOf, Notice, Toast } from "./ui.tsx";
import { language, languages, setLanguage, t } from "./lang.ts";

const sections: { view: View; label: string; icon: Drawing }[] = [
  { view: "stash", label: "Stash", icon: "stash" },
  { view: "flea", label: "Flea", icon: "flea" },
  { view: "trades", label: t("Scambi", "Trades"), icon: "trades" },
  { view: "mail", label: t("Posta", "Mail"), icon: "mail" },
  { view: "hideout", label: t("Rifugio", "Hideout"), icon: "hideout" },
  { view: "players", label: t("Classifica", "Ranking"), icon: "ranking" },
  { view: "map", label: t("Mappa", "Map"), icon: "map" },
];

function describeGame(me: Me) {
  if (!me.profile) return "";
  if (me.profile.inRaid) return "In raid";
  return me.profile.playing ? t("Gioco aperto", "Game open") : t("Gioco chiuso", "Game closed");
}

/** Opens under the button, closes with Esc, with a click elsewhere or when the focus goes away */
function AccountMenu({ me, connected }: { me: Me; connected: boolean }) {
  const [isOpen, setIsOpen] = useState(false);
  const [theme, setTheme] = useTheme();
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onDown = (event: PointerEvent) => !box.current?.contains(event.target as Node) && setIsOpen(false);
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setIsOpen(false);
      button.current?.focus();
    };
    addEventListener("pointerdown", onDown);
    addEventListener("keydown", onKey);
    return () => {
      removeEventListener("pointerdown", onDown);
      removeEventListener("keydown", onKey);
    };
  }, [isOpen]);

  return (
    <div ref={box} className="relative shrink-0" onBlur={(event) => event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node) && setIsOpen(false)}>
      <button ref={button} type="button" aria-expanded={isOpen} aria-label={t("Account e aspetto", "Account and appearance")} className="btn-bare aria-expanded:bg-raised aria-expanded:text-ink" onClick={() => setIsOpen(!isOpen)}>
        <Glyph name="person" className="size-6" />
      </button>
      <div data-open={isOpen || undefined} inert={!isOpen} className="menu absolute top-full right-0 z-30 mt-2 grid w-72 gap-4 rounded-sm border border-line bg-panel p-4 shadow-lg shadow-black/60">
        <div>
          <p className="truncate font-semibold">{me.profile?.nickname ?? me.username}</p>
          <p className="truncate text-sm text-muted">Account {me.username}{!connected && t(" · riconnessione…", " · reconnecting…")}</p>
        </div>
        <Choice label={t("Lingua", "Language")} value={language} options={languages} onChange={setLanguage} />
        <div className="grid gap-2">
          <Choice<Theme> label={t("Tema", "Theme")} value={theme} onChange={setTheme} options={[{ value: "classic", label: t("Classico", "Classic") }, { value: "oled", label: "OLED" }]} />
          <p className="text-sm text-muted text-pretty">{t("OLED ha il nero vero e colori più morbidi: stanca meno al buio.", "OLED has true black and softer colours: easier on the eyes in the dark.")}</p>
        </div>
        <button type="button" className="btn-quiet" onClick={() => authClient.signOut().then(() => queryClient.clear())}>{t("Esci", "Sign out")}</button>
      </div>
    </div>
  );
}

function Wallet() {
  const stash = useStash();
  const money = Object.entries(stash.data?.money ?? {}).filter(([tpl, amount]) => currencyOf(tpl) && amount > 0);
  if (!stash.data) return null;
  return (
    <p className="enter-fade flex shrink-0 gap-4 text-sm font-semibold whitespace-nowrap sm:text-base" aria-label={t("I tuoi soldi", "Your money")}>
      {money.length === 0 && <span className="text-muted">{t("Niente contanti", "No cash")}</span>}
      {money.map(([tpl, amount], index) => (
        <span key={tpl} className={index > 0 ? "hidden min-[90rem]:inline" : ""}>
          {index === 0 && <span className="hidden lg:inline"><Amount value={amount} /></span>}
          <span className={index === 0 ? "lg:hidden" : ""}><Amount value={amount} short /></span> {currencyOf(tpl)}
        </span>
      ))}
    </p>
  );
}

function Banner({ children, tone }: { children: ReactNode; tone: "bad" | "quiet" }) {
  return (
    <p role={tone === "bad" ? "alert" : "status"} className={`enter-fade flex items-center justify-center gap-2 px-4 py-2 text-sm text-pretty ${tone === "bad" ? "bg-bad font-semibold text-onbrass" : "border-b border-line bg-raised"}`}>
      <Glyph name="alert" className="size-5" />
      <span>{children}</span>
    </p>
  );
}

function Shell({ me }: { me: Me }) {
  const connected = useLive();
  const catalog = useCatalog();
  const { view, params } = useRoute();
  const [tradeItem, setTradeItem] = useState<StashItem | null>(null);
  const mail = useMail();
  const trades = useTrades();
  const stash = useStash();
  const news = (trades.data?.trades ?? []).filter((trade) => trade.isNew || (trade.status === "pending" && trade.toId === me.linkedProfileId)).length;
  const hideout = useHideout(false);
  const ready = (hideout.data?.running ?? []).filter((run) => run.ready && run.kind !== "circle").length;
  const counts: Partial<Record<View, number>> = { trades: news, mail: mail.data?.length, hideout: ready };
  const canChange = me.profile !== null && !me.profile.blocked;
  const nav = useSlider<HTMLElement>(view);
  useScroll(`${view}/${params.tpl ?? ""}/${params.pagina ?? ""}/${params.area ?? ""}`);

  useEffect(() => {
    if (stash.data) rememberStash(stash.data.items);
  }, [stash.data]);
  const waiting = news + (mail.data?.length ?? 0) + ready;
  const title = `${waiting ? `(${waiting}) ` : ""}${sections.find((section) => section.view === view)!.label} · Tarkompanion`;

  return (
    <div className="min-h-dvh pb-24 lg:pb-8">
      <header className="sticky top-0 z-20 grid h-14 grid-cols-[minmax(0,1fr)_auto] items-center gap-4 border-b border-line bg-panel px-4 lg:h-16 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
        <div className="min-w-0">
          <p className="truncate leading-tight font-semibold">{me.profile?.nickname ?? me.username}</p>
          <p className="flex items-center gap-1.5 truncate text-sm leading-tight text-muted">
            <span aria-hidden className={`size-2 shrink-0 rounded-full transition-colors duration-300 ${!connected || !me.sptOnline ? "bg-bad" : me.profile?.playing ? "bg-good" : "bg-muted"}`} />
            <span className="truncate">{!connected ? t("Riconnessione…", "Reconnecting…") : [describeGame(me), me.profile && t(`livello ${me.profile.level}`, `level ${me.profile.level}`)].filter(Boolean).join(", ")}</span>
          </p>
        </div>
        <nav ref={nav} aria-label={t("Sezioni", "Sections")} className="fixed inset-x-0 bottom-0 z-20 flex border-t border-line bg-panel pb-[env(safe-area-inset-bottom)] lg:relative lg:inset-auto lg:self-stretch lg:border-0 lg:pb-0">
          <span aria-hidden className="slider -top-px h-0.5 bg-brass lg:top-auto lg:-bottom-px" />
          {sections.map(({ view: value, label, icon }) => {
            const count = counts[value] ?? 0;
            return (
              <button
                key={value}
                type="button"
                data-chosen={view === value || undefined}
                aria-current={view === value ? "page" : undefined}
                onClick={() => goToView(value)}
                className="flex min-h-14 flex-auto flex-col items-center justify-center gap-0.5 text-xs font-semibold whitespace-nowrap text-muted transition-colors duration-150 hover:text-ink aria-[current=page]:text-ink lg:flex-none lg:flex-row lg:gap-2 lg:text-base lg:px-2.5 xl:px-3.5"
              >
                <span className="relative">
                  <Glyph name={icon} className="size-6 lg:hidden xl:block xl:size-5" />
                  {count > 0 && <span key={count} aria-hidden className="enter absolute -top-1.5 left-3.5 min-w-4.5 rounded-full bg-brass px-1 text-center text-[0.7rem] leading-4.5 text-onbrass tabular-nums lg:hidden">{count}</span>}
                </span>
                {label}
                {count > 0 && <span key={`${count}/wide`} className="enter hidden min-w-5 rounded-full bg-brass px-1.5 text-center text-xs leading-5 text-onbrass tabular-nums lg:block">{count}<span className="sr-only">{t(" da vedere", " to see")}</span></span>}
              </button>
            );
          })}
        </nav>
        <div className="flex items-center justify-end gap-2 sm:gap-3">
          <Wallet />
          <AccountMenu me={me} connected={connected} />
        </div>
      </header>
      <RaidLoading title={title} />
      {!me.sptOnline && <Banner tone="bad">{t("Il server SPT è spento o non risponde.", "The SPT server is off or not answering.")}</Banner>}
      {me.profile?.blocked && view !== "map" && view !== "players" && (
        <Banner tone="quiet">
          {me.profile.inRaid
            ? t("Sei in raid: puoi solo guardare finché non torni al menu.", "You are in raid: you can only look until you are back at the menu.")
            : t("Tarkov è aperto ma non ancora collegato: puoi solo guardare. Serve la mod Tarkompanion nel gioco, e il menu principale caricato.", "Tarkov is open but not connected yet: you can only look. It needs the Tarkompanion mod in the game, and the main menu loaded.")}
        </Banner>
      )}
      <main key={view} className="enter overflow-x-clip p-4 sm:pt-5">
        {catalog.isPending && <div className="mx-auto max-w-3xl"><Bones label={t("Carico il catalogo…", "Loading the catalogue…")} /></div>}
        {catalog.isError && !catalog.items && <Notice tone="bad">{explain(catalog.error)}</Notice>}
        {catalog.items &&
          (view === "stash" ? (
            <StashView
              catalog={catalog.items}
              canChange={canChange}
              onFindInFlea={(tpl) => go("flea", { tpl })}
              onTrade={(item) => { setTradeItem(item); go("trades"); }}
            />
          ) : view === "trades" ? (
            <TradesView catalog={catalog.items} profileId={me.linkedProfileId} canChange={canChange} first={tradeItem} onComposed={() => setTradeItem(null)} />
          ) : view === "players" ? (
            <PlayersView profileId={me.linkedProfileId} />
          ) : view === "map" ? (
            <MapView />
          ) : view === "hideout" ? (
            <HideoutView catalog={catalog.items} canChange={canChange} />
          ) : view === "mail" ? (
            <MailView catalog={catalog.items} canChange={canChange} />
          ) : (
            <FleaView catalog={catalog.items} profile={me.profile} canChange={canChange} />
          ))}
      </main>
      <Toast />
    </div>
  );
}

/** Nothing for a moment, since it is nearly always over at once */
const Wait = () => <div role="status" className="grid min-h-dvh place-items-center"><span className="bone size-10 rounded-sm" /><span className="sr-only">{t("Un attimo…", "One moment…")}</span></div>;

function Account() {
  const me = useMe();
  if (me.isPending) return <Wait />;
  if (!me.data) return <Notice tone="bad">{explain(me.error)}</Notice>;
  return me.data.linkedProfileId ? <Shell me={me.data} /> : <LinkProfile />;
}

function App() {
  const session = authClient.useSession();
  if (session.isPending) return <Wait />;
  return session.data ? <Account key={session.data.user.id} /> : <SignIn />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
