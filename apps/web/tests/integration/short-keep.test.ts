import { afterEach, beforeEach, expect, test } from "bun:test";
import { IDBFactory } from "fake-indexeddb";
import { cardReader, seenShort, shortReader } from "@ahand/sdk";
import { fetchBlob } from "@ahand/deliver";

import { startRelay, type RunningRelay } from "../../../../infra/relay/relay";
import { makeShort, openShort } from "../../src/short";
import { TEND_EVERY, tendKept } from "../../src/short-keep";
import { closeDb, configureDb, deviceClock, linkStamps } from "../../src/store/db";
import { A, SITE } from "./relay-fixture";

/**
 * A short link kept past the relays that forget it (short-keep.ts): by the page that made it, by
 * its maker's device, and by whoever opens it. A relay that forgot is a fresh relay on its own.
 */

const LINK = A.split("#")[1]!;
const LONG = `${SITE}/31337/7?d=AAAA#${LINK}`;
const NOW = [0] as const;
const NEVER = [] as const;
let relays: RunningRelay[] = [];
let factory: IDBFactory;

const relay = (): RunningRelay => {
  const made = startRelay({ port: 0, log: () => {} });
  relays.push(made);
  return made;
};
const split = (address: string) => {
  const mark = address.indexOf("#");
  return { before: address.slice(0, mark), fragment: address.slice(mark + 1) };
};
const seenOf = (address: string) => {
  const { before, fragment } = split(address);
  return { before, seen: seenShort(before, fragment)! };
};
async function until(check: () => Promise<boolean> | boolean): Promise<void> {
  for (let tries = 0; tries < 100; tries++) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
  throw new Error("it did not happen in three seconds");
}
/** Whether a relay serves both the link's record and its card's. */
const whole = async (url: string, address: string) => {
  const { seen } = seenOf(address);
  const [full, card] = await Promise.all([fetchBlob([url], shortReader(seen.key), { timeoutMs: 500 }), fetchBlob([url], cardReader(seen.cardKey!), { timeoutMs: 500 })]);
  return full !== undefined && card !== undefined;
};

beforeEach(() => {
  factory = new IDBFactory();
  configureDb({ factory });
});
afterEach(async () => {
  closeDb();
  configureDb({});
  await Promise.all(relays.splice(0).map((each) => each.stop()));
});

test("the device that made a link keeps its records locked, and gives them to a relay that lost them, once a day", async () => {
  const first = [relay(), relay()];
  const short = (await makeShort(LONG, SITE, first.map((each) => each.url), { tend: NEVER }))!;
  await until(async () => (await linkStamps()).length === 1);
  const [stamp] = await linkStamps();
  expect(stamp!.until * 1000).toBeGreaterThan(deviceClock() + 179 * TEND_EVERY);

  // Made today: nothing is due, and no relay is asked.
  const lost = relay();
  expect(await tendKept([lost.url])).toBe(0);
  expect(lost.counts().stored).toBe(0);
  const tomorrow = deviceClock() + TEND_EVERY + 1;
  expect(await tendKept([first[0]!.url, lost.url], tomorrow)).toBe(1);
  expect(await whole(lost.url, short.link)).toBe(true);
  expect(first[0]!.counts().accepted).toBe(2); // it had them, so nothing was sent to it again
  expect(await tendKept([lost.url], tomorrow)).toBe(0);

  // After their end the records are dropped, and no relay is asked for them.
  expect(await tendKept([lost.url], (stamp!.until + 1) * 1000)).toBe(0);
  expect(await linkStamps()).toEqual([]);
});

test("nothing of the link can be read from what the device keeps", async () => {
  const short = (await makeShort(LONG, SITE, [relay().url], { tend: NEVER }))!;
  await until(async () => (await linkStamps()).length === 1);
  const { before, fragment } = split(short.link);
  const db: IDBDatabase = await new Promise((resolve) => {
    const request = factory.open("ahand");
    request.onsuccess = () => resolve(request.result);
  });
  const records: Record<string, unknown>[] = await new Promise((resolve) => {
    const request = db.transaction("links").objectStore("links").getAll();
    request.onsuccess = () => resolve(request.result);
  });
  db.close();
  expect(Object.keys(records[0]!).sort()).toEqual(["ct", "id", "iv", "tended", "until"]);
  const text = JSON.stringify(records, (_, value: unknown) => (value instanceof Uint8Array ? Buffer.from(value).toString("latin1") : value));
  const key = Buffer.from(seenOf(short.link).seen.key).toString("hex");
  for (const secret of [fragment, before.slice(SITE.length + 1), LINK, key, "pubkey", "expiration"]) expect(text).not.toContain(secret);
});

test("the page that made a link goes on until a relay that was away holds it too", async () => {
  // A port that is free now and has no relay yet.
  const away = startRelay({ port: 0, log: () => {} });
  const { port, url } = away;
  await away.stop();
  const short = (await makeShort(LONG, SITE, [relay().url, relay().url, url], { tend: [300, 300, 300] }))!;
  expect(short).toBeDefined();
  relays.push(startRelay({ port, log: () => {} }));
  expect(await whole(url, short.link)).toBe(false);
  await until(() => whole(url, short.link));
  await until(async () => (await linkStamps()).length === 1);
});

test("whoever opens a link gives it to the relays that had lost it, and their device keeps nothing about it", async () => {
  const held = relay();
  const short = (await makeShort(LONG, SITE, [held.url], { tend: NEVER }))!;
  await until(async () => (await linkStamps()).length === 1);

  configureDb({ factory: new IDBFactory() }); // another person's device
  const lost = relay();
  const { before, seen } = seenOf(short.link);
  const back = await openShort(seen, before, SITE, [held.url, lost.url], { tend: NOW });
  expect(`${back.before}#${back.fragment}`).toBe(LONG);
  await until(() => whole(lost.url, short.link));
  expect(await linkStamps()).toEqual([]);
  // Opened again in the same tab it is not seen to a second time.
  const other = relay();
  await openShort(seen, before, SITE, [held.url, other.url], { tend: NOW });
  await new Promise((resolve) => setTimeout(resolve, 200));
  expect(other.counts().accepted).toBe(0);
});
