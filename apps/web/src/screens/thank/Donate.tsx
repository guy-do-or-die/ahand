import { COUNT_UNIT, donationCalls, donationCounts, donationOf, mintGiveCall, mintThankCall, SIGNALS_ABI, type Call, type CoreHand, type DonationSide, type DonationStep, type Give, type SignalsList } from "@ahand/sdk";
import { useEffect, useMemo, useRef, useState } from "react";
import { erc20Abi, isAddressEqual, type Address, type Hex } from "viem";

import { CANONICAL_CORE, clientOf, useBlockRead, useChainStatus, useCost, useHand } from "../../chain";
import { config } from "../../config";
import { t, useLang } from "../../i18n";
import { fundAbout, fundName, FundPick, useFund } from "../../shell/funds";
import { OnExplorer } from "../../shell/OnExplorer";
import { sendFailure } from "../../shell/send-failure";
import { SendNote } from "../../shell/SendNote";
import { UpNext } from "../../shell/signals";
import { handKey } from "../../store/db";
import { TID } from "../../testids";
import { ActButton, addrsIn, Carried, CostLine, ErrorBand, Proof, Row, StepList, stepOf, TxRail, WindowWhy } from "../../ui";
import { Go } from "../../ui/Sectioned";
import { approvalProbe, ConnectSheet, donatedProbe, mintedProbe, ownWindow, useKeptSend, useWallet, type SendResult } from "../../wallet";
import { baresTitle, countAfter } from "../down/model";
import { useDecimals } from "../hand/useHeld";
import { exactMoney } from "../raise/exact";
import { donatedIn, donorOf, fundsFor, marksOf, marksText, minterOf, readDonationPlace } from "./donation";
import { useOwnThanked, useThankedGive, type PlaceOfHand } from "./thanked";

/**
 * What either side of a thanked Hand can still leave in Signals: a quiet row that opens under
 * itself, never by itself. It stands under the raiser's receipt on /thank and last on the raiser's
 * page of the Hand, and last on the page of the helper's own thanked answer, under the line that
 * says it was thanked (`HelperDonate`). Nothing is asked of a person who leaves it shut.
 *
 * Where the Hand has a reward in the token Signals counts in, the row is money to a fund (Signals
 * `donate`), with the marks that appear with it. The sum is always 1 % of the reward, which
 * Signals works out itself: nothing is typed, and the button names it. A Hand with data is refused until its
 * list was shown, so the send is up to three calls, the mint, the approval of exactly the amount
 * and the donation: one batch where the wallet takes one, else one by one, and after a stop only
 * what is left. Once this side gave, which Signals takes once, the row is a line that says so.
 *
 * Anywhere else no money can be sent by that rule, and the same row records the marks alone, for
 * gas: the raiser its 🙏 and the helper's 🙌 (`mintThank`), the helper its own 🙌 (`mintGive`).
 * There is no such row once nothing is left to record.
 *
 * Either stands only where the configuration names Signals, this side has somebody to do it
 * (donation.ts `donorOf`, `minterOf`), and that account is the one in, or nobody is in. An answer
 * confirmed by a one-time key gives its helper no row: the key that could pay, and that the 🙌
 * goes to, was thrown away. The shut row says what the money is for ("toward 👍"), and the open one which fund it is and how far the sum brings this side's 👍. How the sum is shared and whose key the helper's marks go to are the lens's.
 * What the page says while it goes is what was said at the press. The send is kept on the device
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
  // 1 % of no reward is nothing, which Signals refuses, and it takes a plain donation only in the token it counts in.
  const pays = place !== undefined && hand.reward > 0n && isAddressEqual(place.measure, hand.token);

  const [pressed, setPressed] = useState<boolean>();
  const [asking, setAsking] = useState(false);
  const [outcome, setOutcome] = useState<{ kind: "done"; hash: Hex; /** What went, and to which fund; none when only the marks were recorded. */ money?: { amount: bigint; doneeId: bigint } } | { kind: "failed"; what: string; code?: string; /** Not offered again: it may have gone. */ held?: boolean }>();
  const busy = useRef(false);
  /** A send pressed here: only its end moves the page. */
  const own = useRef(false);
  /** What this side's count comes to with the sum, as it stood at the press: read again once the money went, it holds the sum already. */
  const counting = useRef<bigint>(undefined);

  const settle = (result: SendResult, payer?: Address) => {
    const refused = t("thank.fund.refused");
    const failure = sendFailure(result, { "failed-check": refused, refused });
    // The common sentence speaks of two steps, and here there may be three. After a step that went it is never "nothing was sent", nor "only the cost was spent".
    if (failure && (result.ok || (result.step > 0 && result.reason !== "unknown"))) failure.what = t("common.send.partly");
    if (failure) return setOutcome({ kind: "failed", ...failure, held: !result.ok && result.reason === "unknown" });
    if (!result.ok) return;
    const hash = result.receipt.transactionHash;
    if (!pays) return setOutcome({ kind: "done", hash });
    const donated = signals ? donatedIn(result.receipt.logs, signals, handId, payer) : undefined;
    setOutcome(donated ? { kind: "done", hash, money: donated } : { kind: "failed", what: t("thank.fund.unconfirmed"), held: true });
  };
  // The only mint of a helper's own is its 🙌.
  const minted = (at: Address) => mintedProbe(at, handId, side === "giving" ? "give" : "thank");
  const kept = useKeptSend(
    // Followed once it is known which of the two it was.
    signals && place ? `donate:${handKey(chainId, core, handId)}:${side}` : undefined,
    signals ? { mint: minted(signals), approve: approvalProbe(hand.token, signals), donate: { ofIntent: (intent) => (intent.from ? donatedProbe(signals, handId, intent.from) : undefined) } } : {},
    settle,
  );
  const send = kept.tx;
  const sending = send.state.phase !== "idle" && send.state.phase !== "done" && send.state.phase !== "failed";

  // Who sends is who pressed, until the end: the chain shows the marks before the receipt is read, and then nobody has any left to record.
  const pressing = useRef<ReturnType<typeof donorOf>>(undefined);
  if (!sending) pressing.current = place && (pays ? donorOf(side, hand, give, place.asker, list) : minterOf(side, hand, give, place, list));
  const who = pressing.current;
  const donor = who?.donor;
  const isDonor = account !== undefined && donor !== undefined && isAddressEqual(account, donor);
  // A send from before a reload is this person's own: it is followed in the open, and its sum and fund are not this page's to name.
  const open = pressed ?? kept.resumed;
  const followed = kept.resumed && kept.holding;
  const funds = pays && donor ? fundsFor(place.donees, hand, give, donor) : [];
  const { fund, gone, choose } = useFund(funds, open);

  // What is counted for each side now, and what the donor holds and lets Signals move. Read only while the row is open.
  const purse = useBlockRead(
    open && pays && signals && donor ? `counted:${handId}:${donor}` : undefined,
    async () => {
      const counted = (of: Address) => clientOf(chainId).readContract({ address: signals!, abi: SIGNALS_ABI, functionName: "counted", args: [of] });
      const [asking, giving] = await Promise.all([counted(place?.asker ?? hand.raiser), counted(give.signer)]);
      return { asking, giving };
    },
    chainId,
  );
  const money = useBlockRead(
    open && pays && signals && isDonor ? `money:${hand.token}:${donor}` : undefined,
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
  up.current = open && (up.current || !pays || (counted !== undefined && (!isDonor || money.data !== undefined)));
  const formed = up.current && !followed;

  const amount = pays ? donationOf(hand.reward) : 0n;
  const short = balance !== undefined && balance < amount;
  const sum = (value: bigint) => exactMoney(value, decimals ?? 6, lang);

  const live = useMemo((): { steps: { step: DonationStep; call: Call }[]; calls: Call[] } | undefined => {
    if (!signals) return undefined;
    const mint = who?.mint ? (side === "giving" ? mintGiveCall(signals, handId, give) : mintThankCall(signals, handId, give, list)) : undefined;
    if (!pays) return mint && { steps: [{ step: "mint", call: mint }], calls: [mint] };
    if (!fund || money.data?.allowance === undefined) return undefined;
    const steps = donationCalls({ measure: hand.token, signals, handId, give, doneeId: fund.doneeId, reward: hand.reward, allowance: money.data.allowance, ...(mint ? { mint } : {}) });
    return { steps, calls: steps.map(({ call }) => call) };
    // Read anew on every block: only whether each step is still needed changes the calls.
  }, [signals, pays, side, fund?.doneeId, amount, money.data?.allowance === undefined, money.data?.allowance !== undefined && money.data.allowance < amount, who?.mint, handId, give, list, hand.token]);
  const marks = place && (!pays || (counted && decimals !== undefined)) ? marksOf({ side, amount, decimals: decimals ?? 6, place, counted: counted ?? { asking: 0n, giving: 0n } }) : undefined;
  // What is counted for this side of the sum, and what its count comes to with that.
  const half = pays && decimals !== undefined ? donationCounts(amount, decimals, side)[side] : 0n;
  const count = pays && counted ? { half, ...countAfter(counted[side], half) } : undefined;

  // While it goes the chain already shows the steps that landed, and the list of funds may change: what was said at the press stays until the end.
  const said = useRef<{ live: typeof live; marks: typeof marks; count: typeof count; fund: typeof fund; title: boolean }>(undefined);
  if (!sending || !said.current) said.current = { live, marks, count, fund, title: who?.mint === true && list !== undefined && baresTitle(list) };
  const plan = said.current;
  const name = plan.fund ? fundName(plan.fund.account) : "";

  const ready = plan.live !== undefined && isDonor && !short && !kept.holding && !(outcome?.kind === "failed" && outcome.held);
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

  if (!signals || !place || (pays && decimals === undefined)) return null;
  const given = outcome?.kind === "done" ? outcome.money : undefined;
  const sent = given ? { amount: given.amount, account: place.donees.find((one) => one.doneeId === given.doneeId)?.account ?? place.donation?.account ?? plan.fund?.account } : place.donation ? { amount: (place.donation.reached * 10n ** BigInt(decimals ?? 6)) / COUNT_UNIT, account: place.donation.account } : undefined;
  // What this side's record comes to on the chain, whoever minted which: a thank has both, a helper its own.
  const all = side === "giving" ? "🙌" : t("thank.signals.both");
  // Recorded by this press, or by somebody else while the row stood open: either way nothing is left to ask.
  const recorded = !pays && (done || (open && !kept.holding && (side === "giving" ? place.giveMinted : place.asker !== undefined)));
  const end = sent?.account
    ? { value: sent.amount.toString(), line: addrsIn(t("thank.fund.done", { amount: sum(sent.amount), fund: fundName(sent.account) }), [sent.account]) }
    : recorded
      ? { value: "", line: t("thank.signals.done", { marks: all }) }
      : undefined;
  if (end && !sending) {
    return (
      <div className={side === "giving" ? "pb-3 pt-2" : "py-3"}>
        {/* Just sent, it stands over the shade a section falls into: the answer to the press is read in full light. */}
        <div ref={head} className={done ? "ah-rests relative z-[2] flex flex-col gap-1" : "flex flex-col gap-1"} {...(done ? { role: "status" } : {})} data-testid={TID.thank.fundDone} data-value={end.value}>
          <p className={given ? "m-0 text-[length:var(--fs-body-lg)] font-semibold" : "ah-label m-0"}>{end.line}</p>
          {/* A small sum brings no 👍 yet: how far it went is seen at once. */}
          {given && counting.current !== undefined ? <UpNext sum={counting.current} testId={TID.thank.fundNext} /> : null}
          {outcome?.kind === "done" ? (
            <Proof>
              <OnExplorer tx={outcome.hash} />
            </Proof>
          ) : null}
        </div>
      </div>
    );
  }
  if (!open) {
    // A key that confirmed one answer and was thrown away: no account to log in with, and a 🙌 that nobody holds.
    const thrownAway = side === "giving" && !isAddressEqual(give.signer, give.payee);
    if (!who || (pays && !fund) || (!isDonor && (account !== undefined || thrownAway))) return null;
  }

  const toggle = () => {
    setPressed(!open);
    setOutcome((before) => (before?.kind === "failed" && !before.held ? undefined : before));
  };

  const steps = plan.live?.steps ?? [];
  const exact = sum(amount);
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
    counting.current = plan.count?.sum;
    setOutcome(undefined);
    const probes = { mint: minted(signals), approve: approvalProbe(hand.token, signals), donate: donatedProbe(signals, handId, account) };
    settle(await kept.send(plan.live!.calls, { steps: steps.map(({ step }) => ({ action: step, probe: probes[step] })) }), account);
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
    ) : ready && (refused || cost.status === "offline") ? (
      <div data-testid={TID.thank.fundError} data-value={cost.status}>
        {refused ? <ErrorBand what={t("thank.fund.refused")} code={cost.status === "refused" ? cost.refusal.name : cost.status === "failed" ? cost.message : ""} /> : <ErrorBand what={t("common.error.offline")} />}
      </div>
    ) : undefined;

  const mine = plan.marks ? marksText(plan.marks[side]) : "";
  const theirs = plan.marks && side === "asking" ? marksText(plan.marks.giving) : "";
  // The answer's signer is not its payee: the helper's marks go to the key that confirmed the answer, which is no helper to name.
  const strayed = side === "asking" && !isAddressEqual(give.signer, give.payee);
  const helper = strayed ? "" : theirs;
  const appears = mine && helper ? t("thank.fund.marks.both", { you: mine, helper }) : mine ? t("thank.fund.marks.you", { you: mine }) : helper ? t("thank.fund.marks.helper", { helper }) : "";
  const millionths = (value: bigint) => exactMoney(value, 6, lang);
  const { count: counts } = plan;
  // What the sum comes to for this side stands in the form, beside the 👍 it goes toward: the lens adds only how it is shared.
  const evidence = [
    counts && t(side === "asking" ? "thank.fund.lens.half" : "thank.fund.lens.halfOwn", { half: millionths(counts.half) }),
    strayed && (pays || theirs) && t("thank.fund.lens.key"),
    plan.title && t("common.fund.title"),
  ].filter(Boolean);
  const label = pays
    ? t(funds.length === 1 && fund ? "thank.fund.row" : "thank.fund.row.any", { fund: name })
    : t("thank.signals.row", { marks: plan.marks?.asking.thank && !plan.marks.giving.give ? mine : all });
  // Less than the sum: said in place of a form that could not be used.
  const broke = short && !sending && !busy.current && !kept.holding && outcome === undefined;

  return (
    <div className="flex flex-col" data-testid={TID.thank.fund} data-value={pays ? "money" : "signals"}>
      <div ref={head} className={pressed ? "ah-rests" : undefined}>
        {/* Why anyone would: the money is counted toward the 👍 in their sheet. Said on the row itself, so the shut row is not a bare request for money. */}
        <Row label={label} {...(pays && half > 0n ? { value: <span data-testid={TID.thank.fundWhy}>{t("thank.fund.toward")}</span> } : {})} expanded={open} onPress={toggle} testId={TID.thank.fundRow} disabled={sending} />
      </div>
      {open && formed && broke ? (
        <p className="ah-note m-0 pb-3 pt-2" data-testid={TID.thank.fundError} data-value="none">
          {t("thank.fund.none", { have: sum(balance), amount: exact })}
        </p>
      ) : open && !up.current && !sending && !followed ? (
        <p className="ah-label m-0 pb-3 pt-2">{t(purse.error || money.error ? "common.error.offline" : "common.loading")}</p>
      ) : open ? (
        <div className="flex flex-col gap-4 pb-3 pt-2">
          {formed ? (
            <>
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
              {/* Which fund this is, in one line: a name alone says nothing to someone who never heard it. */}
              {plan.fund && fundAbout(plan.fund.account, lang) ? (
                <p className="ah-label m-0" data-testid={TID.thank.fundAbout}>
                  {fundAbout(plan.fund.account, lang)}
                </p>
              ) : null}
              {/* What follows the press, a line each: what leaves, done once and for good, and the marks that appear. */}
              <div className="flex flex-col gap-1" data-testid={TID.thank.fundMarks} data-value={[mine, theirs].join(" | ").replaceAll("\u00a0", " ")}>
                {pays ? <p className="ah-label m-0">{t("thank.fund.once")}</p> : null}
                {pays && !appears ? null : <p className="ah-label m-0">{[appears, pays ? "" : t("thank.signals.still")].filter(Boolean).join(" ")}</p>}
              </div>
              {/* What it is for: the 👍 of the sheet, and how far this sum brings it. */}
              {counts && counts.half > 0n ? <UpNext after sum={counts.sum} testId={TID.thank.fundToward} /> : null}
              {evidence.length > 0 ? (
                <Proof>
                  <div className="flex flex-col gap-1" data-testid={TID.thank.fundLens}>
                    {evidence.map((one, index) => (
                      <p key={index} className="ah-label m-0">
                        {one}
                      </p>
                    ))}
                  </div>
                </Proof>
              ) : null}
            </>
          ) : null}

          {under ? (
            <Carried busy={sending && !kept.unknown && !kept.resumed} at={stepOf(send.state)} asking={windowOpen} label={t(pays ? "thank.fund.working" : "thank.signals.working")}>
              <div className="flex flex-col gap-4" data-testid={TID.thank.fundRail} data-phase={send.state.phase} data-step={send.state.step} data-of={send.state.of} data-atomic={String(send.state.atomic)}>
                {send.state.of > 1 && !send.state.atomic && !kept.resumed && send.state.of === steps.length ? (
                  <StepList items={steps.map(({ step }) => ({ key: step, ...words[step] }))} at={send.state.step} asking={windowOpen} />
                ) : windowOpen ? (
                  <WindowWhy>{!pays ? words.mint.why : steps.some(({ step }) => step === "mint") ? t("thank.fund.why.batch", { fund: name }) : words.donate.why}</WindowWhy>
                ) : null}
                <TxRail reached={send.state.reached ?? "sent"} local={!config.chain.hasL1} offline={(status.offline || status.stale) && send.state.phase === "watching"} unseen={send.state.unseen === true && send.state.phase === "watching"} />
              </div>
            </Carried>
          ) : null}

          <Go pinned={false} said={why}>
            {isDonor && !short && !refused && !followed && (plan.fund || !pays) && cost.status !== "offline" ? (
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
              {!pays ? t("thank.signals.send") : plan.fund && !followed ? t("thank.fund.send", { amount: exact }) : t("thank.fund.send.empty")}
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

/**
 * On the page of an answer this device sent, once the Hand was thanked for that very answer: the
 * line that says so, which the page says nowhere else, and under it the row. The line stands where
 * the row does not too: with a one-time key, with its 🙌 recorded already.
 */
export function HelperDonate({ hand, giveLink }: { hand: PlaceOfHand; giveLink: string | undefined }) {
  const handId = BigInt(hand.handId);
  const read = useHand(config.signals ? (hand.core as Address) : undefined, handId, hand.chainId);
  const give = useOwnThanked(config.signals ? read.data?.state : undefined, hand, giveLink);
  return give && read.data ? (
    <div className="flex flex-col">
      <p className="ah-label m-0 pt-3" data-testid={TID.my.givenThanked}>
        {t("thank.fund.thanked")}
      </p>
      <Donate side="giving" chainId={hand.chainId} core={hand.core as Address} handId={handId} hand={read.data.coreHand} give={give} />
    </div>
  ) : null;
}
