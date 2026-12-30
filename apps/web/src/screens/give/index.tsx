import { marginOf, newKey, raiserShakes, readDescription, readThank, walletKind, type OpenedAddress } from "@ahand/sdk";
import type { Hex } from "@ahand/deliver";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { isAddressEqual, type Address, type TypedDataDefinition } from "viem";

import { clientOf, useChainStatus, useHand, useNow } from "../../chain";
import { config, PAYEE_CONTRACTS } from "../../config";
import { tally } from "../../count";
import { t, useLang } from "../../i18n";
import { takeCarriedDraft, useHoldsDraft, useHoldsLink } from "../../link-carry";
import { arrivedAt, navigate } from "../../router";
import { cameBack, useKept } from "../../tab-kept";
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
  ActButton,
  type HandDescription,
  type PayeeChoice,
  useLens,
  useOpenOne,
  useWords,
  Title as ScreenTitle, Loading } from "../../ui";
import { Poster } from "../raise/parts";
import { Go, Section, Sectioned, SectionedScreen, WaitNote } from "../../ui/Sectioned";
import { SectionStrip, usePinned } from "../../ui/SectionStrip";
import { measureSymbol, useMeasure } from "../../shell/funds";
import { ConnectSheet, LinkAgain, ownWindow, switchToAppChain, useTypedSigner, useWallet } from "../../wallet";
import { answerLink, confirmWithKey, confirmWithWallet, type AnswerOutcome, type AnswerStep, type Confirm } from "./answer";
import { KeepAnswer } from "./OtherDevice";
import { relayCount, retryNow, useEntry, useMyAnswers } from "./deliver";
import { keepGiven, useGiven } from "./given";
import { claimAmount, claimText, deliveryState, draftOf, fromDraft, keyFileOf, MAX_HOOK, MAX_WORDS, onAppChain, shareText, signatureKind, wordsOf } from "./flow";
import { LINK_OPTIONS, isOffline, useOpening } from "./open";
import { Refused } from "../hand/Refused";
import { isListed, useDecimals, raiserOf, useRouteHands } from "../hand/useHeld";
import { WORDS } from "../../ui/words";
import { tendHeld } from "./release";
import { sendAnswer } from "./send";
import { answerWords, downChanceOf, raiserHistory, type DownChance } from "./signed-reply";
import { AnswerThread } from "./Thread";
import { answersFrom, useCameBy, type CameBy } from "../shake/own";
import { watchKey } from "../../notify";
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

type Answered = Extract<Phase, { kind: "done" }>;
type Phase =
  | { kind: "idle" }
  | { kind: "busy"; step: AnswerStep }
  | { kind: "failed"; outcome: Exclude<AnswerOutcome, { ok: true }> }
  | { kind: "no-forwarder" }
  | { kind: "wrong-network" }
  | {
      kind: "done";
      /** The link the answer was written from: it is drawn with its own Hand and writes to its own raiser, whatever link this tab holds since. */
      opened: OpenedAddress;
      result: Extract<AnswerOutcome, { ok: true }>;
      words: string;
      payee: Address;
      entryKey?: string;
      chatKey?: Hex;
      /** The giver's own record of an answer no outbox entry holds (given.ts): its words and salt. */
      givenKey?: string;
      keyFile: boolean;
    };

function Frame({ children }: { children: ReactNode }) {
  return (
    <section className="mx-auto flex w-full max-w-[680px] flex-col gap-7 px-6 pb-16 pt-8 md:px-10" data-screen="give">
      {children}
    </section>
  );
}

function Title() {
  return <ScreenTitle>{t("give.title")}</ScreenTitle>;
}

export default function GiveScreen() {
  useLang();
  const link = useOpened();
  // An answer that was sent stands on its history entry: Back to this screen finds the answer and
  // its conversation, not the form again. Once the tab's memory is gone the entry leads to the
  // answer's own page (/my/given/<key>).
  const [sent, keep] = useKept<Answered>("/give", (done) => {
    const key = done.entryKey ?? done.givenKey;
    return key ? `/my/given/${key}` : undefined;
  });
  const opening = useOpening(sent ? undefined : link);
  const live = opening.status === "open" && opening.opened.linkKey ? opening.opened : undefined;
  // The person's own link: "Me" answers from the one they had come by.
  const before = useCameBy(live);
  // "Log in to get paid" may go through Google, Apple or X: the link is carried across that reload (link-carry.ts).
  useHoldsLink(!!link);

  // With no link in this tab there is nothing to answer: back to the Hand view, which says so.
  // Unless this entry held an answer already sent (the tab was reloaded): then to that answer's page.
  useEffect(() => {
    if (sent || link) return;
    // Read from the entry as the page was loaded on it: the start of the app re-marks a "/" entry.
    const found = cameBack() && arrivedAt().path === "/give" ? arrivedAt().state?.to : undefined;
    if (found) navigate(found, { replace: true });
    else navigate("/h/", { replace: true });
  }, [sent, link]);

  if (sent) return <Answer arrived={sent.opened} before={undefined} sent={sent} keep={keep} />;
  if (!link || opening.status === "none") {
    return (
      <Frame>
        <Title />
        <p className="m-0">{t("give.noLink")}</p>
        <LinkAgain />
      </Frame>
    );
  }
  if (opening.status === "opening" || before === "reading") {
    return (
      <Frame>
        <Title />
        <Loading data-testid={TID.give.checking}>{t("give.opening")}</Loading>
      </Frame>
    );
  }
  if (opening.status === "refused") {
    return (
      <Frame>
        <Refused failure={opening.failure} />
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
  return <Answer arrived={opening.opened} before={before} sent={undefined} keep={keep} />;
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

interface AnswerProps {
  arrived: OpenedAddress;
  before: CameBy | undefined;
  /** The answer sent from this history entry, and what puts one there (tab-kept.ts). */
  sent: Answered | undefined;
  keep: (done: Answered | undefined, at?: string) => string | undefined;
}

function Answer({ arrived, before, sent, keep }: AnswerProps) {
  const lang = useLang();
  const wallet = useWallet();
  // Once the answer is written its link is the one it was written from: a log out afterwards changes nothing about it.
  const opened = sent?.opened ?? (answersFrom(before, wallet.address) ? before.opened : arrived);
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
  // With an inbox only the first line travels and the details wait for a reply; passed on by hand, the whole answer goes at once.
  const inTwo = inbox !== undefined && relayCount() > 0;
  const claimBps = opened.end.claimBps;
  const reward = view?.reward ?? 0n;
  const noReward = view !== undefined && reward === 0n;
  const claim = claimAmount(reward, claimBps);

  const people = useRouteHands(opened);
  const raiserName = raiserOf(people);
  const typed = useTypedSigner();
  const [text, setText] = useState("");
  /** This answer's first word was counted (count.ts). */
  const begun = useRef(false);
  const [gist, setGist] = useState("");
  const [payeeChoice, setPayeeChoice] = useState<PayeeChoice>();
  const [picker, setPicker] = useState({ key: 0, initial: "", hideAccount: false });
  const [connecting, setConnecting] = useState(false);
  const [own, setPhase] = useState<Phase>({ kind: "idle" });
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
    begun.current = hook !== "";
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
  const { chance: downChance, measure } = useDownChance(opened, inbox, reply, view?.reward, decimals);
  // An answer by a one-time key on a hand that leaves a Down: the key is wiped, so the right is
  // lost, unless its file is kept ("Keep this answer's key"), which can still sign the Down.
  const oneTime = payeeChoice?.signing.kind === "one-time" && !payeeChoice.signing.keep;
  const downSaid = downChance === "yes" && oneTime ? "oneTime" : downChance;
  const busy = phase.kind === "busy";
  // An answer is its first line: with none there is nothing to send, as a Hand with no title is not raised.
  const hasWords = wordsOf(text) !== "";
  const canSwipe = hasWords && payeeChoice !== undefined && state === "open" && !busy;

  async function send() {
    if (!payeeChoice || !canSwipe) return;
    // The answer is this entry's, whenever it comes: by then the tab may have another Hand's form open.
    const at = keep(undefined);
    const keepSent = (done: Omit<Answered, "kind" | "opened">) => keep({ kind: "done", opened, ...done }, at);
    // The hook goes now, with the Give; the gist stays here until the asker replies. The Give
    // commits to both, so the salt kept here proves the gist was written first.
    const hook = Array.from(wordsOf(text)).slice(0, MAX_HOOK).join("");
    const held = wordsOf(gist);
    const words = answerWords(hook, held);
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
    tally("answer-sent");
    const payee = payeeChoice.payee;
    // The answer is written: the choice is let go.
    setPayeeChoice(undefined);
    const said = inTwo ? hook : words;
    keepSent({ result: outcome, words: said, payee, keyFile });
    const ref = { chainId: opened.domain.chainId, core, handId: handId.toString() };
    // The salt stays with the giver whatever happens to delivery: where no outbox entry holds the
    // answer, the giver's own record does (given.ts), or, with storage refused, this tab only.
    const keepByHand = async () => {
      const givenKey = await keepGiven({ hand: ref, giveLink: outcome.address, words, salt: outcome.answer.salt });
      if (givenKey) keepSent({ result: outcome, words: said, payee, keyFile, givenKey });
    };
    if (!inbox || relayCount() === 0) {
      await keepByHand();
      return;
    }
    try {
      // Who signed the Give, which a signed reply must name, and the gist: the device's, beside the outbox entry.
      const nobodyIn = wallet.status === "connected" ? {} : { nobodyIn: true as const };
      const entry = await sendAnswer(inbox, { v: 1, kind: "give", hand: ref, giveLink: outcome.address, ...(hook ? { text: hook } : {}) }, outcome.answer.salt, { giver: signer, ...nobodyIn, ...(reply ? { reply } : {}), ...(hook ? { hook } : {}), ...(held ? { gist: held } : {}) });
      keepSent({ result: outcome, words: said, payee, keyFile, entryKey: entry.key, chatKey: entry.chatKey });
      // The details go on the raiser's reply wherever in the site the giver stands by then.
      if (held) void tendHeld().catch(() => undefined);
      // Inside a Farcaster client the giver may be told of the raiser's reply and of the thanks for this Give.
      const { give } = outcome.signedGive;
      void watchKey("giver", entry.chatKey, { ask: true, thanks: { chainId: ref.chainId, core: ref.core, handId: ref.handId, signer: give.signer, dataHash: give.dataHash } });
    } catch {
      // Not written down by the outbox: the fallback below still holds the link, and the giver's record the salt.
      await keepByHand();
    }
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
      route={{ hands: people, shares: opened.signedShakes.map(({ shake }) => marginOf(view.reward, shake.claimBps, shake.nextClaimBps)) }}
      raiser={opened.hand.raiser}
      {...(raiserName ? { raiserName } : {})}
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
    <Loading>{t("give.opening")}</Loading>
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
          route={{ hands: [...people, { role: "giver" }], shares: opened.signedShakes.map(({ shake }) => marginOf(view.reward, shake.claimBps, shake.nextClaimBps)) }}
          raiser={opened.hand.raiser}
          {...(raiserName ? { raiserName } : {})}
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
        <Done phase={phase} opened={opened} inbox={inbox} card={answered} />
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
    const unsent = answerWords(text, gist);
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
        {/* What was being written when the Hand ended is the giver's own: it stays, to read and to take along. */}
        {unsent ? (
          <div className="flex flex-col gap-2" data-testid={TID.give.unsent}>
            <p className="ah-label m-0">{t("give.error.kept")}</p>
            <p className="m-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{unsent}</p>
          </div>
        ) : null}
      </Frame>
    );
  }

  // Duty 23: a pass on the route that paid or handed the link to the raiser's own address is said
  // before the giver answers, as on the Hand view's route.
  const atRaiser = raiserShakes(opened.hand.raiser, opened.signedShakes);

  const typedCount = Array.from(text).length;
  // Why the swipe is off, said at the swipe, one reason at a time: nothing written yet, or the money has no place to land yet.
  const payeeWaiting = payeeChoice ? undefined : payeeWords.pick;
  // Where the money still has no place: the address being typed, else the way chosen, else the first way.
  const payeeField = () => {
    const section = document.getElementById("give-payee");
    return section?.querySelector<HTMLElement>('input[type="text"], input:not([type]), textarea') ?? section?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]') ?? section?.querySelector<HTMLElement>('[role="radio"]');
  };
  // Details with no first line: the line says which part is missing, since the screen shows words.
  const waitingFor = !hasWords ? t(wordsOf(gist) === "" ? "give.swipe.needWords" : "give.swipe.needLine") : payeeWaiting;

  // Why the answer did not go, over the action (ui/Sectioned.tsx `Go`).
  const why =
    phase.kind === "failed" ? (
      <Failure outcome={phase.outcome} />
    ) : phase.kind === "wrong-network" ? (
      <div data-testid={TID.give.wrongNetwork} data-value={String(config.chain.id)}>
        <ErrorBand what={t("common.error.wrongNetwork", { network: chainName(config.chain) })} kept={t("give.error.kept")} />
      </div>
    ) : phase.kind === "no-forwarder" ? (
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
    ) : undefined;

  // What stands beside the sections from 1100 px and follows them on a narrower screen: the Hand
  // being answered, then the swipe with what it is doing above it and why it is off under it.
  const side = (
    <>
      <Section id="give-hand" label={t("give.hand.label")} beside>
        {handCard}
      </Section>
      {/* While the answer is checked and confirmed the page is covered, with the steps in the middle. */}
      {busy ? (
        <Busy at={phase.step} asking={ownWindow(wallet) && typed.asking} label={t("give.working")} testId={TID.give.busy}>
          <Progress step={phase.step} asking={ownWindow(wallet) && typed.asking} />
        </Busy>
      ) : null}
      <Go said={why}>
        {/* What the action still waits for stands with it, in reach wherever the page is scrolled to. A ready action needs no words. */}
        {waitingFor ? (
          <WaitNote id="give-swipe-note" to={!hasWords ? () => document.getElementById("give-words") : payeeField}>
            {waitingFor}
          </WaitNote>
        ) : null}
        {/* The confirmation of "Me" (docs/phone.md): no hand, held, since a signed answer cannot be called back. */}
        <ActButton hold variant="amber" data-testid={TID.give.swipe} disabled={!canSwipe} aria-busy={busy} {...(waitingFor ? { "aria-describedby": "give-swipe-note" } : {})} onClick={() => void send()}>
          {busy ? t("give.swipe.busy") : t("give.swipe")}
        </ActButton>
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
          {answeredBefore ? (
            <div className="ah-note flex flex-col gap-2" role="status" data-value="answered-before">
              <p className="m-0">{t("give.again")}</p>
              <a href="/my/given" className="ah-quiet ah-quiet--compact self-start">
                {t("give.again.go")}
              </a>
            </div>
          ) : null}
          {/* Whether this hand leaves the giver a Down, said before a word is written. What the
              hand itself rules out (no chat, no reply key, a reward outside the measure) and an answer
              by a one-time key, which is wiped and so could never put a 👎, stand in the calm view;
              what is the network's or the weight's is the lens's. */}
          <div className="empty:hidden" data-testid={TID.give.down} data-value={downSaid}>
            {downSaid && CALM_DOWN.has(downSaid) ? (
              <p className="ah-label m-0">{t(`give.down.${downSaid}`, { symbol: measureSymbol(measure) })}</p>
            ) : downSaid ? (
              <Proof>
                <p className="ah-label m-0">{t(`give.down.${downSaid}`, { symbol: measureSymbol(measure) })}</p>
              </Proof>
            ) : null}
          </div>
          {/* The giver's own words, typed as one thing as a Hand's are on /raise (raise/parts.tsx,
              Poster): the first line goes at once with the Give, the details under it wait for the
              asker's reply. One line under the block says both, so no hint stands between the two. */}
          <Poster
            title={text}
            details={gist}
            onTitle={(next) => {
              if (next && !begun.current) tally("answer-begun");
              begun.current ||= next !== "";
              setText(next);
            }}
            onDetails={setGist}
            titleMax={MAX_HOOK}
            detailsMax={MAX_WORDS}
            titleOver={false}
            detailsOver={false}
            fields={{
              head: { id: "give-words", testId: TID.give.words, describedBy: "give-words-hint give-words-count", placeholder: "give.hook.placeholder" },
              body: { id: "give-gist", testId: TID.give.gist, describedBy: "give-words-hint give-gist-count", placeholder: "give.gist.placeholder", label: "give.gist.label" },
            }}
          />
          <p className="ah-label m-0 flex flex-wrap justify-between gap-x-4 gap-y-1">
            {/* One line under the block: what goes now and what waits. A hand with no reward says that first: a giver must not write expecting money.
                An answer passed on by hand goes whole, so nothing is promised of its parts. */}
            <span id="give-words-hint">{inTwo ? t(noReward ? "give.words.line.noReward" : "give.words.line") : noReward ? t("give.words.noReward") : null}</span>
            {/* The calm view counts only near the limit; the lens always counts (as on /raise). */}
            <span id="give-words-count" className="ah-meta" hidden={!lens && typedCount < MAX_HOOK * 0.8}>
              {t("give.words.count", { n: typedCount, max: MAX_HOOK })}
            </span>
            <span id="give-gist-count" className="ah-meta" hidden={!lens && Array.from(gist).length < MAX_WORDS * 0.8}>
              {t("give.words.count", { n: Array.from(gist).length, max: MAX_WORDS })}
            </span>
          </p>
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
              {...(opened.signedShakes.length > 0 ? { passer: opened.signedShakes[opened.signedShakes.length - 1]!.shake.payee } : {})}
              onChange={(picked) => setPayeeChoice(typeof picked === "object" ? picked : undefined)}
            />
          </div>
          {/* What the answer says, field by field: exact data, so the lens's, one press away at
              the end of this section. The calm view has said the two things a person agrees to
              already: what they stand to get, under their words, and where it lands, above. */}
          <Disclose label={t("give.agree.title")}>
            <div className="w-full" data-testid={TID.give.agree}>
              {decimals !== undefined ? <AgreeCard opened={opened} payeeChoice={payeeChoice} waitingFor={payeeWaiting} claim={claim} decimals={decimals} listed={listed} noReward={noReward} lang={lang} /> : null}
            </div>
          </Disclose>
        </Section>
      </Sectioned>

      {connecting ? <ConnectSheet onClose={() => setConnecting(false)} /> : null}
    </SectionedScreen>
  );
}

/**
 * Whether this hand leaves the giver a Down (signed-reply.ts `downChanceOf`), with the token
 * Signals counts in on the chain now, which the giver is told the reward is not in. The raiser's
 * record and the measure are read once; until the record answers, or where it cannot, it is not a
 * reason, and until the measure does, or where it cannot, nothing that rests on it is said.
 */
/** The reasons a giver reads before writing with no lens: the hand's own, and the one-time key's. */
const CALM_DOWN = new Set(["inbox", "key", "token", "oneTime"]);

function useDownChance(opened: OpenedAddress, inbox: Hex | undefined, reply: Address | undefined, reward: bigint | undefined, decimals: number | undefined): { chance: DownChance | undefined; measure: Address | undefined } {
  const [history, setHistory] = useState<boolean>();
  const signals = config.signals;
  const measure = useMeasure(signals?.address, opened.domain.chainId);
  const raiser = opened.hand.raiser;
  useEffect(() => {
    if (!signals) return;
    let live = true;
    void raiserHistory(clientOf(opened.domain.chainId), signals.address, raiser).then((found) => live && setHistory(found));
    return () => {
      live = false;
    };
  }, [signals?.address, raiser, opened.domain.chainId]);
  return { chance: downChanceOf({ signals, inbox, reply, measure, token: opened.hand.token, reward, decimals, history }), measure };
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
const STEP_WORDS: Record<AnswerStep, string> = { confirm: "give.check.confirm", here: "give.check.here", core: "give.check.core", write: "give.check.write" };

/** The answer's steps, in the kit's one list; `asking`: the account's own window is open to confirm it. */
function Progress({ step, asking }: { step: AnswerStep; asking: boolean }) {
  return (
    <StepList
      items={STEPS.map((name) => ({ key: name, label: t(STEP_WORDS[name]), ...(name === "confirm" ? { why: t("give.why.confirm") } : {}) }))}
      at={STEPS.indexOf(step)}
      asking={asking}
      label={t("give.working")}
      data-testid={TID.give.checking}
      data-value={step}
    />
  );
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

function Done({ phase, opened, inbox, card }: { phase: Answered; opened: OpenedAddress; inbox: Hex | undefined; card: (note: ReactNode, thankedYou: boolean | undefined) => ReactNode }) {
  const { result } = phase;
  const entry = useEntry(phase.entryKey);
  const delivery = deliveryState(inbox, relayCount(), entry);
  // The code opens under its words on a press, drawn in and brought into view (ui/open-one.ts).
  const qr = useOpenOne("give-qr", { local: true });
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
      <CopyRow value={result.address} casting="never" shareText={shareText(phase.words, result.address)} />
      <Proof>
        <p className="ah-label ah-label--dim m-0">{t("give.answer.copyHint")}</p>
      </Proof>
      <div className="flex flex-wrap gap-3">
        <QuietButton ref={qr.headRef} compact variant="text" discloses data-testid={TID.give.qr} aria-expanded={qr.open} aria-controls={qr.open ? qr.id : undefined} onClick={qr.toggle}>
          {t("common.word.showQr")}
        </QuietButton>
      </div>
      {qr.open ? <Qr id={qr.id} value={result.digits} /> : null}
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

  // Read down into the conversation, the Hand stays a press away (docs/phone.md), as on the asker's page.
  const pin = usePinned();
  const said = readDescription(opened);

  return (
    <div className="flex flex-col gap-7" data-signer={give.signer} data-payee={give.payee}>
      {pin.pinned && said.status === "attached" ? (
        <SectionStrip pinned label={t("give.nav.hand")} sections={[{ id: "hand", label: t("give.nav.hand"), value: said.title }]} current={undefined} onMove={pin.back} testId={TID.give.pinned} />
      ) : null}
      <div ref={pin.ref}>{card(note, thanked)}</div>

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

      {/* The conversation: the answer is its first message, and says itself where it has got to. */}
      <AnswerThread chatKey={phase.chatKey} inbox={inbox} hand={hand} testId={TID.give.thread} answerNote={delivered} />
      <KeepAnswer />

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
