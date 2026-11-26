import type { HandRef, Hex } from "@ahand/deliver";
import { useState, type ReactNode } from "react";

import { t } from "../../i18n";
import { TID } from "../../testids";
import { Chat, ChatBox, type ChatLine } from "../../ui";
import { relayCount, sendToInbox, useReplies, useThreadSent } from "./deliver";
import { awaitsDelivery, MAX_WORDS, wordsOf } from "./flow";

/**
 * The giver's conversation with the asker (ui/Chat.tsx): the giver's own words and notes, read
 * from the outbox (each keeps the Give's chat key), and the asker's replies over that chat key,
 * read again from the relays. The answer is its first message. Shown on /give once the answer is
 * written, and on /my for every answer this device sent, so it survives a reload and a closed tab.
 */
export function AnswerThread(props: {
  /** The Give's chat key (the outbox entry's), or undefined when nothing was written down. */
  chatKey: Hex | undefined;
  /** The Hand's inbox key, the only sender whose messages are the asker's. */
  inbox: Hex | undefined;
  hand: HandRef;
  /** The give's own time (seconds): replies are read from then on. */
  since: number | undefined;
  /** The list's test id: `give-thread` on /give, `my-answer-thread` on /my. */
  testId: string;
  /** What stands under the answer itself once it is on its way, for what its mark cannot say. */
  answerNote?: ReactNode;
}) {
  const { chatKey, inbox, hand, since } = props;
  const sent = useThreadSent(chatKey);
  const replies = useReplies(chatKey, inbox, hand, since);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);

  if (!inbox || relayCount() === 0) {
    return <p className="ah-label ah-label--dim m-0">{t("give.thread.noInbox")}</p>;
  }

  // The asker's latest message: whatever the giver wrote before it, the asker has.
  const heard = replies.reduce((latest, reply) => Math.max(latest, reply.at), 0);
  const lines: ChatLine[] = [
    ...sent
      .filter((entry) => entry.envelope.text)
      .map((entry): ChatLine => {
        const state = awaitsDelivery(inbox, relayCount(), entry) ? "waiting" : entry.at <= heard ? "seen" : "sent";
        // What a mark cannot say stands under the answer itself (how many relays took it: the lens's).
        const note = entry.envelope.kind === "give" && state !== "waiting" ? props.answerNote : undefined;
        return { id: entry.key, at: entry.at, mine: true, text: entry.envelope.text!, state, ...(note ? { note } : {}) };
      }),
    ...replies.map((reply): ChatLine => ({ id: reply.id, at: reply.at, mine: false, text: reply.text })),
  ].sort((a, b) => (a.at ?? 0) - (b.at ?? 0));

  async function answer() {
    const words = wordsOf(draft);
    if (!words || !chatKey || !inbox || sending) return;
    setSending(true);
    try {
      // Answers go to the Hand's inbox, the key the asker writes from.
      await sendToInbox(inbox, { v: 1, kind: "note", hand, text: words }, chatKey);
      setDraft("");
    } finally {
      setSending(false);
    }
  }

  // An answer sent without words has no message to stand under: its state is then a line of its own.
  const wordless = sent.some((entry) => entry.envelope.kind === "give" && !entry.envelope.text);

  return (
    <div className="flex flex-col gap-4">
      {wordless && props.answerNote ? <p className="ah-label m-0">{props.answerNote}</p> : null}
      <Chat lines={lines} label={t("give.thread.title")} their={t("give.thread.asker")} peer="asker" testId={props.testId} replies={replies.length} />
      {replies.length === 0 ? <p className="ah-label ah-label--dim m-0">{t("give.thread.empty")}</p> : null}
      {/* A reply is the giver's own words. Enter sends it. */}
      {chatKey ? <ChatBox value={draft} onChange={setDraft} onSend={() => void answer()} label={t("give.thread.reply")} maxLength={MAX_WORDS} busy={sending} inputTestId={TID.give.replyInput} sendTestId={TID.give.replySend} /> : null}
    </div>
  );
}
