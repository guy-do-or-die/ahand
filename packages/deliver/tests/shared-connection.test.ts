/**
 * One connection per relay for every key a transport listens on: against the stand relay (its own
 * process) and scripted relays (helpers.ts `fixtureRelay`). Everything runs on 127.0.0.1.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { verifyEvent, type NostrEvent } from "nostr-tools/pure";
import {
  CLOCK_MARGIN,
  MAX_KEYS_PER_SUBSCRIPTION,
  MAX_SUBSCRIPTIONS,
  newChatKey,
  nostrTransport,
  wrapEnvelope,
  type Envelope,
  type Hex,
  type RelayRead,
} from "../src/index.ts";
import { fixtureRelay, freePort, HAND, spawnRelay, until, type FixtureRelay, type FixtureSocket, type RelayProcess } from "./helpers.ts";

let stand: RelayProcess;
beforeAll(async () => {
  stand = await spawnRelay(freePort());
});
afterAll(async () => {
  await stand.stop();
});

const bare = (key: Hex) => key.slice(2).toLowerCase();
const subIdOf = (m: unknown[]) => m[1] as string;
const reqs = (relay: FixtureRelay) => relay.received.filter((r) => r.message[0] === "REQ" && (r.message[2] as { limit?: number }).limit !== 0);
const keysOf = (m: unknown[]) => (m[2] as { "#p": string[] })["#p"];

function note(to: Hex, text: string, at = Math.floor(Date.now() / 1000)) {
  const key = newChatKey();
  const envelope: Envelope = { v: 1, kind: "note", hand: { ...HAND }, text, replyTo: key.pub };
  return wrapEnvelope(to, envelope, key.secret, at);
}

/** A relay that answers every REQ with EOSE, and keeps nothing. */
const eoseRelay = () =>
  fixtureRelay({
    onMessage(ws, m) {
      if (m[0] === "REQ") ws.send(["EOSE", subIdOf(m)]);
    },
  });

describe("one connection per relay", () => {
  test("forty keys listened on at once: one connection, one request naming them all; each key hears only its own and is read on its own", async () => {
    const watched = eoseRelay();
    try {
      const keys = Array.from({ length: 40 }, () => newChatKey());
      const heard = keys.map(() => [] as string[]);
      const reads = keys.map(() => [] as RelayRead[]);
      const t = nostrTransport([stand.url, watched.url]);
      const stops = keys.map((k, i) =>
        t.listen(k.secret, (envelope) => heard[i]!.push(envelope.text!), undefined, { onRelay: (r) => reads[i]!.push(r) }),
      );
      await until(() => reads.every((r) => r.filter((x) => x.state === "read").length === 2), 5000, "every key read on both relays");
      expect(watched.connections).toHaveLength(1);
      expect(reqs(watched)).toHaveLength(1);
      expect(new Set(keysOf(reqs(watched)[0]!.message))).toEqual(new Set(keys.map((k) => bare(k.pub))));

      const sender = nostrTransport([stand.url]);
      await sender.send(keys[3]!.pub, { v: 1, kind: "note", hand: { ...HAND }, text: "to the fourth" });
      await sender.send(keys[30]!.pub, { v: 1, kind: "note", hand: { ...HAND }, text: "to the thirty-first" });
      await until(() => heard[3]!.length === 1 && heard[30]!.length === 1, 5000, "both notes");
      await Bun.sleep(100);
      expect(heard.flat()).toEqual(expect.arrayContaining(["to the fourth", "to the thirty-first"]));
      expect(heard.flat()).toHaveLength(2);
      expect(heard[3]).toEqual(["to the fourth"]);
      stops.forEach((stop) => stop());
    } finally {
      await watched.stop();
    }
  });

  test(`more than ${MAX_KEYS_PER_SUBSCRIPTION} keys at once: still one connection, ${MAX_KEYS_PER_SUBSCRIPTION} keys to a subscription`, async () => {
    const watched = eoseRelay();
    try {
      const keys = Array.from({ length: MAX_KEYS_PER_SUBSCRIPTION + 5 }, () => newChatKey());
      const read = new Set<number>();
      const t = nostrTransport([watched.url]);
      const stops = keys.map((k, i) => t.listen(k.secret, () => undefined, undefined, { onRelay: (r) => r.state === "read" && read.add(i) }));
      await until(() => read.size === keys.length, 5000, "every key read");
      expect(watched.connections).toHaveLength(1);
      expect(reqs(watched).map((r) => keysOf(r.message).length)).toEqual([MAX_KEYS_PER_SUBSCRIPTION, 5]);
      stops.forEach((stop) => stop());
    } finally {
      await watched.stop();
    }
  });

  test("a key that comes later gets a subscription of its own on the open connection; past the limit they are asked again together", async () => {
    const watched = eoseRelay();
    try {
      const t = nostrTransport([watched.url]);
      const first = newChatKey();
      const reads: RelayRead[][] = [];
      const listen = (secret: Hex) => {
        const mine: RelayRead[] = [];
        reads.push(mine);
        return t.listen(secret, () => undefined, undefined, { onRelay: (r) => mine.push(r) });
      };
      const stops = [listen(first.secret)];
      await until(() => reads[0]!.length === 1, 3000, "the first key read");
      const later = Array.from({ length: MAX_SUBSCRIPTIONS - 1 }, () => newChatKey());
      for (const k of later) {
        stops.push(listen(k.secret));
        await until(() => reads.at(-1)!.length === 1, 3000, "a later key read");
      }
      expect(watched.connections).toHaveLength(1);
      expect(reqs(watched)).toHaveLength(MAX_SUBSCRIPTIONS);
      expect(reqs(watched).every((r) => keysOf(r.message).length === 1)).toBe(true);
      expect(watched.received.filter((r) => r.message[0] === "CLOSE")).toHaveLength(0);

      // One more would pass the limit: every subscription is closed, and all keys asked again in one.
      const last = newChatKey();
      stops.push(listen(last.secret));
      await until(() => reads.at(-1)!.length === 1, 3000, "the last key read");
      expect(watched.connections).toHaveLength(1);
      expect(watched.received.filter((r) => r.message[0] === "CLOSE")).toHaveLength(MAX_SUBSCRIPTIONS);
      expect(keysOf(reqs(watched).at(-1)!.message)).toHaveLength(MAX_SUBSCRIPTIONS + 1);
      // A read that happened is not reported again.
      expect(reads.map((r) => r.length)).toEqual(reads.map(() => 1));
      stops.forEach((stop) => stop());
    } finally {
      await watched.stop();
    }
  });

  test("a listener that stops closes its subscription when no one else is in it; the last one closes the connection, and a new one connects again", async () => {
    const watched = eoseRelay();
    try {
      const t = nostrTransport([watched.url]);
      const reads: number[] = [0, 0, 0];
      const a = t.listen(newChatKey().secret, () => undefined, undefined, { onRelay: () => reads[0]!++ });
      await until(() => reads[0] === 1, 3000, "a read");
      const b = t.listen(newChatKey().secret, () => undefined, undefined, { onRelay: () => reads[1]!++ });
      await until(() => reads[1] === 1, 3000, "b read");
      b();
      await until(() => watched.received.some((r) => r.message[0] === "CLOSE"), 3000, "b's subscription closed");
      expect(subIdOf(watched.received.find((r) => r.message[0] === "CLOSE")!.message)).toBe(subIdOf(reqs(watched)[1]!.message));
      a();
      await Bun.sleep(200);
      expect(watched.connections).toHaveLength(1);
      const c = t.listen(newChatKey().secret, () => undefined, undefined, { onRelay: () => reads[2]!++ });
      await until(() => reads[2] === 1, 3000, "c read");
      expect(watched.connections).toHaveLength(2);
      c();
    } finally {
      await watched.stop();
    }
  });

  test("keys with and without `since` in one subscription: the relay is asked for everything, and each listener still drops what falls before its own floor", async () => {
    const now = Math.floor(Date.now() / 1000);
    const all = newChatKey();
    const recent = newChatKey();
    const old = now - CLOCK_MARGIN - 3600;
    const kept = fixtureRelay({
      onMessage(ws, m) {
        if (m[0] !== "REQ") return;
        ws.send(["EVENT", subIdOf(m), note(all.pub, "old, to the key that wants everything", old).wrap]);
        ws.send(["EVENT", subIdOf(m), note(recent.pub, "old, to the key that wants what is recent", old).wrap]);
        ws.send(["EOSE", subIdOf(m)]);
      },
    });
    try {
      const t = nostrTransport([kept.url]);
      const heard: string[] = [];
      const stops = [
        t.listen(all.secret, (e) => heard.push(e.text!)),
        t.listen(recent.secret, (e) => heard.push(e.text!), now),
      ];
      await until(() => heard.length >= 1, 3000, "the old note to the key that wants everything");
      await Bun.sleep(100);
      expect(heard).toEqual(["old, to the key that wants everything"]);
      expect(kept.received.filter((r) => r.message[0] === "REQ")).toHaveLength(1);
      expect((kept.received[0]!.message[2] as { since?: number }).since).toBeUndefined();
      stops.forEach((stop) => stop());
    } finally {
      await kept.stop();
    }
  });

  test("a connection that fails is reported failed for every key, and one reconnection reads them all again", async () => {
    let first = true;
    const flaky = fixtureRelay({
      onMessage(ws, m) {
        if (m[0] !== "REQ") return;
        if (first) {
          first = false;
          ws.send(["CLOSED", subIdOf(m), "error: shutting down"]);
          return;
        }
        ws.send(["EOSE", subIdOf(m)]);
      },
    });
    try {
      const t = nostrTransport([flaky.url]);
      const reads = [[], [], []] as RelayRead[][];
      const stops = reads.map((mine) => t.listen(newChatKey().secret, () => undefined, undefined, { onRelay: (r) => mine.push(r) }));
      await until(() => reads.every((r) => r.at(-1)?.state === "read"), 5000, "every key read after the reconnection");
      expect(reads.map((r) => r.map((x) => x.state))).toEqual(reads.map(() => ["failed", "read"]));
      expect(reads[0]![0]).toEqual({ url: flaky.url, state: "failed", reason: "error: shutting down" });
      expect(flaky.connections).toHaveLength(2);
      stops.forEach((stop) => stop());
    } finally {
      await flaky.stop();
    }
  });
});

describe("NIP-42 on a shared connection", () => {
  test("a relay that serves each key only to whoever authenticated as it: one AUTH per key on one connection, and every key reads", async () => {
    const keys = [newChatKey(), newChatKey(), newChatKey()];
    const authed: string[] = [];
    const relay = fixtureRelay({
      onOpen(ws) {
        ws.send(["AUTH", "challenge-xyz"]);
      },
      onMessage(ws: FixtureSocket, m) {
        const mine = (ws.data.keys ??= new Set<string>()) as Set<string>;
        if (m[0] === "REQ") {
          if (!keysOf(m).every((k) => mine.has(k))) {
            ws.send(["CLOSED", subIdOf(m), "auth-required: show who you are"]);
            return;
          }
          for (const k of keysOf(m)) ws.send(["EVENT", subIdOf(m), note(`0x${k}` as Hex, `for ${k.slice(0, 8)}`).wrap]);
          ws.send(["EOSE", subIdOf(m)]);
        } else if (m[0] === "AUTH") {
          const e = m[1] as NostrEvent;
          const ok = verifyEvent(e) && e.kind === 22242 && e.tags.some((t) => t[0] === "challenge" && t[1] === "challenge-xyz");
          if (ok) {
            mine.add(e.pubkey);
            authed.push(e.pubkey);
          }
          ws.send(["OK", e.id, ok, ok ? "" : "invalid: bad auth"]);
        }
      },
    });
    try {
      const t = nostrTransport([relay.url]);
      const heard: string[] = [];
      const reads: RelayRead[] = [];
      const stops = keys.map((k) => t.listen(k.secret, (e) => heard.push(e.text!), undefined, { onRelay: (r) => reads.push(r) }));
      await until(() => heard.length === 3, 5000, "a note for every key");
      expect(relay.connections).toHaveLength(1);
      expect(authed.sort()).toEqual(keys.map((k) => bare(k.pub)).sort());
      expect(reads.filter((r) => r.state === "read")).toHaveLength(3);
      stops.forEach((stop) => stop());
    } finally {
      await relay.stop();
    }
  });

  test("a relay that takes every key's AUTH and still refuses: failed with its reason, the connection closed and tried again", async () => {
    const keys = [newChatKey(), newChatKey()];
    const auths: number[] = [];
    const relay = fixtureRelay({
      onOpen(ws) {
        ws.send(["AUTH", "challenge-xyz"]);
      },
      onMessage(ws: FixtureSocket, m) {
        if (m[0] === "REQ") ws.send(["CLOSED", subIdOf(m), "auth-required: still no"]);
        else if (m[0] === "AUTH") {
          auths.push(relay.connections.length);
          ws.send(["OK", (m[1] as NostrEvent).id, true, ""]);
        }
      },
    });
    try {
      const reads: RelayRead[] = [];
      const t = nostrTransport([relay.url], { maxBackoffMs: 500 });
      const stops = keys.map((k) => t.listen(k.secret, () => undefined, undefined, { onRelay: (r) => reads.push(r) }));
      await until(() => relay.connections.length >= 2, 3000, "a second connection");
      expect(reads.slice(0, 2)).toEqual(keys.map(() => ({ url: relay.url, state: "failed", reason: "auth-required: still no" })));
      // One AUTH per key on the first connection, not one per refusal.
      expect(auths.filter((conn) => conn === 1)).toHaveLength(2);
      stops.forEach((stop) => stop());
    } finally {
      await relay.stop();
    }
  });
});
