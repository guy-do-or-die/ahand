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

const { readSignals, signalsShown } = await import("./signals");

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

describe("signalsShown", () => {
  test("a person with a small sum counted and no Signal yet has the section, and one with nothing has it under the lens alone", () => {
    const none = [0n, 0n, 0n, 0n];
    expect(signalsShown({ counts: none, counted: 25_000n }, false)).toBe(true);
    expect(signalsShown({ counts: none, counted: 0n }, false)).toBe(false);
    expect(signalsShown({ counts: none, counted: 0n }, true)).toBe(true);
    expect(signalsShown(undefined, false)).toBe(false);
  });
});
