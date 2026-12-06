import type { Card, CheckState, Speaker } from "./mod";

/**
 * A card's words: each from the phrase table (READER §7.6, the mod's phrases.ts), with digits
 * only as counts. Nothing on a card comes from the answer's text, so nothing here can carry it.
 * The checks' own words are the raiser's, read from the hand's rule, never from the card.
 *
 * The mod sends codes (api.ts `Reason`); this table gives each one the page's key. A code the page
 * has no key for is left out of the calm line and shown as written under the lens.
 */
const REASON_KEYS: Record<string, string | null> = {
  facts_wrong: "guarded.reason.factsWrong",
  facts_partial: "guarded.reason.factsPartial",
  facts_not_given: "guarded.reason.factsNone",
  no_commit: "guarded.reason.noFingerprint",
  commands_mod: "guarded.reason.instructs",
  third_party_locator: "guarded.reason.thirdParty",
  // How it was checked is the lens's (the card's mode), as is a split of the model's reads.
  model_split: null,
  code_only: null,
};

const VERDICT_KEYS: Record<Card["verdict"], string> = {
  checked: "guarded.verdict.checked",
  fail: "guarded.verdict.fail",
  cant_verify: "guarded.verdict.cantVerify",
};

const SPEAKER_KEYS: Record<Speaker, string> = {
  the_person: "guarded.speaker.self",
  named_relation: "guarded.speaker.relation",
  unnamed_source: "guarded.speaker.unnamed",
  no_claim: "guarded.speaker.noClaim",
};

export const STATE_KEYS: Record<CheckState, string> = {
  met: "guarded.check.met",
  not_met: "guarded.check.notMet",
  unclear: "guarded.check.unclear",
};

export type Say = (id: string, values?: Record<string, unknown>) => string;

/** What a card is: on a checked one, how many checks were met; else the verdict. */
export function verdictText(card: Card, say: Say): string {
  return card.verdict === "checked" ? say("guarded.card.met", { n: card.met, m: card.checks.length }) : say(VERDICT_KEYS[card.verdict]);
}

/** A reason's words; null for a code said elsewhere; undefined for a code the page does not know. */
function reasonText(code: string, say: Say): string | null | undefined {
  if (!(code in REASON_KEYS)) return undefined;
  const key = REASON_KEYS[code];
  return key === null ? null : say(key!);
}

/**
 * The answer's line after its verdict, in the table's order: why (a reason, or a named person's
 * signature that does not match), the control questions, the
 * contact, who speaks, how often it was passed on. Its place in the order of arrival is its name
 * ("Answer 5"); copies, wrong guesses before it and who checked it are the lens's (`lensFacts`).
 * The hops the mod sends already leave out its own first pass.
 */
export function cardPhrases(card: Card, say: Say): string[] {
  const parts: string[] = [];
  for (const reason of card.reasons) {
    const text = reasonText(reason, say);
    if (text && !parts.includes(text)) parts.push(text);
  }
  // On a rule that names a person, a signature that is not theirs fails the card with no reason code.
  if (card.consent === "mismatch") parts.push(say("guarded.reason.notConfirmed"));
  if (card.facts === true) parts.push(say("guarded.facts.right"));
  if (card.contact !== undefined) parts.push(say(card.contact ? "guarded.contact.yes" : "guarded.contact.no"));
  if (card.speaker) parts.push(say(SPEAKER_KEYS[card.speaker]));
  if (card.hops > 0) parts.push(say("guarded.card.hops", { n: card.hops }));
  return parts;
}

/** Why the mod refused a Pick, in the page's words: its own sentence for an answer that says where someone else is, else the code. */
export function pickRefusalText(why: string, say: Say): string {
  return why === "third-party-locator" ? say("guarded.pickRefused.thirdParty") : say("guarded.pickRefused", { why });
}

/** What only the lens shows of an answer: copies, wrong guesses before it, how it was checked, every reason's code. */
export function lensFacts(card: Card, say: Say): string[] {
  return [
    say("guarded.lens.copies", { n: card.copies }),
    say("guarded.lens.guesses", { n: card.wrongGuessesBefore }),
    say(card.mode === "model" ? "guarded.lens.model" : "guarded.lens.code"),
    ...card.reasons,
  ];
}

/** Codes the page has no words for: shown as written, under the lens only. */
export function unknownReasons(card: Card): string[] {
  return card.reasons.filter((reason) => reasonText(reason, () => "") === undefined);
}
