import "fake-indexeddb/auto";

import { describe, expect, test } from "bun:test";
import { checkReply, isAnswerOf, answerData } from "@ahand/sdk";
import { keccak256, stringToBytes, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

import { all, configureDb } from "../../store/db";
import { answerWords, keepHeld, objectionOn, receiptFileOf, receiptFor, receiptHolds } from "./receipt";

const measure: Address = "0x036cbd53842c5426634e7929541ec2318f3dcf7e";
const signals = { address: "0x5160000000000000000000000000000000000001" as Address, measure };
const inboxSecret = keccak256(stringToBytes("the receipt tests' inbox"));
const inbox = `0x${privateKeyToAccount(inboxSecret).publicKey.slice(4, 68)}` as Hex;
const helper: Address = "0x00000000000000000000000000000000000b0b01";
const at = { chainId: 84532, handId: 7n, helper, reward: 25_000_000n };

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
    expect(objectionOn({ signals, inbox, token: measure, history: true })).toBe("yes");
    expect(objectionOn({ signals, inbox, token: measure, history: undefined })).toBe("yes");
    expect(objectionOn({ signals: undefined, inbox, token: measure, history: true })).toBe("network");
    expect(objectionOn({ signals, inbox: undefined, token: measure, history: true })).toBe("inbox");
    expect(objectionOn({ signals, inbox, token: "0x00000000000000000000000000000000000000aa", history: true })).toBe("token");
    expect(objectionOn({ signals, inbox, token: measure, history: false })).toBe("history");
  });

  test("the raiser's receipt is what Signals checks, and the helper checks it against Core's reward now", async () => {
    const receipt = (await receiptFor(inboxSecret, { signals, token: measure, ...at }))!;
    expect(receipt.reward).toBe("25000000");
    expect(await checkReply(inbox, { ...at, signals: signals.address }, receipt.sig)).toBe(true);
    const where = { signals: signals.address, inbox, ...at };
    expect(await receiptHolds(receipt, where)).toBe(true);
    // Funded since: the receipt names the reward of its moment, not the Hand's now.
    expect(await receiptHolds(receipt, { ...where, reward: 50_000_000n })).toBe(false);
    // Another helper, another Hand, no receipt at all.
    expect(await receiptHolds(receipt, { ...where, helper: "0x00000000000000000000000000000000000b0b02" })).toBe(false);
    expect(await receiptHolds(receipt, { ...where, handId: 8n })).toBe(false);
    expect(await receiptHolds(undefined, where)).toBe(false);
    // A raiser that names a smaller reward than Core holds: refused, whatever its signature.
    const smaller = (await receiptFor(inboxSecret, { signals, token: measure, ...at, reward: 1n }))!;
    expect(await receiptHolds(smaller, where)).toBe(false);
  });

  test("no receipt where there is nothing to sign for", async () => {
    expect(await receiptFor(inboxSecret, { signals: undefined, token: measure, ...at })).toBeUndefined();
    expect(await receiptFor(inboxSecret, { signals, token: "0x00000000000000000000000000000000000000aa", ...at })).toBeUndefined();
    expect(await receiptFor(inboxSecret, { signals, token: measure, ...at, helper: undefined })).toBeUndefined();
    expect(await receiptFor(inboxSecret, { signals, token: measure, ...at, reward: undefined })).toBeUndefined();
  });

  test("the held gist is the device's and survives the tab; the file carries everything to object with", async () => {
    configureDb({ name: `ahand-held-${process.pid}` });
    const held = { id: "ab".repeat(32), hand: { chainId: 84532, core: "0x0f0555972388151d2c187f636a0855b6ee9b9685", handId: "7" }, giveLink: "https://next.ahand.in/g/abc", helper, hook: "I know who.", gist: "Amina, stall 14.", at: 1 };
    expect(await keepHeld(held)).toBe(true);
    expect(await all("held")).toEqual([held]);
    const receipt = (await receiptFor(inboxSecret, { signals, token: measure, ...at }))!;
    const file = JSON.parse(receiptFileOf({ held, inbox, signals: signals.address, answerSalt: `0x${"11".repeat(32)}`, receipts: [{ ...receipt, at: 2, text: "Tell me more." }] }));
    expect(file.type).toBe("Reply(uint256 handId,address helper,uint256 reward)");
    expect(file.domain).toEqual({ name: "aHand", version: "signals", chainId: 84532, verifyingContract: signals.address });
    expect(file.helper).toBe(helper);
    expect(file.inbox).toBe(inbox);
    expect(file.receipts[0].sig).toBe(receipt.sig);
    expect(file.answer.gist).toBe("Amina, stall 14.");
    expect(JSON.stringify(file)).not.toContain(inboxSecret.slice(2));
  });
});
