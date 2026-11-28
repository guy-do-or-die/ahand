import type { HandRef, Hex } from "@ahand/deliver";
import { useState, type ReactNode } from "react";

import { t } from "../../i18n";
import { TID } from "../../testids";
import { Chat, ChatBox } from "../../ui";
import { conversation, msOf } from "./conversation";
import { relayCount, sendToInbox, useReplies, useRepliesReady, useThreadSent } from "./deliver";
import { awaitsDelivery, MAX_WORDS, wordsOf } from "./flow";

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
  const replies = useReplies(chatKey, inbox, hand);
  // Drawn once both sides are read from the device, so the conversation appears whole.
  const ready = useRepliesReady(chatKey);
  const [draft, setDraft] = useState("");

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
    if (!words || !chatKey || !inbox) return;
    // The field is free at once: the message stands in the conversation from the moment it is
    // written down, and what is typed next is not cleared when this one is taken.
    setDraft("");
    // Answers go to the Hand's inbox, the key the raiser writes from.
    sendToInbox(inbox, { v: 1, kind: "note", hand, text: words }, chatKey).catch(() => setDraft((now) => now || words)); // not written down: the words go back
  }

  // An answer sent without words has no message to stand under: its state is then a line of its own.
  const wordless = sent.some((entry) => entry.envelope.kind === "give" && !entry.envelope.text);

  return (
    <div className="flex flex-col gap-4">
      {wordless && props.answerNote ? <p className="ah-label m-0">{props.answerNote}</p> : null}
      <Chat lines={ready ? lines : []} label={t("give.thread.title")} their={t("give.thread.raiser")} peer="raiser" testId={props.testId} replies={replies.length} />
      {ready && replies.length === 0 ? <p className="ah-label ah-label--dim m-0">{t("give.thread.empty")}</p> : null}
      {/* A reply is the giver's own words. Enter sends it. */}
      {chatKey ? <ChatBox value={draft} onChange={setDraft} onSend={answer} label={t("give.thread.reply")} maxLength={MAX_WORDS} inputTestId={TID.give.replyInput} sendTestId={TID.give.replySend} /> : null}
    </div>
  );
}
