import { publicKeyOf, type HandRef, type Hex } from "@ahand/deliver";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { useHand } from "../../chain";
import { config } from "../../config";
import { deviceClock } from "../../store/db";
import { t } from "../../i18n";
import { TID } from "../../testids";
import { Chat, ChatBox, Proof, QuietButton } from "../../ui";
import { conversation, msOf, type HeardLine } from "./conversation";
import { relayCount, sendToInbox, useReplies, useRepliesReady, useThreadSent } from "./deliver";
import { awaitsDelivery, MAX_WORDS, replyTarget, wordsOf } from "./flow";
import { keepHeld, signedReplyFileOf, useHeld, useSignedReplyState } from "./signed-reply";

/**
 * The giver's conversation with the raiser (ui/Chat.tsx): the giver's own words and notes, read
 * from the outbox (each keeps the Give's chat key), and the raiser's replies over that chat key,
 * kept on the device as they arrive. The answer is its first message. Shown on /give once the
 * answer is written, and on /my for every answer this device sent, so it survives a reload and a
 * closed tab. Its order and marks are conversation.ts's.
 */
export function AnswerThread(props: {
  /** The Give's chat key (the outbox entry's), or undefined when nothing was written down. */
  chatKey: Hex | undefined;
  /** The Hand's inbox key, the only sender whose messages are the raiser's. */
  inbox: Hex | undefined;
  hand: HandRef;
  /** The list's test id: `give-thread` on /give, `my-given-thread` on /my. */
  testId: string;
  /** What stands under the answer itself once it is on its way, for what its mark cannot say. */
  answerNote?: ReactNode;
}) {
  const { chatKey, inbox, hand } = props;
  const sent = useThreadSent(chatKey);
  const thread = chatKey ? publicKeyOf(chatKey).toLowerCase() : undefined;
  const held = useHeld(thread);
  // A guarded Hand's asker writes from its reveal key R once the mod has revealed the answer.
  const reveal = held?.reveal as Hex | undefined;
  const replies = useReplies(chatKey, inbox, hand, reveal);
  // Drawn once both sides are read from the device, so the conversation appears whole.
  const ready = useRepliesReady(chatKey);
  const [draft, setDraft] = useState("");
  // On a guarded Hand the helper writes to R, and only after the asker wrote first: before the
  // reveal anything sent to R would reach the asker unpaid, and N (the mod) reads no notes.
  const to = replyTarget(inbox, reveal, replies.length);

  if (!inbox || relayCount() === 0) {
    return <p className="ah-label ah-label--dim m-0">{t("give.thread.noInbox")}</p>;
  }

  const give = sent.find((entry) => entry.envelope.kind === "give");
  const lines = conversation(
    sent
      .filter((entry) => entry.envelope.text)
      .map((entry) => {
        const waiting = awaitsDelivery(inbox, relayCount(), entry);
        // What a mark cannot say stands under the answer itself (how many relays took it: the lens's).
        const note = entry.envelope.kind === "give" && !waiting ? props.answerNote : undefined;
        return { id: entry.key, text: entry.envelope.text!, ms: msOf(entry), waiting, ...(note ? { note } : {}) };
      }),
    replies,
    give ? msOf(give) : undefined,
  );

  function answer() {
    const words = wordsOf(draft);
    if (!words || !chatKey || !to) return;
    // The field is free at once: the message stands in the conversation from the moment it is
    // written down, and what is typed next is not cleared when this one is taken.
    setDraft("");
    // Answers go to the key the raiser writes from: the Hand's inbox, or a guarded Hand's R.
    sendToInbox(to, { v: 1, kind: "note", hand, text: words }, chatKey).catch(() => setDraft((now) => now || words)); // not written down: the words go back
  }

  // An answer sent without words has no message to stand under: its state is then a line of its own.
  const wordless = sent.some((entry) => entry.envelope.kind === "give" && !entry.envelope.text);

  return (
    <div className="flex flex-col gap-4">
      {wordless && props.answerNote ? <p className="ah-label m-0">{props.answerNote}</p> : null}
      <Chat lines={ready ? lines : []} label={t("give.thread.title")} their={t("give.thread.raiser")} peer="raiser" testId={props.testId} replies={replies.length} />
      {ready && replies.length === 0 ? <p className="ah-label ah-label--dim m-0">{t("give.thread.empty")}</p> : null}
      {held && chatKey ? <Gist held={held} chatKey={chatKey} inbox={inbox} hand={hand} replies={replies} /> : null}
      {/* A reply is the giver's own words. Enter sends it. */}
      {chatKey && to ? <ChatBox value={draft} onChange={setDraft} onSend={answer} label={t("give.thread.reply")} maxLength={MAX_WORDS} inputTestId={TID.give.replyInput} sendTestId={TID.give.replySend} /> : null}
    </div>
  );
}

/**
 * The gist the giver held back, under the conversation. It waits for the asker's reply and goes
 * by itself once a signed reply checks (signed-reply.ts): the giver chose to send it when writing.
 * A reply without a signature, or with one that does not check, leaves it waiting with one quiet button:
 * sending it then is the giver's own choice. Why, and the signed reply itself (with the way to save
 * it as a file), are the lens's: the calm view shows the gist and nothing about signed replies.
 */
function Gist({ held, chatKey, inbox, hand, replies }: { held: NonNullable<ReturnType<typeof useHeld>>; chatKey: Hex; inbox: Hex; hand: HandRef; replies: readonly HeardLine[] }) {
  const handId = BigInt(hand.handId);
  const read = useHand(hand.core as Hex, handId, hand.chainId);
  const reward = read.data?.coreHand.reward;
  const dataHash = read.data?.coreHand.dataHash;
  const signals = config.signals;
  const { state, good } = useSignedReplyState(replies, { signals: signals?.address, chainId: hand.chainId, handId, giver: held.giver, reply: held.reply, reward, dataHash });
  const sent = useThreadSent(chatKey);
  const salt = sent.find((entry) => entry.envelope.kind === "give")?.answerSalt;
  const waits = Boolean(held.gist) && held.sent === undefined;
  const going = useRef(false);

  function send() {
    if (!held.gist || going.current) return;
    going.current = true;
    void sendToInbox(inbox, { v: 1, kind: "note", hand, text: held.gist }, chatKey)
      .then(() => keepHeld({ ...held, sent: Math.floor(deviceClock() / 1000) }))
      .catch(() => {
        going.current = false; // not written down: it waits, and can be sent again
      });
  }

  // A signed reply that checks: the gist goes now, as the giver meant it to.
  useEffect(() => {
    if (waits && state === "good") send();
  }, [waits, state]);

  function save() {
    if (!signals || !held.reply || !dataHash) return;
    const signedReplies = replies.filter((line) => line.signedReply).map((line) => ({ ...line.signedReply!, at: line.at, text: line.text }));
    const file = signedReplyFileOf({ held, reply: held.reply, dataHash, signals: signals.address, ...(salt ? { answerSalt: salt } : {}), signedReplies });
    const url = URL.createObjectURL(new Blob([file], { type: "application/json" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `ahand-signed-reply-${hand.handId}.json`;
    anchor.rel = "noopener";
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  const asked = state === "missing" || state === "wrong";
  return (
    <div className="flex flex-col gap-3 empty:hidden" data-testid={TID.give.gistState} data-value={waits ? state : "sent"}>
      {waits ? (
        <>
          <p className="ah-label m-0">
            {t("give.gist.label")}: <span className="ah-label--dim">{held.gist}</span>
          </p>
          {asked ? (
            <QuietButton compact className="self-start" data-testid={TID.give.gistSend} onClick={send}>
              {t("give.gist.send")}
            </QuietButton>
          ) : (
            <p className="ah-label ah-label--dim m-0">{t("give.gist.waits")}</p>
          )}
        </>
      ) : null}
      <Proof>
        {asked && replies.length > 0 ? <p className="ah-label m-0">{t("give.gist.noWeight")}</p> : null}
        {state === "good" ? <p className="ah-label m-0">{t("give.gist.good")}</p> : null}
        {state === "good" ? (
          <QuietButton compact variant="text" className="self-start" data-testid={TID.give.signedReplySave} onClick={save}>
            {t("give.signedReply.save")}
          </QuietButton>
        ) : null}
        {good?.signedReply ? <p className="ah-meta ah-meta--exact m-0 break-all">{t("give.lens.signedReply", { key: held.reply ?? "", reward: good.signedReply.reward, state })}</p> : null}
      </Proof>
    </div>
  );
}
