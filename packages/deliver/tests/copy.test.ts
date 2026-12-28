import { afterAll, beforeAll, expect, test } from "bun:test";

import { copySecretOfCode, handCopyKeys, newCopyCode } from "../../sdk/src/keys.ts";
import { MAX_COPY_BYTES, newBlobSigner, openCopy, packCopies, publicKeyOf, readCopies, readWords, sealBlob, sealCopy, storeBlobs, tendBlobs } from "../src/index.ts";
import { freePort, spawnRelay, type RelayProcess } from "./helpers.ts";

const root = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as const;
let relays: RelayProcess[];
beforeAll(async () => {
  relays = await Promise.all([spawnRelay(freePort()), spawnRelay(freePort())]);
});
afterAll(() => Promise.all(relays.map((relay) => relay.stop())));
const urls = () => relays.map((relay) => relay.url);

test("a copy on one Hand is found among 250 and opened by its own keys alone", async () => {
  const secret = await copySecretOfCode(newCopyCode());
  const ring = await Promise.all(Array.from({ length: 250 }, (_, n) => handCopyKeys(secret, root(n + 1))));
  const events = [sealCopy(ring[7]!, [{ id: "a" }]), sealCopy(ring[211]!, [{ id: "b" }, { id: "c" }])];
  expect((await storeBlobs(urls(), events, { need: 2 })).ok).toBe(true);
  const read = await readCopies(urls(), ring, { toTheEnd: true });
  expect([...read.found.values()].flatMap((one) => one.records)).toEqual(expect.arrayContaining([{ id: "a" }, { id: "b" }, { id: "c" }]));
  expect([...read.held.values()].map((ids) => ids.size)).toEqual([2, 2]);
  expect(openCopy(ring[8]!, events[0])).toBeUndefined();
  const other = await copySecretOfCode(newCopyCode());
  expect((await readCopies(urls(), await Promise.all([8, 212].map((n) => handCopyKeys(other, root(n)))), {})).found.size).toBe(0);
});

test("a copy is told once, as the first relay brings it, while another says nothing", async () => {
  const silent = Bun.serve({ port: 0, fetch: (request, server) => (server.upgrade(request) ? undefined : new Response("", { status: 400 })), websocket: { message() {} } });
  try {
    const keys = await handCopyKeys(await copySecretOfCode(newCopyCode()), root(3));
    await storeBlobs(urls(), [sealCopy(keys, [{ id: "a" }])], { need: 2 });
    const told: { ids: unknown[]; at: number }[] = [];
    const began = Date.now();
    const read = await readCopies([...urls(), `ws://127.0.0.1:${silent.port}`], [keys], { toTheEnd: true, timeoutMs: 1500, onCopy: (copy) => told.push({ ids: copy.records.map((one) => (one as { id: string }).id), at: Date.now() - began }) });
    expect(told.map((one) => one.ids)).toEqual([["a"]]);
    expect(told[0]!.at).toBeLessThan(1000);
    expect(Date.now() - began).toBeGreaterThanOrEqual(1400);
    expect(read.held.size).toBe(2);
  } finally {
    await silent.stop(true);
  }
});

test("a relay that lost a copy is given the very same event back", async () => {
  const keys = await handCopyKeys(await copySecretOfCode(newCopyCode()), root(1));
  const event = sealCopy(keys, [{ id: "a" }]);
  await storeBlobs([urls()[0]!], [event], { need: 1 });
  const before = await readCopies(urls(), [keys], { toTheEnd: true });
  expect(before.held.get(urls()[1]!)?.size).toBe(0);
  await tendBlobs([urls()[1]!], [event]);
  expect((await readCopies(urls(), [keys], { known: new Set([event.id]) })).held.get(urls()[1]!)?.has(event.id)).toBe(true);
});

test("records go together while they fit, and one too large is named", () => {
  const some = Array.from({ length: 40 }, (_, n) => ({ id: `r${n}`, r: "x".repeat(900) }));
  const { groups, tooLarge } = packCopies([...some, { id: "big", r: "y".repeat(MAX_COPY_BYTES) }]);
  expect(groups.flat()).toEqual(some);
  expect(groups.length).toBeGreaterThan(1);
  expect(tooLarge.map((one) => one.id)).toEqual(["big"]);
});

/** A relay that answers every read with `events`, then the end, and takes nothing. */
function scripted(events: (filter: { limit?: number }) => unknown[], more?: (send: (message: unknown) => void, message: unknown[]) => boolean) {
  const server = Bun.serve({
    port: 0,
    fetch: (request, self) => (self.upgrade(request) ? undefined : new Response("", { status: 400 })),
    websocket: {
      message(ws, data) {
        const said = JSON.parse(String(data)) as unknown[];
        const send = (message: unknown) => void ws.send(JSON.stringify(message));
        if (more?.(send, said) || said[0] !== "REQ") return;
        for (const event of events(said[2] as { limit?: number })) send(["EVENT", said[1], event]);
        send(["EOSE", said[1]]);
      },
    },
  });
  return { url: `ws://127.0.0.1:${server.port}`, stop: () => server.stop(true) };
}

test("a relay that answers first with a spoilt event under a copy's id hides nothing the others hold", async () => {
  const keys = await handCopyKeys(await copySecretOfCode(newCopyCode()), root(4));
  const event = sealCopy(keys, [{ id: "a" }]);
  await storeBlobs(urls(), [event], { need: 2 });
  for (const spoilt of [{ ...event, content: "AAAA" }, { id: event.id, kind: event.kind }, { ...event, sig: "0".repeat(128) }]) {
    const hostile = scripted(() => [spoilt]);
    const slow = urls().map((url) => {
      // The honest relays answer later than the hostile one.
      const server = Bun.serve({ port: 0, fetch: (request, self) => (self.upgrade(request) ? undefined : new Response("", { status: 400 })), websocket: { message: (ws, data) => void setTimeout(() => { const up = new WebSocket(url); up.onopen = () => up.send(String(data)); up.onmessage = (m) => { ws.send(String(m.data)); if (String(m.data).startsWith('["EOSE"')) up.close(); }; }, 60) } });
      return { url: `ws://127.0.0.1:${server.port}`, stop: () => server.stop(true) };
    });
    try {
      const read = await readCopies([hostile.url, ...slow.map((one) => one.url)], [keys], { toTheEnd: true });
      expect([...read.found.keys()]).toEqual([event.id]);
      expect(slow.map((one) => read.held.get(one.url)?.size)).toEqual([1, 1]);
      expect(read.held.get(hostile.url)?.size).toBe(0);
    } finally {
      await Promise.all([hostile, ...slow].map((one) => one.stop()));
    }
  }
});

test("a relay that sends more than a page, or a new event for ever, has not answered, and ends in its time", async () => {
  const keys = await handCopyKeys(await copySecretOfCode(newCopyCode()), root(5));
  let n = 0;
  const junk = () => ({ id: (++n).toString(16).padStart(64, "0"), kind: 1059, created_at: 2_000_000_000 - n });
  const flood = scripted((filter) => Array.from({ length: (filter.limit ?? 0) + 50 }, junk));
  const drip = scripted(() => [], (send, said) => (said[0] === "REQ" ? (setTimeout(() => { send(["EVENT", said[1], junk()]); send(["EOSE", said[1]]); }, 200), true) : false));
  try {
    const began = Date.now();
    const read = await readCopies([flood.url, drip.url], [keys], { toTheEnd: true, wholeMs: 900 });
    expect(read.held.size).toBe(0);
    expect(Date.now() - began).toBeLessThan(2000);
  } finally {
    await Promise.all([flood.stop(), drip.stop()]);
  }
});

test("a relay that asks who reads is shown the keys the request names, each of them and no other", async () => {
  const secret = await copySecretOfCode(newCopyCode());
  const ring = await Promise.all([6, 7].map((n) => handCopyKeys(secret, root(n))));
  const shown: string[] = [];
  const event = sealCopy(ring[1]!, [{ id: "a" }]);
  const asks = scripted(() => [event], (send, said) => {
    if (said[0] === "AUTH") {
      const auth = said[1] as { id: string; pubkey: string };
      shown.push(auth.pubkey);
      send(["OK", auth.id, true, ""]);
      return true;
    }
    if (said[0] !== "REQ" || shown.length === 2) return false;
    send(["AUTH", "challenge"]);
    send(["CLOSED", said[1], "auth-required: who reads"]);
    return true;
  });
  try {
    expect((await readCopies([asks.url], ring)).found.size).toBe(1);
    expect(new Set(shown)).toEqual(new Set(ring.map((keys) => publicKeyOf(keys.rcpt).slice(2))));
  } finally {
    await asks.stop();
  }
});

test("a copy's end is counted from its back-dated time and does not say when it was made", async () => {
  const keys = await handCopyKeys(await copySecretOfCode(newCopyCode()), root(8));
  const ends = Array.from({ length: 12 }, () => sealCopy(keys, [{ id: "a" }], 1_900_000_000)).map((event) => ({ left: Number(event.tags.find((tag) => tag[0] === "expiration")![1]) - event.created_at, at: event.created_at }));
  expect(new Set(ends.map((one) => one.left))).toEqual(new Set([365 * 86_400]));
  expect(new Set(ends.map((one) => one.at)).size).toBeGreaterThan(1);
});

test("a word is found among others' under the same key, whoever sent them, and each relay that holds it is named", async () => {
  const keys = await handCopyKeys(await copySecretOfCode(newCopyCode()), root(8));
  const word = (text: string) => sealBlob({ sign: newBlobSigner(), ...keys }, text);
  const [mine, other] = [word("mine"), word("other")];
  await storeBlobs(urls(), [mine], { need: 2 });
  await storeBlobs([urls()[0]!], [other], { need: 1 });
  const read = await readWords(urls(), keys);
  expect(new Set(read.answered)).toEqual(new Set(urls()));
  expect(new Map(read.found.map((one) => [one.text, one.relays.length]))).toEqual(new Map([["mine", 2], ["other", 1]]));
  const early = await readWords(urls(), keys, { onAnswer: () => true });
  expect(early.answered).toHaveLength(1);
});

test("a place flooded under a word's key is told apart from one read to the end and from a silent relay", async () => {
  const keys = await handCopyKeys(await copySecretOfCode(newCopyCode()), root(9));
  const flood = Array.from({ length: 100 }, () => ({ ...sealCopy(keys, [{ id: "x" }]), created_at: 1_900_000_000 })).map((event, n) => ({ ...event, id: n.toString(16).padStart(64, "0") }));
  const relay = scripted(() => flood);
  try {
    expect(await readWords([relay.url], keys, { page: 100 })).toMatchObject({ answered: [], crowded: [relay.url] });
  } finally {
    await relay.stop();
  }
  // A page of one second that comes again and again, and one event too long to be a word.
  for (const events of [flood.slice(0, 25), [{ ...flood[0]!, content: "x".repeat(60_000) }]]) {
    const other = scripted(() => events);
    try {
      expect(await readWords([other.url], keys, { page: 25 })).toMatchObject({ answered: [], crowded: [other.url] });
    } finally {
      await other.stop();
    }
  }
  expect(await readWords(["ws://127.0.0.1:9"], keys)).toEqual({ found: [], answered: [], crowded: [] });
});
