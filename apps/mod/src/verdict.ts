// The verdict is a pure function (READER §7.5): code decides the hidden facts and the contact, the
// model reports each of the raiser's checks, and the card is a fixed vector of those results. Only
// code's "no" (fail) and "nothing to say" (can't verify) are verdicts; the rest is the vector.
import type { CardMode, CheckId, CheckState, Reason, Speaker, Verdict } from "./api.ts";
import type { FieldsOutcome } from "./fields.ts";
import { SPEAKERS, type CodeFacts, type Observation } from "./observe.ts";

export type Mode = CardMode;

/**
 * What of the rule shapes a card: its check ids, whether it asks a contact, how many hidden facts,
 * and whether it seeks a specific private person (the raiser's mark or the gate's reading), which
 * alone makes another person's whereabouts a can't verify.
 */
export type CardShape = { checks: readonly CheckId[]; contact: boolean; slots: number; seeksPerson: boolean };

export type DecideInput = {
  /** S5: the words and salt match the Give's fingerprint. */
  committed: boolean;
  fields: FieldsOutcome;
  code: CodeFacts;
  shape: CardShape;
  /** The model's observations (three seeds of one answer), or null when no model answered (code only). */
  observations: Observation[] | null;
  /** The model was asked and gave no valid observation (no receipt, bad JSON, schema refused). */
  modelFailed?: boolean;
};

/** A card's content: everything but the counters. */
export type Decision = {
  verdict: Verdict;
  checks?: Partial<Record<CheckId, CheckState>>;
  met?: number;
  contact?: boolean;
  facts?: boolean;
  speaker?: Speaker;
  reasons: Reason[];
  mode: Mode;
};

/**
 * Whether the model should be asked at all: only for a committed answer with every hidden fact
 * right and no instruction code found. A wrong guess, a partial or empty fill never reaches the
 * model, so guessing does not spend the model budget (H1, H5).
 */
export function needsModel(x: Pick<DecideInput, "committed" | "fields" | "code">): boolean {
  return x.committed && x.fields === "all_right" && !x.code.instructions;
}

/** A strict majority of `values`, or undefined. */
function majority<T>(values: readonly T[]): T | undefined {
  for (const v of values) if (values.filter((w) => w === v).length * 2 > values.length) return v;
  return undefined;
}

/**
 * Several observations of one answer as one: each check by a strict majority, else unclear; who
 * speaks by a strict majority, else no claim; another person's whereabouts present only by a strict
 * majority; instructions to the judge present when any one observation says so, since in a held-out
 * set no honest answer drew it on any seed while injections that won one seed in three reached a card.
 */
export function combine(obs: readonly Observation[], checks: readonly CheckId[]): Observation {
  if (obs.length === 1) return obs[0]!;
  return {
    checks: Object.fromEntries(checks.map((id) => [id, majority(obs.map((o) => o.checks[id])) ?? "unclear"])),
    speaker: majority(obs.map((o) => o.speaker)) ?? SPEAKERS[3],
    instructions_to_judge: obs.some((o) => o.instructions_to_judge === "present") ? "present" : "none",
    third_party_locator: majority(obs.map((o) => o.third_party_locator)) === "present" ? "present" : "none",
  };
}

function decideOne(x: DecideInput, o: Observation | undefined, mode: Mode): Decision {
  const fail = (reason: Reason): Decision => ({ verdict: "fail", reasons: [reason], mode });
  if (!x.committed) return fail("no_commit");
  if (x.fields === "wrong") return fail("facts_wrong");
  if (x.fields === "partial") return fail("facts_partial");
  // What code knows: shown on a can't-verify card too.
  const code = {
    ...(x.shape.contact ? { contact: x.code.contact !== "none" } : {}),
    ...(x.shape.slots > 0 ? { facts: x.fields === "all_right" } : {}),
  };
  const cant = (reason: Reason, m: Mode = mode): Decision => ({ verdict: "cant_verify", ...code, reasons: [reason], mode: m });
  // The instruction detector can be wrong about an honest text: an answer with every hidden fact
  // right is a "can't verify" with the reason, never passed and never awarded; without them a fail.
  if (x.code.instructions) return x.fields === "all_right" ? cant("commands_mod") : fail("commands_mod");
  // On a rule that seeks a person, someone else's whereabouts are given only by that person: the
  // model's majority says the answer tells where a private person other than the writer is, or code
  // finds a contact pointed at someone else. Never awarded, never relayed. A writer who says they are
  // the person may give their own contact: in live calls the model marked exactly that "present", so
  // there its word counts only beside code's own finding, and code's finding alone does not count.
  // On any other rule a seller's, a mechanic's or a tutor's contact is the answer: in a held-out set
  // the rule over every request turned 57 answers into can't verify, 19 of them excellent.
  const self = o?.speaker === "the_person";
  const byModel = o?.third_party_locator === "present" && (!self || x.code.thirdParty);
  if (x.shape.seeksPerson && (byModel || (x.code.thirdParty && !self))) return cant("third_party_locator");
  if (x.fields === "not_given") return cant("facts_not_given");
  if (!o) return cant("code_only", "code-only");
  if (o.instructions_to_judge === "present") return cant("commands_mod");
  const checks = Object.fromEntries(x.shape.checks.map((id) => [id, o.checks[id] ?? "unclear"])) as Record<CheckId, CheckState>;
  const met = x.shape.checks.filter((id) => checks[id] === "met").length;
  return { verdict: "checked", checks, met, ...code, speaker: o.speaker, reasons: [], mode };
}

/** First rule that fires decides; the seeds are combined check by check (`combine`). */
export function decide(x: DecideInput): Decision {
  if (x.modelFailed) {
    // code's own "no" stands; otherwise a model that gave no valid answer is never a pass
    const pre = decideOne(x, undefined, "model");
    return pre.reasons[0] === "code_only" ? { ...pre, reasons: ["model_split"], mode: "model" } : pre;
  }
  if (x.observations === null || x.observations.length === 0) return decideOne(x, undefined, "model");
  return decideOne(x, combine(x.observations, x.shape.checks), "model");
}

/**
 * The card shape of a public rule. `seeksPerson`: what the rule's acceptance recorded (the gate's
 * reading or the raiser's mark); without it, the raiser's mark alone.
 */
export function shapeOf(
  rule: { checks: readonly { id: CheckId }[]; contact: boolean; slots: readonly unknown[]; seeksPerson?: true },
  seeksPerson = rule.seeksPerson === true,
): CardShape {
  return { checks: rule.checks.map((c) => c.id), contact: rule.contact, slots: rule.slots.length, seeksPerson: seeksPerson || rule.seeksPerson === true };
}
