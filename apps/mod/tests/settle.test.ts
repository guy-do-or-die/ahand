/** REVIEW-1 #2, #6, #7, #8: the reveal, erasure and award, against a fake chain and a dead relay. */
import { describe, expect, test } from "bun:test";

import { zeroHash, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

import { award, erase, settle } from "../src/award.ts";
import type { Card, GuardedGive } from "../src/api.ts";
import { keysWith } from "../src/keys.ts";
import type { Mod, ServedHand } from "../src/main.ts";
import { newNostrKey } from "../src/nostr.ts";

const GIVE = `0x${"cc".repeat(32)}` as Hex;
const SALT = `0x${"11".repeat(32)}` as Hex;

/**
 * A Hand and a mod over a fake chain. `depth`: the mod reveals REVEAL_AFTER blocks under the latest
 * head instead of at the safe head; `chain.block` is that head and `chain.thankIn` the block the
 * thank is in (undefined: in no block of the chain now). Every `thankAt` is remembered.
 */
function fixture(state: string, safeGiveHash: Hex = GIVE, depth?: number) {
  const chain = { block: 100n, thankIn: 90n as bigint | undefined, asked: [] as ("safe" | "finalized" | "latest" | bigint)[] };
  const keys = keysWith(privateKeyToAccount(generatePrivateKey()));
  const r = newNostrKey();
  const env: GuardedGive = { v: 1, kind: "give", hand: { chainId: 84532, core: zeroHash.slice(0, 42) as Hex, handId: "7" }, giveLink: "x#y", text: "It is me", fields: { h1: "Barsik" }, salt: SALT, replyTo: newNostrKey().pub };
  let allCheckedCalls = 0;
  let sends = 0;
  const card = { giveHash: GIVE, verdict: "checked" } as Card;
  const h = {
    chainId: 84532, handId: 7n, guard: keys.jid.address, terms: { deadline: 10, modThanks: true },
    rule: { reveal: r.pub, slots: [{ id: "h1", value: "Barsik", variants: ["Барсик"] }] },
    answers: new Map([[GIVE, { giveHash: GIVE, envelope: env, shakes: [], give: {} }]]),
    links: new Set(["x#y"]), exact: new Map([["k", 1]]), copies: new Map(),
    engine: { wrongGuesses: () => 3, mode: () => "code-only", autoAwardOff: () => false, mod: async () => card },
    cards: [card], plain: { cardsHash: `0x${"dd".repeat(32)}` }, erased: false, revealTries: 0, judging: Promise.resolve(),
  } as unknown as ServedHand;
  const mod = {
    keys,
    config: { relays: ["ws://127.0.0.1:9"], revealAfter: depth ?? "safe" },
    served: () => h,
    engine: { awardCard: (cards: Card[]) => cards.find((c) => c.verdict === "checked") },
    allChecked: async () => void allCheckedCalls++,
    chain: {
      hand: async () => ({ state }),
      thankAt: async (_: bigint, at: "safe" | bigint) => {
        chain.asked.push(at);
        if (at === "safe") return { giveHash: safeGiveHash, dataHash: zeroHash };
        const there = chain.thankIn !== undefined && typeof at === "bigint" && at >= chain.thankIn;
        return { giveHash: there ? GIVE : zeroHash, dataHash: zeroHash };
      },
      now: async () => ({ block: depth === undefined ? 1n : chain.block, timestamp: 100 }),
      relayThank: async () => {
        sends++;
        await new Promise((r) => setTimeout(r, 50));
        return `0x${"ee".repeat(32)}` as Hex;
      },
    },
    chainTime: 0,
  } as unknown as Mod;
  return { mod, h, chain, counts: () => ({ allCheckedCalls, sends }) };
}

describe("settle", () => {
  test("a reveal no relay took is not erased; the next tick tries again", async () => {
    const { mod, h } = fixture("thanked");
    await settle(mod, h);
    expect(h.erased).toBe(false);
    expect(h.answers.size).toBe(1);
    expect(h.revealTries).toBe(1);
    expect(h.outcome).toBeUndefined();
  }, 20_000);
  test("a thank not yet in the safe head reveals nothing", async () => {
    const { mod, h } = fixture("thanked", zeroHash);
    await settle(mod, h);
    expect(h.revealTries).toBe(0);
    expect(h.erased).toBe(false);
  });
  test("REVEAL_AFTER safe, the default, reads the thank at the safe head only", async () => {
    const { mod, h, chain } = fixture("thanked");
    await settle(mod, h);
    expect(chain.asked).toEqual(["safe"]);
    expect(h.revealTries).toBe(1);
  }, 20_000);
  test("REVEAL_AFTER N waits until the thank is N blocks under the latest head, then reveals", async () => {
    const { mod, h, chain } = fixture("thanked", zeroHash, 30);
    chain.block = 110n; // the thank, in block 90, is 20 deep
    await settle(mod, h);
    expect(chain.asked).toEqual([80n]);
    expect(h.revealTries).toBe(0);
    expect(h.erased).toBe(false);
    chain.block = 120n; // now 30 deep
    await settle(mod, h);
    expect(chain.asked).toEqual([80n, 90n]);
    expect(h.revealTries).toBe(1);
  }, 20_000);
  test("REVEAL_AFTER N reveals nothing when the thank has vanished from the chain at that depth", async () => {
    const { mod, h, chain } = fixture("thanked", GIVE, 30);
    chain.block = 200n;
    chain.thankIn = undefined; // the latest read said thanked; the chain the RPC follows now has no thank
    await settle(mod, h);
    expect(chain.asked).toEqual([170n]);
    expect(h.revealTries).toBe(0);
    expect(h.erased).toBe(false);
    expect(h.outcome).toBeUndefined();
  });
  test("REVEAL_AFTER N reads nothing while the chain is shorter than N", async () => {
    const { mod, h, chain } = fixture("thanked", GIVE, 30);
    chain.block = 29n;
    await settle(mod, h);
    expect(chain.asked).toEqual([]);
    expect(h.revealTries).toBe(0);
  });
  test("an expired Hand nobody refunds is erased", async () => {
    const { mod, h } = fixture("expired");
    await settle(mod, h);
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
  test("waits for held answers to be checked, and concurrent calls send one transaction", async () => {
    const { mod, counts } = fixture("open");
    const [a, b] = await Promise.all([award(mod, 84532, 7n), award(mod, 84532, 7n)]);
    expect(a).toEqual(b);
    expect("txHash" in a).toBe(true);
    expect(counts().sends).toBe(1);
    expect(counts().allCheckedCalls).toBe(1);
  });
});

describe("the Hand's name before an award", () => {
  const withSpawner = (stands: boolean) => {
    const f = fixture("open");
    let spawns = 0;
    const m = f.mod as unknown as Record<string, unknown>;
    m.spawner = {
      spawn: async () => {
        spawns++;
        await new Promise((r) => setTimeout(r, 20));
        return { name: "h11155111-a04fbac5-7.mod.ahand.eth" };
      },
      nameOf: async () => ({ name: "h11155111-a04fbac5-7.mod.ahand.eth", stands }),
    };
    m.tee = { info: async () => ({}) };
    m.keys = (f.mod as unknown as { keys: unknown }).keys;
    Object.assign(f.h, { expiry: 99, nameStands: false, nameTries: 0, terms: { ...f.h.terms, ruleHash: zeroHash } });
    return { ...f, spawns: () => spawns };
  };
  test("no name standing: no award, the refusal says why", async () => {
    const t = withSpawner(false);
    const body = (await award(t.mod, 84532, 7n)) as { refused?: string };
    expect(body.refused).toBe("no-name");
    expect(t.counts().sends).toBe(0);
    expect(t.h.nameTries).toBe(1);
  });
  test("a name that stands lets the award go, and concurrent naming shares one try", async () => {
    const t = withSpawner(true);
    const { ensureName } = await import("../src/spawn.ts");
    const [a, b] = await Promise.all([ensureName(t.mod, t.h), ensureName(t.mod, t.h)]);
    expect(a && b).toBe(true);
    expect(t.spawns()).toBe(1);
    const body = await award(t.mod, 84532, 7n);
    expect("txHash" in body).toBe(true);
  });
  test("failed tries back off, a standing name is checked about once a minute", async () => {
    const { nameDue } = await import("../src/spawn.ts");
    const h = { nameStands: false, nameTries: 3 } as ServedHand;
    expect([1, 2, 7, 8, 16].map((t) => nameDue(h, t))).toEqual([false, false, false, true, true]);
    h.nameStands = true;
    expect([14, 15, 30].map((t) => nameDue(h, t))).toEqual([false, true, true]);
  });
});
