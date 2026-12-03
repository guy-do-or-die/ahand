import "fake-indexeddb/auto";

import { describe, expect, test } from "bun:test";
import { answerData, checkReply, isAnswerOf, replyAddressOf } from "@ahand/sdk";
import { keccak256, stringToBytes, type Address, type Hex } from "viem";

import { all, configureDb } from "../../store/db";
import { answerWords, keepHeld, objectionOn, receiptFileOf, receiptFor, receiptHolds, type ReceiptPlace } from "./receipt";

const measure: Address = "0x036cbd53842c5426634e7929541ec2318f3dcf7e";
const signals = { address: "0x5160000000000000000000000000000000000001" as Address, measure };
const replySecret = keccak256(stringToBytes("the receipt tests' reply key"));
const reply = replyAddressOf(replySecret);
const inbox = keccak256(stringToBytes("an inbox key"));
const helper: Address = "0x00000000000000000000000000000000000b0b01";
const dataHash = keccak256(stringToBytes("the Hand's dataHash"));
const at = { chainId: 84532, handId: 7n, helper, reward: 25_000_000n, dataHash };
const signing = { signals, token: measure, settled: true, ...at };
const place: ReceiptPlace = { signals: signals.address, reply, ...at };

describe("the order hook, reply, gist", () => {
  test("the Give commits to the hook and the gist together, so the salt proves the gist came first", () => {
    const words = answerWords(" I know who repairs these. ", "Amina, stall 14 at the market, mornings.");
    expect(words).toBe("I know who repairs these.\n\nAmina, stall 14 at the market, mornings.");
    const data = answerData(words);
    expect(isAnswerOf(data.dataHash, words, data.salt)).toBe(true);
    expect(isAnswerOf(data.dataHash, "I know who repairs these.", data.salt)).toBe(false);
    expect(answerWords("only a hook", "")).toBe("only a hook");
    expect(answerWords("", "only a gist")).toBe("only a gist");
  });

  test("a helper is told first whether the hand has an objection, and why not", () => {
    const hand = { signals, inbox, reply, token: measure };
    expect(objectionOn({ ...hand, history: true })).toBe("yes");
    expect(objectionOn({ ...hand, history: undefined })).toBe("yes");
    expect(objectionOn({ ...hand, signals: undefined, history: true })).toBe("network");
    expect(objectionOn({ ...hand, inbox: undefined, history: true })).toBe("inbox");
    expect(objectionOn({ ...hand, reply: undefined, history: true })).toBe("key");
    expect(objectionOn({ ...hand, token: "0x00000000000000000000000000000000000000aa", history: true })).toBe("token");
    expect(objectionOn({ ...hand, history: false })).toBe("history");
  });

  test("the raiser's receipt is what Signals checks, and the helper checks it against Core now", async () => {
    const receipt = (await receiptFor(replySecret, signing))!;
    expect(receipt.reward).toBe("25000000");
    expect(await checkReply(reply, { ...at, signals: signals.address }, receipt.sig)).toBe(true);
    expect(await receiptHolds(receipt, place)).toBe(true);
    // Funded since: the receipt names the reward of its moment, not the Hand's now.
    expect(await receiptHolds(receipt, { ...place, reward: 50_000_000n })).toBe(false);
    // Another helper, another Hand, another dataHash at the same number, another key, no receipt at all.
    expect(await receiptHolds(receipt, { ...place, helper: "0x00000000000000000000000000000000000b0b02" })).toBe(false);
    expect(await receiptHolds(receipt, { ...place, handId: 8n })).toBe(false);
    expect(await receiptHolds(receipt, { ...place, dataHash: keccak256(stringToBytes("after a reorg")) })).toBe(false);
    expect(await receiptHolds(receipt, { ...place, reply: replyAddressOf(keccak256(stringToBytes("another key"))) })).toBe(false);
    expect(await receiptHolds(undefined, place)).toBe(false);
    // A raiser that names a smaller reward than Core holds: refused, whatever its signature.
    const smaller = (await receiptFor(replySecret, { ...signing, reward: 1n }))!;
    expect(await receiptHolds(smaller, place)).toBe(false);
  });

  test("no receipt where there is nothing to sign for, or before the raise has settled", async () => {
    expect(await receiptFor(replySecret, { ...signing, signals: undefined })).toBeUndefined();
    expect(await receiptFor(replySecret, { ...signing, token: "0x00000000000000000000000000000000000000aa" })).toBeUndefined();
    expect(await receiptFor(replySecret, { ...signing, helper: undefined })).toBeUndefined();
    expect(await receiptFor(replySecret, { ...signing, reward: undefined })).toBeUndefined();
    expect(await receiptFor(replySecret, { ...signing, dataHash: undefined })).toBeUndefined();
    expect(await receiptFor(replySecret, { ...signing, settled: false })).toBeUndefined();
  });

  test("the held gist is the device's and survives the tab; the file carries everything to object with", async () => {
    configureDb({ name: `ahand-held-${process.pid}` });
    const held = { id: "ab".repeat(32), hand: { chainId: 84532, core: "0x62b211df8cee1b1b30e2bc0e265dd22238c78251", handId: "7" }, giveLink: "https://next.ahand.in/g/abc", helper, reply, hook: "I know who.", gist: "Amina, stall 14.", at: 1 };
    expect(await keepHeld(held)).toBe(true);
    expect(await all("held")).toEqual([held]);
    const receipt = (await receiptFor(replySecret, signing))!;
    const file = JSON.parse(receiptFileOf({ held, reply, dataHash, signals: signals.address, answerSalt: `0x${"11".repeat(32)}` as Hex, receipts: [{ ...receipt, at: 2, text: "Tell me more." }] }));
    expect(file.type).toBe("Reply(uint256 handId,address helper,uint256 reward,bytes32 dataHash)");
    expect(file.domain).toEqual({ name: "aHand", version: "signals", chainId: 84532, verifyingContract: signals.address });
    expect(file.helper).toBe(helper);
    expect(file.reply).toBe(reply);
    expect(file.hand.dataHash).toBe(dataHash);
    expect(file.receipts[0].sig).toBe(receipt.sig);
    expect(file.answer.gist).toBe("Amina, stall 14.");
    expect(JSON.stringify(file)).not.toContain(replySecret.slice(2));
  });
});
