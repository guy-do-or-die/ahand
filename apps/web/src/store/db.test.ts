import "fake-indexeddb/auto";

import { afterEach, describe, expect, test } from "bun:test";

import { all, closeDb, configureDb, get, markAccepted, markTipped, openDb, put, putIfAbsent, remove, type InboxRecord, type SendRecord } from "./db";

let run = 0;
afterEach(() => closeDb());
function fresh(): string {
  const name = `ahand-db-${process.pid}-${++run}`;
  configureDb({ name });
  return name;
}

const record = (firstSeen: number): InboxRecord => ({ id: "0xgive", hand: "31337:0xcore:1", giveLink: "https://x/#g", firstSeen });

test("a connection the browser dropped is opened again by the next call, and what was written is there", async () => {
  fresh();
  await put("inbox", record(1));
  const db = await openDb();
  // What a browser does when its storage process ends: the connection closes and says so.
  db.close();
  db.onclose?.call(db, new Event("close"));
  expect((await get("inbox", "0xgive"))?.firstSeen).toBe(1);
  // The old connection's word comes late: the new one stays.
  const now = await openDb();
  db.onclose?.call(db, new Event("close"));
  expect(await openDb()).toBe(now);
});

describe("putIfAbsent: write once", () => {
  test("the first write wins; a second with the same key is refused and changes nothing", async () => {
    fresh();
    expect(await putIfAbsent("inbox", record(1))).toBe(true);
    expect(await putIfAbsent("inbox", record(2))).toBe(false);
    expect((await get("inbox", "0xgive"))?.firstSeen).toBe(1);
    expect(await all("inbox")).toHaveLength(1);
  });

  test("two writes at once: exactly one is written", async () => {
    fresh();
    const answers = await Promise.all([putIfAbsent("inbox", record(1)), putIfAbsent("inbox", record(2))]);
    expect(answers.filter(Boolean)).toHaveLength(1);
    expect(await all("inbox")).toHaveLength(1);
  });
});

describe("sends: a money action on its way", () => {
  test("is kept by action and place, read back, and removed", async () => {
    fresh();
    const kept: SendRecord = {
      id: "fund:31337:0xcore:7",
      intent: { kind: "tx", chainId: 31337, step: 0, of: 1, from: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8", nonce: 4, fromBlock: 120, action: "fund", hash: "0x01" },
    };
    await put("sends", kept);
    expect(await get("sends", kept.id)).toEqual(kept);
    await remove("sends", kept.id);
    expect(await get("sends", kept.id)).toBeUndefined();
  });
});

describe("markAccepted: Core said yes once", () => {
  test("only the mark is written: what another writer put on the record meanwhile stays", async () => {
    fresh();
    await put("inbox", { ...record(1), words: "I know a quiet flat", replyTo: "0x01" });
    // Another writer adds to the record after a reader took its copy.
    await put("inbox", { ...record(1), words: "I know a quiet flat", replyTo: "0x01", routeKeys: ["0xa"] });
    await markAccepted("0xgive");
    expect(await get("inbox", "0xgive")).toEqual({ ...record(1), words: "I know a quiet flat", replyTo: "0x01", routeKeys: ["0xa"], accepted: true });
  });

  test("a record that is gone is not brought back", async () => {
    fresh();
    await markAccepted("0xgone");
    expect(await all("inbox")).toEqual([]);
  });
});

describe("markTipped: a tip that went through", () => {
  test("each transaction is kept once, and nothing else on the record changes", async () => {
    fresh();
    await put("inbox", { ...record(1), words: "I know a quiet flat", accepted: true });
    await markTipped("0xgive", "0xa1", 10_000_000n);
    await markTipped("0xgive", "0xa1", 10_000_000n);
    await markTipped("0xgive", "0xa2", 5n);
    expect(await get("inbox", "0xgive")).toEqual({ ...record(1), words: "I know a quiet flat", accepted: true, tipped: [{ tx: "0xa1", amount: "10000000" }, { tx: "0xa2", amount: "5" }] });
    await markTipped("0xgone", "0xa3", 5n);
    expect(await all("inbox")).toHaveLength(1);
  });
});
