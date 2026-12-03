import type { ThankGas } from "@ahand/sdk";

import { t, useLang, type Lang } from "../../i18n";
import { TID } from "../../testids";
import { Addr, Disclose, Figure, Mark, Proof, Source, count, percent, receiptAmounts, useLens, useOpenOne, useWords } from "../../ui";
import { namesNoOne, type Payout } from "./model";

/**
 * Who gets what, before anything is sent: worked out here from the route and the reward Core
 * holds at the latest block, row by row as Core will pay it. Under the lens each amount opens how
 * it is counted. A Hand
 * with no reward shows no money at all, only the sentence that the thanks moves none.
 *
 * Written as the receipt writes them: a share of nothing is "kept nothing", never "$0.00",
 * and when rows cut to cents would not add up to the total, every amount has every digit.
 */
export function Predicted({ payouts, decimals, listed = true, noReward, gas, tip = false }: { payouts: Payout[]; decimals: number; listed?: boolean; noReward: boolean; gas: ThankGas; tip?: boolean }) {
  const lang = useLang();
  const total = payouts.reduce((sum, payout) => sum + payout.amount, 0n);
  const kept = useWords().receipt.keptNothing;
  const written = receiptAmounts(
    payouts.map((payout) => payout.amount),
    total,
    decimals,
    lang,
    listed,
  );
  const units = (amount: bigint) => amount.toString();

  return (
    <section className="flex flex-col gap-3" data-testid={TID.thank.predicted} data-total={total.toString()}>
      <h2 className="m-0 flex flex-wrap items-center gap-2 text-[length:var(--fs-card-title)] font-extrabold tracking-[-0.02em]">
        {t("thank.predicted.title")}
        <Mark kind="checked" source={<span className="ah-meta">{t(tip ? "thank.tip.note" : "thank.predicted.note")}</span>} />
      </h2>

      {noReward ? (
        <p className="ah-note m-0" data-testid={TID.thank.noReward}>
          {t("thank.noReward")}
        </p>
      ) : (
        <ol className="m-0 flex list-none flex-col p-0" style={{ borderTop: "var(--bw-emph) solid var(--ink)" }}>
          {payouts.map((payout, index) => {
            const nobody = payout.kind === "passed" && (payout.bps === 0 || namesNoOne(payout.payee));
            return <PayoutRow key={index} payout={payout} written={written.rows[index]!} kept={kept} nobody={nobody} units={units} lang={lang} />;
          })}
          <li className="flex items-baseline justify-between gap-3 pt-3">
            <span className="font-semibold">{t(tip ? "thank.tip.total" : "thank.predicted.total")}</span>
            <span className="tabular-nums font-extrabold" data-exact={written.exact ? "true" : undefined}>
              {written.total}
            </span>
          </li>
        </ol>
      )}

      {/* What happens to a payout that cannot go through, and that the longest route still fits in
          one transaction, are rare cases told in the contract's terms: the lens's, behind one row. */}
      <Disclose label={t("thank.lens.fitLabel")}>
        {noReward ? null : <span className="ah-label">{t(tip ? "thank.tip.blocked" : "thank.predicted.waitsIfBlocked")}</span>}
        <span className="ah-meta">{t("thank.lens.fit", { gas: count(gas.gasLimit), bytes: count(gas.calldataBytes) })}</span>
      </Disclose>
    </section>
  );
}

/**
 * One line of the split: who, and what they get. Under the lens the address and the share stand
 * beside the words, and the amount is a figure that opens how it is counted.
 */
function PayoutRow({ payout, written, kept, nobody, units, lang }: { payout: Payout; written: string; kept: string; nobody: boolean; units: (amount: bigint) => string; lang: Lang }) {
  const lens = useLens();
  const how = useOpenOne();
  const giver = payout.kind === "helped";
  // A share that rounds to nothing reads like one that was never taken: in words.
  const nothing = nobody || payout.stays === true || (payout.kind === "passed" && payout.amount === 0n);
  const amount = giver ? "ah-receipt__amount--chip shrink-0 tabular-nums font-extrabold" : "shrink-0 tabular-nums font-bold";
  return (
    <li
      className="flex flex-col gap-1 py-3"
      style={{ borderBottom: "var(--bw-hair) solid var(--ink-a10)" }}
      data-testid={TID.thank.predictedRow}
      data-kind={payout.kind}
      data-payee={nobody ? "" : payout.payee}
      data-amount={payout.amount.toString()}
      data-stays={payout.stays ? "true" : undefined}
    >
      <div className="flex items-baseline justify-between gap-3">
        <span className="min-w-0">
          <span className="font-semibold">{t(giver ? "thank.predicted.giver" : "thank.predicted.shaken")}</span>
          <Proof>
            {nobody ? null : <Addr address={payout.payee} className="ml-2" />}
            {payout.bps > 0 ? <span className="ah-meta ml-2">{percent(payout.bps, lang)}</span> : null}
          </Proof>
        </span>
        {nothing ? (
          <span className="ah-label shrink-0">{payout.stays ? t("thank.tip.stays") : kept}</span>
        ) : lens && !nobody ? (
          // The amount keeps its own look (the giver's stands on amber); the figure inside it is what is pressed.
          <span className={amount}>
            <Figure source={how}>{written}</Figure>
          </span>
        ) : (
          <span className={amount}>{written}</span>
        )}
      </div>
      {lens && !nobody && how.open ? (
        <Source id={how.id} from="here" name="payout">
          <Addr address={payout.payee} full />
          <span className="ah-meta ah-meta--exact">
            {giver
              ? t("thank.lens.giveFormula", { reward: units(payout.formula.reward), paid: units(payout.formula.rest ?? 0n), amount: units(payout.amount), bps: payout.bps })
              : payout.formula.of !== undefined
                ? t("thank.lens.tipRouteFormula", { reward: units(payout.formula.reward), bps: payout.bps, of: payout.formula.of, amount: units(payout.amount) })
                : t("thank.lens.shakeFormula", { reward: units(payout.formula.reward), bps: payout.bps, amount: units(payout.amount) })}
          </span>
        </Source>
      ) : null}
    </li>
  );
}
