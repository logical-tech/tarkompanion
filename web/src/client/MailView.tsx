import type { ActionResult, Mail } from "../shared/types.ts";
import { explain, type Items, reason, useAct, useMail } from "./api.ts";
import { useListMotion } from "./motion.ts";
import { goToView } from "./route.ts";
import { Action, Bones, currencyOf, format, formatTime, Icon, Notice, Problem, tintOf, toast } from "./ui.tsx";
import { t } from "./lang.ts";

const pieces = (count: number) => (count === 1 ? t("1 oggetto non ci stava e resta", "1 item did not fit and stays") : t(`${format(count)} oggetti non ci stavano e restano`, `${format(count)} items did not fit and stay`));
const see = { label: t("Vedi nello stash", "Show in stash"), run: () => goToView("stash") };
const tellCollected = ({ left = 0 }: ActionResult) =>
  left > 0 ? toast(t(`Ritirato, ma ${pieces(left)} qui.`, `Collected, but ${pieces(left)} here.`), { action: see }) : toast(t("Ritirato: è tutto nello stash.", "Collected: everything is in the stash."), { action: see });

/** Money and number of things waiting, before opening anything */
function describeAll(mails: Mail[]) {
  const money = new Map<string, number>();
  let things = 0;
  for (const item of mails.flatMap((mail) => mail.items)) {
    const symbol = currencyOf(item.tpl);
    if (symbol) money.set(symbol, (money.get(symbol) ?? 0) + item.count);
    else things++;
  }
  return [...[...money].map(([symbol, amount]) => `${format(amount)} ${symbol}`), things > 0 && (things === 1 ? t("1 oggetto", "1 item") : t(`${format(things)} oggetti`, `${format(things)} items`))].filter(Boolean).join(" · ");
}

function CollectAll({ mails, canChange }: { mails: Mail[]; canChange: boolean }) {
  const collect = useAct("collect");
  return (
    <div className="mb-2 grid gap-3 rounded-sm border border-line bg-panel p-4">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div>
          <p className="text-lg font-semibold tabular-nums">{describeAll(mails)}</p>
          <p className="text-sm text-muted">{mails.length === 1 ? t("In 1 messaggio", "In 1 message") : t(`In ${format(mails.length)} messaggi`, `In ${format(mails.length)} messages`)}{t(". Quello che non ci sta nello stash resta qui.", ". Whatever does not fit in the stash stays here.")}</p>
        </div>
        <Action className="btn max-sm:w-full" busy={collect.isPending} busyLabel={t("Ritiro…", "Collecting…")} disabled={!canChange} onClick={() => collect.run({ messageId: null }, tellCollected)}>{t("Ritira tutto", "Collect all")}</Action>
      </div>
      {!canChange && <p className="text-sm text-muted">{reason("game_open")}</p>}
      {collect.isError && <Problem>{explain(collect.error)}</Problem>}
    </div>
  );
}

function MailRow({ mail, catalog, canChange }: { mail: Mail; catalog: Items; canChange: boolean }) {
  const collect = useAct("collect");
  return (
    <li data-key={mail.id} className="grid gap-3 border-b border-line bg-ground py-4">
      <div>
        <p className="flex flex-wrap items-baseline justify-between gap-x-4">
          <strong className="font-semibold">{mail.sender ?? t("Sistema", "System")}</strong>
          <span className="text-sm text-muted">
            {formatTime(mail.time * 1000)}
            {mail.expires > 0 && t(` · scade ${formatTime(mail.expires * 1000)}`, ` · expires ${formatTime(mail.expires * 1000)}`)}
          </span>
        </p>
        {mail.text && <p className="line-clamp-3 text-muted">{mail.text}</p>}
      </div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <ul className="flex min-w-0 flex-1 flex-wrap gap-2">
          {mail.items.map((item, index) => {
            const entry = catalog.byId.get(item.tpl);
            const symbol = currencyOf(item.tpl);
            return (
              <li key={index} title={entry?.name} className="flex items-center gap-2 border border-line bg-panel py-1 pr-3 pl-1">
                <span className="grid size-9 shrink-0 place-items-center" style={{ backgroundColor: tintOf(entry) }}><Icon item={entry} className="size-full" /></span>
                {symbol ? `${format(item.count)} ${symbol}` : `${entry?.shortName || t("Oggetto", "Item")}${item.count > 1 ? ` × ${format(item.count)}` : ""}`}
              </li>
            );
          })}
        </ul>
        <Action className="btn-quiet shrink-0" busy={collect.isPending} busyLabel={t("Ritiro…", "Collecting…")} disabled={!canChange} onClick={() => collect.run({ messageId: mail.id }, tellCollected)}>{t("Ritira", "Collect")}</Action>
      </div>
      {collect.isError && <Problem>{explain(collect.error)}</Problem>}
    </li>
  );
}

/** Items and money waiting in the in-game mail: flea income, withdrawn offers, gifts and trades */
export function MailView({ catalog, canChange }: { catalog: Items; canChange: boolean }) {
  const mail = useMail();
  const list = useListMotion<HTMLUListElement>();
  if (mail.isPending) return <div className="mx-auto max-w-3xl"><Bones rows={4} height="h-28" label={t("Carico la posta…", "Loading mail…")} /></div>;
  if (!mail.data) return <Notice tone="bad">{explain(mail.error)}</Notice>;
  if (mail.data.length === 0) return <Notice icon="mail">{t("Niente da ritirare. Qui arrivano gli incassi del flea, i regali e gli scambi.", "Nothing to collect. Flea sales, gifts and trades arrive here.")}</Notice>;
  return (
    <div className="mx-auto max-w-3xl">
      <CollectAll mails={mail.data} canChange={canChange} />
      <ul ref={list} className="relative">
        {mail.data.map((entry) => <MailRow key={entry.id} mail={entry} catalog={catalog} canChange={canChange} />)}
      </ul>
    </div>
  );
}
