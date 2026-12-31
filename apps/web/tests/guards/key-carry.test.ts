import "fake-indexeddb/auto";

import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";

/**
 * An account's store key carried across a reload of the tab (store/key-carry.ts): two shares,
 * each alone a random string, one in `window.name` while the page is open and one in the tab's
 * session storage only once the page leaves; both erased on every load, whether used or not;
 * good for ten minutes; dropped when the account leaves and when another account turns out to
 * be in. Run in a happy-dom window, whose `window.name` and session storage stand in for the tab's.
 */

const SITE = "http://127.0.0.1:18313";
const ASKER = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";
const OTHER = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc";
const BY = `84532:0x62b211df8cee1b1b30e2bc0e265dd22238c78251:${ASKER}`;
const KEY = `0x${"a7".repeat(32)}` as const;
const SLOT = "ahand-key-carry"; // the key store/key-carry.ts writes under
const T0 = 1_800_000_000_000;
const realNow = Date.now;

let carry: typeof import("../../src/store/key-carry");
let db: typeof import("../../src/store/db");

beforeAll(async () => {
  GlobalRegistrator.register({ url: `${SITE}/` });
  db = await import("../../src/store/db");
  carry = await import("../../src/store/key-carry");
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

afterEach(() => {
  Date.now = realNow;
  carry.dropHeld();
  db.dropStoreKeysOf(ASKER);
  db.dropStoreKeysOf(OTHER);
  window.name = "";
  sessionStorage.clear();
});

const leave = () => window.dispatchEvent(new Event("pagehide"));
const hex = (text: string) => (text.match(/0x[0-9a-f]{64}/g) ?? []) as string[];

describe("carrying a store key across a reload", () => {
  test("while the page is open only one share exists, in window.name; the other is written as the page leaves; neither is the key", () => {
    Date.now = () => T0;
    carry.holdKey(BY, KEY);
    expect(window.name.startsWith("ahand-key:")).toBe(true);
    expect(sessionStorage.getItem(SLOT)).toBeNull();
    const [pad] = hex(window.name);
    expect(pad).toBeDefined();
    expect(pad).not.toBe(KEY);

    leave();
    const [share] = hex(sessionStorage.getItem(SLOT)!);
    expect(share).not.toBe(KEY);
    expect(share).not.toBe(pad);
    expect(sessionStorage.getItem(SLOT)).not.toContain(KEY.slice(2));
    expect(window.name).not.toContain(KEY.slice(2));
  });

  test("the next load takes the key out and erases both shares at once; taken twice, there is nothing", () => {
    Date.now = () => T0;
    carry.holdKey(BY, KEY);
    expect(window.name.toLowerCase()).not.toContain(ASKER.slice(2).toLowerCase());
    expect(window.name).not.toContain("84532");
    expect(window.name.toLowerCase()).not.toContain("62b2");
    leave();
    Date.now = () => T0 + 3_000;
    expect(carry.takeCarriedKeys()).toEqual([[BY, KEY]]);
    expect(window.name).toBe("");
    expect(sessionStorage.getItem(SLOT)).toBeNull();
    expect(carry.takeCarriedKeys()).toEqual([]);
  });

  test("older than ten minutes, with a share missing, or malformed: nothing is used and everything is erased", () => {
    Date.now = () => T0;
    carry.holdKey(BY, KEY);
    leave();
    Date.now = () => T0 + carry.KEY_CARRY_MS + 1;
    expect(carry.takeCarriedKeys()).toEqual([]);
    expect(window.name).toBe("");
    expect(sessionStorage.getItem(SLOT)).toBeNull();

    // A tab that got a copy of the session storage (opened from this one) has no window.name share.
    Date.now = () => T0;
    carry.dropHeld();
    carry.holdKey(BY, KEY);
    leave();
    window.name = "";
    expect(carry.takeCarriedKeys()).toEqual([]);
    expect(sessionStorage.getItem(SLOT)).toBeNull();

    for (const junk of [
      "{",
      "null",
      '{"at":"now","shares":{}}',
      `{"at":${T0},"shares":{"slot1":{"by":"${BY}","share":"0x12"}}}`,
      `{"at":${T0},"shares":{"slot1":{"by":"","share":"0x${"22".repeat(32)}"}}}`,
      `{"at":${T0},"shares":{"slot1":"not-an-object"}}`,
    ]) {
      window.name = `ahand-key:{"slot1":"0x${"11".repeat(32)}"}`;
      sessionStorage.setItem(SLOT, junk);
      expect(carry.takeCarriedKeys()).toEqual([]);
      expect(sessionStorage.getItem(SLOT)).toBeNull();
    }
  });

  test("a window.name something else set is left alone, and then nothing is carried", () => {
    window.name = "someone-elses-target";
    carry.holdKey(BY, KEY);
    expect(window.name).toBe("someone-elses-target");
    leave();
    expect(sessionStorage.getItem(SLOT)).toBeNull();
    expect(carry.takeCarriedKeys()).toEqual([]);
    expect(window.name).toBe("someone-elses-target");
  });

  test("the account leaves: nothing of its key is left to carry; back from the back-forward cache the written share is erased", () => {
    Date.now = () => T0;
    carry.holdKey(BY, KEY);
    carry.dropHeld(ASKER);
    expect(window.name).toBe("");
    leave();
    expect(sessionStorage.getItem(SLOT)).toBeNull();

    carry.holdKey(BY, KEY);
    leave();
    expect(sessionStorage.getItem(SLOT)).not.toBeNull();
    const back = new Event("pageshow");
    Object.defineProperty(back, "persisted", { value: true });
    window.dispatchEvent(back);
    expect(sessionStorage.getItem(SLOT)).toBeNull();
    expect(carry.heldKey(BY)).toBe(KEY);
  });

  test("a carried key opens the store at once, and is dropped when nobody, or another account, turns out to be in", async () => {
    db.configureDb({ name: `ahand-key-carry-${process.pid}` });
    const hand = db.handKey(84532, "0x62b211df8cee1b1b30e2bc0e265dd22238c78251", 7n);
    db.setStoreKey(BY, await db.importStoreKey(KEY));
    await db.put("hands", { intent: "raise-7", raiser: ASKER, chainId: 84532, core: "0x62b211df8cee1b1b30e2bc0e265dd22238c78251", book: "0x0123456789abcdef", n: 0, mode: "hidden", title: "Who knows a quiet flat?", hand, handId: "7" });
    db.dropStoreKeysOf(ASKER);
    expect((await db.get("hands", "raise-7"))?.title).toBe("");

    // A reload carried the key: the words are there before any confirmation.
    await carry.openCarried([[BY, KEY]]);
    expect((await db.get("hands", "raise-7"))?.title).toBe("Who knows a quiet flat?");
    expect(carry.heldKey(BY)).toBe(KEY);

    // The raiser is who came back in: the key stays.
    carry.keepStoreKeysOf(ASKER);
    expect((await db.get("hands", "raise-7"))?.title).toBe("Who knows a quiet flat?");

    // Another account came in instead: the key goes, from the store and from what would be carried.
    carry.keepStoreKeysOf(OTHER);
    expect((await db.get("hands", "raise-7"))?.title).toBe("");
    expect(carry.heldKey(BY)).toBeUndefined();
    expect(window.name).toBe("");

    await carry.openCarried([[BY, KEY]]);
    carry.keepStoreKeysOf(undefined);
    expect((await db.get("hands", "raise-7"))?.title).toBe("");
    db.closeDb();
  });

  test("keys carried behind the present one come with it in one moment: what an earlier key sealed is not locked in between", async () => {
    db.configureDb({ name: `ahand-key-carry-two-${process.pid}` });
    const hand = db.handKey(84532, "0x62b211df8cee1b1b30e2bc0e265dd22238c78251", 8n);
    db.setStoreKey(BY, await db.importStoreKey(KEY));
    await db.put("hands", { intent: "raise-8", raiser: ASKER, chainId: 84532, core: "0x62b211df8cee1b1b30e2bc0e265dd22238c78251", book: "0x0123456789abcdef", n: 0, mode: "hidden", title: "Who knows a quiet flat?", hand, handId: "8" });
    db.dropStoreKeysOf(ASKER);
    const told: [string, Promise<string | undefined>][] = [];
    const off = db.onStoreKeys((change) => told.push([change, db.get("hands", "raise-8").then((one) => one?.title)]));
    await carry.openCarried([[BY, `0x${"b8".repeat(32)}${KEY.slice(2)}`]]);
    off();
    expect(await Promise.all(told.map(async ([change, title]) => [change, await title]))).toEqual([["first", "Who knows a quiet flat?"]]);
    db.closeDb();
  });
});
