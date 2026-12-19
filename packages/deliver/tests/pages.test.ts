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
  // A wrap's time is random within two days. The answer is taken from the older of them, then each
  // piece of junk from what is newer, so either is found in a few tries whatever came before.
  const dayAgo = Math.floor(Date.now() / 1000) - 86_400;
  const when = (make: () => NostrEvent, fits: (at: number) => boolean): NostrEvent => {
    let event = make();
    while (!fits(event.created_at)) event = make();
    return event;
  };
  const answer = when(() => note(b, "the answer"), (at) => at < dayAgo);
  const stored = Array.from({ length: junk }, (_, i) => when(() => note(a, `junk ${i}`), (at) => at > answer.created_at));
  return { stored: [...stored, answer], answer };
}

const subIdOf = (m: unknown[]) => m[1] as string;

/** A wrap that opens to nothing, to these keys, at second `at`: junk anyone can publish. */
function junkAt(at: number, ...to: Hex[]): NostrEvent {
  return finalizeEvent({ kind: 1059, created_at: at, tags: to.map((key) => ["p", key.slice(2)]), content: `junk ${Math.random()}` }, generateSecretKey());
}

/**
 * A relay that keeps `stored`, answers each filter with its newest matching events (`cap` at most),
 * and sends at most `most` of them for a request it `cuts`, saying so in a NOTICE before its EOSE
 * as infra/relay does when an answer passes its bytes.
 */
function cuttingRelay(stored: NostrEvent[], cap: number, most: number, cuts: (filters: { until?: number }[]) => boolean) {
  return fixtureRelay({
    onMessage(ws, m) {
      if (m[0] !== "REQ") return;
      const id = m[1] as string;
      const filters = m.slice(2) as { "#p"?: string[]; until?: number; limit?: number; ids?: string[] }[];
      const found = new Map<string, NostrEvent>();
      for (const filter of filters) {
        if (filter.ids) continue;
        stored
          .filter((event) => event.tags.some((tag) => tag[0] === "p" && filter["#p"]?.includes(tag[1]!)))
          .filter((event) => filter.until === undefined || event.created_at <= filter.until)
          .sort((a, b) => b.created_at - a.created_at)
          .slice(0, Math.min(filter.limit ?? cap, cap))
          .forEach((event) => found.set(event.id, event));
      }
      const ordered = [...found.values()].sort((a, b) => b.created_at - a.created_at);
      const sent = cuts(filters) ? ordered.slice(0, most) : ordered;
      for (const event of sent) ws.send(["EVENT", id, event]);
      if (sent.length < ordered.length) ws.send(["NOTICE", `truncated: subscription ${id} got the newest ${sent.length} of ${ordered.length} stored events`]);
      ws.send(["EOSE", id]);
    },
  });
}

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

  test("a wrap to two keys of one page counts only for the filter that matched it: the other key's older answer is still read", async () => {
    const a = newChatKey();
    const b = newChatKey();
    const answer = note(b.pub, "the answer");
    const x = answer.created_at;
    // The first answer is A's newest five, so both keys are read again in pages from there. On the
    // first page B's filter gets its five newest, all junk after the answer, and A's filter gets a
    // wrap to A and B older than the answer: it came for A, and says nothing of how far B was read.
    const stored = [
      ...Array.from({ length: 5 }, (_, i) => junkAt(x + 100 + i, a.pub)),
      ...Array.from({ length: 5 }, (_, i) => junkAt(x + 1 + i, b.pub)),
      junkAt(x - 10, a.pub, b.pub),
      answer,
    ];
    const relay = keepingRelay(stored, 5);
    try {
      const t = nostrTransport([relay.url], { pageLimit: 5, maxPages: 10 });
      const heardB: string[] = [];
      const readA: RelayRead[] = [];
      const readB: RelayRead[] = [];
      t.listen(a.secret, () => undefined, undefined, { onRelay: (read) => readA.push(read) });
      t.listen(b.secret, (envelope) => heardB.push(envelope.text!), undefined, { onRelay: (read) => readB.push(read) });
      await until(() => readA.length > 0 && readB.length > 0, 5000, "both keys reported");
      // Both keys went into one page request.
      const pages = relay.received.filter((r) => r.message[0] === "REQ" && (r.message[2] as { until?: number }).until !== undefined);
      expect(pages[0]!.message.slice(2)).toHaveLength(2);
      expect(heardB).toEqual(["the answer"]);
      expect(readB).toEqual([{ url: relay.url, state: "read" }]);
      expect(readA).toEqual([{ url: relay.url, state: "read" }]);
    } finally {
      await relay.stop();
    }
  });

  test("a wrap to two keys outside one key's own window does not move that key's page: it is paged past it and read", async () => {
    const a = newChatKey();
    const b = newChatKey();
    const answer = note(b.pub, "the answer");
    const x = answer.created_at;
    // The first answer is A's newest five, from x+140. On the first page A's filter gets five more
    // of A's own, to x+136, and B's gets four wraps to A and B (x+90..x+93) and B's junk at x+60.
    // On the second page A's filter, from x+136, sends those four wraps again: they name B, but
    // are newer than B's own until (x+60), so B's page still reaches its answer and moves on.
    const stored = [
      ...Array.from({ length: 9 }, (_, i) => junkAt(x + 136 + i, a.pub)),
      ...Array.from({ length: 4 }, (_, i) => junkAt(x + 90 + i, a.pub, b.pub)),
      junkAt(x + 60, b.pub),
      answer,
    ];
    const relay = keepingRelay(stored, 5);
    try {
      const t = nostrTransport([relay.url], { pageLimit: 5, maxPages: 10 });
      const heardB: string[] = [];
      const readA: RelayRead[] = [];
      const readB: RelayRead[] = [];
      t.listen(a.secret, () => undefined, undefined, { onRelay: (read) => readA.push(read) });
      t.listen(b.secret, (envelope) => heardB.push(envelope.text!), undefined, { onRelay: (read) => readB.push(read) });
      await until(() => readA.length > 0 && readB.length > 0, 5000, "both keys reported");
      // The second page asked for both keys, with B's until below the shared wraps.
      const pages = relay.received.filter((r) => r.message[0] === "REQ" && (r.message[2] as { until?: number }).until !== undefined);
      const second = pages[1]!.message.slice(2) as { "#p": string[]; until: number }[];
      expect(second.find((filter) => filter["#p"][0] === b.pub.slice(2))?.until).toBe(x + 60);
      expect(second.find((filter) => filter["#p"][0] === a.pub.slice(2))?.until).toBe(x + 136);
      expect(heardB).toEqual(["the answer"]);
      expect(readB).toEqual([{ url: relay.url, state: "read" }]);
      expect(readA).toEqual([{ url: relay.url, state: "read" }]);
    } finally {
      await relay.stop();
    }
  });

  test("a relay that ignores until is not read as having sent nothing for the key: it is cut", async () => {
    const a = newChatKey();
    const answer = note(a.pub, "the answer");
    const stored = [...Array.from({ length: 8 }, (_, i) => junkAt(answer.created_at + 1 + i, a.pub)), answer];
    // It honours the limit and drops until, so every page is the same newest five junk.
    const relay = fixtureRelay({
      onMessage(ws, m) {
        if (m[0] !== "REQ") return;
        const id = m[1] as string;
        for (const filter of m.slice(2) as { ids?: string[]; limit?: number }[]) {
          if (filter.ids) continue;
          for (const event of [...stored].sort((x, y) => y.created_at - x.created_at).slice(0, filter.limit ?? 5)) ws.send(["EVENT", id, event]);
        }
        ws.send(["EOSE", id]);
      },
    });
    try {
      const t = nostrTransport([relay.url], { pageLimit: 5, maxPages: 10 });
      const heard: string[] = [];
      const reads: RelayRead[] = [];
      t.listen(a.secret, (envelope) => heard.push(envelope.text!), undefined, { onRelay: (read) => reads.push(read) });
      await until(() => reads.length > 0, 5000, "reported");
      expect(heard).toEqual([]);
      expect(reads).toEqual([{ url: relay.url, state: "failed", reason: expect.stringMatching(/^cut: /) }]);
    } finally {
      await relay.stop();
    }
  });

  test("a page the relay cut short in a NOTICE is not read: the key is paged on until its answer comes", async () => {
    const a = newChatKey();
    const answer = note(a.pub, "the answer");
    const stored = [...Array.from({ length: 11 }, (_, i) => junkAt(answer.created_at + 1 + i, a.pub)), answer];
    // The first answer is whole and full; every page is cut to three events.
    const relay = cuttingRelay(stored, 5, 3, (filters) => filters.some((filter) => filter.until !== undefined));
    try {
      const t = nostrTransport([relay.url], { pageLimit: 5, maxPages: 10 });
      const heard: string[] = [];
      const reads: RelayRead[] = [];
      t.listen(a.secret, (envelope) => heard.push(envelope.text!), undefined, { onRelay: (read) => reads.push(read) });
      await until(() => reads.length > 0, 5000, "read");
      expect(heard).toEqual(["the answer"]);
      expect(reads).toEqual([{ url: relay.url, state: "read" }]);
    } finally {
      await relay.stop();
    }
  });

  test("a first answer the relay cut short in a NOTICE is not read: the key is read in pages", async () => {
    const a = newChatKey();
    const answer = note(a.pub, "the answer");
    const stored = [...Array.from({ length: 6 }, (_, i) => junkAt(answer.created_at + 1 + i, a.pub)), answer];
    // Every answer is cut to three events, fewer than the limit.
    const relay = cuttingRelay(stored, 5, 3, () => true);
    try {
      const t = nostrTransport([relay.url], { pageLimit: 5, maxPages: 10 });
      const heard: string[] = [];
      const reads: RelayRead[] = [];
      t.listen(a.secret, (envelope) => heard.push(envelope.text!), undefined, { onRelay: (read) => reads.push(read) });
      await until(() => reads.length > 0, 5000, "read");
      expect(heard).toEqual(["the answer"]);
      expect(reads).toEqual([{ url: relay.url, state: "read" }]);
    } finally {
      await relay.stop();
    }
  });

  test("a NOTICE on a page that sent nothing is cut, never read", async () => {
    const a = newChatKey();
    const stored = Array.from({ length: 5 }, (_, i) => junkAt(Math.floor(Date.now() / 1000) - 100 + i, a.pub));
    // The first answer is whole and full; every page is cut to nothing.
    const relay = cuttingRelay(stored, 5, 0, (filters) => filters.some((filter) => filter.until !== undefined));
    try {
      const t = nostrTransport([relay.url], { pageLimit: 5, maxPages: 10 });
      const reads: RelayRead[] = [];
      t.listen(a.secret, () => undefined, undefined, { onRelay: (read) => reads.push(read) });
      await until(() => reads.length > 0, 5000, "reported");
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
