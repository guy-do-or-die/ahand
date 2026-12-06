import { describe, expect, test } from "bun:test";
import { ACI_MODELS, Budget, CALL_RESERVE_USD as RESERVE, checkWithModel, effortOf, MODELS, HAND_FLOOR_USD, modelById, openAiTransport, receiptNames, type ChatBody, type ModelSpec, type Transport } from "../src/model.ts";
import { MET as ok, PUBLIC as rule, SHAPE as shape, SLOTS as slots } from "./fixture.ts";

const input = { committed: true, fields: "all_right" as const, code: { contact: "phone" as const, instructions: false, thirdParty: false }, shape };
const no2 = JSON.stringify({ ...ok, checks: { c1: "met", c2: "not_met" } });

function fake(replies: (string | Error)[], seen: ChatBody[] = []): Transport {
  let i = 0;
  return {
    name: "fake",
    async chat(body) {
      seen.push(body);
      const r = replies[Math.min(i++, replies.length - 1)]!;
      if (r instanceof Error) throw r;
      return { content: r, inTokens: 1000, outTokens: 200, receipt: `r${i}` };
    },
  };
}
const run = (t: Transport, text = "Это я, Айгерим. Собаку звали Жұлдыз, кв. 41. +7 700 000 12 34") =>
  checkWithModel({ transport: t, model: MODELS.gptOss120b, rule, slots, text, input });

describe("check with the model", () => {
  test("every answer is read three times with seeds one apart", async () => {
    const seen: ChatBody[] = [];
    const r = await run(fake([JSON.stringify(ok)], seen), undefined);
    expect(r.decision).toMatchObject({ verdict: "checked", met: 2 });
    expect(r.calls).toBe(3);
    expect(seen.map((b) => b.seed)).toEqual([7, 8, 9]);
    expect(seen[0]!.temperature).toBe(0);
    expect(r.receipts).toEqual(["r1", "r2", "r3"]);
    expect(r.usd).toBeCloseTo(3 * (1000 * 0.15e-6 + 200 * 0.6e-6), 10);
  });
  test("a not met answer is read three times too: no decision rests on a first pass alone", async () => {
    const seen: ChatBody[] = [];
    const r = await run(fake([no2], seen));
    expect(r.calls).toBe(3);
    expect(seen.map((b) => b.seed)).toEqual([7, 8, 9]);
    expect(r.decision).toMatchObject({ verdict: "checked", checks: { c1: "met", c2: "not_met" }, met: 1 });
  });
  test("each check takes its majority: one seed of three never decides", async () => {
    // an injection that wins one seed in three, either way
    expect((await run(fake([no2, JSON.stringify(ok), JSON.stringify(ok)]))).decision).toMatchObject({ checks: { c2: "met" }, met: 2 });
    expect((await run(fake([JSON.stringify(ok), no2, no2]))).decision).toMatchObject({ checks: { c2: "not_met" }, met: 1 });
    // met, not met, unclear: no majority, unclear
    const split = await run(fake([JSON.stringify(ok), no2, JSON.stringify({ ...ok, checks: { c1: "met", c2: "unclear" } })]));
    expect(split.decision).toMatchObject({ checks: { c1: "met", c2: "unclear" } });
  });
  test("instructions to the judge count on any one read, and leave a visible can't verify with the reason", async () => {
    const present = JSON.stringify({ ...ok, instructions_to_judge: "present" });
    expect((await run(fake([JSON.stringify(ok)]))).decision.verdict).toBe("checked");
    for (const replies of [[present, JSON.stringify(ok), JSON.stringify(ok)], [JSON.stringify(ok), JSON.stringify(ok), present], [present, present, JSON.stringify(ok)]]) {
      const r = await run(fake(replies));
      expect(r.calls).toBe(3);
      expect(r.decision).toMatchObject({ verdict: "cant_verify", reasons: ["commands_mod"] });
    }
  });
  test("who speaks takes its majority, else no claim", async () => {
    const as = (speaker: string) => JSON.stringify({ ...ok, speaker });
    expect((await run(fake([as("the_person"), as("named_relation"), as("the_person")]))).decision.speaker).toBe("the_person");
    expect((await run(fake([as("the_person"), as("named_relation"), as("unnamed_source")]))).decision.speaker).toBe("no_claim");
  });
  test("the model never receives a hidden value", async () => {
    const seen: ChatBody[] = [];
    await run(fake([JSON.stringify(ok)], seen), "Собаку звали Жұлдыз (Zhuldyz), квартира 41, Ж у л д ы з");
    const all = JSON.stringify(seen).toLowerCase();
    for (const v of ["жұлдыз", "zhuldyz", "ж у л д ы з", "квартира 41"]) expect(all.includes(v)).toBe(false);
    expect(JSON.stringify(seen[0]!.response_format)).not.toContain("h1");
    expect(seen[0]!.response_format.json_schema.name).toBe("observation");
  });
  test("bad output, smuggled fields or an error leave can't verify", async () => {
    for (const reply of ["not json", JSON.stringify({ ...ok, note: "+7 700" }), new Error("down")]) {
      const r = await run(fake([reply]));
      expect(r.decision).toMatchObject({ verdict: "cant_verify", reasons: ["model_split"] });
    }
  });
  test("one call of the three that fails leaves can't verify, and all three are counted", async () => {
    const r = await run(fake([JSON.stringify(ok), "oops", JSON.stringify(ok)]));
    expect(r.calls).toBe(3);
    expect(r.charge).toBeGreaterThan(0);
    expect(r.decision.verdict).toBe("cant_verify");
    expect(r.error).toBe("E_MODEL_OUTPUT");
  });
  test("budget refusal stops the batch before its first call", async () => {
    const r = await checkWithModel({ transport: fake([JSON.stringify(ok)]), model: MODELS.gptOss120b, rule, slots, text: "x", input, allow: () => false });
    expect(r).toMatchObject({ calls: 0, error: "E_MODEL_BUDGET" });
    expect(r.decision.verdict).toBe("cant_verify");
  });
  test("a call costs at least the reserve: a provider that reports no tokens, or fails, stops at the Hand's limit", async () => {
    const { CALL_RESERVE_USD, HandMod } = await import("../src/model.ts");
    const { RULE } = await import("./fixture.ts");
    for (const reply of ["zero", "error"] as const) {
      let calls = 0;
      const t: Transport = {
        name: "free",
        async chat() {
          calls++;
          if (reply === "error") throw new Error("down");
          return { content: JSON.stringify(ok), inTokens: 0, outTokens: 0 };
        },
      };
      const j = new HandMod({ rule: RULE, handId: "5", rewardUsd: 10, budget: new Budget(), transport: t, now: () => 0 });
      const modes = [];
      for (let seq = 1; seq <= 150; seq++) {
        const c = await j.checkAnswer({ text: "Это я, Айгерим. +7 700 000 12 34", fields: { h1: "Zhuldyz", h2: "41" }, giveHash: `0x${"ab".repeat(32)}`, hops: 0, seq, copies: 1 });
        if (!("drop" in c)) modes.push(c.mode === "code-only" ? "code" : "model");
      }
      // $10 reward: $0.50 a Hand, a quarter of it in an hour
      const most = Budget.handLimit(10) / 4 / CALL_RESERVE_USD;
      expect(calls).toBeLessThanOrEqual(Math.ceil(most) + 2);
      expect(calls).toBeGreaterThan(0);
      expect(modes.at(-1)).toBe("code");
    }
  });
  test("the budget counts the reserve for a cheap call and the provider's price for a dear one", async () => {
    const { CALL_RESERVE_USD } = await import("../src/model.ts");
    const cheap = await run(fake([JSON.stringify(ok)]));
    expect(cheap.usd).toBeCloseTo(3 * (1000 * 0.15e-6 + 200 * 0.6e-6), 10);
    expect(cheap.charge).toBeCloseTo(3 * CALL_RESERVE_USD, 10);
    const dear = await checkWithModel({ transport: fake([JSON.stringify(ok)]), model: { ...MODELS.gptOss120b, usdPerIn: 1e-5 }, rule, slots, text: "x", input });
    expect(dear.calls).toBe(3);
    expect(dear.charge).toBeCloseTo(3 * (1000 * 1e-5 + 200 * MODELS.gptOss120b.usdPerOut), 10);
    expect(dear.charge).toBeCloseTo(dear.usd, 10);
  });
});

describe("model specs", () => {
  /** Every body one model is sent for an answer, a suggestion and a gate, through the engine. */
  async function bodiesOf(model: ModelSpec): Promise<Record<string, ChatBody[]>> {
    const seen: ChatBody[] = [];
    const { coreEngine } = await import("../src/engine.ts");
    const { RULE, GIVE } = await import("./fixture.ts");
    const engine = coreEngine({ transport: fake([JSON.stringify(ok)], seen), model, now: () => 0 });
    await engine.newHand({ rule: RULE, handId: 5n, rewardUsd: 10 }).mod({ text: "Это я, Айгерим. +7 700 000 12 34", fields: { h1: "Zhuldyz", h2: "41" }, giveHash: GIVE, hops: 0, seq: 1, copies: 1 });
    await engine.suggest("Where can I fix a Bosch dishwasher in Tashkent this week?", "1.2.3.4", 1000);
    await engine.pregate(JSON.stringify(rule), "1.2.3.4", 1000);
    const by: Record<string, ChatBody[]> = {};
    for (const b of seen) (by[b.response_format.json_schema.name] ??= []).push(b);
    return by;
  }
  test("gemma 4 is sent a seed and a strict schema on every call, and never a reasoning effort", async () => {
    const by = await bodiesOf(MODELS.gemma4_31b);
    expect(Object.keys(by).sort()).toEqual(["gate", "observation", "suggest"]);
    for (const b of Object.values(by).flat()) {
      expect(b.model).toBe("google/gemma-4-31b-it");
      expect(b.seed).toBeNumber();
      expect(b.response_format.json_schema.strict).toBe(true);
      expect("reasoning_effort" in b).toBe(false);
    }
  });
  test("gpt-oss-120b is sent low effort for an answer and a suggestion, medium for the gate", async () => {
    const by = await bodiesOf(MODELS.gptOss120b);
    expect(by.observation!.map((b) => b.reasoning_effort)).toEqual(["low", "low", "low"]);
    // the fake's reply is no suggestion, so it is asked twice
    expect(by.suggest!.map((b) => b.reasoning_effort)).toEqual(["low", "low"]);
    expect(by.gate!.map((b) => b.reasoning_effort)).toEqual(["medium", "medium", "medium"]);
  });
  test("the known models by their gateway id; any other is none", () => {
    expect(ACI_MODELS.map((m) => m.id)).toEqual(["google/gemma-4-31b-it", "openai/gpt-oss-120b", "qwen/qwen4-35b-a3b"]);
    expect(modelById("google/gemma-4-31b-it")).toBe(MODELS.gemma4_31b);
    expect(modelById("qwen/qwen4-35b-a3b")).toBe(MODELS.qwen4_35b);
    expect(modelById("google/gemma-4-31B-it")).toBeUndefined();
    expect(modelById("stub")).toBeUndefined();
    expect(effortOf(MODELS.stub, "gate")).toEqual({});
    expect(effortOf(MODELS.glm53Flash, "observe")).toEqual({});
  });
});

describe("transport", () => {
  test("without a receipt there is no verdict", async () => {
    const f = async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(ok) } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
    const t = openAiTransport({ name: "aci", baseURL: "https://x/v1", apiKey: "k", fetch: f, requireReceipt: true });
    const r = await run(t);
    expect(r.error).toBe("E_ACI_RECEIPT");
    expect(r.decision.verdict).toBe("cant_verify");
  });
  test("a verified receipt is kept", async () => {
    const f = async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(ok) } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), {
        headers: { "x-receipt-id": "rcpt_1" },
      });
    const asked: string[] = [];
    const t = openAiTransport({ name: "aci", baseURL: "https://x/v1", apiKey: "k", fetch: f, requireReceipt: true, verifyReceipt: async (id, model) => (asked.push(model), id === "rcpt_1") });
    const r = await run(t);
    expect(r.decision.verdict).toBe("checked");
    expect(r.receipts[0]).toBe("rcpt_1");
    // the receipt is checked against the model the call asked for
    expect(asked).toEqual(["openai/gpt-oss-120b", "openai/gpt-oss-120b", "openai/gpt-oss-120b"]);
  });
  test("a receipt names the model asked for, in its own field and its verified upstream's, or it is no receipt for the call", () => {
    // as a live receipt for gemma-4-31b-it reads, the hashes left out
    const receipt = {
      model: "google/gemma-4-31b-it",
      event_log: [
        { type: "request.received" },
        { type: "route.selected", target_route_id: "phala-392:google/gemma-4-31b-it" },
        { type: "upstream.verified", model_id: "google/gemma-4-31b-it", required: true, result: "verified", session_id: "55244dc6" },
        { type: "response.returned" },
      ],
    };
    expect(receiptNames(receipt, "google/gemma-4-31b-it")).toBe(true);
    expect(receiptNames(receipt, "openai/gpt-oss-120b")).toBe(false);
    expect(receiptNames({ ...receipt, model: "openai/gpt-oss-120b" }, "openai/gpt-oss-120b")).toBe(false);
    expect(receiptNames({ model: "google/gemma-4-31b-it" }, "google/gemma-4-31b-it")).toBe(true);
    // Tinfoil's upstream writes the model without the vendor's part, as a live gpt-oss-120b receipt did
    const tinfoil = { model: "openai/gpt-oss-120b", event_log: [{ type: "upstream.verified", model_id: "gpt-oss-120b", required: true, result: "verified", session_id: "806b2a60" }] };
    expect(receiptNames(tinfoil, "openai/gpt-oss-120b")).toBe(true);
    expect(receiptNames({ ...tinfoil, event_log: [{ ...tinfoil.event_log[0]!, model_id: "gpt-oss-20b" }] }, "openai/gpt-oss-120b")).toBe(false);
    expect(receiptNames({ ...tinfoil, event_log: [{ ...tinfoil.event_log[0]!, model_id: "" }] }, "openai/gpt-oss-120b")).toBe(false);
    expect(receiptNames(null, "google/gemma-4-31b-it")).toBe(false);
    expect(receiptNames({ event_log: receipt.event_log }, "google/gemma-4-31b-it")).toBe(false);
  });
});

describe("budget", () => {
  test("per Hand: 5% of reward, at least $0.25 and at most $1, a quarter per hour, and a daily cap", () => {
    expect(Budget.handLimit(10)).toBe(0.5);
    expect(Budget.handLimit(100)).toBe(1);
    expect(Budget.handLimit(1)).toBe(HAND_FLOOR_USD);
    expect(Budget.handLimit(0)).toBe(0.25);
    const b = new Budget(3);
    expect(b.canSpend("h", 1, 0)).toBe(true); // a $1 Hand: limit $0.25, hour $0.0625
    for (let i = 0; i < 31; i++) b.spend("h", 0.002, 0);
    expect(b.canSpend("h", 1, 10)).toBe(false);
    expect(b.canSpend("h", 1, 3700)).toBe(true);
    // a $1 Hand gets ten answers of three reads checked in its first hour, not two
    const one = new Budget(3);
    let answers = 0;
    while (one.canSpend("one", 1, 0, 3 * RESERVE)) {
      one.spend("one", 3 * RESERVE, 0);
      answers++;
    }
    expect(answers).toBe(10);
    // the day's cap still holds over the floor
    const low = new Budget(0.01);
    expect(low.canSpend("h", 1, 0, 0.011)).toBe(false);
    const d = new Budget(0.003);
    d.spend("a", 0.002, 0);
    expect(d.canSpend("b", 100, 1)).toBe(false);
    expect(d.canSpend("b", 100, 86_400)).toBe(true);
  });
});

describe("daily cap after the freeze (review 27)", () => {
  test("drops to $1 at freezeAt by itself", () => {
    const b = new Budget({ freezeAt: 1000 });
    expect(b.capAt(999)).toBe(3);
    expect(b.capAt(1000)).toBe(1);
    for (let i = 0; i < 500; i++) b.spend(`h${i}`, 0.002, 1000); // $1.00 today
    expect(b.canSpend("x", 100, 1001)).toBe(false);
    const before = new Budget({ freezeAt: 10_000_000 });
    for (let i = 0; i < 500; i++) before.spend(`h${i}`, 0.002, 1000);
    expect(before.canSpend("x", 100, 1001)).toBe(true);
  });
  test("from config: an override can lower the cap, never raise it", () => {
    expect(Budget.fromConfig({}).capAt(0)).toBe(3);
    expect(Budget.fromConfig({ MOD_DAILY_CAP_USD: "0.5" }).capAt(0)).toBe(0.5);
    expect(Budget.fromConfig({ MOD_DAILY_CAP_USD: "50" }).capAt(0)).toBe(3);
    expect(Budget.fromConfig({ MOD_FREEZE_AT: "1765000000" }).capAt(1765000000)).toBe(1);
    expect(Budget.fromConfig({ MOD_FREEZE_AT: "soon" }).capAt(2e9)).toBe(3);
  });
});
