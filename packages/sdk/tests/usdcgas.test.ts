import { describe, expect, it } from "vitest";
import { decodeFunctionData, erc20Abi, size, slice, hexToBigInt, verifyTypedData, zeroHash, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

import { usdcGasOf, usdcOf } from "@ahand/abi";

import {
  CORE_ABI,
  FORWARDER_ABI,
  PERMIT_CAP,
  circleCharge,
  circlePaymasterData,
  circlePermit,
  circlePrefund,
  extendCalls,
  fundCalls,
  raiseCalls,
  refundCalls,
  thankCalls,
  usdcGasEstimate,
  withdrawCalls,
  type CirclePrice,
} from "../src/index.js";

const CORE: Address = "0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251";
const USDC = usdcOf(84532)!;
const GAS = usdcGasOf(84532)!;
const terms = { token: USDC.address, reward: 100_000n, expiry: 1_900_000_000, rootKey: "0x1111111111111111111111111111111111111111" as Address, payoutGasK: 100, minClaimBps: 7000, dataHash: zeroHash };

const nameOf = (data: Hex) => decodeFunctionData({ abi: [...CORE_ABI, ...erc20Abi, ...FORWARDER_ABI], data }).functionName;

describe("each action's own calls", () => {
  it("raise: approve and raise when the allowance is short or unknown, the raise alone when it covers the reward", () => {
    expect(raiseCalls(CORE, terms).calls.map((c) => nameOf(c.data))).toEqual(["approve", "raise"]);
    expect(raiseCalls(CORE, terms, { allowance: 99_999n }).calls.map((c) => nameOf(c.data))).toEqual(["approve", "raise"]);
    expect(raiseCalls(CORE, terms, { allowance: 100_000n }).calls.map((c) => nameOf(c.data))).toEqual(["raise"]);
    expect(raiseCalls(CORE, { ...terms, reward: 0n }).calls.map((c) => nameOf(c.data))).toEqual(["raise"]);
    const [approve] = raiseCalls(CORE, terms).calls;
    expect(approve!.to).toBe(USDC.address);
    expect(decodeFunctionData({ abi: erc20Abi, data: approve!.data }).args).toEqual([CORE, 100_000n]);
  });

  it("fund: the same rule; extend, refund and withdraw: one call each, to Core", () => {
    expect(fundCalls(CORE, USDC.address, 7n, 5n).calls.map((c) => nameOf(c.data))).toEqual(["approve", "fund"]);
    expect(fundCalls(CORE, USDC.address, 7n, 5n, { allowance: 5n }).calls.map((c) => nameOf(c.data))).toEqual(["fund"]);
    for (const { action, calls } of [extendCalls(CORE, 7n, 1_900_000_000), refundCalls(CORE, 7n), withdrawCalls(CORE, USDC.address, CORE, CORE, 1n)]) {
      expect(calls).toHaveLength(1);
      expect(calls[0]!.to).toBe(CORE);
      expect(nameOf(calls[0]!.data)).toBe(action);
    }
  });

  it("thank: the giver's account setup first only when there is one", () => {
    const key = privateKeyToAccount(generatePrivateKey()).address;
    const give = { give: { signer: key, payee: key, claimBps: 10_000, routeHash: zeroHash, dataHash: zeroHash }, keySig: ("0x" + "11".repeat(65)) as Hex, giverSig: ("0x" + "22".repeat(65)) as Hex };
    expect(thankCalls(CORE, 1n, [], give).calls.map((c) => nameOf(c.data))).toEqual(["thank"]);
    const setup = { forwarder: CORE, factory: USDC.address, factoryData: "0x1234" as Hex };
    expect(thankCalls(CORE, 1n, [], give, { setup }).calls.map((c) => nameOf(c.data))).toEqual(["aggregate3", "thank"]);
  });
});

describe("Circle Paymaster v0.8", () => {
  // Base mainnet on 2026-11-29: Chainlink's ETH/USD in 6 decimals, no spread, 35 000 gas for postOp.
  const price: CirclePrice = { perEther: 1_656_940_000n, spreadBps: 0, extraGas: 35_000n };

  it("charges as its FeeLib: (extra gas × price + cost) × USDC per ether / 1e18, plus one unit, plus the spread", () => {
    // 225 092 gas at 0.0067 gwei, the second mainnet operation of the spike.
    const gasPrice = 6_700_000n;
    const cost = 225_092n * gasPrice;
    const base = ((35_000n * gasPrice + cost) * 1_656_940_000n) / 10n ** 18n + 1n;
    expect(circleCharge(cost, gasPrice, price)).toBe(base);
    expect(base).toBe(2_888n); // 0.002888 USDC
    expect(circleCharge(cost, gasPrice, { ...price, spreadBps: 1_000 })).toBe(base + base / 10n);
  });

  it("takes as prefund the operation's most at its maxFeePerGas", () => {
    const op = { callGasLimit: 342_062n, verificationGasLimit: 51_698n, preVerificationGas: 93_639n, paymasterVerificationGasLimit: 200_000n, paymasterPostOpGasLimit: 35_000n, maxFeePerGas: 7_700_000n };
    const sepolia: CirclePrice = { perEther: 3_000_000_000n, spreadBps: 0, extraGas: 35_000n };
    // The Base Sepolia limits of the spike's sixth operation: about 0.0175 USDC, under the permit's cap.
    expect(circlePrefund(op, sepolia)).toBe(17_496n);
    expect(circlePrefund(op, sepolia)).toBeLessThan(PERMIT_CAP);
  });

  it("estimates a raise on Base at about half a cent, the first one a little more", () => {
    const gasPrice = 6_700_000n;
    const next = usdcGasEstimate(220_537n, gasPrice, price);
    const first = usdcGasEstimate(220_537n, gasPrice, price, { first: true });
    expect(Number(next) / 1e6).toBeCloseTo(0.0045, 3);
    expect(first).toBeGreaterThan(next);
  });

  it("signs a permit for the paymaster with the network's own USDC domain and no deadline", async () => {
    const owner = privateKeyToAccount(generatePrivateKey());
    const typed = circlePermit(USDC, 84532, owner.address, GAS, PERMIT_CAP, 3n);
    expect(typed.domain).toEqual({ name: "USDC", version: "2", chainId: 84532, verifyingContract: USDC.address });
    expect(typed.message.spender).toBe(GAS.paymaster);
    expect(typed.message.deadline).toBe(2n ** 256n - 1n);
    const signature = await owner.signTypedData(typed);
    expect(await verifyTypedData({ ...typed, address: owner.address, signature })).toBe(true);
    // Base's USDC answers another name: a permit signed in Base Sepolia's domain is refused there.
    expect(circlePermit(usdcOf(8453)!, 8453, owner.address, usdcGasOf(8453)!, 1n, 0n).domain.name).toBe("USD Coin");
  });

  it("packs its data where its parsePermitData reads it: mode, token, value, signature", () => {
    expect(circlePaymasterData(USDC.address)).toBe("0x00");
    const signature = ("0x" + "ab".repeat(65)) as Hex;
    const data = circlePaymasterData(USDC.address, { value: PERMIT_CAP, signature });
    // In paymasterAndData these come after 20 + 32 bytes (the paymaster and its two gas limits).
    expect(size(data)).toBe(1 + 20 + 32 + 65);
    expect(slice(data, 0, 1)).toBe("0x00");
    expect(slice(data, 1, 21).toLowerCase()).toBe(USDC.address.toLowerCase());
    expect(hexToBigInt(slice(data, 21, 53))).toBe(PERMIT_CAP);
    expect(slice(data, 53)).toBe(signature);
  });
});
