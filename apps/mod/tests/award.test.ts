/**
 * The award at the deadline (attacks 7, 8 and 9 of the mod review): K pays the earliest card with
 * every check met, and only when fewer than five wrong answers came before it. Cards from the real core, a fake chain.
 */
import { describe, expect, test } from "bun:test";

import { pad, toHex, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

import type { Card } from "../src/api.ts";
import { award } from "../src/award.ts";
import { AWARD_WRONG_BEFORE } from "../src/cards.ts";
import { coreEngine } from "../src/engine.ts";
import { keysWith } from "../src/keys.ts";
import type { Mod, ServedHand } from "../src/main.ts";
import type { Transport } from "../src/model.ts";
import { metModel, RULE } from "./fixture.ts";

const CHAIN = 84532;
const RIGHT = { h1: "Zhuldyz", h2: "41" };

/** Checks `answers` in order on one Hand, then asks for the award after the deadline. The model meets every check. */
async function awardAfter(answers: { text?: string; fields: Record<string, string> }[], transport: Transport | null = metModel(), rule = RULE) {
  const engine = coreEngine({ transport, now: () => 1 });
  const eh = engine.newHand({ rule: structuredClone(rule), handId: 7n, rewardUsd: 100 });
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
    chainId: CHAIN, handId: 7n, guard: keys.jid.address, terms: { deadline: 10, modThanks: true }, rule: {},
    answers: held, engine: eh, cards, plain: engine.cardsPlain(cards, eh), erased: false,
  } as unknown as ServedHand;
  const mod = {
    keys,
    served: () => h,
    engine,
    allChecked: async () => {},
    chain: { now: async () => ({ block: 1n, timestamp: 100 }), relayThank: async () => `0x${"ee".repeat(32)}` as Hex },
    chainTime: 0,
  } as unknown as Mod;
  const body = (await award(mod, CHAIN, 7n)) as { giveHash?: Hex; refused?: string };
  const paid = body.giveHash ? cards.find((c) => c.giveHash === body.giveHash)!.order : undefined;
  return { paid, refused: body.refused, cards };
}

const wrongPets = ["Rex", "Max", "Bobik", "Sharik", "Tuzik", "Barsik", "Murka", "Belka", "Strelka"];

describe("the award at the deadline", () => {
  test("a 10 × 10 grid of guesses at two slots finds the right pair and still gets nothing", async () => {
    const pets = [...wrongPets.slice(0, 4), "Zhuldyz", ...wrongPets.slice(4)];
    const flats = ["35", "36", "37", "38", "39", "40", "41", "42", "43", "44"];
    const grid = pets.flatMap((h1) => flats.map((h2) => ({ fields: { h1, h2 } })));
    expect(grid.length).toBe(100);
    const r = await awardAfter(grid);
    const pass = r.cards.filter((c) => c.verdict === "checked");
    expect(pass.map((c) => [c.order, c.wrongGuessesBefore])).toEqual([[47, 46]]);
    expect(r.refused).toBe("no-auto-award");
    expect(r.paid).toBeUndefined();
  });

  test("eleven wrong guesses after a pass do not take its award away", async () => {
    const after = [...wrongPets, "Kesha", "Dzhek"].map((h1) => ({ fields: { h1, h2: "41" } }));
    expect(after.length).toBe(11);
    const r = await awardAfter([{ fields: RIGHT }, ...after]);
    expect(r.refused).toBeUndefined();
    expect(r.paid).toBe(1);
  });

  test("a relation who answered first is paid, not a second knower who writes that it is her", async () => {
    const r = await awardAfter([
      { text: "I am her sister. Call me at +7 701 555 12 34", fields: RIGHT },
      { text: "It is me, Aigerim. Call me at +7 701 555 12 35", fields: RIGHT },
    ]);
    expect(r.cards.map((c) => [c.order, c.verdict, c.speaker])).toEqual([
      [1, "checked", "named_relation"],
      [2, "checked", "the_person"],
    ]);
    expect(r.paid).toBe(1);
  });

  test("two cards that would be paid, each by a writer who says it is the person: nothing is awarded", async () => {
    const r = await awardAfter([
      { text: "It is me, Aigerim. Call me at +7 701 555 12 34", fields: RIGHT },
      { text: "It is me, the real Aigerim. Call me at +7 701 555 12 35", fields: RIGHT },
    ]);
    expect(r.cards.map((c) => [c.verdict, c.speaker, c.met])).toEqual([
      ["checked", "the_person", 2],
      ["checked", "the_person", 2],
    ]);
    expect(r.refused).toBe("conflicting-identity");
    expect(r.paid).toBeUndefined();
  });

  test("a second 'it is me' that would not be paid takes nothing from the first", async () => {
    // the second answer meets c1 only, in all three reads: it does not qualify, so there is no conflict
    const t = metModel((r, call) => (call >= 3 ? { ...r, checks: { c1: "met", c2: "not_met" } } : r));
    const r = await awardAfter([{ fields: RIGHT }, { fields: RIGHT }], t);
    expect(r.cards.map((c) => [c.speaker, c.met])).toEqual([["the_person", 2], ["the_person", 1]]);
    expect(r.paid).toBe(1);
  });

  test("who speaks never changes which card is paid: the earliest qualifying card, whatever each says", async () => {
    const speakers = ["the_person", "named_relation", "unnamed_source", "no_claim"] as const;
    // every way three cards can speak with at most one "it is me" among them
    for (const a of speakers)
      for (const b of speakers)
        for (const c of speakers) {
          if ([a, b, c].filter((s) => s === "the_person").length > 1) continue;
          const say = [a, b, c];
          // three reads per answer, answers one after another: calls 0–2 are the first card's
          const t = metModel((r, call) => ({ ...r, speaker: say[Math.floor(call / 3)] }));
          const r = await awardAfter([{ fields: RIGHT }, { fields: RIGHT }, { fields: RIGHT }], t);
          expect(r.cards.map((x) => x.speaker)).toEqual(say);
          expect(r.paid).toBe(1);
        }
  });

  test("a card with a check not met that came first is never paid: the earliest with every check met is", async () => {
    // the first answer meets c1 only, in all three reads; the second meets both
    const t = metModel((r, call) => (call < 3 ? { ...r, checks: { c1: "met", c2: "not_met" } } : r));
    const r = await awardAfter([{ fields: RIGHT }, { fields: RIGHT }], t);
    expect(r.cards.map((c) => [c.verdict, c.met])).toEqual([["checked", 1], ["checked", 2]]);
    expect(r.paid).toBe(2);
  });

  test("a check met by one read of three is not met: the card is never paid", async () => {
    const t = metModel((r, call) => (call === 1 ? r : { ...r, checks: { c1: "met", c2: "not_met" } }));
    const r = await awardAfter([{ fields: RIGHT }], t);
    expect(r.cards[0]).toMatchObject({ verdict: "checked", met: 1, checks: { c2: "not_met" } });
    expect(r.refused).toBe("no-pass");
  });

  test("a card without the contact the rule asks is ranked and shown, never paid", async () => {
    const r = await awardAfter([{ text: "It is me, Aigerim, write to me at the old address", fields: RIGHT }]);
    expect(r.cards[0]).toMatchObject({ verdict: "checked", contact: false, checks: { c1: "met", c2: "met" }, met: 2 });
    expect(r.refused).toBe("no-pass");
  });

  test("a rule without hidden facts is never paid at the deadline, whatever the model met", async () => {
    // POST /v1/rules refuses autoAward on such a rule; the award refuses it again on its own
    const r = await awardAfter([{ fields: {} }], metModel(), { ...RULE, slots: [] });
    expect(r.cards[0]).toMatchObject({ verdict: "checked", met: 2 });
    expect(r.cards[0]!.facts).toBeUndefined();
    expect(r.refused).toBe("no-pass");
  });

  test("without a model nothing is checked, so nothing is paid", async () => {
    const r = await awardAfter([{ fields: RIGHT }], null);
    expect(r.cards[0]).toMatchObject({ verdict: "cant_verify", reasons: ["code_only"], mode: "code-only" });
    expect(r.refused).toBe("no-pass");
  });

  test(`${AWARD_WRONG_BEFORE - 1} wrong answers before the earliest pass leave its award on, ${AWARD_WRONG_BEFORE} turn it off`, async () => {
    expect(AWARD_WRONG_BEFORE).toBe(5);
    const wrong = (n: number) => wrongPets.slice(0, n).map((h1) => ({ fields: { h1, h2: "41" } }));
    expect((await awardAfter([...wrong(4), { fields: RIGHT }])).paid).toBe(5);
    const off = await awardAfter([...wrong(5), { fields: RIGHT }, { text: "I am her sister, call me at +7 701 555 12 35", fields: RIGHT }]);
    expect(off.refused).toBe("no-auto-award");
    // the same wrong value again is another wrong answer
    expect((await awardAfter([...Array.from({ length: 5 }, () => ({ fields: { h1: "Rex", h2: "41" } })), { fields: RIGHT }])).refused).toBe("no-auto-award");
  });
});
