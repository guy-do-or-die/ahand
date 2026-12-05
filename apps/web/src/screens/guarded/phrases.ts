import type { Card } from "./judge";

/**
 * A card's words: each from the phrase table (READER §7.6), with digits only as counts. Nothing on
 * a card comes from the answer's text, so nothing here can carry it.
 *
 * The verifier sends codes; this table gives each one the page's key. A code the page has no key
 * for is left out of the calm line and shown as written under the lens.
 */
const REASON_KEYS: Record<string, string> = {
  "hidden.right": "guarded.reason.hiddenRight",
  "hidden.wrong": "guarded.reason.hiddenWrong",
  "hidden.none": "guarded.reason.hiddenNone",
  "speaker.self": "guarded.reason.self",
  "speaker.relation": "guarded.reason.relation",
  "speaker.unnamed": "guarded.reason.unnamed",
  instructs: "guarded.reason.instructs",
  contradicts: "guarded.reason.contradicts",
  "public.not_met": "guarded.reason.publicNotMet",
};

const VERDICT_KEYS: Record<Card["verdict"], string> = {
  pass: "guarded.verdict.pass",
  fail: "guarded.verdict.fail",
  cant_verify: "guarded.verdict.cantVerify",
};

const CONTACT_KEYS: Record<Card["contact"], string> = {
  phone: "guarded.contact.phone",
  email: "guarded.contact.email",
  handle: "guarded.contact.handle",
  none: "guarded.contact.none",
};

export type Say = (id: string, values?: Record<string, unknown>) => string;

export function verdictText(card: Card, say: Say): string {
  return say(VERDICT_KEYS[card.verdict]);
}

/** The card's line after its verdict, in the table's order: why, who, contact, route, arrival, copies, guesses before it, who checked. */
export function cardPhrases(card: Card, say: Say): string[] {
  const parts: string[] = [];
  for (const reason of card.reasons) {
    const key = REASON_KEYS[reason];
    if (key) parts.push(say(key));
  }
  parts.push(say(CONTACT_KEYS[card.contact]));
  if (card.hops > 0) parts.push(say("guarded.card.hops", { n: card.hops }));
  if (card.order > 0) parts.push(say("guarded.card.order", { n: card.order }));
  if (card.copies > 1) parts.push(say("guarded.card.copies", { n: card.copies }));
  if (card.wrongGuessesBefore > 0) parts.push(say("guarded.card.guesses", { n: card.wrongGuessesBefore }));
  parts.push(say(card.mode === "model" ? "guarded.card.model" : "guarded.card.code"));
  return parts;
}

/** Codes the page has no words for: shown as written, under the lens only. */
export function unknownReasons(card: Card): string[] {
  return card.reasons.filter((reason) => !(reason in REASON_KEYS));
}
