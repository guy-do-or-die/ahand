// The asker's card: a function of enums, code fields and counters (READER §7.6, L1). Nothing here takes
// the answer's text: the renderer has no path to it.
import { createHash } from "node:crypto";
import type { Contact } from "./observe.ts";
import { CONSENT_WORDS, CONTACT_WORDS, COUNTER_WORDS, MODE_WORDS, REASON_WORDS, VERDICT_WORDS, type Reason, type Verdict } from "./phrases.ts";
import { canonicalJson } from "./rule.ts";
import { rankCards } from "./rank.ts";
import type { Decision, Mode } from "./verdict.ts";

export type Consent = "match" | "mismatch" | "none";

export type Card = {
  verdict: Verdict;
  reasons: Reason[];
  contact: Contact;
  consent?: Consent;
  hops: number;
  copies: number;
  wrongGuessesBefore: number;
  /** Arrival order (seq): also the reference the asker's Pick names. */
  order: number;
  mode: Mode;
  receipt?: string;
};

export type CardInput = {
  decision: Decision;
  contact: Contact;
  hops: number;
  copies: number;
  wrongGuessesBefore: number;
  order: number;
  receipt?: string;
  consent?: Consent;
};

export function makeCard(x: CardInput): Card {
  return {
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

/** 0x sha256 of the canonical JSON of the cards shown. The verifier accepts any hash it ever published (H7). */
export function cardsHash(cards: readonly Card[]): `0x${string}` {
  return `0x${createHash("sha256").update(canonicalJson(cards)).digest("hex")}`;
}

export type CardsView = {
  /** The top "passed" cards, ranked. The hash covers exactly these. */
  cards: Card[];
  failed: number;
  cantVerify: number;
  wrongGuesses: number;
  cardsHash: `0x${string}`;
  mode: Mode;
  /** "Show all": the can't-verify cards by arrival, with their own hash, only when asked. */
  all?: { cards: Card[]; cardsHash: `0x${string}` };
};

export const TOP = 5;

export function cardsView(all: readonly Card[], o: { wrongGuesses: number; mode: Mode; showAll?: boolean; top?: number }): CardsView {
  const ranked = rankCards(all);
  const top = ranked.filter((c) => c.verdict === "pass").slice(0, o.top ?? TOP);
  const cant = ranked.filter((c) => c.verdict === "cant_verify");
  return {
    cards: top,
    failed: all.filter((c) => c.verdict === "fail").length,
    cantVerify: cant.length,
    wrongGuesses: o.wrongGuesses,
    cardsHash: cardsHash(top),
    mode: o.mode,
    ...(o.showAll ? { all: { cards: cant, cardsHash: cardsHash(cant) } } : {}),
  };
}

/** One line for the screen, from the phrase table only: "passed · hidden facts named right · …". */
export function renderCard(c: Card, lang: "en" | "ru" = "en"): string {
  const n = (k: keyof typeof COUNTER_WORDS, v: number) => COUNTER_WORDS[k][lang].replace("{n}", String(v));
  const parts = [
    VERDICT_WORDS[c.verdict][lang],
    ...c.reasons.map((r) => REASON_WORDS[r][lang]),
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
