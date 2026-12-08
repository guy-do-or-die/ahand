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

const { clearTipCursors, readTipsTo } = await import("./tips");

const CORE = "0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251" as Address;
const TIP = "0xe12Cc0ced85226da8b88d1045d6b21474ab688d6" as Address;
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
});
