import { publicKeyOf, type HandRef, type Hex } from "@ahand/deliver";
import { useEffect, useState, type ReactNode } from "react";

import { useHand } from "../../chain";
import { config } from "../../config";
import { t } from "../../i18n";
import { useCopyState } from "../../store/copies";
import { TID } from "../../testids";
import { Chat, ChatBox, Proof, QuietButton } from "../../ui";
import { useDecimals } from "../hand/useHeld";
import { TipWords, useTips } from "../my/tips";
import { useOwnThanked } from "../thank/thanked";
import { conversation, msOf, type HeardLine } from "./conversation";
import { openGivenLines, relayCount, sendToInbox, useReplies, useRepliesReady, useThreadSent } from "./deliver";
import { awaitsDelivery, MAX_WORDS, wordsOf } from "./flow";
import { afterReply, release } from "./release";
import { signedReplyFileOf, useHeld, useSignedReplyState } from "./signed-reply";

/**
 * The giver's conversation with the raiser (ui/Chat.tsx): the giver's own words and notes, read
 * from the outbox (each keeps the Give's chat key), and the raiser's replies over that chat key,
 * kept on the device as they arrive. The answer is its first message, and a tip to it stands among
 * them as a line of its own, read from Tip's events (my/tips.tsx). Shown on /give once the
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
  const replies = useReplies(chatKey, inbox, hand);
  // Drawn once both sides are read from the device, so the conversation appears whole.
  const ready = useRepliesReady(chatKey);
  const [draft, setDraft] = useState("");
  const thread = chatKey ? publicKeyOf(chatKey).toLowerCase() : undefined;
  const held = useHeld(thread);
  // What the person wrote here on their other devices: asked again as the account's shelf opens.
  const copies = useCopyState();
  useEffect(() => {
    if (chatKey && inbox && relayCount() > 0) void openGivenLines(chatKey);
  }, [chatKey, inbox, copies]);
  const give = sent.find((entry) => entry.envelope.kind === "give");
  const giveLink = give?.envelope.giveLink;
  const tips = useTips(hand, giveLink ? { kind: "giver", giveLink } : undefined);
  const state = useHand(hand.core as Hex, BigInt(hand.handId), hand.chainId).data?.state;
  const thanked = useOwnThanked(state, hand, giveLink);
  // The Hand ended with no thanks for this answer: nobody is told to wait for a reply any more.
  const over = thanked === null;

  if (!inbox || relayCount() === 0) {
    return <p className="ah-label ah-label--dim m-0">{t("give.thread.noInbox")}</p>;
  }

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
    tips?.tips.map((tip) => ({ id: tip.id, at: tip.at, event: "tip", words: <TipWords amount={tips.say(tip.amount)} /> })),
  );

  function answer() {
    const words = wordsOf(draft);
    if (!words || !chatKey || !inbox) return;
    // The field is free at once: the message stands in the conversation from the moment it is
    // written down, and what is typed next is not cleared when this one is taken.
    setDraft("");
    // Answers go to the Hand's inbox, the key the raiser writes from.
    sendToInbox(inbox, { v: 1, kind: "note", hand, text: words }, chatKey).catch(() => setDraft((now) => now || words)); // not written down: the words go back
  }

  // The details still on this device: written, and shown as the message they will be. They may have gone from
  // another device: then they stand in the conversation as a line.
  const waits = Boolean(held?.gist) && held?.sent === undefined && !sent.some((entry) => entry.envelope.kind === "note" && entry.envelope.text === held?.gist);

  // An answer sent without words has no message to stand under: its state is then a line of its own.
  const wordless = sent.some((entry) => entry.envelope.kind === "give" && !entry.envelope.text);

  return (
    <div className="flex flex-col gap-4">
      {wordless && props.answerNote ? <p className="ah-label m-0">{props.answerNote}</p> : null}
      <Chat lines={ready ? lines : []} label={t("give.thread.title")} their={t("give.thread.raiser")} peer="raiser" testId={props.testId} replies={replies.length} />
      {/* What is under the waiting details says the same and more: one line, never both. */}
      {ready && replies.length === 0 && !waits && !over ? <p className="ah-label ah-label--dim m-0">{t("give.thread.empty")}</p> : null}
      {held && chatKey ? <Gist held={held} waits={waits} chatKey={chatKey} hand={hand} replies={replies} thanked={thanked} /> : null}
      {/* A reply is the giver's own words. Enter sends it. */}
      {chatKey ? <ChatBox value={draft} onChange={setDraft} onSend={answer} label={t("give.thread.reply")} maxLength={MAX_WORDS} inputTestId={TID.give.replyInput} sendTestId={TID.give.replySend} /> : null}
    </div>
  );
}

/**
 * The gist the giver held back, under the conversation: a message of theirs that has not left yet,
 * with the clock of one, and under it when it goes. It waits for the asker's reply and goes by
 * itself once a signed reply checks (signed-reply.ts), from any page (release.ts): the giver chose
 * to send it when writing.
 * A reply without a signature, or with one that does not check, leaves it waiting with one quiet button:
 * sending it then is the giver's own choice. So does a thank for this answer with no reply before it:
 * that asker has paid, and need not write any more. Why, and the signed reply itself (with the way
 * to save it as a file), are the lens's: the calm view shows the gist and nothing about signed replies.
 */
function Gist({ held, waits, chatKey, hand, replies, thanked }: { held: NonNullable<ReturnType<typeof useHeld>>; waits: boolean; chatKey: Hex; hand: HandRef; replies: readonly HeardLine[]; /** This answer, as the Hand's thanks has it (`useOwnThanked`). */ thanked: ReturnType<typeof useOwnThanked> }) {
  const handId = BigInt(hand.handId);
  const read = useHand(hand.core as Hex, handId, hand.chainId);
  const reward = read.data?.coreHand.reward;
  const dataHash = read.data?.coreHand.dataHash;
  const decimals = useDecimals(read.data?.coreHand.token, hand.chainId);
  const signals = config.signals;
  const sent = useThreadSent(chatKey);
  const place = { signals: signals?.address, chainId: hand.chainId, handId, giver: held.giver, reply: held.reply, reward, decimals, dataHash };
  // Two questions: whether the gist may go, and whether a Down can be put. On a Hand whose reward
  // leaves no Down the first holds and the second does not, so what is said of a Down asks the second alone.
  const { state } = useSignedReplyState(replies, place, "gist");
  const { state: down, good } = useSignedReplyState(replies, place, "down");
  const salt = sent.find((entry) => entry.envelope.kind === "give")?.answerSalt;
  // Once, whichever page is first (release.ts). Not written down, it waits, and can be sent again.
  const send = (at?: number) => void release(held.id, true, at).catch(() => undefined);

  // A signed reply that checks: the gist goes now, as the giver meant it to.
  useEffect(() => {
    if (waits && state === "good") send(afterReply(replies));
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

  const asked = state === "missing" || state === "wrong" || (state === "waiting" && Boolean(thanked));
  return (
    <div className="flex flex-col gap-3 empty:hidden" data-testid={TID.give.gistState} data-value={waits ? state : "sent"}>
      {waits ? (
        <>
          <Chat
            lines={[{ id: "gist", mine: true, text: held.gist!, state: "waiting", ...(asked || thanked === null ? {} : { note: t("give.gist.waits") }) }]}
            label={t("give.gist.label")}
            their={t("give.thread.raiser")}
            peer="raiser"
          />
          {asked ? (
            <QuietButton compact className="self-end" data-testid={TID.give.gistSend} onClick={() => send()}>
              {t("give.gist.send")}
            </QuietButton>
          ) : null}
        </>
      ) : null}
      <Proof>
        {(down === "missing" || down === "wrong") && replies.length > 0 ? <p className="ah-label m-0">{t("give.gist.noWeight")}</p> : null}
        {down === "good" ? <p className="ah-label m-0">{t("give.gist.good")}</p> : null}
        {down === "good" ? (
          <QuietButton compact variant="text" className="self-start" data-testid={TID.give.signedReplySave} onClick={save}>
            {t("give.signedReply.save")}
          </QuietButton>
        ) : null}
        {good?.signedReply ? <p className="ah-meta ah-meta--exact m-0 break-all">{t("give.lens.signedReply", { key: held.reply ?? "", reward: good.signedReply.reward, state: down })}</p> : null}
      </Proof>
    </div>
  );
}
