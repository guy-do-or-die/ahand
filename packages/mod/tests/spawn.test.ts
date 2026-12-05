/**
 * A Hand's name stands only by the guard's own gate (the factory reader's `keyOf(handId) == K`),
 * the mod spawns only through the spawner that reader reads, and never sends a second spawn beside
 * one not yet mined (REVIEW-2 #1, #2, #6).
 */
import { describe, expect, test } from "bun:test";

import type { Address, Hex } from "viem";

import type { ModChain } from "../src/chain.ts";
import type { Ens } from "../src/ens.ts";
import type { Mod, ServedHand } from "../src/main.ts";
import { ensureName, Spawner } from "../src/spawn.ts";

const SPAWNER = "0x1111111111111111111111111111111111111111" as Address;
const K = "0x3333333333333333333333333333333333333333" as Address;
const OTHER = "0x4444444444444444444444444444444444444444" as Address;
const ZERO = "0x0000000000000000000000000000000000000000" as Address;
const ZERO32 = `0x${"00".repeat(32)}` as Hex;

interface World {
  keyOf: Address;
  readerSpawner?: Address;
  /** J_id's mined transaction count. */
  latest: number;
  pending: number;
  /** Transactions the node knows. */
  known: Set<Hex>;
  /** What `wait` does: mine the transaction, or time out. */
  mine: boolean;
}

function world(over: Partial<World> = {}) {
  const w: World = { keyOf: ZERO, readerSpawner: SPAWNER, latest: 5, pending: 5, known: new Set(), mine: true, ...over };
  const sent: { tx: Hex; nonce: number }[] = [];
  let simulated = 0;
  const client = {
    readContract: async ({ functionName }: { functionName: string }) => ({ labelOf: "h11155111-a04fbac5-7" })[functionName],
    simulateContract: async () => (simulated++, { request: {} }),
    getTransactionCount: async ({ blockTag }: { blockTag: string }) => (blockTag === "latest" ? w.latest : w.pending),
    getTransaction: async ({ hash }: { hash: Hex }) => {
      if (!w.known.has(hash)) throw Object.assign(new Error("gone"), { name: "TransactionNotFoundError" });
      return {};
    },
  };
  const chain = {
    jid: { address: "0x5555555555555555555555555555555555555555" },
    keyOf: async () => w.keyOf,
    readerSpawner: async () => w.readerSpawner,
    wallet: {
      writeContract: async ({ nonce }: { nonce: number }) => {
        const tx = `0x${String(sent.length + 1).padStart(64, "0")}` as Hex;
        sent.push({ tx, nonce });
        w.known.add(tx);
        w.pending = Math.max(w.pending, nonce + 1);
        return tx;
      },
    },
    wait: async (tx: Hex) => {
      if (!w.mine) throw Object.assign(new Error("timeout"), { name: "WaitForTransactionReceiptTimeoutError" });
      w.latest = Math.max(w.latest, sent.find((s) => s.tx === tx)!.nonce + 1);
      w.keyOf = K;
      return true;
    },
  } as unknown as ModChain;
  const ens = { client, modName: "mod.ahand.eth" } as unknown as Ens;
  const spawner = new Spawner(ens, chain, SPAWNER);
  const mod = { spawner, chain, keys: { k: { address: K }, n: ZERO32 }, tee: { info: async () => ({}) } } as unknown as Mod;
  const h = { handId: 7n, expiry: 99, guard: K, terms: { ruleHash: ZERO32 }, erased: false, nameStands: false, nameTries: 0 } as unknown as ServedHand;
  const args = { handId: 7n, expiry: 1, k: K, n: ZERO32, guard: K, ruleHash: ZERO32, compose: ZERO32 };
  return { w, sent, mod, h, spawner, run: () => spawner.spawn(args), simulated: () => simulated };
}

describe("a Hand's name stands by the guard's gate", () => {
  test("the reader says K: left alone", async () => {
    const t = world({ keyOf: K });
    expect(await t.spawner.nameOf(7n, K)).toEqual({ name: "h11155111-a04fbac5-7.mod.ahand.eth", stands: true });
    expect((await t.run()).tx).toBeUndefined();
    expect(t.simulated()).toBe(0);
  });
  test("the reader says another key or none (a squat, an expired parent): spawned again", async () => {
    for (const keyOf of [OTHER, ZERO]) {
      const t = world({ keyOf });
      expect((await t.spawner.nameOf(7n, K))?.stands).toBe(false);
      expect((await t.run()).tx).toBeDefined();
      expect(t.simulated()).toBe(1);
    }
  });
});

describe("the spawner is the one the factory's reader reads", () => {
  test("same address: ok", async () => {
    expect((await world().spawner.check()).same).toBe(true);
  });
  test("another spawner, or a reader without one: refused", async () => {
    expect((await world({ readerSpawner: OTHER }).spawner.check()).same).toBe(false);
    expect((await world({ readerSpawner: undefined }).spawner.check()).same).toBe(false);
  });
});

describe("one spawn in flight", () => {
  test("a spawn not mined within the wait is never joined by a second one", async () => {
    const t = world({ mine: false });
    expect(await ensureName(t.mod, t.h)).toBe(false);
    expect(t.sent.length).toBe(1);
    expect(t.h.spawning).toEqual({ tx: t.sent[0]!.tx, nonce: 5 });
    for (let i = 0; i < 3; i++) expect(await ensureName(t.mod, t.h)).toBe(false);
    expect(t.sent.length).toBe(1);
  });
  test("once mined it stands, and nothing more is sent", async () => {
    const t = world({ mine: false });
    await ensureName(t.mod, t.h);
    t.w.latest = 6;
    t.w.keyOf = K;
    expect(await ensureName(t.mod, t.h)).toBe(true);
    expect(t.h.spawning).toBeUndefined();
    expect(t.sent.length).toBe(1);
  });
  test("a spawn the node forgot is replaced under its own nonce, so at most one is mined", async () => {
    const t = world({ mine: false });
    await ensureName(t.mod, t.h);
    t.w.known.clear();
    t.w.mine = true;
    expect(await ensureName(t.mod, t.h)).toBe(true);
    expect(t.sent.map((s) => s.nonce)).toEqual([5, 5]);
  });
});
