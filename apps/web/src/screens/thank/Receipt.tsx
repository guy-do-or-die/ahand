import { castLine, type Call, type Receipt } from "@ahand/sdk";
import type { Address, Hex, TransactionReceipt } from "viem";

import { config } from "../../config";
import { t, useLang } from "../../i18n";
import { TID } from "../../testids";
import { Addr, addrsIn, CopyRow, Disclose, GestureEmoji, Mark, Proof, ReceiptTable, count, money, receiptAmounts, shortAddress, useLens } from "../../ui";
import type { ReceiptPeople } from "../../ui/receipt-people";
import { ThankSpent } from "./Spent";
import { OnExplorer } from "../../shell/OnExplorer";
import { handPath } from "../../chain/paths";

/**
 * After the thank: who got what, from this transaction's own logs (`receiptOf`). The table gets
 * one `landed` flag per row, set as a second read of the chain's logs finds each row again; the
 * marker sweep is drawn from them inside the table. Each payout is said as what it is:
 * "left the contract for" (`Paid`: what left Core, not what arrived) or "is waiting for"
 * (`Pending`); never "received". Under the payouts stands what the thanks itself cost
 * (`ThankSpent`): the transactions in `sent`, from their receipts.
 */
export function ThankReceipt({
  receipt,
  landed,
  people,
  decimals,
  listed = true,
  hash,
  sent,
  inHand,
  before,
  chainId,
  handId,
  raiser,
}: {
  receipt: Receipt;
  landed: boolean[] | undefined;
  /** Who passed the Hand on, as the answer just thanked names them. */
  people: ReceiptPeople;
  decimals: number;
  /** The token is one the build lists: its amounts are dollars. Default true. */
  listed?: boolean;
  /** The transaction that carries the thanks. */
  hash: Hex;
  /** Every transaction this thanks took, in order: the thanks alone, or the set-up step before it. */
  sent: readonly Hex[];
  /** The thanks transaction's receipt, when the send that waited for it is this screen's own. */
  inHand?: TransactionReceipt;
  before: boolean;
  /** Whose thanks it is: the account whose operation it went as, when it went as one. */
  raiser: Address;
  chainId: number;
  handId: bigint;
}) {
  const lang = useLang();
  const lens = useLens();
  const payouts = receipt.rows.map((row, index) => ({ row, index })).filter(({ row }) => row.eventName === "Paid" || row.eventName === "Pending");
  const block = receipt.rows[0]?.log.blockNumber;
  // Each payout as the receipt writes it: in cents, or every digit where cents would hide some.
  const amounts = payouts.map(({ row }) => row.amount ?? 0n);
  const written = receiptAmounts(
    amounts,
    amounts.reduce((sum, amount) => sum + amount, 0n),
    decimals,
    lang,
    listed,
  );

  return (
    <section id="thank-done" className="flex flex-col gap-4" data-testid={TID.thank.done} data-hash={hash}>
      {/* A thanks said before this visit is said by the Hand's own card above ("Thanked on…"): the
          calm view adds no second headline. A thanks just said is the moment itself. */}
      {before ? null : (
        <p className="m-0 flex items-start gap-3 text-[length:var(--fs-title-m)] font-extrabold leading-[1.08] tracking-[-0.03em]">
          <GestureEmoji kind="thank" className="shrink-0" />
          <span>{t("thank.done")}</span>
        </p>
      )}

      <div data-testid={TID.thank.receipt} data-landed={landed ? landed.map(String).join(",") : ""}>
        <ReceiptTable rows={receipt.rows} people={people} {...(landed ? { landed } : {})} decimals={decimals} listed={listed} />
      </div>

      {payouts.length === 0 ? (
        <p className="ah-note m-0" data-testid={TID.thank.noMoney}>
          {t("thank.noMoney")}
        </p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {payouts.map(({ row, index }, at) => {
            const waiting = row.eventName === "Pending";
            const amount = written.rows[at]!;
            // The table above already says who got what; in the calm view a payout stands here
            // again only when it waits, because then someone has something left to do.
            if (!lens && !waiting) return null;
            return (
              <li
                key={index}
                className="flex flex-col gap-1"
                data-testid={TID.thank.payout}
                data-kind={waiting ? "waiting" : "paid"}
                data-payee={row.payee}
                data-amount={(row.amount ?? 0n).toString()}
                data-landed={landed ? String(landed[index] === true) : ""}
              >
                <span className="flex flex-wrap items-center gap-2 font-semibold">
                  {waiting ? <Mark kind="waiting" /> : <Mark kind="chain" source={<span className="ah-meta ah-meta--exact">{t("thank.lens.event", { event: row.eventName, block: count(row.log.blockNumber), index: row.log.logIndex })}</span>} />}
                  <span>{waiting ? t("thank.waiting", { amount }) : addrsIn(t("thank.left", { amount, payee: shortAddress(row.payee ?? "") }), [row.payee])}</span>
                </span>
                <Proof>{row.payee ? <Addr address={row.payee} full /> : null}</Proof>
                {waiting ? <span className="ah-label">{t("thank.waiting.why")}</span> : null}
              </li>
            );
          })}
        </ul>
      )}

      {hash ? (
        <Proof>
          <OnExplorer tx={hash} />
        </Proof>
      ) : null}

      <ThankSpent sent={sent} {...(inHand ? { inHand } : {})} chainId={chainId} raiser={raiser} />

      <Disclose label={t("thank.lens.events")} summary={block !== undefined ? `#${count(block)}` : undefined}>
        <ol className="m-0 flex list-none flex-col gap-1 p-0">
          {receipt.rows.map((row, index) => (
            <li key={index} className="ah-meta ah-meta--exact break-all" data-testid={TID.thank.receiptEvent} data-value={row.eventName}>
              {t("thank.lens.event", { event: row.eventName, block: count(row.log.blockNumber), index: row.log.logIndex })}
              {row.payee ? ` · ${row.payee}` : ""}
              {row.amount !== undefined ? ` · ${row.amount.toString()}` : ""}
            </li>
          ))}
          <li className="ah-meta ah-meta--exact break-all">tx {hash}</li>
        </ol>
      </Disclose>

      <Proof>
        <a className="ah-quiet self-start no-underline" href={`${handPath({ chainId, handId })}/proof`} data-testid={TID.thank.proof}>
          {t("thank.proof")}
        </a>
      </Proof>
    </section>
  );
}

/** "Do it without us": the exact calls as `cast send` lines, the same bytes the swipe sends. */
export function WithoutUs({ calls }: { calls: Call[] }) {
  const rpc = config.chain.rpcUrls[0];
  return (
    <Proof>
      <div data-testid={TID.thank.withoutUs}>
        <Disclose label={t("thank.withoutUs")}>
          <p className="ah-label m-0">{t("thank.withoutUs.lead")}</p>
          {/* A track that may shrink, so a long line never pushes a phone's page sideways. */}
          <div className="grid w-full grid-cols-[minmax(0,1fr)] gap-2">
            {calls.map((call, index) => (
              <CopyRow key={index} value={castLine(call, rpc ? { rpc } : {})} display={`${index + 1}. ${castLine(call, { rpc: "$RPC" }).slice(0, 72)}…`} />
            ))}
          </div>
          <a className="ah-label" href="/without-us">
            {t("thank.withoutUs.page")}
          </a>
        </Disclose>
      </div>
    </Proof>
  );
}
