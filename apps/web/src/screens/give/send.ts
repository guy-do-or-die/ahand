import { newChatKey, publicKeyOf, type Envelope, type Hex, type OutboxEntry } from "@ahand/deliver";

import { deviceClock, type HeldRecord } from "../../store/db";
import { sendToInbox } from "./deliver";
import { keepHeld } from "./signed-reply";

/**
 * Sends an answer: the give envelope to the Hand's inbox, over a chat key of its own. What only this
 * device knows of the answer goes into its `held` record first: the details that wait for the
 * raiser's reply, who signed the Give and the Hand's reply key. The outbox tells of its first try
 * only once every relay has answered or run out of time, and the page may close before that: the
 * answer would still go, and the details would be nowhere. Rejects when the outbox could not write
 * the answer down.
 */
export async function sendAnswer(
  inbox: Hex,
  envelope: Omit<Envelope, "replyTo"> & { giveLink: string },
  answerSalt: Hex,
  held: Pick<HeldRecord, "giver" | "nobodyIn" | "reply" | "hook" | "gist">,
): Promise<OutboxEntry & { chatKey: Hex }> {
  const chat = newChatKey();
  await keepHeld({ id: publicKeyOf(chat.secret).toLowerCase(), hand: envelope.hand, giveLink: envelope.giveLink, ...held, at: Math.floor(deviceClock() / 1000) });
  return { ...(await sendToInbox(inbox, envelope, chat.secret, { answerSalt })), chatKey: chat.secret };
}
