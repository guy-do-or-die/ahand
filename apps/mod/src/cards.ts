// The asker's card (api.ts `Card`): a function of enums, code fields and counters (READER §7.6, L1).
// Nothing here takes the answer's text: the renderer has no path to it.
import { keccak256, toBytes, type Hex } from "viem";
import type { Card, CardMode, CardsPlain, Consent, Contact } from "./api.ts";
import { CONSENT_WORDS, CONTACT_WORDS, COUNTER_WORDS, MODE_WORDS, REASON_WORDS, VERDICT_WORDS } from "./phrases.ts";
import { assertCardSafe } from "./leak.ts";
import { rankCards } from "./rank.ts";
import type { Decision } from "./verdict.ts";

export type { Card };

export type CardInput = {
  giveHash: Hex;
  decision: Decision;
  contact: Contact;
  hops: number;
  copies: number;
  wrongGuessesBefore: number;
  order: number;
  receipt?: string;
  consent?: Consent;
};

/** Keys in the order of the `Card` type: cardsHash depends on it. */
export function makeCard(x: CardInput): Card {
  return {
    giveHash: x.giveHash,
    verdict: x.decision.verdict,
    reasons: [...x.decision.reasons],
    contact: x.contact,
    ...(x.consent ? { consent: x.consent } : {}),
    hops: x.hops,
    copies: x.copies,
    wrongGuessesBefore: x.wrongGuessesBefore,
    order: x.order,
    mode: x.decision.mode,
    ...(x.receipt ? { receipt: x.receipt } : {}),
  };
}

/** keccak256 of the UTF-8 of `JSON.stringify(cards)`. The mod accepts any hash it ever published (H7). */
export function cardsHash(cards: readonly Card[]): Hex {
  return keccak256(toBytes(JSON.stringify(cards.map(makeCardOrdered))));
}

function makeCardOrdered(c: Card): Card {
  return makeCard({ ...c, decision: { verdict: c.verdict, reasons: c.reasons, mode: c.mode } });
}

export const TOP = 3;

/**
 * What the cards body opens to: the top passes (hashed), counts, and "show all" can't-verify cards
 * outside the hash. Every card shown passes the L4 check again; a violation throws E_CARD_LEAK.
 */
export function cardsPlain(all: readonly Card[], o: { wrongGuesses: number; mode: CardMode; showAll?: boolean; top?: number }): CardsPlain {
  const ranked = rankCards(all);
  for (const c of ranked) if (c.verdict !== "fail") assertCardSafe(c);
  const top = ranked.filter((c) => c.verdict === "pass").slice(0, o.top ?? TOP);
  const cant = ranked.filter((c) => c.verdict === "cant_verify");
  return {
    cards: top,
    failed: all.filter((c) => c.verdict === "fail").length,
    cantVerify: cant.length,
    wrongGuesses: o.wrongGuesses,
    cardsHash: cardsHash(top),
    mode: o.mode,
    ...(o.showAll ? { cantVerifyCards: cant } : {}),
  };
}

/** One line for the screen, from the phrase table only: "passed · hidden facts named right · …". */
export function renderCard(c: Card, lang: "en" | "ru" = "en"): string {
  const n = (k: keyof typeof COUNTER_WORDS, v: number) => COUNTER_WORDS[k][lang].replace("{n}", String(v));
  const parts = [
    VERDICT_WORDS[c.verdict][lang],
    ...c.reasons.filter((r) => r !== "code_only").map((r) => REASON_WORDS[r][lang]),
    CONTACT_WORDS[c.contact][lang],
    ...(c.consent ? [CONSENT_WORDS[c.consent][lang]] : []),
    n("hops", c.hops),
    n("order", c.order),
    ...(c.wrongGuessesBefore > 0 ? [n("wrongGuessesBefore", c.wrongGuessesBefore)] : []),
    ...(c.copies > 1 ? [n("copies", c.copies)] : []),
    MODE_WORDS[c.mode][lang],
  ];
  return parts.filter(Boolean).join(" · ");
}

/**
 * Five or more wrong answers before the earliest pass and K awards nothing at the deadline: a pass
 * that came after so many guesses may be a guess too. Wrong answers after it change nothing.
 */
export const AWARD_WRONG_BEFORE = 5;

/**
 * The card K may award at the deadline: the earliest pass by order of arrival. Who speaks orders
 * the cards the asker sees (rank.ts), never the award: a second knower who writes "it is me" does
 * not take it from the first.
 */
export function firstPass(cards: readonly Card[]): Card | undefined {
  let first: Card | undefined;
  for (const c of cards) if (c.verdict === "pass" && (!first || c.order < first.order)) first = c;
  return first;
}
