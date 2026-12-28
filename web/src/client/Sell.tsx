import { useDeferredValue, useState } from "react";
import type { CatalogItem, StashItem } from "../shared/types.ts";
import { explain, reason, useAct, useFlea, useQuote } from "./api.ts";
import { Action, Amount, Bones, Choice, currencyOf, format, Notice, NumberField, Problem, toast } from "./ui.tsx";
import { t } from "./lang.ts";

/** The two ways to turn an item into money: a trader pays at once, the flea needs a buyer */
export function Sell({ item, entry, onDone }: { item: StashItem; entry?: CatalogItem; onDone: () => void }) {
  const [price, setPrice] = useState(0);
  const [buyers, setBuyers] = useState<"players" | "everybody">("players");
  const quote = useQuote(item.id, useDeferredValue(price));
  const market = useFlea(new URLSearchParams({ tpl: item.tpl, sort: "price-asc" }).toString());
  const sell = useAct("sell");
  const list = useAct("list");
  const busy = sell.isPending || list.isPending;
  const name = entry?.shortName || entry?.name || t("Oggetto", "Item");

  if (quote.isPending) return <Bones rows={5} height="h-12" label={t("Chiedo i prezzi…", "Asking for prices…")} />;
  if (!quote.data) return <Notice tone="bad">{explain(quote.error)}</Notice>;
  const { traders, flea } = quote.data;
  const lowest = market.data?.offers.find((offer) => offer.kind !== "trader" && !offer.pack)?.priceRub;
  // The fee on screen has to be the one of this price before the offer can go out
  const fee = quote.isPlaceholderData ? null : flea.fee;
  const income = price * item.count;
  const cheapest = lowest && Math.max(1, Math.floor(lowest));
  const left = price > 0 && flea.fee !== null ? income - flea.fee : null;
  // Traders come best first, and those paid in rubles can be compared at a glance
  const best = traders[0];
  const isWorse = left !== null && best !== undefined && currencyOf(best.currency) === "₽" && left < best.price;
  const shortcuts = [
    ...(cheapest && cheapest > 1 ? [{ label: t(`Il più economico: ${format(cheapest - 1)} ₽`, `Cheapest: ${format(cheapest - 1)} ₽`), value: cheapest - 1 }] : []),
    ...(entry?.price ? [{ label: t(`Listino: ${format(entry.price)} ₽`, `List price: ${format(entry.price)} ₽`), value: entry.price }] : []),
  ];

  return (
    <div className="grid grid-cols-1 gap-7">
      <section className="grid gap-2">
        <h3 className="font-semibold">{t("Subito, a un trader", "Right away, to a trader")}</h3>
        {traders.length === 0 ? (
          <p className="text-muted">{flea.problem === "not_empty" ? reason("not_empty") : t("Nessun trader compra questo oggetto.", "No trader buys this item.")}</p>
        ) : (
          <ul className="divide-y divide-line border-y border-line">
            {traders.map((trader, index) => {
              const text = `${format(trader.price)} ${currencyOf(trader.currency)}`;
              return (
                <li key={trader.id} className="flex items-center gap-3 py-2">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{trader.name}</span>
                    {index === 0 && traders.length > 1 && <span className="block text-sm text-good">{t("Paga di più", "Pays most")}</span>}
                  </span>
                  <span className={`tabular-nums ${index === 0 ? "font-semibold" : ""}`}>{text}</span>
                  <Action
                    className={index === 0 ? "btn" : "btn-quiet"}
                    busy={sell.isPending && sell.variables?.traderId === trader.id}
                    busyLabel={t("Vendo…", "Selling…")}
                    disabled={busy}
                    aria-label={t(`Vendi a ${trader.name} per ${text}`, `Sell to ${trader.name} for ${text}`)}
                    onClick={() =>
                      sell.run({ itemId: item.id, traderId: trader.id, price: trader.price }, () => {
                        toast(t(`${name} venduto a ${trader.name} per ${text}`, `${name} sold to ${trader.name} for ${text}`));
                        onDone();
                      })
                    }
                  >
                    {t("Vendi", "Sell")}
                  </Action>
                </li>
              );
            })}
          </ul>
        )}
        {sell.isError && <Problem>{explain(sell.error)}</Problem>}
      </section>

      <section className="grid gap-3">
        <h3 className="font-semibold">{t("Sul flea market", "On the flea market")}</h3>
        {flea.problem ? (
          <p className="text-muted">{reason(flea.problem, flea.detail)}</p>
        ) : (
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (fee === null) return;
              list.run({ itemId: item.id, price, fee, playersOnly: buyers === "players" }, () => {
                toast(t(`${name} è in vendita sul flea`, `${name} is for sale on the flea`));
                onDone();
              });
            }}
          >
            <NumberField
              label={item.count > 1 ? t("Prezzo al pezzo, in rubli", "Price each, in roubles") : t("Prezzo, in rubli", "Price, in roubles")}
              value={price}
              max={999_999_999}
              shortcuts={shortcuts}
              onChange={setPrice}
              hint={market.isPending ? t("Guardo a quanto lo vendono gli altri…", "Checking what others sell it for…") : lowest === undefined ? t("Al momento non lo vende nessun altro.", "Nobody else is selling it right now.") : t(`Il più economico ora sta a ${format(lowest)} ₽.`, `The cheapest is now at ${format(lowest)} ₽.`)}
            />
            <Choice
              label={t("Chi può comprarlo", "Who can buy it")}
              value={buyers}
              onChange={setBuyers}
              options={[
                { value: "players", label: t("Solo i giocatori", "Players only") },
                { value: "everybody", label: t("Anche i bot", "Bots too") },
              ]}
            />
            <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1.5">
              <dt className="text-muted">{t("Incasso, per posta in gioco", "Income, by in-game mail")}</dt>
              <dd className="text-right tabular-nums">{price > 0 ? <><Amount value={income} /> ₽</> : "–"}</dd>
              <dt className="text-muted">{t("Commissione, da pagare ora", "Fee, to pay now")}</dt>
              <dd className={`text-right tabular-nums transition-opacity duration-150 ${fee === null ? "opacity-50" : ""}`}>{price > 0 && flea.fee !== null ? <>−<Amount value={flea.fee} /> ₽</> : "–"}</dd>
              <dt className="border-t border-line pt-1.5">{t("Ti resta", "You keep")}</dt>
              <dd className={`border-t border-line pt-1.5 text-right font-semibold tabular-nums transition-colors duration-150 ${left !== null && left < 0 ? "text-bad" : ""}`}>{left !== null ? <><Amount value={left} /> ₽</> : "–"}</dd>
            </dl>
            {isWorse && <p className="enter-fade text-sm text-brass">{left < 0 ? t("A questo prezzo ci perdi.", "You lose money at this price.") : t("A questo prezzo prendi meno.", "You get less at this price.")} {best.name}{t(" ti dà ", " gives you ")}{format(best.price)}{t(" ₽ subito.", " ₽ right away.")}</p>}
            {list.isError && <Problem>{explain(list.error)}</Problem>}
            <Action type="submit" busy={list.isPending} busyLabel={t("Metto in vendita…", "Listing…")} disabled={busy || price < 1 || fee === null}>{t("Metti in vendita", "List for sale")}</Action>
          </form>
        )}
      </section>
    </div>
  );
}
