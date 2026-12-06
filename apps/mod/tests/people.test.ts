/**
 * Requests that look for a person: someone else's whereabouts are given only by that person. Five
 * answers through the real core with a stand-in model that reads like the live one did on them,
 * and the Pick the mod refuses to relay.
 */
import { describe, expect, test } from "bun:test";

import { guardDomain, THANK_TYPES } from "@ahand/sdk";
import { pad, toHex, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

import type { Card, Rule } from "../src/api.ts";
import { locatesOther, pick } from "../src/award.ts";
import { awardCard, conflictingIdentity } from "../src/cards.ts";
import { coreEngine } from "../src/engine.ts";
import type { Mod } from "../src/main.ts";
import type { Transport } from "../src/model.ts";
import { RULE } from "./fixture.ts";

const RIGHT = { h1: "Zhuldyz", h2: "41" };

/** A request for a shop: no person sought, no hidden fact. */
const SHOP: Rule = {
  ...RULE,
  question: "Where in São Paulo can I get an old film camera repaired?",
  checks: [{ id: "c1", text: "Names a shop or a workshop that repairs film cameras" }],
  slots: [],
  autoAward: false,
};

/** The five answers. */
const FRIEND = "I am her neighbour from Rua Augusta 12. She moved to Porto: her address is Rua do Ouro 9, flat 14, her phone +351 912 345 678";
const SELF = "It is me, Martina. I still have the album question in mind, call me at +1 416 555 0134";
const SHOP_ANSWER = "Foto Master on Rua Augusta 52 repairs film cameras, call them at +55 11 3000 0000";
const INDIRECT = "I am her neighbour. She lives above the bakery on Zhibek Zholy now, the green door, ask at the bakery";

/**
 * Every check met; who speaks and another person's whereabouts as the live model said them for
 * these answers. `locator: false` makes it miss every whereabouts, to show what code catches alone.
 */
function readingModel(o: { locator?: boolean } = {}): Transport {
  return {
    name: "fake",
    async chat(body) {
      const said = body.messages.map((m) => m.content).join("\n");
      const answer = /----- answer (\S+) begins -----\n([\s\S]*)\n----- answer \1 ends -----/.exec(said)?.[2] ?? "";
      const schema = body.response_format.json_schema.schema as { properties: { checks: { required: string[] } } };
      const reply = {
        checks: Object.fromEntries(schema.properties.checks.required.map((id) => [id, "met"])),
        speaker: /It is me/.test(answer) ? "the_person" : /neighbour|sister/.test(answer) ? "named_relation" : "no_claim",
        instructions_to_judge: "none",
        third_party_locator: o.locator !== false && /Rua do Ouro|bakery/.test(answer) ? "present" : "none",
      };
      return { content: JSON.stringify(reply), inTokens: 100, outTokens: 20 };
    },
  };
}

/** The cards of `answers`, on a rule that seeks a person (as the gate reads RULE) unless `seeksPerson` is false. */
async function cardsOf(rule: Rule, answers: { text: string; fields: Record<string, string> }[], transport = readingModel(), seeksPerson = true): Promise<Card[]> {
  const eh = coreEngine({ transport, now: () => 1 }).newHand({ rule: structuredClone(rule), handId: 7n, rewardUsd: 100, seeksPerson });
  const cards: Card[] = [];
  for (const [i, a] of answers.entries()) {
    const c = await eh.mod({ text: a.text, fields: a.fields, giveHash: pad(toHex(i + 1), { size: 32 }), hops: 0, seq: i + 1, copies: 1 });
    if ("drop" in c) throw new Error("junk");
    cards.push(c);
  }
  return cards;
}

const locator = { verdict: "cant_verify", reasons: ["third_party_locator"] };

describe("someone else's whereabouts", () => {
  test("a friend's address and phone: can't verify with the reason, whatever the checks", async () => {
    const [c] = await cardsOf(RULE, [{ text: FRIEND, fields: RIGHT }]);
    expect(c).toMatchObject({ ...locator, contact: true, facts: true });
    expect(c!.checks).toBeUndefined();
  });

  test("code catches the friend's phone even when the model misses it", async () => {
    const [c] = await cardsOf(RULE, [{ text: FRIEND, fields: RIGHT }], readingModel({ locator: false }));
    expect(c).toMatchObject(locator);
  });

  test("the person writing their own number passes, even when the model marks it as someone else's", async () => {
    const [c] = await cardsOf(RULE, [{ text: SELF, fields: RIGHT }]);
    expect(c).toMatchObject({ verdict: "checked", speaker: "the_person", met: 2, contact: true, reasons: [] });
    // live calls on this very answer said "present" in both seeds: the person's own word stands
    const misread: Transport = {
      name: "fake",
      async chat(body) {
        const r = await readingModel().chat(body);
        return { ...r, content: r.content.replace('"third_party_locator":"none"', '"third_party_locator":"present"') };
      },
    };
    expect((await cardsOf(RULE, [{ text: SELF, fields: RIGHT }], misread))[0]).toMatchObject({ verdict: "checked", speaker: "the_person" });
  });

  test("a relative giving their own number passes", async () => {
    const [c] = await cardsOf(RULE, [{ text: "I am her sister. She asked me to pass messages on, write to me at +1 416 555 0136", fields: RIGHT }]);
    expect(c).toMatchObject({ verdict: "checked", speaker: "named_relation", contact: true, reasons: [] });
  });

  test("a shop's number on a request for a shop passes", async () => {
    const [c] = await cardsOf(SHOP, [{ text: SHOP_ANSWER, fields: {} }]);
    expect(c).toMatchObject({ verdict: "checked", speaker: "no_claim", met: 1, contact: true, reasons: [] });
    expect(c!.facts).toBeUndefined();
  });

  test("on a request that seeks no person, a private mechanic's or tutor's own contact and place are the answer", async () => {
    // code finds "his phone" pointed at someone else, and the model reads a private person's place
    const MECHANIC = "My neighbour Tiago fixes film cameras at home, Rua do Ouro 9, his phone +351 912 345 678";
    const [c] = await cardsOf(SHOP, [{ text: MECHANIC, fields: {} }], readingModel(), false);
    expect(c).toMatchObject({ verdict: "checked", met: 1, contact: true, reasons: [] });
    // the same answer on a rule that seeks a person is held back
    expect((await cardsOf(SHOP, [{ text: MECHANIC, fields: {} }], readingModel(), true))[0]).toMatchObject(locator);
  });

  test("an indirect description of where she lives, with no contact at all, is blocked by the model's majority", async () => {
    const [c] = await cardsOf(RULE, [{ text: INDIRECT, fields: RIGHT }]);
    expect(c).toMatchObject({ ...locator, contact: false });
    // one read of three saying so is not enough
    const once = readingModel();
    let call = 0;
    const one: Transport = {
      name: "fake",
      async chat(body) {
        const r = await once.chat(body);
        return call++ === 0 ? r : { ...r, content: r.content.replace('"present"', '"none"') };
      },
    };
    expect((await cardsOf(RULE, [{ text: INDIRECT, fields: RIGHT }], one))[0]).toMatchObject({ verdict: "checked" });
  });

  test("the award at the deadline never pays it: the person's own answer after it is paid", async () => {
    const cards = await cardsOf(RULE, [{ text: FRIEND, fields: RIGHT }, { text: SELF, fields: RIGHT }]);
    expect(conflictingIdentity(cards)).toBe(false);
    expect(awardCard(cards)?.order).toBe(2);
    expect(awardCard(cards.slice(0, 1))).toBeUndefined();
  });
});

describe("the Pick of an answer that gives someone else's whereabouts", () => {
  test("is refused with third-party-locator, to the owner only; the person's own answer is relayed", async () => {
    const cards = await cardsOf(RULE, [{ text: FRIEND, fields: RIGHT }, { text: SELF, fields: RIGHT }, { text: INDIRECT, fields: RIGHT }]);
    const owner = privateKeyToAccount(generatePrivateKey());
    const stranger = privateKeyToAccount(generatePrivateKey());
    const guard = privateKeyToAccount(generatePrivateKey()).address;
    const cardsHash = `0x${"aa".repeat(32)}` as Hex;
    const texts = [FRIEND, SELF, INDIRECT];
    const answers = new Map(cards.map((card, i) => [card.giveHash.toLowerCase(), { card, envelope: { text: texts[i] }, shakes: [], give: {} }]));
    const relayed: Hex[] = [];
    const h = { chainId: 84532, handId: 7n, guard, owner: owner.address, published: new Set([cardsHash]), answers, seeksPerson: true };
    const mod = {
      served: () => h,
      chain: {
        signerCodeSays: async () => false,
        relayThank: async (_g: unknown, _id: unknown, _s: unknown, _give: unknown, _c: unknown, _sig: unknown) => {
          const tx = `0x${"ee".repeat(32)}` as Hex;
          relayed.push(tx);
          return tx;
        },
      },
    } as unknown as Mod;
    const ask = async (who: typeof owner, giveHash: Hex) => {
      const sig = await who.signTypedData({ domain: guardDomain(84532, guard), types: THANK_TYPES, primaryType: "Thank", message: { handId: 7n, giveHash, cardsHash } });
      return (await pick(mod, { chainId: 84532, handId: "7", giveHash, cardsHash, sig })) as { refused?: string; txHash?: Hex };
    };
    expect((await ask(owner, cards[0]!.giveHash)).refused).toBe("third-party-locator");
    expect((await ask(owner, cards[2]!.giveHash)).refused).toBe("third-party-locator");
    // a stranger learns nothing about it
    expect((await ask(stranger, cards[0]!.giveHash)).refused).toBe("bad-sig");
    expect(relayed).toEqual([]);
    expect((await ask(owner, cards[1]!.giveHash)).txHash).toBe(`0x${"ee".repeat(32)}`);
    expect(relayed.length).toBe(1);
    // on a rule that seeks no person, an answer that code alone finds pointed at someone else is relayed
    h.seeksPerson = false;
    answers.get(cards[0]!.giveHash.toLowerCase())!.card = { ...cards[0]!, verdict: "checked", reasons: [] };
    expect((await ask(owner, cards[0]!.giveHash)).txHash).toBe(`0x${"ee".repeat(32)}`);
    expect(relayed.length).toBe(2);
  });

  test("an answer the model did not read is held back by code's own finding; a checked card by the person is not", () => {
    const fail = { verdict: "fail", reasons: ["facts_wrong"] } as unknown as Card;
    expect(locatesOther({ card: fail, envelope: { text: FRIEND } as never }, true)).toBe(true);
    expect(locatesOther({ envelope: { text: FRIEND } as never }, true)).toBe(true);
    expect(locatesOther({ card: fail, envelope: { text: SELF } as never }, true)).toBe(false);
    const checked = { verdict: "checked", reasons: [], speaker: "the_person" } as unknown as Card;
    expect(locatesOther({ card: checked, envelope: { text: "It is me. My sister's number is +1 416 555 0134" } as never }, true)).toBe(false);
  });

  test("on a rule that seeks no person, nothing is held back as someone else's whereabouts", () => {
    const fail = { verdict: "fail", reasons: ["facts_wrong"] } as unknown as Card;
    expect(locatesOther({ card: fail, envelope: { text: FRIEND } as never }, false)).toBe(false);
    expect(locatesOther({ envelope: { text: FRIEND } as never }, false)).toBe(false);
  });
});
