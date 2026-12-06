// The asker's card (api.ts `Card`): a function of enums, code fields and counters (READER §7.6, L1).
// Nothing here takes the answer's text: the renderer has no path to it.
import { keccak256, toBytes, type Hex } from "viem";
import type { Card, CardMode, CardsPlain, CheckId, Consent } from "./api.ts";
import { CHECK_WORDS, CONSENT_WORDS, CONTACT_WORDS, COUNTER_WORDS, FACTS_WORDS, MET_WORDS, MODE_WORDS, REASON_WORDS, SPEAKER_WORDS, VERDICT_WORDS } from "./phrases.ts";
import { assertCardSafe } from "./leak.ts";
import { rankCards } from "./rank.ts";
import type { Decision } from "./verdict.ts";

export type { Card };

export type CardInput = {
  giveHash: Hex;
  decision: Decision;
  hops: number;
  copies: number;
  wrongGuessesBefore: number;
  order: number;
  consent?: Consent;
};

const byId = (a: string, b: string) => Number(a.slice(1)) - Number(b.slice(1));

/** Keys in the order of the `Card` type, checks in id order: cardsHash depends on it. */
export function makeCard(x: CardInput): Card {
  const d = x.decision;
  return {
    giveHash: x.giveHash,
    verdict: d.verdict,
    ...(d.checks ? { checks: Object.fromEntries((Object.keys(d.checks) as CheckId[]).sort(byId).map((id) => [id, d.checks![id]])) } : {}),
    ...(d.met !== undefined ? { met: d.met } : {}),
    ...(d.contact !== undefined ? { contact: d.contact } : {}),
    ...(d.facts !== undefined ? { facts: d.facts } : {}),
    ...(d.speaker ? { speaker: d.speaker } : {}),
    reasons: [...d.reasons],
    ...(x.consent ? { consent: x.consent } : {}),
    hops: x.hops,
    copies: x.copies,
    wrongGuessesBefore: x.wrongGuessesBefore,
    order: x.order,
    mode: x.decision.mode,
  };
}

/** keccak256 of the UTF-8 of `JSON.stringify(cards)`. The mod accepts any hash it ever published (H7). */
export function cardsHash(cards: readonly Card[]): Hex {
  return keccak256(toBytes(JSON.stringify(cards.map(makeCardOrdered))));
}

function makeCardOrdered(c: Card): Card {
  const { checks, met, contact, facts, speaker } = c;
  return makeCard({ ...c, decision: { verdict: c.verdict, ...(checks ? { checks } : {}), ...(met !== undefined ? { met } : {}), ...(contact !== undefined ? { contact } : {}), ...(facts !== undefined ? { facts } : {}), ...(speaker ? { speaker } : {}), reasons: c.reasons, mode: c.mode } });
}

export const TOP = 3;

/**
 * What the cards body opens to: the top checked cards (hashed), counts, and "show all"
 * can't-verify cards outside the hash. Every card shown passes the L4 check again; a violation
 * throws E_CARD_LEAK.
 */
export function cardsPlain(all: readonly Card[], o: { wrongGuesses: number; mode: CardMode; showAll?: boolean; top?: number }): CardsPlain {
  const ranked = rankCards(all);
  for (const c of ranked) if (c.verdict !== "fail") assertCardSafe(c);
  const top = ranked.filter((c) => c.verdict === "checked").slice(0, o.top ?? TOP);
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

/** One line for the screen, from the phrase table only: "checked · 2 of 3 checks met · check 1 met · …". */
export function renderCard(c: Card, lang: "en" | "ru" = "en"): string {
  const n = (k: keyof typeof COUNTER_WORDS, v: number) => COUNTER_WORDS[k][lang].replace("{n}", String(v));
  const parts = [
    VERDICT_WORDS[c.verdict][lang],
    ...(c.met !== undefined ? [MET_WORDS.met[lang].replace("{n}", String(c.met)).replace("{m}", String(Object.keys(c.checks ?? {}).length))] : []),
    ...(Object.entries(c.checks ?? {}) as [CheckId, keyof typeof CHECK_WORDS][]).map(([id, state]) => CHECK_WORDS[state][lang].replace("{n}", id.slice(1))),
    ...(c.facts !== undefined ? [FACTS_WORDS[String(c.facts) as "true" | "false"][lang]] : []),
    ...(c.contact !== undefined ? [CONTACT_WORDS[String(c.contact) as "true" | "false"][lang]] : []),
    ...(c.speaker ? [SPEAKER_WORDS[c.speaker][lang]] : []),
    ...c.reasons.filter((r) => r !== "code_only").map((r) => REASON_WORDS[r][lang]),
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
 * Five or more wrong answers before the card the award would pay and K awards nothing at the
 * deadline: an answer that came after so many guesses may be a guess too. Wrong answers after it
 * change nothing.
 */
export const AWARD_WRONG_BEFORE = 5;

/**
 * Whether the award at the deadline may pay this card: its hidden facts right by code, and a checked
 * card with every check met by the majority of the model's reads, and the contact if the rule asks
 * one. The award pays without a human, so it rests on what code checked and stays conservative
 * where the ranking does not: a card without hidden facts (`facts` absent) is never paid by it,
 * whatever the model said.
 */
export function awardsAs(c: Card): boolean {
  if (c.verdict !== "checked" || c.facts !== true || !c.checks) return false;
  const states = Object.values(c.checks);
  return states.length > 0 && states.every((s) => s === "met") && c.contact !== false;
}

/**
 * The card K may award at the deadline: the earliest card `awardsAs` takes, by order of arrival,
 * never one with fewer checks met or a can't-verify card. How many checks were met and who speaks
 * order the cards the raiser sees (rank.ts), never the award: a second knower who writes "it is me"
 * does not take it from the first.
 */
export function awardCard(cards: readonly Card[]): Card | undefined {
  let first: Card | undefined;
  for (const c of cards) if (awardsAs(c) && (!first || c.order < first.order)) first = c;
  return first;
}

/**
 * Two or more cards the award would take, each from a writer who says they are the person sought
 * (by the majority of the model's reads): two answers that each claim to be the one person. Code
 * cannot tell which is, and "it is me" moves no money, so K awards nothing at the deadline and the
 * Hand refunds at its expiry. The raiser still sees every card and may thank any of them.
 */
export function conflictingIdentity(cards: readonly Card[]): boolean {
  return cards.filter((c) => awardsAs(c) && c.speaker === "the_person").length >= 2;
}
