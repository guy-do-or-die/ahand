import { afterEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fetchBlob, newBlobSigner, sealBlob, storeBlobs, tendBlobs } from "@ahand/deliver";
import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { bytesToHex } from "nostr-tools/utils";

import { MAX_LIFETIME, startShortRelay, type RunningShortRelay } from "../relay.ts";

const running: RunningShortRelay[] = [];
const start = (options: Partial<Parameters<typeof startShortRelay>[0]> = {}) => {
  const relay = startShortRelay({ port: 0, log: () => {}, ...options });
  running.push(relay);
  return relay;
};
afterEach(async () => {
  await Promise.all(running.splice(0).map((relay) => relay.stop()));
});

const rcptOf = () => `0x${bytesToHex(generateSecretKey())}` as const;
const record = (rcpt: `0x${string}`, text = "AAAAAAAAAAAAAAAAAAAAAA/7#BBBB", now?: number) => sealBlob({ sign: newBlobSigner(), rcpt }, text, now === undefined ? {} : { now });

/** Sends raw messages on one connection and collects what comes back until `done` says so. */
async function talk(url: string, messages: unknown[][], done: (got: unknown[][]) => boolean): Promise<unknown[][]> {
  const ws = new WebSocket(url);
  const got: unknown[][] = [];
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no answer: ${JSON.stringify(got)}`)), 3000);
    ws.onopen = () => messages.forEach((message) => ws.send(JSON.stringify(message)));
    ws.onmessage = (m) => {
      got.push(JSON.parse(String(m.data)));
      if (done(got)) {
        clearTimeout(timer);
        resolve();
      }
    };
  });
  ws.close();
  return got;
}
const oks = (n: number) => (got: unknown[][]) => got.filter((m) => m[0] === "OK").length >= n;

describe("the short-link relay", () => {
  it("keeps the first record sent to a key and refuses every other one sent there, by anyone", async () => {
    const relay = start();
    const rcpt = rcptOf();
    const first = record(rcpt);
    const other = record(rcpt, "AAAAAAAAAAAAAAAAAAAAAA/8#forged");
    const got = await talk(relay.url, [["EVENT", first], ["EVENT", first], ["EVENT", other]], oks(3));
    expect(got).toEqual([
      ["OK", first.id, true, ""],
      ["OK", first.id, true, "duplicate: already have this event"],
      ["OK", other.id, false, "blocked: this key already has its record"],
    ]);
    expect(await fetchBlob([relay.url], rcpt)).toBe("AAAAAAAAAAAAAAAAAAAAAA/7#BBBB");
    expect(relay.counts()).toMatchObject({ stored: 1, accepted: 1, taken: 1 });
  });

  it("serves only what is asked by id or by key, never a list of everything", async () => {
    const relay = start();
    const event = record(rcptOf());
    await talk(relay.url, [["EVENT", event]], oks(1));
    const listed = await talk(relay.url, [["REQ", "all", { kinds: [1059] }]], (got) => got.length >= 1);
    expect(listed[0]![0]).toBe("CLOSED");
    const byId = await talk(relay.url, [["REQ", "one", { ids: [event.id] }]], (got) => got.some((m) => m[0] === "EOSE"));
    expect(byId).toEqual([["EVENT", "one", event], ["EOSE", "one"]]);
  });

  it("takes short links' records only: one kind, one p tag, an end within 181 days, a time that is not far off", async () => {
    const relay = start();
    const now = Math.floor(Date.now() / 1000);
    const sk = generateSecretKey();
    const note = finalizeEvent({ kind: 1, created_at: now, tags: [], content: "hi" }, sk);
    const deletion = finalizeEvent({ kind: 5, created_at: now, tags: [["e", "00".repeat(32)]], content: "" }, sk);
    const twoPs = finalizeEvent({ kind: 1059, created_at: now, tags: [["p", getPublicKey(sk)], ["p", getPublicKey(generateSecretKey())], ["expiration", String(now + 60)]], content: "x" }, sk);
    const forever = finalizeEvent({ kind: 1059, created_at: now, tags: [["p", getPublicKey(sk)], ["expiration", String(now + MAX_LIFETIME + 60)]], content: "x" }, sk);
    const noEnd = finalizeEvent({ kind: 1059, created_at: now, tags: [["p", getPublicKey(sk)]], content: "x" }, sk);
    const old = record(rcptOf(), undefined, now - 4 * 24 * 3600);
    const forged = { ...record(rcptOf()), content: "changed" };
    const got = await talk(relay.url, [note, deletion, twoPs, forever, noEnd, old, forged].map((event) => ["EVENT", event]), oks(7));
    expect(got.map((m) => [m[2], String(m[3]).split(":")[0]])).toEqual([
      [false, "blocked"],
      [false, "blocked"],
      [false, "invalid"],
      [false, "invalid"],
      [false, "invalid"],
      [false, "invalid"],
      [false, "invalid"],
    ]);
    expect(relay.counts().stored).toBe(0);
  });

  it("limits how many records one address writes in a minute", async () => {
    const relay = start({ limits: { writesPerMinute: 3 } });
    const events = Array.from({ length: 5 }, () => record(rcptOf()));
    const got = await talk(relay.url, events.map((event) => ["EVENT", event]), oks(5));
    expect(got.map((m) => m[2])).toEqual([true, true, true, false, false]);
    expect(String(got[3]![3])).toStartWith("rate-limited");
  });

  it("keeps records on disk across a restart, and lets them go at their end", async () => {
    const dir = mkdtempSync(join(tmpdir(), "short-relay-"));
    try {
      let clock = Math.floor(Date.now() / 1000);
      const dbPath = join(dir, "short.db");
      const rcpt = rcptOf();
      const first = start({ dbPath, now: () => clock });
      await talk(first.url, [["EVENT", record(rcpt)]], oks(1));
      await first.stop();
      running.splice(running.indexOf(first), 1);
      const again = start({ dbPath, now: () => clock });
      expect(await fetchBlob([again.url], rcpt)).toBe("AAAAAAAAAAAAAAAAAAAAAA/7#BBBB");
      clock += MAX_LIFETIME;
      expect(await fetchBlob([again.url], rcpt, { timeoutMs: 1000 })).toBeUndefined();
      expect(again.sweep()).toBe(1);
      expect(again.counts().stored).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("works with the app's writer and reader: stored first, read back by id, given back when lost", async () => {
    const relay = start();
    const rcpt = rcptOf();
    const event = record(rcpt);
    const stored = await storeBlobs([relay.url], [event], { need: 1, first: [relay.url] });
    expect(stored.ok).toBe(true);
    expect(await tendBlobs([relay.url], [event])).toEqual({ held: [relay.url], restored: [] });
  });
});
