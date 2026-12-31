/**
 * What a person's devices keep on the relays (store/copies.ts): a copy the relays did not take goes
 * again, a silent relay holds nothing back, and "nothing there" is said only when it is known.
 */
import { afterAll, afterEach, expect, test } from "bun:test";
import { copySecretOfCode, describeHand, earlierStoreKeyOf, storeKeyOf, inboxSecretOf, newCopyCode, replyAddressOf, replySecretOf, rootKeyOf } from "@ahand/sdk";
import { publicKeyOf, sealCopy } from "@ahand/deliver";
import { zeroAddress, zeroHash, type Hex } from "viem";

import { CHAIN, CORE, until } from "./relay-fixture";
import { configureDb, copiesOf, earlierKept, get, handKey, keepEarlier, put, setStoreKey, dropStoreKeysOf, importStoreKey, ownerKey, setPref, type HandRecord } from "../../src/store/db";

import { cleanRaised } from "../../src/store/clean";

const { config } = (await import("../../src/config/index.ts")) as unknown as { config: { relays: string[] } };
const { isRaised, ringOf, setSync, shelfSettled, syncShelf } = await import("../../src/store/copies");
const here = config.relays;
afterAll(() => void (config.relays = here));

type Mood = "ok" | "refuse" | "forget" | "silent" | "gone";
interface Moody {
  url: string;
  mood: Mood;
  events: Map<string, { id: string; pubkey: string }>;
  /** An event it refuses whatever its mood. */
  never?: string;
  /** Answers a request this much later (milliseconds). */
  slow?: number;
  /** How many messages it got. */
  said: number;
}
const servers: { stop(now: boolean): unknown }[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) await server.stop(true);
});
/** A relay in memory: it may refuse what it is given, say OK and keep nothing, say nothing at all, or close the door. */
function moody(mood: Mood = "ok"): Moody {
  const events: Moody["events"] = new Map();
  const server = Bun.serve({
    port: 0,
    fetch: (request, self) => (self.upgrade(request) ? undefined : new Response("", { status: 400 })),
    websocket: {
      message(ws, data) {
        relay.said++;
        if (relay.mood === "gone") return ws.close();
        if (relay.mood === "silent") return;
        const [kind, a, filter] = JSON.parse(String(data));
        const send = (message: unknown) => void (relay.slow && kind === "REQ" ? setTimeout(() => ws.send(JSON.stringify(message)), relay.slow) : ws.send(JSON.stringify(message)));
        if (kind === "EVENT") {
          const refused = relay.mood === "refuse" || a.id === relay.never;
          if (relay.mood === "ok" && !refused) events.set(a.id, a);
          send(["OK", a.id, !refused, ""]);
        } else if (kind === "REQ") {
          for (const event of events.values()) if (filter.ids ? filter.ids.includes(event.id) : filter.authors.includes(event.pubkey)) send(["EVENT", a, event]);
          send(["EOSE", a]);
        }
      },
    },
  });
  servers.push(server);
  const relay: Moody = { url: `ws://127.0.0.1:${server.port}`, mood, events, said: 0 };
  return relay;
}

let made = 0;
/** One device's shelf over a store of its own; `secret` is what the person's devices share. */
async function shelf(secret: Hex, over: Partial<{ by: string; heavy: boolean; write(one: { id: string }): Promise<boolean> }> = {}) {
  configureDb({ name: `copies-${process.pid}-${++made}` });
  const own: { id: string; k: string; r: unknown; at: string }[] = [];
  const got: string[] = [];
  const at = `0x${"0".repeat(39)}1`;
  const ring = await ringOf(secret, [{ rootKey: at as Hex }]);
  return {
    own: (id: string) => void own.push({ id, k: "test", r: over.heavy ? { id, x: "x".repeat(11_000) } : { id }, at }),
    got,
    by: over.by ?? `shelf-${made}`,
    ring: async () => ring,
    mine: async () => own,
    idOf: (one: { r: unknown }) => (one.r as { id?: string } | undefined)?.id,
    write: async (one: { id: string }) => (over.write ? over.write(one) : got.push(one.id) > 0),
  };
}

for (const mood of ["refuse", "forget", "gone"] as const) {
  test(`a copy the relays did not keep (${mood}) is given again on the next round`, async () => {
    const relays = [moody(mood), moody(mood)];
    config.relays = relays.map((one) => one.url);
    const a = await shelf(await copySecretOfCode(newCopyCode()));
    a.own("one");
    await syncShelf(a);
    expect((await copiesOf(a.by)).map((copy) => [copy.ids, copy.stored])).toEqual([[["one"], undefined]]);
    for (const relay of relays) relay.mood = "ok";
    await syncShelf(a);
    expect(relays.map((relay) => relay.events.size)).toEqual([1, 1]);
    expect((await copiesOf(a.by)).map((copy) => copy.stored)).toEqual([true]);
  }, 30_000);
}

test("a relay that says nothing holds back neither what is new nor what is written while it is waited for", async () => {
  const relays = [moody(), moody(), moody("silent")];
  config.relays = relays.map((one) => one.url);
  const a = await shelf(await copySecretOfCode(newCopyCode()));
  a.own("one");
  const began = performance.now();
  const round = syncShelf(a);
  await until(() => relays[0]!.events.size === 1, 2_000, "the first copy");
  a.own("two");
  void syncShelf(a);
  await until(() => relays[0]!.events.size === 2 && relays[1]!.events.size === 2, 2_000, "the second copy");
  expect(performance.now() - began).toBeLessThan(4_000);
  await round;
}, 40_000);

test("nothing is claimed of a shelf while more relays are silent than a stored copy may lie on", async () => {
  const relays = [moody("gone"), moody(), moody("gone")];
  config.relays = relays.map((one) => one.url);
  const a = await shelf(await copySecretOfCode(newCopyCode()));
  await syncShelf(a);
  expect(shelfSettled(a.by)).toBe("unread");
  relays[0]!.mood = "ok";
  await syncShelf(a);
  expect(shelfSettled(a.by)).toBe("read");
}, 40_000);

test("a record that could not be judged now is taken on a later round, and one passed over is tried again on the next visit", async () => {
  const relays = [moody(), moody()];
  config.relays = relays.map((one) => one.url);
  const secret = await copySecretOfCode(newCopyCode());
  const a = await shelf(secret);
  a.own("one");
  await syncShelf(a);
  let say: "behind" | "no" | "yes" = "behind";
  const taken: string[] = [];
  const b = await shelf(secret, {
    write: async (one) => {
      if (say === "behind") throw new Error("the node has no such Hand yet");
      return say === "yes" && taken.push(one.id) > 0;
    },
  });
  await syncShelf(b);
  expect(shelfSettled(b.by)).toBe("unread");
  expect(await copiesOf(b.by)).toEqual([]);
  say = "no";
  await syncShelf(b);
  expect((await copiesOf(b.by)).map((copy) => [copy.ids, copy.passed])).toEqual([[[], true]]);
  await setSync(false); // the shelves close, as when the account leaves
  await setSync(true);
  say = "yes";
  await syncShelf(b);
  expect(taken).toEqual(["one"]);
  expect((await copiesOf(b.by)).map((copy) => [copy.ids, copy.passed])).toEqual([[["one"], undefined]]);
}, 30_000);

const account = "0x1111111111111111111111111111111111111111" as const;
const master = `0x${"5".repeat(64)}` as Hex;

/** The pauses of the sync itself (half a minute and more), made short. */
async function withShortPauses(run: () => Promise<void>): Promise<void> {
  const real = globalThis.setTimeout;
  globalThis.setTimeout = ((job: () => void, ms?: number, ...rest: unknown[]) => real(job, ms !== undefined && ms >= 30_000 ? 150 : ms, ...(rest as []))) as typeof setTimeout;
  try {
    await run();
  } finally {
    globalThis.setTimeout = real;
  }
}

test("a shelf opened again while a round of the closed one still waits is read at once", async () => {
  const relays = [moody("silent"), moody("silent")];
  config.relays = relays.map((one) => one.url);
  const secret = await copySecretOfCode(newCopyCode());
  const a = await shelf(secret);
  let open = true;
  void syncShelf(a, () => open);
  await Bun.sleep(100);
  open = false;
  for (const relay of relays) relay.mood = "ok";
  const again = await shelf(secret, { by: a.by });
  await Promise.race([syncShelf(again), Bun.sleep(1_500)]);
  expect(shelfSettled(a.by)).toBe("read");
});

test("what the relays did not keep is given again with nobody asking, and an event no relay takes holds back no other", () =>
  withShortPauses(async () => {
    const relays = [moody("refuse"), moody("refuse")];
    config.relays = relays.map((one) => one.url);
    const a = await shelf(await copySecretOfCode(newCopyCode()), { heavy: true });
    for (const id of ["one", "two", "three"]) a.own(id);
    await syncShelf(a);
    const events = await copiesOf(a.by);
    expect(events).toHaveLength(3);
    for (const relay of relays) [relay.mood, relay.never] = ["ok", events[0]!.id];
    await until(async () => (await copiesOf(a.by)).filter((copy) => copy.stored).length === 2, 5_000, "the two that can be kept");
    expect((await copiesOf(a.by)).find((copy) => copy.id === events[0]!.id)!.stored).toBeUndefined();
  }), 15_000);

test("sync turned off in another tab holds here: nothing more is given or asked", () =>
  withShortPauses(async () => {
    const relays = [moody("gone"), moody("gone")];
    config.relays = relays.map((one) => one.url);
    const a = await shelf(await copySecretOfCode(newCopyCode()));
    await syncShelf(a);
    expect(shelfSettled(a.by)).toBe("unread");
    await setPref("syncOff", true);
    for (const relay of relays) [relay.mood, relay.said] = ["ok", 0];
    a.own("after");
    await Bun.sleep(700);
    await syncShelf(a);
    expect(relays.map((relay) => relay.said)).toEqual([0, 0]);
  }), 15_000);

test("keys that show only as copies are read are asked for in the same round, whichever relay had the first", async () => {
  const relays = [moody(), moody()];
  config.relays = relays.map((one) => one.url);
  const secret = await copySecretOfCode(newCopyCode());
  relays[0]!.slow = 300; // the other one has answered to the end before the first key shows the second
  const turns = await Promise.all([1, 2, 3].map((n) => ringOf(secret, [{ rootKey: `0x${"0".repeat(39)}${n}` }])));
  for (const [n, ring] of turns.entries()) {
    const [keys] = [...ring.values()];
    const event = sealCopy(keys!, [{ id: `turn${n}`, k: "test", r: { id: `turn${n}` } }]);
    relays[n % 2]!.events.set(event.id, event); // each relay has what the other lacks
  }
  const b = await shelf(secret);
  await syncShelf({ ...b, grows: true, ring: async () => new Map(turns.slice(0, b.got.length + 1).flatMap((ring) => [...ring])) });
  expect(b.got).toEqual(["turn0", "turn1", "turn2"]);
}, 15_000);

test("a raised Hand's record is made anew from its fields, and one that is not whole is none", () => {
  const whole = { intent: "i", raiser: account, chainId: CHAIN, core: CORE, book: "0x0102030405060708", n: 0, mode: "hidden", title: "Words", handId: "7" };
  expect(cleanRaised({ ...whole, status: "asked", extra: 1 })).toEqual({ ...whole, hand: handKey(CHAIN, CORE, 7n), status: "up", came: true } as never);
  for (const wrong of [null, undefined, "x", { ...whole, core: undefined }, { ...whole, raiser: 5 }, { ...whole, handId: "0x7" }, { ...whole, n: "0" }, { ...whole, mode: "open" }, { ...whole, title: {} }, { ...whole, content: 1 }, { ...whole, inboxSecret: "0x1" }, { ...whole, seed: "0x1" }, { ...whole, turn: 0 }]) expect(cleanRaised(wrong)).toBeUndefined();
});

test("a node that knows no such Hand is behind, and its answer is no answer", async () => {
  const book = "0x0102030405060708" as Hex;
  const salt = `0x${"1".repeat(64)}` as Hex;
  const names = { inbox: publicKeyOf(await inboxSecretOf(master, book, 0)), reply: replyAddressOf(await replySecretOf(master, book, 0)) };
  const { dataHash } = describeHand({ mode: "hidden", title: "Who mends cameras", salt, ...names });
  const record = { intent: "i", raiser: account, chainId: CHAIN, core: CORE, book, n: 0, mode: "hidden", title: "Who mends cameras", salt, handId: "7" } as unknown as HandRecord;
  const at = { signed: { chainId: CHAIN, core: CORE, raiser: account }, session: { master, repeats: true } };
  const rootKey = await rootKeyOf(master, book, 0);
  expect(await isRaised(record, at, async () => ({ coreHand: { raiser: account, rootKey, dataHash } }))).toBe(true);
  expect(await isRaised({ ...record, title: "Other words" }, at, async () => ({ coreHand: { raiser: account, rootKey, dataHash } }))).toBe(false);
  expect(isRaised(record, at, async () => ({ coreHand: { raiser: zeroAddress, rootKey: zeroAddress, dataHash: zeroHash } }))).rejects.toThrow();
});

test("the secrets of a Hand that came from another device open with the account alone, and those of one raised here stay as they were", async () => {
  configureDb({ name: `copies-${process.pid}-${++made}` });
  const by = ownerKey(CHAIN, CORE, account);
  setStoreKey(by, await importStoreKey(master));
  const record = { raiser: account, chainId: CHAIN, core: CORE, hand: handKey(CHAIN, CORE, 7n), handId: "7", book: "0x01", n: 0, mode: "hidden", title: "Words", inboxSecret: `0x${"2".repeat(64)}`, replySecret: `0x${"3".repeat(64)}` } as unknown as HandRecord;
  await put("hands", { ...record, intent: "came", came: true });
  await put("hands", { ...record, intent: "own" });
  expect(await get("hands", "came")).toMatchObject({ inboxSecret: record.inboxSecret, replySecret: record.replySecret, title: "Words" });
  dropStoreKeysOf(account);
  const left = (await get("hands", "came"))!;
  expect([left.title, left.inboxSecret, left.replySecret]).toEqual(["", undefined, undefined]);
  expect(JSON.stringify(left)).not.toContain("2".repeat(64));
  expect((await get("hands", "own"))!.inboxSecret).toBe(record.inboxSecret);
});

test("the earlier masters kept on a device open with a key of their own, not with the one that opens its records", async () => {
  configureDb({ name: `copies-${process.pid}-${++made}` });
  const by = ownerKey(CHAIN, CORE, account);
  const [records, own] = await Promise.all([storeKeyOf(master).then(importStoreKey), earlierStoreKeyOf(master).then(importStoreKey)]);
  const earlier = { masters: { 0: `0x${"8".repeat(64)}`, 1: `0x${"9".repeat(64)}` } } as const;
  setStoreKey(by, records);
  await keepEarlier(by, 2, earlier, own);
  expect(await earlierKept(by, 2, records)).toBeUndefined();
  expect(await earlierKept(by, 1, own)).toBeUndefined();
  expect(await earlierKept(by, 2, own)).toEqual(earlier);
  dropStoreKeysOf(account);
});

test("whoever has an account's keys neither hides that they changed nor stops the change, and nothing of the account goes under them or is lost", () => {
  const run = Bun.spawnSync([process.execPath, "test", `${import.meta.dir}/keys-thief.case.tsx`], { cwd: `${import.meta.dir}/../..` });
  const said = `${run.stdout}${run.stderr}`;
  expect(said).toMatch(/^ 0 fail$/m);
  expect(run.exitCode, said).toBe(0);
}, 120_000);

test("a change of an account's keys cut short loses nothing, and nothing more goes under the earlier keys", () => {
  const run = Bun.spawnSync([process.execPath, "test", `${import.meta.dir}/keys-cut-short.case.tsx`], { cwd: `${import.meta.dir}/../..` });
  const said = `${run.stdout}${run.stderr}`;
  expect(said).toMatch(/^ 3 pass$/m);
  expect(run.exitCode, said).toBe(0);
}, 120_000);

test("the account's keys changed on one device: the others follow, and the earlier keys give nothing new", () => {
  const run = Bun.spawnSync([process.execPath, "test", `${import.meta.dir}/keys-change.case.tsx`], { cwd: `${import.meta.dir}/../..` });
  const said = `${run.stdout}${run.stderr}`;
  expect(said).toMatch(/^ 1 pass$/m);
  expect(run.exitCode, said).toBe(0);
}, 120_000);

test("the links an account made are known as its own on its other devices", () => {
  const run = Bun.spawnSync([process.execPath, "test", `${import.meta.dir}/own-passes.case.tsx`], { cwd: `${import.meta.dir}/../..` });
  const said = `${run.stdout}${run.stderr}`;
  expect(said).toMatch(/^ 2 pass$/m);
  expect(run.exitCode, said).toBe(0);
}, 120_000);
