import { publicKeyOf } from "@ahand/deliver";
import { approveCall, askingSideOf, mintThankCall, namesAuthor, openAddress, readAsker, readDescription, readThank, type Call, type Give } from "@ahand/sdk";
import { useEffect, useMemo, useRef, useState } from "react";
import { erc20Abi, isAddressEqual, parseEventLogs, type Address, type Hex } from "viem";

import { clientOf, useBlockRead, useChainStatus, useCost, useHand, useNow } from "../../chain";
import { config } from "../../config";
import { t, useLang } from "../../i18n";
import type { ScreenProps } from "../../routes";
import { forHand, handKey } from "../../store/db";
import { TID } from "../../testids";
import { Addr, Carried, ChipRow, CostLine, ErrorBand, GestureWord, HandCard, handDescriptionOf, money, Proof, StepList, SwipeButton, TxRail, WindowWhy, day } from "../../ui";
import { Compose, ComposeText } from "../../ui/Compose";
import { ConnectSheet, ownWindow, useSend, useWallet } from "../../wallet";
import { useMyAnswers, useReplies } from "../give/deliver";
import { useHeld, useReceiptState } from "../give/receipt";
import { GET_HAND, OPTIONS } from "../my/place";
import { isListed, useDecimals } from "../hand/useHeld";
import { askerTakes, downRaiserCall, downGiverCall, helperTakes, readObjection, rootListOf, SIGNAL_DOWN, SIGNALS_ABI, textHashOf, visible, type Side } from "./model";
import { objectionWindow } from "./window";

/**
 * /object: one screen for an objection from either side of an ended Hand (AHandSignals). A helper
 * the raiser replied to, with a receipt that checks, objects against the raiser
 * (`/object/given/<answer>`, `downRaiser`); the one who asked objects against the helper the raiser
 * thanked (`/object/raised/<chain>/<hand>`, `downGiver`): the account Signals records as having
 * asked, or the raiser while nobody is. On a Hand with data Signals records nobody until the
 * Hand's root list is shown, so there the raiser's objection comes after `mintThank` with that list,
 * one more step; a list that names an author leaves the objection to that author, and a list this
 * device cannot show leaves it to nobody. The screen says against whom and what it means,
 * takes one line of why, the way to pay (fresh money to a listed fund, or out of what the account
 * has counted, with its 👍 after), the price and the days left, and one action with 👎.
 */
export default function ObjectScreen({ params }: ScreenProps) {
  return params.given ? <HelperObjection entryKey={params.given} /> : <AskerObjection chainId={Number(params.chain)} handId={BigInt(params.hand ?? "0")} />;
}

const MAX_TEXT = 280;

interface Prepared {
  side: Side;
  chainId: number;
  handId: bigint;
  /** Whom the objection is against. */
  against: Address;
  /** Who must send it. */
  speaker: Address;
  /** What the price is 1 % of: the reward the receipt names, or the Hand's whole reward. */
  base: bigint;
  /** The calls, given the way to pay and the words. */
  callFor: (byCounted: boolean, doneeId: bigint, textHash: Hex) => Call;
  /** The call that records the one who asked first, when Signals records nobody yet. */
  before?: Call;
  /** Why there is none, when there is none. */
  none?: string;
}

function HelperObjection({ entryKey }: { entryKey: string }) {
  const { entries } = useMyAnswers();
  const entry = entries.find((one) => one.key === entryKey);
  const hand = entry?.envelope.hand;
  const handId = hand ? BigInt(hand.handId) : undefined;
  const read = useHand(hand?.core as Address | undefined, handId, hand?.chainId);
  const replies = useReplies(entry?.chatKey, entry?.to, hand);
  const held = useHeld(entry?.chatKey ? publicKeyOf(entry.chatKey).toLowerCase() : undefined);
  const coreHand = read.data?.coreHand;
  const signals = config.signals;
  const { good } = useReceiptState(replies, { signals: signals?.address, chainId: hand?.chainId ?? 0, handId: handId ?? 0n, helper: held?.helper, reply: held?.reply, reward: coreHand?.reward, dataHash: coreHand?.dataHash });
  const [list, setList] = useState<{ names: Hex[]; values: Hex[] }>();
  const [described, setDescribed] = useState<ReturnType<typeof readDescription>>();
  useEffect(() => {
    if (!entry?.envelope.giveLink || !coreHand) return;
    let live = true;
    void openAddress(entry.envelope.giveLink, GET_HAND, OPTIONS).then((opened) => {
      if (!live) return;
      setList(rootListOf(coreHand.dataHash, opened.ofHand));
      setDescribed(readDescription(opened));
    });
    return () => {
      live = false;
    };
  }, [entry?.envelope.giveLink, coreHand?.dataHash]);

  const prepared = useMemo<Prepared | undefined>(() => {
    if (!hand || handId === undefined || !coreHand || !held || !signals) return undefined;
    const receipt = good?.receipt;
    const reward = receipt ? BigInt(receipt.reward) : 0n;
    return {
      side: "asker",
      chainId: hand.chainId,
      handId,
      against: coreHand.raiser,
      speaker: held.helper,
      base: reward,
      callFor: (byCounted, doneeId, textHash) => downRaiserCall(signals.address, handId, { reward, sig: (receipt?.sig ?? "0x") as Hex, names: list?.names ?? [], values: list?.values ?? [] }, byCounted, doneeId, textHash),
      ...(receipt && list ? {} : { none: t("object.none.receipt") }),
    };
  }, [hand, handId, coreHand, held, signals, good, list]);

  if (!entry) return <Frame><p className="ah-label m-0">{t("common.loading")}</p></Frame>;
  return <ObjectionFlow prepared={prepared} state={read.data?.state} coreHand={coreHand} description={described} />;
}

function AskerObjection({ chainId, handId }: { chainId: number; handId: bigint }) {
  const core = config.cores.canonical ?? undefined;
  const read = useHand(core as Address | undefined, handId, chainId);
  const coreHand = read.data?.coreHand;
  const signals = config.signals;
  const [give, setGive] = useState<Give | null>();
  const [list, setList] = useState<{ names: Hex[]; values: Hex[] }>();
  useEffect(() => {
    if (!core || read.data?.state !== "thanked" || !coreHand) return;
    let live = true;
    (async () => {
      const stored = await readThank(clientOf(chainId), core as Address, handId);
      const records = await forHand("inbox", handKey(chainId, core, handId));
      const record = records.find((one) => one.id.toLowerCase() === stored.giveHash.toLowerCase());
      if (!record) return live && setGive(null);
      const opened = await openAddress(record.giveLink, GET_HAND, OPTIONS);
      if (!live) return;
      setList(rootListOf(coreHand.dataHash, opened.ofHand));
      setGive(opened.signedGive?.give ?? null);
    })().catch(() => live && setGive(null));
    return () => {
      live = false;
    };
  }, [core, chainId, handId, read.data?.state, coreHand?.dataHash]);
  // Who Signals records as having asked; read again with each block, as a mint by anyone changes it.
  const asker = useBlockRead(signals ? `asker:${handId}` : undefined, () => readAsker(clientOf(chainId), signals!.address, handId), chainId);

  const prepared = useMemo<Prepared | undefined>(() => {
    if (!coreHand || !signals || give === undefined || asker.loading) return undefined;
    const speaker = askingSideOf(coreHand, asker.data);
    // Nobody recorded on a Hand with data: the raiser is recorded by the mint, with the list, unless the list names an author.
    const before = !speaker && give && list && !namesAuthor(list) ? mintThankCall(signals.address, handId, give, list) : undefined;
    const none = !give ? t("object.none.give") : speaker || before ? undefined : list ? t("object.none.author") : t("object.none.list");
    return {
      side: "giver",
      chainId,
      handId,
      against: give?.signer ?? coreHand.raiser,
      speaker: speaker ?? coreHand.raiser,
      base: coreHand.reward,
      callFor: (byCounted, doneeId, textHash) => downGiverCall(signals.address, handId, give!, byCounted, doneeId, textHash),
      ...(before ? { before } : {}),
      ...(none ? { none } : {}),
    };
  }, [coreHand, signals, give, list, asker.data, asker.loading, chainId, handId]);

  return <ObjectionFlow prepared={prepared} state={read.data?.state} coreHand={coreHand} description={undefined} />;
}

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <section className="ah-worded relative isolate mx-auto flex w-full max-w-[680px] flex-col gap-6 px-6 py-10 md:px-10" data-screen="object">
      <div aria-hidden="true" className="ah-wordband" />
      <GestureWord kind="down" className="ah-gesture-word--page" />
      <h1 className="m-0 text-[length:var(--fs-title-m)] font-extrabold leading-[1.06] tracking-[-0.03em] md:text-[length:var(--fs-title)]">{t("object.title")}</h1>
      {children}
    </section>
  );
}

function ObjectionFlow({ prepared, state, coreHand, description }: { prepared: Prepared | undefined; state: string | undefined; coreHand: ReturnType<typeof useHand>["data"] extends infer R ? (R extends { coreHand: infer C } ? C | undefined : undefined) : undefined; description: ReturnType<typeof readDescription> | undefined }) {
  const lang = useLang();
  const wallet = useWallet();
  const account = wallet.status === "connected" ? wallet.address : undefined;
  const send = useSend();
  const busy = useRef(false);
  const signals = config.signals;
  const now = useNow(prepared?.chainId);
  const status = useChainStatus(prepared?.chainId);
  const [text, setText] = useState("");
  const [pay, setPay] = useState<"money" | "counted">("money");
  const [donee, setDonee] = useState<bigint>();
  const [asking, setAsking] = useState(false);
  const [outcome, setOutcome] = useState<{ kind: "done"; down: bigint } | { kind: "failed"; what: string; code?: string }>();

  const reads = useBlockRead(prepared && signals ? `${prepared.handId}:${account ?? ""}` : undefined, () => readObjection(clientOf(prepared!.chainId), signals!.address, prepared!.handId, account), prepared?.chainId);
  const decimals = useDecimals(coreHand?.token, prepared?.chainId) ?? 6;
  const sum = (value: bigint) => money(value, decimals, lang, { listed: isListed(coreHand?.token) });
  const window = coreHand && now ? objectionWindow({ state: state as never, expiry: coreHand.expiry, closedAt: coreHand.closedAt }, now.timestamp) : undefined;
  const r = reads.data;
  const shape = prepared && coreHand && r ? (prepared.side === "asker" ? helperTakes(prepared.base, coreHand.reward, r.againstRaiser) : { price: askerTakes(prepared.base), takes: askerTakes(prepared.base), room: askerTakes(prepared.base) }) : undefined;
  const takes = shape?.takes ?? 0n;
  const said = r ? (prepared?.side === "asker" ? r.objectedBy : r.againstGiver) : false;
  // The counted sum is in millionths of a whole token; in a measure of six decimals, one unit for one.
  const countedAfter = r ? r.counted - takes : 0n;
  const canCount = r !== undefined && r.counted >= takes && takes > 0n;
  const payNow = canCount ? pay : "money";
  const donees = (r?.donees ?? []).filter((one) => !prepared || (!isAddressEqual(one.account, prepared.against) && !isAddressEqual(one.account, prepared.speaker)));
  const doneeId = payNow === "counted" ? 0n : (donee ?? donees[0]?.id ?? 0n);
  const isSpeaker = account !== undefined && prepared !== undefined && isAddressEqual(account, prepared.speaker);

  const allowance = useBlockRead(account && signals && coreHand && payNow === "money" ? `${account}:${coreHand.token}:${signals.address}` : undefined, () => clientOf(prepared!.chainId).readContract({ address: coreHand!.token, abi: erc20Abi, functionName: "allowance", args: [account!, signals!.address] }), prepared?.chainId);
  const needsApprove = payNow === "money" && allowance.data !== undefined && allowance.data < takes;
  const calls = useMemo<Call[] | undefined>(() => {
    if (!prepared || !signals || !coreHand || takes === 0n || prepared.none) return undefined;
    if (payNow === "money" && doneeId === 0n) return undefined;
    const call = prepared.callFor(payNow === "counted", doneeId, textHashOf(text));
    return [...(prepared.before ? [prepared.before] : []), ...(needsApprove ? [approveCall(coreHand.token, signals.address, takes)] : []), call];
  }, [prepared, signals, coreHand?.token, takes, payNow, doneeId, text, needsApprove]);
  const ready = calls !== undefined && window !== undefined && !said && isSpeaker && !outcome;
  const cost = useCost(ready ? calls : undefined, ready ? account : undefined, prepared?.chainId);
  const sending = send.state.phase !== "idle" && send.state.phase !== "done" && send.state.phase !== "failed";
  const windowOpen = ownWindow(wallet) && send.state.phase === "asking";
  const steps = [
    ...(prepared?.before ? [{ key: "mint", action: "mint" as const, label: t("object.step.mint"), why: t("object.why.mint") }] : []),
    ...(needsApprove ? [{ key: "approve", action: "approve" as const, label: t("object.step.approve"), why: t("object.why.approve", { amount: sum(takes) }) }] : []),
    { key: "down", action: "down" as const, label: t("object.step.down"), why: t("object.why.down") },
  ];

  const object = async () => {
    if (busy.current || !ready || !calls) return;
    busy.current = true;
    setOutcome(undefined);
    const result = await send.send(calls, { steps: steps.map(({ action }) => ({ action })) });
    busy.current = false;
    if (!result.ok) {
      setOutcome({ kind: "failed", what: result.reason === "refused" || result.reason === "reverted" ? t("object.failed.refused", { code: result.refusal?.name ?? "" }) : t("common.error.nothingSent"), ...(result.reason === "refused" && result.refusal ? { code: result.refusal.name } : {}) });
      return;
    }
    const downs = parseEventLogs({ abi: SIGNALS_ABI, logs: result.receipt.logs, eventName: "Down" });
    const down = await clientOf(prepared!.chainId).readContract({ address: signals!.address, abi: SIGNALS_ABI, functionName: "balanceOf", args: [prepared!.against, SIGNAL_DOWN] });
    setOutcome(downs.length > 0 ? { kind: "done", down: down as bigint } : { kind: "failed", what: t("object.failed.unconfirmed") });
  };

  if (!signals) return <Frame><p className="ah-label m-0">{t("give.objection.network")}</p></Frame>;
  if (!prepared || !coreHand) return <Frame><p className="ah-label m-0">{t("common.loading")}</p></Frame>;

  return (
    <Frame>
      <HandCard state={state === "missing" ? undefined : (state as never)} description={handDescriptionOf(description)} reward={coreHand.reward} decimals={decimals} expiry={coreHand.expiry} {...(coreHand.closedAt ? { closedAt: coreHand.closedAt } : {})} viewer={prepared.side === "giver" ? "raiser" : "shaker"} short raiser={coreHand.raiser} handId={prepared.handId} />
      <p className="m-0 text-[length:var(--fs-body-lg)]" data-testid={TID.object.against} data-value={prepared.against}>
        {t(prepared.side === "asker" ? "object.against.asker" : "object.against.giver")}
        <Proof> <Addr address={prepared.against} inline /></Proof>
      </p>

      {prepared.none ? <ErrorBand what={prepared.none} /> : null}
      {said && outcome?.kind !== "done" ? <p className="ah-note m-0" data-testid={TID.object.said}>{t("object.said")}</p> : null}
      {!window ? <p className="ah-note m-0">{t("object.closedWindow")}</p> : null}

      {outcome?.kind === "done" ? (
        <p className="m-0 text-[length:var(--fs-body-lg)] font-semibold" role="status" data-testid={TID.object.done} data-value={outcome.down.toString()}>
          {t("object.done", { n: outcome.down.toString() })}
        </p>
      ) : prepared.none || said || !window ? null : (
        <>
          <label className="flex flex-col gap-2">
            <span className="ah-field__label">{t("object.why")}</span>
            <Compose>
              <ComposeText id="object-text" data-testid={TID.object.text} value={text} maxLength={MAX_TEXT} placeholder={t("object.why.placeholder")} onChange={(event) => setText(event.target.value)} />
            </Compose>
          </label>

          {shape && shape.room === 0n ? <p className="ah-note m-0">{t("object.noRoom")}</p> : null}
          {shape && shape.room > 0n && shape.takes < shape.price ? <p className="ah-label m-0">{t("object.roomLeft", { amount: sum(shape.takes) })}</p> : null}

          {canCount ? (
            <ChipRow
              label={t("object.pay")}
              testId={TID.object.pay}
              selectedKey={payNow}
              onSelect={(key) => setPay(key as "money" | "counted")}
              options={[
                { key: "money", label: t("object.pay.money") },
                { key: "counted", label: t("object.pay.counted") },
              ]}
            />
          ) : null}
          {payNow === "counted" && r ? (
            <p className="ah-label m-0">{t("object.counted", { have: sum(r.counted), up: visible(r.counted).toString(), after: sum(countedAfter), upAfter: visible(countedAfter).toString() })}</p>
          ) : donees.length > 0 ? (
            <ChipRow
              label={t("object.fund")}
              testId={TID.object.fund}
              selectedKey={doneeId.toString()}
              onSelect={(key) => setDonee(BigInt(key))}
              options={donees.map((one) => ({ key: one.id.toString(), label: t("object.fund.n", { n: one.id.toString() }) }))}
            />
          ) : r ? (
            <p className="ah-note m-0">{t("object.noFund")}</p>
          ) : null}

          {window && takes > 0n ? (
            <p className="ah-label m-0" data-testid={TID.object.price} data-value={takes.toString()}>
              {t(prepared.side === "asker" ? "object.price.asker" : "object.price.giver", { amount: sum(takes), date: day(window.until, lang), n: window.daysLeft })}
            </p>
          ) : null}

          {account && !isSpeaker ? <ErrorBand what={t("object.notSpeaker")} /> : null}
          {ready ? (
            <div data-testid={TID.object.cost}>{cost.status === "ok" ? <CostLine cost={cost.cost} prices={config.prices} gas={cost.gas} {...(cost.usdc ? { usdc: cost.usdc } : {})} /> : cost.status === "refused" ? <ErrorBand what={t("object.failed.refused", { code: cost.refusal.name })} code={cost.refusal.name} /> : null}</div>
          ) : null}

          {send.state.phase !== "idle" ? (
            <Carried busy={sending} label={t("object.working")}>
              {send.state.of > 1 && !send.state.atomic ? <StepList items={steps} at={send.state.phase === "done" ? steps.length : send.state.step} asking={windowOpen} /> : windowOpen ? <WindowWhy>{steps.at(-1)!.why}</WindowWhy> : null}
              <TxRail reached={send.state.reached ?? "sent"} local={!config.chain.hasL1} offline={(status.offline || status.stale) && send.state.phase === "watching"} />
            </Carried>
          ) : null}
          {outcome?.kind === "failed" ? <ErrorBand what={outcome.what} {...(outcome.code ? { code: outcome.code } : {})} /> : null}

          <SwipeButton
            gesture="down"
            className="w-full"
            data-testid={TID.object.swipe}
            disabled={wallet.status === "connected" ? !ready || sending || cost.status === "refused" : false}
            onClick={() => (wallet.status === "connected" ? void object() : setAsking(true))}
          >
            {takes > 0n ? t("object.swipe", { amount: sum(takes) }) : t("object.swipeEmpty")}
          </SwipeButton>
          {asking && wallet.status !== "connected" ? <ConnectSheet onClose={() => setAsking(false)} /> : null}
        </>
      )}
    </Frame>
  );
}
