import { type ReactNode, useEffect, useMemo, useState } from "react";
import { type StashItem, TRADE_LIMITS, type Trade, type TradePlayer, type TradeWish } from "../shared/types.ts";
import { explain, type Items, reason, useStash, useTradeAct, useTrades } from "./api.ts";
import { useLast, useListMotion } from "./motion.ts";
import { goToView } from "./route.ts";
import { Action, Bones, currencyOf, describeCondition, format, formatTime, Icon, Notice, NumberField, Problem, SearchField, Sheet, tintOf, toast } from "./ui.tsx";
import { t } from "./lang.ts";

const ROUBLES = "5449016a4bdc2d6f028b456f";
type Picked = { id: string; count: number };

/** Items that can change hands: lying in a grid, not locked and with nothing inside */
function useOwned() {
  const stash = useStash();
  return useMemo(() => {
    const items = stash.data?.items ?? [];
    const full = new Set(items.filter((item) => item.x != null).map((item) => item.parent));
    return {
      roubles: stash.data?.money[ROUBLES] ?? 0,
      items: items.filter((item) => item.x != null && !item.fixed && !full.has(item.id) && item.tpl !== ROUBLES),
    };
  }, [stash.data]);
}

const describeItem = (item: { fir: boolean; condition: StashItem["condition"]; parts?: unknown[] }) =>
  [
    describeCondition(item.condition) && t(`Condizione ${describeCondition(item.condition)}`, `Condition ${describeCondition(item.condition)}`),
    item.parts?.length && (item.parts.length === 1 ? t("1 parte montata", "1 mounted part") : t(`${item.parts.length} parti montate`, `${item.parts.length} mounted parts`)),
    item.fir && t("Trovato in raid", "Found in raid"),
  ].filter(Boolean).join(" · ");

function Line({ tpl, count, detail, catalog, children }: { tpl: string; count?: number; detail?: string; catalog: Items; children?: ReactNode }) {
  const entry = catalog.byId.get(tpl);
  return (
    <>
      <span className="grid size-10 shrink-0 place-items-center border border-line" style={{ backgroundColor: tintOf(entry) }}><Icon item={entry} className="size-full" /></span>
      <span className="min-w-0 flex-1">
        {entry?.name ?? t("Oggetto sconosciuto", "Unknown item")}
        {count !== undefined && count > 1 && <span className="tabular-nums"> × {format(count)}</span>}
        {detail && <span className="block text-sm text-muted">{detail}</span>}
      </span>
      {children}
    </>
  );
}

/** One side of a trade */
function Side(props: { title: string; items: { tpl: string; count: number; detail?: string }[]; money: number; catalog: Items }) {
  const { title, items, money, catalog } = props;
  return (
    <section>
      <h4 className="text-sm text-muted">{title}</h4>
      <ul>
        {items.map((item, index) => (
          <li key={index} className="flex items-center gap-3 py-1"><Line {...item} catalog={catalog} /></li>
        ))}
        {money > 0 && <li className="py-1 font-semibold tabular-nums">{format(money)} ₽</li>}
        {items.length === 0 && money === 0 && <li className="py-1">{t("Niente", "Nothing")}</li>}
      </ul>
    </section>
  );
}

/** Search box whose results are added with a tap */
function Search<T>(props: { label: string; find: (words: string[]) => T[]; row: (found: T) => ReactNode; keyOf: (found: T) => string; onPick: (found: T) => void; /** Shown before anything is typed */ first?: { title: string; found: T[] } }) {
  const { label, find, row, keyOf, onPick, first } = props;
  const [text, setText] = useState("");
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const found = words.length ? find(words).slice(0, 8) : (first?.found ?? []);
  const list = useListMotion<HTMLUListElement>();
  return (
    <div className="grid gap-1">
      <SearchField label={label} value={text} onChange={setText} />
      {!words.length && found.length > 0 && <p className="mt-1 text-sm text-muted">{first!.title}</p>}
      {words.length > 0 && found.length === 0 && <p role="status" className="text-sm text-muted">{t("Nessun oggetto trovato.", "No items found.")}</p>}
      {found.length > 0 && (
        <ul ref={list} className="relative divide-y divide-line border border-line">
          {found.map((entry) => (
            <li key={keyOf(entry)} data-key={keyOf(entry)}>
              <button type="button" className="flex min-h-12 w-full items-center gap-3 px-2 py-1 text-left transition-colors duration-150 hover:bg-raised active:bg-raised" onClick={() => { onPick(entry); setText(""); }}>
                {row(entry)}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Chosen(props: { id: string; tpl: string; count: number; max: number; detail?: string; catalog: Items; onCount: (count: number) => void; onRemove: () => void }) {
  const { id, tpl, count, max, detail, catalog, onCount, onRemove } = props;
  return (
    <li data-key={id} className="grid gap-2 bg-panel py-2">
      <div className="flex items-center gap-3">
        <Line tpl={tpl} detail={detail} catalog={catalog} />
        <button type="button" className="btn-quiet" aria-label={t(`Togli ${catalog.byId.get(tpl)?.name ?? ""}`, `Remove ${catalog.byId.get(tpl)?.name ?? ""}`)} onClick={onRemove}>{t("Togli", "Remove")}</button>
      </div>
      {max > 1 && <NumberField label={t("Quanti", "How many")} value={count} max={max} steps onChange={onCount} />}
    </li>
  );
}

const matches = (catalog: Items, tpl: string, words: string[]) => {
  const entry = catalog.byId.get(tpl);
  const name = `${entry?.name} ${entry?.shortName}`.toLowerCase();
  return words.every((word) => name.includes(word));
};

function Compose({ catalog, players, first, canChange, onClose }: { catalog: Items; players: TradePlayer[]; first: StashItem | null; canChange: boolean; onClose: () => void }) {
  const owned = useOwned();
  const [to, setTo] = useState(players.length === 1 ? players[0]!.id : "");
  const [give, setGive] = useState<Picked[]>(first ? [{ id: first.id, count: currencyOf(first.tpl) ? 0 : first.count }] : []);
  const [giveMoney, setGiveMoney] = useState(0);
  const [want, setWant] = useState<TradeWish[]>([]);
  const [wantMoney, setWantMoney] = useState(0);
  const [note, setNote] = useState("");
  const propose = useTradeAct("propose");
  const giveList = useListMotion<HTMLUListElement>();
  const wantList = useListMotion<HTMLUListElement>();
  const left = owned.items.filter((item) => !give.some((entry) => entry.id === item.id));
  const worth = (item: StashItem) => (catalog.byId.get(item.tpl)?.price ?? 0) * item.count;
  const best = left.filter((item) => !currencyOf(item.tpl)).toSorted((a, b) => worth(b) - worth(a)).slice(0, 4);

  const other = players.find((player) => player.id === to);
  const wants = want.length > 0 || wantMoney > 0;
  const gives = give.length > 0 || giveMoney > 0;
  const isGift = gives && !wants;
  const problem = wants && other && !other.onSite
    ? reason("not_on_site")
    : isGift && !canChange
      ? reason("game_open")
      : null;
  const hasZero = give.some((entry) => entry.count < 1) || want.some((entry) => entry.count < 1);

  if (players.length === 0) return <Notice>{t("Non c'è nessun altro giocatore su questo server.", "There are no other players on this server.")}</Notice>;
  return (
    <form
      className="grid grid-cols-1 gap-6"
      onKeyDown={(event) => {
        // A gift cannot be taken back, so Enter in a search or number field must not send it
        if (event.key === "Enter" && event.target instanceof HTMLInputElement) event.preventDefault();
      }}
      onSubmit={(event) => {
        event.preventDefault();
        propose.run({ to, items: give, money: giveMoney, want: { items: want, money: wantMoney }, note }, () => {
          toast(isGift ? t(`Regalo spedito a ${other?.nickname}`, `Gift sent to ${other?.nickname}`) : t(`Proposta mandata a ${other?.nickname}`, `Offer sent to ${other?.nickname}`));
          onClose();
        });
      }}
    >
      <label className="grid gap-1.5">
        {t("Con chi", "With whom")}
        <select className="field" value={to} onChange={(event) => setTo(event.target.value)}>
          <option value="" disabled>{t("Scegli un giocatore", "Pick a player")}</option>
          {players.map((player) => <option key={player.id} value={player.id}>{player.nickname}{t(" (livello ", " (level ")}{player.level})</option>)}
        </select>
      </label>

      <section className="grid gap-3">
        <h3 className="font-semibold">{t("Dai", "You give")}</h3>
        {give.length > 0 && (
          <ul ref={giveList} className="relative divide-y divide-line border-y border-line">
            {give.map((entry) => {
              const item = owned.items.find((owned) => owned.id === entry.id);
              if (!item) return null;
              return (
                <Chosen
                  key={entry.id}
                  id={entry.id}
                  tpl={item.tpl}
                  count={entry.count}
                  max={item.count}
                  detail={describeItem(item)}
                  catalog={catalog}
                  onCount={(count) => setGive(give.map((other) => (other.id === entry.id ? { ...other, count } : other)))}
                  onRemove={() => setGive(give.filter((other) => other.id !== entry.id))}
                />
              );
            })}
          </ul>
        )}
        {give.length < TRADE_LIMITS.items && (
          <Search
            label={t("Aggiungi dal tuo stash", "Add from your stash")}
            first={{ title: t("I più preziosi che hai", "The most valuable you have"), found: best }}
            find={(words) => left.filter((item) => matches(catalog, item.tpl, words))}
            keyOf={(item) => item.id}
            row={(item) => <Line tpl={item.tpl} count={item.count} detail={describeItem(item)} catalog={catalog} />}
            // Nobody should give away all their money by leaving the number as it is
            onPick={(item) => setGive([...give, { id: item.id, count: currencyOf(item.tpl) ? 0 : item.count }])}
          />
        )}
        <NumberField label={t("Rubli", "Roubles")} value={giveMoney} max={Math.min(TRADE_LIMITS.money, owned.roubles)} onChange={setGiveMoney} hint={t(`Ne hai ${format(owned.roubles)}.`, `You have ${format(owned.roubles)}.`)} />
      </section>

      <section className="grid gap-3">
        <h3 className="font-semibold">{t("Vuoi in cambio", "You want in return")}</h3>
        <p className="text-sm text-muted">{t("Lascia vuoto per fare un regalo.", "Leave empty to make it a gift.")}</p>
        {want.length > 0 && (
          <ul ref={wantList} className="relative divide-y divide-line border-y border-line">
            {want.map((wish) => (
              <Chosen
                key={wish.tpl}
                id={wish.tpl}
                tpl={wish.tpl}
                count={wish.count}
                max={9999}
                catalog={catalog}
                onCount={(count) => setWant(want.map((other) => (other.tpl === wish.tpl ? { ...other, count } : other)))}
                onRemove={() => setWant(want.filter((other) => other.tpl !== wish.tpl))}
              />
            ))}
          </ul>
        )}
        {want.length < TRADE_LIMITS.items && (
          <Search
            label={t("Cerca cosa chiedere", "Search for what to ask")}
            find={(words) => [...catalog.byId.values()].filter((item) => item.category && item.id !== ROUBLES && !want.some((wish) => wish.tpl === item.id) && matches(catalog, item.id, words))}
            keyOf={(item) => item.id}
            row={(item) => <Line tpl={item.id} catalog={catalog} />}
            onPick={(item) => setWant([...want, { tpl: item.id, count: 1 }])}
          />
        )}
        <NumberField label={t("Rubli", "Roubles")} value={wantMoney} max={TRADE_LIMITS.money} onChange={setWantMoney} />
      </section>

      <label className="grid gap-1.5">
        {t("Messaggio, se vuoi", "Message, if you like")}
        <input className="field" maxLength={TRADE_LIMITS.note} value={note} onChange={(event) => setNote(event.target.value)} />
      </label>

      {propose.isError ? <Problem>{explain(propose.error)}</Problem> : problem && <p className="text-bad">{problem}</p>}
      <Action type="submit" busy={propose.isPending} busyLabel={t("Mando…", "Sending…")} disabled={!to || !(gives || wants) || hasZero || problem !== null}>
        {isGift ? t("Regala", "Send gift") : t("Proponi lo scambio", "Offer the trade")}
      </Action>
    </form>
  );
}

/** Share a wanted amount among the chosen stacks, in the order they were chosen */
function allot(chosen: StashItem[], wanted: number): Picked[] {
  let left = wanted;
  return chosen.flatMap((item) => {
    const count = Math.min(left, item.count);
    left -= count;
    return count > 0 ? [{ id: item.id, count }] : [];
  });
}

function Accept({ trade, catalog, canChange, onClose }: { trade: Trade; catalog: Items; canChange: boolean; onClose: () => void }) {
  const owned = useOwned();
  const accept = useTradeAct("accept");
  const [changed, setChanged] = useState<Record<string, string[]>>({});

  const wishes = trade.wantItems.map((wish) => {
    // Unless told otherwise, hand over what is worth less: not found in raid and in small stacks
    const candidates = owned.items.filter((item) => item.tpl === wish.tpl).toSorted((a, b) => Number(a.fir) - Number(b.fir) || a.count - b.count);
    const chosen = (changed[wish.tpl] ?? candidates.map((item) => item.id)).flatMap((id) => candidates.find((item) => item.id === id) ?? []);
    const picked = allot(chosen, wish.count);
    return { ...wish, candidates, picked, enough: picked.reduce((sum, item) => sum + item.count, 0) === wish.count };
  });
  const problem = !canChange
    ? reason("game_open")
    : wishes.some((wish) => !wish.enough)
      ? reason("missing_items")
      : owned.roubles < trade.wantMoney
        ? reason("not_enough_money")
        : null;

  const toggle = (wish: (typeof wishes)[number], id: string) => {
    const current = wish.picked.map((item) => item.id);
    if (current.includes(id)) return setChanged({ ...changed, [wish.tpl]: current.filter((other) => other !== id) });
    // The one just chosen goes first, so it takes the place of the last when there are enough already
    setChanged({ ...changed, [wish.tpl]: [id, ...current] });
  };

  return (
    <div className="grid grid-cols-1 gap-6">
      <Side title={t(`${trade.fromName} ti dà`, `${trade.fromName} gives you`)} items={trade.giveItems.map((item) => ({ ...item, detail: describeItem(item) }))} money={trade.giveMoney} catalog={catalog} />
      <section className="grid gap-3">
        <h4 className="text-sm text-muted">{t("Tu dai", "You give")}</h4>
        {trade.wantMoney > 0 && <p className="font-semibold tabular-nums">{format(trade.wantMoney)} ₽</p>}
        {wishes.map((wish) => (
          <fieldset key={wish.tpl} className="grid gap-1">
            <legend className="mb-1">{catalog.byId.get(wish.tpl)?.name ?? t("Oggetto sconosciuto", "Unknown item")} × {format(wish.count)}</legend>
            {wish.candidates.length === 0 && <p className="text-bad">{t("Non ne hai nello stash.", "You have none in the stash.")}</p>}
            {wish.candidates.map((item) => {
              const picked = wish.picked.find((entry) => entry.id === item.id);
              return (
                <label key={item.id} className="flex min-h-12 cursor-pointer items-center gap-3 border border-line px-2 py-1 transition-colors duration-150 has-checked:border-brass has-checked:bg-raised">
                  <input type="checkbox" className="size-5 accent-brass" checked={picked !== undefined} onChange={() => toggle(wish, item.id)} />
                  <Line tpl={item.tpl} count={item.count} detail={[describeItem(item), picked && picked.count < item.count && t(`ne dai ${format(picked.count)}`, `you give ${format(picked.count)}`)].filter(Boolean).join(" · ")} catalog={catalog} />
                </label>
              );
            })}
          </fieldset>
        ))}
      </section>
      <p className="text-sm text-muted">{t("Quello che ricevi arriva nella posta.", "What you receive arrives in the mail.")}</p>
      {accept.isError ? <Problem>{explain(accept.error)}</Problem> : problem && <p className="text-bad">{problem}</p>}
      <Action
        busy={accept.isPending}
        busyLabel={t("Scambio…", "Trading…")}
        disabled={problem !== null}
        onClick={() =>
          accept.run({ id: trade.id, items: wishes.flatMap((wish) => wish.picked) }, () => {
            toast(t(`Scambio con ${trade.fromName} fatto`, `Trade with ${trade.fromName} done`), { action: { label: t("Vai alla posta", "Go to mail"), run: () => goToView("mail") } });
            onClose();
          })
        }
      >
        {t("Accetta lo scambio", "Accept the trade")}
      </Action>
    </div>
  );
}

const outcomes: Record<Trade["status"], string> = { pending: t("In attesa", "Waiting"), done: t("Fatto", "Done"), declined: t("Rifiutato", "Declined"), cancelled: t("Annullato", "Cancelled") };

function TradeCard({ trade, isMine, catalog, onAnswer }: { trade: Trade; isMine: boolean; catalog: Items; onAnswer: () => void }) {
  const decline = useTradeAct("decline");
  const cancel = useTradeAct("cancel");
  const isGift = trade.wantItems.length === 0 && trade.wantMoney === 0;
  const other = isMine ? trade.toName : trade.fromName;
  const given = trade.giveItems.map((item) => ({ ...item, detail: describeItem(item) }));
  const wanted = trade.received?.map((item) => ({ ...item, detail: describeItem(item) })) ?? trade.wantItems;
  const error = decline.error ?? cancel.error;
  return (
    <li data-key={trade.id} className={`grid gap-3 rounded-sm border bg-panel p-4 transition-colors duration-500 ${trade.isNew ? "border-brass" : "border-line"}`}>
      <p className="flex flex-wrap items-baseline justify-between gap-x-4">
        <strong className="font-semibold">{isGift ? (isMine ? t(`Regalo per ${other}`, `Gift for ${other}`) : t(`Regalo di ${other}`, `Gift from ${other}`)) : t(`Scambio con ${other}`, `Trade with ${other}`)}</strong>
        <span className="text-sm text-muted">{!isGift && `${outcomes[trade.status]} · `}{formatTime(trade.closedAt ?? trade.createdAt)}</span>
      </p>
      {trade.note && <p>“{trade.note}”</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Side title={isMine ? t("Tu dai", "You give") : t(`${other} ti dà`, `${other} gives you`)} items={given} money={trade.giveMoney} catalog={catalog} />
        {!isGift && <Side title={isMine ? t(`${other} ti dà`, `${other} gives you`) : t("Tu dai", "You give")} items={wanted} money={trade.wantMoney} catalog={catalog} />}
      </div>
      {error && <Problem>{explain(error)}</Problem>}
      {trade.status === "pending" && (
        <div className="flex flex-wrap gap-2">
          {isMine ? (
            <Action className="btn-quiet" busy={cancel.isPending} busyLabel={t("Annullo…", "Cancelling…")} onClick={() => cancel.run({ id: trade.id }, () => toast(t("Proposta annullata", "Offer cancelled")))}>{t("Annulla la proposta", "Cancel the offer")}</Action>
          ) : (
            <>
              <button type="button" className="btn" onClick={onAnswer}>{t("Vedi e accetta", "Review and accept")}</button>
              <Action className="btn-quiet" busy={decline.isPending} busyLabel={t("Rifiuto…", "Declining…")} onClick={() => decline.run({ id: trade.id }, () => toast(t(`Scambio con ${other} rifiutato`, `Trade with ${other} declined`)))}>{t("Rifiuta", "Decline")}</Action>
            </>
          )}
        </div>
      )}
    </li>
  );
}

function Group({ title, trades, profileId, catalog, onAnswer }: { title: string; trades: Trade[]; profileId: string | null; catalog: Items; onAnswer: (id: string) => void }) {
  const list = useListMotion<HTMLUListElement>();
  return (
    <section className="grid gap-3">
      <h2 className="font-semibold">{title}</h2>
      <ul ref={list} className="relative grid gap-3">
        {trades.map((trade) => (
          <TradeCard key={trade.id} trade={trade} isMine={trade.fromId === profileId} catalog={catalog} onAnswer={() => onAnswer(trade.id)} />
        ))}
      </ul>
    </section>
  );
}

export function TradesView(props: { catalog: Items; profileId: string | null; canChange: boolean; first: StashItem | null; onComposed: () => void }) {
  const { catalog, profileId, canChange, first, onComposed } = props;
  const page = useTrades();
  const { run: markSeen } = useTradeAct("seen");
  const [composing, setComposing] = useState(first !== null);
  const [answering, setAnswering] = useState<string | null>(null);

  const trades = page.data?.trades ?? [];
  const hasNews = trades.some((trade) => trade.isNew);
  useEffect(() => {
    if (!hasNews) return;
    // Leave the time to notice which ones are new
    const timer = setTimeout(() => markSeen({}, () => {}), 4000);
    return () => clearTimeout(timer);
  }, [hasNews]);

  const answered = trades.find((trade) => trade.id === answering && trade.status === "pending");
  // Once accepted it is no longer pending, but its panel is still leaving
  const lastAnswered = useLast(answered);

  if (page.isPending) return <div className="mx-auto max-w-3xl"><Bones rows={3} height="h-36" label={t("Carico gli scambi…", "Loading trades…")} /></div>;
  if (!page.data) return <Notice tone="bad">{explain(page.error)}</Notice>;

  const groups = [
    { title: t("Aspettano la tua risposta", "Waiting for your answer"), trades: trades.filter((trade) => trade.status === "pending" && trade.toId === profileId) },
    { title: t("Mandate da te", "Sent by you"), trades: trades.filter((trade) => trade.status === "pending" && trade.fromId === profileId) },
    { title: t("Conclusi", "Finished"), trades: trades.filter((trade) => trade.status !== "pending") },
  ].filter((group) => group.trades.length > 0);
  const closeCompose = () => { setComposing(false); onComposed(); };

  return (
    <div className="mx-auto grid max-w-3xl grid-cols-1 gap-6">
      <button type="button" className="btn justify-self-start" onClick={() => setComposing(true)}>{t("Nuovo scambio o regalo", "New trade or gift")}</button>
      {groups.length === 0 && <Notice icon="trades">{t("Ancora nessuno scambio. Puoi regalare qualcosa a un amico o chiedere qualcosa in cambio.", "No trades yet. You can give something to a friend, or ask for something in return.")}</Notice>}
      {groups.map((group) => <Group key={group.title} {...group} profileId={profileId} catalog={catalog} onAnswer={setAnswering} />)}
      {composing && (
        <Sheet title={t("Nuovo scambio o regalo", "New trade or gift")} onClose={closeCompose}>
          {(close) => <Compose catalog={catalog} players={page.data.players} first={first} canChange={canChange} onClose={close} />}
        </Sheet>
      )}
      {answering && lastAnswered && (
        <Sheet title={t(`Scambio con ${lastAnswered.fromName}`, `Trade with ${lastAnswered.fromName}`)} onClose={() => setAnswering(null)}>
          {(close) => <Accept key={lastAnswered.id} trade={lastAnswered} catalog={catalog} canChange={canChange} onClose={close} />}
        </Sheet>
      )}
    </div>
  );
}
