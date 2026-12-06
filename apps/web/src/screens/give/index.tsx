import { marginOf, newKey, raiserShakes, readDescription, readThank, slotsOf, walletKind, type CheckLine, type OpenedAddress, type PublicRule, type SealCheck, type SlotId } from "@ahand/sdk";
import { publicKeyOf, type Hex } from "@ahand/deliver";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { isAddressEqual, type Address, type TypedDataDefinition } from "viem";

import { clientOf, useChainStatus, useHand, useNow } from "../../chain";
import { config, MOD_JID, PAYEE_CONTRACTS } from "../../config";
import { t, useLang } from "../../i18n";
import { takeCarriedDraft, useHoldsDraft, useHoldsLink } from "../../link-carry";
import { arrivedAt, navigate } from "../../router";
import { cameBack, useKept } from "../../tab-kept";
import { deviceClock } from "../../store/db";
import { useOpened } from "../../store/memory";
import { TID } from "../../testids";
import {
  Busy,
  CopyRow,
  HandCard,
  handDescriptionOf,
  Disclose,
  ErrorBand,
  GestureEmoji,
  Identity,
  Mark,
  money,
  PayeePicker,
  payeeSummary,
  percent,
  Proof,
  Qr,
  QuietButton,
  shortAddress,
  Addr,
  addrsIn,
  StepList,
  SwipeButton,
  type HandDescription,
  type PayeeChoice,
  routeHandsOf,
  useLens,
  useWords,
} from "../../ui";
import { Poster } from "../raise/parts";
import { Go, Section, Sectioned, SectionedScreen } from "../../ui/Sectioned";
import { ConnectSheet, LinkAgain, ownWindow, switchToAppChain, useTypedSigner, useWallet } from "../../wallet";
import { answerLink, bareGiveLink, confirmWithKey, confirmWithWallet, type AnswerOutcome, type AnswerStep, type Confirm } from "./answer";
import { relayCount, retryNow, sendToInbox, useEntry, useMyAnswers } from "./deliver";
import { keepGiven, useGiven } from "./given";
import { claimAmount, claimText, deliveryState, draftOf, filledFields, fromDraft, guardedEnvelope, keyFileOf, learnedFields, MAX_HOOK, MAX_WORDS, onAppChain, sealedWords, shareText, signatureKind, wordsOf } from "./flow";
import { LINK_OPTIONS, isOffline, useOpening } from "./open";
import { isListed, useDecimals } from "../hand/useHeld";
import { WORDS } from "../../ui/words";
import { answerWords, keepHeld, downChanceOf, raiserHistory, type DownChance } from "./signed-reply";
import { AnswerThread } from "./Thread";
import { GuardChecks, GuardedAnswer, SealLines } from "./Guarded";
import { consentLinkOf, pastedConsent } from "../consent/consent";
import { guardOf, runSealCheck, waitHeld } from "./seal";
import { markRevising, revisingFrom, type HintTarget } from "./own-card";
import { HintCard, useHint } from "./OwnCard";
import { chainName } from "../../i18n/common/chain";

/**
 * /give: answer the link this tab holds. What you can do (words that travel by
 * message, sealed in the Give by their hash under a salt), where the money lands (the kit's three choices), a card
 * that repeats exactly what will be confirmed, then one swipe: the link key and the giver confirm
 * the Give, it is checked here and by Core, written as a bare give address, and delivered to the
 * Hand's inbox through the outbox, or handed back to the giver to pass along the route.
 *
 * No key that can confirm a Give is ever kept: the one-time key lives in the swipe's handler and
 * is gone once the answer is written.
 */

type Phase =
  | { kind: "idle" }
  | { kind: "busy"; step: AnswerStep }
  | { kind: "failed"; outcome: Exclude<AnswerOutcome, { ok: true }> }
  | { kind: "no-forwarder" }
  | { kind: "wrong-network" }
  /** A guarded Hand whose check has a red line: nothing was confirmed or sent. */
  | { kind: "unchecked"; check?: SealCheck }
  | {
      kind: "done";
      result: Extract<AnswerOutcome, { ok: true }>;
      words: string;
      payee: Address;
      entryKey?: string;
      chatKey?: Hex;
      /** The giver's own record of an answer no outbox entry holds (given.ts): its words and salt. */
      givenKey?: string;
      keyFile: boolean;
      /** A guarded Hand's answer: the lines it passed, and whether the mod confirmed it holds it. */
      guarded?: {
        lines: CheckLine[];
        held: "waiting" | "held" | "missing";
        seq?: number;
        /** Where the helper reads the answer's own card (own-card.ts), and what the form held, to improve it once. */
        mod?: HintTarget;
        draft?: Draft;
        /** This answer is the one revision of the answer with this giveHash. */
        revises?: Hex;
        /** `terms.deadline`, unix seconds: no answer is taken from then, a revision neither. */
        deadline?: number;
      };
    };

/** What the form held when a guarded answer was sent: the form opens with it again to improve the answer. */
interface Draft {
  hook: string;
  gist: string;
  slots: Partial<Record<SlotId, string>>;
}

/** What a guarded answer's check hands its delivery: the mod, the lines, the text and the slot values. */
interface Sealed {
  target: NonNullable<SealCheck["target"]>;
  /** The Hand's reveal key R (`reveal.n1`). */
  reveal: Hex;
  /** C5a: the named person's signature for this answer. */
  consent?: Hex;
  lines: CheckLine[];
  text: string;
  fields: NonNullable<ReturnType<typeof filledFields>>;
  draft: Draft;
  /** The one revision: the first answer's chat key, which the mod links the two by, and its giveHash. */
  revising?: Revising;
}

interface Revising {
  chatKey: Hex;
  giveHash: Hex;
}

function Frame({ children }: { children: ReactNode }) {
  return (
    <section className="mx-auto flex w-full max-w-[680px] flex-col gap-7 px-6 pb-16 pt-8 md:px-10" data-screen="give">
      {children}
    </section>
  );
}

function Title() {
  return <h1 className="m-0 text-[length:var(--fs-title-m)] font-extrabold leading-[1.06] tracking-[-0.03em] md:text-[length:var(--fs-title)]">{t("give.title")}</h1>;
}

export default function GiveScreen() {
  useLang();
  const link = useOpened();
  const opening = useOpening(link);
  // "Log in to get paid" may go through Google, Apple or X: the link is carried across that reload (link-carry.ts).
  useHoldsLink(!!link);

  // With no link in this tab there is nothing to answer: back to the Hand view, which says so.
  // Unless this entry held an answer already sent (the tab was reloaded): then to that answer's page.
  useEffect(() => {
    if (link) return;
    // Read from the entry as the page was loaded on it: the start of the app re-marks a "/" entry.
    const found = cameBack() && arrivedAt().path === "/give" ? arrivedAt().state?.to : undefined;
    if (found) navigate(found, { replace: true });
    else navigate("/h/", { replace: true });
  }, [link]);

  if (!link || opening.status === "none") {
    return (
      <Frame>
        <Title />
        <p className="m-0">{t("give.noLink")}</p>
        <LinkAgain />
      </Frame>
    );
  }
  if (opening.status === "opening") {
    return (
      <Frame>
        <Title />
        <p className="ah-meta m-0" data-testid={TID.give.checking}>
          {t("give.opening")}
        </p>
      </Frame>
    );
  }
  if (opening.status === "error") {
    // The network did not answer: the offline band, with a way to try again. The link stays in this tab.
    const offline = isOffline(opening);
    return (
      <Frame>
        <Title />
        <div data-testid={TID.give.error} data-value={opening.messageId}>
          <ErrorBand
            what={t(opening.messageId)}
            kept={offline ? t("give.offline.kept") : t("common.error.nothingSent")}
            {...(offline
              ? {
                  action: (
                    <QuietButton compact onClick={opening.retry}>
                      {t("give.offline.retry")}
                    </QuietButton>
                  ),
                }
              : {})}
          />
        </div>
      </Frame>
    );
  }
  if (!opening.opened.linkKey) {
    return (
      <Frame>
        <Title />
        <div data-testid={TID.give.error} data-value="not-live">
          <ErrorBand what={t("give.notLive")} action={<QuietButton compact onClick={() => navigate("/h/")}>{t("common.word.back")}</QuietButton>} />
        </div>
      </Frame>
    );
  }
  return <Answer opened={opening.opened} />;
}

function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.rel = "noopener";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

function Answer({ opened }: { opened: OpenedAddress }) {
  const lang = useLang();
  const lens = useLens();
  const payeeWords = useWords().payee;
  const now = useNow();
  const { offline } = useChainStatus();
  const core = opened.domain.verifyingContract;
  const handId = opened.hand.handId;
  const read = useHand(core, handId);
  const view = read.data?.coreHand;
  const state = read.data?.state;
  // From the build's list, or read from the token itself; never a guess. Dollars only for a listed one.
  const decimals = useDecimals(opened.hand.token);
  const listed = isListed(opened.hand.token);
  const said = useMemo(() => readDescription(opened), [opened]);
  const description: HandDescription = handDescriptionOf(said);
  const inbox = said.inbox as Hex | undefined;
  const claimBps = opened.end.claimBps;
  const reward = view?.reward ?? 0n;
  const noReward = view !== undefined && reward === 0n;
  const claim = claimAmount(reward, claimBps);

  const wallet = useWallet();
  const typed = useTypedSigner();
  const [text, setText] = useState("");
  const [gist, setGist] = useState("");
  const [payeeChoice, setPayeeChoice] = useState<PayeeChoice>();
  const [picker, setPicker] = useState({ key: 0, initial: "", hideAccount: false });
  const [connecting, setConnecting] = useState(false);
  const [own, setPhase] = useState<Phase>({ kind: "idle" });
  // An answer that was sent stands on its history entry: Back to this screen finds the answer and
  // its conversation, not the form again. Once the tab's memory is gone the entry leads to the
  // answer's own page (/my/given/<key>).
  const [sent, keepSent] = useKept<Extract<Phase, { kind: "done" }>>("/give", (done) => {
    const key = done.entryKey ?? done.givenKey;
    return key ? `/my/given/${key}` : undefined;
  });
  const phase: Phase = sent ?? own;

  // "Log in to get paid" through Google, Apple or X reloads the page: what is typed goes with the
  // link (link-carry.ts) and comes back here, for this Hand only, once. Taken in an effect, not in
  // render, so a second render or a second mount finds it gone rather than taking it twice.
  const chainId = opened.domain.chainId;
  const draftHand = useMemo(() => ({ chainId, core: core.toLowerCase(), handId: handId.toString() }), [chainId, core, handId]);
  useEffect(() => {
    const back = takeCarriedDraft(draftHand);
    if (!back) return;
    const { hook, gist: held } = fromDraft(back);
    setText((typed) => typed || hook);
    setGist((typed) => typed || held);
  }, [draftHand]);
  useHoldsDraft(phase.kind === "done" ? undefined : draftHand, draftOf(text, gist));

  const account = wallet.status === "connected" && !picker.hideAccount ? wallet.address : undefined;
  // An answer this device already sent to this Hand (a reload loses the tab's link, not the outbox):
  // say so before a second one is made, and point to where it and its thread are.
  const mine = useMyAnswers().entries;
  const byHand = useGiven().records;
  const isThis = (ref: { chainId: number; core: string; handId: string }) => ref.chainId === opened.domain.chainId && ref.core.toLowerCase() === core.toLowerCase() && ref.handId === handId.toString();
  const answeredBefore = mine.some((entry) => isThis(entry.envelope.hand)) || byHand.some((record) => isThis(record.hand));
  const ctx = { core, raiser: opened.hand.raiser, token: opened.hand.token, ...PAYEE_CONTRACTS };
  const reply = said.reply;
  const downChance = useDownChance(opened, inbox, reply);
  // An answer by a one-time key on a hand that leaves a Down: the key is wiped, so the right is
  // lost, unless its file is kept ("Keep this answer's key"), which can still sign the Down.
  const oneTime = payeeChoice?.signing.kind === "one-time" && !payeeChoice.signing.keep;
  const downSaid = downChance === "yes" && oneTime ? "oneTime" : downChance;
  const busy = phase.kind === "busy";
  // A guarded Hand (a Hand with a mod): the answer goes whole to its mod, with one value per hidden-fact slot.
  const guard = useMemo(() => guardOf(opened), [opened]);
  const rule = guard && guard !== "broken" ? guard.rulePublic : undefined;
  const slots: SlotId[] = rule ? slotsOf(rule) : [];
  const [slotValues, setSlotValues] = useState<Partial<Record<SlotId, string>>>({});
  const fields = rule ? filledFields(slots, slotValues) : undefined;
  const [check, setCheck] = useState<SealCheck>();
  // Whether the rule seeks a person, as the mod's signed status says it: read by the seal check once
  // the guarded Hand opens, so the list of what the raiser learns is right while the helper writes,
  // and again by the check at the swipe. Kept per Hand; "improve" keeps it. Unknown counts as yes.
  const handKey = `${chainId}:${core.toLowerCase()}:${handId}`;
  const [seeks, setSeeks] = useState<{ hand: string; seeksPerson: boolean }>();
  useEffect(() => {
    if (!guard || guard === "broken") return;
    let gone = false;
    void runSealCheck(opened, guard)
      .then((checked) => {
        if (!gone && checked.target) setSeeks({ hand: handKey, seeksPerson: checked.target.seeksPerson });
      })
      .catch(() => undefined);
    return () => {
      gone = true;
    };
  }, [opened, guard, handKey]);
  const seeksPerson = seeks?.hand === handKey ? seeks.seeksPerson : undefined;
  // C5a: a rule that names a person takes their signature for this answer, which names its signer:
  // so only an answer an account confirms can carry one (a one-time key is made at the swipe).
  const [consentTyped, setConsentTyped] = useState("");
  const consentSigner = payeeChoice?.signing.kind === "account" ? payeeChoice.signing.address : undefined;
  const consentSig = rule?.consent && consentSigner ? pastedConsent(consentTyped) : undefined;
  const canSwipe = payeeChoice !== undefined && state === "open" && !busy && (!guard || guard === "broken" || fields !== undefined);
  // The one revision of a guarded answer: the form holds the first answer again, and the new one goes by its chat key.
  const [revising, setRevising] = useState<Revising>();
  /** Whether the Hand still takes answers by the chain's time: the Hand is open and the guard's deadline is ahead. */
  const stillTaken = (done: Extract<Phase, { kind: "done" }>) => state === "open" && now !== undefined && (done.guarded?.deadline === undefined || now.timestamp < done.guarded.deadline);

  /** Opens the form again with a sent guarded answer in it, to improve it once (its page stays on the entry before). */
  function improve(done: Extract<Phase, { kind: "done" }>) {
    const draft = done.guarded?.draft;
    if (!draft || !done.chatKey) return;
    markRevising(done.result.giveHash);
    setText(draft.hook);
    setGist(draft.gist);
    setSlotValues(draft.slots);
    setRevising({ chatKey: done.chatKey, giveHash: done.result.giveHash });
    setCheck(undefined);
    setPhase({ kind: "idle" });
    navigate("/give");
  }

  async function send() {
    if (!payeeChoice || !canSwipe) return;
    // The hook goes now, with the Give; the gist stays here until the asker replies. The Give
    // commits to both, so the salt kept here proves the gist was written first.
    const hook = Array.from(wordsOf(text)).slice(0, MAX_HOOK).join("");
    const held = wordsOf(gist);
    let words = answerWords(hook, held);
    // A guarded Hand: lines 1–8 first. Any red line and nothing is confirmed or sent. The answer
    // then goes whole (no hook first), with the slot lines, under one salt sealed to the mod.
    let sealed: Sealed | undefined;
    if (guard) {
      setPhase({ kind: "busy", step: "guard" });
      const checked = guard === "broken" ? undefined : await runSealCheck(opened, guard).catch(() => undefined);
      if (checked) setCheck(checked);
      if (checked?.target) setSeeks({ hand: handKey, seeksPerson: checked.target.seeksPerson });
      if (guard === "broken" || !checked?.ok || !checked.target || !fields || !inbox || relayCount() === 0) {
        setPhase({ kind: "unchecked", ...(checked ? { check: checked } : {}) });
        return;
      }
      sealed = {
        target: checked.target,
        reveal: guard.reveal,
        lines: checked.lines,
        text: words,
        fields,
        draft: { hook: text, gist, slots: slotValues },
        ...(consentSig ? { consent: consentSig } : {}),
        ...(revising ? { revising } : {}),
      };
      words = sealedWords(words, fields);
    }
    let confirm: Confirm;
    let signer: Address;
    let keyFile = false;
    if (payeeChoice.signing.kind === "account") {
      // The wallet confirms on the app's network or not at all: a switch it refuses stops here.
      setPhase({ kind: "busy", step: "confirm" });
      if (!(await onAppChain(wallet.chainId, config.chain.id, switchToAppChain))) {
        setPhase({ kind: "wrong-network" });
        return;
      }
      signer = payeeChoice.signing.address;
      const account = signer;
      // The network was switched before this (onAppChain above), so the wallet is only asked to sign.
      confirm = confirmWithWallet(
        (typedData) => typed.sign(typedData as unknown as TypedDataDefinition),
        () => walletKind(clientOf(config.chain.id), account),
      );
    } else {
      // Made here, used once below, dropped with this function. Its file is offered now, inside the press.
      const key = newKey();
      signer = key.address;
      confirm = confirmWithKey(key.privateKey);
      if (payeeChoice.signing.keep) {
        download(`ahand-answer-key-${handId}.json`, keyFileOf({ address: key.address, privateKey: key.privateKey, chainId: opened.domain.chainId, core, handId }));
        keyFile = true;
      }
    }

    setPhase({ kind: "busy", step: "confirm" });
    const outcome = await answerLink({
      opened,
      signer,
      payee: payeeChoice.payee,
      words,
      confirm,
      client: clientOf(opened.domain.chainId),
      forwarder: config.forwarder,
      site: config.site,
      options: LINK_OPTIONS,
      onStep: (step) => setPhase({ kind: "busy", step }),
    });
    if (!outcome.ok) {
      setPhase(outcome.reason === "no-forwarder" ? { kind: "no-forwarder" } : { kind: "failed", outcome });
      return;
    }
    const payee = payeeChoice.payee;
    // The answer is written: the choice is let go.
    setPayeeChoice(undefined);
    if (sealed) {
      setRevising(undefined);
      await sendSealed(sealed, outcome, payee, keyFile, signer);
      return;
    }
    // With an inbox only the hook travels; passed on by hand, the whole answer does.
    const said = inbox && relayCount() > 0 ? hook : words;
    keepSent({ kind: "done", result: outcome, words: said, payee, keyFile });
    const ref = { chainId: opened.domain.chainId, core, handId: handId.toString() };
    // The salt stays with the giver whatever happens to delivery: where no outbox entry holds the
    // answer, the giver's own record does (given.ts), or, with storage refused, this tab only.
    const keepByHand = async () => {
      const givenKey = await keepGiven({ hand: ref, giveLink: outcome.address, words, salt: outcome.answer.salt });
      if (givenKey) keepSent({ kind: "done", result: outcome, words: said, payee, keyFile, givenKey });
    };
    if (!inbox || relayCount() === 0) {
      await keepByHand();
      return;
    }
    try {
      const entry = await sendToInbox(inbox, { v: 1, kind: "give", hand: ref, giveLink: outcome.address, ...(hook ? { text: hook } : {}) }, undefined, { answerSalt: outcome.answer.salt });
      if (entry.chatKey) {
        // Who signed the Give, which a signed reply must name, and the gist: the device's, beside the outbox entry.
        await keepHeld({ id: publicKeyOf(entry.chatKey).toLowerCase(), hand: ref, giveLink: outcome.address, giver: signer, ...(reply ? { reply } : {}), ...(hook ? { hook } : {}), ...(held ? { gist: held } : {}), at: Math.floor(deviceClock() / 1000) });
      }
      keepSent({ kind: "done", result: outcome, words: said, payee, keyFile, entryKey: entry.key, chatKey: entry.chatKey });
    } catch {
      // Not written down by the outbox: the fallback below still holds the link, and the giver's record the salt.
      await keepByHand();
    }
  }

  /**
   * A guarded answer's delivery: sealed to the mod N with its slot values and salt, then the
   * mod's receipt (Held, K's signature) is waited for. The outbox keeps sending until it comes.
   */
  async function sendSealed(sealed: Sealed, outcome: Extract<AnswerOutcome, { ok: true }>, payee: Address, keyFile: boolean, signer: Address) {
    const ref = { chainId: opened.domain.chainId, core, handId: handId.toString() };
    const words = sealedWords(sealed.text, sealed.fields);
    // The words never travel by hand from here: the copy row carries the bare address only.
    const done = { kind: "done" as const, result: outcome, words: "", payee, keyFile };
    const lines = (seal: CheckLine["state"]): CheckLine[] => sealed.lines.map((line) => (line.name === "seal" ? { n: line.n, name: line.name, facts: line.facts, state: seal } : line));
    keepSent({ ...done, guarded: { lines: lines("wait"), held: "waiting" } });
    let entry: Awaited<ReturnType<typeof sendToInbox>>;
    try {
      const giveLink = await bareGiveLink(opened, outcome.signedGive, LINK_OPTIONS);
      // A revision goes by the first answer's chat key: the mod links the two by it.
      entry = await sendToInbox(sealed.target.inbox, guardedEnvelope(ref, giveLink, sealed.text, sealed.fields, outcome.answer.salt, sealed.consent), sealed.revising?.chatKey, { answerSalt: outcome.answer.salt });
    } catch {
      const givenKey = await keepGiven({ hand: ref, giveLink: outcome.address, words, salt: outcome.answer.salt });
      keepSent({ ...done, ...(givenKey ? { givenKey } : {}), guarded: { lines: lines("wait"), held: "missing" } });
      return;
    }
    // The conversation's own record, with R: after the reveal the asker writes from it (Thread.tsx).
    if (entry.chatKey) await keepHeld({ id: publicKeyOf(entry.chatKey).toLowerCase(), hand: ref, giveLink: outcome.address, giver: signer, reveal: sealed.reveal, at: Math.floor(deviceClock() / 1000) });
    const sent = { ...done, entryKey: entry.key, ...(entry.chatKey ? { chatKey: entry.chatKey } : {}) };
    keepSent({ ...sent, guarded: { lines: lines("wait"), held: "waiting" } });
    const receipt = await waitHeld(sealed.target, outcome.giveHash);
    const { endpoint, k, chainId, handId: id } = sealed.target;
    const own = { mod: { endpoint, k, chainId, handId: id }, draft: sealed.draft, deadline: sealed.target.deadline, ...(sealed.revising ? { revises: sealed.revising.giveHash } : {}) };
    keepSent({ ...sent, guarded: receipt ? { lines: lines("pass"), held: "held", seq: receipt.held.seq, ...own } : { lines: lines("wait"), held: "missing" } });
  }

  const handCard = view && decimals !== undefined ? (
    <HandCard
      state={state === "missing" ? undefined : state}
      description={description}
      reward={view.reward}
      decimals={decimals}
      listed={listed}
      expiry={view.expiry}
      {...(view.closedAt ? { closedAt: view.closedAt } : {})}
      claimBps={claimBps}
      route={{ hands: routeHandsOf(opened, { mod: MOD_JID }), shares: opened.signedShakes.map(({ shake }) => marginOf(view.reward, shake.claimBps, shake.nextClaimBps)) }}
      raiser={opened.hand.raiser}
      handId={handId}
      {...(now ? { block: { number: now.number, timestamp: now.timestamp } } : {})}
      lang={lang}
      heading="h2"
    />
  ) : offline ? (
    <div data-testid={TID.give.error} data-value="common.time.offline">
      <ErrorBand what={t("common.time.offline")} kept={t("give.offline.kept")} />
    </div>
  ) : (
    <p className="ah-meta m-0">{t("give.opening")}</p>
  );

  if (phase.kind === "done") {
    // The Hand the answer went to stands over the conversation, with the giver's own beat on its
    // route: it is the screen's heading, so nothing of the form (its title, its question) stays.
    const answered = (note: ReactNode, thankedYou: boolean | undefined) =>
      view && decimals !== undefined ? (
        <HandCard
          state={state === "missing" ? undefined : state}
          description={description}
          reward={view.reward}
          decimals={decimals}
          listed={listed}
          expiry={view.expiry}
          {...(view.closedAt ? { closedAt: view.closedAt } : {})}
          claimBps={claimBps}
          viewer="giver"
          giverNote={note}
          {...(thankedYou !== undefined ? { thankedYou } : {})}
          route={{ hands: [...routeHandsOf(opened, { mod: MOD_JID }), { role: "giver" }], shares: opened.signedShakes.map(({ shake }) => marginOf(view.reward, shake.claimBps, shake.nextClaimBps)) }}
          raiser={opened.hand.raiser}
          handId={handId}
          {...(now ? { block: { number: now.number, timestamp: now.timestamp } } : {})}
          lang={lang}
          heading="h1"
        />
      ) : (
        <>
          <Title />
          {handCard}
        </>
      );
    return (
      <Frame>
        <Done phase={phase} opened={opened} inbox={inbox} card={answered} rule={rule} {...(stillTaken(phase) ? { onImprove: () => improve(phase) } : {})} />
      </Frame>
    );
  }

  // Until the chain has answered, no form: its first line names the amount "if they thank you",
  // and before the reward is read it would say "$0" (or promise something the Hand may not hold).
  if (!view) {
    return (
      <Frame>
        <Title />
        {handCard}
      </Frame>
    );
  }

  // Past its end or closed: say so and stop. No form, no amount "if they thank you", no swipe:
  // nothing here could come true any more.
  if (state && state !== "open") {
    return (
      <Frame>
        <Title />
        {handCard}
        <div data-testid={TID.give.error} data-value={`state-${state}`}>
          <ErrorBand
            what={t("give.closed")}
            kept={t(state === "expired" ? "core.Expired" : "core.NotOpen")}
            action={
              <QuietButton compact onClick={() => navigate("/h/")}>
                {t("common.word.back")}
              </QuietButton>
            }
          />
        </div>
      </Frame>
    );
  }

  // Duty 23: a pass on the route that paid or handed the link to the raiser's own address is said
  // before the giver answers, as on the Hand view's route.
  const atRaiser = raiserShakes(opened.hand.raiser, opened.signedShakes);

  const typedCount = Array.from(text).length;
  // Why the swipe is off, said at the swipe: the money has no place to land yet.
  const waitingFor = guard && guard !== "broken" && !fields ? t("give.guard.fill") : payeeChoice ? undefined : payeeWords.pick;

  // What stands beside the sections from 1100 px and follows them on a narrower screen: the Hand
  // being answered, then the swipe with what it is doing above it and why it is off under it.
  const side = (
    <>
      <Section id="give-hand" label={t("give.hand.label")} beside>
        {handCard}
      </Section>
      <section className="flex flex-col gap-4">
        {/* While the answer is checked and confirmed the page is covered, with the steps in the middle. */}
        {busy ? (
          <Busy label={t("give.working")} testId={TID.give.busy}>
            <Progress step={phase.step} asking={ownWindow(wallet) && typed.asking} guarded={!!guard} />
          </Busy>
        ) : null}
        {phase.kind === "failed" ? <Failure outcome={phase.outcome} /> : null}
        {phase.kind === "unchecked" ? (
          <div data-testid={TID.give.guardUnchecked} data-value={uncheckedWhy(phase.check)}>
            <ErrorBand what={t("give.guard.unchecked")} kept={t("give.guard.unchecked.kept")} {...(phase.check ? { code: uncheckedWhy(phase.check) } : {})} />
          </div>
        ) : null}
        {phase.kind === "wrong-network" ? (
          <div data-testid={TID.give.wrongNetwork} data-value={String(config.chain.id)}>
            <ErrorBand what={t("common.error.wrongNetwork", { network: chainName(config.chain) })} kept={t("give.error.kept")} />
          </div>
        ) : null}
      </section>
      <Go>
        {/* What the action still waits for stands with it, in reach wherever the page is scrolled to. A ready action needs no words. */}
        {waitingFor ? (
          <p id="give-swipe-note" className="ah-label m-0">
            {waitingFor}
          </p>
        ) : null}
        <SwipeButton gesture="give" variant="amber" className="w-full" data-testid={TID.give.swipe} disabled={!canSwipe} aria-busy={busy} {...(waitingFor ? { "aria-describedby": "give-swipe-note" } : {})} onClick={() => void send()}>
          {busy ? t("give.swipe.busy") : t("give.swipe")}
        </SwipeButton>
      </Go>
      {offline ? (
        <section>
          <p className="ah-label m-0">{t("common.time.offline")}</p>
        </section>
      ) : null}
    </>
  );

  return (
    <SectionedScreen name="give" gesture="give">
      {/* The screen in sections (ui/Sectioned.tsx): the answer and where the money lands; the Hand
          being answered and the one action stand beside them from 1100 px. The lens adds no section. */}
      <Sectioned
        label={t("give.nav.label")}
        testId={TID.give.nav}
        sections={[
          { id: "give-answer", label: t("give.nav.words") },
          { id: "give-payee", label: payeeWords.nav, value: payeeSummary(payeeChoice, payeeWords) },
          { id: "give-hand", label: t("give.nav.hand"), beside: true },
        ]}
        side={side}
        locked={busy}
      >
        {/* 1. The answer. Its heading is the screen's: a screen in sections has no title above them. */}
        <Section id="give-answer" heading="h1" label={<label htmlFor="give-words">{t("give.words.title")}</label>}>
          {atRaiser.length ? (
            <p className="ah-note m-0" data-testid={TID.give.raiserShake} data-value={atRaiser.map((shake) => shake.position + 1).join(",")}>
              {t("give.raiserShake", { passes: atRaiser.map((shake) => shake.position + 1).join(", "), n: atRaiser.length })}
            </p>
          ) : null}
          {revising ? (
            <p className="ah-note m-0" role="status" data-value="revising">
              {t("give.guard.hint.once")}
            </p>
          ) : answeredBefore ? (
            <div className="ah-note flex flex-col gap-2" role="status" data-value="answered-before">
              <p className="m-0">{t("give.again")}</p>
              <a href="/my/given" className="ah-quiet ah-quiet--compact self-start">
                {t("give.again.go")}
              </a>
            </div>
          ) : null}
          {/* Whether this hand leaves the giver a Down, said before a word is written (not on a
              guarded Hand: the mod, not the raiser, reads the answer and nothing is replied to). What the
              hand itself rules out (no chat, no reply key, a reward outside the measure) and an answer
              by a one-time key, which is wiped and so could never put a 👎, stand in the calm view;
              what is the network's or the weight's is the lens's. */}
          <div className="empty:hidden" data-testid={TID.give.down} data-value={guard ? undefined : downSaid}>
            {guard ? null : downSaid && CALM_DOWN.has(downSaid) ? (
              <p className="ah-label m-0">{t(`give.down.${downSaid}`, { symbol: measureSymbol() })}</p>
            ) : downSaid ? (
              <Proof>
                <p className="ah-label m-0">{t(`give.down.${downSaid}`, { symbol: measureSymbol() })}</p>
              </Proof>
            ) : null}
          </div>
          {/* A hand with a mod: what the raiser asks of an answer, read before the first word. */}
          {rule ? <GuardChecks rule={rule} /> : null}
          {/* The giver's own words, typed as one thing as a Hand's are on /raise (raise/parts.tsx,
              Poster): the first line goes at once with the Give, the details under it wait for the
              asker's reply. One line under the block says both, so no hint stands between the two. */}
          <Poster
            title={text}
            details={gist}
            onTitle={setText}
            onDetails={setGist}
            titleMax={MAX_HOOK}
            detailsMax={MAX_WORDS}
            titleOver={false}
            detailsOver={false}
            fields={{
              head: { id: "give-words", testId: TID.give.words, describedBy: "give-words-hint give-words-count", placeholder: "give.hook.placeholder", face: "text" },
              body: { id: "give-gist", testId: TID.give.gist, describedBy: "give-words-hint give-gist-count", placeholder: "give.gist.placeholder", label: "give.gist.label", minRows: 3 },
            }}
          />
          <p className="ah-label m-0 flex flex-wrap justify-between gap-x-4 gap-y-1">
            {/* One line under the block: what goes now, what waits, and who decides. A hand with no reward says that first: a giver must not write expecting money. */}
            <span id="give-words-hint">{t(guard ? "give.guard.paidOnly" : noReward ? "give.words.line.noReward" : "give.words.line")}</span>
            {/* The calm view counts only near the limit; the lens always counts (as on /raise). */}
            <span id="give-words-count" className="ah-meta" hidden={!lens && typedCount < MAX_HOOK * 0.8}>
              {t("give.words.count", { n: typedCount, max: MAX_HOOK })}
            </span>
            <span id="give-gist-count" className="ah-meta" hidden={!lens && Array.from(gist).length < MAX_WORDS * 0.8}>
              {t("give.words.count", { n: Array.from(gist).length, max: MAX_WORDS })}
            </span>
          </p>
          {/* A guarded Hand: one field per hidden-fact slot, and every field of the card the asker sees before paying. */}
          {rule ? (
            <GuardedAnswer
              rule={rule}
              values={slotValues}
              onValue={(slot, value) => setSlotValues((before) => ({ ...before, [slot]: value }))}
              fields={learnedFields(rule, seeksPerson)}
              statusRead={seeksPerson !== undefined}
              operator={check?.lines.some((line) => line.state === "operator") ?? false}
              {...(rule.consent
                ? {
                    consent: {
                      link: consentSigner ? consentLinkOf(config.site, { chainId: opened.domain.chainId, core, handId, signer: consentSigner }) : undefined,
                      value: consentTyped,
                      onValue: setConsentTyped,
                      bad: consentTyped.trim() !== "" && pastedConsent(consentTyped) === undefined,
                    },
                  }
                : {})}
            />
          ) : null}
          {check ? <SealLines lines={check.lines} /> : null}
        </Section>

        {/* 2. Who gets the thanks: who the answer names, which is where the money lands. An answer
            always names someone (Core refuses one that does not). The picker's question is the section's heading. */}
        <Section id="give-payee" label={<span id="give-payee-title">{payeeWords.ask}</span>}>
          {noReward ? <p className="ah-note m-0">{t("give.payee.noReward")}</p> : null}
          <div data-testid={TID.give.payee} data-value={payeeChoice?.payee ?? ""}>
            <PayeePicker
              key={picker.key}
              purpose="give"
              labelledBy="give-payee-title"
              {...(account ? { account } : {})}
              onConnect={() => setConnecting(true)}
              ctx={ctx}
              initialAddress={picker.initial}
              onChange={(picked) => setPayeeChoice(typeof picked === "object" ? picked : undefined)}
            />
          </div>
          {phase.kind === "no-forwarder" ? (
            <div className="ah-note flex flex-col gap-3" data-testid={TID.give.noForwarder} role="status">
              <p className="m-0">{t("give.noForwarder")}</p>
              <QuietButton
                compact
                className="self-start"
                onClick={() => {
                  setPicker((before) => ({ key: before.key + 1, initial: wallet.address ?? "", hideAccount: true }));
                  setPhase({ kind: "idle" });
                }}
              >
                {t("give.noForwarder.go")}
              </QuietButton>
            </div>
          ) : null}
          {/* What the answer says, field by field: exact data, so the lens's, one press away at
              the end of this section. The calm view has said the two things a person agrees to
              already: what they stand to get, under their words, and where it lands, above. */}
          <Disclose label={t("give.agree.title")}>
            <div className="w-full" data-testid={TID.give.agree}>
              {decimals !== undefined ? <AgreeCard opened={opened} payeeChoice={payeeChoice} waitingFor={waitingFor} claim={claim} decimals={decimals} listed={listed} noReward={noReward} lang={lang} /> : null}
            </div>
          </Disclose>
        </Section>
      </Sectioned>

      {connecting ? <ConnectSheet onClose={() => setConnecting(false)} /> : null}
    </SectionedScreen>
  );
}

/** The symbol of the token Downs are measured in, as this build names it. */
function measureSymbol(): string {
  const measure = config.signals?.measure;
  return (measure && config.tokens.find((entry) => isAddressEqual(entry.address, measure))?.symbol) || "USDC";
}

/**
 * Whether this hand leaves the giver a Down (signed-reply.ts `downChanceOf`). The raiser's record
 * in Signals is read once; until it answers, or where it cannot, it is not a reason.
 */
/** The reasons a giver reads before writing with no lens: the hand's own, and the one-time key's. */
const CALM_DOWN = new Set(["inbox", "key", "token", "oneTime"]);

function useDownChance(opened: OpenedAddress, inbox: Hex | undefined, reply: Address | undefined): DownChance | undefined {
  const [history, setHistory] = useState<boolean>();
  const signals = config.signals;
  const raiser = opened.hand.raiser;
  useEffect(() => {
    if (!signals) return;
    let live = true;
    void raiserHistory(clientOf(opened.domain.chainId), signals.address, raiser).then((found) => live && setHistory(found));
    return () => {
      live = false;
    };
  }, [signals?.address, raiser, opened.domain.chainId]);
  return downChanceOf({ signals, inbox, reply, token: opened.hand.token, history });
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 border-b border-[var(--ink-a10)] py-3 last:border-b-0 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
      <dt className="ah-label shrink-0">{label}</dt>
      <dd className="m-0 min-w-0 text-[length:var(--fs-body-md)] font-semibold sm:text-right">{children}</dd>
    </div>
  );
}

function AgreeCard({
  opened,
  payeeChoice,
  waitingFor,
  claim,
  decimals,
  listed,
  noReward,
  lang,
}: {
  opened: OpenedAddress;
  /** Where the money lands and who confirms, once chosen. */
  payeeChoice: PayeeChoice | undefined;
  /** What is still to be chosen, in words: stands in the place of the address until it is. */
  waitingFor: string | undefined;
  claim: bigint;
  decimals: number;
  listed: boolean;
  noReward: boolean;
  lang: "en" | "ru";
}) {
  const core = opened.domain.verifyingContract;
  const claimLine = noReward
    ? t("give.agree.claimNoReward", { percent: percent(opened.end.claimBps, lang) })
    : t("give.agree.claimMoney", { percent: percent(opened.end.claimBps, lang), amount: claimText(claim, decimals, lang, money, listed, WORDS[lang].units) });
  const by = payeeChoice?.signing.kind === "account" ? "give.agree.byAccount" : "give.agree.byOneTime";
  return (
    <div className="flex flex-col gap-1" data-payee={payeeChoice?.payee} data-claim={String(opened.end.claimBps)}>
      <p className="ah-label m-0 py-2">{t("give.agree.intro")}</p>
      <dl className="m-0">
        <Row label={t("give.agree.network")}>
          {chainName(config.chain)} <span className="ah-meta ah-meta--exact">· {opened.domain.chainId}</span>
        </Row>
        <Row label={t("give.agree.contract")}>
          <Addr address={core} />
        </Row>
        <Row label={t("give.agree.hand")}>{t("give.agree.handNumber", { n: opened.hand.handId.toString() })}</Row>
        <Row label={t("give.agree.claim")}>{claimLine}</Row>
        <Row label={t("give.agree.payee")}>{payeeChoice ? <Identity address={payeeChoice.payee} full /> : <span className="ah-label ah-label--dim font-normal">{waitingFor}</span>}</Row>
        {payeeChoice ? <Row label={t("give.agree.confirms")}>{t(by)}</Row> : null}
      </dl>
      {payeeChoice?.flagged ? <p className="ah-note m-0 mb-2">{t(`give.agree.flagged.${payeeChoice.flagged}`)}</p> : null}
    </div>
  );
}

const STEPS: AnswerStep[] = ["confirm", "here", "core", "write"];
const STEP_WORDS: Record<AnswerStep, string> = { guard: "give.check.guard", confirm: "give.check.confirm", here: "give.check.here", core: "give.check.core", write: "give.check.write" };

/** The answer's steps, in the kit's one list; `asking`: the account's own window is open to confirm it. A guarded Hand checks its mod first. */
function Progress({ step, asking, guarded = false }: { step: AnswerStep; asking: boolean; guarded?: boolean }) {
  const steps: AnswerStep[] = guarded ? ["guard", ...STEPS] : STEPS;
  return (
    <StepList
      items={steps.map((name) => ({ key: name, label: t(STEP_WORDS[name]), ...(name === "confirm" ? { why: t("give.why.confirm") } : {}) }))}
      at={steps.indexOf(step)}
      asking={asking}
      label={t("give.working")}
      data-testid={TID.give.checking}
      data-value={step}
    />
  );
}

/** The first red line of a guarded Hand's check, as `line-why`: what the band names and the tests read. */
function uncheckedWhy(check: SealCheck | undefined): string {
  const red = check?.lines.find((line) => line.state === "fail");
  return red ? `${red.name}-${red.why ?? "fail"}` : "guard";
}

function Failure({ outcome }: { outcome: Exclude<AnswerOutcome, { ok: true }> }) {
  const what =
    outcome.reason === "rejected"
      ? t("give.error.refused")
      : outcome.reason === "offline"
        ? t("common.error.offline")
        : outcome.reason === "refused" && outcome.messageId
          ? t(outcome.messageId)
          : t("give.error.failed");
  return (
    <div data-testid={TID.give.error} data-value={outcome.messageId ?? outcome.reason}>
      <ErrorBand what={what} kept={t("give.error.kept")} {...(outcome.message ? { code: outcome.message } : {})} />
    </div>
  );
}

function Done({
  phase,
  opened,
  inbox,
  card,
  rule,
  onImprove,
}: {
  phase: Extract<Phase, { kind: "done" }>;
  opened: OpenedAddress;
  inbox: Hex | undefined;
  card: (note: ReactNode, thankedYou: boolean | undefined) => ReactNode;
  /** A guarded Hand's public rule: its checks in the raiser's own words. */
  rule?: PublicRule | undefined;
  /** Opens the form again to improve the answer, while the Hand still takes answers. */
  onImprove?: (() => void) | undefined;
}) {
  const { result } = phase;
  // A guarded answer the mod holds: its own card, read with the answer's chat key. A Hand with a
  // control question shows no writer a card (the mod says not found), so none is asked for.
  const hintable = phase.guarded?.held === "held" && !(rule && slotsOf(rule).length > 0);
  const hint = useHint(hintable ? phase.guarded?.mod : undefined, phase.chatKey, result.giveHash);
  const entry = useEntry(phase.entryKey);
  const delivery = deliveryState(inbox, relayCount(), entry);
  const [showQr, setShowQr] = useState(false);
  const thanked = useThankedMe(opened, result.giveHash);
  const give = result.signedGive.give;
  const sig = signatureKind(result.signedGive.giverSig);
  const lensLines = [
    t("give.lens.offline"),
    result.setup ? t("give.lens.coreSetup", { forwarder: result.setup.forwarder, block: result.block.toString() }) : t("give.lens.core", { block: result.block.toString() }),
    t("give.lens.giveHash", { hash: result.giveHash }),
    t("give.lens.dataHash", { hash: give.dataHash }),
    t(phase.entryKey || phase.givenKey ? "give.lens.salt" : "give.lens.saltTab", { salt: result.answer.salt }),
    t("give.lens.signer", { address: give.signer }),
    t("give.lens.payee", { address: give.payee }),
    t("give.lens.claim", { bps: String(give.claimBps), hash: give.routeHash }),
    t("give.lens.keySig", { key: opened.end.lastKey }),
    sig.kind === "key" ? t("give.lens.sigKey") : sig.kind === "wrapped" ? t("give.lens.sigWrapped", { bytes: String(sig.bytes), factory: sig.factory }) : t("give.lens.sigCode", { bytes: String(sig.bytes) }),
    inbox ? t("give.lens.delivery", { inbox }) : t("give.lens.noInbox"),
  ];

  // The answer as a link, with its code to scan.
  const link = (
    <>
      <Proof>
        <span className="ah-field__label">{t("give.answer.label")}</span>
      </Proof>
      <CopyRow value={result.address} shareText={shareText(phase.words, result.address)} />
      <Proof>
        <p className="ah-label ah-label--dim m-0">{t("give.answer.copyHint")}</p>
      </Proof>
      <div className="flex flex-wrap gap-3">
        <QuietButton compact data-testid={TID.give.qr} aria-expanded={showQr} onClick={() => setShowQr((open) => !open)}>
          {t("common.word.showQr")}
        </QuietButton>
      </div>
      {showQr ? <Qr value={result.digits} /> : null}
    </>
  );

  // Where the money would land is said only when the card cannot: it is not the person's own
  // account (an address they named), or the thanks are in and the share may be waiting for them.
  const wallet = useWallet();
  const own = wallet.address !== undefined && isAddressEqual(wallet.address, phase.payee);
  const toWaiting = (
    <button type="button" className="ah-person-link" data-testid={TID.give.toWaiting} onClick={() => navigate("/waiting")}>
      {t("give.waiting.go")}
    </button>
  );
  const note = thanked ? (
    <>
      {t("give.waiting.thanked")} {toWaiting}
    </>
  ) : own ? (
    <Proof>{addrsIn(t("give.waiting", { payee: shortAddress(phase.payee) }), [phase.payee])}</Proof>
  ) : (
    <>
      {/* The same sentence in both views: the lens sets the address it names beside it. */}
      {t("give.waiting.calm")}
      <Proof>
        {" "}
        <Addr address={phase.payee} inline />
      </Proof>{" "}
      {toWaiting}
    </>
  );
  // The answer's own mark says it is on its way. In words it is said once for a screen reader, and
  // under the lens with how many relays took it.
  const delivered =
    delivery === "delivered" && entry ? (
      <span data-testid={TID.give.delivered} data-value={`${entry.acks}/${entry.of}`} role="status">
        <Proof calm={<span className="sr-only">{t("give.delivered.calm")}</span>}>{t(entry.of === 1 ? "give.delivered.one" : "give.delivered.many", { acks: entry.acks, of: entry.of })}</Proof>
      </span>
    ) : undefined;
  const hand = { chainId: opened.domain.chainId, core: opened.domain.verifyingContract, handId: opened.hand.handId.toString() };

  return (
    <div className="flex flex-col gap-7" data-signer={give.signer} data-payee={give.payee}>
      {card(note, thanked)}

      {thanked ? (
        <p className="ah-note m-0 flex items-center gap-3 text-[length:var(--fs-body-lg)] font-bold" data-testid={TID.give.thanked} role="status">
          <GestureEmoji kind="thank" size={40} />
          {t("give.thanked")}
        </p>
      ) : null}
      {result.setup ? (
        <p className="ah-note m-0" data-testid={TID.give.setupBand}>
          {t("give.setup")}
        </p>
      ) : null}

      {delivery === "fallback" ? (
        <div className="flex flex-col gap-3" data-testid={TID.give.fallback} role="status">
          <p className="m-0 text-[length:var(--fs-body-lg)] font-bold leading-snug">{t("give.fallback")}</p>
          {inbox && relayCount() > 0 ? (
            <div className="flex flex-wrap items-center gap-3">
              <span className="ah-label">{t("give.retrying")}</span>
              <QuietButton compact variant="text" onClick={() => void retryNow()}>
                {t("give.retry")}
              </QuietButton>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* The answer as a link is not how an answer travels: the people a Hand brings together do
          not know each other, so there is nobody to send it to. Delivered or on its way, the calm
          view does not offer it at all. When nothing could be reached it is the way round, back
          along the people the Hand came through, and stands under the sentence that says so.
          Under the lens it always stands: it is the answer's own proof. */}
      <div className="flex flex-col gap-3 empty:hidden" data-testid={TID.give.copy} data-value={result.address} data-open={delivery === "fallback" ? "true" : "false"}>
        {delivery === "fallback" ? link : <Proof>{link}</Proof>}
      </div>
      {phase.keyFile ? <p className="ah-note m-0">{t("give.keyFile")}</p> : null}

      {/* A guarded answer: whether the mod confirmed it holds it (Held, K's signature), and the lines it passed. */}
      {phase.guarded ? (
        <div className="flex flex-col gap-3" data-testid={TID.give.guardHeld} data-value={phase.guarded.held}>
          <p className="ah-note m-0" role="status">
            {phase.guarded.held === "held" ? t("give.guard.held", { n: String(phase.guarded.seq ?? "") }) : phase.guarded.held === "waiting" ? t("give.guard.heldWaiting") : t("give.guard.heldMissing")}
          </p>
          {hint ? (
            <HintCard
              hint={hint}
              rule={rule}
              revised={phase.guarded.revises !== undefined}
              {...(onImprove && phase.guarded.draft && !revisingFrom(result.giveHash) ? { onImprove } : {})}
            />
          ) : null}
          <SealLines lines={phase.guarded.lines} />
        </div>
      ) : null}

      {/* The conversation: the answer is its first message, and says itself where it has got to. */}
      <AnswerThread chatKey={phase.chatKey} inbox={inbox} hand={hand} testId={TID.give.thread} answerNote={delivered} />

      {/* What was checked, what a relay is and the answer's own figures are proof: the lens's. */}
      <Proof>
        <div className="flex flex-col gap-3">
          <h2 className="ah-meta ah-meta--ink m-0">{t("give.done.title")}</h2>
          <p className="ah-label m-0 flex flex-wrap items-center gap-2">
            {t("give.done.checked")} <Mark kind="checked" source={<span className="ah-meta ah-meta--exact">{lensLines[1]}</span>} />
          </p>
          <Identity address={phase.payee} full />
        </div>
      </Proof>
      <Disclose label={t("give.relay.what")}>
        <p className="ah-label m-0">{t("give.relay.body")}</p>
      </Disclose>
      <Disclose label={t("give.lens.heading")}>
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {lensLines.map((line) => (
            <li key={line} className="ah-meta ah-meta--exact break-all">
              {addrsIn(line, [give.signer, give.payee, result.setup?.forwarder])}
            </li>
          ))}
        </ul>
      </Disclose>
    </div>
  );
}

/**
 * Whether the raiser thanked this very answer: the Hand is closed and the Give Core keeps for its
 * thanks is this one. Read again on every block while the tab is open, so a giver hears the news
 * in plain words without the lens. Undefined while a closed Hand's thanks is not read yet: a
 * closed Hand alone does not say whose answer it thanked, or whether it was thanked at all.
 */
function useThankedMe(opened: OpenedAddress, giveHash: Hex): boolean | undefined {
  const core = opened.domain.verifyingContract;
  const chainId = opened.domain.chainId;
  const handId = opened.hand.handId;
  const read = useHand(core, handId, chainId);
  const closed = (read.data?.coreHand.closedAt ?? 0) !== 0;
  const [mine, setMine] = useState<boolean | undefined>(undefined);
  useEffect(() => {
    if (!closed) return;
    let live = true;
    readThank(clientOf(chainId), core, handId).then(
      (stored) => live && setMine(stored.giveHash.toLowerCase() === giveHash.toLowerCase()),
      () => undefined, // read again with the next block's close
    );
    return () => {
      live = false;
    };
  }, [closed, chainId, core, handId, giveHash]);
  return closed ? mine : false;
}
