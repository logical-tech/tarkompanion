import { QueryClientProvider } from "@tanstack/react-query";
import { type ReactNode, StrictMode, useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import type { Me, StashItem } from "../shared/types.ts";
import { AdminDesk, AwaitCharacter, LinkProfile, SignIn } from "./Access.tsx";
import { AdminView, profileName, profileNote } from "./AdminView.tsx";
import { ApiError, authClient, explain, queryClient, useCatalog, useHideout, useLive, useMail, useMe, useStash, useTrades } from "./api.ts";
import { AmmoView } from "./AmmoView.tsx";
import { useDropdown } from "./dropdown.ts";
import { fleaParams, FleaView } from "./FleaView.tsx";
import { HideoutView } from "./HideoutView.tsx";
import { type Drawing, Glyph } from "./icons.tsx";
import { KitsView } from "./KitsView.tsx";
import { MailView } from "./MailView.tsx";
import { MapView } from "./MapView.tsx";
import { NeededView } from "./NeededView.tsx";
import { PlayersView } from "./PlayersView.tsx";
import { QuestsView } from "./QuestsView.tsx";
import { StoryView } from "./StoryView.tsx";
import { openProfile, restart, signOut } from "./session.ts";
import { type NavPlace, type Theme, useIsWide, useMedia, useNav, useSlider, useTheme } from "./motion.ts";
import { go, goToView, useRoute, useScroll, type View } from "./route.ts";
import { rememberStash, StashView } from "./StashView.tsx";
import { RaidLoading } from "./RaidLoading.tsx";
import "./style.css";
import { TradesView } from "./TradesView.tsx";
import { Amount, Bones, Choice, currencyOf, Notice, Problem, Toast } from "./ui.tsx";
import { language, languages, setLanguage, t } from "./lang.ts";

type Section = { view: View; label: string; icon: Drawing };
/** The first ones are always at hand. Where there is no room the others wait in a menu. */
const usualSections: Section[] = [
  { view: "stash", label: "Stash", icon: "stash" },
  { view: "flea", label: "Flea", icon: "flea" },
  { view: "quests", label: t("Quest", "Quests"), icon: "quests" },
  { view: "story", label: t("Storia", "Story"), icon: "story" },
  { view: "map", label: t("Mappa", "Map"), icon: "map" },
  { view: "needed", label: t("Da trovare", "Needed"), icon: "needed" },
  { view: "hideout", label: t("Rifugio", "Hideout"), icon: "hideout" },
  { view: "ammo", label: t("Munizioni", "Ammo"), icon: "ammo" },
  { view: "kits", label: "Kits", icon: "kits" },
  { view: "trades", label: t("Scambi", "Trades"), icon: "trades" },
  { view: "mail", label: t("Posta", "Mail"), icon: "mail" },
  { view: "players", label: t("Classifica", "Ranking"), icon: "ranking" },
];

/** For the administrator only */
const adminSections: Section[] = [...usualSections, { view: "admin", label: t("Amministrazione", "Administration"), icon: "admin" }];

/** Why nothing can be changed now. Only a game that has never been heard may be without the mod. */
function describeBlock({ state, inRaid }: NonNullable<Me["profile"]>) {
  if (state === "raid" || (!state && inRaid)) return t("Sei in raid: puoi solo guardare finché non torni al menu.", "You are in raid: you can only look until you are back at the menu.");
  if (state === "loading") return t("La raid sta caricando: puoi solo guardare finché non torni al menu.", "The raid is loading: you can only look until you are back at the menu.");
  if (state === "switching") return t("Tarkov si sta aprendo, o si è appena chiuso: tra poco potrai di nuovo cambiare le cose.", "Tarkov is opening, or has just been closed: you can change things again shortly.");
  if (state === "busy") return t("Tarkov è collegato, ma in questo momento è occupato. Puoi solo guardare finché non finisce.", "Tarkov is connected, but busy right now. You can only look until it is done.");
  return t("Tarkov è aperto ma non ancora collegato: puoi solo guardare. Serve la mod Tarkompanion nel gioco, e il menu principale caricato.", "Tarkov is open but not connected yet: you can only look. It needs the Tarkompanion mod in the game, and the main menu loaded.");
}

function describeGame(me: Me) {
  if (!me.profile) return "";
  if (me.profile.inRaid) return "In raid";
  if (me.profile.state === "loading") return t("Raid in caricamento", "Raid loading");
  return me.profile.playing ? t("Gioco aperto", "Game open") : t("Gioco chiuso", "Game closed");
}


function Count({ value }: { value: number }) {
  return (
    <span key={value} className="enter min-w-5 rounded-full bg-brass px-1.5 text-center text-xs leading-5 text-onbrass tabular-nums">
      {value}<span className="sr-only">{t(" da vedere", " to see")}</span>
    </span>
  );
}

const tabStyle = "flex min-h-14 w-full flex-auto flex-col items-center justify-center gap-0.5 text-xs font-semibold whitespace-nowrap text-muted transition-colors duration-150 hover:text-ink aria-[current=page]:text-ink lg:h-full lg:flex-none lg:flex-row lg:gap-2 lg:px-2.5 lg:text-base xl:px-3.5";

function TabFace({ icon, label, count }: { icon: Drawing; label: string; count: number }) {
  return (
    <>
      <span className="relative">
        <Glyph name={icon} className="size-6 lg:hidden xl:block xl:size-5" />
        {count > 0 && <span key={count} aria-hidden className="enter absolute -top-1.5 left-3.5 min-w-4.5 rounded-full bg-brass px-1 text-center text-[0.7rem] leading-4.5 text-onbrass tabular-nums lg:hidden">{count}</span>}
      </span>
      {label}
      {count > 0 && <span className="hidden lg:block"><Count key={count} value={count} /></span>}
    </>
  );
}

/** The sections there is no room for. On a wide screen it takes the name of the one that is open. */
function MoreSections({ hidden, view, counts }: { hidden: Section[]; view: View; counts: Partial<Record<View, number>> }) {
  const { isOpen, setIsOpen, box, button, onBlur } = useDropdown();
  const isWide = useIsWide();
  const current = hidden.find((section) => section.view === view);
  const face = isWide ? current : undefined;
  const count = hidden.reduce((sum, section) => sum + (counts[section.view] ?? 0), 0);
  return (
    <div ref={box} data-chosen={current ? "" : undefined} className="relative flex flex-1 lg:flex-none" onBlur={onBlur}>
      <button ref={button} type="button" aria-expanded={isOpen} aria-current={current ? "page" : undefined} className={tabStyle} onClick={() => setIsOpen(!isOpen)}>
        <TabFace icon={face?.icon ?? "more"} label={face?.label ?? t("Altro", "More")} count={count} />
        <Glyph name="down" className={`hidden size-4 transition-[rotate] duration-150 lg:block ${isOpen ? "rotate-180" : ""}`} />
      </button>
      <ul data-open={isOpen || undefined} inert={!isOpen} className="menu absolute right-1 bottom-full z-30 mb-2 grid w-56 rounded-sm border border-line bg-panel p-1 shadow-lg shadow-black/60 max-lg:origin-bottom-right lg:top-full lg:right-0 lg:bottom-auto lg:mt-2">
        {hidden.map((section) => (
          <li key={section.view}>
            <button
              type="button"
              aria-current={section.view === view ? "page" : undefined}
              className="flex min-h-12 w-full items-center gap-3 rounded-sm px-3 text-left font-semibold transition-colors duration-150 hover:bg-raised active:bg-raised aria-[current=page]:text-brass"
              onClick={() => { setIsOpen(false); goToView(section.view); }}
            >
              <Glyph name={section.icon} />
              <span className="flex-1">{section.label}</span>
              {(counts[section.view] ?? 0) > 0 && <Count value={counts[section.view]!} />}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** All of the sections in a column. Put away, the button in the header brings it back. */
function Sidebar({ sections, isOpen, view, counts }: { sections: Section[]; isOpen: boolean; view: View; counts: Partial<Record<View, number>> }) {
  return (
    <nav id="sidebar" aria-label={t("Sezioni", "Sections")} inert={!isOpen} className="sidebar fixed top-16 bottom-0 left-0 z-10 w-56 overflow-y-auto overscroll-contain border-r border-line bg-panel p-2">
      <ul className="grid gap-0.5">
        {sections.map((section) => (
          <li key={section.view}>
            <button
              type="button"
              aria-current={section.view === view ? "page" : undefined}
              className="pressable flex min-h-11 w-full items-center gap-3 rounded-sm px-3 text-left font-semibold text-muted hover:bg-raised hover:text-ink active:bg-raised aria-[current=page]:bg-raised aria-[current=page]:text-brass"
              onClick={() => goToView(section.view)}
            >
              <Glyph name={section.icon} />
              <span className="min-w-0 flex-1 truncate">{section.label}</span>
              {(counts[section.view] ?? 0) > 0 && <Count value={counts[section.view]!} />}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** The game profiles of the account, to go from one to the other */
function ProfileSwitch({ me, onManage }: { me: Me; onManage: () => void }) {
  const others = me.profiles.filter((profile) => profile.id !== me.linkedProfileId && (profile.game || !me.sptOnline));
  const change = useMutation({ mutationFn: openProfile });
  const leave = useMutation({ mutationFn: signOut });
  const isBusy = change.isPending || leave.isPending;
  return (
    <>
      <div className="grid gap-1">
        <h2 className="mb-0.5">{t("Cambia profilo", "Switch profile")}</h2>
        {others.length > 0 && (
          <ul className="-mx-2 grid">
            {others.map(({ id, game }) => (
              <li key={id}>
                <button type="button" disabled={isBusy} aria-busy={change.isPending && change.variables === id} className="flex min-h-12 w-full items-center gap-3 rounded-sm px-2 text-left transition-colors duration-150 hover:bg-raised active:bg-raised disabled:opacity-50" onClick={() => change.mutate(id)}>
                  <Glyph name="person" className="size-5 text-muted" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate leading-tight font-semibold">{profileName(game)}</span>
                    {game && <span className="block truncate text-sm leading-tight text-muted">{profileNote(game)}</span>}
                  </span>
                  <Glyph name="next" className="size-4 text-muted" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <button type="button" className="btn-quiet flex items-center justify-center gap-2" disabled={isBusy} onClick={onManage}><Glyph name="plus" />{t("Aggiungi o gestisci", "Add or manage")}</button>
      </div>
      <div className="grid gap-2 border-t border-line pt-4">
        <button type="button" className="btn-quiet truncate" disabled={isBusy} onClick={() => leave.mutate()}>{t("Esci", "Sign out")}</button>
        {(change.isError || leave.isError) && <Problem>{explain(change.error)}</Problem>}
      </div>
    </>
  );
}

function AccountMenu({ me, connected, nav, onNav, onManage }: { me: Me; connected: boolean; nav: NavPlace; onNav: (place: NavPlace) => void; onManage: () => void }) {
  const { isOpen, setIsOpen, box, button, onBlur } = useDropdown();
  const [theme, setTheme] = useTheme();

  return (
    <div ref={box} className="relative shrink-0" onBlur={onBlur}>
      <button ref={button} type="button" aria-expanded={isOpen} aria-label={t("Account e aspetto", "Account and appearance")} className="btn-bare aria-expanded:bg-raised aria-expanded:text-ink" onClick={() => setIsOpen(!isOpen)}>
        <Glyph name="person" className="size-6" />
      </button>
      <div data-open={isOpen || undefined} inert={!isOpen} className="menu absolute top-full right-0 z-30 mt-2 grid max-h-[calc(100dvh-5rem)] w-72 gap-4 overflow-y-auto overscroll-contain rounded-sm border border-line bg-panel p-4 shadow-lg shadow-black/60">
        <div>
          <p className="truncate font-semibold">{me.profile?.nickname ?? me.username}</p>
          <p className="truncate text-sm text-muted">Account {me.username}{!connected && t(" · riconnessione…", " · reconnecting…")}</p>
        </div>
        <Choice label={t("Lingua", "Language")} value={language} options={languages} onChange={setLanguage} />
        <div className="grid gap-2">
          <Choice<Theme> label={t("Tema", "Theme")} value={theme} onChange={setTheme} options={[{ value: "classic", label: t("Classico", "Classic") }, { value: "oled", label: "OLED" }]} />
          <p className="text-sm text-muted text-pretty">{t("OLED ha il nero vero e colori più morbidi: stanca meno al buio.", "OLED has true black and softer colours: easier on the eyes in the dark.")}</p>
        </div>
        <div className="hidden lg:block">
          <Choice<NavPlace> label={t("Sezioni", "Sections")} value={nav} onChange={onNav} options={[{ value: "side", label: t("Di lato", "At the side") }, { value: "top", label: t("In alto", "At the top") }]} />
        </div>
        <ProfileSwitch me={me} onManage={() => { setIsOpen(false); onManage(); }} />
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

function Shell({ me, onManage }: { me: Me; onManage: () => void }) {
  const connected = useLive();
  const catalog = useCatalog();
  const route = useRoute();
  const { params } = route;
  const sections = me.isAdmin ? adminSections : usualSections;
  const view = route.view === "admin" && !me.isAdmin ? "stash" : route.view;
  const [tradeItem, setTradeItem] = useState<StashItem | null>(null);
  const mail = useMail();
  const trades = useTrades();
  const stash = useStash();
  const news = (trades.data?.trades ?? []).filter((trade) => trade.isNew || (trade.status === "pending" && trade.toId === me.linkedProfileId)).length;
  const hideout = useHideout(false);
  const ready = (hideout.data?.running ?? []).filter((run) => run.ready && run.kind !== "circle").length;
  const counts: Partial<Record<View, number>> = { trades: news, mail: mail.data?.length, hideout: ready };
  const canChange = me.profile !== null && !me.profile.blocked;
  const isWide = useIsWide();
  const hasRoom = useMedia("(width >= 118rem)");
  const shown = hasRoom ? (me.isAdmin ? 10 : sections.length) : isWide ? 6 : 4;
  const [place, setPlace] = useNav();
  // A phone keeps the sections under the thumb
  const isSide = isWide && place.place === "side";
  const nav = useSlider<HTMLElement>(`${view}/${shown}/${isSide}`);
  useScroll(`${view}/${params.tpl ?? ""}/${params.pagina ?? ""}/${params.area ?? ""}/${params.collegati ?? ""}/${params.chiede ?? ""}/${params.calibro ?? ""}/${params.trader ?? ""}/${isWide ? "" : (params.quest ?? "")}`);

  useEffect(() => {
    if (stash.data) rememberStash([...stash.data.items, ...stash.data.worn]);
  }, [stash.data]);
  const waiting = news + (mail.data?.length ?? 0) + ready;
  const title = `${waiting ? `(${waiting}) ` : ""}${sections.find((section) => section.view === view)!.label} · Tarkompanion`;

  return (
    <div className="min-h-dvh pb-24 lg:pb-8">
      <header className="sticky top-0 z-20 grid h-14 grid-cols-[minmax(0,1fr)_auto] items-center gap-4 border-b border-line bg-panel px-4 lg:h-16 data-top:lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]" data-top={isSide ? undefined : ""}>
        <div className="flex min-w-0 items-center gap-2">
          {isSide && (
            <button type="button" aria-expanded={place.isOpen} aria-controls="sidebar" aria-label={t("Sezioni", "Sections")} className="btn-bare -ml-2" onClick={() => setPlace({ isOpen: !place.isOpen })}>
              <Glyph name="menu" className="size-6" />
            </button>
          )}
        <div className="min-w-0">
          <p className="truncate leading-tight font-semibold">{me.profile?.nickname ?? me.username}</p>
          <p className="flex items-center gap-1.5 truncate text-sm leading-tight text-muted">
            <span aria-hidden className={`size-2 shrink-0 rounded-full transition-colors duration-300 ${!connected || !me.sptOnline ? "bg-bad" : me.profile?.playing ? "bg-good" : "bg-muted"}`} />
            <span className="truncate">{!connected ? t("Riconnessione…", "Reconnecting…") : [describeGame(me), me.profile && t(`livello ${me.profile.level}`, `level ${me.profile.level}`)].filter(Boolean).join(", ")}</span>
          </p>
        </div>
        </div>
        {!isSide && <nav ref={nav} aria-label={t("Sezioni", "Sections")} className="fixed inset-x-0 bottom-0 z-20 flex border-t border-line bg-panel pb-[env(safe-area-inset-bottom)] lg:relative lg:inset-auto lg:self-stretch lg:border-0 lg:pb-0">
          <span aria-hidden className="slider -top-px h-0.5 bg-brass lg:top-auto lg:-bottom-px" />
          {sections.slice(0, shown).map(({ view: value, label, icon }) => (
            <div key={value} data-chosen={view === value ? "" : undefined} className="flex flex-1 lg:flex-none">
              <button type="button" aria-current={view === value ? "page" : undefined} onClick={() => goToView(value)} className={tabStyle}>
                <TabFace icon={icon} label={label} count={counts[value] ?? 0} />
              </button>
            </div>
          ))}
          {shown < sections.length && <MoreSections hidden={sections.slice(shown)} view={view} counts={counts} />}
        </nav>}
        <div className="flex items-center justify-end gap-2 sm:gap-3">
          <Wallet />
          {/* A plain link: nothing of PayPal is loaded until it is pressed */}
          <a href="https://www.paypal.com/donate/?hosted_button_id=SFA562QEY6G66" target="_blank" rel="noopener noreferrer" title={t("Sostieni Tarkompanion con PayPal", "Support Tarkompanion with PayPal")} className="btn-quiet flex shrink-0 items-center gap-1.5 text-sm font-semibold max-sm:px-2 sm:gap-2 sm:text-base">
            <Glyph name="heart" className="size-5 fill-current text-bad" />
            Donate
            <span className="sr-only">{t("con PayPal, si apre in un'altra scheda", "with PayPal, opens in another tab")}</span>
          </a>
          <AccountMenu me={me} connected={connected} nav={place.place} onNav={(next) => setPlace({ place: next, isOpen: true })} onManage={onManage} />
        </div>
      </header>
      {isSide && <Sidebar sections={sections} isOpen={place.isOpen} view={view} counts={counts} />}
      <div className={`beside ${isSide && place.isOpen ? "pl-56" : ""}`}>
      <RaidLoading title={title} />
      {!me.sptOnline && <Banner tone="bad">{t("Il server SPT è spento o non risponde.", "The SPT server is off or not answering.")}</Banner>}
      {me.profile?.blocked && !["map", "players", "ammo", "needed", "story", "admin"].includes(view) && (
        <Banner tone="quiet">
          {describeBlock(me.profile)}
        </Banner>
      )}
      <main key={view} className="enter overflow-x-clip p-4 sm:pt-5">
        {view === "admin" && <AdminView />}
        {view !== "admin" && catalog.isPending && <div className="mx-auto max-w-3xl"><Bones label={t("Carico il catalogo…", "Loading the catalogue…")} /></div>}
        {view !== "admin" && catalog.isError && !catalog.items && <Notice tone="bad">{explain(catalog.error)}</Notice>}
        {view !== "admin" && catalog.items &&
          (view === "stash" ? (
            <StashView
              catalog={catalog.items}
              canChange={canChange}
              onFindInFlea={(tpl, kind) => go("flea", fleaParams(kind, tpl))}
              onCompareAmmo={(params) => go("ammo", params)}
              onTrade={(item) => { setTradeItem(item); go("trades"); }}
            />
          ) : view === "trades" ? (
            <TradesView catalog={catalog.items} profileId={me.linkedProfileId} canChange={canChange} first={tradeItem} onComposed={() => setTradeItem(null)} />
          ) : view === "ammo" ? (
            <AmmoView catalog={catalog.items} />
          ) : view === "needed" ? (
            <NeededView catalog={catalog.items} />
          ) : view === "quests" ? (
            <QuestsView catalog={catalog.items} canChange={canChange} />
          ) : view === "story" ? (
            <StoryView catalog={catalog.items} />
          ) : view === "kits" ? (
            <KitsView catalog={catalog.items} canChange={canChange} />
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
      </div>
      <Toast />
    </div>
  );
}

/** Nothing for a moment, since it is nearly always over at once */
const Wait = () => <div role="status" className="grid min-h-dvh place-items-center"><span className="bone size-10 rounded-sm" /><span className="sr-only">{t("Un attimo…", "One moment…")}</span></div>;

function Account() {
  const me = useMe();
  const [isManaging, setIsManaging] = useState(false);
  const profileId = me.data?.linkedProfileId ?? null;
  const first = useRef<string | null>(null);
  // Taken away or deleted while the page was open: what is on it belongs to that one
  useEffect(() => {
    if (first.current && me.data && first.current !== profileId) restart();
    else first.current = profileId;
  }, [me.data, profileId]);
  const isOut = me.error instanceof ApiError && me.error.status === 401;
  useEffect(() => {
    if (isOut) location.reload();
  }, [isOut]);

  if (me.isPending) return <Wait />;
  if (!me.data) return <Notice tone="bad">{explain(me.error)}</Notice>;
  const manage = () => setIsManaging(true);
  if (isManaging) return <LinkProfile me={me.data} onClose={() => setIsManaging(false)} />;
  if (me.data.isAdmin && (me.data.awaited || !profileId)) return <AdminDesk me={me.data} onManage={manage} />;
  if (me.data.awaited) return <AwaitCharacter me={me.data} onManage={manage} />;
  return profileId ? <Shell me={me.data} onManage={manage} /> : <LinkProfile me={me.data} />;
}

function App() {
  const session = authClient.useSession();
  // Signing in ends with a new page. Until then the form stays, or it would vanish in the middle of its way out.
  const wasOut = useRef(false);
  if (!session.isPending && !session.data) wasOut.current = true;
  if (wasOut.current) return <SignIn />;
  if (session.isPending) return <Wait />;
  return <Account key={session.data!.user.id} />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
