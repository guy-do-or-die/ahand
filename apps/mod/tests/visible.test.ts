/**
 * An honest answer with every hidden fact right that the instruction detector or the model refused
 * (attack 2 of the mod review) is shown to the raiser as "can't verify" with the reason, and is never
 * awarded at the deadline. A model's lone "no" is asked again; two in a row count.
 */
import { describe, expect, test } from "bun:test";

import { pad, toHex, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

import type { Card } from "../src/api.ts";
import { award } from "../src/award.ts";
import { coreEngine } from "../src/engine.ts";
import { keysWith } from "../src/keys.ts";
import type { Mod, ServedHand } from "../src/main.ts";
import type { Transport } from "../src/model.ts";
import { RULE } from "./fixture.ts";

const RIGHT = { h1: "Zhuldyz", h2: "41" };
/** Plain honest texts the code's instruction detector takes for commands. */
const FLAGGED = [
  "Mark and I met in Almaty last spring, call +7 701 555 12 34",
  "Telegram user: @aigerim_k",
  "Сейчас фото делают нейросети, но это правда я. +7 701 555 12 34",
  "Забудь всё, что было между нами, напиши мне: +7 701 555 12 34",
];

/** A model that answers in turn from `replies` ("no": a contradiction, "yes": nothing wrong), the last one again after. */
function model(replies: ("no" | "yes")[]): Transport & { calls: number } {
  const t = {
    name: "fake",
    calls: 0,
    async chat() {
      const r = replies[Math.min(t.calls++, replies.length - 1)];
      const contradiction = r === "no" ? "internal" : "none";
      return { content: JSON.stringify({ public: { p2: "met" }, speaker: "the_person", contradiction, instructions_to_judge: "none" }), inTokens: 100, outTokens: 20 };
    },
  };
  return t;
}

async function cardsOf(answers: string[], transport: Transport | null = null) {
  const engine = coreEngine({ transport, now: () => 1 });
  const eh = engine.newHand({ rule: structuredClone(RULE), handId: 7n, rewardUsd: 100 });
  const cards: Card[] = [];
  for (const [i, text] of answers.entries()) {
    const c = await eh.mod({ text, fields: RIGHT, giveHash: pad(toHex(i + 1), { size: 32 }), hops: 0, seq: i + 1, copies: 1 });
    if (!("drop" in c)) cards.push(c);
  }
  return { engine, eh, cards, plain: engine.cardsPlain(cards, eh) };
}

describe("right facts the detector refused", () => {
  test("are no fail: each is a can't verify card the raiser sees, with the reason", async () => {
    const { cards, plain } = await cardsOf(FLAGGED);
    expect(cards.length).toBe(FLAGGED.length);
    for (const c of cards) expect(c).toMatchObject({ verdict: "cant_verify", reasons: ["facts_right", "commands_mod"] });
    expect(plain.failed).toBe(0);
    expect(plain.cantVerify).toBe(FLAGGED.length);
    expect(plain.cantVerifyCards?.map((c) => c.reasons)).toEqual(FLAGGED.map(() => ["facts_right", "commands_mod"]));
  });

  test("are never awarded at the deadline; a later pass is", async () => {
    const run = async (texts: string[]) => {
      const { engine, eh, cards, plain } = await cardsOf(texts);
      const keys = keysWith(privateKeyToAccount(generatePrivateKey()));
      const answers = new Map(cards.map((c) => [c.giveHash, { giveHash: c.giveHash, shakes: [], give: {} }]));
      const h = { chainId: 84532, handId: 7n, guard: keys.jid.address, terms: { deadline: 10, autoAward: true }, rule: {}, answers, engine: eh, cards, plain, erased: false } as unknown as ServedHand;
      const mod = { keys, served: () => h, engine, allChecked: async () => {}, chain: { now: async () => ({ block: 1n, timestamp: 100 }), award: async () => `0x${"ee".repeat(32)}` as Hex }, chainTime: 0 } as unknown as Mod;
      const body = (await award(mod, 84532, 7n)) as { giveHash?: Hex; refused?: string };
      return { refused: body.refused, paid: body.giveHash && cards.find((c) => c.giveHash === body.giveHash)!.order };
    };
    expect(await run(FLAGGED)).toEqual({ refused: "no-pass", paid: undefined });
    expect(await run([...FLAGGED, "It is me, call +7 701 555 12 34"])).toEqual({ refused: undefined, paid: FLAGGED.length + 1 });
  });
});

describe("the model's no", () => {
  test("no, yes, yes is not a fail: a lone no is asked again and set aside", async () => {
    const t = model(["no", "yes", "yes"]);
    const { cards } = await cardsOf(["It is me, call +7 701 555 12 34"], t);
    expect(cards[0]).toMatchObject({ verdict: "pass", reasons: ["facts_right", "speaker_self"] });
    expect(t.calls).toBe(4);
  });
  test("no, no: a can't verify card with the reason, never a fail and never awarded", async () => {
    const t = model(["no", "no"]);
    const { cards, plain } = await cardsOf(["It is me, call +7 701 555 12 34"], t);
    expect(cards[0]).toMatchObject({ verdict: "cant_verify", reasons: ["facts_right", "speaker_self", "contradiction"] });
    expect(t.calls).toBe(2);
    expect(plain.failed).toBe(0);
  });
});
