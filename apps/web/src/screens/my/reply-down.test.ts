import { describe, expect, test } from "bun:test";
import { keccak256, stringToBytes, type Address } from "viem";

import { signedReplyFor } from "../give/signed-reply";
import { replyDownSaidBy, replyDownShown } from "./reply-down";

const measure: Address = "0x036cbd53842c5426634e7929541ec2318f3dcf7e";
const other: Address = "0x00000000000000000000000000000000000000aa";
const signals = { address: "0x5160000000000000000000000000000000000001" as Address, measure };
const replySecret = keccak256(stringToBytes("the reply-down tests' reply key"));
const giver: Address = "0x00000000000000000000000000000000000b0b01";
const dataHash = keccak256(stringToBytes("the Hand's dataHash"));
const signing = { signals, token: measure, settled: true, chainId: 84532, handId: 7n, giver, reward: 25_000_000n, dataHash };
const fresh = { field: true, signals: true, measure, replySecret: true, token: measure, reward: 25_000_000n, said: false, replied: false, notes: 0 };

describe("the line over the raiser's reply field", () => {
  test("stands before the first signed reply on the device, in Signals' measure, whatever the Hand's reward", () => {
    expect(replyDownShown(fresh)).toBe(true);
    expect(replyDownShown({ ...fresh, said: true })).toBe(false);
    expect(replyDownShown({ ...fresh, said: undefined })).toBe(false);
    expect(replyDownShown({ ...fresh, replied: true })).toBe(false);
    expect(replyDownShown({ ...fresh, notes: 1 })).toBe(false);
    expect(replyDownShown({ ...fresh, field: false })).toBe(false);
    expect(replyDownShown({ ...fresh, signals: false })).toBe(false);
    expect(replyDownShown({ ...fresh, replySecret: false })).toBe(false);
    expect(replyDownShown({ ...fresh, token: other })).toBe(false);
    expect(replyDownShown({ ...fresh, token: undefined })).toBe(false);
    // The giver may price its Down by the whole reward, which may be added to after the reply.
    expect(replyDownShown({ ...fresh, reward: 99n })).toBe(true);
    expect(replyDownShown({ ...fresh, reward: 0n })).toBe(true);
    expect(replyDownShown({ ...fresh, reward: undefined })).toBe(false);
    // After the owner changes the measure, the one on the chain decides.
    expect(replyDownShown({ ...fresh, measure: other, token: other })).toBe(true);
  });

  test("a reply signed under the line records it as said", async () => {
    const shown = replyDownShown(fresh);
    const signed = await signedReplyFor(replySecret, { ...signing, measure });
    expect(signed).toBeDefined();
    expect(replyDownSaidBy(shown, Boolean(signed))).toBe(true);
    // A reply that went unsigned under it leaves it for the next.
    expect(replyDownSaidBy(shown, false)).toBe(false);
  });

  test("with Signals' measure not read, a reply is signed by the build's all the same, and the line it never showed is not recorded as said", async () => {
    const shown = replyDownShown({ ...fresh, measure: undefined });
    expect(shown).toBe(false);
    const signed = await signedReplyFor(replySecret, { ...signing, measure: undefined });
    expect(signed).toBeDefined();
    expect(replyDownSaidBy(shown, Boolean(signed))).toBe(false);
  });
});
