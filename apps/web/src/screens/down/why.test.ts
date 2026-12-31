import { describe, expect, test } from "bun:test";
import { BLOB_LIFETIME, WRAP_BACKDATE, newBlobSigner, openBlob, sealBlob } from "@ahand/deliver";
import { decodeWhy, encodeWhy, publicWhyKeys, textCommitOf, whyFits, whyHandOf, whyKeysOf, WHY_BUCKET, type DownLog } from "@ahand/sdk";
import { getAddress, keccak256, pad, stringToBytes, type Hex, type PublicClient } from "viem";

import { drawnComments, inTurn, provenAgainst, recordOfComment, saysDown, sealWhy, WHY_MARK, wordsGone } from "./why";

const HAND = { chainId: 31337, core: getAddress(pad("0xc0", { size: 20 })), handId: 7n };
const TX: Hex = `0x${"ab".repeat(32)}`;
const downOf = (textHash: Hex): DownLog => ({ handId: 7n, from: HAND.core, to: HAND.core, role: "giver", amount: 1n, weight: 1n, base: 100n, byCounted: false, doneeId: 1n, textHash, blockNumber: 9n, transactionHash: TX, logIndex: 2 });

describe("a 👎's words on the relays", () => {
  test("sealed under an unlisted hand's salt, they open with its keys alone and fit the keyed textHash of their own 👎", () => {
    const keys = whyKeysOf("link", `0x${"5a".repeat(32)}`, HAND);
    const words = "Thanked, then never came.";
    const event = sealBlob({ sign: newBlobSigner(), ...keys.reader }, encodeWhy({ v: 1, hand: whyHandOf(HAND), kind: "down", text: words, tx: TX, log: 2 }), { bucket: WHY_BUCKET });
    const opened = openBlob(keys.reader, event);
    expect(opened).toBeDefined();
    const record = decodeWhy(opened!)!;
    expect(record.text).toBe(words);
    expect(whyFits(record, downOf(textCommitOf(words, keys.commit)), keys.commit)).toBe(true);
    // The bare hash is not what such a hand's 👎 commits to.
    expect(whyFits(record, downOf(keccak256(stringToBytes(words))), keys.commit)).toBe(false);
    // Another hand's keys, or the public ones of this hand, open nothing.
    expect(openBlob(whyKeysOf("link", `0x${"5a".repeat(32)}`, { ...HAND, handId: 8n }).reader, event)).toBeUndefined();
    expect(openBlob(publicWhyKeys(`0x${"11".repeat(32)}`, HAND).reader, event)).toBeUndefined();
  });

  test("its end says no more than its back-dated time: never the second it was made", () => {
    const keys = whyKeysOf("link", `0x${"5a".repeat(32)}`, HAND);
    for (const _ of [1, 2, 3]) {
      const event = sealWhy(HAND, keys, "ghosted", TX, 2);
      const end = Number(event.tags.find(([name]) => name === "expiration")?.[1]);
      expect(end - event.created_at).toBe(BLOB_LIFETIME);
    }
  });

  test("may be gone from the relays from 180 days after their 👎 less the two days a record is back-dated", () => {
    const at = 1_000_000;
    expect(wordsGone(at, at + BLOB_LIFETIME - WRAP_BACKDATE)).toBe(false);
    expect(wordsGone(at, at + BLOB_LIFETIME - WRAP_BACKDATE + 1)).toBe(true);
    // A block whose time was not read says nothing.
    expect(wordsGone(0, at + BLOB_LIFETIME)).toBe(false);
  });

  test("a short why and a long one look the same on a relay", () => {
    const keys = whyKeysOf("link", `0x${"5a".repeat(32)}`, HAND);
    const seal = (text: string) => sealBlob({ sign: newBlobSigner(), ...keys.reader }, encodeWhy({ v: 1, hand: whyHandOf(HAND), kind: "down", text, tx: TX, log: 2 }), { bucket: WHY_BUCKET });
    expect(seal("no").content.length).toBe(seal("😶".repeat(280)).content.length);
  });
});

describe("a 👎's words said in a list", () => {
  test("a comment that names a 👎 and carries the mark is the record its words would be, proven like any other", () => {
    const record = recordOfComment(HAND, { text: `${WHY_MARK}ghosted`, down: { tx: TX, log: 2 } });
    expect(record).toEqual({ v: 1, hand: whyHandOf(HAND), kind: "down", text: "ghosted", tx: TX, log: 2 });
    expect(whyFits(record!, downOf(textCommitOf("ghosted")))).toBe(true);
    // Without the place, or without the mark, it is a comment and nothing more.
    expect(recordOfComment(HAND, { text: `${WHY_MARK}ghosted` })).toBeUndefined();
    expect(recordOfComment(HAND, { text: "ghosted", down: { tx: TX, log: 2 } })).toBeUndefined();
  });
});

describe("a comment that says a 👎", () => {
  test("is told by its 👎 whatever marks of format or spaces stand before it", () => {
    for (const lead of ["", " ", "\u200B", "\u200E", "\u2060", "\uFEFF", "\u00A0", "\u3000", "\uFE0F", "\uFE0E", "\u{E0100}", "\u034F", "\u0301", "\u3164", "\uFFA0", "\u115F", "\u1160", "\u2800", "\u0085", "\u0007"]) expect(saysDown(`${lead}👎 ghosted`)).toBe(true);
    expect(saysDown("ghosted 👎")).toBe(false);
    expect(saysDown("👍 fine")).toBe(false);
  });
});

describe("a list's comments drawn as comments", () => {
  test("leave out each that names a 👎 or says one, so the row counts what it draws", () => {
    const comments = [{ text: "on my way" }, { text: `${WHY_MARK}ghosted`, down: { tx: TX, log: 2 } }, { text: "\uFE0F👎 ghosted" }, { text: "fine 👎" }];
    expect(drawnComments(comments).map((one) => one.text)).toEqual(["on my way", "fine 👎"]);
  });
});

describe("a Hand's whys proven against its Downs on the chain", () => {
  test("a flood of records that name other places hides none of the real words", () => {
    const keys = publicWhyKeys(`0x${"11".repeat(32)}`, HAND);
    const record = (text: string, tx: Hex, log: number) => ({ record: { v: 1 as const, hand: whyHandOf(HAND), kind: "down" as const, text, tx, log } });
    const junk = Array.from({ length: 64 }, (_, n) => record("spam", `0x${n.toString(16).padStart(64, "0")}` as Hex, 0));
    const real = downOf(textCommitOf("ghosted"));
    const { proven } = provenAgainst(HAND, keys, [...junk, record("other words", TX, 2), record("ghosted", TX.toUpperCase().replace("0X", "0x") as Hex, 2)], [real]);
    expect([...proven.values()].map((why) => why.record.text)).toEqual(["ghosted"]);
    // Another Hand's record at the same place is not this Hand's why.
    expect(provenAgainst({ ...HAND, handId: 8n }, keys, [record("ghosted", TX, 2)], [real]).proven.size).toBe(0);
  });
});

describe("a read of past state", () => {
  test("goes to the next RPC where one has none, and begins with the one that answered last", async () => {
    const asked: string[] = [];
    const clients = ["a", "b", "c"].map((name) => name as unknown as PublicClient);
    const read = (client: PublicClient) => {
      asked.push(client as unknown as string);
      return client === ("b" as unknown) ? Promise.resolve(7) : Promise.reject(new Error("no data"));
    };
    const last = { at: 0 };
    expect(await inTurn(clients, read, last)).toBe(7);
    expect(asked).toEqual(["a", "b"]);
    expect(last.at).toBe(1);
    asked.length = 0;
    expect(await inTurn(clients, read, last)).toBe(7);
    expect(asked).toEqual(["b"]);
    await expect(inTurn(clients, () => Promise.reject(new Error("none")), last)).rejects.toThrow("none");
  });

  test("asks each RPC once, though another read finds the one that answers meanwhile", async () => {
    const asked: string[] = [];
    const last = { at: 0 };
    const out = await inTurn(["a", "b"] as unknown as PublicClient[], async (client) => {
      asked.push(client as unknown as string);
      if (client === ("b" as unknown)) return 7;
      last.at = 1;
      throw new Error("silent");
    }, last);
    expect(out).toBe(7);
    expect(asked).toEqual(["a", "b"]);
  });
});
