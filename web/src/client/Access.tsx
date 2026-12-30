import { useMutation } from "@tanstack/react-query";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import type { Me } from "../shared/types.ts";
import { authClient, claimLink, confirmLink, explain, queryClient, startLink, unlinkProfile, useNewcomers, useProfiles } from "./api.ts";
import { AdminView, profileName, profileNote } from "./AdminView.tsx";
import { Action, Bones, Choice, Confirm, Notice, Problem, Toast } from "./ui.tsx";
import { isStill } from "./motion.ts";
import { Scene, useBackdrop } from "./Scene.tsx";
import { openProfile, restart, signOut } from "./session.ts";
import { t } from "./lang.ts";

/** The steps after signing in, before a stash is open */
function Card({ title, intro, children }: { title: string; intro: string; children: ReactNode }) {
  const backdrop = useBackdrop(true);
  return (
    <Scene backdrop={backdrop} isDense>
      <div key={title} className="enter grid gap-6">
        <header className="grid gap-2">
          <h1 className="text-3xl font-semibold text-balance">{title}</h1>
          <p className="text-muted text-pretty">{intro}</p>
        </header>
        {children}
      </div>
    </Scene>
  );
}

const signInErrors: Record<string, string> = {
  INVALID_USERNAME_OR_PASSWORD: t("Nome o password sbagliati.", "Wrong name or password."),
  INVALID_EMAIL_OR_PASSWORD: t("Email o password sbagliate.", "Wrong email or password."),
  USERNAME_IS_ALREADY_TAKEN: t("Questo nome è già in uso.", "This name is already taken."),
  USERNAME_IS_ALREADY_TAKEN_PLEASE_TRY_ANOTHER: t("Questo nome è già in uso.", "This name is already taken."),
  USER_ALREADY_EXISTS: t("Questo nome è già in uso.", "This name is already taken."),
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: t("Questo nome è già in uso.", "This name is already taken."),
  INVALID_USERNAME: t("Usa solo lettere, numeri, punti e trattini bassi.", "Use only letters, numbers, dots and underscores."),
  USERNAME_TOO_SHORT: t("Il nome deve avere almeno 3 caratteri.", "The name needs at least 3 characters."),
  PASSWORD_TOO_SHORT: t("La password deve avere almeno 8 caratteri.", "The password needs at least 8 characters."),
};

/** How long the way down to the map takes, before the page of the profile opens */
const DIVE = 950;
const wait = (milliseconds: number) => new Promise((done) => setTimeout(done, milliseconds));

const Wordmark = () => (
  <h1 aria-label="Tarkompanion" className="wordmark">
    {[..."Tarkompanion"].map((letter, index) => <span key={index} aria-hidden style={{ animationDelay: `${200 + index * 28}ms` }}>{letter}</span>)}
  </h1>
);

type Way = "known" | "new";

export function SignIn() {
  const backdrop = useBackdrop(false);
  const [way, setWay] = useState<Way>("known");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [isLeaving, setIsLeaving] = useState(false);
  const [isShown, setIsShown] = useState(false);
  const [hasCaps, setHasCaps] = useState(false);
  const password = useRef<HTMLInputElement>(null);
  const isNew = way === "new";

  // While the server answers the land keeps searching
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => backdrop.wave(), 550);
    return () => clearInterval(timer);
  }, [busy]);

  const refuse = async () => {
    for (let count = 0; count < 3; count++) {
      backdrop.wave(0, true);
      await wait(110);
    }
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const username = String(form.get("username")).trim();
    const secret = String(form.get("password"));
    setBusy(true);
    setError("");
    const result = await (isNew
      ? // Better Auth wants an email. Nobody is ever written to, so one is made from the name
        authClient.signUp.email({ username, password: secret, name: username, email: `${username.toLowerCase()}@webflea.local` })
      : // The administrator has an email, the others a name
        username.includes("@")
        ? authClient.signIn.email({ email: username, password: secret })
        : authClient.signIn.username({ username, password: secret })
    ).catch(() => ({ error: { code: "", status: 0 } }));
    if (result.error) {
      const { code, status } = result.error;
      setBusy(false);
      setError(
        status === 429
          ? t("Troppi tentativi. Aspetta un attimo e riprova.", "Too many attempts. Wait a moment and try again.")
          : (signInErrors[code ?? ""] ?? t("Accesso non riuscito. Riprova.", "Could not sign in. Try again.")),
      );
      void refuse();
      password.current?.select();
      return;
    }
    // Still busy, so nothing can be pressed on the way
    setIsLeaving(true);
    backdrop.look("dive");
    if (!isStill()) await wait(DIVE);
    restart();
  };

  return (
    <Scene backdrop={backdrop} isLeaving={isLeaving}>
      <header>
        <Wordmark />
        <p className="scene-in mt-3 max-w-xs text-pretty text-muted" style={{ animationDelay: "520ms" }}>{t("Stash, mercato e mappe del vostro server SPT, dal browser.", "The stash, market and maps of your SPT server, in the browser.")}</p>
      </header>
      <form onSubmit={submit} onInvalidCapture={() => backdrop.wave(0, true)} className="scene-in grid gap-4" style={{ animationDelay: "640ms" }}>
        <Choice hideLabel wide label={t("Hai già un account?", "Do you have an account?")} value={way} options={[{ value: "known", label: t("Entra", "Sign in") }, { value: "new", label: t("Primo accesso", "First time") }]} onChange={(next) => { setWay(next); setError(""); backdrop.look(next === "new" ? "third" : "all"); }} />
        <div className="grid gap-1.5">
          <label htmlFor="sign-name">{isNew ? t("Nome utente", "Username") : t("Nome utente o email", "Username or email")}</label>
          <input id="sign-name" name="username" className="field h-12" autoFocus autoComplete="username" autoCapitalize="none" spellCheck={false} required minLength={3} onFocus={() => backdrop.look("first")} onInput={(event) => backdrop.wave(event.currentTarget.value.length)} {...(isNew && { maxLength: 24, pattern: "[A-Za-z0-9_.]+", title: t("Lettere, numeri, punti e trattini bassi", "Letters, numbers, dots and underscores") })} />
        </div>
        <div className="grid">
          <label htmlFor="sign-password" className="mb-1.5">Password</label>
          <div className="relative">
            <input ref={password} id="sign-password" name="password" type={isShown ? "text" : "password"} className="field h-12 w-full pr-24" autoComplete={isNew ? "new-password" : "current-password"} autoCapitalize="none" spellCheck={false} required minLength={8} aria-describedby={isNew ? "sign-hint" : undefined} onFocus={() => backdrop.look("second")} onBlur={() => setHasCaps(false)} onKeyUp={(event) => setHasCaps(event.getModifierState("CapsLock"))} onInput={(event) => backdrop.wave(event.currentTarget.value.length)} />
            <button type="button" className="pressable absolute inset-y-0.5 right-0.5 min-w-20 rounded-sm px-3 text-sm text-muted hover:text-ink" aria-pressed={isShown} aria-label={t("Mostra la password", "Show the password")} onClick={() => setIsShown(!isShown)}>{isShown ? t("Nascondi", "Hide") : t("Mostra", "Show")}</button>
          </div>
          <div className="unfold" data-open={hasCaps || undefined} aria-live="polite"><p className="text-sm text-brass"><span className="block pt-1.5">{hasCaps && t("Il blocco maiuscole è attivo.", "Caps Lock is on.")}</span></p></div>
          <div className="unfold" data-open={isNew || undefined} aria-hidden={!isNew}><p id="sign-hint" className="text-sm text-pretty text-muted"><span className="block pt-1.5">{t("Almeno 8 caratteri. L'account vale solo su questo sito: non usare la password di Tarkov.", "At least 8 characters. This account is only for this site: don't use your Tarkov password.")}</span></p></div>
          <div className="unfold" data-open={!!error || undefined}><div>{error && <div className="pt-3"><Problem>{error}</Problem></div>}</div></div>
        </div>
        <Action type="submit" className="btn h-12" busy={busy} busyLabel={t("Un attimo…", "One moment…")}>{isNew ? t("Crea account", "Create account") : t("Entra", "Sign in")}</Action>
      </form>
    </Scene>
  );
}

/** The way out of a page that has no menu */
function SignOut() {
  const leave = useMutation({ mutationFn: signOut });
  return (
    <>
      <button type="button" className="btn-quiet" disabled={leave.isPending} onClick={() => leave.mutate()}>{t("Esci", "Sign out")}</button>
      {leave.isError && <Problem>{explain(null)}</Problem>}
    </>
  );
}

/** The profiles this account already has, to open one or let it go */
function OwnProfiles({ me }: { me: Me }) {
  const open = useMutation({ mutationFn: openProfile });
  const unlink = useMutation({ mutationFn: unlinkProfile, onSuccess: () => queryClient.invalidateQueries() });
  const isBusy = open.isPending || unlink.isPending;
  if (!me.profiles.length) return null;
  return (
    <section className="grid gap-2">
      <h2 className="font-semibold">{t("I tuoi profili", "Your profiles")}</h2>
      <ul className="divide-y divide-line border-y border-line">
        {me.profiles.map(({ id, game }) => (
          <li key={id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-2.5">
            <span className="min-w-32 flex-1">
              <span className="block truncate font-semibold">{profileName(game)}</span>
              <span className="block truncate text-sm text-muted">{game ? profileNote(game) : me.sptOnline ? t("Eliminato dal launcher", "Deleted in the launcher") : t("Server SPT spento", "SPT server off")}</span>
            </span>
            <span className="flex gap-2">
              <Confirm busy={isBusy} label={t("Scollega", "Unlink")} sure={t("Sicuro?", "Sure?")} onConfirm={() => unlink.mutate(id)} />
              {id === me.linkedProfileId
                ? <span className="grid min-w-16 place-items-center text-sm text-brass">{t("In uso", "In use")}</span>
                : (game || !me.sptOnline) && <button type="button" className="btn-quiet min-w-16" aria-label={t(`Apri ${profileName(game)}`, `Open ${profileName(game)}`)} disabled={isBusy} onClick={() => open.mutate(id)}>{t("Apri", "Open")}</button>}
            </span>
          </li>
        ))}
      </ul>
      {(open.isError || unlink.isError) && <Problem>{explain(open.error ?? unlink.error)}</Problem>}
    </section>
  );
}

/** Linked before the game has made its character. It goes away by itself when that is done. */
export function AwaitCharacter({ me, onManage }: { me: Me; onManage: () => void }) {
  const profile = me.awaited!;
  return (
    <Card title={t(`${profile.name} è collegato`, `${profile.name} is linked`)} intro={t("Avvia il gioco dal launcher e scegli fazione, volto e nome. Appena il personaggio esiste, qui si apre il suo stash.", "Start the game from the launcher and choose faction, face and name. As soon as the character exists, its stash opens here.")}>
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 border border-line bg-panel p-4">
        <dt className="text-muted">{t("Edizione", "Edition")}</dt>
        <dd className="text-right font-semibold">{profile.edition}</dd>
        <dt className="text-muted">{t("Introduzione", "Introduction")}</dt>
        <dd className="text-right font-semibold">{profile.skipsIntro ? t("Saltata", "Skipped") : t("Da giocare", "To be played")}</dd>
      </dl>
      <p role="status" className="flex items-center gap-3 text-muted"><span aria-hidden className="bone size-3 rounded-full" />{t("In attesa del personaggio…", "Waiting for the character…")}</p>
      <button type="button" className="btn-quiet" onClick={onManage}>{t("Gestisci profili", "Manage profiles")}</button>
      <SignOut />
    </Card>
  );
}

/** The administrator can work without a profile in use, which the usual page is all about */
export function AdminDesk({ me, onManage }: { me: Me; onManage: () => void }) {
  return (
    <div className="min-h-dvh">
      <header className="flex h-14 items-center justify-between gap-3 border-b border-line bg-panel px-4 lg:h-16">
        <p className="min-w-0 truncate font-semibold">{me.awaited ? t(`${me.awaited.name}: personaggio da creare`, `${me.awaited.name}: no character yet`) : me.username}</p>
        <div className="flex shrink-0 gap-2">
          <button type="button" className="btn-quiet" onClick={onManage}>{t("I miei profili", "My profiles")}</button>
          <SignOut />
        </div>
      </header>
      <main className="enter p-4 sm:pt-6"><AdminView /></main>
      <Toast />
    </div>
  );
}

/** To choose the first profile, or to add and leave others. Then there is a page to go back to. */
export function LinkProfile({ me, onClose }: { me: Me; onClose?: () => void }) {
  const profiles = useProfiles();
  const [profileId, setProfileId] = useState("");
  const [code, setCode] = useState("");
  const start = useMutation({ mutationFn: startLink });
  const confirm = useMutation({
    mutationFn: confirmLink,
    onSuccess: restart,
  });
  const chosen = profiles.data?.find((profile) => profile.id === profileId);
  const newcomers = useNewcomers();
  const claim = useMutation({
    mutationFn: claimLink,
    onSuccess: restart,
  });
  const fresh = newcomers.data ?? [];
  // One that is new already has its own button
  const known = profiles.data?.filter((profile) => !me.isAdmin && ![...fresh, ...me.profiles].some((other) => other.id === profile.id));

  if (start.isSuccess && chosen)
    return (
      <Card title={t("Scrivi il codice", "Enter the code")} intro={t(`Abbiamo mandato un codice a ${chosen.nickname}. In gioco apri i messaggi: arriva dal sistema.`, `We sent a code to ${chosen.nickname}. Open your messages in game: it comes from the system.`)}>
        <form className="grid gap-4" onSubmit={(event) => { event.preventDefault(); confirm.mutate(code); }}>
          <label className="grid gap-1.5">
            {t("Codice di 6 cifre", "6-digit code")}
            <input className="field text-center text-2xl tracking-[0.4em] tabular-nums" inputMode="numeric" autoComplete="one-time-code" maxLength={6} pattern="[0-9]{6}" required autoFocus value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))} />
          </label>
          {confirm.isError && <Problem>{explain(confirm.error)}</Problem>}
          <Action type="submit" busy={confirm.isPending} busyLabel={t("Controllo…", "Checking…")} disabled={code.length < 6}>{t("Collega profilo", "Link profile")}</Action>
        </form>
        <button type="button" className="btn-quiet" onClick={() => { start.reset(); confirm.reset(); setCode(""); }}>
          {t("Torna ai profili", "Back to profiles")}
        </button>
      </Card>
    );

  return (
    <Card
      title={me.profiles.length || me.isAdmin ? t("Profili di gioco", "Game profiles") : t("Quale profilo è il tuo?", "Which profile is yours?")}
      intro={me.profiles.length || me.isAdmin ? t("Un account può avere più profili. Passi dall'uno all'altro dal menu in alto a destra.", "One account can have several profiles. Switch between them from the menu at the top right.") : t("Ti mandiamo un codice nei messaggi di gioco, così nessuno può collegarsi al profilo di un altro.", "We send a code to your in-game messages, so nobody can link to someone else's profile.")}
    >
      <OwnProfiles me={me} />
      {fresh.length > 0 && (
        <section className="enter grid gap-2">
          <h2 className="font-semibold">{me.isAdmin ? t("Profili liberi", "Free profiles") : t("Appena creati nel launcher", "Just made in the launcher")}</h2>
          <ul className="grid gap-2">
            {fresh.map((newcomer) => (
              <li key={newcomer.id} className="flex items-center justify-between gap-3 border border-line bg-panel p-3">
                <span className="grid min-w-0">
                  <span className="truncate font-semibold">{newcomer.name}</span>
                  <span className="truncate text-sm text-muted">{newcomer.edition}{newcomer.skipsIntro && t(", senza introduzione", ", without introduction")}</span>
                </span>
                <button type="button" className="btn-quiet shrink-0" aria-label={t(`${newcomer.name} è mio`, `${newcomer.name} is mine`)} disabled={claim.isPending} onClick={() => claim.mutate(newcomer.id)}>{t("È mio", "It's mine")}</button>
              </li>
            ))}
          </ul>
          <p className="text-sm text-pretty text-muted">{me.isAdmin ? t("Come amministratore li colleghi senza codice.", "As the administrator you link them without a code.") : t("Si collegano senza codice. Prendi solo i tuoi.", "They link without a code. Take only your own.")}</p>
          {claim.isError && <Problem>{explain(claim.error)}</Problem>}
        </section>
      )}
      {profiles.isPending && <Bones rows={2} height="h-14" label={t("Carico i profili…", "Loading profiles…")} />}
      {profiles.isError && <Notice tone="bad">{explain(profiles.error)}</Notice>}
      {known?.length === 0 && fresh.length === 0 && me.profiles.length === 0 && <Notice>{t("Sul server non c'è ancora nessun profilo. Creane uno nel launcher: compare qui da solo.", "There are no profiles on this server yet. Make one in the launcher: it shows up here by itself.")}</Notice>}
      {!!known?.length && <section className="grid gap-2">
      {me.profiles.length > 0 && <h2 className="font-semibold">{t("Collega un altro profilo", "Link another profile")}</h2>}
      <ul className="grid gap-2">
        {known.map((profile) => (
          <li key={profile.id}>
            <button
              type="button"
              disabled={profile.linked || start.isPending}
              onClick={() => { setProfileId(profile.id); start.mutate(profile.id); }}
              className="btn-quiet flex w-full items-center justify-between gap-3 bg-panel py-3 text-left"
            >
              <span className="min-w-0 truncate font-semibold">{profile.nickname}</span>
              <span className="shrink-0 text-sm text-muted">
                {profile.linked ? t("Già collegato", "Already linked") : t(`${profile.side ?? ""} · livello ${profile.level}`, `${profile.side ?? ""} · level ${profile.level}`)}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {me.profiles.length > 0 && <p className="text-sm text-pretty text-muted">{t("Il codice arriva nei messaggi di gioco di quel profilo.", "The code arrives in the in-game messages of that profile.")}</p>}
      </section>}
      {start.isError && <Problem>{explain(start.error)}</Problem>}
      {onClose ? <button type="button" className="btn-quiet" onClick={onClose}>{t("Indietro", "Back")}</button> : <SignOut />}
    </Card>
  );
}
