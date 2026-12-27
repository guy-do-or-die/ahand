import { afterAll, beforeAll, expect, test } from "bun:test";

import { copySecretOfCode, handCopyKeys, newCopyCode } from "../../sdk/src/keys.ts";
import { MAX_COPY_BYTES, openCopy, packCopies, readCopies, sealCopy, storeBlobs, tendBlobs } from "../src/index.ts";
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
