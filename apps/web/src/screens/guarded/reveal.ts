import { giveHash, guardedWords, isAnswerOf, normalizeText, type Hand, type OpenedLink } from "@ahand/sdk";
import type { Envelope } from "@ahand/deliver";
import { isHex, type Hex } from "viem";

/**
 * The reveal: once the Hand is thanked, the mod sends the paid answer's own envelope (the
 * give link, the text, the slot values and the salt) to the asker's key R over NIP-17 (READER §4.9).
 * The page shows the words only when both hold:
 *
 *   giveHash(the give link's Give) == thanks(handId).giveHash      the Give Core paid
 *   isAnswerOf(give.dataHash, words, salt)                          the words that Give was signed over
 *
 * so the words on screen are the paid words, whoever relayed them. The words are the SDK's
 * `guardedWords`, the same function the helper's app and the mod use.
 */

export { guardedWords };

/** A give envelope with a guarded answer's slot values and salt (deliver's `fields` and `salt`, READER §4.4). */
export type RevealEnvelope = Envelope & { fields?: Record<string, string>; salt?: Hex; helper?: Hex };

export type RevealCheck =
  | { ok: true; words: string; text: string; fields: Record<string, string>; giveHash: Hex; giveLink: string; helper?: Hex }
  | { ok: false; why: "other-hand" | "not-paid" | "not-the-words" | "malformed" };

/**
 * Checks a received envelope against the Give Core paid. `open` turns the give link into its Hand
 * and Give (the app's own `openGiveLink`, which fails closed on any Core this build does not trust).
 */
export async function checkReveal(
  envelope: RevealEnvelope,
  paid: { handId: bigint; giveHash: Hex },
  open: (giveLink: string) => Promise<Pick<OpenedLink, "hand" | "signedGive">>,
): Promise<RevealCheck> {
  if (envelope.kind !== "give" || !envelope.giveLink || !envelope.salt || !isHex(envelope.salt)) return { ok: false, why: "malformed" };
  let opened: Pick<OpenedLink, "hand" | "signedGive">;
  try {
    opened = await open(envelope.giveLink);
  } catch {
    return { ok: false, why: "malformed" };
  }
  const give = opened.signedGive?.give;
  if (!give) return { ok: false, why: "malformed" };
  const hand: Hand = opened.hand;
  if (hand.handId !== paid.handId) return { ok: false, why: "other-hand" };
  const hash = giveHash(hand, give);
  if (hash.toLowerCase() !== paid.giveHash.toLowerCase()) return { ok: false, why: "not-paid" };
  const fields = envelope.fields ?? {};
  const text = envelope.text ?? "";
  const words = guardedWords(text, fields);
  if (!isAnswerOf(give.dataHash, words, envelope.salt)) return { ok: false, why: "not-the-words" };
  return { ok: true, words, text: normalizeText(text), fields, giveHash: hash, giveLink: envelope.giveLink, ...(envelope.helper ? { helper: envelope.helper } : {}) };
}
