import "fake-indexeddb/auto";

import { afterEach, expect, test } from "bun:test";

import { addSpareKey, closeDb, configureDb, deviceStoreKey, dropStoreKeysOf, handKey, heardIn, importStoreKey, ownerKey, put, setStoreKey } from "../../store/db";
import { hear, heardOf, keepHeard } from "./heard";

/** What a tab shows of a conversation while its account's keys come, change and leave. */

const CORE = "0x62b211df8cee1b1b30e2bc0e265dd22238c78251" as const;
const RAISER = "0x00000000000000000000000000000000000000a1" as const;
const by = ownerKey(31337, CORE, RAISER);
const line = (n: number) => ({ id: n.toString(16).padStart(64, "0"), text: `Part ${n}`, at: n, live: true });
const said = (thread: string) => heardOf(thread).map(({ text }) => text).sort();

async function raised(handId: bigint): Promise<string> {
  configureDb({ name: `ahand-heard-${process.pid}-${handId}` });
  setStoreKey(by, await deviceStoreKey(by));
  const hand = handKey(31337, CORE, handId);
  await put("hands", { intent: `i${handId}`, hand, chainId: 31337, core: CORE, raiser: RAISER, handId: handId.toString(), status: "up" } as never);
  return `${hand}|0x${"5e".repeat(32)}`;
}
const another = async (n: number) => addSpareKey(by, await importStoreKey(`0x${n.toString(16).padStart(64, "0")}`));

afterEach(() => {
  dropStoreKeysOf(RAISER);
  closeDb();
});

test("messages that come while another key of the account does are all shown", async () => {
  const thread = await raised(901n);
  await hear(thread, line(1), true);
  const writes = [2, 3, 4, 5].map((n) => hear(thread, line(n), true));
  await another(1);
  await Promise.all(writes);
  await Bun.sleep(50);
  expect(said(thread)).toEqual(["Part 1", "Part 2", "Part 3", "Part 4", "Part 5"]);
  expect(await heardIn(thread)).toHaveLength(5);
});

test("a message whose answer has not come yet is in this tab only: another key does not lose it, and it is written once the answer comes", async () => {
  const thread = await raised(902n);
  await hear(thread, line(1), false);
  await another(2);
  await Bun.sleep(50);
  expect(said(thread)).toEqual(["Part 1"]);
  await keepHeard(thread);
  expect(await heardIn(thread)).toHaveLength(1);
});

test("the account leaves: none of its messages stay in the tab, written or not", async () => {
  const thread = await raised(903n);
  await hear(thread, line(1), true);
  await hear(thread, line(2), false);
  dropStoreKeysOf(RAISER);
  await Bun.sleep(50);
  expect(said(thread)).toEqual([]);
});

test("the account leaves while the device is read for a message that just came: it is neither shown nor written", async () => {
  const thread = await raised(905n);
  let listening = true;
  const first = hear(thread, line(1), true, () => listening);
  listening = false;
  dropStoreKeysOf(RAISER);
  expect(await first).toBe(false);
  await Bun.sleep(50);
  expect(said(thread)).toEqual([]);
  expect(await heardIn(thread)).toEqual([]);
});

test("the account leaves while its messages are being read again: what was opened before that does not come back after it", async () => {
  const thread = await raised(904n);
  const key = await deviceStoreKey(by);
  for (let n = 1; n <= 40; n++) await hear(thread, line(n), true);
  for (let wait = 0; wait < 30; wait++) {
    await another(100 + wait);
    for (let n = 0; n < wait; n++) await new Promise<void>((resolve) => setImmediate(resolve));
    dropStoreKeysOf(RAISER);
    await Bun.sleep(20);
    expect(said(thread), `${wait} moments`).toEqual([]);
    setStoreKey(by, key);
    for (let n = 0; n < 400 && said(thread).length < 40; n++) await Bun.sleep(5);
    expect(said(thread)).toHaveLength(40);
  }
}, 30_000);
