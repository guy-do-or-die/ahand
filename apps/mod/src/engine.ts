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

import type { Card, CardMode, CardsPlain, GateBody, GateBy, HiddenFields, PublicRule, Rule, RulesError, RulesSealed, SuggestError } from "./api.ts";
import { awardCard, cardsPlain } from "./cards.ts";
import { GATE_READS, GateCache, runGate, type GateResult } from "./gate.ts";
import { Budget, effortOf, HandMod, MODELS, type ModelSpec, type Transport } from "./model.ts";
import { acceptRule, checkPublicRule } from "./rule.ts";
import { SuggestLimits, suggestChecks, type Suggested } from "./suggest.ts";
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
  /** The Hand's id: POST /v1/rules runs the gate's model at most GATE_RUNS_PER_HAND times an hour for it. */
  handId?: string;
}

/**
 * POST /v1/rules runs the gate's model at most this many times an hour for one Hand: a rule is
 * fixed by its hash on chain, so more runs only repeat one that did not answer.
 */
export const GATE_RUNS_PER_HAND = { max: 5, windowSec: 3600 } as const;

/** `gate`: which gate passed it, the model or the stand-in's keyword list; `seeksPerson`: the raiser's mark or the gate's reading. */
export type RuleResult = { ok: true; rule: Rule; publicRule: PublicRule; gate: GateBy; seeksPerson: boolean } | { ok: false; error: RulesError; reason?: string };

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
  /** A revision replaced the answer `giveHash`: its wrong guess no longer counts; whether it was one (revise.ts). */
  forget?(giveHash: Hex): boolean;
}

export interface Engine {
  readonly name: string;
  /** The code checks (rule.ts `acceptRule`), then the probe gate (gate.ts), one model call. */
  checkRule(sealed: RulesSealed, ctx: RuleContext): Promise<RuleResult>;
  /** S6: the key exact duplicates share (normalised text and fields). */
  exactKey(text: string, fields: HiddenFields): string;
  /** `seeksPerson`: as the rule's acceptance recorded it (RuleResult); without it, the raiser's mark alone. */
  newHand(o: { rule: Rule; handId: bigint; rewardUsd: number; seeksPerson?: boolean }): EngineHand;
  /** Every card in one ranked list, counts and cardsHash (api.ts); throws if a card would leak (L4). */
  cardsPlain(cards: readonly Card[], hand: EngineHand): CardsPlain;
  /** The card `award` may pay: the earliest with every check met (cards.ts `awardCard`). */
  awardCard(cards: readonly Card[]): Card | undefined;
  /** POST /v1/suggest: checks for a question, within the client's limit and the day's suggestion budget. `now`: the host's seconds. */
  suggest(question: unknown, client: string, now: number): Promise<Suggested>;
  /** POST /v1/gate: the gate's answer for a public rule's text before the raise, kept for POST /v1/rules. Limited as `suggest`. */
  pregate(ruleText: unknown, client: string, now: number): Promise<{ ok: true; body: GateBody } | { ok: false; error: SuggestError }>;
}

/** The most bytes of a public rule's text POST /v1/gate reads: five checks, two labels and the question fit. */
export const MAX_PUBLIC_RULE_BYTES = 4 * 1024;

/** The core, with the model behind `transport` (null: code only) and one budget for the whole mod. */
export function coreEngine(o: {
  transport: Transport | null;
  budget?: Budget;
  model?: ModelSpec;
  /** The chain's block time, seconds: the answers' budget. */
  now: () => number;
  /** The host's seconds: the suggestion and gate limits and the gate's cache. */
  hostNow?: () => number;
  suggestLimits?: SuggestLimits;
  gateCache?: GateCache;
}): Engine {
  const budget = o.budget ?? new Budget();
  const model: ModelSpec = o.model ?? MODELS.gptOss120b;
  const extra = effortOf(model, "observe");
  const limits = o.suggestLimits ?? new SuggestLimits(budget);
  const cache = o.gateCache ?? new GateCache();
  const hostNow = o.hostNow ?? (() => Math.floor(Date.now() / 1000));
  // The gate thinks harder than an observation: at low effort its classes flipped between runs.
  const gateExtra = effortOf(model, "gate");
  /** The gate's model runs for each Hand in the last window (POST /v1/rules), at most 10 000 Hands remembered. */
  const handRuns = new Map<string, number[]>();
  /** Counts one run for `handId` if it may go. */
  const mayRun = (handId: string, now: number): boolean => {
    const recent = (handRuns.get(handId) ?? []).filter((t) => now - t < GATE_RUNS_PER_HAND.windowSec);
    if (recent.length >= GATE_RUNS_PER_HAND.max) return false;
    handRuns.delete(handId);
    handRuns.set(handId, [...recent, now]);
    while (handRuns.size > 10_000) handRuns.delete(handRuns.keys().next().value!);
    return true;
  };
  /**
   * The gate for a public rule's text: kept for a day, so a rule asked before the raise gets the
   * same answer after it, and a model that did not answer for a minute. With `handId`, a run of the
   * model counts against that Hand's runs, and past them the gate is "gate-unavailable" unrun.
   */
  const gate = async (text: string, rule: PublicRule, handId?: string): Promise<GateResult> => {
    const now = hostNow();
    const kept = cache.get(text, now);
    if (kept) return kept;
    if (handId !== undefined && o.transport && !mayRun(handId, now)) return { ok: false, error: "gate-unavailable", usd: 0, charge: 0 };
    const g = await runGate({ rule, transport: o.transport, model, extra: gateExtra });
    cache.set(text, g, now);
    return g;
  };
  return {
    name: o.transport ? "core+model" : "core",
    async checkRule(sealed, ctx) {
      const r = acceptRule(sealed, ctx);
      if (!r.ok) return r;
      // At most one call per Hand raised on chain with this mod, none when the same public rule was
      // asked before the raise: counted in the day's spend, never refused by it, so a spent day
      // cannot block a raise.
      const g = await gate(JSON.stringify(r.publicRule), r.publicRule, ctx.handId);
      if (g.charge > 0) budget.spendDay(g.charge, o.now());
      return g.ok
        ? { ok: true, rule: r.rule, publicRule: r.publicRule, gate: g.by, seeksPerson: g.seeksPerson }
        : { ok: false, error: g.error, ...(g.reason ? { reason: g.reason } : {}) };
    },
    exactKey: (text, fields) => exactKey(text, fields as Record<string, string>),
    newHand({ rule, handId, rewardUsd, seeksPerson }) {
      const j = new HandMod({ rule, handId: handId.toString(), rewardUsd, budget, transport: o.transport, model, now: o.now, ...(seeksPerson !== undefined ? { seeksPerson } : {}) });
      return {
        wrongGuesses: () => j.wrongGuesses,
        autoAwardOff: () => false,
        mode: () => j.mode,
        mod: (a) => j.checkAnswer(a),
        receiptOf: (giveHash) => j.receiptOf(giveHash),
        forget: (giveHash) => j.forget(giveHash),
      };
    },
    cardsPlain: (cards, hand) => cardsPlain(cards, { wrongGuesses: hand.wrongGuesses(), mode: hand.mode() }),
    awardCard: (cards) => awardCard(cards),
    suggest: (question, client, now) => suggestChecks({ question, client, now, transport: o.transport, model, limits, extra }),
    async pregate(ruleText, client, now) {
      if (typeof ruleText !== "string" || new TextEncoder().encode(ruleText).length > MAX_PUBLIC_RULE_BYTES) return { ok: false, error: "bad-request" };
      let rule: PublicRule;
      try {
        rule = JSON.parse(ruleText) as PublicRule;
      } catch {
        return { ok: false, error: "bad-request" };
      }
      const code = checkPublicRule(rule);
      if (!code.ok) return { ok: true, body: { ok: false, error: code.error } };
      const kept = cache.get(ruleText, hostNow());
      // a model call is limited and reserved before it goes; a kept answer or the keyword list costs nothing
      const limited = !kept && o.transport !== null && !model.free;
      if (limited) {
        const may = limits.take(client, now, GATE_READS);
        if (may !== "ok") return { ok: false, error: may };
      }
      const g = kept ?? (await gate(ruleText, rule));
      if (limited) limits.spend(g.charge, now, GATE_READS);
      return { ok: true, body: g.ok ? { ok: true, gate: g.by, seeksPerson: g.seeksPerson } : { ok: false, error: g.error, ...(g.reason ? { reason: g.reason } : {}) } };
    },
  };
}
