import { useMutation } from "@tanstack/react-query";
import { type FormEvent, type ReactNode, useState } from "react";
import { authClient, confirmLink, explain, queryClient, startLink, useProfiles } from "./api.ts";
import { Action, Bones, Choice, Notice, Problem } from "./ui.tsx";
import { language, languages, setLanguage, t } from "./lang.ts";

function Card({ title, intro, children }: { title: string; intro: string; children: ReactNode }) {
  return (
    <main key={title} className="enter mx-auto grid min-h-dvh w-full max-w-md content-center gap-6 p-5">
      <header className="grid gap-2">
        <h1 className="text-3xl font-semibold text-balance">{title}</h1>
        <p className="text-muted text-pretty">{intro}</p>
      </header>
      {children}
      <div className="justify-self-center">
        <Choice hideLabel label={t("Lingua", "Language")} value={language} options={languages} onChange={setLanguage} />
      </div>
    </main>
  );
}

const signInErrors: Record<string, string> = {
  INVALID_USERNAME_OR_PASSWORD: t("Nome o password sbagliati.", "Wrong name or password."),
  USERNAME_IS_ALREADY_TAKEN: t("Questo nome è già in uso.", "This name is already taken."),
  USERNAME_IS_ALREADY_TAKEN_PLEASE_TRY_ANOTHER: t("Questo nome è già in uso.", "This name is already taken."),
  USER_ALREADY_EXISTS: t("Questo nome è già in uso.", "This name is already taken."),
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: t("Questo nome è già in uso.", "This name is already taken."),
  INVALID_USERNAME: t("Usa solo lettere, numeri, punti e trattini bassi.", "Use only letters, numbers, dots and underscores."),
  USERNAME_TOO_SHORT: t("Il nome deve avere almeno 3 caratteri.", "The name needs at least 3 characters."),
  PASSWORD_TOO_SHORT: t("La password deve avere almeno 8 caratteri.", "The password needs at least 8 characters."),
};

export function SignIn() {
  const [isNew, setIsNew] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const username = String(form.get("username")).trim();
    const password = String(form.get("password"));
    setBusy(true);
    setError("");
    const result = await (isNew
      ? // Better Auth wants an email. Nobody is ever written to, so one is made from the name
        authClient.signUp.email({ username, password, name: username, email: `${username.toLowerCase()}@webflea.local` })
      : authClient.signIn.username({ username, password })
    ).catch(() => ({ error: { code: "", status: 0 } }));
    setBusy(false);
    if (result.error) {
      const { code, status } = result.error;
      setError(
        status === 429
          ? t("Troppi tentativi. Aspetta un attimo e riprova.", "Too many attempts. Wait a moment and try again.")
          : (signInErrors[code ?? ""] ?? t("Accesso non riuscito. Riprova.", "Could not sign in. Try again.")),
      );
      return;
    }
    queryClient.clear();
  };

  return (
    <Card
      title={isNew ? t("Crea il tuo account", "Create your account") : t("Entra in Tarkompanion", "Sign in to Tarkompanion")}
      intro={t("Stash e mercato del vostro server SPT, dal browser. L'account è solo di questo sito: non usare la password di Tarkov.", "The stash and market of your SPT server, in the browser. This account is only for this site: don't use your Tarkov password.")}
    >
      <form onSubmit={submit} className="grid gap-4">
        <label className="grid gap-1.5">
          {t("Nome utente", "Username")}
          <input name="username" className="field" autoComplete="username" autoCapitalize="none" required minLength={3} maxLength={24} pattern="[A-Za-z0-9_.]+" title={t("Lettere, numeri, punti e trattini bassi", "Letters, numbers, dots and underscores")} />
        </label>
        <label className="grid gap-1.5">
          Password
          <input name="password" type="password" className="field" autoComplete={isNew ? "new-password" : "current-password"} required minLength={8} />
        </label>
        {error && <Problem>{error}</Problem>}
        <Action type="submit" busy={busy} busyLabel={t("Un attimo…", "One moment…")}>{isNew ? t("Crea account", "Create account") : t("Entra", "Sign in")}</Action>
      </form>
      <button type="button" className="btn-quiet" onClick={() => { setIsNew(!isNew); setError(""); }}>
        {isNew ? t("Ho già un account", "I already have an account") : t("È la prima volta: crea un account", "First time here: create an account")}
      </button>
    </Card>
  );
}

export function LinkProfile() {
  const profiles = useProfiles();
  const [profileId, setProfileId] = useState("");
  const [code, setCode] = useState("");
  const start = useMutation({ mutationFn: startLink });
  const confirm = useMutation({
    mutationFn: confirmLink,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["me"] }),
  });
  const chosen = profiles.data?.find((profile) => profile.id === profileId);
  const signOut = () => authClient.signOut().then(() => queryClient.clear());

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
    <Card title={t("Quale profilo è il tuo?", "Which profile is yours?")} intro={t("Ti mandiamo un codice nei messaggi di gioco, così nessuno può collegarsi al profilo di un altro.", "We send a code to your in-game messages, so nobody can link to someone else's profile.")}>
      {profiles.isPending && <Bones rows={2} height="h-14" label={t("Carico i profili…", "Loading profiles…")} />}
      {profiles.isError && <Notice tone="bad">{explain(profiles.error)}</Notice>}
      {profiles.data?.length === 0 && <Notice>{t("Sul server non c'è ancora nessun personaggio. Creane uno in gioco.", "There are no characters on this server yet. Create one in game.")}</Notice>}
      <ul className="grid gap-2">
        {profiles.data?.map((profile) => (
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
      {start.isError && <Problem>{explain(start.error)}</Problem>}
      <button type="button" className="btn-quiet" onClick={signOut}>{t("Esci", "Sign out")}</button>
    </Card>
  );
}
