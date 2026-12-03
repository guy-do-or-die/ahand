import { hashTypedData, hexToBigInt, keccak256, numberToHex, recoverAddress, stringToBytes, type Address, type Hex } from "viem";
import { privateKeyToAccount, privateKeyToAddress } from "viem/accounts";
import { describe, expect, it } from "vitest";

import { checkReply, evenSecretOf, inboxAddressOf, inboxPointOf, replyTypedData, signReply, type ReplyFields } from "../src/reply.js";
import { CURVE_ORDER } from "../src/verify.js";

/** The x-only key of a secret, as a Hand's data names its inbox, and whether its point's y is odd. */
function inboxOf(secret: Hex): { x: Hex; odd: boolean } {
  const publicKey = privateKeyToAccount(secret).publicKey;
  return { x: `0x${publicKey.slice(4, 68)}`, odd: (hexToBigInt(`0x${publicKey.slice(-64)}`) & 1n) === 1n };
}

/** The first secret from a seed whose point's y has the parity asked for. */
function secretWith(odd: boolean): Hex {
  for (let i = 0; ; i++) {
    const secret = keccak256(stringToBytes(`reply receipt tests ${i}`));
    if (inboxOf(secret).odd === odd) return secret;
  }
}

const fields: ReplyFields = {
  chainId: 84532,
  signals: "0x5160000000000000000000000000000000000001",
  handId: 42n,
  helper: "0x4e1F000000000000000000000000000000000002",
  reward: 25_000_000n,
};

const other: Address = "0x00000000000000000000000000000000000b0b00";

describe("reply receipt", () => {
  it("signs Reply(handId, helper, reward) under Signals' domain", () => {
    const typed = replyTypedData(fields);
    expect(typed.domain).toEqual({ name: "aHand", version: "signals", chainId: 84532, verifyingContract: fields.signals.toLowerCase() });
    expect(typed.types.Reply.map((f) => `${f.type} ${f.name}`).join(",")).toBe("uint256 handId,address helper,uint256 reward");
  });

  for (const odd of [false, true]) {
    it(`a key whose point has an ${odd ? "odd" : "even"} y gives a receipt the even point's address recovers`, async () => {
      const secret = secretWith(odd);
      const { x } = inboxOf(secret);
      const sig = await signReply(secret, fields);
      expect(await checkReply(x, fields, sig)).toBe(true);
      const recovered = await recoverAddress({ hash: hashTypedData(replyTypedData(fields)), signature: sig });
      expect(recovered).toBe(inboxAddressOf(x));
      // Negated only when the y is odd: the even-y secret's own address is the point's.
      expect(evenSecretOf(secret) === secret.toLowerCase()).toBe(!odd);
      expect(privateKeyToAddress(evenSecretOf(secret))).toBe(inboxAddressOf(x));
    });
  }

  it("the point is the even one, and the address is keccak256(x ‖ y)'s last 20 bytes", () => {
    const { x } = inboxOf(secretWith(true));
    const point = inboxPointOf(x)!;
    expect(point.y & 1n).toBe(0n);
    const words = `0x${numberToHex(point.x, { size: 32 }).slice(2)}${numberToHex(point.y, { size: 32 }).slice(2)}` as Hex;
    expect(inboxAddressOf(x)!.toLowerCase()).toBe(`0x${keccak256(words).slice(-40)}`);
  });

  it("is deterministic (RFC 6979): the same secret and fields give the same bytes", async () => {
    const secret = secretWith(false);
    expect(await signReply(secret, fields)).toBe(await signReply(secret, fields));
    expect(await signReply(secret, fields)).not.toBe(await signReply(secret, { ...fields, reward: fields.reward + 1n }));
  });

  it("names one Hand: another Hand's number does not check", async () => {
    const secret = secretWith(true);
    const sig = await signReply(secret, fields);
    expect(await checkReply(inboxOf(secret).x, { ...fields, handId: 43n }, sig)).toBe(false);
  });

  it("names one helper: another helper does not check", async () => {
    const secret = secretWith(false);
    const sig = await signReply(secret, fields);
    expect(await checkReply(inboxOf(secret).x, { ...fields, helper: other }, sig)).toBe(false);
  });

  it("names one reward: a Hand funded after the reply does not check against the new reward", async () => {
    const secret = secretWith(true);
    const sig = await signReply(secret, fields);
    expect(await checkReply(inboxOf(secret).x, { ...fields, reward: fields.reward * 2n }, sig)).toBe(false);
  });

  it("names one Signals on one chain", async () => {
    const secret = secretWith(false);
    const sig = await signReply(secret, fields);
    expect(await checkReply(inboxOf(secret).x, { ...fields, signals: other }, sig)).toBe(false);
    expect(await checkReply(inboxOf(secret).x, { ...fields, chainId: 8453 }, sig)).toBe(false);
  });

  it("another Hand's inbox key does not check", async () => {
    const sig = await signReply(secretWith(false), fields);
    expect(await checkReply(inboxOf(secretWith(true)).x, fields, sig)).toBe(false);
  });

  it("refuses what Signals refuses: a high s, a 64-byte form, a bad v, an x that is no point's", async () => {
    const secret = secretWith(false);
    const { x } = inboxOf(secret);
    const sig = await signReply(secret, fields);
    const s = hexToBigInt(`0x${sig.slice(66, 130)}`);
    const v = Number.parseInt(sig.slice(130), 16);
    const high = `${sig.slice(0, 66)}${numberToHex(CURVE_ORDER - s, { size: 32 }).slice(2)}${(v === 27 ? 28 : 27).toString(16)}` as Hex;
    expect(await recoverAddress({ hash: hashTypedData(replyTypedData(fields)), signature: high })).toBe(inboxAddressOf(x));
    expect(await checkReply(x, fields, high)).toBe(false);
    expect(await checkReply(x, fields, sig.slice(0, 130) as Hex)).toBe(false);
    expect(await checkReply(x, fields, `${sig.slice(0, 130)}1d` as Hex)).toBe(false);
    expect(await checkReply("0x" as Hex, fields, sig)).toBe(false);
    // x = 5: 5³ + 7 = 132 is not a square in the field, so no point has it.
    const noPoint = numberToHex(5n, { size: 32 });
    expect(inboxPointOf(noPoint)).toBeUndefined();
    expect(await checkReply(noPoint, fields, sig)).toBe(false);
  });

  it("refuses a secret that is not a scalar", () => {
    expect(() => evenSecretOf(numberToHex(0n, { size: 32 }))).toThrow();
    expect(() => evenSecretOf(numberToHex(CURVE_ORDER, { size: 32 }))).toThrow();
    expect(() => evenSecretOf("0x1234")).toThrow();
  });
});
