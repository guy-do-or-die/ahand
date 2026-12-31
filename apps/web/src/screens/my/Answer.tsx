import type { HandRef } from "@ahand/deliver";
import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { isAddressEqual, type Address, type Hex } from "viem";

import { useHand } from "../../chain";
import { config, LIST_SHAKERS } from "../../config";
import { navigate } from "../../router";
import { loadPrefs, setPref, type InboxRecord } from "../../store/db";
import { rememberText } from "../../store/memory";
import { TID } from "../../testids";
import { t } from "../../i18n";
import { Addr, Chat, ChatBox, Mark, type ChatLine, Proof, QuietButton, RouteProofs, SwipeButton, count, minute, money, percent, routeHandsOf, shortAddress, useLang, useLens, type RouteHand, Loading, day, Chevron } from "../../ui";
import { handPath } from "../../chain/paths";
import { conversation, msOf, type OwnLine } from "../give/conversation";
import { relayCount, retryNow, useNotesTo, useOutboxListed } from "../give/deliver";
import { awaitsDelivery } from "../give/flow";
import { useHeard, useHeardLocked, useHeardReady } from "../give/heard";
import { signedReplyFor } from "../give/signed-reply";
import { useMeasure } from "../../shell/funds";
import { writtenAt } from "./answers";
import { useThanksOnWay, type AnswerRead, type ThankOnWay } from "./hooks";
import { reply, signerOf, threadKey } from "./inbox";
import { predictSplit } from "./logic";
import { TipsMark, tippedHere } from "./tips";
import { replyDownSaidBy, replyDownShown } from "./reply-down";
import { Section } from "./parts";

/**
 * One message that reached this Hand's inbox. An answer only after Core's
 * `checkGive` said yes: then the giver's words (labelled as theirs), the route as people, who
 * would get what, "Thank", and a reply box. Anything Core or the link refused is listed with
 * its plain reason.
 */
export function AnswerCard(props: {
  read: AnswerRead;
  handKey: string;
  ref_: HandRef;
  reward: bigint;
  /** The Hand's token, once Core has been read: a reply is signed only for a Hand in Signals' measure. */
  token?: Address;
  /** The Hand's dataHash in Core, which a signed reply names. */
  dataHash?: Hex;
  /** The Hand's reply secret, given only when the Hand names it (`reply.a1`): it signs the replies. */
  replySecret?: Hex;
  /** The raise is in the chain's safe block: only then is a reply signed. */
  settled?: boolean;
  /** Undefined until the token's own answer is read; no amount is written before then. */
  decimals: number | undefined;
  /** The token is one the build lists: only then are amounts dollars. */
  listed: boolean;
  open: boolean;
  /** When the Hand was thanked, on the answer it was thanked for among several. */
  thankedAt?: number;
  /** The Hand's inbox secret, to reply from; none while locked. */
  inboxSecret?: Hex;
  /** The lock is opening by itself: what is sealed is about to open, so the card does not call it locked. */
  opening?: boolean;
  /**
   * Among several answers this one is not the one opened: it stands as one row, its first line
   * and when it came, and a press opens it (`onOpen`). The page reads the answers by their first
   * lines before any of them is opened (HandPage.tsx). A lone answer is open unpressed, and using
   * anything in it is `onOpen` too.
   */
  shut?: boolean;
  onOpen?: () => void;
}) {
  const { read, reward, decimals, listed, open } = props;
  const lang = useLang();
  const lens = useLens();
  const judged = read.judged;
  const firstSeen = minute(Math.floor(read.record.firstSeen / 1000), lang);
  // Who signed the Give: Core's answer names it; until then (a kept answer asked again) the link does.
  const judgedSigner = judged?.verdict === "answer" ? judged.opened.signedGive?.give.signer : undefined;
  const giver = useSigner(read.record.giveLink, judgedSigner);
  // The reply being typed is the card's: while it holds words, sending them is the next thing to
  // do, and the action under the conversation steps aside for the field's own button.
  const [draft, setDraft] = useDraft(`${props.handKey}:${read.record.id}`);
  const drafting = draft.trim() !== "";
  // Two different answers in one conversation: the person compares the address first (`Twin`).
  const [compared, setCompared] = useState(false);
  const signedReplyAt = { giver, token: props.token, reward: props.token ? reward : undefined, decimals, dataHash: props.dataHash, settled: props.settled === true, replySecret: props.replySecret };

  // Pressed as a row, the answer opens where its row stood: the one open above shuts in the same
  // moment, and the page under the press would otherwise move by all of its height. The row that
  // had the focus is gone, so the opened answer takes it, named by the words that were pressed.
  const card = useRef<HTMLElement>(null);
  const pressedAt = useRef<number>(undefined);
  useLayoutEffect(() => {
    const at = pressedAt.current;
    pressedAt.current = undefined;
    if (props.shut || at === undefined || !card.current) return;
    window.scrollBy(0, card.current.getBoundingClientRect().top - at);
    card.current.focus({ preventScroll: true });
  }, [props.shut]);
  const press = () => {
    pressedAt.current = card.current?.getBoundingClientRect().top;
    props.onOpen?.();
  };

  // What it got already, said on its row and over the button that would send more: the Hand's thank, and the tips sent from here.
  const tipped = tippedHere(read.record);
  const got = [
    props.thankedAt ? (
      <span key="thanked" data-testid={TID.my.answerThanked}>
        {t("common.state.thanked", { date: day(props.thankedAt, lang) })}
      </span>
    ) : null,
    tipped > 0n && decimals !== undefined ? <TipsMark key="tips" amount={money(tipped, decimals, lang, { listed })} value={tipped} /> : null,
  ].filter((mark) => mark !== null);

  const kept = (!judged || judged.verdict === "offline") && read.record.accepted === true;
  if (props.shut && (kept || judged?.verdict === "answer")) {
    return (
      <article ref={card} className="ah-answer ah-answer--shut" data-shut="" {...(kept ? { "data-testid": TID.my.answerKept, "data-value": read.record.id } : { "data-testid": TID.my.answer, "data-value": judged!.verdict === "answer" ? judged!.giveHash : "" })}>
        <ShutRow record={read.record} handKey={props.handKey} ref_={props.ref_} got={got} onOpen={press} />
      </article>
    );
  }

  if (kept) {
    // Core said yes to this Give on an earlier visit and is being asked again. The conversation
    // that belongs to it is the device's and is shown meanwhile; nothing is offered to act on
    // (no "Thank", no split) until Core has answered for now.
    return (
      <article ref={card} tabIndex={-1} aria-label={read.record.words} className="ah-answer flex flex-col gap-4 outline-none" data-testid={TID.my.answerKept} data-value={read.record.id} onFocus={props.onOpen} aria-busy={judged ? undefined : "true"}>
        <Thread handKey={props.handKey} ref_={props.ref_} secret={props.inboxSecret} peer={read.record.replyTo as Hex | undefined} first={read.record.words} began={writtenAt(read.record)} kept={read.record.sent} sealed={Boolean(read.record.sealed)} opening={props.opening === true} signedReplyAt={signedReplyAt} text={draft} setText={setDraft} />
        <Loading>{t("my.answers.checking")}</Loading>
        {judged ? <p className="ah-label ah-label--dim m-0">{t("common.time.offline")}</p> : null}
      </article>
    );
  }

  if (!judged || judged.verdict === "offline") {
    // Not judged yet: still asking Core, or the network did not answer (asked again when it does).
    return (
      <article className="ah-answer flex flex-col gap-2" aria-busy={judged ? undefined : "true"}>
        <Loading>{t("my.answers.checking")}</Loading>
        {judged ? <p className="ah-label ah-label--dim m-0">{t("common.time.offline")}</p> : null}
      </article>
    );
  }

  if (judged.verdict === "refused") {
    return (
      <article className="ah-answer flex flex-col gap-2" data-testid={TID.my.answerRefused} data-value={judged.messageId}>
        <p className="ah-meta m-0">{t("my.refused.title")}</p>
        <p className="m-0 font-semibold">{t(judged.messageId)}</p>
        {read.record.words ? (
          <p className="ah-label ah-label--dim m-0">
            {t("my.answer.words")}: {t("my.answer.quoted", { words: read.record.words })}
          </p>
        ) : null}
        <Proof>
          <p className="ah-meta ah-meta--dim m-0">{t("my.lens.firstSeen", { time: firstSeen })}</p>
        </Proof>
      </article>
    );
  }

  const { opened } = judged;
  const give = opened.signedGive!.give;
  const rows = predictSplit(reward, opened.signedShakes, give);
  const hands: RouteHand[] = routeHandsOf(opened, { giver: "signer", lists: LIST_SHAKERS });
  const helps = rows[rows.length - 1]!.amount;
  const passed = reward - helps;
  const sum = (amount: bigint) => (decimals === undefined ? "…" : money(amount, decimals, lang, { listed }));
  const gets = reward === 0n ? t("my.answer.gets.none") : passed === 0n ? t("my.answer.gets.all", { amount: sum(helps) }) : t("my.answer.gets.split", { helper: sum(helps), passed: sum(passed) });
  const thank = () => {
    rememberText(read.record.giveLink, "handover");
    navigate("/thank");
  };
  // A tip, from the raiser's own money beside the reward, where AHandTip stands over this Core.
  const tippable = config.tip !== null && config.cores.canonical !== null && isAddressEqual(opened.head.core, config.cores.canonical);
  const tip = () => {
    rememberText(read.record.giveLink, "handover");
    navigate("/tip");
  };

  return (
    <article ref={card} tabIndex={-1} aria-label={read.record.words} className="ah-answer flex flex-col gap-4 outline-none" data-testid={TID.my.answer} data-value={judged.giveHash} onFocus={props.onOpen}>
      {/* The answer is the conversation's first message: the giver's words, then the thread. */}
      {read.record.words || read.record.sealed ? null : <p className="ah-label ah-label--dim m-0">{t("my.answer.noWords")}</p>}
      <Thread handKey={props.handKey} ref_={props.ref_} secret={props.inboxSecret} peer={read.record.replyTo as Hex | undefined} first={read.record.words} began={writtenAt(read.record)} kept={read.record.sent} sealed={Boolean(read.record.sealed)} opening={props.opening === true} signedReplyAt={signedReplyAt} text={draft} setText={setDraft} />

      {got.length > 0 ? <p className="m-0 flex flex-wrap gap-x-3 font-semibold">{got}</p> : null}

      {/* The conversation ends with its field, and what closes the Hand stands apart from it: twice
          the card's step, so the field and the button under it are not read as one form. */}
      {read.twin && !compared && (open || tippable) ? (
        <Twin payee={give.payee} gets={open ? gets : undefined} onOk={() => setCompared(true)} />
      ) : open ? (
        <div className="mt-4 flex flex-col gap-3">
          <SwipeButton gesture="thank" variant="amber" aside={drafting} className="w-full" data-testid={TID.my.answerThank} onClick={thank}>
            {t("my.answer.thank")}
          </SwipeButton>
          {/* Who gets what, in one quiet sentence under the action: the whole split stands on /thank, where the button leads. */}
          <p className="ah-label ah-label--dim m-0">{gets}</p>
          {judged.needsSetup ? <p className="ah-label ah-label--dim m-0">{t("my.answer.setup")}</p> : null}
          {/* Paying an answer that helped in part, and waiting on: quiet, under the one action the card has. */}
          {tippable ? (
            <QuietButton variant="text" className="self-start" data-testid={TID.my.answerTipOpen} onClick={tip}>
              {t("my.answer.tipOpen")}
            </QuietButton>
          ) : null}
        </div>
      ) : tippable ? (
        // Closed: nothing is left to thank, and a tip is the card's one action.
        <div className="mt-4 flex flex-col gap-3">
          <SwipeButton gesture="tip" aside={drafting} className="w-full" data-testid={TID.my.answerTip} onClick={tip}>
            {t("my.answer.tip")}
          </SwipeButton>
          <p className="ah-label ah-label--dim m-0">{t("my.answer.tipWhy")}</p>
        </div>
      ) : (
        <p className="ah-label m-0">{t("my.answer.closed")}</p>
      )}

      {/* The route, Core's verdict and the answer's own figures are proof: the lens's. */}
      <Proof>
        <div className="flex flex-col gap-3">
          <RouteProofs hands={hands} route={{ chainId: opened.head.chainId, core: opened.head.core, hand: opened.hand, signedShakes: opened.signedShakes, signedGive: opened.signedGive, reward, decimals }} />
          <dl className="m-0 flex flex-col gap-1">
            {rows.map((row, index) => (
              <div key={index} className="flex items-baseline justify-between gap-3 py-1">
                <dt className="ah-meta min-w-0">
                  {row.role === "giver" ? t("my.answer.giver") : t("my.answer.shaker")}
                  {row.payee ? <Addr address={row.payee} className="ml-2" /> : null}
                </dt>
                <dd className="ah-meta ah-meta--exact m-0 shrink-0">
                  {sum(row.amount)} · {percent(row.bps, lang)}
                </dd>
              </div>
            ))}
          </dl>
          <p className="ah-meta ah-meta--dim m-0">{t("my.lens.split")}</p>
          <div className="flex flex-wrap items-center gap-2">
            <Mark kind="chain" source={<span className="ah-meta ah-meta--exact">{t("my.lens.coreOk", { block: count(judged.block) })}</span>} />
            <span className="ah-meta ah-meta--exact">{t("my.lens.giveHash", { hash: `${judged.giveHash.slice(0, 10)}…${judged.giveHash.slice(-6)}` })}</span>
          </div>
          <p className="ah-meta ah-meta--dim m-0">{t("my.lens.firstSeen", { time: firstSeen })}</p>
        </div>
      </Proof>
    </article>
  );
}

/** In place of what pays an answer that is not alone in its conversation: somebody else may have sent it with the helper's key, or be paid for passing it on, so the address and the split stand in sight and are compared first. */
function Twin({ payee, gets, onOk }: { payee: Address; gets: string | undefined; onOk: () => void }) {
  return (
    <div className="mt-4 flex flex-col items-start gap-3" data-testid={TID.my.answerTwin} data-value={payee}>
      <p className="m-0 font-semibold">{t("my.answer.twin")}</p>
      <Addr address={payee} grouped />
      {gets ? <p className="m-0">{gets}</p> : null}
      <QuietButton data-testid={TID.my.answerTwinOk} onClick={onOk}>
        {t("my.answer.twinOk")}
      </QuietButton>
    </div>
  );
}

/**
 * An answer that is not the one opened, as the same row it has in the giver's own list
 * (give/Mine.tsx, design/talk.css `.ah-hand-row`): the words said, then where it stands. How many
 * messages the helper wrote after them, and whether the last reply is still not delivered, are said
 * here, since the conversation that shows them is shut: the details a reply asked for come as such a message.
 */
function ShutRow({ record, handKey, ref_, got, onOpen }: { record: InboxRecord; handKey: string; ref_: HandRef; got: ReactNode; onOpen: () => void }) {
  const lang = useLang();
  const peer = record.replyTo as Hex | undefined;
  const heard = useHeard(peer ? threadKey(handKey, peer) : undefined);
  const last = useNotesTo(peer, ref_).at(-1);
  // The words are the helper's own first line. With none to show, the row says why, as the open card does.
  const words = record.words ?? (record.sealed ? t("my.reply.locked", { n: 1 }) : t("my.answer.noWords"));
  return (
    <button type="button" className="ah-hand-row" aria-expanded={false} data-testid={TID.my.answerRow} onClick={onOpen}>
      <span className="ah-hand-row__title ah-hand-row__title--words">{words}</span>
      <span className="ah-hand-row__state">
        {heard.length > 0 ? (
          <span data-new="" data-testid={TID.my.answerMessages} data-value={heard.length}>
            {t("my.mine.replies", { n: heard.length })}
          </span>
        ) : null}
        {last && last.tries > 0 && awaitsDelivery(peer, relayCount(), last) ? <span>{t("my.mine.notYet")}</span> : null}
        {got}
        <span>{minute(Math.floor(writtenAt(record) / 1000), lang)}</span>
      </span>
      {/* It opens here, in its place: the ⌄ every part that opens in place carries. */}
      <Chevron dir="down" className="ah-hand-row__go" />
    </button>
  );
}

/**
 * The conversation under an answer (ui/Chat.tsx): the giver's words as its first message, the
 * giver's notes as the device keeps them (give/heard.ts), and the raiser's own replies from the
 * outbox. Its order and marks are give/conversation.ts's, the same as on the giver's side. All of
 * it is read from the device, where it is sealed for the account that raised the Hand
 * (store/db.ts): with that account in and its keys confirmed it is shown; without, the device
 * holds ciphertext and the page says only how many messages it keeps. The raiser writes from the
 * Hand's inbox key, so the field stands only once the Hand is unlocked and the answer named where
 * to write.
 */
function Thread({
  handKey,
  ref_,
  secret,
  peer,
  first,
  began,
  kept,
  sealed,
  opening,
  signedReplyAt,
  text,
  setText,
}: {
  handKey: string;
  ref_: HandRef;
  secret: Hex | undefined;
  peer: Hex | undefined;
  first: string | undefined;
  /** Where the answer stands in time (ms, `writtenAt`): the conversation starts there. */
  began: number;
  /** Replies an earlier build kept with the answer's record. */
  kept: { text: string; at: number }[] | undefined;
  /** The answer's words are sealed for an account that is not in. */
  sealed: boolean;
  /** The lock is opening by itself (parts.tsx `useOpensItself`). */
  opening: boolean;
  /** What a signed reply names (the Give's signer, the Hand's reward and dataHash in Core now), what it is signed with, and whether it may be yet; the token's decimals say whether it leaves a Down. */
  signedReplyAt: { giver: Address | undefined; token: Address | undefined; reward: bigint | undefined; decimals: number | undefined; dataHash: Hex | undefined; settled: boolean; replySecret: Hex | undefined };
  /** The reply being typed, held by the card (`useDraft`). */
  text: string;
  setText: Dispatch<SetStateAction<string>>;
}) {
  const thread = peer ? threadKey(handKey, peer) : undefined;
  const heard = useHeard(thread);
  const notes = useNotesTo(peer, ref_);
  // Drawn once both sides are read from the device, so the conversation appears whole and not
  // the answer first and the rest a moment later.
  const outboxListed = useOutboxListed();
  const ready = useHeardReady(thread) && outboxListed;
  const relays = relayCount();
  const own: OwnLine[] = [
    ...(kept ?? []).map((line, index) => ({ id: `kept-${index}`, text: line.text, ms: line.at * 1000, waiting: false })),
    ...notes.filter((entry) => entry.envelope.text !== undefined).map((entry) => ({ id: entry.key, text: entry.envelope.text!, ms: msOf(entry), waiting: awaitsDelivery(peer, relays, entry) })),
  ];
  // What the device keeps of this conversation and cannot open: it is sealed for the account that
  // raised the Hand, and that account has not confirmed its keys here. Said as a number, never shown.
  const lockedHeard = useHeardLocked(thread);
  const locked = (sealed ? 1 : 0) + lockedHeard + notes.filter((entry) => entry.envelope.text === undefined).length;
  const lines: ChatLine[] = [
    ...(first ? [{ id: "answer", mine: false, text: first, at: Math.floor(began / 1000) }] : []),
    ...conversation(own, heard, began),
  ];
  const last = notes[notes.length - 1];
  const waiting = last ? awaitsDelivery(peer, relays, last) : false;
  // A reply to this giver is signed (give/signed-reply.ts) where Signals stands on this network and
  // the Hand is in its measure. The raiser is told so over the field before the first such reply on
  // this device, and only while nothing has been replied to this giver: once it goes, the line goes.
  // It is told on any reward, even one whose 1 % is nothing now: the giver may price its Down by the
  // Hand's whole reward (Signals' `byWhole`), and a reward added to after the reply raises that. The
  // measure is the one Signals counts in on the chain now: until it is read, or where it cannot be,
  // the raiser is told nothing (reply-down.ts). The device records it as said only after a reply that
  // went under it.
  const signals = config.signals;
  const measure = useMeasure(signals?.address, ref_.chainId);
  const said = useSignedReplySaid();
  const [replied, setReplied] = useState(false);
  const downShown = replyDownShown({
    field: Boolean(secret && peer),
    signals: Boolean(signals),
    measure,
    replySecret: Boolean(signedReplyAt.replySecret),
    token: signedReplyAt.token,
    reward: signedReplyAt.reward,
    said,
    replied,
    notes: notes.length,
  });
  const send = () => {
    const words = text.trim();
    if (!words || !secret || !peer) return;
    const shown = downShown;
    // The field is free at once: the reply stands in the conversation from the moment it is
    // written down, with its mark, and is tried again by itself until it is delivered.
    setText("");
    const handId = BigInt(ref_.handId);
    const { replySecret, ...at } = signedReplyAt;
    (replySecret ? signedReplyFor(replySecret, { signals, measure, chainId: ref_.chainId, handId, ...at }) : Promise.resolve(undefined))
      .catch(() => undefined) // a signed reply that could not be made leaves the reply as it was
      .then(async (signedReply) => {
        await reply(ref_, secret, peer, words, signedReply);
        if (signedReply) setReplied(true);
        if (replyDownSaidBy(shown, Boolean(signedReply))) await setPref("signedReplySaid", true).catch(() => undefined);
      })
      .catch(() => setText((now) => now || words)); // not written down: the words go back
  };
  return (
    <div className="flex flex-col gap-3">
      {ready && locked > 0 && !opening ? (
        <p className="ah-label ah-label--dim m-0" data-testid={TID.my.threadLocked} data-value={locked}>
          {t("my.reply.locked", { n: locked })}
        </p>
      ) : null}
      {ready && lines.length > 0 ? <Chat lines={lines} label={t("my.reply.thread")} their={t("my.reply.them")} peer="giver" testId={TID.my.thread} /> : null}
      {downShown ? (
        <p className="ah-label m-0" data-testid={TID.my.replyDown}>
          {t("my.reply.down")}
        </p>
      ) : null}
      {/* A reply is the raiser's own words. Enter sends it. */}
      {secret && peer ? <ChatBox value={text} onChange={setText} onSend={send} label={t("my.reply.label")} maxLength={2000} inputTestId={TID.my.replyInput} sendTestId={TID.my.replySend} /> : null}
      {/* A reply's mark says where it has got to. Only one that was tried and is still not delivered
          is said in words, with the way to try now; how many relays took the last one is the lens's. */}
      {last && waiting && last.tries > 0 ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="ah-label ah-label--dim m-0">{t("my.mine.waiting")}</p>
          <QuietButton compact variant="text" onClick={() => void retryNow()}>
            {t("give.retry")}
          </QuietButton>
        </div>
      ) : null}
      <span className="ah-label ah-label--dim empty:hidden" role="status" data-testid={TID.my.replyState} data-value={!last ? "idle" : waiting ? "waiting" : "sent"}>
        {secret && last && !waiting ? <Proof>{t("my.reply.sent", { acks: last.acks, of: last.of })}</Proof> : null}
      </span>
    </div>
  );
}

/**
 * Words typed to a giver and not sent yet, in this tab's memory and nowhere else: a press that
 * leads away (to /thank, say) and the way back find them where they stood. A reload forgets them.
 */
const drafts = new Map<string, string>();

function useDraft(key: string): [string, Dispatch<SetStateAction<string>>] {
  const [text, setText] = useState(() => drafts.get(key) ?? "");
  useEffect(() => {
    if (text) drafts.set(key, text);
    else drafts.delete(key);
  }, [key, text]);
  return [text, setText];
}

/** The Give's signer: Core's answer when it has one, else read from the kept link. */
function useSigner(giveLink: string, known: Address | undefined): Address | undefined {
  const [read, setRead] = useState<Address>();
  useEffect(() => {
    if (known) return;
    let live = true;
    void signerOf(giveLink).then((signer) => live && setRead(signer));
    return () => {
      live = false;
    };
  }, [giveLink, known]);
  return known ?? read;
}

/**
 * Whether the raiser has been told what a reply gives the giver: read once when the page opens,
 * so the line stays where it stood for this visit and is not drawn again on later ones.
 */
function useSignedReplySaid(): boolean | undefined {
  const [said, setSaid] = useState<boolean>();
  useEffect(() => {
    let live = true;
    void loadPrefs()
      .then((prefs) => live && setSaid(prefs.signedReplySaid === true))
      .catch(() => live && setSaid(false));
    return () => {
      live = false;
    };
  }, []);
  return said;
}

/**
 * Thanks on their way: every inbox record that keeps a thank's intent, so a thank
 * sent from this device is not forgotten after a reload. Each one reads its Hand: once the Hand is
 * thanked, it says so. Sending, and following the thank to its end, is /thank's.
 */
export function ThanksOnWay() {
  const records = useThanksOnWay();
  if (records.status !== "ok" || records.value.length === 0) return null;
  return (
    <Section rule label={t("my.onWay.title")}>
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {records.value.map((record) => (
          <OnWay key={record.id} record={record} />
        ))}
      </ul>
    </Section>
  );
}

function OnWay({ record }: { record: InboxRecord & { thank: ThankOnWay } }) {
  const lens = useLens();
  const [chain, core, id] = record.hand.split(":");
  const chainId = Number(chain);
  const handId = id && /^[0-9]+$/.test(id) ? BigInt(id) : undefined;
  const read = useHand(core as Hex | undefined, handId, chainId);
  const thanked = read.data?.state === "thanked";
  const { kind, hash, chainId: on } = record.thank;
  return (
    <li className="flex flex-col gap-2 border-b border-[var(--ink-a10)] pb-3" data-testid={TID.my.thankOnWay} data-value={record.id} data-state={thanked ? "thanked" : "on-way"}>
      <p className="m-0 font-semibold">{thanked ? t("my.onWay.thanked", { id: id ?? "" }) : t("my.onWay.item", { id: id ?? "" })}</p>
      {lens ? <span className="ah-meta ah-meta--exact break-all">{t("my.lens.onWay", { kind: kind ?? "?", chain: String(on ?? chainId), hash: hash ?? "—" })}</span> : null}
      {core && id ? (
        <a href={handPath({ chainId, core, handId: id })} className="ah-quiet ah-quiet--compact self-start">
          {t("my.openHand")}
        </a>
      ) : null}
    </li>
  );
}
