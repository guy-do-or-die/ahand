import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { bytesToHex } from "nostr-tools/utils";
import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools/pure";

import {
  BLOB_LIFETIME,
  blobFilter,
  fetchBlob,
  fetchBlobEvent,
  fetchBlobs,
  fetchWrap,
  newBlobSigner,
  openBlob,
  sealBlob,
  storeBlobs,
  tendBlobs,
  type BlobWriteKeys,
  wrapEnvelope,
} from "../src/index.ts";
import { HAND, fixtureRelay, freePort, spawnRelay, type RelayProcess } from "./helpers.ts";

const pairOf = (): { write: BlobWriteKeys; read: `0x${string}` } => {
  const rcpt = `0x${bytesToHex(generateSecretKey())}` as const;
  return { write: { sign: newBlobSigner(), rcpt }, read: rcpt };
};
const TEXT = "/8453/12?d=AAAA#BBBBBBBB";

describe("blob", () => {
  it("opens with its read keys only", () => {
    const pair = pairOf();
    const event = sealBlob(pair.write, TEXT);
    expect(event.kind).toBe(1059);
    expect(openBlob(pair.read, event)).toBe(TEXT);
    expect(openBlob(pairOf().read, event)).toBeUndefined();
  });

  it("opens whatever anyone sent to the same key: telling it from the short link's record is its reader's check", () => {
    const pair = pairOf();
    const other = sealBlob({ sign: `0x${bytesToHex(generateSecretKey())}`, rcpt: pair.read }, "/8453/99#OTHER");
    expect(openBlob(pair.read, other)).toBe("/8453/99#OTHER");
    // A copy whose signer was changed without signing again does not verify.
    const event = sealBlob(pair.write, TEXT);
    expect(openBlob(pair.read, { ...event, pubkey: other.pubkey })).toBeUndefined();
  });

  it("seals with a shared conversation key when given one, and opens only with it", () => {
    const rcpt = `0x${bytesToHex(generateSecretKey())}` as const;
    const conversation = `0x${bytesToHex(generateSecretKey())}` as const;
    const event = sealBlob({ sign: newBlobSigner(), rcpt, conversation }, TEXT);
    expect(openBlob({ rcpt, conversation }, event)).toBe(TEXT);
    expect(openBlob(rcpt, event)).toBeUndefined();
    expect(openBlob({ rcpt, conversation: `0x${bytesToHex(generateSecretKey())}` }, event)).toBeUndefined();
    // What `accept` refuses is not opened, and its signature is never checked.
    expect(openBlob({ rcpt, conversation }, event, () => false)).toBeUndefined();
  });

  it("signs each blob with a key of its own, which no reader learns", () => {
    const pair = pairOf();
    expect(sealBlob(pair.write, TEXT).pubkey).toBe(getPublicKey(Buffer.from(pair.write.sign.slice(2), "hex")));
    expect(newBlobSigner()).not.toBe(newBlobSigner());
  });

  it("names its recipient, expires in 180 days, and is back-dated as a gift wrap", () => {
    const pair = pairOf();
    const now = 1_800_000_000;
    const event = sealBlob(pair.write, TEXT, { now });
    expect(BLOB_LIFETIME).toBe(180 * 24 * 60 * 60);
    expect(event.tags).toContainEqual(["p", getPublicKey(Buffer.from(pair.read.slice(2), "hex"))]);
    expect(event.tags).toContainEqual(["expiration", String(now + BLOB_LIFETIME)]);
    expect(event.created_at).toBeLessThanOrEqual(now);
    expect(event.created_at).toBeGreaterThan(now - 2 * 24 * 3600 - 1);
    expect(blobFilter(pair.read)).toEqual({
      kinds: [1059],
      "#p": [getPublicKey(Buffer.from(pair.read.slice(2), "hex"))],
    });
  });

  it("hides the length in a bucket", () => {
    const pair = pairOf();
    const a = sealBlob(pair.write, "/#" + "A".repeat(20));
    const b = sealBlob(pair.write, "/#" + "A".repeat(500));
    const c = sealBlob(pair.write, "/#" + "A".repeat(600));
    expect(a.content.length).toBe(b.content.length);
    expect(c.content.length).toBeGreaterThan(b.content.length);
    expect(() => sealBlob(pair.write, "/#" + "A".repeat(17_000))).toThrow();
    expect(() => sealBlob(pair.write, "/# with space")).toThrow();
  });

  it("refuses a tampered or forged copy", () => {
    const pair = pairOf();
    const event = sealBlob(pair.write, TEXT);
    expect(openBlob(pair.read, { ...event, content: event.content.slice(0, -4) + "AAAA" })).toBeUndefined();
    expect(openBlob(pair.read, { ...event, tags: [] })).toBeUndefined();
    expect(openBlob(pair.read, { ...event, sig: "00".repeat(64) })).toBeUndefined();
    expect(openBlob(pair.read, null)).toBeUndefined();
  });
});

describe("on relays", () => {
  let one: RelayProcess;
  let two: RelayProcess;
  beforeAll(async () => {
    [one, two] = await Promise.all([spawnRelay(freePort()), spawnRelay(freePort())]);
  });
  afterAll(async () => {
    await Promise.all([one?.stop(), two?.stop()]);
  });

  it("stores on two relays and reads back from either", async () => {
    const pair = pairOf();
    const stored = await storeBlobs([one.url, two.url], [sealBlob(pair.write, TEXT)]);
    expect(stored.ok).toBe(true);
    expect(stored.kept.sort()).toEqual([one.url, two.url].sort());
    expect(await fetchBlob([one.url], pair.read)).toBe(TEXT);
    expect(await fetchBlob([two.url], pair.read)).toBe(TEXT);
  });

  it("does not count a relay that answers OK and keeps nothing", async () => {
    const liar = fixtureRelay({
      onMessage(ws, message) {
        if (message[0] === "EVENT") ws.send(["OK", (message[1] as { id: string }).id, true, ""]);
        if (message[0] === "REQ") ws.send(["EOSE", message[1]]);
      },
    });
    try {
      const pair = pairOf();
      const stored = await storeBlobs([one.url, liar.url], [sealBlob(pair.write, TEXT)]);
      expect(stored.kept).toEqual([one.url]);
      expect(stored.ok).toBe(false);
      expect(stored.answers[0]!.every((answer) => answer.ok)).toBe(true);
    } finally {
      await liar.stop();
    }
  });

  it("stores two blobs as one: a relay counts only when it serves both", async () => {
    const pair = pairOf();
    const open = pairOf();
    const stored = await storeBlobs([one.url, two.url], [sealBlob(pair.write, TEXT), sealBlob(open.write, "/8453/12?d=AAAA".replace("#", ""))]);
    expect(stored.ok).toBe(true);
    expect(await fetchBlob([one.url, two.url], open.read)).toBe("/8453/12?d=AAAA");
  });

  it("is read past a dead relay, a silent one and junk under the same filter", async () => {
    const pair = pairOf();
    await storeBlobs([one.url], [sealBlob(pair.write, TEXT)], { need: 1 });
    const silent = fixtureRelay({});
    const junk = fixtureRelay({
      onMessage(ws, message) {
        if (message[0] !== "REQ") return;
        ws.send(["EVENT", message[1], sealBlob({ sign: newBlobSigner(), rcpt: pair.read }, "/#junk")]);
        ws.send(["EOSE", message[1]]);
      },
    });
    try {
      const started = Date.now();
      const text = await fetchBlob([`ws://127.0.0.1:${freePort()}`, silent.url, junk.url, one.url], pair.read, { timeoutMs: 5000, accept: (text) => text === TEXT });
      expect(text).toBe(TEXT);
      expect(Date.now() - started).toBeLessThan(2000);
    } finally {
      await Promise.all([silent.stop(), junk.stop()]);
    }
  });

  it("reads page after page past others' events sent to the same key, newer than the blob", async () => {
    const pair = pairOf();
    const now = Math.floor(Date.now() / 1000);
    // Back-dated by two days at most: everything after it is newer.
    await storeBlobs([one.url], [sealBlob(pair.write, TEXT, { now: now - 3 * 24 * 3600 })], { need: 1 });
    const junk = Array.from({ length: 50 }, () => sealBlob({ sign: newBlobSigner(), rcpt: pair.read }, "/#junk", { now }));
    for (let i = 0; i < junk.length; i += 25) await storeBlobs([one.url], junk.slice(i, i + 25), { need: 1, timeoutMs: 10_000 });
    const accept = (text: string) => text === TEXT;
    expect(await fetchBlob([one.url], pair.read, { accept, page: 20, timeoutMs: 10_000 })).toBe(TEXT);
    // Read a page only, it is not found: the pages are what finds it.
    expect(await fetchBlob([one.url], pair.read, { accept, page: 20, pages: 1, timeoutMs: 10_000 })).toBeUndefined();
  });

  it("gives every blob under one tag, each once, past others' events and from every relay", async () => {
    const pair = pairOf();
    const now = Math.floor(Date.now() / 1000);
    const words = ["w1.one", "w1.two", "w1.three"];
    await storeBlobs([one.url, two.url], words.map((text) => sealBlob(pair.write, text, { now: now - 3 * 24 * 3600 })), { need: 2 });
    const junk = Array.from({ length: 30 }, () => sealBlob({ sign: newBlobSigner(), rcpt: pair.read }, "/#junk", { now }));
    await storeBlobs([one.url], junk, { need: 1, timeoutMs: 10_000 });
    const found = await fetchBlobs([one.url, two.url], pair.read, { accept: (text) => text.startsWith("w1."), page: 20, timeoutMs: 10_000 });
    expect(found.map((one) => one.text).sort()).toEqual([...words].sort());
    expect(new Set(found.map((one) => one.event.id)).size).toBe(3);
    expect(await fetchBlobs([one.url], pairOf().read, { timeoutMs: 5000 })).toEqual([]);
  });

  it("pads a blob to the bucket floor it is given, so short and long ones look alike", () => {
    const pair = pairOf();
    const short = sealBlob(pair.write, "w1.a", { bucket: 4096 });
    const long = sealBlob(pair.write, `w1.${"a".repeat(3000)}`, { bucket: 4096 });
    expect(short.content.length).toBe(long.content.length);
    expect(openBlob(pair.read, short)).toBe("w1.a");
  });

  it("reads past a page full of others' events that all name one second", async () => {
    const pair = pairOf();
    const now = Math.floor(Date.now() / 1000);
    await storeBlobs([one.url], [sealBlob(pair.write, TEXT, { now: now - 3 * 24 * 3600 })], { need: 1 });
    const junk = Array.from({ length: 25 }, () => {
      const { kind, tags, content } = sealBlob({ sign: newBlobSigner(), rcpt: pair.read }, "/#junk", { now });
      return finalizeEvent({ kind, tags, content, created_at: now }, generateSecretKey());
    });
    await storeBlobs([one.url], junk, { need: 1, timeoutMs: 10_000 });
    expect(await fetchBlob([one.url], pair.read, { accept: (text) => text === TEXT, page: 20, timeoutMs: 10_000 })).toBe(TEXT);
  });

  it("gives the blobs to the relays named first before any other", async () => {
    const order: string[] = [];
    const watch = (name: string) =>
      fixtureRelay({
        onMessage(ws, message) {
          if (message[0] === "EVENT") {
            order.push(name);
            ws.send(["OK", (message[1] as { id: string }).id, true, ""]);
          }
          if (message[0] === "REQ") ws.send(["EOSE", message[1]]);
        },
      });
    const own = watch("own");
    const other = watch("other");
    try {
      await storeBlobs([other.url, own.url], [sealBlob(pairOf().write, TEXT)], { first: [own.url], need: 1, timeoutMs: 1000 });
      expect(order[0]).toBe("own");
      expect(order.indexOf("other")).toBeGreaterThan(0);
    } finally {
      await Promise.all([own.stop(), other.stop()]);
    }
  });

  it("says none once every relay has answered without it", async () => {
    const started = Date.now();
    expect(await fetchBlob([one.url, two.url], pairOf().read, { timeoutMs: 5000 })).toBeUndefined();
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("puts a blob back on a relay that lost it, from what a reader was given, and sends nothing to one that has it", async () => {
    const pair = pairOf();
    const open = pairOf();
    const events = [sealBlob(pair.write, TEXT), sealBlob(open.write, "/8453/12?d=AAAA")];
    await storeBlobs([one.url], events, { need: 1 });
    expect(await fetchBlob([two.url], pair.read)).toBeUndefined();
    const read = await fetchBlobEvent([one.url], pair.read);
    expect(read).toEqual({ text: TEXT, event: events[0]! });
    expect(await tendBlobs([one.url, two.url], [read!.event])).toEqual({ held: [one.url], restored: [two.url] });
    expect(await fetchBlob([two.url], pair.read)).toBe(TEXT);
    // Of two blobs a relay that has one is given the other only.
    const sent: string[] = [];
    const half = fixtureRelay({
      onMessage(ws, message) {
        if (message[0] === "EVENT") {
          sent.push((message[1] as { id: string }).id);
          ws.send(["OK", sent.at(-1), true, ""]);
        }
        if (message[0] !== "REQ") return;
        for (const event of events) if (event === events[0] || sent.includes(event.id)) ws.send(["EVENT", message[1], event]);
        ws.send(["EOSE", message[1]]);
      },
    });
    try {
      expect(await tendBlobs([half.url], events)).toEqual({ held: [], restored: [half.url] });
      expect(sent).toEqual([events[1]!.id]);
      expect(await tendBlobs([half.url], events)).toEqual({ held: [half.url], restored: [] });
      expect(sent).toHaveLength(1);
    } finally {
      await half.stop();
    }
  });

  it("does not count a relay that says yes and keeps nothing, nor one that cannot be reached, and sends nothing past its end", async () => {
    let asked = 0;
    const liar = fixtureRelay({
      onMessage(ws, message) {
        asked += 1;
        if (message[0] === "EVENT") ws.send(["OK", (message[1] as { id: string }).id, true, ""]);
        if (message[0] === "REQ") ws.send(["EOSE", message[1]]);
      },
    });
    try {
      const event = sealBlob(pairOf().write, TEXT);
      expect(await tendBlobs([liar.url, `ws://127.0.0.1:${freePort()}`], [event], { timeoutMs: 1000 })).toEqual({ held: [], restored: [] });
      expect(asked).toBe(3);
      const ended = sealBlob(pairOf().write, TEXT, { now: 1_700_000_000 });
      expect(await tendBlobs([liar.url, one.url], [ended])).toEqual({ held: [], restored: [] });
      expect(asked).toBe(3);
    } finally {
      await liar.stop();
    }
  });

  it("gives up at its time limit when relays stay silent", async () => {
    const silent = fixtureRelay({});
    try {
      const started = Date.now();
      expect(await fetchBlob([silent.url], pairOf().read, { timeoutMs: 300 })).toBeUndefined();
      expect(Date.now() - started).toBeLessThan(1500);
    } finally {
      await silent.stop();
    }
  });
});

describe("one wrap by its id", () => {
  let one: RelayProcess;
  beforeAll(async () => {
    one = await spawnRelay(freePort());
  });
  afterAll(async () => {
    await one?.stop();
  });

  const wrapTo = (rcpt: Uint8Array) => {
    const sender = generateSecretKey();
    return wrapEnvelope(`0x${getPublicKey(rcpt)}`, { v: 1, kind: "note", hand: HAND, text: "a reply", replyTo: `0x${getPublicKey(sender)}` }, `0x${bytesToHex(sender)}`);
  };

  it("is found by id on a relay that keeps it, and only for the key it names", async () => {
    const rcpt = generateSecretKey();
    const { wrap } = wrapTo(rcpt);
    expect((await storeBlobs([one.url], [wrap], { need: 1 })).ok).toBe(true);
    const found = await fetchWrap([one.url], wrap.id, getPublicKey(rcpt));
    expect(found?.id).toBe(wrap.id);
    expect(await fetchWrap([one.url], wrap.id, `0x${getPublicKey(generateSecretKey())}`)).toBeUndefined();
    expect(await fetchWrap([one.url], "00".repeat(32), getPublicKey(rcpt))).toBeUndefined();
  });

  it("takes no copy a relay forged under the id, and reads past a silent relay", async () => {
    const rcpt = generateSecretKey();
    const { wrap } = wrapTo(rcpt);
    await storeBlobs([one.url], [wrap], { need: 1 });
    const forger = fixtureRelay({
      onMessage(ws, message) {
        if (message[0] !== "REQ") return;
        ws.send(["EVENT", message[1], { ...wrap, content: `${wrap.content.slice(0, -4)}AAAA` }]);
        ws.send(["EOSE", message[1]]);
      },
    });
    const silent = fixtureRelay({});
    try {
      const started = Date.now();
      expect((await fetchWrap([forger.url], wrap.id, getPublicKey(rcpt)))?.id).toBeUndefined();
      expect((await fetchWrap([silent.url, forger.url, one.url], wrap.id, getPublicKey(rcpt), { timeoutMs: 5000 }))?.id).toBe(wrap.id);
      expect(Date.now() - started).toBeLessThan(2000);
    } finally {
      await Promise.all([forger.stop(), silent.stop()]);
    }
  });
});
