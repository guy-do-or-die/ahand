/** REVIEW-1 #2, #6, #7, #8: the reveal, erasure and award, against a fake chain and a dead relay. */
import { describe, expect, test } from "bun:test";

import { zeroHash, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

import { award, erase, settle } from "../src/award.ts";
import type { Card, GuardedGive } from "../src/api.ts";
import { keysWith } from "../src/keys.ts";
import type { Judge, ServedHand } from "../src/main.ts";
import { newNostrKey } from "../src/nostr.ts";

const GIVE = `0x${"cc".repeat(32)}` as Hex;
const SALT = `0x${"11".repeat(32)}` as Hex;

function fixture(state: string, safeGiveHash: Hex = GIVE) {
  const keys = keysWith(privateKeyToAccount(generatePrivateKey()));
  const r = newNostrKey();
  const env: GuardedGive = { v: 1, kind: "give", hand: { chainId: 84532, core: zeroHash.slice(0, 42) as Hex, handId: "7" }, giveLink: "x#y", text: "It is me", fields: { h1: "Barsik" }, salt: SALT, replyTo: newNostrKey().pub };
  let judgedCalls = 0;
  let sends = 0;
  const card = { giveHash: GIVE, verdict: "pass" } as Card;
  const h = {
    chainId: 84532, handId: 7n, guard: keys.jid.address, terms: { deadline: 10, autoAward: true },
    rule: { reveal: r.pub, slots: [{ id: "h1", value: "Barsik", variants: ["Барсик"] }] },
    answers: new Map([[GIVE, { giveHash: GIVE, envelope: env, shakes: [], give: {} }]]),
    links: new Set(["x#y"]), exact: new Map([["k", 1]]), copies: new Map(),
    engine: { wrongGuesses: () => 3, mode: () => "code-only", autoAwardOff: () => false, judge: async () => card },
    cards: [card], plain: { cardsHash: `0x${"dd".repeat(32)}` }, erased: false, revealTries: 0, judging: Promise.resolve(),
  } as unknown as ServedHand;
  const judge = {
    keys,
    config: { relays: ["ws://127.0.0.1:9"] },
    served: () => h,
    engine: { bestPass: (cards: Card[]) => cards.find((c) => c.verdict === "pass") },
    judged: async () => void judgedCalls++,
    base: {
      hand: async () => ({ state }),
      thankAt: async () => ({ giveHash: safeGiveHash, dataHash: zeroHash }),
      now: async () => ({ block: 1n, timestamp: 100 }),
      award: async () => {
        sends++;
        await new Promise((r) => setTimeout(r, 50));
        return `0x${"ee".repeat(32)}` as Hex;
      },
    },
    chainTime: 0,
  } as unknown as Judge;
  return { judge, h, counts: () => ({ judgedCalls, sends }) };
}

describe("settle", () => {
  test("a reveal no relay took is not erased; the next tick tries again", async () => {
    const { judge, h } = fixture("thanked");
    await settle(judge, h);
    expect(h.erased).toBe(false);
    expect(h.answers.size).toBe(1);
    expect(h.revealTries).toBe(1);
    expect(h.outcome).toBeUndefined();
  }, 20_000);
  test("a thank not yet in the safe head reveals nothing", async () => {
    const { judge, h } = fixture("thanked", zeroHash);
    await settle(judge, h);
    expect(h.revealTries).toBe(0);
    expect(h.erased).toBe(false);
  });
  test("an expired Hand nobody refunds is erased", async () => {
    const { judge, h } = fixture("expired");
    await settle(judge, h);
    expect(h.erased).toBe(true);
    expect(h.answers.size).toBe(0);
  });
  test("erase drops the hidden values, the core's spellings and guesses, keeps the counts", () => {
    const { h } = fixture("open");
    const before = h.engine;
    erase(h);
    expect(h.engine).not.toBe(before);
    expect(h.engine.wrongGuesses()).toBe(3);
    expect(h.engine.autoAwardOff()).toBe(true);
    expect(h.rule.slots[0]!.value).toBe("");
    expect(h.rule.slots[0]!.variants).toEqual([]);
    expect(h.links.size + h.exact.size + h.answers.size).toBe(0);
  });
});

describe("award", () => {
  test("waits for held answers to be judged, and concurrent calls send one transaction", async () => {
    const { judge, counts } = fixture("open");
    const [a, b] = await Promise.all([award(judge, 84532, 7n), award(judge, 84532, 7n)]);
    expect(a).toEqual(b);
    expect("txHash" in a).toBe(true);
    expect(counts().sends).toBe(1);
    expect(counts().judgedCalls).toBe(1);
  });
});
