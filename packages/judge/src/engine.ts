/**
 * The judging core as the service calls it (packages/judge/src/{rule,sieve,model,cards}.ts).
 *
 * The service does the stages that need keys, relays and chains (S0 size, S1 unwrap, S2 gate,
 * S3 giveLink duplicate, S4 checkGive, S5 isAnswerOf, the Held receipt) and hands every admitted
 * answer here: S7 hidden fields by code, S8 junk, S9 budget, S10 redaction and the model, the
 * verdict, the card and its L4 self-check; then the ranking and the cardsHash.
 *
 * `transport` null is the code-only mode (MODEL=stub, C0); with Phala ACI the model can only veto.
 */
import type { Address, Hex } from "viem";

import type { Card, CardMode, CardsPlain, HiddenFields, PublicRule, Rule, RulesError, RulesSealed } from "./api.ts";
import { bestPass, cardsPlain } from "./cards.ts";
import { Budget, HandJudge, type Transport } from "./model.ts";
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
  /** Whether the verifier switched autoAward off (more than 10 wrong values on a slot). */
  autoAwardOff(): boolean;
  mode(): CardMode;
  judge(input: AnswerInput): Promise<Card | { drop: "junk" }>;
}

export interface Engine {
  readonly name: string;
  checkRule(sealed: RulesSealed, ctx: RuleContext): RuleResult;
  /** S6: the key exact duplicates share (normalised text and fields). */
  exactKey(text: string, fields: HiddenFields): string;
  newHand(o: { rule: Rule; handId: bigint; rewardUsd: number }): EngineHand;
  /** Top cards, counts and cardsHash (api.ts); throws if a card would leak (L4). */
  cardsPlain(cards: readonly Card[], hand: EngineHand): CardsPlain;
  /** The card `award` pays: the best pass, ties to the smaller order. */
  bestPass(cards: readonly Card[]): Card | undefined;
}

/** The core, with the model behind `transport` (null: code only) and one budget for the whole verifier. */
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
      const j = new HandJudge({ rule, handId: handId.toString(), rewardUsd, budget, transport: o.transport, now: o.now });
      return {
        wrongGuesses: () => j.wrongGuesses,
        autoAwardOff: () => !j.autoAwardOk,
        mode: () => j.mode,
        judge: (a) => j.judgeAnswer(a),
      };
    },
    cardsPlain: (cards, hand) => cardsPlain(cards, { wrongGuesses: hand.wrongGuesses(), mode: hand.mode(), showAll: true }),
    bestPass: (cards) => bestPass(cards),
  };
}
