import { describe, expect, test } from "bun:test";
import { CORE_ABI } from "@ahand/sdk";
import { encodeAbiParameters, encodeEventTopics, type Address, type Hex } from "viem";

import { refundOutcome } from "./refunded";

/**
 * What a landed refund did with the reward, from the transaction's own logs: Core's `_pay` either
 * sent it (`Paid`) or kept it for the raiser to withdraw (`Pending`). "The reward went back" is
 * said only for the first.
 */

const CORE: Address = "0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251";
const TOKEN: Address = "0x5FbDB2315678afecb367f032d93F642f64180aa3";
const RAISER: Address = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";

const log = (eventName: "Paid" | "Pending" | "Refunded", handId: bigint, address: Address = CORE) => ({
  address,
  topics: encodeEventTopics({ abi: CORE_ABI, eventName, args: eventName === "Refunded" ? { handId, token: TOKEN } : { handId, token: TOKEN, payee: RAISER } } as never) as Hex[],
  data: encodeAbiParameters([{ type: "uint256" }], [5_000_000n]),
});

describe("a landed refund", () => {
  test("paid: the reward went back", () => {
    expect(refundOutcome([log("Refunded", 7n), log("Paid", 7n)], CORE, 7n)).toBe("paid");
  });

  test("pending: the transfer did not go, and the reward waits in Core for the raiser", () => {
    expect(refundOutcome([log("Refunded", 7n), log("Pending", 7n)], CORE, 7n)).toBe("pending");
  });

  test("another Hand's payout, or another contract's log of the same shape, says nothing of this one", () => {
    expect(refundOutcome([log("Refunded", 7n), log("Paid", 8n), log("Paid", 7n, TOKEN)], CORE, 7n)).toBe("none");
  });
});
