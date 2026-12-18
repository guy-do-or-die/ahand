import "fake-indexeddb/auto";

import { describe, expect, test } from "bun:test";
import { answerData, checkReply, isAnswerOf, replyAddressOf } from "@ahand/sdk";
import { keccak256, stringToBytes, type Address, type Hex, type PublicClient } from "viem";

import { all, configureDb } from "../../store/db";
import { answerWords, bestReply, keepHeld, downChanceOf, leavesDown, readMeasure, signedReplyFileOf, signedReplyFor, signedReplyHolds, type SignedReplyPlace } from "./signed-reply";

const measure: Address = "0x036cbd53842c5426634e7929541ec2318f3dcf7e";
const signals = { address: "0x5160000000000000000000000000000000000001" as Address, measure };
const replySecret = keccak256(stringToBytes("the signed reply tests' reply key"));
const reply = replyAddressOf(replySecret);
const inbox = keccak256(stringToBytes("an inbox key"));
const giver: Address = "0x00000000000000000000000000000000000b0b01";
const dataHash = keccak256(stringToBytes("the Hand's dataHash"));
const at = { chainId: 84532, handId: 7n, giver, reward: 25_000_000n, dataHash };
const decimals = 6;
const signing = { signals, token: measure, settled: true, ...at };
const place: SignedReplyPlace = { signals: signals.address, reply, decimals, ...at };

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

  test("a giver is told first whether the hand has a Down, and why not", () => {
    const hand = { signals, inbox, reply, measure, token: measure, reward: 100n, decimals };
    expect(downChanceOf({ ...hand, history: true })).toBe("yes");
    expect(downChanceOf({ ...hand, history: undefined })).toBe("yes");
    expect(downChanceOf({ ...hand, signals: undefined, history: true })).toBe("network");
    expect(downChanceOf({ ...hand, inbox: undefined, history: true })).toBe("inbox");
    expect(downChanceOf({ ...hand, reply: undefined, history: true })).toBe("key");
    expect(downChanceOf({ ...hand, token: "0x00000000000000000000000000000000000000aa", history: true })).toBe("token");
    expect(downChanceOf({ ...hand, reward: 99n, history: true })).toBe("reward");
    expect(downChanceOf({ ...hand, reward: undefined, history: true })).toBe("yes");
    expect(downChanceOf({ ...hand, history: false })).toBe("history");
  });

  test("in a measure of eighteen decimals a reward leaves a 👎 from a ten-thousandth of a token, as Signals weighs it", async () => {
    const hand = { signals, inbox, reply, measure, token: measure, decimals: 18, history: true };
    // 1 % of it is a millionth of a token; of one unit less, nothing that weighs.
    const least = 10n ** 14n;
    for (const [reward, leaves] of [[200n, false], [least - 1n, false], [least, true]] as const) {
      expect(leavesDown(reward, 18)).toBe(leaves);
      expect(downChanceOf({ ...hand, reward })).toBe(leaves ? "yes" : "reward");
      const signedReply = (await signedReplyFor(replySecret, { ...signing, reward }))!;
      expect(await signedReplyHolds(signedReply, { ...place, reward, decimals: 18 }, "down")).toBe(leaves);
      expect(await signedReplyHolds(signedReply, { ...place, reward, decimals: 18 }, "gist")).toBe(true);
    }
  });

  test("before the token's decimals are known no 👎 is promised and none is denied, and the gist does not wait for them", async () => {
    const hand = { signals, inbox, reply, measure, token: measure, reward: 25_000_000n, decimals: undefined };
    expect(downChanceOf({ ...hand, history: true })).toBeUndefined();
    expect(downChanceOf({ ...hand, history: false })).toBe("history");
    expect(downChanceOf({ ...hand, reply: undefined, history: true })).toBe("key");
    const signedReply = (await signedReplyFor(replySecret, signing))!;
    expect(await signedReplyHolds(signedReply, { ...place, decimals: undefined }, "down")).toBe(false);
    expect(await signedReplyHolds(signedReply, { ...place, decimals: undefined }, "gist")).toBe(true);
  });

  test("the raiser's signed reply is what Signals checks, and the giver checks it against Core now", async () => {
    const signedReply = (await signedReplyFor(replySecret, signing))!;
    expect(signedReply.reward).toBe("25000000");
    expect(await checkReply(reply, { ...at, signals: signals.address }, signedReply.sig)).toBe(true);
    expect(await signedReplyHolds(signedReply, place, "gist")).toBe(true);
    expect(await signedReplyHolds(signedReply, place, "down")).toBe(true);
    for (const use of ["gist", "down"] as const) {
      // Another giver, another Hand, another dataHash at the same number, another key, no signed reply at all.
      expect(await signedReplyHolds(signedReply, { ...place, giver: "0x00000000000000000000000000000000000b0b02" }, use)).toBe(false);
      expect(await signedReplyHolds(signedReply, { ...place, handId: 8n }, use)).toBe(false);
      expect(await signedReplyHolds(signedReply, { ...place, dataHash: keccak256(stringToBytes("after a reorg")) }, use)).toBe(false);
      expect(await signedReplyHolds(signedReply, { ...place, reply: replyAddressOf(keccak256(stringToBytes("another key"))) }, use)).toBe(false);
      expect(await signedReplyHolds(undefined, place, use)).toBe(false);
      // A reward Core does not hold, and none: Signals refuses both.
      expect(await signedReplyHolds((await signedReplyFor(replySecret, { ...signing, reward: 25_000_001n }))!, place, use)).toBe(false);
      expect(await signedReplyHolds((await signedReplyFor(replySecret, { ...signing, reward: 0n }))!, place, use)).toBe(false);
    }
  });

  test("a reward added after the reply takes no 👎 away, and the gist goes only for the whole reward of now", async () => {
    const signedReply = (await signedReplyFor(replySecret, signing))!;
    const funded = { ...place, reward: 25_000_001n };
    expect(await signedReplyHolds(signedReply, funded, "down")).toBe(true);
    expect(await signedReplyHolds(signedReply, funded, "gist")).toBe(false);
    // A raiser that names a smaller reward than Core holds gets no gist for it; Signals takes it all the same.
    const smaller = (await signedReplyFor(replySecret, { ...signing, reward: 100n }))!;
    expect(await signedReplyHolds(smaller, place, "gist")).toBe(false);
    expect(await signedReplyHolds(smaller, place, "down")).toBe(true);
    // And a later reply that names less does not take the place of an earlier one.
    const line = (id: string, reply: typeof signedReply) => ({ id, signedReply: reply }) as unknown as Parameters<typeof bestReply>[0][number];
    expect(bestReply([line("first", signedReply), line("later", smaller)])?.id).toBe("first");
    expect(bestReply([line("first", signedReply), line("again", signedReply)])?.id).toBe("again");
    expect(bestReply([])).toBeUndefined();
  });

  test("a reward whose 1 % is nothing leaves no 👎, and the gist goes for the raiser's reply as on any hand", async () => {
    for (const reward of [0n, 1n, 99n, 100n]) {
      const signedReply = (await signedReplyFor(replySecret, { ...signing, reward }))!;
      expect(await signedReplyHolds(signedReply, { ...place, reward }, "gist")).toBe(true);
      expect(await signedReplyHolds(signedReply, { ...place, reward }, "down")).toBe(reward === 100n);
    }
  });

  test("after the owner changes the measure, the giver is promised a 👎 by the one on the chain, never by the build's", async () => {
    const other: Address = "0x00000000000000000000000000000000000000aa";
    // The build names `measure`; Signals counts in `other` now. A Hand in the build's measure has no 👎 any more, and one in the new measure has.
    const hand = { signals, inbox, reply, reward: 25_000_000n, decimals, history: true };
    expect(downChanceOf({ ...hand, measure: other, token: measure })).toBe("token");
    expect(downChanceOf({ ...hand, measure: other, token: other })).toBe("yes");
    // The raiser signs by the same measure: none for the Hand Signals would refuse, one for the Hand it takes.
    expect(await signedReplyFor(replySecret, { ...signing, measure: other })).toBeUndefined();
    expect(await signedReplyFor(replySecret, { ...signing, measure: other, token: other })).toBeDefined();
  });

  test("with the measure not read, nothing that rests on it is said, and a reply is still signed by the build's measure", async () => {
    const hand = { signals, inbox, reply, measure: undefined, token: measure, reward: 25_000_000n, decimals, history: true };
    expect(downChanceOf(hand)).toBeUndefined();
    expect(downChanceOf({ ...hand, token: "0x00000000000000000000000000000000000000aa" })).toBeUndefined();
    expect(downChanceOf({ ...hand, reward: 99n })).toBeUndefined();
    expect(downChanceOf({ ...hand, history: false })).toBeUndefined();
    // What does not rest on Signals' measure is said all the same.
    expect(downChanceOf({ ...hand, signals: undefined })).toBe("network");
    expect(downChanceOf({ ...hand, inbox: undefined })).toBe("inbox");
    expect(downChanceOf({ ...hand, reply: undefined })).toBe("key");
    expect(await signedReplyFor(replySecret, { ...signing, measure: undefined })).toBeDefined();
    expect(await signedReplyFor(replySecret, { ...signing, measure: undefined, token: "0x00000000000000000000000000000000000000aa" })).toBeUndefined();
  });

  test("the measure is read from Signals itself, and a Signals that cannot be read gives none", async () => {
    const asked: unknown[] = [];
    const answers = { readContract: async (call: unknown) => (asked.push(call), measure) } as unknown as PublicClient;
    expect(await readMeasure(answers, signals.address)).toBe(measure);
    expect(asked).toMatchObject([{ address: signals.address, functionName: "measure" }]);
    const silent = { readContract: async () => Promise.reject(new Error("HTTP request failed")) } as unknown as PublicClient;
    expect(await readMeasure(silent, signals.address)).toBeUndefined();
  });

  test("no signed reply where there is nothing to sign for, or before the raise has settled", async () => {
    expect(await signedReplyFor(replySecret, { ...signing, signals: undefined })).toBeUndefined();
    expect(await signedReplyFor(replySecret, { ...signing, token: "0x00000000000000000000000000000000000000aa" })).toBeUndefined();
    expect(await signedReplyFor(replySecret, { ...signing, giver: undefined })).toBeUndefined();
    expect(await signedReplyFor(replySecret, { ...signing, reward: undefined })).toBeUndefined();
    expect(await signedReplyFor(replySecret, { ...signing, dataHash: undefined })).toBeUndefined();
    expect(await signedReplyFor(replySecret, { ...signing, settled: false })).toBeUndefined();
  });

  test("the held gist is the device's and survives the tab; the file carries everything a 👎 needs", async () => {
    configureDb({ name: `ahand-held-${process.pid}` });
    const held = { id: "ab".repeat(32), hand: { chainId: 84532, core: "0x62b211df8cee1b1b30e2bc0e265dd22238c78251", handId: "7" }, giveLink: "https://next.ahand.in/g/abc", giver, reply, hook: "I know who.", gist: "Amina, stall 14.", at: 1 };
    expect(await keepHeld(held)).toBe(true);
    expect(await all("held")).toEqual([held]);
    const signedReply = (await signedReplyFor(replySecret, signing))!;
    const file = JSON.parse(signedReplyFileOf({ held, reply, dataHash, signals: signals.address, answerSalt: `0x${"11".repeat(32)}` as Hex, signedReplies: [{ ...signedReply, at: 2, text: "Tell me more." }] }));
    expect(file.type).toBe("Reply(uint256 handId,address giver,uint256 reward,bytes32 dataHash)");
    expect(file.domain).toEqual({ name: "aHand", version: "signals", chainId: 84532, verifyingContract: signals.address });
    expect(file.giver).toBe(giver);
    expect(file.reply).toBe(reply);
    expect(file.hand.dataHash).toBe(dataHash);
    expect(file.replies[0].sig).toBe(signedReply.sig);
    expect(file.answer.gist).toBe("Amina, stall 14.");
    expect(JSON.stringify(file)).not.toContain(replySecret.slice(2));
  });
});
