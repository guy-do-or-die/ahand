import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { bytesToHex } from "nostr-tools/utils";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";

import { BLOB_LIFETIME, blobFilter, fetchBlob, openBlob, sealBlob, storeBlobs, type BlobKeys } from "../src/index.ts";
import { fixtureRelay, freePort, spawnRelay, type RelayProcess } from "./helpers.ts";

const keysOf = (): BlobKeys => ({ sign: `0x${bytesToHex(generateSecretKey())}`, rcpt: `0x${bytesToHex(generateSecretKey())}` });
const TEXT = "/8453/12?d=AAAA#BBBBBBBB";

describe("blob", () => {
  it("opens with its keys only", () => {
    const keys = keysOf();
    const event = sealBlob(keys, TEXT);
    expect(event.kind).toBe(1059);
    expect(openBlob(keys, event)).toBe(TEXT);
    expect(openBlob(keysOf(), event)).toBeUndefined();
    expect(openBlob({ sign: keys.sign, rcpt: keysOf().rcpt }, event)).toBeUndefined();
  });

  it("names its recipient, expires, and is back-dated as a gift wrap", () => {
    const keys = keysOf();
    const now = 1_800_000_000;
    const event = sealBlob(keys, TEXT, { now });
    expect(event.tags).toContainEqual(["p", getPublicKey(Buffer.from(keys.rcpt.slice(2), "hex"))]);
    expect(event.tags).toContainEqual(["expiration", String(now + BLOB_LIFETIME)]);
    expect(event.created_at).toBeLessThanOrEqual(now);
    expect(event.created_at).toBeGreaterThan(now - 2 * 24 * 3600 - 1);
    expect(blobFilter(keys)).toEqual({ kinds: [1059], authors: [event.pubkey], "#p": [getPublicKey(Buffer.from(keys.rcpt.slice(2), "hex"))] });
  });

  it("hides the length in a bucket", () => {
    const keys = keysOf();
    const a = sealBlob(keys, "/#" + "A".repeat(20));
    const b = sealBlob(keys, "/#" + "A".repeat(500));
    const c = sealBlob(keys, "/#" + "A".repeat(600));
    expect(a.content.length).toBe(b.content.length);
    expect(c.content.length).toBeGreaterThan(b.content.length);
    expect(() => sealBlob(keys, "/#" + "A".repeat(17_000))).toThrow();
    expect(() => sealBlob(keys, "/# with space")).toThrow();
  });

  it("refuses a tampered or forged copy", () => {
    const keys = keysOf();
    const event = sealBlob(keys, TEXT);
    expect(openBlob(keys, { ...event, content: event.content.slice(0, -4) + "AAAA" })).toBeUndefined();
    expect(openBlob(keys, { ...event, tags: [] })).toBeUndefined();
    expect(openBlob(keys, { ...event, sig: "00".repeat(64) })).toBeUndefined();
    expect(openBlob(keys, null)).toBeUndefined();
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
    const keys = keysOf();
    const stored = await storeBlobs([one.url, two.url], [sealBlob(keys, TEXT)]);
    expect(stored.ok).toBe(true);
    expect(stored.kept.sort()).toEqual([one.url, two.url].sort());
    expect(await fetchBlob([one.url], keys)).toBe(TEXT);
    expect(await fetchBlob([two.url], keys)).toBe(TEXT);
  });

  it("does not count a relay that answers OK and keeps nothing", async () => {
    const liar = fixtureRelay({
      onMessage(ws, message) {
        if (message[0] === "EVENT") ws.send(["OK", (message[1] as { id: string }).id, true, ""]);
        if (message[0] === "REQ") ws.send(["EOSE", message[1]]);
      },
    });
    try {
      const keys = keysOf();
      const stored = await storeBlobs([one.url, liar.url], [sealBlob(keys, TEXT)]);
      expect(stored.kept).toEqual([one.url]);
      expect(stored.ok).toBe(false);
      expect(stored.answers[0]!.every((answer) => answer.ok)).toBe(true);
    } finally {
      await liar.stop();
    }
  });

  it("stores two blobs as one: a relay counts only when it serves both", async () => {
    const keys = keysOf();
    const open = keysOf();
    const stored = await storeBlobs([one.url, two.url], [sealBlob(keys, TEXT), sealBlob(open, "/8453/12?d=AAAA".replace("#", ""))]);
    expect(stored.ok).toBe(true);
    expect(await fetchBlob([one.url, two.url], open)).toBe("/8453/12?d=AAAA");
  });

  it("is read past a dead relay, a silent one and junk under the same filter", async () => {
    const keys = keysOf();
    await storeBlobs([one.url], [sealBlob(keys, TEXT)], { need: 1 });
    const silent = fixtureRelay({});
    const junk = fixtureRelay({
      onMessage(ws, message) {
        if (message[0] !== "REQ") return;
        const forged = { ...sealBlob(keysOf(), "/#junk"), pubkey: (message[2] as { authors: string[] }).authors[0] };
        ws.send(["EVENT", message[1], forged]);
        ws.send(["EOSE", message[1]]);
      },
    });
    try {
      const started = Date.now();
      const text = await fetchBlob([`ws://127.0.0.1:${freePort()}`, silent.url, junk.url, one.url], keys, { timeoutMs: 5000 });
      expect(text).toBe(TEXT);
      expect(Date.now() - started).toBeLessThan(2000);
    } finally {
      await Promise.all([silent.stop(), junk.stop()]);
    }
  });

  it("says none once every relay has answered without it", async () => {
    const started = Date.now();
    expect(await fetchBlob([one.url, two.url], keysOf(), { timeoutMs: 5000 })).toBeUndefined();
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("gives up at its time limit when relays stay silent", async () => {
    const silent = fixtureRelay({});
    try {
      const started = Date.now();
      expect(await fetchBlob([silent.url], keysOf(), { timeoutMs: 300 })).toBeUndefined();
      expect(Date.now() - started).toBeLessThan(1500);
    } finally {
      await silent.stop();
    }
  });
});
