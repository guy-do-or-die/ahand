import { plugin } from "bun";
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Address, PublicClient } from "viem";

const example = readFileSync(join(import.meta.dir, "../config/config.example.json"), "utf8");
plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${example};`, loader: "js" }));
  },
});

const { firstPicked, readSignals, rowsOf } = await import("./signals");

const SIGNALS = "0x1111111111111111111111111111111111111111" as Address;
const CORE = "0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251" as Address;
const ACCOUNT = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8" as Address;

describe("readSignals", () => {
  test("reads latest block once across all Raised logs and skips genesis scan when fromBlock <= 0 on a long chain", async () => {
    let getBlockCalls = 0;
    let getLogsCalls = 0;
    const client = {
      async readContract({ functionName }: { functionName: string }) {
        if (functionName === "balanceOfBatch") return [1n, 2n, 3n, 1n];
        if (functionName === "counted") return 9_500_000n;
        if (functionName === "downed") return 1_500_000n;
        if (functionName === "hands") {
          return [ACCOUNT, 1_800_010_000, 1_800_000_000, 1_800_005_000, ACCOUNT, 250, 7000, 10n, ACCOUNT, "0x" + "00".repeat(32)];
        }
        if (functionName === "thanks") {
          return ["0x" + "11".repeat(32), "0x" + "00".repeat(32)];
        }
        throw new Error(`unexpected call: ${functionName}`);
      },
      async getBlock() {
        getBlockCalls++;
        return { number: 50_000n, timestamp: 1_800_006_000n };
      },
      async getLogs() {
        getLogsCalls++;
        return [{ args: { handId: 1n } }, { args: { handId: 2n } }, { args: { handId: 3n } }];
      },
    } as unknown as PublicClient;

    // With fromBlock = 0 on a long chain (> 10_000 blocks): refuses genesis scan cleanly.
    const guarded = await readSignals(client, SIGNALS, CORE, ACCOUNT, 0n, true);
    expect(guarded.counts).toEqual([1n, 2n, 3n, 1n]);
    expect(guarded.counted).toBe(9_500_000n);
    expect(guarded.downed).toBe(1_500_000n);
    expect(guarded.facts).toBeUndefined();
    expect(getLogsCalls).toBe(0);

    // With configured deployBlock: reads getBlock once total regardless of how many hands exist.
    getBlockCalls = 0;
    const full = await readSignals(client, SIGNALS, CORE, ACCOUNT, 49_000n, true);
    expect(getBlockCalls).toBe(1);
    expect(getLogsCalls).toBe(1);
    expect(full.facts).toEqual({ raised: 3, thanked: 3, returned: 0 });
  });
});

describe("rowsOf", () => {
  test("the row has the same places for everybody, whatever is held and before anything is read: the gestures in a Hand's order, then 👍 and 👎", () => {
    const hands = (read: Parameters<typeof rowsOf>[0]) => rowsOf(read).map(({ row }) => row.hand);
    expect(hands({ counts: [1n, 0n, 0n, 0n], counted: 25_000n, downed: 0n })).toEqual(["🙌", "🙏", "👍", "👎"]);
    expect(hands({ counts: [0n, 0n, 0n, 0n], counted: 0n, downed: 0n })).toEqual(["🙌", "🙏", "👍", "👎"]);
    expect(hands(undefined)).toEqual(["🙌", "🙏", "👍", "👎"]);
  });

  test("only 👍 and 👎 carry a sum, so only their discs can fill: 🙏 and 🙌 are counted and have none", () => {
    const sums = rowsOf({ counts: [3n, 2n, 1n, 1n], counted: 1_500_000n, downed: 2_000_000n }).map(({ row, sum }) => [row.hand, sum]);
    expect(sums).toEqual([["🙌", undefined], ["🙏", undefined], ["👍", 1_500_000n], ["👎", 2_000_000n]]);
  });
});

describe("firstPicked", () => {
  const first = (read: Parameters<typeof rowsOf>[0]) => firstPicked(rowsOf(read));

  test("the row starts on 👎 when there is any, then on 👍, then on the first gesture that is held, in the row's order", () => {
    expect(first({ counts: [1n, 1n, 2n, 1n], counted: 4_000_000n, downed: 1_000_000n })).toBe(6n);
    expect(first({ counts: [1n, 0n, 0n, 0n], counted: 0n, downed: 50_000n })).toBe(6n);
    expect(first({ counts: [1n, 0n, 0n, 0n], counted: 25_000n, downed: 0n })).toBe(5n);
    expect(first({ counts: [1n, 1n, 0n, 0n], counted: 0n, downed: 0n })).toBe(3n);
    expect(first({ counts: [1n, 0n, 0n, 0n], counted: 0n, downed: 0n })).toBe(4n);
  });

  test("with nothing held, and before anything is read, it starts on 👍, whose words say what the first one comes at", () => {
    expect(first({ counts: [0n, 0n, 0n, 0n], counted: 0n, downed: 0n })).toBe(5n);
    expect(first(undefined)).toBe(5n);
  });
});
