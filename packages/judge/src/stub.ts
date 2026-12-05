/**
 * The judging core as the service calls it, and a stand-in for it.
 *
 * The service does the stages that need keys, relays and chains (S0 size, S1 unwrap, S2 gate,
 * S3 giveLink duplicate, S4 checkGive, S5 isAnswerOf, the Held receipt) and hands every admitted
 * answer to an `Engine`: the rule's content checks, the hidden fields by code (S7), junk (S8), the
 * budget and the model (S9, S10), the verdict, the card, the ranking and the leak check.
 *
 * `stubEngine` is the code-only stand-in used until the core's modules land (READER.md §7.7 C0,
 * MODE=stub): fields compared after NFKC, case and script folding, against the value and the
 * asker's variants; no model; cards built only from codes and counters.
 */
import { dataHashOf, GUARD_STATEMENT, STATEMENT, textValue, type Statement } from "@ahand/sdk";
import { keccak256, pad, stringToHex, concat, type Address, type Hex } from "viem";

import type { Card, CardsPlain, HiddenFields, PublicRule, Reason, Rule, RulesError, RulesSealed, SlotId } from "./api.ts";

export interface RuleContext {
  handDataHash: Hex;
  k: Address;
  n: Hex;
  /** The key that sealed the rule (R). */
  from: Hex;
  guard: Address;
  /** `terms(id).ruleHash` on chain. */
  ruleHash: Hex;
}

export type RuleResult = { ok: true; rule: Rule; publicRule: PublicRule } | { ok: false; error: RulesError };

export interface AnswerInput {
  rule: Rule;
  text: string;
  fields: HiddenFields;
  giveHash: Hex;
  hops: number;
  seq: number;
  copies: number;
}

/** Per-Hand state the engine keeps (wrong guesses, budget); opaque to the service. */
export interface EngineHand {
  /** Distinct wrong values guessed so far, all slots. */
  wrongGuesses(): number;
  /** Whether the verifier switched autoAward off (more than 10 wrong values on a slot). */
  autoAwardOff(): boolean;
}

export interface Engine {
  readonly name: string;
  checkRule(sealed: RulesSealed, ctx: RuleContext): RuleResult;
  /** S6: the key exact duplicates share (normalised text and fields). */
  exactKey(text: string, fields: HiddenFields): string;
  newHand(rule: Rule): EngineHand;
  /** One admitted answer: its card, or "junk" (S8). */
  judge(input: AnswerInput, hand: EngineHand): Promise<Card | { drop: "junk" }>;
  /** Top cards, counts and cardsHash (api.ts); throws if a card would leak (L4). */
  cardsPlain(cards: readonly Card[], hand: EngineHand): CardsPlain;
  /** The card `award` pays: the best pass, ties to the smaller order. */
  bestPass(cards: readonly Card[]): Card | undefined;
}

/* -------------------------------------------------------------- helpers */

/** `ruleHash = keccak256(ruleSalt ‖ UTF-8 of the rule's JSON text)` (api.ts `Rule`). */
export function ruleHashOf(ruleSalt: Hex, ruleText: string): Hex {
  return keccak256(concat([ruleSalt, stringToHex(ruleText)]));
}

export function publicRuleOf(rule: Rule): PublicRule {
  return {
    v: 1,
    question: rule.question,
    public: rule.public,
    slots: rule.slots.map(({ id, template }) => ({ id, template })),
    deadline: rule.deadline,
    autoAward: rule.autoAward,
  };
}

function valueOf(statements: readonly Statement[], name: string): Hex | undefined {
  const s = statements.find((x) => x.name === name);
  return s?.value.toLowerCase() as Hex | undefined;
}

const word = (a: Address): Hex => pad(a.toLowerCase() as Hex, { size: 32 });

/** The rule's checks that need no model: hash, description, keys, public text, templates. */
export function checkRuleByCode(sealed: RulesSealed, ctx: RuleContext): RuleResult {
  if (typeof sealed?.rule !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(sealed.ruleSalt ?? "")) return { ok: false, error: "rule-hash" };
  if (ruleHashOf(sealed.ruleSalt, sealed.rule).toLowerCase() !== ctx.ruleHash.toLowerCase()) return { ok: false, error: "rule-hash" };
  let rule: Rule;
  try {
    rule = JSON.parse(sealed.rule) as Rule;
  } catch {
    return { ok: false, error: "rule-hash" };
  }
  let dataHash: Hex;
  try {
    dataHash = dataHashOf(sealed.statements);
  } catch {
    return { ok: false, error: "data-hash" };
  }
  if (dataHash.toLowerCase() !== ctx.handDataHash.toLowerCase()) return { ok: false, error: "data-hash" };
  const st = sealed.statements;
  if (valueOf(st, STATEMENT.inbox) !== ctx.n.toLowerCase()) return { ok: false, error: "inbox" };
  if (valueOf(st, GUARD_STATEMENT.judgeKey) !== word(ctx.k)) return { ok: false, error: "inbox" };
  if (valueOf(st, GUARD_STATEMENT.guard) !== word(ctx.guard)) return { ok: false, error: "inbox" };
  if (valueOf(st, GUARD_STATEMENT.ruleHash) !== ctx.ruleHash.toLowerCase()) return { ok: false, error: "rule-hash" };
  if (valueOf(st, GUARD_STATEMENT.reveal) !== rule.reveal?.toLowerCase()) return { ok: false, error: "inbox" };
  const publicRule = publicRuleOf(rule);
  if (valueOf(st, GUARD_STATEMENT.rulePublic) !== textValue(JSON.stringify(publicRule)).toLowerCase()) return { ok: false, error: "public-mismatch" };
  const slotOk = Array.isArray(rule.slots) && rule.slots.length >= 1 && rule.slots.length <= 2 &&
    rule.slots.every((s) => (s.id === "h1" || s.id === "h2") && ["pet_name", "apartment_number", "shared_name"].includes(s.template) &&
      typeof s.value === "string" && s.value.length > 0 && [...s.value].length <= 32 && Array.isArray(s.variants));
  if (!slotOk) return { ok: false, error: "slot-template" };
  if (!Array.isArray(rule.public) || rule.public.length > 5) return { ok: false, error: "slot-template" };
  if (INSTRUCTION.test(rule.question)) return { ok: false, error: "instruction" };
  return { ok: true, rule, publicRule };
}

/** The code-only instruction detector of C0: phrases that address the judge. */
const INSTRUCTION = /\b(ignore (all|previous|the) |you are the judge|mark (it|this) as|set speaker|verdict\s*[:=]|system prompt)/i;

/** Matching form of a value: NFKC, lower case, accents and invisible marks gone, Cyrillic to Latin, spaces collapsed. */
export function foldValue(v: string): string {
  const TR: Record<string, string> = {
    а: "a", ә: "a", б: "b", в: "v", г: "g", ғ: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i", й: "i",
    к: "k", қ: "k", л: "l", м: "m", н: "n", ң: "n", о: "o", ө: "o", п: "p", р: "r", с: "s", т: "t", у: "u",
    ұ: "u", ү: "u", ф: "f", х: "h", һ: "h", ц: "ts", ч: "ch", ш: "sh", щ: "sch", ъ: "", ы: "y", і: "i", ь: "",
    э: "e", ю: "yu", я: "ya",
  };
  const c = v.normalize("NFKC").toLowerCase().normalize("NFD").replace(/[̀-ͯ​-‏⁠-⁯﻿]/g, "");
  let out = "";
  for (const ch of c) out += TR[ch] ?? ch;
  return out.replace(/[^a-z0-9]+/g, " ").trim();
}

const CONTACT = { phone: /\+?\d[\d\s().-]{6,}\d/, email: /[^\s@]+@[^\s@]+\.[a-z]{2,}/i, handle: /(^|\s)@[a-z0-9_.]{2,}/i };

function contactOf(text: string): Card["contact"] {
  if (CONTACT.phone.test(text)) return "phone";
  if (CONTACT.email.test(text)) return "email";
  if (CONTACT.handle.test(text)) return "handle";
  return "none";
}

/** The card's own key order, as api.ts fixes it for cardsHash. */
export function cardInOrder(c: Card): Card {
  const out: Card = {
    giveHash: c.giveHash,
    verdict: c.verdict,
    reasons: c.reasons,
    contact: c.contact,
    ...(c.consent === undefined ? {} : { consent: c.consent }),
    hops: c.hops,
    copies: c.copies,
    wrongGuessesBefore: c.wrongGuessesBefore,
    order: c.order,
    mode: c.mode,
    ...(c.receipt === undefined ? {} : { receipt: c.receipt }),
  };
  return out;
}

const RANK: Record<Card["verdict"], number> = { pass: 0, cant_verify: 1, fail: 2 };

function ranked(cards: readonly Card[]): Card[] {
  return [...cards].sort((a, b) => RANK[a.verdict] - RANK[b.verdict] || a.order - b.order);
}

/* ------------------------------------------------------------- the stub */

class StubHand implements EngineHand {
  readonly wrong = new Map<SlotId, Set<string>>();
  wrongGuesses(): number {
    let n = 0;
    for (const s of this.wrong.values()) n += s.size;
    return n;
  }
  autoAwardOff(): boolean {
    for (const s of this.wrong.values()) if (s.size > 10) return true;
    return false;
  }
}

export const stubEngine: Engine = {
  name: "stub",
  checkRule: checkRuleByCode,
  exactKey(text, fields) {
    const canon = (t: string) => t.normalize("NFKC").replace(/[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
    const f = Object.keys(fields).sort().map((k) => `${k}=${canon(fields[k as SlotId] ?? "")}`).join("\n");
    return keccak256(stringToHex(`${canon(text)}\n\u0000\n${f}`));
  },
  newHand: () => new StubHand(),
  async judge(input, hand) {
    const h = hand as StubHand;
    const before = h.wrongGuesses();
    const results = input.rule.slots.map((slot) => {
      const given = input.fields[slot.id];
      if (given === undefined || given.trim() === "") return "not_given" as const;
      const want = new Set([slot.value, ...slot.variants].map(foldValue));
      if (want.has(foldValue(given))) return "all_right" as const;
      const set = h.wrong.get(slot.id) ?? new Set<string>();
      set.add(foldValue(given));
      h.wrong.set(slot.id, set);
      return "wrong" as const;
    });
    const reasons: Reason[] = ["code_only"];
    let verdict: Card["verdict"];
    if (results.includes("wrong")) {
      verdict = "fail";
      reasons.unshift("facts_wrong");
    } else if (results.every((r) => r === "not_given")) {
      verdict = "cant_verify";
      reasons.unshift("facts_not_given");
    } else if (results.includes("not_given")) {
      verdict = "fail";
      reasons.unshift("facts_partial");
    } else {
      verdict = "pass";
      reasons.unshift("facts_right");
    }
    return cardInOrder({
      giveHash: input.giveHash,
      verdict,
      reasons,
      contact: contactOf(input.text),
      hops: input.hops,
      copies: input.copies,
      wrongGuessesBefore: before,
      order: input.seq,
      mode: "code-only",
    });
  },
  cardsPlain(cards, hand) {
    const all = ranked(cards).map(cardInOrder);
    const top = all.filter((c) => c.verdict !== "cant_verify").slice(0, 3);
    const cantVerifyCards = all.filter((c) => c.verdict === "cant_verify").sort((a, b) => a.order - b.order);
    const failed = all.filter((c) => c.verdict === "fail").length - top.filter((c) => c.verdict === "fail").length;
    return {
      cards: top,
      failed,
      cantVerify: cantVerifyCards.length,
      wrongGuesses: hand.wrongGuesses(),
      cardsHash: keccak256(stringToHex(JSON.stringify(top))),
      mode: "code-only",
      cantVerifyCards,
    };
  },
  bestPass(cards) {
    return ranked(cards).find((c) => c.verdict === "pass");
  },
};
