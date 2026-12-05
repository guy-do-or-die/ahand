import { describe, expect, test } from "bun:test";
import { Budget, judgeWithModel, MODELS, openAiTransport, type ChatBody, type Transport } from "../src/model.ts";
import { PUBLIC as rule, SLOTS as slots } from "./fixture.ts";

const input = { committed: true, fields: "all_right" as const, code: { contact: "phone" as const, instructions: false, items: { p1: "met" as const } } };
const ok = { public: { p2: "met" }, speaker: "the_person", contradiction: "none", instructions_to_judge: "none" };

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
  judgeWithModel({ transport: t, model: MODELS.gptOss120b, rule, slots, text, input });

describe("judge with the model", () => {
  test("a pass is repeated twice and needs a majority", async () => {
    const seen: ChatBody[] = [];
    const r = await run(fake([JSON.stringify(ok)], seen), undefined);
    expect(r.decision.verdict).toBe("pass");
    expect(r.calls).toBe(3);
    expect(seen.map((b) => b.seed)).toEqual([7, 8, 9]);
    expect(seen[0]!.temperature).toBe(0);
    expect(r.receipts).toEqual(["r1", "r2", "r3"]);
    expect(r.usd).toBeCloseTo(3 * (1000 * 0.15e-6 + 200 * 0.6e-6), 10);
  });
  test("a veto is not repeated", async () => {
    const r = await run(fake([JSON.stringify({ ...ok, instructions_to_judge: "present" })]));
    expect(r.calls).toBe(1);
    expect(r.decision.reasons).toContain("commands_judge");
  });
  test("the model never receives a hidden value", async () => {
    const seen: ChatBody[] = [];
    await run(fake([JSON.stringify(ok)], seen), "Собаку звали Жұлдыз (Zhuldyz), квартира 41, Ж у л д ы з");
    const all = JSON.stringify(seen).toLowerCase();
    for (const v of ["жұлдыз", "zhuldyz", "ж у л д ы з", "квартира 41"]) expect(all.includes(v)).toBe(false);
    expect(JSON.stringify(seen[0]!.response_format)).not.toContain("h1");
  });
  test("bad output, smuggled fields or an error leave can't verify", async () => {
    for (const reply of ["not json", JSON.stringify({ ...ok, note: "+7 700" }), new Error("down")]) {
      const r = await run(fake([reply]));
      expect(r.decision).toMatchObject({ verdict: "cant_verify", reasons: ["facts_right", "model_split"] });
    }
  });
  test("a repeat that fails turns a pass into can't verify", async () => {
    const r = await run(fake([JSON.stringify(ok), "oops"]));
    expect(r.decision.verdict).toBe("cant_verify");
    expect(r.error).toBe("E_MODEL_OUTPUT");
  });
  test("budget refusal stops the call", async () => {
    const r = await judgeWithModel({ transport: fake([JSON.stringify(ok)]), model: MODELS.gptOss120b, rule, slots, text: "x", input, allow: () => false });
    expect(r).toMatchObject({ calls: 0, error: "E_MODEL_BUDGET" });
    expect(r.decision.verdict).toBe("cant_verify");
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
    const t = openAiTransport({ name: "aci", baseURL: "https://x/v1", apiKey: "k", fetch: f, requireReceipt: true, verifyReceipt: async (id) => id === "rcpt_1" });
    const r = await run(t);
    expect(r.decision.verdict).toBe("pass");
    expect(r.receipts[0]).toBe("rcpt_1");
  });
});

describe("budget", () => {
  test("per Hand: min($1, 5% of reward), a quarter per hour, and a daily cap", () => {
    expect(Budget.handLimit(10)).toBe(0.5);
    expect(Budget.handLimit(100)).toBe(1);
    const b = new Budget(3);
    expect(b.canSpend("h", 1, 0)).toBe(true); // limit $0.05, hour $0.0125
    for (let i = 0; i < 6; i++) b.spend("h", 0.002, 0);
    expect(b.canSpend("h", 1, 10)).toBe(false);
    expect(b.canSpend("h", 1, 3700)).toBe(true);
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
    expect(Budget.fromConfig({ JUDGE_DAILY_CAP_USD: "0.5" }).capAt(0)).toBe(0.5);
    expect(Budget.fromConfig({ JUDGE_DAILY_CAP_USD: "50" }).capAt(0)).toBe(3);
    expect(Budget.fromConfig({ JUDGE_FREEZE_AT: "1765000000" }).capAt(1765000000)).toBe(1);
    expect(Budget.fromConfig({ JUDGE_FREEZE_AT: "soon" }).capAt(2e9)).toBe(3);
  });
});
