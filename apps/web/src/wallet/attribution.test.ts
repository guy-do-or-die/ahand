import { describe, expect, test } from "bun:test";
import { AHAND_BUILDER_CODE, attributionSuffix, codesOf, refundCall } from "@ahand/sdk";
import { numberToHex, zeroAddress, type EIP1193Provider, type Hex } from "viem";
import { baseSepolia } from "viem/chains";

import { parseConfig } from "../config/load";
import sepolia from "../config/base-sepolia.json";
import { walletOver } from "./send";

const ME = "0x00000000000000000000000000000000000a11ce";

/** A wallet that writes down what it is asked and answers the least it must. */
function recorder() {
  const asked: { method: string; params: unknown }[] = [];
  const provider = {
    request: async ({ method, params }: { method: string; params?: unknown }) => {
      asked.push({ method, params });
      switch (method) {
        case "eth_chainId":
          return numberToHex(baseSepolia.id);
        case "eth_sendTransaction":
          return `0x${"11".repeat(32)}`;
        case "wallet_sendCalls":
          return { id: "batch-1" };
        default:
          throw new Error(`not asked for in this test: ${method}`);
      }
    },
    on: () => undefined,
    removeListener: () => undefined,
  } as unknown as EIP1193Provider;
  return { provider, asked };
}

const call = refundCall(zeroAddress, 7n);

describe("the wallet tags what it sends with aHand's Builder Code", () => {
  test("a transaction carries the suffix after the call's data", async () => {
    const { provider, asked } = recorder();
    const wallet = walletOver(provider, ME, baseSepolia, 2_000, attributionSuffix());
    await wallet.sendTransaction({ account: wallet.account, chain: wallet.chain, to: call.to, data: call.data, gas: 100_000n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, nonce: 0 });
    const [tx] = asked.find((a) => a.method === "eth_sendTransaction")!.params as [{ data: Hex }];
    expect(tx.data.startsWith(call.data)).toBe(true);
    expect(codesOf(tx.data)).toEqual([AHAND_BUILDER_CODE]);
  });

  test("a batch asks for it as an optional capability and leaves each call as built", async () => {
    const { provider, asked } = recorder();
    const wallet = walletOver(provider, ME, baseSepolia, 2_000, attributionSuffix());
    await wallet.sendCalls({ account: wallet.account, chain: wallet.chain, calls: [call, call], forceAtomic: true });
    const [batch] = asked.find((a) => a.method === "wallet_sendCalls")!.params as [{ calls: { data: Hex }[]; capabilities: { dataSuffix: unknown } }];
    expect(batch.calls.map((c) => c.data)).toEqual([call.data, call.data]);
    expect(batch.capabilities.dataSuffix).toEqual({ value: attributionSuffix(), optional: true });
  });

  test("without a suffix nothing is added", async () => {
    const { provider, asked } = recorder();
    const wallet = walletOver(provider, ME, baseSepolia, 2_000);
    await wallet.sendTransaction({ account: wallet.account, chain: wallet.chain, to: call.to, data: call.data, gas: 100_000n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, nonce: 0 });
    await wallet.sendCalls({ account: wallet.account, chain: wallet.chain, calls: [call, call], forceAtomic: true });
    const [tx] = asked.find((a) => a.method === "eth_sendTransaction")!.params as [{ data: Hex }];
    expect(tx.data).toBe(call.data);
    const [batch] = asked.find((a) => a.method === "wallet_sendCalls")!.params as [{ capabilities?: { dataSuffix?: unknown } }];
    expect(batch.capabilities?.dataSuffix).toBeUndefined();
  });

  test("the configuration turns it off with \"attribution\": false, and is on when it says nothing", () => {
    expect(parseConfig(sepolia).attribution).toBeUndefined();
    expect(parseConfig({ ...sepolia, attribution: false }).attribution).toBe(false);
    expect(() => parseConfig({ ...sepolia, attribution: "no" })).toThrow(/attribution/);
  });
});
