import { handLogs, handLogsAt, payeeRefused, raiserShakes, readDescription, readThank, setupCall, thankCall, type Call, type Receipt } from "@ahand/sdk";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isAddressEqual, type Hex, type TransactionReceipt } from "viem";

import { config, PAYEE_CONTRACTS } from "../../config";
import { notShown } from "../../not-shown";
import { tally } from "../../count";
import { clientOf, useChainStatus, useCost, useHand, useNow } from "../../chain";
import { currentLang, t, useLang } from "../../i18n";
import { chainName } from "../../i18n/common/chain";
import { TID } from "../../testids";
import { addrsIn, Chat, Carried, CostLine, costMoney, ethText, HandCard, handDescriptionOf, ErrorBand, StepList, Mark, Proof, QuietButton, SwipeButton, stepOf, TxRail, WindowWhy, minute, percent, shortAddress, ActButton, money, Loading } from "../../ui";
import { ConnectSheet, ownWindow, thankedProbe, freeAccount, freeAtPress, useFree, useSend, useWallet, type Intent, type SendResult, lookAgain } from "../../wallet";
import { keepIntent, recheck, type Checked } from "./check";
import { closedTo, handLogsOf, landedFlags, payeeFindings, payeeRefusedIn, predictPayouts, verifyThanked, type Payout } from "./model";
import { Donate } from "./Donate";
import { Predicted } from "./Predicted";
import { ThankReceipt, WithoutUs } from "./Receipt";
import { Go, Section, Sectioned } from "../../ui/Sectioned";
import { SendNote } from "../../shell/SendNote";
import { rootListOf } from "../down/model";
import { receiptPeople } from "../../ui/receipt-people";
import { isListed, useDecimals, useRaisedMode, useRouteHands } from "../hand/useHeld";
import { toldThanked } from "../../notify";

/** What the screen shows after the swipe. */
type Outcome =
  | {
      kind: "done";
      receipt: Receipt;
      payouts: Payout[];
      hash: Hex;
      /** Every transaction the thanks took, in order; the last one carries the thanks. */
      sent: Hex[];
      /** The last transaction's receipt, when this screen's own send waited for it. */
      inHand?: TransactionReceipt;
      before?: boolean;
    }
  | { kind: "unconfirmed"; hash: Hex; why: string }
  /** `held`: it is not known whether it went out, so it is not offered again. */
  | { kind: "failed"; what: string; kept: string; code?: string; held?: true };

/** The sentence for a send that did not end in a thank, and what it did not cost. */
export function failureOf(result: Exclude<SendResult, { ok: true }>, of: number): Extract<Outcome, { kind: "failed" }> {
  const firstLanded = of > 1 && result.sent.length > 0 && result.step > 0;
  const kept = firstLanded ? t("thank.firstStepOnly") : t("common.error.nothingLeft");
  // What the wallet answered, when the failure is its own, for the lens.
  const said = result.said ? { code: result.said } : {};
  switch (result.reason) {
    case "refused":
      return { kind: "failed", what: t(`core.${result.refusal.name}`), kept, code: result.refusal.name };
    case "reverted": {
      // A revert on the chain spent the cost of trying, so "nothing left your account" would be untrue.
      const spent = firstLanded ? t("thank.firstStepOnly") : t("thank.reverted.kept");
      return result.refusal
        ? { kind: "failed", what: t(`core.${result.refusal.name}`), kept: spent, code: result.refusal.name }
        : { kind: "failed", what: t("thank.reverted"), kept: spent };
    }
    case "rejected":
      return { kind: "failed", what: t("common.error.refused"), kept: firstLanded ? kept : "", ...said };
    case "short-gas":
      return { kind: "failed", what: t("common.error.shortGas", { extra: costMoney(result.gas, 6, currentLang()) }), kept: "" };
    case "not-free":
      return { kind: "failed", what: t("common.error.notFree"), kept: "" };
    case "short-eth":
      return { kind: "failed", what: t("common.error.shortEth", { extra: ethText(result.need - result.have, currentLang()) }), kept: "" };
    case "offline":
      return { kind: "failed", what: t("common.time.offline"), kept };
    case "stopped":
      return { kind: "failed", what: firstLanded ? t("core.InvalidGiverSig") : t("common.error.nothingSent"), kept: firstLanded ? kept : "" };
    case "needs-wallet":
      return { kind: "failed", what: t("thank.connect"), kept: t("common.error.nothingSent") };
    case "dropped":
      return { kind: "failed", what: t("common.send.dropped"), kept: firstLanded ? t("thank.firstStepOnly") : "", code: "DROPPED" };
    case "unknown":
      return { kind: "failed", what: t("common.send.unknown"), kept: "", code: "UNKNOWN", held: true, ...said };
    case "wrong-network":
      return { kind: "failed", what: t("common.error.wrongNetwork", { network: chainName(config.chain) }), kept: "" };
    case "failed-check":
      return { kind: "failed", what: t("thank.reverted"), kept, code: result.message };
    default:
      // The account or the wallet failed before anything was sent: the network was never asked.
      return { kind: "failed", what: t(firstLanded ? "common.send.firstStep" : "common.error.unknown"), kept: "", code: result.said ?? ("message" in result ? result.message : result.reason) };
  }
}

export function ThankFlow({ checked, onAnother }: { checked: Checked; onAnother: () => void }) {
  const lang = useLang();
  const { opened, hand, signedShakes, signedGive, setup } = checked;
  const core = opened.head.core;
  const chainId = opened.head.chainId;
  const read = useHand(core, hand.handId, chainId);
  const route = useRouteHands(opened, useRaisedMode({ chainId, core, handId: hand.handId }));
  const now = useNow(chainId);
  const status = useChainStatus(chainId);
  const offline = status.offline || status.stale;
  const view = read.data?.coreHand;
  const state = read.data?.state;
  const decimals = useDecimals(view?.token);
  const wallet = useWallet();
  const send = useSend();
  const [outcome, setOutcome] = useState<Outcome | undefined>(undefined);
  // The way in, opened by the action itself when nobody is in.
  const [asking, setAsking] = useState(false);
  const [landed, setLanded] = useState<boolean[] | undefined>(undefined);
  // The Give that Core's record of this Hand's thanks names, once read: only another Give closes the screen.
  const [thankedWith, setThankedWith] = useState<Hex | undefined>(undefined);
  const [ticked, setTicked] = useState<boolean[]>(() => checked.dropped.map(() => false));
  const [anyway, setAnyway] = useState(false);
  /** The wallet's answer was lost: the thanks is being looked for by the nonce and the Hand's `Thanked`. Its words, for the lens, are kept beside. */
  const [unknown, setUnknown] = useState<{ said?: string }>();
  /** The raiser stopped waiting for it: held until the last look has ended. */
  const [letGo, setLetGo] = useState(false);
  /** The thanks that was let go of: it may still land, so a second press that sends nothing leaves it on the record for the next visit. */
  const waitedFor = useRef<Intent>(undefined);
  /**
   * The setup step landed and the thanks did not (a failure after it, or a reload that found only
   * the setup): the account exists, so the next swipe sends the thanks alone.
   */
  const [setupDone, setSetupDone] = useState(false);
  /** The person's own press on this page ended in a thanks: its receipt is the answer, brought into view (ui/Sectioned.tsx `bring`). */
  const [answered, setAnswered] = useState(false);
  const needsSetup = setup !== undefined && !setupDone;
  const busy = useRef(false);
  /** The press is taken and nothing is asked of the wallet yet: whether aHand pays is being asked. */
  const [starting, setStarting] = useState(false);
  // The Hand's whole root list, which Signals is shown before a donation on a Hand with data.
  const list = useMemo(() => (view ? rootListOf(view.dataHash, opened.ofHand) : undefined), [view?.dataHash, opened]);
  const probe = useMemo(() => thankedProbe(core, hand.handId), [core, hand.handId]);
  const keep = useCallback((intent: Intent) => keepIntent(checked.record, intent), [checked.record]);

  const calls = useMemo<Call[]>(() => {
    // Sent with its worst gas, never the wallet's estimate, so no payout gets less than its limit
    // (docs/defaults.md). It is within one transaction's limit, or the screen stops at "too-long".
    const thank: Call = { ...thankCall(core, hand.handId, signedShakes, signedGive), gas: BigInt(checked.gas.gasLimit) };
    return setup && needsSetup ? [setupCall(setup), thank] : [thank];
  }, [core, hand.handId, signedShakes, signedGive, setup, needsSetup, checked.gas.gasLimit]);

  const payouts = useMemo(() => (view ? predictPayouts(view.reward, signedShakes, signedGive.give) : undefined), [view, signedShakes, signedGive]);
  const findings = useMemo(() => (payouts && view ? payeeFindings(payouts, { core, raiser: view.raiser, token: view.token, ...PAYEE_CONTRACTS }) : []), [payouts, view, core]);
  // Duty 11: a payee at the raiser's address is already among `findings`; a link handed to a key at
  // the raiser's address pays nothing by itself, so it is named here once per Shake.
  const keyShakes = useMemo(() => raiserShakes(hand.raiser, signedShakes).filter((shake) => shake.as !== "payee"), [hand.raiser, signedShakes]);
  // The account's own window is open for the thanks: the line under the steps says why.
  const windowOpen = ownWindow(wallet) && send.state.phase === "asking";
  const isRaiser = wallet.status === "connected" && wallet.address !== undefined && isAddressEqual(wallet.address, hand.raiser);
  const resigned = checked.verdict === "re-signed";

  const stoppedBy: string | undefined = !checked.gas.fits
    ? "too-long"
    : payeeRefusedIn(findings)
      ? "payee"
      : state === "thanked" || state === "refunded"
        ? "closed"
        : state === "expired"
          ? "expired"
          : resigned && !anyway
            ? "resigned"
            : undefined;
  const ready = stoppedBy === undefined && state === "open" && isRaiser && decimals !== undefined;
  // What it costs stands by the button for as long as it can be pressed, after a press that came to nothing too.
  const priced = ready && (!outcome || (outcome.kind === "failed" && !outcome.held));
  const cost = useCost(priced ? calls : undefined, ready ? wallet.address : undefined, chainId);
  const free = useFree(ready && view?.reward === 0n && !needsSetup && freeAccount(wallet), "thank");

  /** Reads this Hand's logs in the receipt's block again and flags each row as the chain shows it. */
  const flagLanded = useCallback(
    async (receipt: Receipt, block: bigint) => {
      setLanded(receipt.rows.map(() => false));
      let again: Awaited<ReturnType<typeof handLogs>>;
      try {
        again = await handLogs(clientOf(chainId), core, hand.handId, { fromBlock: block, toBlock: block });
      } catch {
        return; // the rows stay unflagged; the receipt itself came from the transaction's logs
      }
      const flags = landedFlags(receipt, again);
      // One row after another, in Core's order: the pace of the sweep, not a reading of any clock.
      flags.forEach((flag, index) => {
        setTimeout(() => setLanded((before) => (before ? before.map((value, i) => (i === index ? flag : value)) : before)), 140 * (index + 1));
      });
    },
    [chainId, core, hand.handId],
  );

  /** Says how a send ended; true when it ended in this thanks, as its own logs show. */
  const settle = useCallback(
    async (result: SendResult): Promise<boolean> => {
      if (!result.ok) {
        // The screen was left: the thanks may still land, and the intent stays for the next visit.
        if (result.reason === "stopped" && result.intent) return false;
        if (calls.length > 1 && result.step > 0 && result.sent.length > 0) setSetupDone(true);
        setOutcome(failureOf(result, calls.length));
        void keepIntent(checked.record, result.reason === "dropped" || result.reason === "reverted" ? undefined : waitedFor.current);
        return false;
      }
      if (result.step < result.of - 1) {
        // Only the setup step landed (resumed after a reload): the thanks itself was not sent, and
        // the next swipe sends it alone.
        setSetupDone(true);
        void keepIntent(checked.record, undefined);
        return false;
      }
      const logs = handLogsOf(result.receipt.logs, core, hand.handId);
      const verdict = verifyThanked(logs, { signedShakes, give: signedGive.give });
      // How it ended is said at once: the record's clearing may wait for the device's store.
      void keepIntent(checked.record, undefined);
      if (!verdict.ok) {
        setOutcome({ kind: "unconfirmed", hash: result.receipt.transactionHash, why: verdict.why });
        return false;
      }
      setOutcome({ kind: "done", receipt: verdict.receipt, payouts: verdict.payouts, hash: result.receipt.transactionHash, sent: result.hashes, inHand: result.receipt });
      // The site's notify server may tell the giver, from this transaction's own logs.
      toldThanked(result.receipt.transactionHash, checked.record.replyTo);
      void flagLanded(verdict.receipt, result.receipt.blockNumber);
      return true;
    },
    [calls.length, checked.record, core, hand.handId, signedShakes, signedGive, flagLanded],
  );

  // A thanks sent from this device before a reload: follow its stored hash, send nothing.
  useEffect(() => {
    const intent = checked.record.thank;
    if (!intent || busy.current) return;
    busy.current = true;
    // Kept before the wallet answered: whether it went out at all is not known.
    if (!intent.hash && (intent.kind === "tx" || (intent.kind === "batch" && !intent.id))) setUnknown({});
    void send.resume(intent, { probe, onIntent: keep }).then(async (result) => {
      await settle(result);
      setUnknown(undefined);
      setLetGo(false);
      busy.current = false;
    });
    // Once, when the screen opens: the stored intent is the one this check found.
  }, []);

  // Which Give the Hand was thanked for, read once the chain says it was thanked.
  useEffect(() => {
    if (state !== "thanked") return;
    let live = true;
    readThank(clientOf(chainId), core, hand.handId)
      .then((stored) => {
        if (live) setThankedWith(stored.giveHash);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [state, chainId, core, hand.handId]);

  // A Hand already thanked for this very Give (and no send of ours in flight): its receipt, from the chain. Over a send that
  // failed too: one let go of may have landed as the next one went, and Core refused the next one because of it.
  useEffect(() => {
    if (state !== "thanked" || !view || (outcome ? outcome.kind !== "failed" : busy.current)) return;
    let live = true;
    (async () => {
      const client = clientOf(chainId);
      const stored = await readThank(client, core, hand.handId);
      if (stored.giveHash.toLowerCase() !== checked.giveHash.toLowerCase()) return;
      const logs = await handLogsAt(client, core, hand.handId, view.closedAt);
      const verdict = verifyThanked(logs, { signedShakes, give: signedGive.give });
      if (!live || !verdict.ok) return;
      const hash = verdict.receipt.rows[0]!.log.transactionHash;
      setOutcome({ kind: "done", receipt: verdict.receipt, payouts: verdict.payouts, hash, sent: [hash], before: true });
      setLanded(landedFlags(verdict.receipt, logs));
    })().catch(() => undefined);
    return () => {
      live = false;
    };
  }, [state, outcome, view, chainId, core, hand.handId, checked.giveHash, signedShakes, signedGive]);

  const sayThanks = async () => {
    if (busy.current || !ready) return;
    busy.current = true;
    tally("thank-begun");
    setOutcome(undefined);
    setStarting(true);
    // Asked at the press too: the line may not have had its answer yet, or it is out of date.
    const paid = await freeAtPress("thank", free, view?.reward === 0n && !needsSetup);
    setStarting(false);
    if (paid === "not-free") {
      setOutcome(failureOf({ ok: false, reason: "not-free", step: 0, sent: [], message: "closed" }, calls.length));
      busy.current = false;
      return;
    }
    let result = await send.send(calls, {
      ...(paid ? { free: "thank" as const } : {}),
      onIntent: keep,
      between: () => recheck(clientOf(chainId), checked),
      steps: needsSetup ? [{ action: "setup" }, { action: "thank", probe }] : [{ action: "thank", probe }],
    });
    if (!result.ok && result.reason === "unknown") {
      // Never "nothing was sent" and never a second thanks: look for this one first.
      setUnknown(result.said ? { said: result.said } : {});
      result = await send.resume(result.intent, { probe, onIntent: keep });
    }
    // The receipt answers the press that sent it; a thanks found on opening moves nothing.
    if (await settle(result)) setAnswered(true);
    setUnknown(undefined);
    setLetGo(false);
    busy.current = false;
  };

  const sending = starting || (send.state.phase !== "idle" && send.state.phase !== "done" && send.state.phase !== "failed");
  // Its answer was lost, or the network has not seen it after a fair wait: it may never come, so the raiser may stop waiting, once one more look has not found it either. Core takes one thanks for a Hand, so a second is safe.
  const unseen = send.state.unseen === true && send.state.phase === "watching";
  const stopWaiting =
    (unknown || unseen) && send.state.phase === "watching" && !letGo
      ? async () => {
          setLetGo(true);
          const intent = checked.record.thank;
          const seen = intent ? await lookAgain(clientOf(chainId), intent, probe) : "open";
          // The following went on meanwhile, and has found it or ended by itself.
          if (checked.record.thank !== intent) return;
          // It came, or a node's pool holds it, or nobody could look: followed on, and it may be let go of again.
          if (seen === "found" || seen === "offline") return setLetGo(false);
          waitedFor.current = intent;
          send.reset();
        }
      : undefined;
  // A Hand the site does not show is thanked as any other, and its card has no words.
  const description = notShown(opened.head) ? undefined : readDescription(opened);
  const noReward = view !== undefined && view.reward === 0n;
  const allTicked = ticked.every(Boolean);
  const done = outcome?.kind === "done";

  // Why the thanks did not go, or cannot: one reason at a time, over the action (ui/Sectioned.tsx `Go`).
  const closed = stoppedBy === "closed" ? closedTo(state, thankedWith, checked.giveHash) : undefined;
  // Thanked for another answer meanwhile, by a thank let go of or on another device: that is why, and the reward is gone from the contract.
  const why =
    outcome?.kind === "failed" && closed !== "other" ? (
      <div data-testid={TID.thank.error} data-value={outcome.code ?? ""}>
        <ErrorBand what={outcome.what} {...(outcome.kept ? { kept: outcome.kept } : {})} {...(outcome.code ? { code: outcome.code } : {})} />
      </div>
    ) : outcome?.kind === "unconfirmed" ? (
      <div data-testid={TID.thank.error} data-value="unconfirmed">
        <ErrorBand what={t("thank.notConfirmed")} code={outcome.why} />
      </div>
    ) : unknown || unseen ? (
      <SendNote lost={unknown !== undefined} stop={stopWaiting} told kept testId={TID.thank.unknown} {...unknown} />
    ) : closed ? (
      <div data-testid={TID.thank.error} data-value="closed">
        <ErrorBand what={t(closed === "other" ? "thank.error.thankedOther" : "thank.error.closed")} />
      </div>
    ) : stoppedBy === "expired" ? (
      <div data-testid={TID.thank.error} data-value="Expired">
        <ErrorBand what={t("core.Expired")} code="Expired" />
      </div>
    ) : wallet.status === "connected" && !isRaiser && stoppedBy !== "closed" ? (
      <div data-testid={TID.thank.error} data-value="NotRaiser">
        <ErrorBand what={t("core.NotRaiser")} kept={t("common.error.nothingSent")} code="NotRaiser" />
      </div>
    ) : priced && (cost.status === "refused" || cost.status === "offline") ? (
      <div data-testid={TID.thank.cost}>
        {cost.status === "refused" ? <ErrorBand what={t(`core.${cost.refusal.name}`)} kept={t("common.error.nothingSent")} code={cost.refusal.name} /> : <ErrorBand what={t("common.error.offline")} />}
      </div>
    ) : undefined;

  // What stands beside the sections from 1100 px and follows them on a narrower screen, as on
  // /give and /shake: the Hand being thanked for, the thanks on its way, and the one action.
  const side = (
    <>
      <Section id="thank-hand" label={t("thank.hand.label")} beside>
          {view && decimals !== undefined ? (
            <HandCard
              state={state === "missing" ? undefined : state}
              description={handDescriptionOf(description)}
              reward={view.reward}
              decimals={decimals}
              listed={isListed(view.token)}
              expiry={view.expiry}
              {...(view.closedAt ? { closedAt: view.closedAt } : {})}
              claimBps={view.minClaimBps}
              viewer="raiser"
              // The terms decided what came; at the moment of thanking they decide nothing more.
              short
              raiser={view.raiser}
              handId={hand.handId}
              {...(now ? { block: { number: now.number, timestamp: now.timestamp } } : {})}
            />
          ) : (
            <Loading holds={read.loading && !status.offline}>{t("common.loading")}</Loading>
          )}

      </Section>
      <section className="flex flex-col gap-4 empty:hidden">
        {/* The thanks on its way: over the page while it is carried out, in the page once it has ended
            (or while a lost answer, or one the network has not seen, is looked for, which is said in words and may take long). One that
            failed has no progress to show: the reason over the action says how it ended. */}
        {send.state.phase !== "idle" && send.state.phase !== "failed" ? (
          <Carried busy={sending && !unknown && !unseen} at={stepOf(send.state)} asking={windowOpen} label={t("thank.working")} testId={TID.thank.busy}>
            <div className="flex flex-col gap-4" data-testid={TID.thank.txRail} data-phase={send.state.phase} data-step={send.state.step} data-of={send.state.of}>
              {send.state.of > 1 && !send.state.atomic ? (
                <StepList
                  items={[
                    { key: "setup", label: t("thank.step.setup"), why: t("thank.why.setup") },
                    { key: "thanks", label: t("thank.step.thanks"), why: t("thank.why.thanks") },
                  ]}
                  at={send.state.phase === "done" ? 2 : send.state.step}
                  asking={windowOpen}
                />
              ) : windowOpen ? (
                <WindowWhy>{t("thank.why.thanks")}</WindowWhy>
              ) : null}
              <TxRail reached={send.state.reached ?? "sent"} local={!config.chain.hasL1} offline={offline && send.state.phase === "watching"} unseen={send.state.unseen === true && send.state.phase === "watching"} />
            </div>
          </Carried>
        ) : null}
      </section>
      {/* The action: its cost and the swipe. Who gets what stands in the table above. */}
      {!done && (stoppedBy === "closed" || stoppedBy === "expired") ? (
        // Nothing to press any more: the reason stands where the action stood.
        why ? <Go said={why} /> : null
      ) : !done ? (
        <Go said={why}>
          {priced && cost.status !== "refused" && cost.status !== "offline" ? (
            <div data-testid={TID.thank.cost}>
              {cost.status === "ok" ? (
                <CostLine cost={cost.cost} prices={config.prices} gas={cost.gas} free={free} {...(cost.usdc ? { usdc: cost.usdc } : {})} />
              ) : (
                <Loading>{t("thank.costChecking")}</Loading>
              )}
            </div>
          ) : null}
          {/* The confirmation of "Thank" on the asker's page (docs/phone.md): it says what goes out, with no
              hand, and is held, since a payout does not come back. With nobody in, a press opens the way in. */}
          <ActButton
            hold={wallet.status === "connected"}
            variant="amber"
            data-testid={TID.thank.swipe}
            disabled={wallet.status === "connected" ? !ready || sending || letGo || cost.status === "refused" || outcome?.kind === "unconfirmed" || (outcome?.kind === "failed" && outcome.held === true) : false}
            onClick={() => (wallet.status === "connected" ? void sayThanks() : setAsking(true))}
          >
            {noReward ? t("thank.swipe.noReward") : view && decimals !== undefined ? t("thank.swipe.amount", { amount: money(view.reward, decimals, lang, { listed: isListed(view.token) }) }) : t("thank.swipe")}
          </ActButton>
          {asking && wallet.status !== "connected" ? <ConnectSheet onClose={() => setAsking(false)} /> : null}
        </Go>
      ) : null}

      <WithoutUs calls={calls} />

      {/* Only when it did not go through: after the thanks there is nothing left to do here. */}
      {outcome?.kind === "failed" || outcome?.kind === "unconfirmed" ? (
        <QuietButton className="self-start" onClick={onAnother}>
          {t("thank.again")}
        </QuietButton>
      ) : null}
    </>
  );

  return (
    // The screen in sections (ui/Sectioned.tsx), as /raise, /give and /shake are: the answer and
    // who gets what; the Hand and the one action stand beside them from 1100 px.
    <Sectioned
      label={t("thank.nav.label")}
      testId={TID.thank.nav}
      sections={[
        { id: "thank-answer", label: t("thank.nav.answer") },
        { id: "thank-split", label: t("thank.nav.split"), ...(view && decimals !== undefined && !noReward ? { value: money(view.reward, decimals, lang, { listed: isListed(view.token) }) } : {}) },
        { id: "thank-hand", label: t("thank.nav.hand"), beside: true },
      ]}
      side={side}
      locked={sending}
      {...(answered ? { bring: "thank-done" } : {})}
    >
      {/* 1. The answer. Its heading is the screen's: a screen in sections has no title above them. */}
      <Section id="thank-answer" heading="h1" label={t("thank.answer")}>
        {/* What the thanks is for: the giver's own words, when this device holds them (an answer
            that came through the relays; one pasted as a link carries none). */}
        {checked.record.words ? (
          <Chat lines={[{ id: checked.record.id, mine: false, text: checked.record.words }]} label={t("thank.answer")} their={t("thank.answer.them")} peer="giver" testId={TID.thank.answer} />
        ) : null}

        {/* Step 2 passed: Core's own answer, with its source. */}
        <div className="flex flex-col gap-2">
          <p className="m-0 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[length:var(--fs-body-md)] font-semibold">
            <span>
              {t("thank.checked")}
              {/* How it was checked is the lens's, added after the same sentence. */}
              <Proof> {t("thank.checked.how")}</Proof>
            </span>
            <Mark
              kind="chain"
              source={
                <span className="flex flex-col gap-1">
                  <span className="ah-meta ah-meta--exact">{t(setup ? "thank.lens.checkedSetup" : "thank.lens.checked", { block: checked.checkedAt.toString() })}</span>
                  <span className="ah-meta ah-meta--exact">{t("thank.lens.giveHash", { hash: checked.giveHash })}</span>
                  <span className="ah-meta">{t("thank.lens.firstSeen", { time: minute(Math.floor(checked.firstSeen / 1000), lang) })}</span>
                </span>
              }
            />
          </p>
          {/* Who stood on the route is said once: the raiser's address beside the card's first line, each other hand's in its row of the split below. */}
        </div>

        {resigned ? (
          <div className="ah-card flex flex-col gap-3 p-4" data-testid={TID.thank.resigned}>
            <p className="m-0 font-semibold leading-snug">
              {addrsIn(
                t("thank.resigned", { holders: checked.dropped.map((d) => (d.payee ? shortAddress(d.payee) : shortAddress(d.key))).join(", ") }),
                checked.dropped.map((d) => d.payee ?? d.key),
              )}
            </p>
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {checked.dropped.map((shaker, index) => (
                <li key={shaker.key} className="flex flex-col gap-1" data-testid={TID.thank.dropped} data-index={index} data-payee={shaker.payee ?? ""} data-bps={shaker.bps}>
                  <s className="ah-meta ah-meta--exact break-all">
                    {shaker.payee ?? shaker.key} · {shaker.bps > 0 ? t("thank.resigned.margin", { share: percent(shaker.bps, lang) }) : t("thank.resigned.noMargin")}
                  </s>
                  <label className="flex min-h-[44px] items-center gap-3">
                    <input
                      type="checkbox"
                      className="h-5 w-5 accent-[var(--ink)]"
                      data-testid={TID.thank.droppedTick}
                      data-index={index}
                      checked={ticked[index] ?? false}
                      disabled={anyway || done}
                      onChange={(event) => setTicked((before) => before.map((value, i) => (i === index ? event.target.checked : value)))}
                    />
                    <span>{t("thank.resigned.tick")}</span>
                  </label>
                </li>
              ))}
            </ul>
            {checked.earlierSeen !== undefined ? (
              <p className="ah-meta m-0" data-testid={TID.thank.firstSeen}>
                {t("thank.lens.firstSeen", { time: minute(Math.floor(checked.earlierSeen / 1000), lang) })}
              </p>
            ) : null}
            {anyway ? (
              <p className="ah-label m-0">{t("thank.resigned.overridden")}</p>
            ) : (
              <QuietButton className="self-start" data-testid={TID.thank.anyway} disabled={!allTicked} onClick={() => setAnyway(true)}>
                {t("thank.resigned.anyway")}
              </QuietButton>
            )}
          </div>
        ) : null}
        {checked.verdict === "branch" ? <p className="ah-note m-0">{t("thank.branch")}</p> : null}

        {findings.map((finding) => (
          <p
            key={`${finding.row}-${finding.problem}`}
            className={payeeRefused(finding.problem) ? "ah-alert m-0" : "ah-note m-0"}
            data-testid={payeeRefused(finding.problem) ? TID.thank.payeeRefused : TID.thank.payeeFlag}
            data-value={finding.payee}
          >
            {t(`thank.payee.${finding.problem}`)} <span className="ah-exact break-all">{finding.payee}</span>
          </p>
        ))}
        {keyShakes.map((shake) => (
          <p key={`key-${shake.position}`} className="ah-note m-0" data-testid={TID.thank.keyFlag} data-value={shake.position}>
            {t("thank.key.raiser", { n: shake.position + 1 })}
          </p>
        ))}

        {!checked.gas.fits ? (
          <p className="ah-alert m-0" data-testid={TID.thank.tooLong}>
            {t("thank.tooLong")}
          </p>
        ) : null}

        {setupDone && !outcome ? (
          <p className="ah-note m-0" role="status" data-testid={TID.thank.setupDone}>
            {t("thank.setupDone")}
          </p>
        ) : null}

        {setup && needsSetup ? (
          <div className="ah-note flex flex-col gap-2" data-testid={TID.thank.setupBand}>
            <p className="m-0">{t("thank.setup")}</p>
            {/* Always two: the thanks carries its own gas, which a batch cannot say (wallet/send.ts). */}
            <p className="m-0 font-normal" data-testid={TID.thank.twoSteps}>
              {t("thank.twoSteps")}
            </p>
            <Proof>
              <span className="ah-meta ah-meta--exact break-all">{t("thank.lens.factory", { factory: setup.factory })}</span>
              <span className="ah-meta ah-meta--exact break-all">{t("thank.lens.setupRuns", { forwarder: setup.forwarder })}</span>
            </Proof>
          </div>
        ) : null}

      </Section>

      {/* 2. Who gets what, then what the chain says once it is done. */}
      <Section id="thank-split" label={<span className="flex flex-wrap items-center gap-2">{t("thank.predicted.title")}<Mark kind="checked" source={<span className="ah-meta">{t("thank.predicted.note")}</span>} /></span>}>
        {payouts && decimals !== undefined && !done ? <Predicted heading={false} payouts={payouts} decimals={decimals} listed={isListed(view?.token)} noReward={noReward} gas={checked.gas} /> : null}

        {outcome?.kind === "done" && decimals !== undefined ? (
          <ThankReceipt
            receipt={outcome.receipt}
            landed={landed}
            people={receiptPeople(outcome.receipt.rows, signedShakes, route)}
            decimals={decimals}
            listed={isListed(view?.token)}
            hash={outcome.hash}
            sent={outcome.sent}
            {...(outcome.inHand ? { inHand: outcome.inHand } : {})}
            before={outcome.before === true}
            chainId={chainId}
            handId={hand.handId}
            raiser={hand.raiser}
          />
        ) : null}
        {/* Under the receipt, shut until it is pressed: the thanks is done without it. */}
        {outcome?.kind === "done" && view ? <Donate side="asking" chainId={chainId} core={core} handId={hand.handId} hand={view} give={signedGive.give} list={list} /> : null}

      </Section>
    </Sectioned>
  );
}

