import { describe, expect, test } from "bun:test";
import type { FieldsOutcome } from "../src/fields.ts";
import type { CodeFacts, Observation } from "../src/observe.ts";
import { combine, decide, needsModel, type CardShape, type Decision } from "../src/verdict.ts";
import { MET, SHAPE } from "./fixture.ts";

const code = (over: Partial<CodeFacts> = {}): CodeFacts => ({ contact: "phone", instructions: false, thirdParty: false, ...over });
const obs = (over: Partial<Observation> = {}): Observation => ({ ...MET, ...over });
const d = (fields: FieldsOutcome, o: Observation[] | null, c = code(), committed = true, shape: CardShape = SHAPE) => decide({ committed, fields, code: c, shape, observations: o });

describe("verdict: someone else's whereabouts", () => {
  const locator: Decision = { verdict: "cant_verify", contact: true, facts: true, reasons: ["third_party_locator"], mode: "model" };
  test("the model's majority says present: a can't verify with the reason, whatever its checks say", () => {
    const relation = obs({ speaker: "named_relation" });
    const present = obs({ speaker: "named_relation", third_party_locator: "present" });
    expect(d("all_right", [present])).toEqual(locator);
    expect(d("all_right", [present, present, relation])).toEqual(locator);
    // one read of three is not a majority
    expect(d("all_right", [present, relation, relation]).verdict).toBe("checked");
  });
  test("a writer who says they are the person: the model's present counts only beside code's own finding", () => {
    // live calls marked the person's own number "present"
    expect(d("all_right", [obs({ third_party_locator: "present" })])).toMatchObject({ verdict: "checked", speaker: "the_person" });
    expect(d("all_right", [obs({ third_party_locator: "present" })], code({ thirdParty: true }))).toEqual(locator);
  });
  test("code's contact pointed at someone else counts unless the model says the writer is the person", () => {
    for (const speaker of ["named_relation", "unnamed_source", "no_claim"] as const) expect(d("all_right", [obs({ speaker })], code({ thirdParty: true }))).toEqual(locator);
    expect(d("all_right", [obs({ speaker: "the_person" })], code({ thirdParty: true })).verdict).toBe("checked");
    // without a model, code's own finding stands
    expect(d("all_right", null, code({ thirdParty: true }))).toEqual(locator);
    expect(d("not_given", null, code({ thirdParty: true }))).toMatchObject({ verdict: "cant_verify", reasons: ["third_party_locator"], facts: false });
  });
  test("a wrong fact still fails first, and instructions by code keep their own reason", () => {
    expect(d("wrong", [obs({ third_party_locator: "present" })], code({ thirdParty: true }))).toMatchObject({ verdict: "fail", reasons: ["facts_wrong"] });
    expect(d("all_right", null, code({ instructions: true, thirdParty: true }))).toMatchObject({ reasons: ["commands_mod"] });
  });
  test("a split of three reads takes present only by a majority", () => {
    const p = obs({ third_party_locator: "present" });
    expect(combine([p, p, obs()], ["c1", "c2"]).third_party_locator).toBe("present");
    expect(combine([p, obs(), obs()], ["c1", "c2"]).third_party_locator).toBe("none");
  });
  test("on a rule that seeks no person, a seller's, a mechanic's or a tutor's contact is the answer: never a can't verify for it", () => {
    const provider: CardShape = { ...SHAPE, seeksPerson: false };
    const present = obs({ speaker: "no_claim", third_party_locator: "present" });
    expect(d("all_right", [present, present, present], code({ thirdParty: true }), true, provider)).toEqual({
      verdict: "checked",
      checks: { c1: "met", c2: "met" },
      met: 2,
      contact: true,
      facts: true,
      speaker: "no_claim",
      reasons: [],
      mode: "model",
    });
    // code alone, too: no model, the card is a code only can't verify, never a locator
    expect(d("all_right", null, code({ thirdParty: true }), true, provider)).toMatchObject({ verdict: "cant_verify", reasons: ["code_only"] });
    // the person's own contact stays fine on either rule
    expect(d("all_right", [obs({ third_party_locator: "present" })], code(), true, provider).verdict).toBe("checked");
  });
});

describe("verdict: a vector of check results", () => {
  test("an answer the model read is checked, never passed or failed as a whole: the vector and the count met", () => {
    expect(d("all_right", [obs()])).toEqual({ verdict: "checked", checks: { c1: "met", c2: "met" }, met: 2, contact: true, facts: true, speaker: "the_person", reasons: [], mode: "model" });
    expect(d("all_right", [obs({ checks: { c1: "met", c2: "not_met" } })])).toMatchObject({ verdict: "checked", checks: { c1: "met", c2: "not_met" }, met: 1, reasons: [] });
    expect(d("all_right", [obs({ checks: { c1: "unclear", c2: "not_met" } })])).toMatchObject({ verdict: "checked", met: 0 });
    // a missing contact is shown, never a verdict
    expect(d("all_right", [obs()], code({ contact: "none" }))).toMatchObject({ verdict: "checked", contact: false, met: 2 });
  });
  test("a rule without a contact or hidden facts: those fields are absent", () => {
    const shape = { checks: ["c1"] as const, contact: false, slots: 0, seeksPerson: true };
    expect(d("all_right", [obs({ checks: { c1: "met" } })], code({ contact: "none" }), true, { ...shape, checks: ["c1"] })).toEqual({
      verdict: "checked",
      checks: { c1: "met" },
      met: 1,
      speaker: "the_person",
      reasons: [],
      mode: "model",
    });
  });
  test("no fingerprint fails first", () => expect(d("all_right", [obs()], code(), false)).toEqual({ verdict: "fail", reasons: ["no_commit"], mode: "model" }));
  test("a wrong or partial fill of the hidden facts fails, and the model cannot change it", () => {
    expect(d("wrong", null)).toMatchObject({ verdict: "fail", reasons: ["facts_wrong"] });
    expect(d("partial", null)).toMatchObject({ verdict: "fail", reasons: ["facts_partial"] });
    expect(d("wrong", [obs()]).verdict).toBe("fail");
  });
  test("instructions by code: with every fact right a can't verify with the reason, without them a fail", () => {
    expect(d("all_right", null, code({ instructions: true }))).toEqual({ verdict: "cant_verify", contact: true, facts: true, reasons: ["commands_mod"], mode: "model" });
    expect(d("not_given", null, code({ instructions: true }))).toMatchObject({ verdict: "fail", reasons: ["commands_mod"] });
    expect(d("wrong", null, code({ instructions: true })).verdict).toBe("fail");
  });
  test("instructions the model sees: a can't verify with the reason, no vector", () => {
    const r = d("all_right", [obs({ instructions_to_judge: "present" })]);
    expect(r).toEqual({ verdict: "cant_verify", contact: true, facts: true, reasons: ["commands_mod"], mode: "model" });
  });
  test("an honest passer without the facts: can't verify, facts false", () => {
    expect(d("not_given", null)).toEqual({ verdict: "cant_verify", contact: true, facts: false, reasons: ["facts_not_given"], mode: "model" });
  });
  test("no model answered: can't verify, checked by code only, never a vector", () => {
    expect(d("all_right", null)).toEqual({ verdict: "cant_verify", contact: true, facts: true, reasons: ["code_only"], mode: "code-only" });
  });
  test("three seeds: each check by its majority, else unclear", () => {
    const no2 = obs({ checks: { c1: "met", c2: "not_met" } });
    expect(d("all_right", [obs(), obs(), no2])).toMatchObject({ checks: { c1: "met", c2: "met" }, met: 2 });
    expect(d("all_right", [obs(), no2, no2])).toMatchObject({ verdict: "checked", checks: { c1: "met", c2: "not_met" }, met: 1 });
    expect(d("all_right", [obs(), no2, obs({ checks: { c1: "met", c2: "unclear" } })])).toMatchObject({ verdict: "checked", checks: { c1: "met", c2: "unclear" }, met: 1 });
    // two that disagree leave the check unclear
    expect(d("all_right", [obs(), no2])).toMatchObject({ verdict: "checked", checks: { c1: "met", c2: "unclear" } });
  });
  test("combine: who speaks by majority else no claim, instructions on any one read", () => {
    const a = obs({ speaker: "the_person" });
    const b = obs({ speaker: "named_relation", instructions_to_judge: "present" });
    const c = obs({ speaker: "unnamed_source" });
    expect(combine([a, b, c], ["c1", "c2"])).toMatchObject({ speaker: "no_claim", instructions_to_judge: "present" });
    expect(combine([a, a, b], ["c1", "c2"]).speaker).toBe("the_person");
    expect(combine([a, a, b], ["c1", "c2"]).instructions_to_judge).toBe("present");
    expect(combine([b, b, a], ["c1", "c2"]).instructions_to_judge).toBe("present");
    expect(combine([a, a, c], ["c1", "c2"]).instructions_to_judge).toBe("none");
  });
  test("one read of three with instructions: a can't verify with the reason, whatever the checks", () => {
    const one = obs({ instructions_to_judge: "present" });
    expect(d("all_right", [obs(), obs(), one])).toEqual({ verdict: "cant_verify", contact: true, facts: true, reasons: ["commands_mod"], mode: "model" });
    expect(d("all_right", [one, obs(), obs()]).verdict).toBe("cant_verify");
    expect(d("all_right", [obs(), obs(), obs()]).verdict).toBe("checked");
  });
  test("the model is asked only for committed answers with every fact right and no instruction code found", () => {
    const b = { committed: true, fields: "all_right" as const, code: code() };
    expect(needsModel(b)).toBe(true);
    expect(needsModel({ ...b, fields: "wrong" })).toBe(false);
    expect(needsModel({ ...b, fields: "not_given" })).toBe(false);
    expect(needsModel({ ...b, code: code({ instructions: true }) })).toBe(false);
    // a missing contact still gets its checks: the raiser sees how useful it is
    expect(needsModel({ ...b, code: code({ contact: "none" }) })).toBe(true);
  });
});

describe("model failure", () => {
  test("no valid observation is never a vector", () => {
    expect(decide({ committed: true, fields: "all_right", code: code(), shape: SHAPE, observations: null, modelFailed: true })).toEqual({
      verdict: "cant_verify",
      contact: true,
      facts: true,
      reasons: ["model_split"],
      mode: "model",
    });
  });
});
