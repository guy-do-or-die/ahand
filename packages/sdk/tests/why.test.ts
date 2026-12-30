import { describe, expect, it } from "vitest";
import { encodeAbiParameters, getAddress, keccak256, stringToBytes, zeroHash, type Hex } from "viem";

import { describeHand } from "../src/describe.js";
import type { DownLog } from "../src/down.js";
import { WHY_MAX, decodeWhy, encodeWhy, publicWhyKeys, textCommitOf, whyFits, whyHandOf, whyKeysOf, whyKeysOfHand, whyTextOf, type WhyRecord } from "../src/why.js";

const HAND = { chainId: 8453, core: getAddress("0x313469e9ec48aaeae9470496841c50446e28db49"), handId: 12n };
const SALT: Hex = `0x${"5a".repeat(32)}`;
const TX: Hex = `0x${"ab".repeat(32)}`;

const record = (text: string, more: Partial<WhyRecord> = {}): WhyRecord => ({ v: 1, hand: whyHandOf(HAND), kind: "down", text, tx: TX, log: 3, ...more });
const down = (textHash: Hex, more: Partial<DownLog> = {}): DownLog => ({ handId: 12n, from: HAND.core, to: HAND.core, role: "raiser", amount: 1n, weight: 1n, base: 100n, byCounted: false, doneeId: 1n, textHash, blockNumber: 9n, transactionHash: TX, logIndex: 3, ...more });

describe("the words keys of a Hand", () => {
  it("come from the salt for a Hand that hides its words, and differ for every other Hand", () => {
    const keys = whyKeysOf("link", SALT, HAND);
    expect(keys.mode).toBe("link");
    expect(keys.commit).toMatch(/^0x[0-9a-f]{64}$/);
    expect(keys.reader.rcpt).toMatch(/^0x[0-9a-f]{64}$/);
    expect(new Set([keys.key, keys.commit, keys.reader.rcpt, keys.reader.conversation]).size).toBe(4);
    // The same salt under another number, Core or chain is another key: a Hand raised again with it reads none of these.
    expect(whyKeysOf("link", SALT, { ...HAND, handId: 13n }).key).not.toBe(keys.key);
    expect(whyKeysOf("link", SALT, { ...HAND, chainId: 84532 }).key).not.toBe(keys.key);
    expect(whyKeysOf("link", SALT, { ...HAND, core: getAddress("0x0000000000000000000000000000000000000001") }).key).not.toBe(keys.key);
    // However the address is written.
    expect(whyKeysOf("link", SALT, { ...HAND, core: HAND.core.toLowerCase() as Hex }).key).toBe(keys.key);
    expect(() => whyKeysOf("link", "0x1234", HAND)).toThrow(/32 bytes/);
  });

  it("of a public Hand come from its dataHash and carry no commit key", () => {
    const keys = publicWhyKeys(`0x${"11".repeat(32)}`, HAND);
    expect(keys.mode).toBe("public");
    expect(keys.commit).toBeUndefined();
  });

  it("are read from an opened link: the salt behind `private`, the dataHash of a public Hand, none without the hidden list", () => {
    for (const mode of ["unlisted", "hidden"] as const) {
      const described = describeHand({ mode, title: "A quiet café", content: "Sockets, Wi-Fi.", salt: SALT });
      const ofHand = { statements: [...(described.linkPart?.statements ?? []), ...(described.publicPart?.statements ?? [])], texts: [] };
      expect(whyKeysOfHand(described.dataHash, ofHand, HAND)).toEqual(whyKeysOf("link", SALT, HAND));
      // What the public part alone carries holds no salt: a holder of the card's key reads no words.
      expect(whyKeysOfHand(described.dataHash, { statements: [...(described.publicPart?.statements ?? [])], texts: [] }, HAND)).toBeUndefined();
    }
    const open = describeHand({ mode: "public", title: "A quiet café" });
    const ofHand = { statements: [...(open.publicPart?.statements ?? [])], texts: [] };
    expect(whyKeysOfHand(open.dataHash, ofHand, HAND)).toEqual(publicWhyKeys(open.dataHash, HAND));
    expect(whyKeysOfHand(zeroHash, { statements: [], texts: [] }, HAND)?.mode).toBe("public");
  });
});

describe("what a 👎's textHash commits to", () => {
  it("is zero for no words, the bare hash on a public Hand, and keyed where the Hand hides its words", () => {
    expect(textCommitOf("  \n ")).toBe(zeroHash);
    expect(textCommitOf(" ghosted\r\n")).toBe(keccak256(stringToBytes("ghosted")));
    const { commit } = whyKeysOf("link", SALT, HAND);
    const keyed = textCommitOf("ghosted", commit);
    expect(keyed).toBe(keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" }], [keccak256(stringToBytes("aHand.down.text/1")), commit!, keccak256(stringToBytes("ghosted"))])));
    // A guess checked against the bare hash says nothing of a keyed one.
    expect(keyed).not.toBe(keccak256(stringToBytes("ghosted")));
    expect(textCommitOf("ghosted", whyKeysOf("link", `0x${"5b".repeat(32)}`, HAND).commit)).not.toBe(keyed);
    expect(whyTextOf("e\u0301")).toBe("é");
  });
});

describe("a why's record", () => {
  it("goes as printable text and comes back the same", () => {
    const one = record("Не ответил, а потом поблагодарил другого 🙃");
    const text = encodeWhy(one);
    expect(text).toMatch(/^w1\.[A-Za-z0-9_-]+$/);
    expect(decodeWhy(text)).toEqual(one);
    // Even the longest one fits the bucket every record is padded to.
    expect(encodeWhy(record("😶".repeat(WHY_MAX))).length).toBeLessThanOrEqual(4096);
  });

  it("is refused when it is anything else", () => {
    const bad = (value: unknown) => `w1.${Buffer.from(JSON.stringify(value)).toString("base64url")}`;
    expect(decodeWhy("w2.abc")).toBeUndefined();
    expect(decodeWhy("w1.!!")).toBeUndefined();
    expect(decodeWhy(bad({ ...record("x"), v: 2 }))).toBeUndefined();
    expect(decodeWhy(bad({ ...record("x"), hand: "8453/nope/12" }))).toBeUndefined();
    expect(decodeWhy(bad({ ...record("x"), tx: "0x12" }))).toBeUndefined();
    expect(decodeWhy(bad({ ...record("x"), log: -1 }))).toBeUndefined();
    expect(decodeWhy(bad(record("   ")))).toBeUndefined();
    expect(decodeWhy(bad(record("a".repeat(WHY_MAX + 1))))).toBeUndefined();
  });

  it("fits its own 👎 only: the transaction, the place, the Hand and the words it commits to", () => {
    const { commit } = whyKeysOf("link", SALT, HAND);
    const words = "ghosted";
    const keyed = down(textCommitOf(words, commit));
    expect(whyFits(record(words), keyed, commit)).toBe(true);
    expect(whyFits(record("ghosted!"), keyed, commit)).toBe(false);
    // Read as a public Hand's words, a keyed hash does not hold.
    expect(whyFits(record(words), keyed)).toBe(false);
    expect(whyFits(record(words, { log: 4 }), keyed, commit)).toBe(false);
    expect(whyFits(record(words, { tx: `0x${"cd".repeat(32)}` }), keyed, commit)).toBe(false);
    expect(whyFits(record(words), { ...keyed, handId: 13n }, commit)).toBe(false);
    // A 👎 without words has none to fit.
    expect(whyFits(record(words), down(zeroHash), commit)).toBe(false);
    expect(whyFits(record(words), down(textCommitOf(words)))).toBe(true);
  });
});
