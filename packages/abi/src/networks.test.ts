import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { aHandCoreAbi, DEPLOYMENTS, NETWORKS, coreOf, isPlaceholder, networkOf, parseDeployment, usdcGasOf, usdcOf } from "./index.js";

const RECORDS = join(import.meta.dirname, "../../../contracts/deployments");

describe("networks", () => {
  // What the two USDC contracts answered on chain on 2026-11-22 (see networks.ts).
  test("Base: Circle's USDC, and the Core its record names, or none while the record is a placeholder", () => {
    expect(usdcOf(8453)).toEqual({ address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", symbol: "USDC", name: "USD Coin", version: "2", decimals: 6 });
    const committed = JSON.parse(readFileSync(join(RECORDS, "8453.json"), "utf-8"));
    const record = isPlaceholder(committed) ? undefined : parseDeployment(committed);
    expect(networkOf(8453)?.deployment).toEqual(record);
    expect(coreOf(8453)).toBe(record ? "0x313469E9EC48AaEAE9470496841c50446E28dB49" : undefined);
    expect(8453 in DEPLOYMENTS).toBe(record !== undefined);
  });

  test("Base Sepolia: Circle's test USDC, and the Core its deployment record names", () => {
    expect(usdcOf(84532)).toEqual({ address: "0x036CbD53842c5426634e7929541eC2318f3dCF7e", symbol: "USDC", name: "USDC", version: "2", decimals: 6 });
    const record = parseDeployment(readFileSync(join(RECORDS, "84532.json"), "utf-8"));
    expect(NETWORKS[84532].deployment).toEqual(record);
    expect(coreOf(84532)).toBe("0x313469E9EC48AaEAE9470496841c50446E28dB49");
  });

  // What the contracts answered on chain on 2026-11-29 (see networks.ts).
  test("gas in USDC: one EntryPoint 0.8 and one Simple7702Account, and each network's Circle paymaster", () => {
    const shared = { entryPoint: "0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108", account: "0xe6Cae83BdE06E4c305530e199D7217f42808555B" } as const;
    expect(usdcGasOf(8453)).toEqual({ ...shared, paymaster: "0x0578cFB241215b77442a541325d6A4E6dFE700Ec" });
    expect(usdcGasOf(84532)).toEqual({ ...shared, paymaster: "0x3BA9A96eE3eFf3A69E2B18886AcF52027EFF8966" });
    for (const chainId of [1, 31337]) expect(usdcGasOf(chainId)).toBeUndefined();
  });

  test("a chain aHand does not run on has nothing", () => {
    for (const chainId of [1, 10, 31337, 0]) {
      expect(networkOf(chainId)).toBeUndefined();
      expect(coreOf(chainId)).toBeUndefined();
      expect(usdcOf(chainId)).toBeUndefined();
    }
  });

  test("the records and the networks are frozen: no importer can redirect coreOf", () => {
    const record = DEPLOYMENTS[84532];
    for (const value of [DEPLOYMENTS, record, record.tokens, NETWORKS, NETWORKS[8453], NETWORKS[84532], NETWORKS[8453].usdc, NETWORKS[84532].usdc, NETWORKS[8453].gas, NETWORKS[84532].gas]) {
      expect(Object.isFrozen(value)).toBe(true);
    }
    expect(NETWORKS[84532].deployment).toBe(record);
    expect(() => {
      (record as { core: string }).core = "0x0000000000000000000000000000000000000001";
    }).toThrow(TypeError);
    expect(coreOf(84532)).toBe("0x313469E9EC48AaEAE9470496841c50446E28dB49");
  });

  test("Core's ABI is the protocol's: 20 functions, 11 events, 27 errors", () => {
    const count = (type: string) => aHandCoreAbi.filter((item) => item.type === type).length;
    expect([count("function"), count("event"), count("error")]).toEqual([20, 11, 27]);
  });
});
