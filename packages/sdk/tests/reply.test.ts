import { hashTypedData, hexToBigInt, keccak256, numberToHex, recoverAddress, stringToBytes, type Address, type Hex } from "viem";
import { describe, expect, it } from "vitest";

import { isDataOf } from "../src/data.js";
import { describeHand, readDescriptionOf } from "../src/describe.js";
import { inboxSecretOf, replySecretOf } from "../src/keys.js";
import { checkReply, replyAddressOf, replyTypedData, signReply, type ReplyFields } from "../src/reply.js";
import { CURVE_ORDER } from "../src/verify.js";

const master = keccak256(stringToBytes("reply receipt tests' master"));
const book: Hex = "0x0102030405060708";

const fields: ReplyFields = {
  chainId: 84532,
  signals: "0x5160000000000000000000000000000000000001",
  handId: 42n,
  helper: "0x4e1f000000000000000000000000000000000002",
  reward: 25_000_000n,
  dataHash: keccak256(stringToBytes("the Hand's dataHash")),
};

const other: Address = "0x00000000000000000000000000000000000b0b00";

describe("reply key", () => {
  it("is the Hand's own: another HKDF info than the inbox, another per Hand", async () => {
    const reply = await replySecretOf(master, book, 0);
    expect(reply).not.toBe(await inboxSecretOf(master, book, 0));
    expect(reply).not.toBe(await replySecretOf(master, book, 1));
    expect(reply).toBe(await replySecretOf(master, book, 0));
  });

  it("stands in the root list in every mode, so reading it opens nothing hidden", async () => {
    const address = replyAddressOf(await replySecretOf(master, book, 0));
    const inbox = keccak256(stringToBytes("an inbox key"));
    for (const mode of ["public", "unlisted", "hidden"] as const) {
      const d = describeHand({ mode, title: "A quiet café", content: "Sockets, Wi-Fi.", inbox, reply: address });
      const root = [...(d.publicPart?.statements ?? []), ...(d.linkPart?.statements ?? [])].find((list) => isDataOf(d.dataHash, list))!;
      expect(root.find((s) => s.name === "reply.a1")?.value).toBe(`0x${"0".repeat(24)}${address.slice(2).toLowerCase()}`);
      // Read with only the root list: the hidden list of an unlisted or hidden Hand is not needed for it.
      const read = readDescriptionOf({ dataHash: d.dataHash }, { statements: [root], texts: [] });
      expect(read.reply).toBe(address);
    }
  });

  it("a Hand raised without one has none", () => {
    const d = describeHand({ mode: "public", title: "A quiet café" });
    expect(readDescriptionOf({ dataHash: d.dataHash }, { statements: d.publicPart!.statements!, texts: d.publicPart!.texts! }).reply).toBeUndefined();
  });
});

describe("reply receipt", () => {
  it("signs Reply(handId, helper, reward, dataHash) under Signals' domain", () => {
    const typed = replyTypedData(fields);
    expect(typed.domain).toEqual({ name: "aHand", version: "signals", chainId: 84532, verifyingContract: fields.signals.toLowerCase() });
    expect(typed.types.Reply.map((f) => `${f.type} ${f.name}`).join(",")).toBe("uint256 handId,address helper,uint256 reward,bytes32 dataHash");
  });

  it("recovers to the reply key's address and checks", async () => {
    const secret = await replySecretOf(master, book, 0);
    const sig = await signReply(secret, fields);
    expect(await recoverAddress({ hash: hashTypedData(replyTypedData(fields)), signature: sig })).toBe(replyAddressOf(secret));
    expect(await checkReply(replyAddressOf(secret), fields, sig)).toBe(true);
  });

  it("is deterministic (RFC 6979): the same secret and fields give the same bytes", async () => {
    const secret = await replySecretOf(master, book, 0);
    expect(await signReply(secret, fields)).toBe(await signReply(secret, fields));
  });

  it("names one Hand, one helper, one reward, one dataHash, one Signals on one chain", async () => {
    const secret = await replySecretOf(master, book, 0);
    const key = replyAddressOf(secret);
    const sig = await signReply(secret, fields);
    expect(await checkReply(key, { ...fields, handId: 43n }, sig)).toBe(false);
    expect(await checkReply(key, { ...fields, helper: other }, sig)).toBe(false);
    expect(await checkReply(key, { ...fields, reward: fields.reward * 2n }, sig)).toBe(false);
    expect(await checkReply(key, { ...fields, dataHash: keccak256(stringToBytes("another Hand at the same number")) }, sig)).toBe(false);
    expect(await checkReply(key, { ...fields, signals: other }, sig)).toBe(false);
    expect(await checkReply(key, { ...fields, chainId: 8453 }, sig)).toBe(false);
  });

  it("another Hand's reply key, or its inbox key, does not check", async () => {
    const sig = await signReply(await replySecretOf(master, book, 0), fields);
    expect(await checkReply(replyAddressOf(await replySecretOf(master, book, 1)), fields, sig)).toBe(false);
    const byInbox = await signReply(await inboxSecretOf(master, book, 0), fields);
    expect(await checkReply(replyAddressOf(await replySecretOf(master, book, 0)), fields, byInbox)).toBe(false);
  });

  it("refuses what Signals refuses: a high s, a 64-byte form, a bad v, a key that is not an address", async () => {
    const secret = await replySecretOf(master, book, 0);
    const key = replyAddressOf(secret);
    const sig = await signReply(secret, fields);
    const s = hexToBigInt(`0x${sig.slice(66, 130)}`);
    const v = Number.parseInt(sig.slice(130), 16);
    const high = `${sig.slice(0, 66)}${numberToHex(CURVE_ORDER - s, { size: 32 }).slice(2)}${(v === 27 ? 28 : 27).toString(16)}` as Hex;
    expect(await recoverAddress({ hash: hashTypedData(replyTypedData(fields)), signature: high })).toBe(key);
    expect(await checkReply(key, fields, high)).toBe(false);
    expect(await checkReply(key, fields, sig.slice(0, 130) as Hex)).toBe(false);
    expect(await checkReply(key, fields, `${sig.slice(0, 130)}1d` as Hex)).toBe(false);
    expect(await checkReply("0x1234" as Address, fields, sig)).toBe(false);
  });
});
