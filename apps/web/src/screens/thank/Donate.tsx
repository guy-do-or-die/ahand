import { COUNT_UNIT, donationCalls, leastDonation, mintThankCall, SIGNALS_ABI, type Call, type CoreHand, type DonationSide, type Donee, type Give, type SignalsList } from "@ahand/sdk";
import { useMemo, useRef, useState } from "react";
import { erc20Abi, isAddressEqual, parseEventLogs, type Address, type Hex } from "viem";

import { CANONICAL_CORE, clientOf, useBlockRead, useChainStatus, useCost, useHand } from "../../chain";
import { config } from "../../config";
import { t, useLang } from "../../i18n";
import { fundName, fundNamed, FundPick } from "../../shell/funds";
import { OnExplorer } from "../../shell/OnExplorer";
import { sendFailure } from "../../shell/send-failure";
import { SendNote } from "../../shell/SendNote";
import { handKey } from "../../store/db";
import { TID } from "../../testids";
import { ActButton, addrsIn, Carried, CostLine, ErrorBand, MoneyInput, Proof, Row, StepList, TxRail, WindowWhy, type MoneyReading } from "../../ui";
import { Go } from "../../ui/Sectioned";
import { approvalProbe, ConnectSheet, donatedProbe, mintedProbe, ownWindow, useKeptSend, useWallet, type SendResult } from "../../wallet";
import { isListed, useDecimals } from "../hand/useHeld";
import { exactMoney } from "../raise/exact";
import { donorOf, firstAmount, fundsFor, marksOf, marksText, readDonationPlace } from "./donation";
import { useOwnThanked, useThankedGive, type PlaceOfHand } from "./thanked";

/**
 * Money to a fund from either side of a thanked Hand (AHandSignals `donate`): a quiet row that
 * opens under itself, never by itself. It stands under the raiser's receipt on /thank and on the
 * raiser's page of the Hand, and on the page of the helper's own thanked answer. Nothing is asked
 * of a person who leaves it shut.
 *
 * It stands only where the configuration names Signals, Signals has a fund listed that this side
 * may give to, the Hand is in the token Signals counts in, and the account that may give is the one
 * in, or nobody is in. Once this side gave, which Signals takes once, the row is a line that says so.
 *
 * Open, it holds how much, where to when there is a choice, that the money does not come back, and
 * the marks that appear on each card, worked out from what Signals holds now. A Hand with data is
 * refused until its list was shown, so the send is up to three calls, the mint, the approval of
 * exactly the amount and the donation: one batch where the wallet takes one, else one by one, and
 * after a stop only what is left. The send is kept on the device (wallet/useKeptSend.ts).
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

  const [pressed, setPressed] = useState(false);
  const [typed, setTyped] = useState<MoneyReading>();
  const [chosen, setChosen] = useState<bigint>();
  const [asking, setAsking] = useState(false);
  const [outcome, setOutcome] = useState<{ kind: "done"; amount: bigint; doneeId: bigint; hash: Hex } | { kind: "failed"; what: string; code?: string; /** Not offered again: it may have gone. */ held?: boolean }>();
  const busy = useRef(false);

  const settle = (result: SendResult) => {
    const refused = t("thank.fund.refused");
    const failure = sendFailure(result, { "failed-check": refused, refused });
    // The common sentence speaks of two steps, and here there may be three. After a step that went it is never "nothing was sent".
    if (failure && (failure.what === t("common.send.firstStep") || (result.step > 0 && failure.what === refused))) failure.what = t("common.send.partly");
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
  const funds = place && donor ? fundsFor(place.donees, hand, give, donor) : [];
  const fund: Donee | undefined = funds.find((one) => one.doneeId === chosen) ?? funds[0];
  // A send from before a reload is this person's own: it is followed in the open.
  const open = pressed || kept.resumed;
  const first = decimals === undefined ? undefined : firstAmount(hand.reward, decimals);
  const amount = typed === undefined ? first : typed.status === "ok" && typed.amount > 0n ? typed.amount : undefined;

  // What is counted for each side now, and what the donor holds and lets Signals move. Read only while the row is open.
  const purse = useBlockRead(
    open && signals && donor ? `purse:${handId}:${donor}:${isDonor}` : undefined,
    async () => {
      const client = clientOf(chainId);
      const counted = (of: Address) => client.readContract({ address: signals!, abi: SIGNALS_ABI, functionName: "counted", args: [of] });
      const [asking, giving, allowance, balance] = await Promise.all([
        counted(place?.asker ?? hand.raiser),
        counted(give.signer),
        isDonor ? client.readContract({ address: hand.token, abi: erc20Abi, functionName: "allowance", args: [donor!, signals!] }) : undefined,
        isDonor ? client.readContract({ address: hand.token, abi: erc20Abi, functionName: "balanceOf", args: [donor!] }) : undefined,
      ]);
      return { counted: { asking, giving }, allowance, balance };
    },
    chainId,
  ).data;

  const least = leastDonation(hand.reward);
  const little = amount !== undefined && amount < least;
  const short = amount !== undefined && purse?.balance !== undefined && purse.balance < amount;
  const name = fund ? fundName(fund.account) : "";
  const sum = (value: bigint) => exactMoney(value, decimals ?? 6, lang);

  const live = useMemo(() => {
    if (!signals || !fund || amount === undefined || purse?.allowance === undefined) return undefined;
    const mint = who?.mint ? mintThankCall(signals, handId, give, list) : undefined;
    const steps = donationCalls({ measure: hand.token, signals, handId, give, doneeId: fund.doneeId, amount, allowance: purse.allowance, ...(mint ? { mint } : {}) });
    return { steps, calls: steps.map(({ call }): Call => call) };
    // Read anew on every block: only whether each step is still needed changes the calls.
  }, [signals, fund?.doneeId, amount, purse?.allowance === undefined, purse?.allowance !== undefined && amount !== undefined && purse.allowance < amount, who?.mint, handId, give, list, hand.token]);
  const marks = amount !== undefined && place && purse && decimals !== undefined ? marksOf({ side, amount, decimals, place, counted: purse.counted }) : undefined;

  const sending = send.state.phase !== "idle" && send.state.phase !== "done" && send.state.phase !== "failed";
  // While it goes step by step the chain already shows the steps that landed: what was said at the press stays until the end.
  const said = useRef<{ live: typeof live; marks: typeof marks }>({ live, marks });
  if (!sending) said.current = { live, marks };
  const plan = said.current;

  const ready = plan.live !== undefined && isDonor && !little && !short && !kept.holding && !(outcome?.kind === "failed" && outcome.held);
  const cost = useCost(ready ? plan.live!.calls : undefined, ready ? account : undefined, chainId);
  const refused = cost.status === "refused" || cost.status === "failed";

  if (!signals || !place || decimals === undefined) return null;
  const sent = outcome?.kind === "done" ? { amount: outcome.amount, account: place.donees.find((one) => one.doneeId === outcome.doneeId)?.account, hash: outcome.hash } : place.donation ? { amount: (place.donation.reached * 10n ** BigInt(decimals)) / COUNT_UNIT, account: place.donation.account } : undefined;
  if (sent?.account) {
    return (
      <div className="flex flex-col gap-1" {...(outcome?.kind === "done" ? { role: "status" } : {})} data-testid={TID.thank.fundDone} data-value={sent.amount.toString()}>
        <p className={outcome?.kind === "done" ? "m-0 text-[length:var(--fs-body-lg)] font-semibold" : "ah-label m-0"}>{addrsIn(t("thank.fund.done", { amount: sum(sent.amount), fund: fundName(sent.account) }), [sent.account])}</p>
        {sent.hash ? (
          <Proof>
            <OnExplorer tx={sent.hash} />
          </Proof>
        ) : null}
      </div>
    );
  }
  if (!fund || !who || !isAddressEqual(place.measure, hand.token) || (account && !isDonor && !open)) return null;

  const words = {
    mint: { label: t("thank.fund.step.mint"), why: t("thank.fund.why.mint") },
    approve: { label: t("thank.fund.step.approve"), why: t("thank.fund.why.approve", { amount: amount === undefined ? "" : sum(amount), fund: name }) },
    donate: { label: t("thank.fund.step.donate"), why: t("thank.fund.why.donate", { fund: name }) },
  };
  const steps = plan.live?.steps ?? [];
  const windowOpen = ownWindow(wallet) && send.state.phase === "asking";

  const go = async () => {
    if (busy.current || !ready || !account) return;
    busy.current = true;
    setOutcome(undefined);
    const probes = { mint: mintedProbe(signals, handId), approve: approvalProbe(hand.token, signals), donate: donatedProbe(signals, handId, account) };
    settle(await kept.send(plan.live!.calls, { steps: steps.map(({ step }) => ({ action: step, probe: probes[step] })) }));
    busy.current = false;
  };

  // Why it did not go, or cannot: one reason at a time, over the button (ui/Sectioned.tsx `Go`).
  const why =
    outcome?.kind === "failed" ? (
      <div data-testid={TID.thank.fundError} data-value={outcome.code ?? ""}>
        <ErrorBand what={outcome.what} {...(outcome.code ? { code: outcome.code } : {})} />
      </div>
    ) : kept.unknown ? (
      <SendNote lost {...(kept.said ? { said: kept.said } : {})} testId={TID.thank.fundUnknown} value="lost" />
    ) : kept.holding && kept.resumed ? (
      <SendNote lost={false} testId={TID.thank.fundUnknown} value="on-its-way" />
    ) : account && !isDonor ? (
      <div data-testid={TID.thank.fundError} data-value="account">
        <ErrorBand what={t("thank.fund.who")} />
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

  return (
    <div className="flex flex-col" data-testid={TID.thank.fund}>
      <Row label={funds.length === 1 && fundNamed(fund.account) ? t("thank.fund.row", { fund: name }) : t("thank.fund.row.any")} expanded={open} onPress={() => setPressed(!open)} testId={TID.thank.fundRow} disabled={sending} />
      {open ? (
        <div className="flex flex-col gap-4 pb-3 pt-2">
          <div data-testid={TID.thank.fundAmount}>
            <MoneyInput
              label={t("thank.tip.amount")}
              decimals={decimals}
              initial={first!}
              onReading={(next) => {
                setTyped(next);
                setOutcome((before) => (before?.kind === "failed" && !before.held ? undefined : before));
              }}
              disabled={sending}
              {...(purse?.balance !== undefined ? { max: purse.balance, hint: t("thank.tip.balance", { amount: sum(purse.balance) }) } : {})}
            />
          </div>
          <FundPick funds={funds} chosen={fund} onChoose={setChosen} disabled={sending} testId={TID.thank.fundPick} />
          {/* What follows the press: the money is gone for good, and which marks appear on which card. */}
          <p className="ah-label m-0" data-testid={TID.thank.fundMarks} data-value={plan.marks ? [mine, theirs].join(" | ").replaceAll("\u00a0", " ") : ""}>
            {t("thank.fund.gone")}
            {mine ? ` ${t("thank.fund.marks.you", { marks: mine })}` : ""}
            {theirs ? ` ${t("thank.fund.marks.helper", { marks: theirs })}` : ""}
            {plan.marks && plan.marks[side].up === 0n ? ` ${t("thank.fund.marks.noUp")}` : ""}
            <Proof> {t(side === "asking" ? "thank.fund.lens.counted" : "thank.fund.lens.countedOwn")}</Proof>
          </p>

          {send.state.phase !== "idle" && send.state.phase !== "failed" ? (
            <Carried busy={sending && !kept.unknown && !kept.resumed} label={t("thank.fund.working")}>
              <div className="flex flex-col gap-4" data-testid={TID.thank.fundRail} data-phase={send.state.phase} data-step={send.state.step} data-of={send.state.of} data-atomic={String(send.state.atomic)}>
                {send.state.of > 1 && !send.state.atomic && send.state.of === steps.length ? (
                  <StepList items={steps.map(({ step }) => ({ key: step, ...words[step] }))} at={send.state.step} asking={windowOpen} />
                ) : windowOpen ? (
                  <WindowWhy>{words.donate.why}</WindowWhy>
                ) : null}
                <TxRail reached={send.state.reached ?? "sent"} local={!config.chain.hasL1} offline={(status.offline || status.stale) && send.state.phase === "watching"} unseen={send.state.unseen === true && send.state.phase === "watching"} />
              </div>
            </Carried>
          ) : null}

          <Go pinned={false} said={why}>
            {isDonor && amount !== undefined && !little && !short && !refused && cost.status !== "offline" ? (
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
              {amount !== undefined ? t("thank.fund.send", { amount: sum(amount), fund: name }) : t("thank.fund.send.empty")}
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
