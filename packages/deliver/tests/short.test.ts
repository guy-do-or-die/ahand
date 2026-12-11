import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { bytesToHex } from "nostr-tools/utils";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";

import {
  BLOB_LIFETIME,
  blobFilter,
  fetchBlob,
  fetchBlobEvent,
  fetchWrap,
  newBlobAuthor,
  openBlob,
  sealBlob,
  storeBlobs,
  tendBlobs,
  type BlobReadKeys,
  type BlobWriteKeys,
  wrapEnvelope,
} from "../src/index.ts";
import { HAND, fixtureRelay, freePort, spawnRelay, type RelayProcess } from "./helpers.ts";

const pairOf = (): { write: BlobWriteKeys; read: BlobReadKeys } => {
  const { sign, author } = newBlobAuthor();
  const rcpt = `0x${bytesToHex(generateSecretKey())}` as const;
  return { write: { sign, rcpt }, read: { author: `0x${bytesToHex(author)}`, rcpt } };
};
const TEXT = "/8453/12?d=AAAA#BBBBBBBB";

describe("blob", () => {
  it("opens with its read keys only", () => {
    const pair = pairOf();
    const event = sealBlob(pair.write, TEXT);
    expect(event.kind).toBe(1059);
    expect(openBlob(pair.read, event)).toBe(TEXT);
    expect(openBlob(pairOf().read, event)).toBeUndefined();
    expect(openBlob({ author: pair.read.author, rcpt: pairOf().read.rcpt }, event)).toBeUndefined();
  });

  it("refuses forged events signed with another key even when an attacker holds full BlobReadKeys", () => {
    const pair = pairOf();
    const attacker = generateSecretKey();
    // Attacker knows author pubkey + rcpt secret (everything in the URL) and encrypts a hijacked route to rcpt
    const forged = sealBlob({ sign: `0x${bytesToHex(attacker)}`, rcpt: pair.read.rcpt }, "/8453/99#HIJACKED");
    expect(openBlob(pair.read, forged)).toBeUndefined();
    // Even spoofing event.pubkey without re-signing (invalid sig) or changing id fails verifyEvent
    expect(openBlob(pair.read, { ...forged, pubkey: pair.read.author.slice(2) })).toBeUndefined();
  });

  it("names its recipient, expires in 180 days, and is back-dated as a gift wrap", () => {
    const pair = pairOf();
    const now = 1_800_000_000;
    const event = sealBlob(pair.write, TEXT, { now });
    expect(BLOB_LIFETIME).toBe(180 * 24 * 60 * 60);
    expect(event.tags).toContainEqual(["p", getPublicKey(Buffer.from(pair.read.rcpt.slice(2), "hex"))]);
    expect(event.tags).toContainEqual(["expiration", String(now + BLOB_LIFETIME)]);
    expect(event.created_at).toBeLessThanOrEqual(now);
    expect(event.created_at).toBeGreaterThan(now - 2 * 24 * 3600 - 1);
    expect(blobFilter(pair.read)).toEqual({
      kinds: [1059],
      authors: [event.pubkey],
      "#p": [getPublicKey(Buffer.from(pair.read.rcpt.slice(2), "hex"))],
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
        const forged = { ...sealBlob(pairOf().write, "/#junk"), pubkey: (message[2] as { authors: string[] }).authors[0] };
        ws.send(["EVENT", message[1], forged]);
        ws.send(["EOSE", message[1]]);
      },
    });
    try {
      const started = Date.now();
      const text = await fetchBlob([`ws://127.0.0.1:${freePort()}`, silent.url, junk.url, one.url], pair.read, { timeoutMs: 5000 });
      expect(text).toBe(TEXT);
      expect(Date.now() - started).toBeLessThan(2000);
    } finally {
      await Promise.all([silent.stop(), junk.stop()]);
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
