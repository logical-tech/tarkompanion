import type { StoryProgress } from "../shared/types.ts";
import { explain, type Items, useStash, useStory } from "./api.ts";
import { Glyph } from "./icons.tsx";
import { t } from "./lang.ts";
import { go, useRoute } from "./route.ts";
import { chapters, commonSteps, type Chapter, type Ending, endings, evidence, type Goal, type Step } from "./storyText.ts";
import { Bones, Icon, Notice, tintOf } from "./ui.tsx";

const SUCCESS = 4;
const FAILED = 5;
const EVIDENCE_NEEDED = 8;
const CASE_GIVEN = "679cdee4ce3a208fee0ad657";
const CASE_KEPT = "68cd7d6d9510d63fdb05a76a";
/** Kerman's first offer: 2 when it was accepted, 3 when refused */
const FIRST_OFFER = "68dc255a8d8c1b4d15d35d83";
const SECOND_REFUSED = "690e6ae5b52cfb6764b616eb";
const SECOND_ACCEPTED = "68eff7ac366b99d2fba579f7";
/** 4 when the player backed out of handing over the evidence */
const EVIDENCE_CHOICE = "68e7e8eb34adb6ab4b111312";
const BTR_STEP = "68e9156369a053d132045c56";
const BTR_ENEMY = "67460662d0fbbc74ca0f7229";
const TRANSIT = "SHO_TRANSIT_25";

type Progress = {
  isDone: (quest: string) => boolean;
  isFailed: (quest: string) => boolean;
  isStarted: (quest: string) => boolean;
  valueOf: (variable: string) => number;
  hasReached: (ending: Ending) => boolean;
  hasGoal: (goal: Goal) => boolean;
  kept: boolean;
  given: boolean;
  evidence: number;
};

function read(data: StoryProgress): Progress {
  const done = new Set(data.others);
  const isDone = (quest: string) => data.quests[quest] === SUCCESS || done.has(quest);
  return {
    isDone,
    isFailed: (quest) => data.quests[quest] === FAILED,
    isStarted: (quest) => (data.quests[quest] ?? 0) >= 2,
    valueOf: (variable) => data.variables[variable] ?? 0,
    hasReached: (ending) => data.endings.includes(ending.id) || ending.achievements.some((id) => data.achievements.includes(id)),
    hasGoal: (goal) => data.achievements.includes(goal.id),
    given: isDone(CASE_GIVEN),
    kept: isDone(CASE_KEPT) && !isDone(CASE_GIVEN),
    evidence: evidence.filter((piece) => (data.variables[piece.variable] ?? 0) > 0).length,
  };
}

/** Why an ending can no longer be reached with the choices made so far */
function closedBy(ending: Ending, progress: Progress): string | null {
  const first = progress.valueOf(FIRST_OFFER);
  if (ending.key === "survivor") return first === 2 ? t("Hai accettato l'aiuto di Kerman.", "You accepted Kerman's help.") : null;
  if (first === 3) return t("Hai rifiutato l'aiuto di Kerman.", "You refused Kerman's help.");
  const hasRefused = progress.valueOf(SECOND_REFUSED) >= 1;
  if (ending.key === "fallen") return !hasRefused && progress.valueOf(SECOND_ACCEPTED) >= 2 ? t("Hai accettato di raccogliere le prove.", "You agreed to gather the evidence.") : null;
  if (hasRefused) return t("Hai rifiutato di raccogliere le prove.", "You refused to gather the evidence.");
  if (ending.key === "savior") {
    if (progress.valueOf(EVIDENCE_CHOICE) === 4) return t("Ti sei tirato indietro sulle prove.", "You backed out on the evidence.");
    if (progress.isDone(BTR_ENEMY) && !progress.isDone(BTR_STEP)) return t("Hai completato \"Choose Your Friends Wisely\", che fa fallire il passo del BTR.", "You completed \"Choose Your Friends Wisely\", which fails the BTR step.");
  }
  return null;
}

function isMet(step: Step, progress: Progress, hasReached: boolean) {
  if (hasReached) return true;
  if (step.ids.includes(TRANSIT)) return false;
  const [variable, sign, value] = step.when?.split(" ") ?? [];
  if (variable && value) {
    const now = progress.valueOf(variable);
    if (sign === "=" ? now === Number(value) : now >= Number(value)) return true;
  }
  return !step.when && step.ids.length > 0 && step.ids.every(progress.isDone);
}

const looks = {
  reached: { icon: "check", tone: "text-good", label: t("Raggiunto", "Reached") },
  open: { icon: "next", tone: "text-brass", label: t("Ancora possibile", "Still possible") },
  closed: { icon: "lock", tone: "text-muted", label: t("Chiuso dalle tue scelte", "Closed by your choices") },
} as const;

function Goals({ title, goals, progress }: { title: string; goals: Goal[]; progress: Progress }) {
  if (goals.length === 0) return null;
  return (
    <section>
      <h3 className="mb-1.5 font-semibold">{title}</h3>
      <ul className="grid gap-1.5">
        {goals.map((goal) => (
          <li key={goal.id} className="flex gap-2.5">
            <Glyph name={progress.hasGoal(goal) ? "check" : "star"} className={`mt-0.5 size-5 ${progress.hasGoal(goal) ? "text-good" : "text-muted"}`} />
            <span className="min-w-0 text-pretty"><span className="font-semibold">{t(...goal.name)}</span><span className="text-muted"> · {t(...goal.about)}{progress.hasGoal(goal) && t(" (già ottenuto)", " (already yours)")}</span></span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Steps({ ending, progress }: { ending: Ending; progress: Progress }) {
  const hasReached = progress.hasReached(ending);
  const steps = [...commonSteps.filter((step) => step.onlyIf !== "case-given" || !progress.kept), ...ending.steps].map((step) => ({ step, met: isMet(step, progress, hasReached) }));
  const next = steps.findIndex(({ met }) => !met);
  return (
    <ol className="grid">
      {steps.map(({ step, met }, index) => (
        <li key={index} className="relative grid grid-cols-[2rem_minmax(0,1fr)] gap-3 pb-5 last:pb-0">
          {index < steps.length - 1 && <span aria-hidden className={`absolute top-8 bottom-0 left-4 w-px ${met ? "bg-good/60" : "bg-line"}`} />}
          <span className={`grid size-8 place-items-center rounded-full border text-sm font-semibold tabular-nums ${met ? "border-good text-good" : index === next ? "border-brass bg-brass text-onbrass" : "border-line text-muted"}`}>
            {met ? <Glyph name="check" className="size-4" /> : index + 1}
          </span>
          <div className="max-w-[65ch] pt-1">
            <p className={`text-pretty ${met ? "text-muted" : ""}`}>{met && <span className="sr-only">{t("Fatto: ", "Done: ")}</span>}{t(...step.text)}</p>
            {step.final && !met && <p className="mt-1 flex items-center gap-1.5 text-sm font-semibold text-brass"><Glyph name="alert" className="size-4" />{t("Scelta definitiva: chiude altri finali", "A choice for good: it closes other endings")}</p>}
          </div>
        </li>
      ))}
    </ol>
  );
}

function Evidence({ progress, catalog, owned }: { progress: Progress; catalog: Items; owned: Set<string> }) {
  return (
    <section>
      <h3 className="font-semibold">{t(`Prove consegnate: ${progress.evidence} di ${evidence.length}`, `Evidence handed over: ${progress.evidence} of ${evidence.length}`)}</h3>
      <p className="mb-2 text-sm text-muted">{t(`Per il finale Salvatore ne servono ${EVIDENCE_NEEDED}. Ognuna arriva da un altro capitolo.`, `The Savior ending needs ${EVIDENCE_NEEDED}. Each comes from another chapter.`)}</p>
      <ul className="grid gap-x-6 sm:grid-cols-2">
        {evidence.map((piece) => {
          const given = progress.valueOf(piece.variable) > 0;
          const chapter = chapters.find((one) => one.id === piece.chapter);
          const item = catalog.byId.get(piece.item);
          return (
            <li key={piece.item} className="flex min-h-12 items-center gap-3 border-b border-line py-1.5">
              <span className="grid size-9 shrink-0 place-items-center border border-line" style={{ backgroundColor: tintOf(item) }}><Icon item={item} className="size-full min-h-0" /></span>
              <span className="min-w-0 flex-1">
                <span className="block leading-tight text-pretty">{t(...piece.name)}</span>
                <span className="block text-sm text-muted">{chapter ? t(...chapter.name) : t("Capitolo non chiaro nei dati di SPT", "Chapter not clear in SPT's data")}</span>
              </span>
              <span className={`text-sm font-semibold ${given ? "text-good" : owned.has(piece.item) ? "text-brass" : "text-muted"}`}>{given ? t("Data", "Given") : owned.has(piece.item) ? t("Ce l'hai", "You have it") : t("Manca", "Missing")}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function EndingDetail({ ending, progress, catalog, owned }: { ending: Ending; progress: Progress; catalog: Items; owned: Set<string> }) {
  const closed = progress.hasReached(ending) ? null : closedBy(ending, progress);
  return (
    <article className="grid grid-cols-1 gap-6">
      <header>
        <h2 className="text-2xl leading-tight font-semibold">{t(...ending.name)}</h2>
        <p className="mt-1 max-w-[65ch] text-pretty text-muted">{t(...ending.about)}.</p>
      </header>
      {closed && <p className="flex gap-2 text-pretty"><Glyph name="lock" className="mt-0.5 size-5 text-muted" /><span>{closed} {t("Con questo personaggio non si torna indietro.", "There is no way back with this character.")}</span></p>}
      {ending.key === "fallen" && progress.kept && !closed && (
        <p className="flex gap-2 text-pretty"><Glyph name="alert" className="mt-0.5 size-5 text-brass" /><span>{t("Hai tenuto la valigetta. A SPT 5.0 mancano i compiti previsti in quel caso, quindi questo finale potrebbe bloccarsi: non l'abbiamo provato.", "You kept the case. SPT 5.0 lacks the tasks for that, so this ending may get stuck: we have not tried it.")}</span></p>
      )}
      <Steps ending={ending} progress={progress} />
      {ending.key === "savior" && <Evidence progress={progress} catalog={catalog} owned={owned} />}
      <section>
        <h3 className="mb-1.5 font-semibold">{t("Da portare a Terminal", "To bring to Terminal")}</h3>
        <ul className="grid gap-1.5">
          {ending.items.map((tpl) => {
            const item = catalog.byId.get(tpl);
            return (
              <li key={tpl} className="flex items-center gap-3">
                <span className="grid size-11 shrink-0 place-items-center border border-line" style={{ backgroundColor: tintOf(item) }}><Icon item={item} className="size-full min-h-0" /></span>
                <span className="min-w-0 flex-1 text-pretty">{item?.name}</span>
                {owned.has(tpl) && <span className="text-sm font-semibold text-good">{t("Ce l'hai", "You have it")}</span>}
              </li>
            );
          })}
        </ul>
      </section>
      <Goals title={t("Altri obiettivi su questa strada", "Other achievements on this road")} goals={ending.extras} progress={progress} />
      <details className="group border-t border-line pt-3">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 font-semibold hover:text-brass"><Glyph name="down" className="size-4 transition-[rotate] duration-150 group-open:rotate-180" />{t("Come va a finire (spoiler)", "How it ends (spoiler)")}</summary>
        <p className="mt-1 max-w-[65ch] text-pretty text-muted">{t(...ending.tale)}</p>
      </details>
    </article>
  );
}

function ChapterRow({ chapter, progress }: { chapter: Chapter; progress: Progress }) {
  const done = chapter.tasks.filter(progress.isDone).length;
  const isOver = progress.isDone(chapter.id) || chapter.last.some(progress.isDone);
  const isOn = !isOver && (progress.isStarted(chapter.id) || done > 0);
  const state = isOver ? { icon: "check", tone: "text-good", label: t("Finito", "Finished") } as const : isOn ? { icon: "next", tone: "text-brass", label: t("In corso", "Going on") } as const : { icon: "minus", tone: "text-muted", label: t("Da iniziare", "Not started") } as const;
  return (
    <li>
      <details className="group border-b border-line">
        <summary className="grid min-h-14 cursor-pointer list-none grid-cols-[1.25rem_minmax(0,1fr)_auto_1rem] items-center gap-3 px-1 py-2 transition-colors duration-150 hover:bg-raised/60">
          <Glyph name={state.icon} className={`size-5 ${state.tone}`} />
          <span className="min-w-0">
            <span className="block leading-tight font-semibold">{t(...chapter.name)}</span>
            <span className={`block text-sm leading-tight ${state.tone}`}>{state.label}</span>
          </span>
          <span className="text-sm text-muted tabular-nums">{t(`${done} passi fatti`, `${done} steps done`)}</span>
          <Glyph name="down" className="size-4 text-muted transition-[rotate] duration-150 group-open:rotate-180" />
        </summary>
        <div className="grid max-w-[65ch] gap-3 pt-1 pb-4 pl-9">
          <p className="text-pretty">{t(...chapter.start)}</p>
          {chapter.needs && <p className="text-pretty text-muted">{t(...chapter.needs)}</p>}
          {chapter.choices.length > 0 && (
            <div>
              <h3 className="font-semibold">{t("Scelte", "Choices")}</h3>
              <ul className="mt-1 grid list-disc gap-1 pl-5 marker:text-muted">
                {chapter.choices.map((choice) => <li key={choice.text[1]} className="text-pretty">{t(...choice.text)}{choice.goal && <span className="text-muted"> {t("Obiettivo", "Achievement")}: {t(...choice.goal.name)}.</span>}</li>)}
              </ul>
            </div>
          )}
          {chapter.goal && <Goals title={t("Finendolo ottieni", "Finishing it gives")} goals={[chapter.goal]} progress={progress} />}
        </div>
      </details>
    </li>
  );
}

export function StoryView({ catalog }: { catalog: Items }) {
  const story = useStory();
  const stash = useStash();
  const { params } = useRoute();
  if (story.isPending) return <div className="mx-auto max-w-3xl"><Bones label={t("Leggo la tua storia…", "Reading your story…")} /></div>;
  if (!story.data) return <Notice tone="bad">{explain(story.error)}</Notice>;

  const progress = read(story.data);
  const owned = new Set([...(stash.data?.items ?? []), ...(stash.data?.worn ?? [])].map((item) => item.tpl));
  const stateOf = (ending: Ending) => (progress.hasReached(ending) ? "reached" : closedBy(ending, progress) ? "closed" : "open");
  const chosen = endings.find((ending) => ending.key === params.finale) ?? endings.find((ending) => stateOf(ending) !== "closed") ?? endings[0]!;
  const first = progress.valueOf(FIRST_OFFER);
  const choices = [
    progress.given ? t("hai dato la valigetta a Prapor", "you gave the case to Prapor") : progress.kept && t("hai tenuto la valigetta", "you kept the case"),
    first === 2 ? t("hai accettato l'aiuto di Kerman", "you accepted Kerman's help") : first === 3 && t("hai rifiutato l'aiuto di Kerman", "you refused Kerman's help"),
  ].filter(Boolean);

  return (
    <div className="mx-auto grid max-w-3xl grid-cols-1 gap-8 lg:max-w-[80rem]">
      <header className="grid gap-2">
        <h1 className="text-2xl font-semibold">{t("Storia", "Story")}</h1>
        <p className="max-w-[70ch] text-pretty text-muted">
          {t("Dieci capitoli e quattro finali. I finali si decidono tutti nel capitolo Il Biglietto; gli altri capitoli servono a raccogliere le prove.", "Ten chapters and four endings. The endings are all decided in the chapter The Ticket; the other chapters are where the evidence is.")}
        </p>
        <p className="max-w-[70ch] text-pretty">{choices.length ? t(`Finora: ${choices.join(", ")}.`, `So far: ${choices.join(", ")}.`) : t("Non hai ancora fatto scelte che chiudono un finale.", "You have not made any choice that closes an ending yet.")}</p>
      </header>

      <section aria-label={t("Finali", "Endings")} className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[17rem_minmax(0,1fr)] lg:gap-10">
        <ul className="grid grid-cols-2 gap-2 lg:sticky lg:top-20 lg:grid-cols-1">
          {endings.map((ending) => {
            const look = looks[stateOf(ending)];
            return (
              <li key={ending.key}>
                <button type="button" aria-pressed={ending === chosen} className="pressable grid h-full min-h-16 w-full content-center gap-0.5 rounded-sm border border-line px-4 py-3 text-left hover:bg-raised aria-pressed:border-brass aria-pressed:bg-raised" onClick={() => go("story", { finale: ending.key }, true)}>
                  <span className="text-lg leading-tight font-semibold">{t(...ending.name)}</span>
                  <span className={`flex items-center gap-1.5 text-sm leading-tight ${look.tone}`}><Glyph name={look.icon} className="size-4 shrink-0" />{look.label}</span>
                </button>
              </li>
            );
          })}
        </ul>
        <div key={chosen.key} className="enter-fade min-w-0"><EndingDetail ending={chosen} progress={progress} catalog={catalog} owned={owned} /></div>
      </section>

      <section>
        <h2 className="mb-2 text-xl font-semibold">{t("Capitoli", "Chapters")}</h2>
        <ul className="border-t border-line">{chapters.map((chapter) => <ChapterRow key={chapter.id} chapter={chapter} progress={progress} />)}</ul>
      </section>
      <p className="max-w-[70ch] text-sm text-pretty text-muted">
        {t("Passi e requisiti vengono dai dati di SPT 5.0, completati con le guide dei giocatori. Alcuni compiti a SPT mancano ancora, quindi qualche passo può andare diversamente.", "Steps and requirements come from SPT 5.0's data, completed with players' guides. SPT still lacks some tasks, so a step may go differently.")}
      </p>
    </div>
  );
}
