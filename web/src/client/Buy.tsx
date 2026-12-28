import { useState } from "react";
import type { GameProfile, Offer } from "../shared/types.ts";
import { explain, type Items, reason, useAct, useStash } from "./api.ts";
import { goToView } from "./route.ts";
import { Action, Amount, currencyOf, format, Icon, NumberField, Portrait, Problem, Sheet, toast } from "./ui.tsx";
import { t } from "./lang.ts";

const names: Record<string, string> = { "₽": t("Rubli", "Roubles"), $: t("Dollari", "Dollars"), "€": "Euro" };

type Props = { offer: Offer; catalog: Items; profile: GameProfile | null; canChange: boolean };

function Order({ offer, catalog, profile, canChange, onClose }: Props & { onClose: () => void }) {
  const [count, setCount] = useState(1);
  const stash = useStash();
  const buy = useAct("buy");
  const entry = catalog.byId.get(offer.tpl);
  const name = entry?.name ?? t("Oggetto sconosciuto", "Unknown item");
  const times = offer.pack ? 1 : count;

  const costs = offer.cost.map((cost) => {
    const total = Math.ceil(cost.count * times);
    const symbol = currencyOf(cost.tpl);
    // Barter goods are only taken from the stash, money also from what the character carries
    const owned =
      stash.data?.money[cost.tpl] ??
      (stash.data?.items ?? []).filter((item) => item.tpl === cost.tpl && item.x != null && !item.fixed).reduce((sum, item) => sum + item.count, 0);
    return { ...cost, total, owned, label: symbol ? names[symbol]! : (catalog.byId.get(cost.tpl)?.name ?? t("Oggetto sconosciuto", "Unknown item")), symbol };
  });
  /** How many the money or the goods at hand are enough for */
  const affordable = Math.min(offer.quantity, ...costs.map((cost) => (cost.count > 0 ? Math.floor(cost.owned / cost.count) : Infinity)));

  const level = entry?.fleaLevel ?? 0;
  const problem = !canChange
    ? reason("game_open")
    : offer.kind !== "trader" && level < 0
      ? reason("not_tradable")
      : offer.kind !== "trader" && level > (profile?.level ?? 0)
        ? reason("level_locked", level)
        : stash.data && costs.some((cost) => cost.owned < cost.total)
          ? reason(costs.every((cost) => cost.symbol) ? "not_enough_money" : "missing_items")
          : null;
  const shortcuts = [
    ...[10, 60].filter((many) => many < affordable).map((many) => ({ label: `${many}`, value: many })),
    ...(affordable > 1 && affordable < 1_000_000 ? [{ label: t(`Massimo: ${format(affordable)}`, `Most you can buy: ${format(affordable)}`), value: affordable }] : []),
  ];

  return (
    <form
      className="grid grid-cols-1 gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        buy.run({ offerId: offer.id, count }, () => {
          toast(t(`${entry?.shortName || name}: comprato`, `${entry?.shortName || name}: bought`), { action: { label: t("Vedi nello stash", "Show in stash"), run: () => goToView("stash") } });
          onClose();
        });
      }}
    >
      <Portrait item={entry} />
      <p className="text-muted">
        {offer.kind === "trader" ? "Trader" : offer.kind === "player" ? t("Giocatore", "Player") : "Bot"}: <span className={offer.kind === "player" ? "font-semibold text-good" : "text-ink"}>{offer.seller ?? t("Sconosciuto", "Unknown")}</span>
      </p>
      {offer.pack ? (
        <p>{t("Si compra tutto insieme: ", "Sold as one lot: ")}{format(offer.quantity)}{t(" pezzi.", " items.")}</p>
      ) : (
        offer.quantity > 1 && <NumberField label={t("Quanti", "How many")} value={count} max={offer.quantity} steps shortcuts={shortcuts} onChange={setCount} hint={t(`Disponibili: ${format(offer.quantity)}.`, `Available: ${format(offer.quantity)}.`)} />
      )}
      <section className="grid gap-2">
        <h3 className="text-muted">{t("Dai", "You give")}</h3>
        <ul className="divide-y divide-line border-y border-line">
          {costs.map((cost, index) => {
            const isShort = stash.data && cost.owned < cost.total;
            return (
              <li key={index} className="flex items-center gap-3 py-2">
                {!cost.symbol && <Icon item={catalog.byId.get(cost.tpl)} className="size-9 shrink-0" />}
                <span className="min-w-0 flex-1">
                  {cost.label}
                  <span className={`block text-sm transition-colors duration-150 ${isShort ? "text-bad" : "text-muted"}`}>
                    {!stash.data ? t("Conto quanti ne hai…", "Counting how many you have…") : isShort ? t(`Ne hai ${format(cost.owned)}, ne mancano ${format(cost.total - cost.owned)}`, `You have ${format(cost.owned)}, ${format(cost.total - cost.owned)} missing`) : t(`Ne hai ${format(cost.owned)}`, `You have ${format(cost.owned)}`)}
                  </span>
                </span>
                <strong className="text-lg font-semibold tabular-nums"><Amount value={cost.total} /> {cost.symbol ?? ""}</strong>
              </li>
            );
          })}
        </ul>
      </section>
      {buy.isError ? <Problem>{explain(buy.error)}</Problem> : problem && <p className="text-bad">{problem}</p>}
      <Action type="submit" busy={buy.isPending} busyLabel={t("Compro…", "Buying…")} disabled={problem !== null || count < 1}>{t("Compra", "Buy")}</Action>
    </form>
  );
}

export function Buy({ onClose, ...props }: Props & { onClose: () => void }) {
  return (
    <Sheet title={props.catalog.byId.get(props.offer.tpl)?.name ?? t("Oggetto sconosciuto", "Unknown item")} onClose={onClose}>
      {(close) => <Order {...props} onClose={close} />}
    </Sheet>
  );
}
