import { describe, expect, test } from "bun:test";
import { decodeFunctionData, erc20Abi, getAddress, type Address, type Hex } from "viem";

import type { Intent } from "../wallet";
import { cardLineOf, mostToSend, outFailureOf, transferCall } from "./money";

const TOKEN: Address = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
const EXCHANGE: Address = getAddress("0x00000000000000000000000000000000000000aa");
const intent: Intent = { kind: "tx", chainId: 84532, step: 0, of: 1 };

describe("Take out from the viewer's sheet", () => {
  test("is the token's own transfer, to the pasted address, of the amount typed", () => {
    const call = transferCall(TOKEN, EXCHANGE, 12_500_000n);
    expect(call.to).toBe(TOKEN);
    expect(call.value).toBeUndefined();
    const decoded = decodeFunctionData({ abi: erc20Abi, data: call.data });
    expect(decoded.functionName).toBe("transfer");
    expect(decoded.args).toEqual([EXCHANGE, 12_500_000n]);
  });

  test("offers all that is held, less what the paymaster takes first when the gas is paid in USDC", () => {
    expect(mostToSend(25_000_000n, undefined)).toBe(25_000_000n);
    expect(mostToSend(25_000_000n, 3_000n)).toBe(24_985_000n);
    expect(mostToSend(9_000n, 3_000n)).toBe(9_000n);
    expect(mostToSend(0n, 3_000n)).toBe(0n);
  });

  test("a failed send ends with the app's common line, the token's refusal, or nothing when the sheet stopped following", () => {
    const base = { ok: false as const, step: 0, sent: [] as Hex[] };
    expect(outFailureOf({ ...base, reason: "rejected" })).toBe("common.error.refused");
    expect(outFailureOf({ ...base, reason: "offline", message: "fetch failed" })).toBe("common.error.offline");
    expect(outFailureOf({ ...base, reason: "short-eth", need: 2n, have: 1n })).toBe("common.error.shortEth");
    expect(outFailureOf({ ...base, reason: "short-gas", gas: 1n })).toBe("common.error.shortGas");
    expect(outFailureOf({ ...base, reason: "unknown", intent, message: "lost" })).toBe("common.send.unknown");
    expect(outFailureOf({ ...base, reason: "dropped", intent })).toBe("common.send.dropped");
    expect(outFailureOf({ ...base, reason: "wrong-network" })).toBe("common.error.wrongNetwork");
    expect(outFailureOf({ ...base, reason: "failed-check", message: "Blacklistable: account is blacklisted" })).toBe("common.person.money.out.refused");
    expect(outFailureOf({ ...base, reason: "reverted", hash: "0x01" as Hex })).toBe("common.person.money.out.refused");
    expect(outFailureOf({ ...base, reason: "cannot-send" })).toBe("common.person.money.out.failed");
    expect(outFailureOf({ ...base, reason: "stopped" })).toBeUndefined();
  });
});

describe("the card window's end", () => {
  test("paid says the money is on its way, a window that could not open says so, a closed one says nothing", () => {
    expect(cardLineOf("submitted")).toBe("common.person.money.card.done");
    expect(cardLineOf("confirmed")).toBe("common.person.money.card.done");
    expect(cardLineOf("failed")).toBe("common.person.money.card.failed");
    expect(cardLineOf("closed")).toBeUndefined();
  });
});
