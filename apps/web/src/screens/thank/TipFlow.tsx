import { approveCall, readDescription, readThank, setupCall, TIP_ABI, tipCall, type Call } from "@ahand/sdk";
import { useEffect, useMemo, useRef, useState } from "react";
import { erc20Abi, isAddressEqual, parseEventLogs, type Address, type TransactionReceipt } from "viem";

import { clientOf, useBlockRead, useChainStatus, useCost, useHand, useNow } from "../../chain";
import { config, PAYEE_CONTRACTS } from "../../config";
import { t, useLang } from "../../i18n";
import { TID } from "../../testids";
import { Carried, Chat, CostLine, ErrorBand, HandCard, handDescriptionOf, Mark, MoneyInput, QuietButton, StepList, SwipeButton, TxRail, useLens, WindowWhy, type MoneyReading, ActButton } from "../../ui";
import { approvalProbe, ConnectSheet, ownWindow, tippedProbe, useKeptSend, useWallet, type SendResult } from "../../wallet";
import { exactMoney } from "../raise/exact";
import type { Checked } from "./check";
import { isListed, useDecimals } from "../hand/useHeld";
import { payeeFindings, predictPayouts, predictTip, type Payout } from "./model";
import { Predicted } from "./Predicted";
import { WithoutUs } from "./Receipt";
import { Go, Section, Sectioned } from "../../ui/Sectioned";
import { sendFailure } from "../../shell/send-failure";
import { SendNote } from "../../shell/SendNote";

type Outcome = { kind: "done" } | { kind: "unconfirmed"; why: string } | { kind: "failed"; what: string; code?: string; held?: true };

/**
 * /tip: the thank screen's own flow for a tip (AHandTip). The answer is opened and checked as for
 * a thank (check.ts), and what is shown of it is the thank's: the Hand's card, the giver's words,
 * who gets what, the steps and the rail. What differs is the money: the tipper chooses the amount
 * and pays it from their own account, beside the Hand's reward, which nothing here touches. Anyone
 * may tip, in any state of the Hand. A tip is to an answer and the route it came by, split as a
 * thank splits the reward: a route reaches the raiser only with an answer at its end.
 */
export function TipFlow({ checked, onAnother }: { checked: Checked; onAnother: () => void }) {
  const lang = useLang();
  const tip = config.tip!;
  const { opened, hand, signedShakes, signedGive, setup } = checked;
  const core = opened.head.core;
  const chainId = opened.head.chainId;
  const read = useHand(core, hand.handId, chainId);
  const now = useNow(chainId);
  const status = useChainStatus(chainId);
  const view = read.data?.coreHand;
  const state = read.data?.state;
  const decimals = useDecimals(view?.token);
  const listed = isListed(view?.token);
  const wallet = useWallet();
  const account = wallet.status === "connected" ? wallet.address : undefined;
  const isRaiser = account !== undefined && view !== undefined && isAddressEqual(account, view.raiser);
  const kept = useKeptSend(undefined, { ...(view ? { approve: approvalProbe(view.token, tip) } : {}), tip: tippedProbe(tip, hand.handId) });
  const send = kept.tx;
  const busy = useRef(false);
  const [reading, setReading] = useState<MoneyReading>({ status: "empty" });
  const amount = reading.status === "ok" && reading.amount > 0n ? reading.amount : undefined;
  const [asking, setAsking] = useState(false);
  const lens = useLens();
  const [outcome, setOutcome] = useState<Outcome | undefined>(undefined);
  const thankedThis = useThankedThis(state, core, hand.handId, checked.giveHash);

  // What the account may already let Tip move, and holds: read again on every block.
  const funds = useBlockRead(account && view ? `${account}:${view.token}:${tip}` : undefined, async () => {
    const client = clientOf(chainId);
    const [allowance, balance] = await Promise.all([
      client.readContract({ address: view!.token, abi: erc20Abi, functionName: "allowance", args: [account!, tip] }),
      client.readContract({ address: view!.token, abi: erc20Abi, functionName: "balanceOf", args: [account!] }),
    ]);
    return { allowance, balance };
  }, chainId);
  const needsApprove = amount !== undefined && funds.data !== undefined && funds.data.allowance < amount;

  const payouts = useMemo<Payout[]>(() => predictTip(amount ?? 0n, signedShakes, signedGive.give, { tipper: account, tip, core }), [amount, signedShakes, signedGive, account, tip, core]);
  const paid = payouts.reduce((sum, row) => sum + row.amount, 0n);
  // Tip keeps back a share for itself, Core or the tipper; one for Signals it sends there, where
  // nothing can send it on. A route that pays Signals is not tipped.
  const toSignals = useMemo(
    () => (view ? payeeFindings(predictPayouts(0n, signedShakes, signedGive.give), { core, raiser: view.raiser, token: view.token, signals: PAYEE_CONTRACTS.signals }).filter((finding) => finding.problem === "signals") : []),
    [view, signedShakes, signedGive, core],
  );

  const calls = useMemo<Call[] | undefined>(() => {
    if (amount === undefined || !view || !funds.data) return undefined;
    return [...(setup ? [setupCall(setup)] : []), ...(needsApprove ? [approveCall(view.token, tip, amount)] : []), tipCall(tip, hand.handId, signedShakes, signedGive, amount)];
    // `funds.data` is read anew on every block: only whether it arrived, and `needsApprove`, change the calls.
  }, [amount, needsApprove, funds.data === undefined, view?.token, tip, hand.handId, signedShakes, signedGive, setup]);
  const steps = useMemo(() => {
    const list: { action: "setup" | "approve" | "tip"; label: string; why: string }[] = [];
    if (setup) list.push({ action: "setup", label: t("thank.step.setup"), why: t("thank.why.setup") });
    if (needsApprove && amount !== undefined && decimals !== undefined) list.push({ action: "approve", label: t("thank.tip.step.approve"), why: t("thank.tip.why.approve", { amount: exactMoney(amount, decimals, lang, listed) }) });
    list.push({ action: "tip", label: t("thank.tip.step.tip"), why: t("thank.tip.why.tip") });
    return list;
  }, [setup, needsApprove, amount, decimals, lang, listed]);

  const short = amount !== undefined && funds.data !== undefined && funds.data.balance < amount;
  const ready = amount !== undefined && paid > 0n && !short && checked.gas.fits && toSignals.length === 0 && decimals !== undefined && calls !== undefined;
  const priced = ready && (!outcome || (outcome.kind === "failed" && !outcome.held));
  const cost = useCost(priced ? calls : undefined, ready ? account : undefined, chainId);
  const windowOpen = ownWindow(wallet) && send.state.phase === "asking";
  const sending = send.state.phase !== "idle" && send.state.phase !== "done" && send.state.phase !== "failed";

  const settle = (result: SendResult) => {
    const failure = sendFailure(result);
    if (failure) return setOutcome({ kind: "failed", ...failure, ...(!result.ok && result.reason === "unknown" ? { held: true } : {}) });
    if (!result.ok) return;
    setOutcome(tippedAsPredicted(result.receipt, payouts) ? { kind: "done" } : { kind: "unconfirmed", why: "Tipped" });
  };

  const sendTip = async () => {
    if (busy.current || !ready || !calls) return;
    busy.current = true;
    setOutcome(undefined);
    const probes = { setup: undefined, approve: approvalProbe(view!.token, tip), tip: tippedProbe(tip, hand.handId) };
    settle(await kept.send(calls, { steps: steps.map((step) => ({ action: step.action, ...(probes[step.action] ? { probe: probes[step.action]! } : {}) })) }));
    busy.current = false;
  };

  const done = outcome?.kind === "done";
  const sum = (value: bigint) => (decimals !== undefined ? exactMoney(value, decimals, lang, listed) : "");

  // Why the tip did not go, over the action (ui/Sectioned.tsx `Go`).
  const why =
    outcome?.kind === "failed" ? (
      <div data-testid={TID.thank.error} data-value={outcome.code ?? ""}>
        <ErrorBand what={outcome.what} {...(outcome.code ? { code: outcome.code } : {})} />
      </div>
    ) : outcome?.kind === "unconfirmed" ? (
      <div data-testid={TID.thank.error} data-value="unconfirmed">
        <ErrorBand what={t("thank.tip.notConfirmed")} code={outcome.why} />
      </div>
    ) : kept.unknown ? (
      <SendNote lost {...(kept.said ? { said: kept.said } : {})} testId={TID.thank.unknown} />
    ) : priced && (cost.status === "refused" || cost.status === "offline") ? (
      <div data-testid={TID.thank.cost}>
        {cost.status === "refused" ? <ErrorBand what={t(`core.${cost.refusal.name}`)} kept={t("common.error.nothingSent")} code={cost.refusal.name} /> : <ErrorBand what={t("common.error.offline")} />}
      </div>
    ) : undefined;

  // What stands beside the sections from 1100 px and follows them on a narrower screen, as on
  // /give, /shake and /thank: the Hand being tipped for, the tip on its way, and the one action.
  const side = (
    <>
      <Section id="tip-hand" label={t("thank.tip.hand.label")} beside>
          {view && decimals !== undefined ? (
            <HandCard
              state={state === "missing" ? undefined : state}
              description={handDescriptionOf(readDescription(opened))}
              reward={view.reward}
              decimals={decimals}
              listed={listed}
              expiry={view.expiry}
              {...(view.closedAt ? { closedAt: view.closedAt } : {})}
              // Anyone may tip: the card speaks to the raiser as theirs, to anyone else as a Hand someone
              // raised. A tipper is not offered the helper's share, so the card names no claim for them.
              {...(isRaiser ? { claimBps: view.minClaimBps } : {})}
              viewer={isRaiser ? "raiser" : "shaker"}
              short
              raiser={view.raiser}
              handId={hand.handId}
              {...(now ? { block: { number: now.number, timestamp: now.timestamp } } : {})}
            />
          ) : (
            <p className="ah-label m-0">{t("common.loading")}</p>
          )}

      </Section>
      <section className="flex flex-col gap-4 empty:hidden">
        {send.state.phase !== "idle" && send.state.phase !== "failed" ? (
          <Carried busy={sending && !kept.unknown} label={t("thank.tip.working")} testId={TID.thank.busy}>
            <div className="flex flex-col gap-4" data-testid={TID.thank.txRail} data-phase={send.state.phase} data-step={send.state.step} data-of={send.state.of}>
              {done ? null : send.state.of > 1 && !send.state.atomic ? (
                <StepList items={steps.map((step) => ({ key: step.action, label: step.label, why: step.why }))} at={send.state.phase === "done" ? steps.length : send.state.step} asking={windowOpen} />
              ) : windowOpen ? (
                <WindowWhy>{steps.at(-1)!.why}</WindowWhy>
              ) : null}
              {/* Once it is said to be sent, how far the network has got is the lens's alone. */}
              {done && !lens ? null : <TxRail reached={send.state.reached ?? "sent"} local={!config.chain.hasL1} offline={(status.offline || status.stale) && send.state.phase === "watching"} />}
            </div>
          </Carried>
        ) : null}

      </section>
      {!done ? (
        <Go said={why}>
          {short ? <p className="ah-note m-0">{t("thank.tip.short")}</p> : null}
          {priced && cost.status !== "refused" && cost.status !== "offline" ? (
            <div data-testid={TID.thank.cost}>
              {cost.status === "ok" ? (
                <CostLine cost={cost.cost} prices={config.prices} gas={cost.gas} {...(cost.usdc ? { usdc: cost.usdc } : {})} />
              ) : (
                <p className="ah-meta m-0">{t("thank.costChecking")}</p>
              )}
            </div>
          ) : null}
          {/* A tip carries this answer's route onto the chain; a thanked answer's route is there already. */}
          {!thankedThis ? <p className="ah-label m-0">{t("thank.tip.public")}</p> : null}
          <ActButton
            hold={wallet.status === "connected"}
            variant="amber"
            data-testid={TID.thank.tipSwipe}
            // With nobody in, the press opens the way in and sends nothing.
            disabled={wallet.status === "connected" ? !ready || sending || cost.status === "refused" || outcome?.kind === "unconfirmed" || (outcome?.kind === "failed" && outcome.held === true) : false}
            onClick={() => (wallet.status === "connected" ? void sendTip() : setAsking(true))}
          >
            {amount !== undefined && decimals !== undefined ? t("thank.tip.swipe", { amount: sum(amount) }) : t("thank.tip.swipeEmpty")}
          </ActButton>
          {asking && wallet.status !== "connected" ? <ConnectSheet onClose={() => setAsking(false)} /> : null}
        </Go>
      ) : (
        // Where the action stood, so the person who pressed it reads that it is done.
        <Go>
          <p className="m-0 text-[length:var(--fs-body-lg)] font-semibold" role="status" data-testid={TID.thank.tipDone}>
            {t("thank.tip.done", { amount: sum(paid) })}
          </p>
        </Go>
      )}

      {calls ? <WithoutUs calls={calls} /> : null}

      {/* Only when it did not go through: after the thanks there is nothing left to do here. */}
      {outcome?.kind === "failed" || outcome?.kind === "unconfirmed" ? (
        <QuietButton className="self-start" onClick={onAnother}>
          {t("thank.again")}
        </QuietButton>
      ) : null}
    </>
  );

  return (
    // The thank screen's frame (Flow.tsx): the answer, the tip, who gets what; the Hand and the
    // one action stand beside them from 1100 px.
    <Sectioned
      label={t("thank.nav.label")}
      testId={TID.thank.nav}
      sections={[
        { id: "tip-answer", label: t("thank.nav.answer") },
        { id: "tip-amount", label: t("thank.tip.nav.amount"), ...(amount !== undefined && decimals !== undefined ? { value: sum(amount) } : {}) },
        { id: "tip-split", label: t("thank.nav.split") },
        { id: "tip-hand", label: t("thank.nav.hand"), beside: true },
      ]}
      side={side}
      locked={sending}
    >
      <Section id="tip-answer" heading="h1" label={t("thank.answer")}>
        {checked.record.words ? (
          <Chat lines={[{ id: checked.record.id, mine: false, text: checked.record.words }]} label={t("thank.answer")} their={t("thank.answer.them")} peer="giver" testId={TID.thank.answer} />
        ) : (
          <p className="ah-label m-0">{t("thank.checked")}</p>
        )}

      </Section>
      <Section id="tip-amount" label={t("thank.tip.nav.amount")}>
        {decimals !== undefined && !done ? (
          <div data-testid={TID.thank.tipAmount}>
            <MoneyInput
              label={t("thank.tip.amount")}
              decimals={decimals}
              listed={listed}
              onReading={setReading}
              disabled={sending}
              {...(funds.data ? { max: funds.data.balance, hint: t("thank.tip.balance", { amount: sum(funds.data.balance) }) } : {})}
            />
          </div>
        ) : null}

      </Section>
      <Section id="tip-split" label={<span className="flex flex-wrap items-center gap-2">{t("thank.predicted.title")}<Mark kind="checked" source={<span className="ah-meta">{t("thank.tip.note")}</span>} /></span>}>
        {amount !== undefined && decimals !== undefined ? <Predicted heading={false} payouts={payouts} decimals={decimals} listed={listed} noReward={false} gas={checked.gas} tip /> : null}

        {!checked.gas.fits ? (
          <p className="ah-alert m-0" data-testid={TID.thank.tooLong}>
            {t("thank.tooLong")}
          </p>
        ) : null}
        {toSignals.map((finding) => (
          <p key={finding.row} className="ah-alert m-0" data-testid={TID.thank.payeeRefused} data-value={finding.payee}>
            {t("thank.payee.signals")} <span className="ah-exact break-all">{finding.payee}</span>
          </p>
        ))}

      </Section>
    </Sectioned>
  );
}

/** Whether the raiser thanked this very Give: its route is on the chain already, so a tip shows nothing new. */
function useThankedThis(state: string | undefined, core: Address, handId: bigint, giveHash: string): boolean {
  const [thanked, setThanked] = useState(false);
  useEffect(() => {
    if (state !== "thanked") return;
    let live = true;
    readThank(clientOf(), core, handId)
      .then((stored) => live && setThanked(stored.giveHash.toLowerCase() === giveHash.toLowerCase()))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [state, core, handId, giveHash]);
  return thanked;
}

/**
 * Whether the transaction's own Tip logs moved what the screen said: every row it predicted to a
 * payee, of that amount, and nothing else. Read from the receipt, so it needs no second read.
 */
export function tippedAsPredicted(receipt: Pick<TransactionReceipt, "logs">, payouts: readonly Payout[]): boolean {
  const tip = config.tip;
  if (!tip) return false;
  const logs = parseEventLogs({ abi: TIP_ABI, logs: receipt.logs.filter((log) => log.address.toLowerCase() === tip.toLowerCase()) });
  const moved = logs.flatMap((log) => (log.eventName === "ShakerTipped" ? [`${log.args.payee.toLowerCase()}:${log.args.amount}`] : log.eventName === "GiverTipped" ? [`${log.args.payee.toLowerCase()}:${log.args.amount}`] : []));
  const expected = payouts.filter((row) => row.amount > 0n).map((row) => `${row.payee.toLowerCase()}:${row.amount}`);
  return logs.some((log) => log.eventName === "Tipped") && moved.length === expected.length && expected.every((row, index) => moved[index] === row);
}
