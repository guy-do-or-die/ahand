/** The stand-in model (MODEL=stub): the real path through fixed rules, with no network and no cost. */
import { describe, expect, test } from "bun:test";
import type { Card, Rule } from "../src/api.ts";
import { coreEngine } from "../src/engine.ts";
import { runGate } from "../src/gate.ts";
import { Budget, HandMod, MODELS } from "../src/model.ts";
import { checkRule, publicOf } from "../src/rule.ts";
import { STUB_SUGGESTIONS, stubSuggestions, stubTransport } from "../src/stub.ts";
import { SuggestLimits } from "../src/suggest.ts";
import { GIVE, PUBLIC, RULE } from "./fixture.ts";

const RIGHT = { h1: "Zhuldyz", h2: "41" };
const hand = (budget = new Budget(), rewardUsd = 1) => new HandMod({ rule: RULE, handId: "5", rewardUsd, budget, transport: stubTransport(), model: MODELS.stub, now: () => 0 });
const check = (j: HandMod, text: string, seq = 1) => j.checkAnswer({ text, fields: RIGHT, giveHash: GIVE, hops: 0, seq, copies: 1 }) as Promise<Card>;

describe("the stand-in model", () => {
  test("meets every check, and hears who speaks", async () => {
    const j = hand();
    expect(await check(j, "It is me, Aigerim. Call +7 701 555 12 34")).toMatchObject({ verdict: "checked", checks: { c1: "met", c2: "met" }, met: 2, speaker: "the_person", mode: "model" });
    expect((await check(j, "I am her sister, call +7 701 555 12 35", 2)).speaker).toBe("named_relation");
    expect((await check(j, "Я её соседка, звоните +7 701 555 12 36", 3)).speaker).toBe("named_relation");
    expect((await check(j, "Call +7 701 555 12 37", 4)).speaker).toBe("no_claim");
  });
  test("a check the answer marks (no cN) is not met in every read: one check fewer on the card", async () => {
    expect(await check(hand(), "It is me (no c2). Call +7 701 555 12 34")).toMatchObject({ verdict: "checked", checks: { c1: "met", c2: "not_met" }, met: 1 });
  });
  test("costs nothing and spends no budget, so a stand never falls back to code only", async () => {
    // $1 reward: the $0.25 floor a Hand, $0.0625 an hour, 31 calls at the real model's reserve
    const budget = new Budget();
    const j = hand(budget, 1);
    for (let seq = 1; seq <= 40; seq++) expect((await check(j, `It is me, call +7 701 555 12 ${10 + seq}`, seq)).mode).toBe("model");
    expect(budget.canSpend("5", 1, 0, Budget.handLimit(1) / 4)).toBe(true);
  });
  test("its gate is the keyword list, said as stub", async () => {
    const t = stubTransport();
    // it reads the request too: "Ищу Айгерим, соседку" seeks a person
    expect(await runGate({ rule: PUBLIC, transport: t, model: MODELS.stub })).toEqual({ ok: true, by: "stub", seeksPerson: true, usd: 0, charge: 0 });
    const shop = { ...PUBLIC, question: "Where in Almaty can I get an old film camera repaired?" };
    expect(await runGate({ rule: shop, transport: t, model: MODELS.stub })).toMatchObject({ ok: true, seeksPerson: false });
    const probe: Rule = { ...RULE, slots: [{ id: "h1", label: "Where does she live now?", kind: "word", value: "Astana", variants: [] }] };
    expect(await runGate({ rule: publicOf(probe), transport: t, model: MODELS.stub })).toMatchObject({ ok: false, error: "fact-probe:h1", by: "stub" });
    const content: Rule = { ...RULE, checks: [...RULE.checks, { id: "c3", text: "The price is under 50 000" }] };
    expect(await runGate({ rule: publicOf(content), transport: t, model: MODELS.stub })).toMatchObject({ ok: false, error: "check-reveals:c3" });
  });
  test("suggests three checks that a rule can take and its gate passes, in the request's language, the first quoting it", async () => {
    const engine = coreEngine({ transport: stubTransport(), model: MODELS.stub, now: () => 0, suggestLimits: new SuggestLimits(new Budget()) });
    const requests = [
      ["Where can I rent a projector in Nairobi next week?", 'Answers "Where can I rent" with something specific', "Says what to do next in one clear step"],
      ["Ищу Айгерим, мою соседку с проспекта Абая 12 в Алматы\n\n1998 года рождения.", "Отвечает на «Ищу Айгерим» по существу", "Говорит, что делать дальше, одним понятным шагом"],
      // a quote the keyword gate would read as naming what an answer holds is left out
      ["Проспект Абая 12: кто там жил?", "Называет конкретное место, человека или способ получить то, о чём просьба", "Говорит, что делать дальше, одним понятным шагом"],
      ["", STUB_SUGGESTIONS[0]!, STUB_SUGGESTIONS[2]!],
    ] as const;
    for (const [question, first, last] of requests) {
      const s = await engine.suggest(question || "?", "c", 1000);
      const checks = stubSuggestions(question);
      expect(checks.length).toBe(3);
      expect(checks[0]).toBe(first);
      expect(checks[2]).toBe(last);
      if (question) expect(s).toEqual({ ok: true, checks });
      const rule: Rule = { ...RULE, question: question || RULE.question, checks: checks.map((text, i) => ({ id: `c${i + 1}` as "c1", text })) };
      expect(checkRule(rule).ok, question).toBe(true);
      expect((await runGate({ rule: publicOf(rule), transport: stubTransport(), model: MODELS.stub })).ok, question).toBe(true);
    }
  });
});
