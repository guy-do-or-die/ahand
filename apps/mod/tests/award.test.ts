/**
 * The award at the deadline (attack 9 of the mod review): K pays the earliest pass, whoever speaks.
 * Cards from the real core, a fake chain.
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

const CHAIN = 84532;
const RIGHT = { h1: "Zhuldyz", h2: "41" };

/** A model that hears a relation in "sister" and the person otherwise, and finds nothing wrong. */
const model: Transport = {
  name: "fake",
  async chat(body) {
    const said = body.messages.map((m) => m.content).join("\n");
    const speaker = /sister/.test(said) ? "named_relation" : "the_person";
    return { content: JSON.stringify({ public: { p2: "met" }, speaker, contradiction: "none", instructions_to_judge: "none" }), inTokens: 100, outTokens: 20 };
  },
};

/** Checks `answers` in order on one Hand, then asks for the award after the deadline. */
async function awardAfter(answers: { text?: string; fields: Record<string, string> }[], transport: Transport | null = null) {
  const engine = coreEngine({ transport, now: () => 1 });
  const eh = engine.newHand({ rule: structuredClone(RULE), handId: 7n, rewardUsd: 100 });
  const cards: Card[] = [];
  const held = new Map<string, { giveHash: Hex; shakes: []; give: object }>();
  for (const [i, a] of answers.entries()) {
    const giveHash = pad(toHex(i + 1), { size: 32 });
    const c = await eh.mod({ text: a.text ?? "It is me, call +7 701 555 12 34", fields: a.fields, giveHash, hops: 0, seq: i + 1, copies: 1 });
    if ("drop" in c) throw new Error("junk");
    cards.push(c);
    held.set(giveHash, { giveHash, shakes: [], give: {} });
  }
  const keys = keysWith(privateKeyToAccount(generatePrivateKey()));
  const h = {
    chainId: CHAIN, handId: 7n, guard: keys.jid.address, terms: { deadline: 10, autoAward: true }, rule: {},
    answers: held, engine: eh, cards, plain: engine.cardsPlain(cards, eh), erased: false,
  } as unknown as ServedHand;
  const mod = {
    keys,
    served: () => h,
    engine,
    allChecked: async () => {},
    chain: { now: async () => ({ block: 1n, timestamp: 100 }), award: async () => `0x${"ee".repeat(32)}` as Hex },
    chainTime: 0,
  } as unknown as Mod;
  const body = (await award(mod, CHAIN, 7n)) as { giveHash?: Hex; refused?: string };
  const paid = body.giveHash ? cards.find((c) => c.giveHash === body.giveHash)!.order : undefined;
  return { paid, refused: body.refused, cards };
}

describe("the award at the deadline", () => {
  test("a relation who answered first is paid, not a second knower who writes that it is her", async () => {
    const r = await awardAfter(
      [
        { text: "I am her sister. Call me at +7 701 555 12 34", fields: RIGHT },
        { text: "It is me, Aigerim. Call me at +7 701 555 12 35", fields: RIGHT },
      ],
      model,
    );
    expect(r.cards.map((c) => [c.order, c.verdict, c.reasons[1]])).toEqual([
      [1, "pass", "speaker_relation"],
      [2, "pass", "speaker_self"],
    ]);
    expect(r.paid).toBe(1);
  });
});
