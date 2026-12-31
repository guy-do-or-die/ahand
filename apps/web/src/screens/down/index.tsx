import { publicKeyOf } from "@ahand/deliver";
import { approveCall, askingSideOf, mintThankCall, namesAuthor, openAddress, readAsker, readDescription, rootOf, whyKeysOfHand, type Call, type WhyHand, type WhyKeys } from "@ahand/sdk";
import { useEffect, useMemo, useRef, useState } from "react";
import { erc20Abi, isAddressEqual, type Address, type Hex } from "viem";

import { clientOf, useBlockRead, useChainStatus, useCost, useHand, useNow } from "../../chain";
import { config } from "../../config";
import { notShown } from "../../not-shown";
import { t, useLang } from "../../i18n";
import type { ScreenProps } from "../../routes";
import { TID } from "../../testids";
import { Addr, addrsIn, Carried, ChipRow, CostLine, ErrorBand, GestureWord, HandCard, handDescriptionOf, Proof, QuietButton, StepList, stepOf, TxRail, WindowWhy, day, Title, ActButton, Loading } from "../../ui";
import { Compose, ComposeText } from "../../ui/Compose";
import { sendFailure } from "../../shell/send-failure";
import { SendNote } from "../../shell/SendNote";
import { fundName, FundPick, measureSymbol, useFund } from "../../shell/funds";
import { Go } from "../../ui/Sectioned";
import { approvalProbe, ConnectSheet, ownWindow, useKeptSend, useWallet } from "../../wallet";
import { useMyAnswers, useReplies } from "../give/deliver";
import { leavesDown, useHeld, useSignedReplyState } from "../give/signed-reply";
import { GET_HAND, OPTIONS } from "../my/place";
import { useDecimals } from "../hand/useHeld";
import { exactMoney } from "../raise/exact";
import { baresTitle, downIn, downProbe, onGiverTakes, downRaiserCall, downGiverCall, onRaiserTakes, readDownState, rootListOf, SIGNAL_DOWN, SIGNALS_ABI, textHashOf, countAfter, countedAfterOf, NOTHING, priceLineOf, type Role } from "./model";
import { onWhoChange } from "../../wallet/who";
import { useThankedGive } from "../thank/thanked";
import { downWindow } from "./window";
import { forgetWhy, keepWhy, keptWhyOf, sayWhy, sendKeptWhy } from "./why";
import type { WhyKept } from "../../store/db";

/**
 * /down: one screen for a Down on either role of an ended Hand (AHandSignals). A giver
 * the raiser replied to, with a signed reply that checks, downs the raiser
 * (`/down/given/<answer>`, `downRaiser`); the one who asked downs the giver the raiser
 * thanked (`/down/raised/<chain>/<hand>`, `downGiver`): the account Signals records as having
 * asked, or the raiser while nobody is. On a Hand with data Signals records nobody until the
 * Hand's root list is shown, so there the raiser's Down comes after `mintThank` with that list,
 * one more step; a list that names an author leaves the Down to that author, and a list this
 * device cannot show leaves it to nobody. The screen says against whom and what it means,
 * takes one line of why, the way to pay (fresh money to a listed fund, or out of what the account
 * has counted, with its 👍 after), the price and the days left, and one action with 👎.
 *
 * The why is read by whoever can read the Hand (why.ts): everyone on a public Hand, whoever holds a
 * link of it on an unlisted or hidden one, and the line under the field says which. The device
 * keeps it before the 👎 goes; it is sealed to the relays under the Hand's own tag once the 👎's
 * place is known, and the done state says where it stands. A device that holds no link of a Hand that hides its words offers no field: the words
 * would have no key to go under, and the bare hash of short words can be guessed.
 */
export default function DownScreen({ params }: ScreenProps) {
  return params.given ? <GiverDown entryKey={params.given} /> : <AskerDown chainId={Number(params.chain)} handId={BigInt(params.hand ?? "0")} />;
}

const MAX_TEXT = 280;

/** The line under the form that says what a Down takes, by `priceLineOf`. */
const PRICE_LINE = { giver: "down.price.giver", raiser: "down.price.raiser", reply: "down.price.reply", room: "down.price.room" } as const;

interface Prepared {
  role: Role;
  chainId: number;
  handId: bigint;
  /** Whom the Down is on. */
  against: Address;
  /** Who must send it. */
  speaker: Address;
  /** What the price is 1 % of: the reward the signed reply names, or the Hand's whole reward. */
  base: bigint;
  /** The calls, given the way to pay and the words. */
  callFor: (byCounted: boolean, doneeId: bigint, textHash: Hex) => Call;
  /** The call that records the one who asked first, when Signals records nobody yet. */
  before?: Call;
  /** That call shows Signals a list with the bare hash of the Hand's title in it (model.ts `baresTitle`). */
  title?: boolean;
  /** The helper confirmed its answer with a key that is not the address paid: the Down is on that key. */
  onKey?: boolean;
  /** Why there is none, when there is none. */
  none?: string;
  /** Where the Hand stands, for its words. */
  hand: WhyHand;
  /** The keys its words go under; none where the Hand hides its words and this device holds no link of it. */
  why?: WhyKeys;
}

function GiverDown({ entryKey }: { entryKey: string }) {
  const { entries } = useMyAnswers();
  const entry = entries.find((one) => one.key === entryKey);
  const hand = entry?.envelope.hand;
  const handId = hand ? BigInt(hand.handId) : undefined;
  const read = useHand(hand?.core as Address | undefined, handId, hand?.chainId);
  const replies = useReplies(entry?.chatKey, entry?.to, hand);
  const held = useHeld(entry?.chatKey ? publicKeyOf(entry.chatKey).toLowerCase() : undefined);
  const coreHand = read.data?.coreHand;
  const signals = config.signals;
  const decimals = useDecimals(coreHand?.token, hand?.chainId);
  const { state: checked, good } = useSignedReplyState(replies, { signals: signals?.address, chainId: hand?.chainId ?? 0, handId: handId ?? 0n, giver: held?.giver, reply: held?.reply, reward: coreHand?.reward, decimals, dataHash: coreHand?.dataHash }, "down");
  const [list, setList] = useState<{ names: Hex[]; values: Hex[] }>();
  const [described, setDescribed] = useState<ReturnType<typeof readDescription>>();
  const [why, setWhy] = useState<WhyKeys>();
  useEffect(() => {
    if (!entry?.envelope.giveLink || !coreHand || !hand) return;
    let live = true;
    void openAddress(entry.envelope.giveLink, GET_HAND, OPTIONS).then((opened) => {
      if (!live) return;
      setList(rootListOf(coreHand.dataHash, opened.ofHand));
      setWhy(whyKeysOfHand(coreHand.dataHash, opened.ofHand, { chainId: hand.chainId, core: hand.core as Address, handId: BigInt(hand.handId) }));
      // A Hand the site does not show takes its 👎 as any other, and its card has no words.
      if (!notShown(opened.head)) setDescribed(readDescription(opened));
    });
    return () => {
      live = false;
    };
  }, [entry?.envelope.giveLink, coreHand?.dataHash]);

  const prepared = useMemo<Prepared | undefined>(() => {
    if (!hand || handId === undefined || !coreHand || !held || !signals || checked === "checking") return undefined;
    const signedReply = good?.signedReply;
    const reward = signedReply ? BigInt(signedReply.reward) : 0n;
    return {
      role: "raiser",
      chainId: hand.chainId,
      handId,
      against: coreHand.raiser,
      speaker: held.giver,
      base: reward,
      hand: { chainId: hand.chainId, core: hand.core as Address, handId },
      ...(why ? { why } : {}),
      // Priced by the reward the reply names, the price this screen shows: Signals lets the giver choose the Hand's whole reward instead (`byWhole`), which this screen does not offer.
      callFor: (byCounted, doneeId, textHash) => downRaiserCall(signals.address, handId, { reward, sig: (signedReply?.sig ?? "0x") as Hex, names: list?.names ?? [], values: list?.values ?? [] }, false, byCounted, doneeId, textHash),
      // Where the whole reward leaves no Down, no reply does: that is the reason, not a reply that is missing.
      ...(signedReply && list ? {} : { none: t(decimals !== undefined && !leavesDown(coreHand.reward, decimals) ? "down.none.nothing" : "down.none.signedReply") }),
    };
  }, [hand, handId, coreHand, held, signals, checked, good, decimals, list, why]);

  if (!entry) return <Frame><Loading>{t("common.loading")}</Loading></Frame>;
  return <DownFlow prepared={prepared} state={read.data?.state} coreHand={coreHand} description={described} />;
}

function AskerDown({ chainId, handId }: { chainId: number; handId: bigint }) {
  const core = config.cores.canonical ?? undefined;
  const read = useHand(core as Address | undefined, handId, chainId);
  const coreHand = read.data?.coreHand;
  const signals = config.signals;
  const { give, list, ofHand } = useThankedGive(chainId, core as Address | undefined, handId, read.data?.state, coreHand?.dataHash);
  // Who Signals records as having asked; read again with each block, as a mint by anyone changes it.
  const asker = useBlockRead(signals ? `asker:${handId}` : undefined, () => readAsker(clientOf(chainId), signals!.address, handId), chainId);

  const prepared = useMemo<Prepared | undefined>(() => {
    if (!coreHand || !signals || give === undefined || asker.loading) return undefined;
    const speaker = askingSideOf(coreHand, asker.data);
    // Nobody recorded on a Hand with data: the raiser is recorded by the mint, with the list, unless the list names an author.
    const before = !speaker && give && list && !namesAuthor(list) ? mintThankCall(signals.address, handId, give, list) : undefined;
    const none = !give ? t("down.none.give") : speaker || before ? undefined : list ? t("down.none.author") : t("down.none.list");
    const at: WhyHand = { chainId, core: core as Address, handId };
    const why = ofHand && whyKeysOfHand(coreHand.dataHash, ofHand, at);
    return {
      role: "giver",
      chainId,
      handId,
      against: give?.signer ?? coreHand.raiser,
      speaker: speaker ?? coreHand.raiser,
      base: coreHand.reward,
      hand: at,
      ...(why ? { why } : {}),
      callFor: (byCounted, doneeId, textHash) => downGiverCall(signals.address, handId, give!, byCounted, doneeId, textHash),
      ...(before ? { before, title: baresTitle(list!) } : {}),
      ...(give && !isAddressEqual(give.signer, give.payee) ? { onKey: true } : {}),
      ...(none ? { none } : {}),
    };
  }, [coreHand, signals, give, list, ofHand, asker.data, asker.loading, chainId, handId]);

  // Only a thanked Hand has an answer to put a 👎 on: any other state says so instead of waiting for one.
  if (coreHand && read.data?.state !== undefined && read.data.state !== "thanked") return <Frame><p className="ah-note m-0" data-testid={TID.down.none}>{t("down.closedWindow")}</p></Frame>;
  return <DownFlow prepared={prepared} state={read.data?.state} coreHand={coreHand} description={undefined} />;
}

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <section className="ah-worded relative isolate mx-auto flex w-full max-w-[680px] flex-col gap-6 px-6 py-10 md:px-10" data-screen="down">
      <div aria-hidden="true" className="ah-wordband" />
      <GestureWord kind="down" className="ah-gesture-word--page" />
      <Title>{t("down.title")}</Title>
      {children}
    </section>
  );
}

/** The words of this device's own 👎, as they were sent, and where they stand. */
function Words({ kept: { text, mode }, state, again }: { kept: WhyKept; state: "going" | "out" | "pending"; again: () => void }) {
  return (
    <div className="flex flex-col gap-1" data-testid={TID.down.words} data-state={state}>
      <p className="m-0 whitespace-pre-line break-words">{text}</p>
      <p className="ah-label m-0" role="status">
        {state === "pending" ? t("down.why.pending") : state === "going" ? t("down.why.going") : t(mode === "public" ? "down.why.done.public" : "down.why.done.link")}
      </p>
      {state === "pending" ? (
        <QuietButton compact variant="text" className="self-start" data-testid={TID.down.wordsAgain} onClick={again}>
          {t("down.why.again")}
        </QuietButton>
      ) : null}
    </div>
  );
}

function DownFlow({ prepared, state, coreHand, description }: { prepared: Prepared | undefined; state: string | undefined; coreHand: ReturnType<typeof useHand>["data"] extends infer R ? (R extends { coreHand: infer C } ? C | undefined : undefined) : undefined; description: ReturnType<typeof readDescription> | undefined }) {
  const lang = useLang();
  const wallet = useWallet();
  const account = wallet.status === "connected" ? wallet.address : undefined;
  const signals = config.signals;
  const kept = useKeptSend(undefined, prepared && signals ? { down: downProbe(signals.address, prepared.handId), ...(coreHand ? { approve: approvalProbe(coreHand.token, signals.address) } : {}) } : {});
  const send = kept.tx;
  const busy = useRef(false);
  const now = useNow(prepared?.chainId);
  const status = useChainStatus(prepared?.chainId);
  const [text, setText] = useState("");
  // Words not sent go with the account that leaves; those typed before anyone is in stay.
  useEffect(() => onWhoChange((left) => left && setText("")), []);
  const [pay, setPay] = useState<"money" | "counted">("money");
  const [asking, setAsking] = useState(false);
  const [outcome, setOutcome] = useState<{ kind: "done"; down: bigint; downed: bigint; grew: boolean } | { kind: "failed"; what: string; code?: string; /** It is not known whether it went out: not offered again. */ held?: boolean }>();
  // The words of this device's own 👎 on the Hand, as kept, and whether the relays keep them.
  const [words, setWords] = useState<{ kept: WhyKept; state: "going" | "out" | "pending" }>();
  // A receipt here named this account's 👎 on the Hand.
  const [landed, setLanded] = useState(false);
  /** Words are on their way: one way at a time. */
  const settling = useRef(false);

  const reads = useBlockRead(prepared && signals ? `${prepared.handId}:${account ?? ""}:${prepared.against}` : undefined, () => readDownState(clientOf(prepared!.chainId), signals!.address, prepared!.handId, account, prepared!.against), prepared?.chainId);
  const known = useDecimals(coreHand?.token, prepared?.chainId);
  const decimals = known ?? 6;
  // Every digit: what is taken is 1 % of a reward, often less than a cent or between two.
  const sum = (value: bigint) => exactMoney(value, decimals, lang);
  const window = coreHand && now ? downWindow({ state: state as never, expiry: coreHand.expiry, closedAt: coreHand.closedAt }, now.timestamp) : undefined;
  const r = reads.data;
  // Nothing is priced before the token's decimals are known: what a Down weighs goes by them.
  const whole = prepared && known !== undefined ? onGiverTakes(prepared.base, known) : NOTHING;
  const shape = prepared && coreHand && r && known !== undefined ? (prepared.role === "raiser" ? onRaiserTakes(prepared.base, coreHand.reward, r.againstRaiser, known) : { price: whole, takes: whole, room: whole }) : undefined;
  // What is paid, in the token's smallest units, and what is counted, in millionths of a whole token.
  const { amount: takes, weight } = shape?.takes ?? NOTHING;
  // Signals takes no Down on a Hand in another token than its own, nor one that weighs nothing.
  const none = prepared?.none ?? (r && coreHand && !isAddressEqual(r.measure, coreHand.token) ? t("down.none.token", { symbol: measureSymbol(r.measure) }) : shape?.price.amount === 0n ? t("down.none.nothing") : undefined);
  // The card shows the reward in Core now: a price that is 1 % of another reward names that one (model.ts `priceLineOf`).
  const priceLine = prepared && coreHand ? priceLineOf(prepared.role, prepared.base, coreHand.reward, shape?.takes.amount ?? 0n, shape?.price.amount ?? 0n) : "giver";
  // The 👎 its receipt named is put, whatever the reads of the next block say yet: never offered again.
  const said = landed || (r ? (prepared?.role === "raiser" ? r.raiserDownedBy : r.againstGiver) : false);
  const countedAfter = r ? countedAfterOf(r.counted, weight) : undefined;
  const canCount = countedAfter !== undefined;
  const payNow = canCount ? pay : "money";
  const donees = (r?.donees ?? []).filter((one) => !prepared || (!isAddressEqual(one.account, prepared.against) && !isAddressEqual(one.account, prepared.speaker)));
  const listed = useFund(donees);
  const fund = payNow === "counted" ? undefined : listed.fund;
  const gone = payNow === "money" && listed.gone;
  const doneeId = fund?.doneeId ?? 0n;
  const isSpeaker = account !== undefined && prepared !== undefined && isAddressEqual(account, prepared.speaker);

  const allowance = useBlockRead(prepared && account && signals && coreHand && payNow === "money" ? `${account}:${coreHand.token}:${signals.address}` : undefined, () => clientOf(prepared!.chainId).readContract({ address: coreHand!.token, abi: erc20Abi, functionName: "allowance", args: [account!, signals!.address] }), prepared?.chainId);
  const needsApprove = payNow === "money" && allowance.data !== undefined && allowance.data < takes;
  const calls = useMemo<Call[] | undefined>(() => {
    if (!prepared || !signals || !coreHand || takes === 0n || none) return undefined;
    if (payNow === "money" && doneeId === 0n) return undefined;
    // No key, no words: the field is not offered then, and nothing but zero is committed.
    const call = prepared.callFor(payNow === "counted", doneeId, prepared.why ? textHashOf(text, prepared.why.commit) : textHashOf(""));
    return [...(prepared.before ? [prepared.before] : []), ...(needsApprove ? [approveCall(coreHand.token, signals.address, takes)] : []), call];
  }, [prepared, none, signals, coreHand?.token, takes, payNow, doneeId, text, needsApprove]);

  /**
   * Brings this device's words for its 👎 here as far as they go (why.ts `sendKeptWhy`): the ones
   * given, or those kept from an earlier press. Pending while they are not on the relays.
   */
  const settleWords = async (given?: WhyKept, place?: { tx: Hex; log: number }) => {
    if (!prepared || settling.current) return;
    settling.current = true;
    try {
      const kept = given ?? (await keptWhyOf(prepared.hand, prepared.role, prepared.speaker));
      if (!kept) return;
      // Words sealed for an account that is not in say nothing here: a record sealed before still goes.
      if (!kept.text) return void (await sendKeptWhy(kept, prepared.hand, prepared.why, prepared.against).catch(() => undefined));
      setWords({ kept, state: "going" });
      const out = await sendKeptWhy(kept, prepared.hand, prepared.why, prepared.against, place).catch(() => kept);
      // A public Hand's why is said under its post in the lists too, for their other clients, once its place is known.
      if (out?.mode === "public" && !kept.event && out.event && out.tx && out.log !== undefined) void sayWhy(prepared.hand, out.text, out.tx, out.log);
      setWords(out && { kept: out, state: out.stored ? "out" : "pending" });
    } finally {
      settling.current = false;
    }
  };
  // Words put from here before, the press that put them closed or its end not known: shown with the 👎 the chain shows, and sent where no relay keeps them.
  useEffect(() => {
    if (!prepared || !said || busy.current || words) return;
    void settleWords();
  }, [prepared?.hand.handId, said, outcome]);
  const ready = calls !== undefined && window !== undefined && !said && isSpeaker && !(outcome?.kind === "failed" ? outcome.held : outcome);
  const cost = useCost(ready ? calls : undefined, ready ? account : undefined, prepared?.chainId);
  const sending = send.state.phase !== "idle" && send.state.phase !== "done" && send.state.phase !== "failed";
  const windowOpen = ownWindow(wallet) && send.state.phase === "asking";
  // The contract's own refusal, found before the press: Core's name for it, Signals' or a token's.
  const refusedAhead = cost.status === "refused" ? cost.refusal.name : cost.status === "failed" ? cost.message : undefined;
  // What this 👎 leaves on them, said before it is put: a small one is counted and does not show yet.
  const leaves = r && weight > 0n ? countAfter(r.downed, weight) : undefined;
  // A count is in millionths of a dollar, whatever the token's decimals.
  const counted = (value: bigint) => exactMoney(value, 6, lang);
  const asked = [
    ...(prepared?.before ? [{ key: "mint", action: "mint" as const, label: t("down.step.mint"), why: t("down.why.mint") }] : []),
    ...(needsApprove ? [{ key: "approve", action: "approve" as const, label: t("common.fund.step.approve", { amount: sum(takes) }), why: t("common.fund.why.approve", { amount: sum(takes), fund: fund ? fundName(fund.account) : "" }) }] : []),
    { key: "down", action: "down" as const, label: t("down.step.down"), why: t("down.why.down") },
  ];
  // While it goes the chain already shows what landed, and the list of funds may change: what was said at the press stays until the end.
  const atPress = useRef({ steps: asked, leaves, takes, fund });
  if (!sending) atPress.current = { steps: asked, leaves, takes, fund };
  const shown = atPress.current;
  const { steps } = shown;

  const putDown = async () => {
    if (busy.current || !ready || !calls || !prepared) return;
    busy.current = true;
    setOutcome(undefined);
    setWords(undefined);
    try {
      const at = prepared;
      // The words are kept before the 👎 goes: a tab closed meanwhile, or a send whose end is not known, leaves them here for the next look.
      const said = text.trim();
      const words = said && at.why ? await keepWhy(at.hand, at.why, said, at.role, at.speaker) : undefined;
      const result = await kept.send(calls, { steps: steps.map(({ action }) => ({ action })) });
      const refused = t("down.failed.refused");
      const failure = sendFailure(result, { refused, reverted: refused, "failed-check": refused });
      // The common sentence speaks of two steps, and on a Hand with data there may be three.
      if (failure && (result.ok || (result.step > 0 && result.reason !== "unknown"))) failure.what = t("common.send.partly");
      const held = !result.ok && result.reason === "unknown";
      // Words of a press that surely put no 👎, cancelled or refused, are let go of: only one whose end is not known keeps them.
      if (failure && words && !words.event && !held) void forgetWhy(at.hand, at.role, at.speaker);
      if (failure) return setOutcome({ kind: "failed", ...failure, held });
      if (!result.ok) return;
      const put = downIn(result.receipt.logs, signals!.address, at.handId, at.speaker);
      // The words are sealed with the 👎's place as soon as the receipt names it, before anything else is read: the record proves itself by it. They reach the relays meanwhile.
      const going = put && words ? settleWords(words, { tx: put.transactionHash, log: put.logIndex }) : undefined;
      // A 👎 put without words leaves none kept from an earlier press.
      if (put && !words) void forgetWhy(at.hand, at.role, at.speaker);
      if (!put) return setOutcome({ kind: "failed", what: t("down.failed.unconfirmed"), held: true });
      setLanded(true);
      const on = { address: signals!.address, abi: SIGNALS_ABI } as const;
      const counts = await Promise.all([
        clientOf(at.chainId).readContract({ ...on, functionName: "balanceOf", args: [at.against, SIGNAL_DOWN] }),
        clientOf(at.chainId).readContract({ ...on, functionName: "downed", args: [at.against] }),
      ]).catch(() => undefined);
      // The 👎 is put even when its counts could not be read now: the chain's own reads say so on the next block.
      if (counts) setOutcome({ kind: "done", down: counts[0], downed: counts[1], grew: rootOf(counts[1]) > rootOf(counts[1] - put.weight) });
      await going;
    } finally {
      busy.current = false;
    }
  };

  // Why it did not go, or cannot: one reason at a time, over the button (ui/Sectioned.tsx `Go`).
  const why =
    outcome?.kind === "failed" ? (
      <ErrorBand what={gone && !outcome.held ? `${outcome.what} ${t("common.fund.gone")}` : outcome.what} {...(outcome.code ? { code: outcome.code } : {})} />
    ) : kept.unknown ? (
      <SendNote lost {...(kept.said ? { said: kept.said } : {})} testId={TID.down.unknown} />
    ) : account && !isSpeaker ? (
      <ErrorBand what={t("down.notSpeaker")} />
    ) : gone && !sending ? (
      <ErrorBand what={t("common.fund.gone")} />
    ) : ready && !sending && refusedAhead ? (
      <ErrorBand what={t("down.failed.refused")} code={refusedAhead} />
    ) : undefined;

  if (!signals) return <Frame><p className="ah-label m-0">{t("give.down.network")}</p></Frame>;
  if (!prepared || !coreHand) return <Frame><Loading>{t("common.loading")}</Loading></Frame>;

  return (
    <Frame>
      <HandCard state={state === "missing" ? undefined : (state as never)} description={handDescriptionOf(description)} reward={coreHand.reward} decimals={decimals} expiry={coreHand.expiry} {...(coreHand.closedAt ? { closedAt: coreHand.closedAt } : {})} viewer={prepared.role === "giver" ? "raiser" : "shaker"} short raiser={coreHand.raiser} handId={prepared.handId} />
      <p className="m-0 text-[length:var(--fs-body-lg)]" data-testid={TID.down.against} data-value={prepared.against}>
        {t(prepared.role === "raiser" ? "down.against.raiser" : "down.against.giver")}
        {prepared.onKey && !none ? ` ${t("down.against.key")}` : ""}
        {shown.leaves && !none && (!said || sending) && outcome?.kind !== "done" ? (
          <span data-testid={TID.down.leaves} data-value={shown.leaves.after.toString()}>
            {" "}
            {shown.leaves.after > shown.leaves.before ? t("down.leaves.grows", { n: shown.leaves.after.toString() }) : t("down.leaves.stays", { sum: counted(shown.leaves.sum), n: shown.leaves.after.toString(), next: counted(shown.leaves.next) })}
          </span>
        ) : null}
        <Proof> <Addr address={prepared.against} inline /></Proof>
      </p>

      {none ? (
        <div data-testid={TID.down.none}>
          <ErrorBand what={none} />
        </div>
      ) : null}
      {said && !sending && outcome?.kind !== "done" ? <p className="ah-note m-0" data-testid={TID.down.said}>{t("down.said")}</p> : null}
      {!window ? <p className="ah-note m-0">{t("down.closedWindow")}</p> : null}

      {outcome?.kind === "done" ? (
        <p className="m-0 text-[length:var(--fs-body-lg)] font-semibold" role="status" data-testid={TID.down.done} data-value={outcome.down.toString()}>
          {outcome.grew ? t("down.done", { n: outcome.down.toString() }) : t("down.done.stays", { sum: counted(outcome.downed), n: outcome.down.toString(), next: counted(countAfter(outcome.downed, 0n).next) })}
        </p>
      ) : none || (said && !sending) || !window ? null : (
        <>
          {prepared.why ? (
            <label className="flex flex-col gap-2">
              <span className="ah-field__label">{t("down.why")}</span>
              <Compose>
                <ComposeText id="down-text" data-testid={TID.down.text} value={text} maxLength={MAX_TEXT} placeholder={t("down.why.placeholder")} onChange={(event) => setText(event.target.value)} />
              </Compose>
              <span className="ah-label ah-label--dim" data-testid={TID.down.reach} data-value={prepared.why.mode}>
                {t(prepared.why.mode === "public" ? "down.why.reach.public" : "down.why.reach.link")}
              </span>
            </label>
          ) : (
            <p className="ah-label m-0" data-testid={TID.down.reach} data-value="none">
              {t("down.why.noLink")}
            </p>
          )}

          {shape && shape.room.amount === 0n ? <p className="ah-note m-0">{t("down.noRoom")}</p> : null}
          {shape && shape.room.amount > 0n && shape.takes.amount < shape.price.amount ? <p className="ah-label m-0">{t("down.roomLeft", { amount: sum(takes) })}</p> : null}

          {canCount ? (
            <ChipRow
              label={t("down.pay")}
              testId={TID.down.pay}
              selectedKey={payNow}
              onSelect={(key) => setPay(key as "money" | "counted")}
              options={[
                { key: "money", label: t("down.pay.money") },
                { key: "counted", label: t("down.pay.counted") },
              ]}
            />
          ) : null}
          {payNow === "counted" && r && countedAfter !== undefined ? (
            <p className="ah-label m-0">{t("down.counted", { have: counted(r.counted), up: rootOf(r.counted).toString(), after: counted(countedAfter), upAfter: rootOf(countedAfter).toString() })}</p>
          ) : takes === 0n && !sending ? null : donees.length > 0 ? (
            <>
              <FundPick
                funds={donees}
                chosen={shown.fund}
                onChoose={(doneeId) => {
                  listed.choose(doneeId);
                  setOutcome((before) => (before?.kind === "failed" && !before.held ? undefined : before));
                }}
                disabled={sending}
                testId={TID.down.fund}
              />
              {shown.fund ? (
                <p className="ah-label m-0" data-testid={TID.down.goes}>
                  {addrsIn(t("down.goes", { fund: fundName(shown.fund.account) }), [shown.fund.account])}
                </p>
              ) : null}
            </>
          ) : r ? (
            <p className="ah-note m-0">{t("down.noFund")}</p>
          ) : null}

          {window && shown.takes > 0n ? (
            <p className="ah-label m-0" data-testid={TID.down.price} data-value={shown.takes.toString()} data-line={priceLine}>
              {t(PRICE_LINE[priceLine], { amount: sum(shown.takes), base: sum(prepared.base), date: day(window.until, lang), n: window.daysLeft })}
              {prepared.title ? <Proof> {t("common.fund.title")}</Proof> : null}
            </p>
          ) : null}

          {ready && cost.status === "ok" ? (
            <div data-testid={TID.down.cost}>
              <CostLine cost={cost.cost} prices={config.prices} gas={cost.gas} {...(cost.usdc ? { usdc: cost.usdc } : {})} />
            </div>
          ) : ready && cost.status === "checking" ? (
            <Loading>{t("common.cost.checking")}</Loading>
          ) : null}

          {send.state.phase !== "idle" && send.state.phase !== "failed" ? (
            <Carried busy={sending && !kept.unknown} at={stepOf(send.state)} asking={windowOpen} label={t("down.working")}>
              {send.state.of > 1 && !send.state.atomic ? <StepList items={steps} at={send.state.phase === "done" ? steps.length : send.state.step} asking={windowOpen} /> : windowOpen ? <WindowWhy>{steps.at(-1)!.why}</WindowWhy> : null}
              <TxRail reached={send.state.reached ?? "sent"} local={!config.chain.hasL1} offline={(status.offline || status.stale) && send.state.phase === "watching"} />
            </Carried>
          ) : null}
          <Go pinned={false} said={why}>
            <ActButton
              hold={wallet.status === "connected"}
              data-testid={TID.down.swipe}
              disabled={wallet.status === "connected" ? !ready || sending || refusedAhead !== undefined : gone}
              onClick={() => (wallet.status === "connected" ? void putDown() : setAsking(true))}
            >
              {shown.takes > 0n ? t("down.swipe", { amount: sum(shown.takes) }) : t("down.swipeEmpty")}
            </ActButton>
          </Go>
          {asking && wallet.status !== "connected" ? <ConnectSheet onClose={() => setAsking(false)} /> : null}
        </>
      )}
      {/* They are of the account that put the 👎, and stand while it is in. */}
      {words && isSpeaker && (outcome?.kind === "done" || (said && !sending)) ? <Words {...words} again={() => void settleWords(words.kept)} /> : null}
    </Frame>
  );
}
