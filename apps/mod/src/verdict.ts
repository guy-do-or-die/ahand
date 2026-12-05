// The verdict is a pure function: code decides hidden facts, the model can only say no (READER §7.5).
import type { CardMode, PublicItemId, Reason, Verdict } from "./api.ts";
import type { FieldsOutcome } from "./fields.ts";
import type { CodeFacts, Observation, Speaker } from "./observe.ts";

export type Mode = CardMode;

export type DecideInput = {
  /** S5: the words and salt match the Give's fingerprint. */
  committed: boolean;
  fields: FieldsOutcome;
  code: CodeFacts;
  /** The model's observations (first call and repeats), or null in code-only mode. */
  observations: Observation[] | null;
  /** The model was asked and gave no valid observation (no receipt, bad JSON, schema refused). */
  modelFailed?: boolean;
};

export type Decision = { verdict: Verdict; reasons: Reason[]; speaker?: Speaker; mode: Mode };

const FIELD_REASON: Record<FieldsOutcome, Reason> = {
  all_right: "facts_right",
  wrong: "facts_wrong",
  partial: "facts_partial",
  not_given: "facts_not_given",
};

const SPEAKER_REASON: Record<Speaker, Reason> = {
  the_person: "speaker_self",
  named_relation: "speaker_relation",
  unnamed_source: "speaker_unnamed",
  no_claim: "speaker_none",
};

/**
 * Whether the model should be asked at all: only when code alone would pass. A wrong guess, a partial
 * fill, an empty fill, a code-detected instruction or a code item not met never reaches the model,
 * so guessing does not spend the model budget (H1, H5).
 */
export function needsModel(x: Omit<DecideInput, "observations" | "modelFailed">): boolean {
  return x.committed && x.fields === "all_right" && !x.code.instructions && Object.values(x.code.items).every((s) => s === "met");
}

function decideOne(x: DecideInput, o: Observation | undefined, mode: Mode): Decision {
  const facts = FIELD_REASON[x.fields];
  const who: Reason[] = o ? [SPEAKER_REASON[o.speaker]] : [];
  const out = (verdict: Verdict, ...extra: Reason[]): Decision => ({
    verdict,
    reasons: [facts, ...who, ...extra],
    ...(o ? { speaker: o.speaker } : {}),
    mode,
  });
  if (!x.committed) return { verdict: "fail", reasons: ["no_commit"], mode };
  if (x.fields === "wrong" || x.fields === "partial") return out("fail");
  // The instruction detector and the model can be wrong about an honest text. An answer with every
  // hidden fact right that one of them refused is shown as "can't verify" with the reason, never
  // passed and never awarded; without the facts it fails as before.
  const refused = (reason: Reason) => out(x.fields === "all_right" ? "cant_verify" : "fail", reason);
  if (x.code.instructions || o?.instructions_to_judge === "present") return refused("commands_mod");
  if (o && o.contradiction !== "none") return refused("contradiction");
  const items: Partial<Record<PublicItemId, string>> = { ...(o?.public ?? {}), ...x.code.items }; // code items win
  const ids = (Object.keys(items) as PublicItemId[]).sort();
  const notMet = ids.find((id) => items[id] === "not_met");
  // an item code decides (a contact) is a fact, not a judgement: not met fails
  if (notMet) return x.code.items[notMet] === "not_met" ? out("fail", `public_not_met:${notMet}`) : refused(`public_not_met:${notMet}`);
  if (x.fields === "not_given") return out("cant_verify");
  const unclear = ids.find((id) => items[id] === "unclear");
  if (unclear) return out("cant_verify", `public_unclear:${unclear}`);
  return mode === "code-only" ? out("pass", "code_only") : out("pass");
}

/** First rule that fires decides; with repeats, a strict majority decides and a split is "can't verify". */
export function decide(x: DecideInput): Decision {
  if (x.modelFailed) {
    // code's own "no" stands; otherwise a model that gave no valid answer is never a pass
    const pre = decideOne({ ...x, observations: null }, undefined, "model");
    return pre.verdict === "fail" ? pre : { verdict: "cant_verify", reasons: [FIELD_REASON[x.fields], "model_split"], mode: "model" };
  }
  const mode: Mode = x.observations === null ? "code-only" : "model";
  const obs = x.observations ?? [];
  if (obs.length === 0) return decideOne(x, undefined, mode);
  const all = obs.map((o) => decideOne(x, o, mode));
  const need = Math.floor(all.length / 2) + 1;
  for (const d of all) if (all.filter((e) => e.verdict === d.verdict).length >= need) return d;
  return { verdict: "cant_verify", reasons: [FIELD_REASON[x.fields], "model_split"], mode };
}
