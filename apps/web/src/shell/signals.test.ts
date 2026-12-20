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

const { comesAtSum, readSignals, rowsOf } = await import("./signals");

const SIGNALS = "0x1111111111111111111111111111111111111111" as Address;
const CORE = "0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251" as Address;
const ACCOUNT = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8" as Address;

describe("readSignals", () => {
  test("reads latest block once across all Raised logs and skips genesis scan when fromBlock <= 0 on a long chain", async () => {
    let getBlockCalls = 0;
    let getLogsCalls = 0;
    const client = {
      async readContract({ functionName }: { functionName: string }) {
        if (functionName === "balanceOfBatch") return [5n, 0n, 1n, 2n, 3n, 1n];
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
    expect(guarded.counts).toEqual([5n, 0n, 1n, 2n, 3n, 1n]);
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

describe("readSignals in the viewer's own sheet", () => {
  test("what waits: the hands the account raised whose ✋ is not recorded, and the thanked hands it passed on whose 🤝 it has not taken, one a hand and none on its own; no hand is read for facts there", async () => {
    let handReads = 0;
    const client = {
      async readContract({ functionName, args }: { functionName: string; args: unknown[] }) {
        if (functionName === "balanceOfBatch") return [1n, 0n, 0n, 0n, 0n, 0n];
        if (functionName === "counted" || functionName === "downed") return 0n;
        if (functionName === "raiseMinted") return args[0] === 7n;
        if (functionName === "shakeMinted") return args[0] === 20n && args[1] === ACCOUNT;
        handReads++;
        throw new Error(`unexpected call: ${functionName}`);
      },
      async getBlock() {
        return { number: 50_000n, timestamp: 1_800_006_000n };
      },
      async getLogs({ event }: { event: { name: string } }) {
        // Passed on: Hand 20 (taken), Hand 21 at two places of its route, and Hand 8, which is the account's own.
        if (event.name === "Shaken") return [{ args: { handId: 20n } }, { args: { handId: 21n } }, { args: { handId: 21n } }, { args: { handId: 8n } }];
        return [{ args: { handId: 7n } }, { args: { handId: 8n } }, { args: { handId: 9n } }];
      },
    } as unknown as PublicClient;

    const own = await readSignals(client, SIGNALS, CORE, ACCOUNT, 49_000n, false, true);
    expect(own.waiting).toEqual({ raise: [8n, 9n], shake: [21n] });
    expect(own.facts).toBeUndefined();
    expect(handReads).toBe(0);

    // Anyone else's sheet reads nothing of what waits.
    const other = await readSignals(client, SIGNALS, CORE, ACCOUNT, 49_000n, true);
    expect(other.waiting).toBeUndefined();
  });
});

describe("rowsOf", () => {
  const ALL = ["✋", "🤝", "🙌", "🙏", "👍", "👎"];

  test("the row has the same six places for everybody, whatever is held and before anything is read: in the order of their ids", () => {
    const hands = (read: Parameters<typeof rowsOf>[0]) => rowsOf(read).map(({ row }): string => row.hand);
    expect(hands({ counts: [2n, 0n, 0n, 1n, 0n, 0n], counted: 25_000n, downed: 0n })).toEqual(ALL);
    expect(hands({ counts: [0n, 0n, 0n, 0n, 0n, 0n], counted: 0n, downed: 0n })).toEqual(ALL);
    expect(hands(undefined)).toEqual(ALL);
  });

  test("👍 and 👎 stand in their own row before anything is read, as after: the rows do not change places when the counts come", () => {
    const apart = (read: Parameters<typeof rowsOf>[0]) => rowsOf(read).filter(({ row }) => comesAtSum(row)).map(({ row }): string => row.hand);
    expect(apart(undefined)).toEqual(["👍", "👎"]);
    expect(apart({ counts: [1n, 0n, 0n, 1n, 0n, 0n], counted: 0n, downed: 0n })).toEqual(["👍", "👎"]);
  });

  test("each place has the count Signals holds under its id, and only 👍 and 👎 carry a sum, so only they stand in a ring", () => {
    const places = rowsOf({ counts: [7n, 6n, 2n, 3n, 1n, 1n], counted: 1_500_000n, downed: 2_000_000n }).map(({ row, count, sum }) => [row.hand, count, sum]);
    expect(places).toEqual([["✋", 7n, undefined], ["🤝", 6n, undefined], ["🙌", 2n, undefined], ["🙏", 3n, undefined], ["👍", 1n, 1_500_000n], ["👎", 1n, 2_000_000n]]);
  });
});
