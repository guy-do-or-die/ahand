/**
 * The mod's core as the service calls it (apps/mod/src/{rule,sieve,model,cards}.ts).
 *
 * The service does the stages that need keys, relays and chains (S0 size, S1 unwrap, S2 gate,
 * S3 giveLink duplicate, S4 checkGive, S5 isAnswerOf, the Held receipt) and hands every admitted
 * answer here: S7 hidden fields by code, S8 junk, S9 budget, S10 redaction and the model, the
 * verdict, the card and its L4 self-check; then the ranking and the cardsHash.
 *
 * `transport` null is the code-only mode: every answer with the facts right is a "can't verify".
 * With a model, the model reports each of the raiser's checks.
 */
import type { Address, Hex } from "viem";

import type { Card, CardMode, CardsPlain, HiddenFields, PublicRule, Rule, RulesError, RulesSealed } from "./api.ts";
import { cardsPlain, firstPass } from "./cards.ts";
import { Budget, HandMod, type Transport } from "./model.ts";
import { acceptRule } from "./rule.ts";
import { exactKey } from "./sieve.ts";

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
  text: string;
  fields: HiddenFields;
  giveHash: Hex;
  hops: number;
  seq: number;
  copies: number;
}

/** Per-Hand state the engine keeps (wrong guesses, budget, model); opaque to the service. */
export interface EngineHand {
  wrongGuesses(): number;
  /** Whether the award at the deadline is off for this Hand whatever its cards (once it is erased). */
  autoAwardOff(): boolean;
  mode(): CardMode;
  mod(input: AnswerInput): Promise<Card | { drop: "junk" }>;
  /** The model's receipt id for an answer it checked: never on a card, it goes to R with the reveal. */
  receiptOf?(giveHash: Hex): string | undefined;
}

export interface Engine {
  readonly name: string;
  checkRule(sealed: RulesSealed, ctx: RuleContext): RuleResult;
  /** S6: the key exact duplicates share (normalised text and fields). */
  exactKey(text: string, fields: HiddenFields): string;
  newHand(o: { rule: Rule; handId: bigint; rewardUsd: number }): EngineHand;
  /** Top cards, counts and cardsHash (api.ts); throws if a card would leak (L4). */
  cardsPlain(cards: readonly Card[], hand: EngineHand): CardsPlain;
  /** The card `award` may pay: the earliest pass (cards.ts `firstPass`). */
  firstPass(cards: readonly Card[]): Card | undefined;
}

/** The core, with the model behind `transport` (null: code only) and one budget for the whole mod. */
export function coreEngine(o: { transport: Transport | null; budget?: Budget; now: () => number }): Engine {
  const budget = o.budget ?? new Budget();
  return {
    name: o.transport ? "core+model" : "core",
    checkRule(sealed, ctx) {
      const r = acceptRule(sealed, ctx);
      return r.ok ? { ok: true, rule: r.rule, publicRule: r.publicRule } : r;
    },
    exactKey: (text, fields) => exactKey(text, fields as Record<string, string>),
    newHand({ rule, handId, rewardUsd }) {
      const j = new HandMod({ rule, handId: handId.toString(), rewardUsd, budget, transport: o.transport, now: o.now });
      return {
        wrongGuesses: () => j.wrongGuesses,
        autoAwardOff: () => false,
        mode: () => j.mode,
        mod: (a) => j.checkAnswer(a),
        receiptOf: (giveHash) => j.receiptOf(giveHash),
      };
    },
    cardsPlain: (cards, hand) => cardsPlain(cards, { wrongGuesses: hand.wrongGuesses(), mode: hand.mode(), showAll: true }),
    firstPass: (cards) => firstPass(cards),
  };
}
