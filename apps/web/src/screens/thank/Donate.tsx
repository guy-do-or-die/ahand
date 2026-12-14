import { COUNT_UNIT, donationCalls, donationCounts, leastDonation, mintThankCall, SIGNALS_ABI, type Call, type CoreHand, type DonationSide, type Give, type SignalsList } from "@ahand/sdk";
import { useEffect, useMemo, useRef, useState } from "react";
import { erc20Abi, isAddressEqual, parseEventLogs, type Address, type Hex } from "viem";

import { CANONICAL_CORE, clientOf, useBlockRead, useChainStatus, useCost, useHand } from "../../chain";
import { config } from "../../config";
import { t, useLang } from "../../i18n";
import { fundName, fundNamed, FundPick, useFund } from "../../shell/funds";
import { OnExplorer } from "../../shell/OnExplorer";
import { sendFailure } from "../../shell/send-failure";
import { SendNote } from "../../shell/SendNote";
import { handKey } from "../../store/db";
import { TID } from "../../testids";
import { ActButton, addrsIn, Carried, CostLine, ErrorBand, MoneyInput, Proof, Row, StepList, TxRail, WindowWhy, type MoneyReading } from "../../ui";
import { Go } from "../../ui/Sectioned";
import { approvalProbe, ConnectSheet, donatedProbe, mintedProbe, ownWindow, useKeptSend, useWallet, type SendResult } from "../../wallet";
import { baresTitle, countAfter } from "../down/model";
import { useDecimals } from "../hand/useHeld";
import { exactMoney } from "../raise/exact";
import { donorOf, firstAmount, fundsFor, marksOf, marksText, readDonationPlace } from "./donation";
import { useOwnThanked, useThankedGive, type PlaceOfHand } from "./thanked";

/**
 * Money to a fund from either side of a thanked Hand (AHandSignals `donate`): a quiet row that
 * opens under itself, never by itself. It stands under the raiser's receipt on /thank and last on
 * the raiser's page of the Hand, and last on the page of the helper's own thanked answer, where
 * one line first says that the answer was thanked. Nothing is asked of a person who leaves it shut.
 *
 * It stands only where the configuration names Signals, Signals has a fund listed that this side
 * may give to, the Hand is in the token Signals counts in, and the account that may give is the one
 * in, or nobody is in. An answer confirmed by a one-time key has no account that could: its helper
 * gets no row, and its raiser reads that the helper's Signals go to that key. Once this side gave,
 * which Signals takes once, the row is a line that says so.
 *
 * Open, it holds how much, where to when there is a choice, that it is done once and the money does
 * not come back, and what is added to each side's Signals, worked out from what Signals holds now.
 * Shut, it forgets what was typed. A Hand with data is refused until its list was shown, so the
 * send is up to three calls, the mint, the approval of exactly the amount and the donation: one
 * batch where the wallet takes one, else one by one, and after a stop only what is left. What the
 * page says while it goes is what was said at the press. The send is kept on the device
 * (wallet/useKeptSend.ts).
 */
export function Donate({ side, chainId, core, handId, hand, give, list }: { side: DonationSide; chainId: number; core: Address; handId: bigint; hand: CoreHand; give: Give; list?: SignalsList | undefined }) {
  const lang = useLang();
  // Signals reads one Core, the build's own.
  const signals = chainId === config.chain.id && CANONICAL_CORE && isAddressEqual(core, CANONICAL_CORE) ? config.signals?.address : undefined;
  const wallet = useWallet();
  const account = wallet.status === "connected" ? wallet.address : undefined;
  const status = useChainStatus(chainId);
  const decimals = useDecimals(hand.token, chainId);
  const place = useBlockRead(signals ? `donation:${handId}:${side}` : undefined, () => readDonationPlace(clientOf(chainId), signals!, handId, side), chainId).data;

  const [pressed, setPressed] = useState<boolean>();
  const [typed, setTyped] = useState<MoneyReading>();
  const [asking, setAsking] = useState(false);
  const [outcome, setOutcome] = useState<{ kind: "done"; amount: bigint; doneeId: bigint; hash: Hex } | { kind: "failed"; what: string; code?: string; /** Not offered again: it may have gone. */ held?: boolean }>();
  const busy = useRef(false);
  /** A send pressed here: only its end moves the page. */
  const own = useRef(false);

  const settle = (result: SendResult) => {
    const refused = t("thank.fund.refused");
    const failure = sendFailure(result, { "failed-check": refused, refused });
    // The common sentence speaks of two steps, and here there may be three. After a step that went it is never "nothing was sent", nor "only the cost was spent".
    if (failure && (result.ok || (result.step > 0 && result.reason !== "unknown"))) failure.what = t("common.send.partly");
    if (failure) return setOutcome({ kind: "failed", ...failure, held: !result.ok && result.reason === "unknown" });
    if (!result.ok) return;
    const donated = parseEventLogs({ abi: SIGNALS_ABI, logs: result.receipt.logs, eventName: "Donated" }).find((log) => log.args.handId === handId);
    setOutcome(donated ? { kind: "done", amount: donated.args.amount, doneeId: donated.args.doneeId, hash: result.receipt.transactionHash } : { kind: "failed", what: t("thank.fund.unconfirmed"), held: true });
  };
  const kept = useKeptSend(
    signals ? `donate:${handKey(chainId, core, handId)}:${side}` : undefined,
    signals ? { mint: mintedProbe(signals, handId), approve: approvalProbe(hand.token, signals), donate: { ofIntent: (intent) => (intent.from ? donatedProbe(signals, handId, intent.from) : undefined) } } : {},
    settle,
  );
  const send = kept.tx;

  const who = place ? donorOf(side, hand, give, place.asker, list) : undefined;
  const donor = who?.donor;
  const isDonor = account !== undefined && donor !== undefined && isAddressEqual(account, donor);
  // A send from before a reload is this person's own: it is followed in the open, and its sum and fund are not this page's to name.
  const open = pressed ?? kept.resumed;
  const followed = kept.resumed && kept.holding;
  const funds = place && donor ? fundsFor(place.donees, hand, give, donor) : [];
  const { fund, gone, choose } = useFund(funds, open);

  // What is counted for each side now, and what the donor holds and lets Signals move. Read only while the row is open.
  const purse = useBlockRead(
    open && signals && donor ? `counted:${handId}:${donor}` : undefined,
    async () => {
      const counted = (of: Address) => clientOf(chainId).readContract({ address: signals!, abi: SIGNALS_ABI, functionName: "counted", args: [of] });
      const [asking, giving] = await Promise.all([counted(place?.asker ?? hand.raiser), counted(give.signer)]);
      return { asking, giving };
    },
    chainId,
  );
  const money = useBlockRead(
    open && signals && isDonor ? `money:${hand.token}:${donor}` : undefined,
    async () => {
      const token = { address: hand.token, abi: erc20Abi } as const;
      const [allowance, balance] = await Promise.all([
        clientOf(chainId).readContract({ ...token, functionName: "allowance", args: [donor!, signals!] }),
        clientOf(chainId).readContract({ ...token, functionName: "balanceOf", args: [donor!] }),
      ]);
      return { allowance, balance };
    },
    chainId,
  );
  const counted = purse.data;
  const balance = money.data?.balance;

  // The form comes whole, once what it says is known, and then stays while the row is open: nothing in it grows under a finger.
  const up = useRef(false);
  up.current = open && (up.current || (counted !== undefined && (!isDonor || money.data !== undefined)));
  const formed = up.current && !followed;

  const usual = decimals === undefined ? undefined : firstAmount(hand.reward, decimals);
  // More than this person has is not offered: the field is then empty beside what they have.
  const offered = usual !== undefined && balance !== undefined && balance < usual ? undefined : usual;
  // What the field started with, for as long as nothing is typed in it.
  const start = useRef<bigint | undefined>(undefined);
  if (typed === undefined) start.current = offered;
  const wanted = typed === undefined ? offered : typed.status === "ok" || typed.status === "too-much" ? typed.amount : undefined;
  // More than the account holds is no amount to send: the field says the most there is.
  const amount = wanted !== undefined && balance !== undefined && balance < wanted ? undefined : wanted;

  const least = leastDonation(hand.reward);
  const little = amount !== undefined && amount < least;
  const sum = (value: bigint) => exactMoney(value, decimals ?? 6, lang);

  const live = useMemo(() => {
    if (!signals || !fund || !amount || money.data?.allowance === undefined) return undefined;
    const mint = who?.mint ? mintThankCall(signals, handId, give, list) : undefined;
    const steps = donationCalls({ measure: hand.token, signals, handId, give, doneeId: fund.doneeId, amount, allowance: money.data.allowance, ...(mint ? { mint } : {}) });
    return { steps, calls: steps.map(({ call }): Call => call) };
    // Read anew on every block: only whether each step is still needed changes the calls.
  }, [signals, fund?.doneeId, amount, money.data?.allowance === undefined, money.data?.allowance !== undefined && amount !== undefined && money.data.allowance < amount, who?.mint, handId, give, list, hand.token]);
  const known = amount !== undefined && !little && place && counted && decimals !== undefined;
  const marks = known ? marksOf({ side, amount, decimals, place, counted }) : undefined;
  // What this side's count comes to, for an amount that adds no 👍.
  const left = known ? countAfter(counted[side], donationCounts(amount, decimals, side)[side]) : undefined;

  const sending = send.state.phase !== "idle" && send.state.phase !== "done" && send.state.phase !== "failed";
  // While it goes the chain already shows the steps that landed, and the list of funds may change: what was said at the press stays until the end.
  const said = useRef<{ live: typeof live; marks: typeof marks; left: typeof left; amount: typeof amount; fund: typeof fund; title: boolean }>(undefined);
  if (!sending || !said.current) said.current = { live, marks, left, amount, fund, title: who?.mint === true && list !== undefined && baresTitle(list) };
  const plan = said.current;
  const name = plan.fund ? fundName(plan.fund.account) : "";

  const ready = plan.live !== undefined && isDonor && !little && !kept.holding && !(outcome?.kind === "failed" && outcome.held);
  const cost = useCost(ready ? plan.live!.calls : undefined, ready ? account : undefined, chainId);
  const refused = cost.status === "refused" || cost.status === "failed";

  // Opened by a press, or sent by one: the row's head, then the line that says what went, is in the window and clear of the strip, wherever the page was left.
  const head = useRef<HTMLDivElement>(null);
  const done = outcome?.kind === "done";
  useEffect(() => {
    if (!(pressed && up.current) && !(done && own.current)) return;
    const frame = requestAnimationFrame(() => head.current?.scrollIntoView({ block: "nearest" }));
    return () => cancelAnimationFrame(frame);
  }, [pressed, up.current, done]);

  if (!signals || !place || decimals === undefined) return null;
  // The helper's page says nowhere else that its answer was thanked.
  const lead = side === "giving" ? <p className="ah-label m-0">{t("thank.fund.thanked")}</p> : null;
  const sent = outcome?.kind === "done" ? { amount: outcome.amount, account: place.donees.find((one) => one.doneeId === outcome.doneeId)?.account ?? place.donation?.account ?? plan.fund?.account, hash: outcome.hash } : place.donation ? { amount: (place.donation.reached * 10n ** BigInt(decimals)) / COUNT_UNIT, account: place.donation.account } : undefined;
  if (sent?.account && !sending) {
    return (
      <div className="flex flex-col gap-2 py-3">
        {lead}
        {/* Just sent, it stands over the shade a section falls into: the answer to the press is read in full light. */}
        <div ref={head} className={done ? "ah-rests relative z-[2] flex flex-col gap-1" : "flex flex-col gap-1"} {...(done ? { role: "status" } : {})} data-testid={TID.thank.fundDone} data-value={sent.amount.toString()}>
          <p className={done ? "m-0 text-[length:var(--fs-body-lg)] font-semibold" : "ah-label m-0"}>{addrsIn(t("thank.fund.done", { amount: sum(sent.amount), fund: fundName(sent.account) }), [sent.account])}</p>
          {sent.hash ? (
            <Proof>
              <OnExplorer tx={sent.hash} />
            </Proof>
          ) : null}
        </div>
      </div>
    );
  }
  if (!open) {
    // A key that confirmed one answer and was thrown away can send nothing: no account to log in with.
    const thrownAway = side === "giving" && !isAddressEqual(give.signer, give.payee);
    if (!fund || !who || !isAddressEqual(place.measure, hand.token) || (!isDonor && (account !== undefined || thrownAway))) return null;
  }

  const toggle = () => {
    setPressed(!open);
    setTyped(undefined);
    setOutcome((before) => (before?.kind === "failed" && !before.held ? undefined : before));
  };

  const steps = plan.live?.steps ?? [];
  const exact = plan.amount === undefined ? "" : sum(plan.amount);
  const words = {
    mint: { label: t("thank.fund.step.mint"), why: t("thank.fund.why.mint") },
    approve: { label: t("common.fund.step.approve", { amount: exact }), why: t("common.fund.why.approve", { amount: exact, fund: name }) },
    donate: { label: t("thank.fund.step.donate", { amount: exact, fund: name }), why: t("thank.fund.why.donate", { fund: name }) },
  };
  const windowOpen = ownWindow(wallet) && send.state.phase === "asking";
  // How far it got stands only until its end is told: after a stop between the steps "It went through" would deny the line over the button, and it goes by itself once final, which moves the button.
  const under = send.state.phase !== "idle" && send.state.phase !== "failed" && (sending || busy.current || kept.holding);

  const go = async () => {
    if (busy.current || !ready || !account) return;
    busy.current = true;
    own.current = true;
    setOutcome(undefined);
    const probes = { mint: mintedProbe(signals, handId), approve: approvalProbe(hand.token, signals), donate: donatedProbe(signals, handId, account) };
    settle(await kept.send(plan.live!.calls, { steps: steps.map(({ step }) => ({ action: step, probe: probes[step] })) }));
    busy.current = false;
  };

  // Why it did not go, or cannot: one reason at a time, over the button (ui/Sectioned.tsx `Go`).
  const unlisted = gone && !sending ? t("common.fund.gone") : "";
  const why =
    outcome?.kind === "failed" ? (
      <div data-testid={TID.thank.fundError} data-value={outcome.code ?? ""}>
        <ErrorBand what={unlisted && !outcome.held ? `${outcome.what} ${unlisted}` : outcome.what} {...(outcome.code ? { code: outcome.code } : {})} />
      </div>
    ) : kept.unknown ? (
      <SendNote lost {...(kept.said ? { said: kept.said } : {})} testId={TID.thank.fundUnknown} value="lost" />
    ) : followed ? (
      <SendNote lost={false} testId={TID.thank.fundUnknown} value="on-its-way" />
    ) : account && !isDonor ? (
      <div data-testid={TID.thank.fundError} data-value="account">
        <ErrorBand what={t("thank.fund.who")} />
      </div>
    ) : unlisted ? (
      <div data-testid={TID.thank.fundError} data-value="unlisted">
        <ErrorBand what={unlisted} />
      </div>
    ) : little ? (
      <p className="ah-note m-0" data-testid={TID.thank.fundError} data-value="least">
        {t("thank.fund.least", { amount: sum(least) })}
      </p>
    ) : ready && (refused || cost.status === "offline") ? (
      <div data-testid={TID.thank.fundError} data-value={cost.status}>
        {refused ? <ErrorBand what={t("thank.fund.refused")} code={cost.status === "refused" ? cost.refusal.name : cost.status === "failed" ? cost.message : ""} /> : <ErrorBand what={t("common.error.offline")} />}
      </div>
    ) : undefined;

  const mine = plan.marks ? marksText(plan.marks[side]) : "";
  const theirs = plan.marks && side === "asking" ? marksText(plan.marks.giving) : "";
  // The answer's signer is not its payee: what is counted for the helper goes to the key that confirmed the answer.
  const strayed = theirs !== "" && !isAddressEqual(give.signer, give.payee);
  const follows = [
    t("thank.fund.once"),
    mine && t("thank.fund.marks.you", { marks: mine }),
    plan.left && plan.left.after === plan.left.before && t("thank.fund.marks.stays", { sum: exactMoney(plan.left.sum, 6, lang), n: plan.left.after.toString(), next: exactMoney(plan.left.next, 6, lang) }),
    strayed ? t("thank.fund.marks.key") : theirs && t("thank.fund.marks.helper", { marks: theirs }),
  ];
  // Too little even for the least Signals takes: said in place of a form that could not be used.
  const broke = balance !== undefined && balance < least && !sending && !kept.holding && outcome === undefined;

  return (
    <div className="flex flex-col" data-testid={TID.thank.fund}>
      {lead ? <div className="pt-3">{lead}</div> : null}
      <div ref={head} className={pressed ? "ah-rests" : undefined}>
        <Row label={funds.length === 1 && fund && fundNamed(fund.account) ? t("thank.fund.row", { fund: name }) : t("thank.fund.row.any")} expanded={open} onPress={toggle} testId={TID.thank.fundRow} disabled={sending} />
      </div>
      {open && formed && broke ? (
        <p className="ah-note m-0 pb-3 pt-2" data-testid={TID.thank.fundError} data-value="none">
          {t("thank.fund.none", { have: sum(balance), least: sum(least) })}
        </p>
      ) : open && !up.current && !sending && !followed ? (
        <p className="ah-label m-0 pb-3 pt-2">{t(purse.error || money.error ? "common.error.offline" : "common.loading")}</p>
      ) : open ? (
        <div className="flex flex-col gap-4 pb-3 pt-2">
          {formed ? (
            <>
              <div data-testid={TID.thank.fundAmount}>
                <MoneyInput
                  key={String(start.current)}
                  label={t("thank.tip.amount")}
                  decimals={decimals}
                  {...(start.current !== undefined ? { initial: start.current } : {})}
                  onReading={(next) => {
                    setTyped(next);
                    setOutcome((before) => (before?.kind === "failed" && !before.held ? undefined : before));
                  }}
                  disabled={sending}
                  {...(balance !== undefined ? { max: balance, hint: t("thank.tip.balance", { amount: sum(balance) }) } : {})}
                />
              </div>
              <FundPick
                funds={funds}
                chosen={plan.fund}
                onChoose={(doneeId) => {
                  choose(doneeId);
                  setOutcome((before) => (before?.kind === "failed" && !before.held ? undefined : before));
                }}
                disabled={sending}
                testId={TID.thank.fundPick}
              />
              {/* What follows the press: it is done once, the money is gone for good, and what is added to whose Signals. */}
              <p className="ah-label m-0" data-testid={TID.thank.fundMarks} data-value={plan.marks ? [mine, theirs].join(" | ").replaceAll(" ", " ") : ""}>
                {follows.filter(Boolean).join(" ")}
                <Proof> {t(side === "asking" ? "thank.fund.lens.counted" : "thank.fund.lens.countedOwn")}</Proof>
                {plan.title ? <Proof> {t("common.fund.title")}</Proof> : null}
              </p>
            </>
          ) : null}

          {under ? (
            <Carried busy={sending && !kept.unknown && !kept.resumed} label={t("thank.fund.working")}>
              <div className="flex flex-col gap-4" data-testid={TID.thank.fundRail} data-phase={send.state.phase} data-step={send.state.step} data-of={send.state.of} data-atomic={String(send.state.atomic)}>
                {send.state.of > 1 && !send.state.atomic && !kept.resumed && send.state.of === steps.length ? (
                  <StepList items={steps.map(({ step }) => ({ key: step, ...words[step] }))} at={send.state.step} asking={windowOpen} />
                ) : windowOpen ? (
                  <WindowWhy>{steps.some(({ step }) => step === "mint") ? t("thank.fund.why.batch", { fund: name }) : words.donate.why}</WindowWhy>
                ) : null}
                <TxRail reached={send.state.reached ?? "sent"} local={!config.chain.hasL1} offline={(status.offline || status.stale) && send.state.phase === "watching"} unseen={send.state.unseen === true && send.state.phase === "watching"} />
              </div>
            </Carried>
          ) : null}

          <Go pinned={false} said={why}>
            {isDonor && amount && !little && !refused && !followed && plan.fund && cost.status !== "offline" ? (
              cost.status === "ok" ? (
                <div data-testid={TID.thank.fundCost}>
                  <CostLine cost={cost.cost} prices={config.prices} gas={cost.gas} {...(cost.usdc ? { usdc: cost.usdc } : {})} />
                </div>
              ) : (
                // It holds the line the cost will stand on, so the button does not move from under a finger when the cost comes.
                <p className="ah-label ah-label--dim m-0">{t("common.cost.checking")}</p>
              )
            ) : null}
            <ActButton
              hold={wallet.status === "connected"}
              data-testid={TID.thank.fundSend}
              // With nobody in, the press opens the way in and sends nothing.
              disabled={kept.holding || (wallet.status === "connected" && (!ready || sending || refused))}
              onClick={() => (wallet.status === "connected" ? void go() : setAsking(true))}
            >
              {plan.amount && plan.fund && !followed ? t("thank.fund.send", { amount: exact, fund: name }) : t("thank.fund.send.empty")}
            </ActButton>
          </Go>
          {asking && wallet.status !== "connected" ? <ConnectSheet onClose={() => setAsking(false)} /> : null}
        </div>
      ) : null}
    </div>
  );
}

/** On the raiser's page of a thanked Hand, for the answer this device keeps as the one thanked: the same row as under the receipt. */
export function RaiserDonate({ chainId, core, handId, hand, state }: { chainId: number; core: Address; handId: bigint; hand: CoreHand; state: string | undefined }) {
  const { give, list } = useThankedGive(chainId, core, handId, config.signals ? state : undefined, hand.dataHash);
  return give ? <Donate side="asking" chainId={chainId} core={core} handId={handId} hand={hand} give={give} list={list} /> : null;
}

/** On the page of an answer this device sent, once the Hand was thanked for that very answer. */
export function HelperDonate({ hand, giveLink }: { hand: PlaceOfHand; giveLink: string | undefined }) {
  const handId = BigInt(hand.handId);
  const read = useHand(config.signals ? (hand.core as Address) : undefined, handId, hand.chainId);
  const give = useOwnThanked(config.signals ? read.data?.state : undefined, hand, giveLink);
  return give && read.data ? <Donate side="giving" chainId={hand.chainId} core={hand.core as Address} handId={handId} hand={read.data.coreHand} give={give} /> : null;
}
