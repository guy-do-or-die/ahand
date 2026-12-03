import { describe, expect, test } from "bun:test";
import { GAS_PRICE_ORACLE, type Call } from "@ahand/sdk";
import { parseTransaction, type Address, type Hex, type PublicClient } from "viem";

import { l1FeeOfCalls } from "./l1";

/**
 * `l1FeeOfCalls` with a stand-in for the RPC and the OP Stack oracle: the oracle is handed each
 * transaction as the wallet will send it, not with its fields as zeros. How close that comes to a
 * receipt's fee was measured on Base Sepolia (l1.ts); the oracle's own formula is not run here.
 */

const from: Address = "0x830bc5551e429DDbc4E9Ac78436f8Bf13Eca8434";
const core: Address = "0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251";
const calls: Call[] = [
  { to: "0x036CbD53842c5426634e7929541eC2318f3dCF7e", data: "0x095ea7b3" },
  { to: core, data: "0x12345678" },
];

function clientWith(oracle: boolean, asked: Hex[]): PublicClient {
  return {
    getTransactionCount: async ({ address, blockTag }: { address: Address; blockTag: string }) => {
      expect(address).toBe(from);
      expect(blockTag).toBe("pending");
      return 41;
    },
    estimateFeesPerGas: async () => ({ maxFeePerGas: 12_000_000n, maxPriorityFeePerGas: 1_000_000n }),
    getCode: async ({ address }: { address: Address }) => (oracle && address === GAS_PRICE_ORACLE ? "0x60" : undefined),
    readContract: async ({ args }: { args: [Hex] }) => {
      asked.push(args[0]);
      return 1_000n + BigInt(asked.length);
    },
  } as unknown as PublicClient;
}

describe("l1FeeOfCalls", () => {
  test("asks the oracle about each call with its gas, the chain's fees and the next nonces, and adds the fees", async () => {
    const asked: Hex[] = [];
    const fee = await l1FeeOfCalls(clientWith(true, asked), 84532, calls, [55_437n, 219_352n], from);
    expect(fee).toBe(1_001n + 1_002n);
    const txs = asked.map((bytes) => parseTransaction(bytes));
    expect(txs.map(({ nonce }) => nonce)).toEqual([41, 42]);
    expect(txs.map(({ gas }) => gas)).toEqual([55_437n, 219_352n]);
    for (const [step, tx] of txs.entries()) {
      expect(tx).toMatchObject({ type: "eip1559", chainId: 84532, to: calls[step]!.to.toLowerCase(), data: calls[step]!.data, maxFeePerGas: 12_000_000n, maxPriorityFeePerGas: 1_000_000n });
    }
  });

  test("a call the simulation did not reach is counted with the largest gas known", async () => {
    const asked: Hex[] = [];
    await l1FeeOfCalls(clientWith(true, asked), 84532, calls, [55_437n], from);
    expect(asked.map((bytes) => parseTransaction(bytes).gas)).toEqual([55_437n, 55_437n]);
  });

  test("is undefined where the chain has no oracle", async () => {
    expect(await l1FeeOfCalls(clientWith(false, []), 84532, calls, [1n, 1n], from)).toBeUndefined();
  });
});
