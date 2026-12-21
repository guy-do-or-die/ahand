import "fake-indexeddb/auto";

import { publicKeyOf } from "@ahand/deliver";
import { describeHand, inboxSecretOf, postSecretOf, rootSeedOf, replyAddressOf, replySecretOf } from "@ahand/sdk";
import { PUBLIC_PART_MAX_CHARS } from "@ahand/sdk/app";
import { afterEach, describe, expect, test } from "bun:test";
import type { Hex } from "viem";

import { closeDb, configureDb, lockSeed, type HandRecord } from "../../store/db";
import { checkedSecrets, secretsOf } from "./session";

let run = 0;
afterEach(() => closeDb());
const fresh = () => configureDb({ name: `ahand-session-${process.pid}-${++run}` });

const master = `0x${"11".repeat(32)}` as Hex;
const book = "0x0123456789abcdef" as Hex;
const record = (extra: Partial<HandRecord> = {}): HandRecord => ({ intent: "raise-1", raiser: `0x${"aa".repeat(20)}`, chainId: 31337, core: `0x${"bb".repeat(20)}`, book, n: 3, mode: "hidden", title: "", ...extra });

describe("a Hand's keys are found the way they were made", () => {
  test("one raised from the master is derived from it", async () => {
    fresh();
    const secret = await inboxSecretOf(master, book, 3);
    const reply = await replySecretOf(master, book, 3);
    const { post, ...kept } = await secretsOf(record(), { master, repeats: true });
    expect(await post!("bitsocial")).toBe(await postSecretOf(master, book, 3, "bitsocial"));
    expect(kept).toEqual({ seed: await rootSeedOf(master, book, 3), inbox: { secret, pub: publicKeyOf(secret) }, reply: { secret: reply, address: replyAddressOf(reply) } });
  });

  test("one raised while the account gave no master keeps its own, also when a master is here", async () => {
    fresh();
    const own = `0x${"22".repeat(32)}` as Hex;
    const seed = `0x${"33".repeat(16)}` as Hex;
    await lockSeed("raise-1", seed);
    const found = await secretsOf(record({ inboxSecret: own }), { master, repeats: true });
    expect(found).toEqual({ seed, fromCopy: true, inboxKept: true, inbox: { secret: own, pub: publicKeyOf(own) } });
    expect(found.inbox?.secret).not.toBe(await inboxSecretOf(master, book, 3));
  });

  test("one raised from a master that is not here has nothing to show, and nothing is made up for it", async () => {
    fresh();
    expect(await secretsOf(record(), { repeats: false, changed: true })).toEqual({ noSeed: "copy-dropped" });
  });
});

describe("a reply key from the device's record is used only when it is the one the Hand names", () => {
  const own = `0x${"22".repeat(32)}` as Hex;
  const planted = `0x${"44".repeat(32)}` as Hex;
  const inboxKey = (secret: Hex) => `0x${publicKeyOf(secret).replace(/^0x/, "")}` as Hex;
  const words = { mode: "hidden" as const, title: "Who can lend a ladder?", content: "For one afternoon.", salt: `0x${"55".repeat(32)}` as Hex };
  // What Core keeps for the Hand: the hash of its words with the reply key it was raised with.
  const dataHash = describeHand({ ...words, inbox: inboxKey(own) }, { publicPartMaxChars: PUBLIC_PART_MAX_CHARS }).dataHash;
  const kept = (secret: Hex) => ({ inboxKept: true as const, inbox: { secret, pub: publicKeyOf(secret) } });

  test("the key the Hand was raised with is given out", () => {
    expect(checkedSecrets(record({ ...words, inboxSecret: own }), kept(own), dataHash)).toEqual(kept(own));
  });

  test("another key in its place is not: nothing is read or written with it", () => {
    const found = checkedSecrets(record({ ...words, inboxSecret: planted }), { ...kept(planted), seed: "0x33", fromCopy: true }, dataHash);
    expect(found).toEqual({ seed: "0x33", fromCopy: true, inboxKept: true, inboxRefused: true });
    expect(found.inbox).toBeUndefined();
  });

  test("until Core's record of the Hand is read the key waits, and is not called missing", () => {
    expect(checkedSecrets(record({ ...words, inboxSecret: own }), kept(own), undefined)).toEqual({ inboxKept: true, checking: true });
  });

  test("words changed on the device do not fit either: the key is not used with them", () => {
    expect(checkedSecrets(record({ ...words, title: "Who can lend a drill?", inboxSecret: own }), kept(own), dataHash).inboxRefused).toBe(true);
  });

  test("a Hand that names no key takes none from the device", () => {
    const bare = describeHand(words, { publicPartMaxChars: PUBLIC_PART_MAX_CHARS }).dataHash;
    expect(checkedSecrets(record({ ...words, inboxSecret: planted }), kept(planted), bare).inboxRefused).toBe(true);
  });

  test("a key derived from the account's own confirmation is not asked about", async () => {
    const derived = await secretsOf(record(words), { master, repeats: true });
    expect(checkedSecrets(record(words), derived, undefined)).toEqual(derived);
    expect(derived.inboxKept).toBeUndefined();
  });
});
