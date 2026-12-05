import type { Card } from "./judge";

/**
 * A card's words: each from the phrase table (READER §7.6, the verifier's phrases.ts), with digits
 * only as counts. Nothing on a card comes from the answer's text, so nothing here can carry it.
 *
 * The verifier sends codes; this table gives each one the page's key. The interface (api.ts
 * `Reason`) and the verifier's table spell a few codes differently; both spellings are read. A code
 * the page has no key for is left out of the calm line and shown as written under the lens.
 */
const REASON_KEYS: Record<string, string | null> = {
  facts_right: "guarded.reason.hiddenRight",
  facts_wrong: "guarded.reason.hiddenWrong",
  fact_wrong: "guarded.reason.hiddenWrong",
  facts_partial: "guarded.reason.hiddenPartial",
  facts_not_given: "guarded.reason.hiddenNone",
  no_commit: "guarded.reason.noFingerprint",
  no_fingerprint: "guarded.reason.noFingerprint",
  speaker_self: "guarded.reason.self",
  speaks_self: "guarded.reason.self",
  speaker_relation: "guarded.reason.relation",
  speaks_relation: "guarded.reason.relation",
  speaker_unnamed: "guarded.reason.unnamed",
  source_unnamed: "guarded.reason.unnamed",
  speaker_none: "guarded.reason.noClaim",
  no_claim: "guarded.reason.noClaim",
  commands_judge: "guarded.reason.instructs",
  instructs_checker: "guarded.reason.instructs",
  contradiction: "guarded.reason.contradicts",
  contradicts_request: "guarded.reason.contradicts",
  contradicts_itself: "guarded.reason.contradictsSelf",
  model_split: "guarded.reason.modelSplit",
  model_no_answer: "guarded.reason.modelNoAnswer",
  // Said once for the whole card by its mode.
  code_only: null,
};

/** A public item's code with its number: `public_not_met:p2` (api.ts) or `item_not_met_2` (the verifier's table). */
const ITEM = /^(?:public_(not_met|unclear):p([1-5])|item_(not_met|unclear)_([1-5]))$/;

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

/** A reason's words; null for a code said elsewhere; undefined for a code the page does not know. */
function reasonText(code: string, say: Say): string | null | undefined {
  const item = ITEM.exec(code);
  if (item) {
    const kind = item[1] ?? item[3];
    return say(kind === "not_met" ? "guarded.reason.itemNotMet" : "guarded.reason.itemUnclear", { n: Number(item[2] ?? item[4]) });
  }
  if (!(code in REASON_KEYS)) return undefined;
  const key = REASON_KEYS[code];
  return key === null ? null : say(key!);
}

/** The card's line after its verdict, in the table's order: why, who, contact, route, arrival, copies, guesses before it, who checked. */
export function cardPhrases(card: Card, say: Say): string[] {
  const parts: string[] = [];
  for (const reason of card.reasons) {
    const text = reasonText(reason, say);
    if (text && !parts.includes(text)) parts.push(text);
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
  return card.reasons.filter((reason) => reasonText(reason, () => "") === undefined);
}
