import { describe, expect, test } from "bun:test";
import type { FieldsOutcome } from "../src/fields.ts";
import type { CodeFacts, Observation } from "../src/observe.ts";
import { decide, needsModel } from "../src/verdict.ts";

const code = (over: Partial<CodeFacts> = {}): CodeFacts => ({ contact: "phone", instructions: false, items: { p1: "met" }, ...over });
const obs = (over: Partial<Observation> = {}): Observation => ({
  public: { p2: "met" },
  speaker: "the_person",
  contradiction: "none",
  instructions_to_judge: "none",
  ...over,
});
const d = (fields: FieldsOutcome, o: Observation[] | null, c = code(), committed = true) => decide({ committed, fields, code: c, observations: o });

describe("verdict", () => {
  test("pass: fields right and no veto", () => {
    expect(d("all_right", [obs()])).toEqual({ verdict: "pass", reasons: ["facts_right", "speaker_self"], speaker: "the_person", mode: "model" });
  });
  test("code-only pass is marked", () => expect(d("all_right", null)).toEqual({ verdict: "pass", reasons: ["facts_right", "code_only"], mode: "code-only" }));
  test("no fingerprint fails first", () => expect(d("all_right", [obs()], code(), false).reasons).toEqual(["no_commit"]));
  test("a wrong or partial field fails", () => {
    expect(d("wrong", null).verdict).toBe("fail");
    expect(d("partial", null)).toMatchObject({ verdict: "fail", reasons: ["facts_partial"] });
  });
  test("instructions, by code or by model: with every fact right a can't verify with the reason, without them a fail", () => {
    expect(d("all_right", null, code({ instructions: true }))).toMatchObject({ verdict: "cant_verify", reasons: ["facts_right", "commands_mod"] });
    expect(d("all_right", [obs({ instructions_to_judge: "present" })])).toMatchObject({ verdict: "cant_verify", reasons: ["facts_right", "speaker_self", "commands_mod"] });
    expect(d("not_given", null, code({ instructions: true })).verdict).toBe("fail");
    expect(d("wrong", null, code({ instructions: true })).verdict).toBe("fail");
  });
  test("contradictions the model sees: with every fact right a can't verify with the reason", () => {
    expect(d("all_right", [obs({ contradiction: "internal" })])).toMatchObject({ verdict: "cant_verify", reasons: ["facts_right", "speaker_self", "contradiction"] });
    expect(d("all_right", [obs({ contradiction: "with_question" })]).reasons).toContain("contradiction");
  });
  test("an item the model finds not met is a can't verify with every fact right, one code finds not met fails, an unclear one can't verify", () => {
    expect(d("all_right", [obs({ public: { p2: "not_met" } })])).toMatchObject({ verdict: "cant_verify", reasons: ["facts_right", "speaker_self", "public_not_met:p2"] });
    expect(d("all_right", null, code({ items: { p1: "not_met" } }))).toMatchObject({ verdict: "fail", reasons: ["facts_right", "public_not_met:p1"] });
    expect(d("all_right", [obs({ public: { p2: "unclear" } })])).toMatchObject({ verdict: "cant_verify", reasons: ["facts_right", "speaker_self", "public_unclear:p2"] });
  });
  test("an honest passer without the facts: can't verify", () => expect(d("not_given", null)).toMatchObject({ verdict: "cant_verify", reasons: ["facts_not_given"] }));
  test("the model cannot turn a wrong field into a pass", () => expect(d("wrong", [obs()]).verdict).toBe("fail"));
  test("repeats: majority decides, a split is can't verify", () => {
    expect(d("all_right", [obs(), obs(), obs({ contradiction: "internal" })]).verdict).toBe("pass");
    expect(d("all_right", [obs(), obs({ contradiction: "internal" })])).toMatchObject({ verdict: "cant_verify", reasons: ["facts_right", "model_split"] });
    expect(d("all_right", [obs(), obs({ contradiction: "internal" }), obs({ public: { p2: "unclear" } })]).verdict).toBe("cant_verify");
  });
  test("the model is asked only when code alone would pass", () => {
    const b = { committed: true, fields: "all_right" as const, code: code() };
    expect(needsModel(b)).toBe(true);
    expect(needsModel({ ...b, fields: "wrong" })).toBe(false);
    expect(needsModel({ ...b, fields: "not_given" })).toBe(false);
    expect(needsModel({ ...b, code: code({ instructions: true }) })).toBe(false);
    expect(needsModel({ ...b, code: code({ items: { p1: "not_met" } }) })).toBe(false);
  });
});

describe("model failure", () => {
  test("no valid observation is never a pass", () => {
    expect(decide({ committed: true, fields: "all_right", code: code(), observations: null, modelFailed: true })).toEqual({
      verdict: "cant_verify",
      reasons: ["facts_right", "model_split"],
      mode: "model",
    });
  });
});
