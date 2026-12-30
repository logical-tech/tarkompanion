import type { ReactNode } from "react";
import type { UpdateMode, UpdateState } from "../shared/types.ts";
import { useAdminAct } from "./AdminView.tsx";
import { explain, useUpdates } from "./api.ts";
import { Glyph } from "./icons.tsx";
import { locale, t } from "./lang.ts";
import { Action, Bones, formatDay, Notice, Problem } from "./ui.tsx";

const modes: { value: UpdateMode; label: string; note: string }[] = [
  { value: "install", label: t("Installa da solo", "Install by itself"), note: t("Scarica la versione nuova e la mette al suo posto quando chiudi il server SPT.", "Downloads the new version and puts it in place when you close the SPT server.") },
  { value: "tell", label: t("Avvisami e basta", "Only tell me"), note: t("Controlla ogni 12 ore. Scarica solo se lo chiedi tu.", "Checks every 12 hours. Downloads only when you ask.") },
  { value: "never", label: t("Mai", "Never"), note: t("Non contatta GitHub. Aggiorni a mano.", "Does not contact GitHub. You update by hand.") },
];
const problems: Record<NonNullable<UpdateState["problem"]>, string> = {
  check: t("GitHub non risponde. Riprovo più tardi da solo.", "GitHub is not answering. It will be tried again later."),
  download: t("Il download non è riuscito. Non è cambiato niente.", "The download did not work. Nothing has changed."),
  install: t("L'installazione non è riuscita e tutto è rimasto come prima. Riprovo alla prossima chiusura del server.", "The update could not be installed, and everything is as before. It will be tried again the next time the server closes."),
};
const byHand: Record<"source" | "files" | "spt", string> = {
  source: t("Questa copia gira dai sorgenti, quindi non si aggiorna da sola.", "This copy runs from the source, so it does not update by itself."),
  files: t("Questa versione va scaricata a mano dalla pagina su GitHub.", "This version has to be downloaded by hand from its page on GitHub."),
  spt: t("È fatta per un'altra versione di SPT: aggiorna prima SPT, poi scaricala a mano.", "It is made for another version of SPT: update SPT first, then download it by hand."),
};
const time = new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
const inMegabytes = (bytes: number) => `${Math.round(bytes / 1_000_000)} MB`;

function Status({ mark, title, children, action }: { mark: "check" | "download" | "alert"; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div key={title} className="enter-fade flex flex-wrap items-center gap-x-4 gap-y-3 rounded-sm border border-line bg-panel p-4">
      <Glyph name={mark} className={`size-6 ${mark === "check" ? "text-good" : "text-brass"}`} />
      <div className="min-w-52 flex-1">
        <h2 className="text-lg leading-snug font-semibold">{title}</h2>
        <div className="text-sm text-pretty text-muted">{children}</div>
      </div>
      {action && <div className="flex flex-wrap gap-2">{action}</div>}
    </div>
  );
}

export function UpdatesView() {
  const updates = useUpdates();
  const choose = useAdminAct("updates/mode");
  const check = useAdminAct("updates/check");
  const install = useAdminAct("updates/install");
  const cancel = useAdminAct("updates/cancel");
  if (!updates.data) return updates.isError ? <Notice tone="bad">{explain(updates.error)}</Notice> : <Bones rows={3} label={t("Carico…", "Loading…")} />;

  const { current, mode, checkedAt, latest, ready, installed, work, progress, problem } = updates.data;
  const chosen = choose.isPending ? choose.variables.mode : mode;
  const error = [choose, check, install, cancel].find((act) => act.isError)?.error;
  const notes = latest && <a href={latest.notes} target="_blank" rel="noopener noreferrer" className="btn-quiet grid place-items-center">{t("Cosa cambia", "What's new")}<span className="sr-only">{t(", si apre in un'altra scheda", ", opens in another tab")}</span></a>;

  return (
    <div className="grid gap-5">
      {ready ? (
        <Status mark="download" title={t(`La ${ready} è pronta`, `${ready} is ready`)} action={<>{notes}<Action className="btn-quiet" busy={cancel.isPending} busyLabel={t("Annullo…", "Cancelling…")} onClick={() => cancel.mutate({})}>{t("Annulla", "Cancel")}</Action></>}>
          {t("Si installa da sola quando chiudi il server SPT. Alla riapertura c'è già.", "It installs itself when you close the SPT server. The next time you open it, it is there.")}
        </Status>
      ) : work === "download" ? (
        <Status mark="download" title={t(`Scarico la ${latest?.version ?? ""}`, `Downloading ${latest?.version ?? ""}`)}>
          <span className="tabular-nums">{Math.floor(progress * 100)}%{latest && t(` di ${inMegabytes(latest.size)}`, ` of ${inMegabytes(latest.size)}`)}</span>
          <div role="progressbar" aria-label={t("Download", "Download")} aria-valuenow={Math.floor(progress * 100)} aria-valuemin={0} aria-valuemax={100} className="meter mt-2 h-1 overflow-hidden bg-raised"><div className="h-full bg-brass" style={{ transform: `scaleX(${progress})` }} /></div>
        </Status>
      ) : latest ? (
        <Status mark="alert" title={t(`È uscita la ${latest.version}`, `${latest.version} is out`)} action={<>{notes}{!latest.byHand && <Action busy={install.isPending} busyLabel={t("Un attimo…", "One moment…")} onClick={() => install.mutate({})}>{t("Scarica e installa", "Download and install")}</Action>}</>}>
          {t(`Hai la ${current}. `, `You have ${current}. `)}{latest.byHand ? byHand[latest.byHand] : t(`Pesa ${inMegabytes(latest.size)}.`, `It weighs ${inMegabytes(latest.size)}.`)}
        </Status>
      ) : (
        <Status mark="check" title={`Tarkompanion ${current}`} action={mode && mode !== "never" && <Action className="btn-quiet" busy={check.isPending || work === "check"} busyLabel={t("Controllo…", "Checking…")} onClick={() => check.mutate({})}>{t("Controlla ora", "Check now")}</Action>}>
          {mode === null || mode === "never" || !checkedAt ? t("Non è stato cercato niente di nuovo.", "Nothing new has been looked for.") : t(`È l'ultima versione. Controllato il ${time.format(checkedAt)}.`, `This is the latest version. Checked on ${time.format(checkedAt)}.`)}
          {installed && ` ${t(`Installata da qui il ${formatDay(installed.at)}.`, `Installed from here on ${formatDay(installed.at)}.`)}`}
        </Status>
      )}
      {problem && <Problem>{problems[problem]}</Problem>}
      {error && <Problem>{explain(error)}</Problem>}

      <fieldset className="grid gap-2">
        <legend className="mb-2 text-lg font-semibold">{mode === null ? t("Vuoi che Tarkompanion si aggiorni?", "Should Tarkompanion update itself?") : t("Versioni nuove", "New versions")}</legend>
        {modes.map(({ value, label, note }) => (
          <label key={value} className="flex cursor-pointer items-start gap-3 rounded-sm border border-line p-3 transition-colors duration-150 hover:bg-raised has-checked:border-brass has-checked:bg-panel has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-brass">
            <input type="radio" name="update-mode" value={value} checked={chosen === value} disabled={choose.isPending} onChange={() => choose.mutate({ mode: value })} className="mt-1 size-4 accent-brass outline-none" />
            <span>
              <span className="block font-semibold">{label}</span>
              <span className="block text-sm text-pretty text-muted">{note}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="grid gap-2 text-sm text-pretty text-muted">
        <p>{t("Il controllo legge la pagina pubblica dei rilasci su GitHub. GitHub vede il tuo indirizzo IP, come per ogni sito, e nient'altro: né account, né profili, né la versione che hai.", "The check reads the public release page on GitHub. GitHub sees your IP address, as any website does, and nothing else: no accounts, no profiles, not even the version you have.")}</p>
        <p>{t("Si aggiornano il server e il gioco di questo PC. Gli amici devono ancora copiare a mano la cartella BepInEx nuova sul loro.", "The server and the game on this PC are updated. Your friends still have to copy the new BepInEx folder to theirs by hand.")}</p>
      </div>
    </div>
  );
}
