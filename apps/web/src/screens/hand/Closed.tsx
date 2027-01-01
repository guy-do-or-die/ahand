import { findLaterHands, handLogsAt, readPending, receiptOf, type LaterLook, type ReceiptRow, type SignedShake } from "@ahand/sdk";
import { useEffect, useRef, useState } from "react";
import { BaseError, type Address } from "viem";

import { clientOf, readerOf } from "../../chain";
import { answerOf, isNetworkError } from "../../chain/errors";
import { config } from "../../config";
import { t } from "../../i18n";
import { navigate } from "../../router";
import { TID } from "../../testids";
import { Mark, Proof, QuietButton, ReceiptTable, Row, Rows, type RouteHand, Loading } from "../../ui";
import { receiptPeople } from "../../ui/receipt-people";
import { OnExplorer } from "../../shell/OnExplorer";
import { handPath } from "../../chain/paths";
import { pathFor } from "../waiting/logic";
import { useRefundHeld, type RefundedHand } from "./useRefundHeld";

/**
 * A closed Hand (the card over it says how and when it closed, so this says it no second time): how it ended, read from Core's own events in the block
 * that closed it, then, under the lens only, the bounded look for a newer Hand by the same raiser
 * and, always, the line that sends the reader back to whoever sent the link. Under the receipt, the
 * way to the Hand's passport, where the receipt checks itself.
 */

export type ReceiptRead = { status: "reading" } | { status: "read"; rows: ReceiptRow[]; endedBlock: bigint } | { status: "failed" };

/** The Hand's closing events: every log of this Hand in the blocks that carry its `closedAt` second. Nothing is read where `asked` is false. */
export function useReceipt(core: Address | undefined, handId: bigint, closedAt: number, asked = true): ReceiptRead {
  const [read, setRead] = useState<{ key: string; value: ReceiptRead }>();
  const key = `${core}:${handId}:${closedAt}`;
  useEffect(() => {
    if (!asked || !core) return;
    let live = true;
    const client = clientOf(config.chain.id);
    (async (): Promise<ReceiptRead> => {
      const logs = await handLogsAt(client, core, handId, closedAt);
      if (logs.length === 0) return { status: "failed" };
      const rows = receiptOf(logs).rows;
      return { status: "read", rows, endedBlock: logs[0]!.blockNumber };
    })().then(
      (value) => live && setRead({ key, value }),
      () => live && setRead({ key, value: { status: "failed" } }),
    );
    return () => {
      live = false;
    };
  }, [key, asked]); // `key` carries core, hand and time
  return read?.key === key ? read.value : { status: "reading" };
}

/**
 * Where the reward of a Hand sent back is: "back" with its raiser, or it "waits" in Core, since the
 * token refused the raiser's address (the refund logged `Pending`) and Core holds money of that
 * token for them. Undefined while that is not known, a failed read of the closing events too: the
 * screen then says only that the Hand closed.
 */
export function rewardStands(held: bigint | undefined, receipt: ReceiptRead): "back" | "waits" | undefined {
  if (held === undefined) return undefined;
  if (held === 0n) return "back";
  if (receipt.status !== "read") return undefined;
  return receipt.rows.some((row) => row.eventName === "Pending") ? "waits" : "back";
}

/**
 * What Core holds for the raiser of a Hand sent back (`useRefundHeld`), and whether that is on its
 * way still: until it is known the card says neither that the reward went back nor only that the
 * Hand closed. The read that is made again with every block does not tell when it fails, as the
 * next one takes its place: so the first is asked here once more, in the same request, and followed
 * to its end, which ends the wait either way.
 */
export function useRefund(chainId: number, core: Address | undefined, hand: Partial<RefundedHand> | undefined, state: string | undefined): { held: bigint | undefined; reading: boolean } {
  const held = useRefundHeld(chainId, core, hand, state);
  const { token, raiser, closedAt, reward = 0n } = hand ?? {};
  const key = core && token && raiser && state === "refunded" && reward > 0n ? `${chainId}:${core}:${token}:${raiser}:${closedAt}` : undefined;
  const [first, setFirst] = useState<{ key: string; held?: bigint }>();
  useEffect(() => {
    if (!key) return;
    let live = true;
    readPending(readerOf(chainId), core!, token!, raiser!).then(
      (found) => live && setFirst({ key, held: found }),
      () => live && setFirst({ key }),
    );
    return () => {
      live = false;
    };
  }, [key]); // `key` carries chain, core, token and raiser
  const ended = key !== undefined && first?.key === key ? first : undefined;
  const known = held ?? ended?.held;
  return { held: known, reading: key !== undefined && known === undefined && !ended };
}

/** What is said of a reward that waits, with the way to it. */
export function RefundWaits({ raiser }: { raiser: Address }) {
  return (
    <>
      {t("hand.refund.pending")}{" "}
      <a href={pathFor(raiser)} className="underline underline-offset-4">
        {t("hand.refund.pending.where")}
      </a>
    </>
  );
}

export interface ClosedProps {
  core: Address;
  handId: bigint;
  raiser: Address;
  state: "thanked" | "refunded";
  decimals: number;
  /** The token is one the build lists: its amounts are dollars. Default true. */
  listed?: boolean;
  /** The Hand's closing events (`useReceipt`). */
  receipt: ReceiptRead;
  /** The reward sent back is in Core still (`rewardStands`). */
  waits?: boolean;
  /** The reader holds a link of this Hand (someone sent it to them). */
  sent: boolean;
  /** The route the reader holds and the people on it: the receipt names those it was thanked through. */
  route?: { shakes: readonly SignedShake[]; hands: readonly RouteHand[] };
}

export function Closed({ core, handId, raiser, state, decimals, listed = true, receipt, waits = false, sent, route }: ClosedProps) {
  return (
    <div className="flex flex-col gap-5" data-testid={TID.hand.closed} data-value={state}>
      <div className="flex flex-col gap-3">
        {waits ? (
          <p className="ah-note m-0" data-testid={TID.hand.refundWaits}>
            <RefundWaits raiser={raiser} />
          </p>
        ) : null}
        {receipt.status === "reading" ? <Loading holds>{t("hand.receipt.reading")}</Loading> : null}
        {receipt.status === "read" ? (
          <>
            <ReceiptTable rows={receipt.rows} {...(route ? { people: receiptPeople(receipt.rows, route.shakes, route.hands) } : {})} decimals={decimals} listed={listed} />
            <Proof>
              <span className="flex flex-wrap items-center gap-2">
                <Mark kind="chain" source={<span className="ah-meta ah-meta--exact">{`block ${receipt.endedBlock} · tx ${receipt.rows[0]!.log.transactionHash}`}</span>} />
                <OnExplorer tx={receipt.rows[0]!.log.transactionHash} />
              </span>
            </Proof>
          </>
        ) : null}
        {receipt.status === "failed" ? <p className="ah-label m-0">{t("hand.receipt.failed")}</p> : null}
        {/* With a link in the tab the passport's row stands with what the link proves, under the page. */}
        {sent ? null : (
          <Proof>
            <Rows label={t("hand.proofs")}>
              <Row label={t("hand.proofLink")} href={`${handPath({ chainId: config.chain.id, core, handId })}/proof`} testId={TID.hand.proofLink} />
            </Rows>
          </Proof>
        )}
      </div>
      {/* The look for newer Hands is a tool for whoever checks: what it finds are numbers of Hands
          that open with no words and nothing to do. The calm view keeps the one useful line. */}
      <Proof>
        <Newer core={core} handId={handId} raiser={raiser} />
      </Proof>
      {/* Whom to ask for a newer one: said to someone a link was sent to, not to a visitor who came by the Hand's number. */}
      {sent ? (
        <p className="ah-label m-0" data-testid={TID.hand.askSender}>
          {t("hand.askSender")}
        </p>
      ) : null}
    </div>
  );
}


type Plan = { status: "counting" } | { status: "counted"; look: LaterLook } | { status: "failed"; offline: boolean; detail?: string };

type Look =
  | { status: "idle" }
  | { status: "reading"; done: number; of: number; found: bigint[] }
  | { status: "done"; of: number; found: bigint[] }
  | { status: "stopped"; done: number; of: number; found: bigint[] }
  | { status: "failed"; found: bigint[]; offline: boolean; detail?: string };

/**
 * What went wrong, said honestly: the network did not answer, or a node answered and refused. A
 * node's answer (an HTTP status such as 429 or 503, a JSON-RPC error) is a refusal even when it
 * arrived as one of viem's transport errors, and the detail is the node's own words, not viem's
 * sentence about them ("RPC Request failed.").
 */
function failureOf(error: unknown): { offline: boolean; detail?: string } {
  const answer = answerOf(error);
  if (!answer && isNetworkError(error)) return { offline: true };
  const said = answer?.words ?? (error instanceof BaseError ? error.shortMessage : error instanceof Error ? error.message : undefined);
  const detail = [answer?.status === undefined ? undefined : `HTTP ${answer.status}`, said].filter(Boolean).join(": ");
  return detail ? { offline: false, detail: detail.split("\n")[0]!.slice(0, 200) } : { offline: false };
}

/**
 * "Look for a newer hand from the same account": Core numbers its Hands, so every Hand
 * raised after this one has a larger number, and `hands(id).raiser` says whose it is. Core's
 * `handsCount` is read first (one request); then the screen says how many Hands the look reads
 * and in how many requests (each reads up to 200 Hands in one call through the forwarder), and
 * the read made is the one announced. Any later Hand by the same address counts, even one raised
 * while this one was still open. At most the newest 20 000 are read. It can be stopped; what was
 * found stays. A Hand found opens its public view only: it has its own link, which this page
 * does not have. No log is read, so neither how long ago this Hand ended nor a node's limit on
 * log ranges changes it. The count is read when the screen opens, so a Hand raised after that is
 * in the look only once the page is opened again; reading it again at the press would make the
 * look differ from what was announced.
 */
function Newer({ core, handId, raiser }: { core: Address; handId: bigint; raiser: Address }) {
  const [plan, setPlan] = useState<Plan>({ status: "counting" });
  const [again, setAgain] = useState(0);
  const [look, setLook] = useState<Look>({ status: "idle" });
  const stop = useRef(false);

  useEffect(() => {
    let live = true;
    setPlan({ status: "counting" });
    findLaterHands(clientOf(config.chain.id), core, handId, raiser, { forwarder: config.forwarder }).then(
      (counted) => live && setPlan({ status: "counted", look: counted }),
      (error: unknown) => live && setPlan({ status: "failed", ...failureOf(error) }),
    );
    return () => {
      live = false;
    };
  }, [core, handId, raiser, again]);

  if (plan.status === "counting") return null;
  if (plan.status === "failed") {
    return (
      <div className="flex flex-col gap-2">
        <p className="ah-label m-0" data-testid={TID.hand.newerFailed} data-value={plan.offline ? "offline" : "refused"}>
          {t(plan.offline ? "hand.newer.countOffline" : "hand.newer.countRefused")}
        </p>
        {plan.detail ? (
          <Proof>
            <p className="ah-meta ah-meta--exact m-0">{plan.detail}</p>
          </Proof>
        ) : null}
        <QuietButton compact className="self-start" onClick={() => setAgain((n) => n + 1)}>
          {t("hand.newer.retry")}
        </QuietButton>
      </div>
    );
  }
  const finder = plan.look;
  if (finder.reads === 0) {
    return (
      <p className="ah-label m-0" data-testid={TID.hand.newerNone} data-value="none-after">
        {t("hand.newer.nothingAfter")}
      </p>
    );
  }

  async function run() {
    stop.current = false;
    const of = finder.requests;
    setLook({ status: "reading", done: 0, of, found: [] });
    let found: bigint[] = [];
    let read = 0;
    try {
      const hands = await finder.run((sofar, done) => {
        read = done;
        found = sofar.map((hand) => hand.handId);
        setLook({ status: "reading", done, of, found });
        return !stop.current;
      });
      found = hands.map((hand) => hand.handId);
      setLook(stop.current && read < of ? { status: "stopped", done: read, of, found } : { status: "done", of, found });
    } catch (error) {
      setLook({ status: "failed", found, ...failureOf(error) });
    }
  }

  const after = Number(finder.after);
  const meta = finder.capped
    ? t("hand.newer.metaCapped", { n: finder.reads, total: after, k: finder.requests })
    : t("hand.newer.meta", { n: finder.reads, k: finder.requests });
  const found = look.status === "idle" ? [] : look.found;
  return (
    <div className="flex flex-col gap-3">
      {look.status === "idle" ? (
        <>
          <QuietButton data-testid={TID.hand.newerLook} onClick={() => void run()} className="self-start">
            {t("hand.newer.look")}
          </QuietButton>
          <Proof>
            <p className="ah-meta m-0" data-testid={TID.hand.newerCount} data-value={finder.requests} data-hands={finder.reads}>
              {meta}
            </p>
          </Proof>
        </>
      ) : null}
      {look.status === "reading" ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="ah-meta m-0" role="status">
            {t("hand.newer.reading", { done: look.done, n: look.of })}
          </p>
          <QuietButton compact variant="text" onClick={() => (stop.current = true)}>
            {t("hand.newer.stop")}
          </QuietButton>
        </div>
      ) : null}
      {look.status === "stopped" ? <p className="ah-label m-0">{t("hand.newer.stopped", { done: look.done, n: look.of })}</p> : null}
      {look.status === "failed" ? (
        <>
          <p className="ah-label m-0" data-testid={TID.hand.newerFailed} data-value={look.offline ? "offline" : "refused"}>
            {t(look.offline ? "hand.newer.failed" : "hand.newer.refused")}
          </p>
          {look.detail ? (
            <Proof>
              <p className="ah-meta ah-meta--exact m-0">{look.detail}</p>
            </Proof>
          ) : null}
        </>
      ) : null}
      {found.length > 0 ? (
        <div className="flex flex-col gap-2" data-testid={TID.hand.newerFound} data-value={found.map(String).join(",")} data-look={look.status}>
          <p className="ah-label m-0 font-bold">{found.length === 1 ? t("hand.newer.found", { number: found[0]!.toString() }) : t("hand.newer.foundMany", { count: found.length })}</p>
          <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
            {found.map((id) => (
              <li key={id.toString()}>
                <QuietButton compact className="ah-exact" onClick={() => navigate(handPath({ chainId: config.chain.id, core, handId: id }))}>
                  {t("hand.newer.open", { number: id.toString() })}
                </QuietButton>
              </li>
            ))}
          </ul>
          <p className="ah-label m-0">{t(found.length === 1 ? "hand.newer.ownLink" : "hand.newer.ownLinks")}</p>
        </div>
      ) : null}
      {look.status === "done" && found.length === 0 ? (
        <p className="ah-label m-0" data-testid={TID.hand.newerNone} data-value="none-by-raiser">
          {t("hand.newer.none")}
        </p>
      ) : null}
    </div>
  );
}
