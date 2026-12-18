/**
 * A relay that keeps more for a key than one answer carries: its filters ask for a `limit`, a
 * full answer is read again one key at a time in pages, and a key is read only once nothing of it
 * was cut. Against a scripted relay (helpers.ts `fixtureRelay`) that keeps events and answers as
 * strfry and ditto do: newest first, at most `limit`, and its own default when a filter names none.
 * Everything runs on 127.0.0.1.
 */
import { describe, expect, test } from "bun:test";
import { finalizeEvent, generateSecretKey, type NostrEvent } from "nostr-tools/pure";
import { newChatKey, nostrTransport, wrapEnvelope, type Envelope, type Hex, type RelayRead } from "../src/index.ts";
import { fixtureRelay, HAND, until } from "./helpers.ts";

/** A note from a fresh chat key to `to`, wrapped: its wrap's `created_at` is random within two days back. */
function note(to: Hex, text: string): NostrEvent {
  const key = newChatKey();
  const envelope: Envelope = { v: 1, kind: "note", hand: { ...HAND }, text, replyTo: key.pub };
  return wrapEnvelope(to, envelope, key.secret).wrap;
}

/** A relay that keeps `stored` and answers each filter with its newest matching events, `cap` at most. */
function keepingRelay(stored: NostrEvent[], cap: number) {
  return fixtureRelay({
    onMessage(ws, m) {
      if (m[0] !== "REQ") return;
      const id = m[1] as string;
      const sent = new Set<string>();
      for (const filter of m.slice(2) as { "#p"?: string[]; since?: number; until?: number; limit?: number; ids?: string[] }[]) {
        if (filter.ids) continue;
        const found = stored
          .filter((event) => event.tags.some((tag) => tag[0] === "p" && filter["#p"]?.includes(tag[1]!)))
          .filter((event) => (filter.since === undefined || event.created_at >= filter.since) && (filter.until === undefined || event.created_at <= filter.until))
          .sort((a, b) => b.created_at - a.created_at)
          .slice(0, Math.min(filter.limit ?? cap, cap));
        for (const event of found) {
          if (sent.has(event.id)) continue;
          sent.add(event.id);
          ws.send(["EVENT", id, event]);
        }
      }
      ws.send(["EOSE", id]);
    },
  });
}

/** Junk for `a` and, for `b`, an answer older than every piece of it: a relay's newest `cap` are all junk. */
function flooded(a: Hex, b: Hex, junk: number): { stored: NostrEvent[]; answer: NostrEvent } {
  const stored = Array.from({ length: junk }, (_, i) => note(a, `junk ${i}`));
  const oldest = Math.min(...stored.map((event) => event.created_at));
  let answer = note(b, "the answer");
  while (answer.created_at >= oldest) answer = note(b, "the answer");
  return { stored: [...stored, answer], answer };
}

const subIdOf = (m: unknown[]) => m[1] as string;

describe("an inbox flooded past what one answer carries", () => {
  test("junk to one key does not hide another key's answer, and each key is read only once its pages ran out", async () => {
    const a = newChatKey();
    const b = newChatKey();
    const { stored } = flooded(a.pub, b.pub, 12);
    const relay = keepingRelay(stored, 5);
    try {
      const t = nostrTransport([relay.url], { pageLimit: 5, maxPages: 10 });
      const heardA: string[] = [];
      const heardB: string[] = [];
      const readA: RelayRead[] = [];
      const readB: RelayRead[] = [];
      const stopA = t.listen(a.secret, (envelope) => heardA.push(envelope.text!), undefined, { onRelay: (read) => readA.push(read) });
      const stopB = t.listen(b.secret, (envelope) => heardB.push(envelope.text!), undefined, { onRelay: (read) => readB.push(read) });
      await until(() => readA.length > 0 && readB.length > 0, 5000, "both keys reported");
      expect(heardB).toEqual(["the answer"]);
      expect(readB).toEqual([{ url: relay.url, state: "read" }]);
      expect(readA).toEqual([{ url: relay.url, state: "read" }]);
      expect(heardA).toHaveLength(12);
      // The first request asks for a limit; the pages name one key each, and move back in time.
      const reqs = relay.received.filter((r) => r.message[0] === "REQ").map((r) => r.message);
      expect((reqs[0]![2] as { limit: number }).limit).toBe(5);
      const pages = reqs.slice(1).flatMap((m) => m.slice(2) as { "#p": string[]; until: number }[]);
      expect(pages.every((filter) => filter["#p"].length === 1 && typeof filter.until === "number")).toBe(true);
      // A page whose answer is in is closed.
      const closed = () => relay.received.filter((r) => r.message[0] === "CLOSE").map((r) => subIdOf(r.message));
      await until(() => closed().length === reqs.length - 1, 2000, "every page closed");
      expect(closed()).toEqual(reqs.slice(1).map(subIdOf));
      stopA();
      stopB();
    } finally {
      await relay.stop();
    }
  });

  test("a key with more than its pages can carry is reported cut, never read; the other key still is", async () => {
    const a = newChatKey();
    const b = newChatKey();
    const { stored } = flooded(a.pub, b.pub, 12);
    const relay = keepingRelay(stored, 5);
    try {
      const t = nostrTransport([relay.url], { pageLimit: 5, maxPages: 1 });
      const readA: RelayRead[] = [];
      const readB: RelayRead[] = [];
      const heardB: string[] = [];
      t.listen(a.secret, () => undefined, undefined, { onRelay: (read) => readA.push(read) });
      t.listen(b.secret, (envelope) => heardB.push(envelope.text!), undefined, { onRelay: (read) => readB.push(read) });
      await until(() => readA.length > 0 && readB.length > 0, 5000, "both keys reported");
      expect(readA).toEqual([{ url: relay.url, state: "failed", reason: expect.stringMatching(/^cut: /) }]);
      expect(readB).toEqual([{ url: relay.url, state: "read" }]);
      expect(heardB).toEqual(["the answer"]);
    } finally {
      await relay.stop();
    }
  });

  test("a page full of one second is cut, never read: wraps at the answer's own second do not hide it", async () => {
    const b = newChatKey();
    const answer = note(b.pub, "the answer");
    // Anyone who sees the answer on a relay can put wraps at its very second, which a relay sends before it.
    const junk = Array.from({ length: 5 }, (_, i) =>
      finalizeEvent({ kind: 1059, created_at: answer.created_at, tags: [["p", b.pub.slice(2)]], content: `junk ${i}` }, generateSecretKey()),
    );
    const relay = keepingRelay([...junk, answer], 5);
    try {
      const t = nostrTransport([relay.url], { pageLimit: 5, maxPages: 10 });
      const heard: string[] = [];
      const reads: RelayRead[] = [];
      t.listen(b.secret, (envelope) => heard.push(envelope.text!), undefined, { onRelay: (read) => reads.push(read) });
      await until(() => reads.length > 0, 5000, "read");
      expect(heard).toEqual([]);
      expect(reads).toEqual([{ url: relay.url, state: "failed", reason: expect.stringMatching(/^cut: /) }]);
    } finally {
      await relay.stop();
    }
  });

  test("an answer shorter than the limit is read at once, with no page", async () => {
    const a = newChatKey();
    const relay = keepingRelay([note(a.pub, "one"), note(a.pub, "two")], 5);
    try {
      const t = nostrTransport([relay.url], { pageLimit: 5 });
      const reads: RelayRead[] = [];
      t.listen(a.secret, () => undefined, undefined, { onRelay: (read) => reads.push(read) });
      await until(() => reads.length > 0, 5000, "read");
      expect(reads).toEqual([{ url: relay.url, state: "read" }]);
      expect(relay.received.filter((r) => r.message[0] === "REQ" && (r.message[2] as { limit?: number }).limit !== 0)).toHaveLength(1);
    } finally {
      await relay.stop();
    }
  });
});
