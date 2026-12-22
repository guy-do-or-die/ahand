import "fake-indexeddb/auto";
import { plugin } from "bun";
import { beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Address, PublicClient } from "viem";

const example = readFileSync(join(import.meta.dir, "../../config/config.example.json"), "utf8");
plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${example};`, loader: "js" }));
  },
});

const { clearTipCursors, memoryCursors, readTipsTo } = await import("./tips");
const { configureDb, closeDb } = await import("../../store/db");

const CORE = "0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251" as Address;
const TIP = "0xaCbCB2B14C6642BAB4c7C06C2Eb9Fc0E81E809Cb" as Address;
const PAYEE = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC" as Address;

function mockClient(openedBlock: bigint, openedTimestamp: number, logsByBlock: Map<bigint, bigint[]>) {
  const getLogsCalls: { fromBlock: bigint; toBlock: bigint }[] = [];
  let latestBlock = 1_000n;
  const blockTime = (n: bigint) => BigInt(openedTimestamp) + (n - openedBlock) * 2n;

  const client = {
    chain: { id: 8453, blockTime: 2_000 },
    async getBlock(args?: { blockTag?: string; blockNumber?: bigint }) {
      const n = args?.blockNumber ?? latestBlock;
      return { number: n, timestamp: blockTime(n) };
    },
    async getLogs(args: { fromBlock: bigint; toBlock: bigint }) {
      getLogsCalls.push({ fromBlock: args.fromBlock, toBlock: args.toBlock });
      const out: { args: Record<string, unknown> }[] = [];
      for (let b = args.fromBlock; b <= args.toBlock; b++) {
        for (const amount of logsByBlock.get(b) ?? []) {
          out.push({ args: { amount } });
        }
      }
      return out;
    },
  } as unknown as PublicClient;

  return {
    client,
    getLogsCalls,
    setLatest(n: bigint) {
      latestBlock = n;
    },
  };
}

describe("readTipsTo incremental cursor", () => {
  beforeEach(() => {
    clearTipCursors();
    configureDb({ name: `tips-${Math.random()}` });
  });

  test("starts at openedBlock (not block 0), does 0 getLogs on same block, and scans only delta on new blocks", async () => {
    const openedBlock = 950n;
    const openedAt = 1_800_000_000;
    const logs = new Map<bigint, bigint[]>([
      [100n, [999n]], // before Hand opened: must never be scanned
      [960n, [5_000_000n]],
    ]);
    const mock = mockClient(openedBlock, openedAt, logs);
    const hand = { chainId: 8453, core: CORE, handId: "7" };
    const place = { kind: "shaker" as const, payee: PAYEE };

    const first = await readTipsTo(mock.client, TIP, hand, place, 1_000n, { deployBlock: 0n, openedAt });
    expect(first).toBe(5_000_000n);
    expect(mock.getLogsCalls).toEqual([{ fromBlock: 950n, toBlock: 1_000n }]);

    // Same block: zero getLogs calls.
    const second = await readTipsTo(mock.client, TIP, hand, place, 1_000n, { deployBlock: 0n, openedAt });
    expect(second).toBe(5_000_000n);
    expect(mock.getLogsCalls).toHaveLength(1);

    // Advance 3 blocks with a new tip at block 1002: only [1001, 1003] is scanned.
    logs.set(1_002n, [2_500_000n]);
    mock.setLatest(1_003n);
    const third = await readTipsTo(mock.client, TIP, hand, place, 1_003n, { deployBlock: 0n, openedAt });
    expect(third).toBe(7_500_000n);
    expect(mock.getLogsCalls).toEqual([
      { fromBlock: 950n, toBlock: 1_000n },
      { fromBlock: 1_001n, toBlock: 1_003n },
    ]);
  });

  test("returns 0n without scanning when openedAt is 0 (missing hand)", async () => {
    const mock = mockClient(10n, 1_800_000_000, new Map());
    (mock.client as unknown as { readContract: () => Promise<unknown[]> }).readContract = async () => [
      "0x0000000000000000000000000000000000000000",
      0,
      0,
      0,
      "0x0000000000000000000000000000000000000000",
      0,
      0,
      0n,
      "0x0000000000000000000000000000000000000000",
      "0x0000000000000000000000000000000000000000000000000000000000000000",
    ];
    const sum = await readTipsTo(mock.client, TIP, { chainId: 8453, core: CORE, handId: "999" }, { kind: "shaker", payee: PAYEE }, 1_000n);
    expect(sum).toBe(0n);
    expect(mock.getLogsCalls).toHaveLength(0);
  });
  test("a block that comes while a read is out gets that read's answer: one read per place at a time", async () => {
    const openedAt = 1_800_000_000;
    const mock = mockClient(950n, openedAt, new Map([[960n, [5n]]]));
    const hand = { chainId: 8453, core: CORE, handId: "8" };
    const place = { kind: "shaker" as const, payee: PAYEE };
    const both = await Promise.all([
      readTipsTo(mock.client, TIP, hand, place, 1_000n, { openedAt }),
      readTipsTo(mock.client, TIP, hand, place, 1_001n, { openedAt }),
    ]);
    expect(both).toEqual([5n, 5n]);
    expect(mock.getLogsCalls).toEqual([{ fromBlock: 950n, toBlock: 1_000n }]);
    // The next block goes on from where the read that was out got to.
    expect(await readTipsTo(mock.client, TIP, hand, place, 1_001n, { openedAt })).toBe(5n);
    expect(mock.getLogsCalls).toEqual([
      { fromBlock: 950n, toBlock: 1_000n },
      { fromBlock: 1_001n, toBlock: 1_001n },
    ]);
  });

  test("a kept cursor outlives the tab: a reload reads only the blocks after it", async () => {
    const openedAt = 1_800_000_000;
    const kept = new Map();
    const hand = { chainId: 8453, core: CORE, handId: "9" };
    const place = { kind: "shaker" as const, payee: PAYEE };
    const before = mockClient(950n, openedAt, new Map([[960n, [5n]]]));
    expect(await readTipsTo(before.client, TIP, hand, place, 1_000n, { openedAt, cursors: memoryCursors(kept) })).toBe(5n);
    clearTipCursors(); // the tab is gone
    const after = mockClient(950n, openedAt, new Map([[1_002n, [2n]]]));
    expect(await readTipsTo(after.client, TIP, hand, place, 1_003n, { openedAt, cursors: memoryCursors(kept) })).toBe(7n);
    expect(after.getLogsCalls).toEqual([{ fromBlock: 1_001n, toBlock: 1_003n }]);
  });

  test("the device's own cursors are kept in IndexedDB, as decimal strings", async () => {
    try {
      const openedAt = 1_800_000_000;
      const hand = { chainId: 8453, core: CORE, handId: "10" };
      const place = { kind: "shaker" as const, payee: PAYEE };
      const mock = mockClient(950n, openedAt, new Map([[960n, [5n]]]));
      expect(await readTipsTo(mock.client, TIP, hand, place, 1_000n, { openedAt })).toBe(5n);
      clearTipCursors();
      const { get } = await import("../../store/db");
      expect(await get("cursors", `tips:8453:${CORE.toLowerCase()}:10:${PAYEE.toLowerCase()}`)).toEqual({
        id: `tips:8453:${CORE.toLowerCase()}:10:${PAYEE.toLowerCase()}`,
        from: "950",
        to: "1000",
        sum: "5",
      });
      const again = mockClient(950n, openedAt, new Map([[1_001n, [1n]]]));
      expect(await readTipsTo(again.client, TIP, hand, place, 1_001n, { openedAt })).toBe(6n);
      expect(again.getLogsCalls).toEqual([{ fromBlock: 1_001n, toBlock: 1_001n }]);
    } finally {
      closeDb();
    }
  });
});

