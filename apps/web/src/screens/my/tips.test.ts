import "fake-indexeddb/auto";
import { plugin } from "bun";
import { beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { TIP_ABI } from "@ahand/sdk";
import { encodeAbiParameters, encodeEventTopics, numberToHex, type Address, type Hex, type PublicClient, type RpcLog } from "viem";

const example = readFileSync(join(import.meta.dir, "../../config/config.example.json"), "utf8");
plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${example};`, loader: "js" }));
  },
});

const { clearTipCursors, deviceCursors, memoryCursors, readTipsTo, TIPS_KEPT } = await import("./tips");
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
    expect(first.sum).toBe(5_000_000n);
    expect(mock.getLogsCalls).toEqual([{ fromBlock: 950n, toBlock: 1_000n }]);

    // Same block: zero getLogs calls.
    const second = await readTipsTo(mock.client, TIP, hand, place, 1_000n, { deployBlock: 0n, openedAt });
    expect(second.sum).toBe(5_000_000n);
    expect(mock.getLogsCalls).toHaveLength(1);

    // Advance 3 blocks with a new tip at block 1002: only [1001, 1003] is scanned.
    logs.set(1_002n, [2_500_000n]);
    mock.setLatest(1_003n);
    const third = await readTipsTo(mock.client, TIP, hand, place, 1_003n, { deployBlock: 0n, openedAt });
    expect(third.sum).toBe(7_500_000n);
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
    expect(sum.sum).toBe(0n);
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
    expect(both.map(({ sum }) => sum)).toEqual([5n, 5n]);
    expect(mock.getLogsCalls).toEqual([{ fromBlock: 950n, toBlock: 1_000n }]);
    // The next block goes on from where the read that was out got to.
    expect((await readTipsTo(mock.client, TIP, hand, place, 1_001n, { openedAt })).sum).toBe(5n);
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
    expect((await readTipsTo(before.client, TIP, hand, place, 1_000n, { openedAt, cursors: memoryCursors(kept) })).sum).toBe(5n);
    clearTipCursors(); // the tab is gone
    const after = mockClient(950n, openedAt, new Map([[1_002n, [2n]]]));
    expect((await readTipsTo(after.client, TIP, hand, place, 1_003n, { openedAt, cursors: memoryCursors(kept) })).sum).toBe(7n);
    expect(after.getLogsCalls).toEqual([{ fromBlock: 1_001n, toBlock: 1_003n }]);
  });

  test("the device's own cursors are kept in IndexedDB, as decimal strings", async () => {
    try {
      const openedAt = 1_800_000_000;
      const hand = { chainId: 8453, core: CORE, handId: "10" };
      const place = { kind: "shaker" as const, payee: PAYEE };
      const mock = mockClient(950n, openedAt, new Map([[960n, [5n]]]));
      expect((await readTipsTo(mock.client, TIP, hand, place, 1_000n, { openedAt })).sum).toBe(5n);
      clearTipCursors();
      const { get } = await import("../../store/db");
      expect(await get("cursors", `tips:8453:${CORE.toLowerCase()}:10:${PAYEE.toLowerCase()}`)).toEqual({
        id: `tips:8453:${CORE.toLowerCase()}:10:${PAYEE.toLowerCase()}`,
        from: "950",
        to: "1000",
        sum: "5",
      });
      const again = mockClient(950n, openedAt, new Map([[1_001n, [1n]]]));
      expect((await readTipsTo(again.client, TIP, hand, place, 1_001n, { openedAt })).sum).toBe(6n);
      expect(again.getLogsCalls).toEqual([{ fromBlock: 1_001n, toBlock: 1_001n }]);
    } finally {
      closeDb();
    }
  });
});


describe("an answer's tips, one by one", () => {
  const OTHER = "0x90F79bf6EB2c4f870365E785982E1f101E93b906" as Address;
  const [MINE, SECOND] = [`0x${"a1".repeat(32)}`, `0x${"b2".repeat(32)}`] as [Hex, Hex];
  const hand = { chainId: 8453, core: CORE, handId: "6" };
  const place = { kind: "giver" as const, giveLink: "the answer's link" };
  const topics = (eventName: "Tipped" | "ShakerTipped" | "GiverTipped", args: Record<string, unknown>) => encodeEventTopics({ abi: TIP_ABI, eventName, args: args as never }) as [Hex, ...Hex[]];

  /** One tip as Tip logs it: the whole, each shaker's payout, then the giver's to the Give `give`. */
  function tipLogs(block: bigint, give: Hex, shakers: [Address, bigint][], rest: bigint, at?: number): RpcLog[] {
    const logs: { topics: [Hex, ...Hex[]]; data: Hex }[] = [
      { topics: topics("Tipped", { handId: 6n, tipper: OTHER, token: OTHER }), data: encodeAbiParameters([{ type: "uint256" }, { type: "bytes32" }], [rest, give]) },
      ...shakers.map(([payee, amount], n) => ({ topics: topics("ShakerTipped", { handId: 6n, payee, tipper: OTHER }), data: encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }], [BigInt(n), amount]) })),
      // One account signs every answer here, and is paid itself.
      { topics: topics("GiverTipped", { handId: 6n, signer: PAYEE, tipper: OTHER }), data: encodeAbiParameters([{ type: "address" }, { type: "uint256" }, { type: "bytes32" }], [PAYEE, rest, give]) },
    ];
    return logs.map((log, n) => ({ ...log, address: TIP, blockNumber: numberToHex(block), blockHash: MINE, transactionHash: MINE, transactionIndex: "0x0", logIndex: numberToHex(n), removed: false, ...(at === undefined ? {} : { blockTimestamp: numberToHex(at) }) }) as unknown as RpcLog);
  }
  function node(logs: RpcLog[], { most, deadFrom }: { most?: bigint; deadFrom?: bigint } = {}) {
    const asked: [bigint, bigint][] = [];
    const client = {
      chain: { id: 8453, blockTime: 2_000 },
      getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({ number: blockNumber, timestamp: 5_000n + blockNumber }),
      async request({ params }: { params: [{ fromBlock: Hex; toBlock: Hex }] }) {
        const [from, to] = [BigInt(params[0].fromBlock), BigInt(params[0].toBlock)];
        asked.push([from, to]);
        if (most !== undefined && to - from + 1n > most) throw new Error("request limit reached");
        if (deadFrom !== undefined && from >= deadFrom) throw new Error("no answer");
        return logs.filter((log) => BigInt(log.blockNumber!) >= from && BigInt(log.blockNumber!) <= to);
      },
    } as unknown as PublicClient;
    return { client, asked };
  }
  /** The Hand opened at block 950, and the answer's link was read already. */
  const opened = () => memoryCursors(new Map([[`8453:${CORE.toLowerCase()}:6:${place.giveLink}`, { openedBlock: 950n, scannedTo: 949n, sum: 0n, tips: [], give: { hash: MINE, payee: PAYEE } }]]));

  test("several tips add up; a share that came to the same address by a pass counts, another's does not, nor a tip to another answer of the same person", async () => {
    const usd = 1_000_000n;
    const { client, asked } = node([
      ...tipLogs(960n, MINE, [], 10n * usd, 7_000),
      ...tipLogs(961n, SECOND, [[PAYEE, 5n * usd]], 25n * usd, 7_100),
      ...tipLogs(970n, MINE, [[OTHER, 3n * usd], [PAYEE, 2n * usd]], 38n * usd),
      ...tipLogs(1_002n, MINE, [], 1n * usd, 7_300),
    ]);
    const cursors = opened();
    const first = await readTipsTo(client, TIP, hand, place, 1_000n, { cursors });
    expect(first).toEqual({
      sum: 50n * usd,
      tips: [
        { id: "960-1", amount: 10n * usd, at: 7_000 },
        // The node named no time in the log: the block was asked.
        { id: "970-3", amount: 40n * usd, at: 5_970 },
      ],
    });
    const next = await readTipsTo(client, TIP, hand, place, 1_003n, { cursors });
    expect([next.sum, next.tips.map(({ id }) => id)]).toEqual([51n * usd, ["960-1", "970-3", "1002-1"]]);
    expect(asked).toEqual([
      [950n, 1_000n],
      [1_001n, 1_003n],
    ]);
  });

  test("a long-open Hand is read in few wide requests; a node that refuses one is asked in the SDK's windows; a read cut short goes on from the last span", async () => {
    const wide = node(tipLogs(130_000n, MINE, [], 3n, 7_000));
    expect((await readTipsTo(wide.client, TIP, hand, place, 140_949n, { cursors: opened() })).sum).toBe(3n);
    expect(wide.asked).toEqual([[950n, 50_949n], [50_950n, 100_949n], [100_950n, 140_949n]]);

    clearTipCursors();
    const narrow = node(tipLogs(5_000n, MINE, [], 3n, 7_000), { most: 2_000n });
    expect((await readTipsTo(narrow.client, TIP, hand, place, 60_949n, { cursors: opened() })).sum).toBe(3n);
    expect(narrow.asked.filter(([from, to]) => to - from >= 2_000n)).toEqual([[950n, 50_949n]]);

    clearTipCursors();
    const cursors = opened();
    const cut = node(tipLogs(5_000n, MINE, [], 3n, 7_000), { deadFrom: 50_950n });
    await expect(readTipsTo(cut.client, TIP, hand, place, 60_949n, { cursors })).rejects.toThrow("no answer");
    const again = node([]);
    expect((await readTipsTo(again.client, TIP, hand, place, 60_949n, { cursors })).sum).toBe(3n);
    expect(again.asked).toEqual([[50_950n, 60_949n]]);
  });

  test("of very many the latest are kept one by one, and the sum holds them all", async () => {
    const many = Array.from({ length: TIPS_KEPT + 5 }, (_, n) => tipLogs(960n + BigInt(n), MINE, [], 2n, 7_000 + n)).flat();
    const { sum, tips } = await readTipsTo(node(many).client, TIP, hand, place, 1_000n, { cursors: opened() });
    expect([sum, tips.length, tips[0]!.at]).toEqual([2n * BigInt(TIPS_KEPT + 5), TIPS_KEPT, 7_005]);
  });

  test("the device keeps them across a reload; what an older build kept for an answer is read anew", async () => {
    configureDb({ name: `tips-kept-${Math.random()}` });
    clearTipCursors();
    try {
      const { put } = await import("../../store/db");
      const cursor = { openedBlock: 950n, scannedTo: 1_000n, sum: 7n, tips: [{ id: "960-1", amount: 7n, at: 7_000 }], give: { hash: MINE, payee: PAYEE } };
      await deviceCursors.set("one", cursor);
      clearTipCursors();
      expect(await deviceCursors.get("one")).toEqual(cursor);
      await put("cursors", { id: "tips:old", from: "950", to: "1000", sum: "7", give: { signer: PAYEE, payee: PAYEE } as never });
      expect(await deviceCursors.get("old")).toBeUndefined();
    } finally {
      closeDb();
    }
  });
});
