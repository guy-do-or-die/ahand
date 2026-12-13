import "fake-indexeddb/auto";

import { afterEach, describe, expect, test } from "bun:test";
import { bytesToHex, hexToBytes, type Hex } from "viem";

import {
  all,
  bookOf,
  closeDb,
  DB_NAME,
  DB_VERSION,
  configureDb,
  dropSeed,
  forHand,
  handKey,
  heardIn,
  keepLink,
  linkStamps,
  loadPrefs,
  lockSeed,
  lockedIntents,
  openSeed,
  outboxStore,
  put,
  putIfAbsent,
  reserveNumber,
  setPref,
  setRepeats,
  STORES,
  takeLink,
  vaultKey,
} from "../../src/store/db";

/**
 * The device store on fake-indexeddb under Bun. CryptoKey survives
 * fake-indexeddb's structured clone here (checked below by using the key read back), so the
 * locked copy is tested on the stored, non-extractable key itself, not on a key held in memory.
 */

let run = 0;
afterEach(() => closeDb());
function fresh(): string {
  const name = `ahand-test-${process.pid}-${++run}`;
  configureDb({ name });
  return name;
}

/** Every value in every store of the database, as raw structured-clone output. */
async function dump(name: string): Promise<unknown[]> {
  const db: IDBDatabase = await new Promise((resolve, reject) => {
    const request = indexedDB.open(name);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const values: unknown[] = [];
  for (const store of db.objectStoreNames) {
    const tx = db.transaction(store, "readonly");
    const request = tx.objectStore(store).getAll();
    values.push(...(await new Promise<unknown[]>((resolve) => (request.onsuccess = () => resolve(request.result)))));
  }
  db.close();
  return values;
}

/** The seed in each form a careless write could take: hex, base64url, decimal digits, raw bytes. */
function forms(seed: Hex): { text: string[]; bytes: Uint8Array } {
  const bytes = hexToBytes(seed);
  const b64url = Buffer.from(bytes).toString("base64url");
  return { text: [seed.slice(2).toLowerCase(), seed.slice(2).toUpperCase(), b64url, BigInt(seed).toString(10)], bytes };
}

function containsBytes(haystack: Uint8Array, needle: Uint8Array): boolean {
  outer: for (let i = 0; i + needle.length <= haystack.length; i++) {
    for (let j = 0; j < needle.length; j++) if (haystack[i + j] !== needle[j]) continue outer;
    return true;
  }
  return false;
}

/** Whether a stored value holds the seed in any form, walking typed arrays, buffers and objects. */
function holdsSeed(value: unknown, seed: Hex, seen = new Set<unknown>()): boolean {
  const { text, bytes } = forms(seed);
  if (typeof value === "string") return text.some((form) => value.toLowerCase().includes(form.toLowerCase()));
  if (typeof value === "bigint" || typeof value === "number") return text.includes(value.toString());
  if (!value || typeof value !== "object" || seen.has(value)) return false;
  seen.add(value);
  if (value instanceof ArrayBuffer) return containsBytes(new Uint8Array(value), bytes);
  if (ArrayBuffer.isView(value)) return containsBytes(new Uint8Array(value.buffer, value.byteOffset, value.byteLength), bytes);
  if (value instanceof CryptoKey) return false;
  return Object.values(value).some((inner) => holdsSeed(inner, seed, seen));
}

describe("store: the app's stores", () => {
  test("the database has exactly the stores it names", async () => {
    const name = fresh();
    await loadPrefs();
    const db: IDBDatabase = await new Promise((resolve) => {
      const request = indexedDB.open(name);
      request.onsuccess = () => resolve(request.result);
    });
    expect([...db.objectStoreNames].sort()).toEqual([...STORES].sort());
    db.close();
  });

  test("a database made by the first version gains the sends store when it opens", async () => {
    const name = fresh();
    closeDb();
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        const keyPaths: Record<string, string | undefined> = { books: "raiser", hands: "intent", inbox: "id", outbox: undefined, shaken: "id", prefs: undefined, vault: undefined, escrow: "intent" };
        for (const store of STORES.filter((s) => s !== "sends" && s !== "heard" && s !== "given")) db.createObjectStore(store, keyPaths[store] ? { keyPath: keyPaths[store] } : undefined);
      };
      request.onsuccess = () => {
        request.result.close();
        resolve();
      };
      request.onerror = () => reject(request.error);
    });
    configureDb({ name });
    expect(DB_VERSION).toBeGreaterThan(1);
    await put("sends", { id: "refund:31337:0xcore:1", intent: { kind: "tx", chainId: 31337, step: 0, of: 1 } });
    expect(await all("sends")).toHaveLength(1);
    expect(DB_NAME).toBe("ahand");
  });

  test("a database made by the second version gains the heard store when it opens, and keeps what it held", async () => {
    const name = fresh();
    closeDb();
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open(name, 2);
      request.onupgradeneeded = () => {
        const db = request.result;
        const keyPaths: Record<string, string | undefined> = { books: "raiser", hands: "intent", inbox: "id", outbox: undefined, shaken: "id", prefs: undefined, vault: undefined, escrow: "intent", sends: "id" };
        for (const store of STORES.filter((s) => s !== "heard" && s !== "given")) db.createObjectStore(store, keyPaths[store] ? { keyPath: keyPaths[store] } : undefined);
        request.transaction!.objectStore("inbox").put({ id: "0xgive", hand: "31337:0xcore:1", giveLink: "https://x/#g", firstSeen: 1 });
      };
      request.onsuccess = () => {
        request.result.close();
        resolve();
      };
      request.onerror = () => reject(request.error);
    });
    configureDb({ name });
    expect(await putIfAbsent("heard", { id: "t:m1", thread: "t", text: "From eight.", at: 10, pos: 10_500 })).toBe(true);
    expect(await putIfAbsent("heard", { id: "t:m1", thread: "t", text: "From eight.", at: 10, pos: 99_000 })).toBe(false);
    await putIfAbsent("heard", { id: "u:m1", thread: "u", text: "Another conversation.", at: 11, pos: 11_000 });
    expect(await heardIn("t")).toEqual([{ id: "t:m1", thread: "t", text: "From eight.", at: 10, pos: 10_500 }]);
    expect(await all("inbox")).toHaveLength(1);
  });

  test("a database made by the third version gains the given store when it opens, and keeps what it held", async () => {
    const name = fresh();
    closeDb();
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open(name, 3);
      request.onupgradeneeded = () => {
        const db = request.result;
        const keyPaths: Record<string, string | undefined> = { books: "raiser", hands: "intent", inbox: "id", outbox: undefined, shaken: "id", prefs: undefined, vault: undefined, escrow: "intent", sends: "id", heard: "id" };
        for (const store of STORES.filter((s) => s !== "given" && s !== "heard")) db.createObjectStore(store, keyPaths[store] ? { keyPath: keyPaths[store] } : undefined);
        db.createObjectStore("heard", { keyPath: "id" }).createIndex("thread", "thread");
        request.transaction!.objectStore("heard").put({ id: "t:m1", thread: "t", text: "From eight.", at: 10, pos: 10_500 });
      };
      request.onsuccess = () => {
        request.result.close();
        resolve();
      };
      request.onerror = () => reject(request.error);
    });
    configureDb({ name });
    const salt = `0x${"5a".repeat(32)}` as const;
    await put("given", { id: "g1", hand: { chainId: 31337, core: "0xcore", handId: "1" }, giveLink: "https://x/#g", words: "Ask for Rosa.", answerSalt: salt, at: 20 });
    expect(await all("given")).toEqual([{ id: "g1", hand: { chainId: 31337, core: "0xcore", handId: "1" }, giveLink: "https://x/#g", words: "Ask for Rosa.", answerSalt: salt, at: 20 }]);
    expect(await heardIn("t")).toHaveLength(1);
  });

  for (const [version, extra] of [[6, []], [7, ["links"]], [8, ["links", "watches"]]] as const) {
    test(`a database of version ${version}${extra.length ? `, with ${extra.join(" and ")},` : ""} gains every later store when it opens, and keeps what it held`, async () => {
      const name = fresh();
      closeDb();
      const held = { id: "chat:1", hand: { chainId: 31337, core: "0xcore", handId: "1" }, at: 30 };
      const link = { id: "5a".repeat(16), iv: new Uint8Array(12), ct: new Uint8Array(32), until: 1_900_000_000, tended: 40 };
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.open(name, version);
        request.onupgradeneeded = () => {
          const db = request.result;
          const keyPaths: Record<string, string> = { books: "raiser", hands: "intent", inbox: "id", shaken: "id", escrow: "intent", sends: "id", heard: "id", given: "id", held: "id" };
          for (const store of ["books", "hands", "inbox", "outbox", "shaken", "prefs", "vault", "escrow", "sends", "heard", "given", "held"]) {
            const made = db.createObjectStore(store, keyPaths[store] ? { keyPath: keyPaths[store] } : undefined);
            if (store === "hands") made.createIndex("raiser", "raiser");
            if (store === "hands" || store === "inbox" || store === "shaken") made.createIndex("hand", "hand");
            if (store === "heard") made.createIndex("thread", "thread");
          }
          for (const store of extra) db.createObjectStore(store, { keyPath: store === "watches" ? "pubkey" : "id" });
          const tx = request.transaction!;
          tx.objectStore("held").put(held);
          tx.objectStore("prefs").put("ru", "lang");
          if (extra.length) tx.objectStore("links").put(link);
        };
        request.onsuccess = () => {
          request.result.close();
          resolve();
        };
        request.onerror = () => reject(request.error);
      });
      configureDb({ name });
      const cursor = { id: "tips:31337:0xcore:1:0xplace", from: "10", to: "20", sum: "5000000" };
      await put("cursors", cursor);
      expect(await all("cursors")).toEqual([cursor]);
      expect(await all("held")).toEqual([held] as never);
      expect((await loadPrefs()).lang).toBe("ru");
      expect(await linkStamps()).toEqual(extra.length ? [{ id: link.id, until: link.until, tended: link.tended }] : []);
      const kept = await keepLink("[]", 1_900_000_000);
      expect(await takeLink(kept)).toBe("[]");
    });
  }

  test("prefs keep language, lens and theme", async () => {
    fresh();
    expect(await loadPrefs()).toEqual({});
    await setPref("lang", "ru");
    await setPref("lens", true);
    await setPref("theme", "dark");
    expect(await loadPrefs()).toEqual({ lang: "ru", lens: true, theme: "dark" });
    await setPref("theme", undefined);
    expect(await loadPrefs()).toEqual({ lang: "ru", lens: true });
  });

  test("records are found by their Hand", async () => {
    fresh();
    const hand = handKey(31337, "0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251", 7n);
    expect(hand).toBe("31337:0x62b211df8cee1b1b30e2bc0e265dd22238c78251:7");
    await put("shaken", { id: "a", hand, chainId: 31337, core: "0x62b211df8cee1b1b30e2bc0e265dd22238c78251", handId: "7", position: 1 });
    await put("shaken", { id: "b", hand: handKey(31337, "0x01", 8), chainId: 31337, core: "0x01", handId: "8", position: 0 });
    expect((await forHand("shaken", hand)).map((r) => r.id)).toEqual(["a"]);
  });

  test("the outbox view has the shape packages/deliver takes", async () => {
    fresh();
    const box = outboxStore<{ tries: number }>();
    await box.set("e1", { tries: 1 });
    await box.set("e2", { tries: 2 });
    expect(await box.get("e1")).toEqual({ tries: 1 });
    expect((await box.keys()).sort()).toEqual(["e1", "e2"]);
    await box.delete("e1");
    expect(await box.keys()).toEqual(["e2"]);
  });
});

describe("store: reserveNumber takes the next n in one transaction", () => {
  test("two concurrent calls return different numbers in one book", async () => {
    fresh();
    const raiser = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
    const [a, b] = await Promise.all([reserveNumber(raiser), reserveNumber(raiser)]);
    expect(a.book).toBe(b.book);
    expect(a.book).toMatch(/^0x[0-9a-f]{16}$/);
    expect(new Set([a.n, b.n])).toEqual(new Set([0, 1]));
  });

  test("twenty concurrent calls return twenty different numbers, and the next is 20", async () => {
    fresh();
    const raiser = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC";
    const taken = await Promise.all(Array.from({ length: 20 }, () => reserveNumber(raiser)));
    expect(new Set(taken.map((t) => t.n)).size).toBe(20);
    expect((await reserveNumber(raiser.toLowerCase())).n).toBe(20);
  });

  test("each raiser has its own book; the repeat verdict is kept beside it", async () => {
    fresh();
    const one = await reserveNumber("0x0000000000000000000000000000000000000001");
    const two = await reserveNumber("0x0000000000000000000000000000000000000002");
    expect(one.book).not.toBe(two.book);
    expect(one.n).toBe(0);
    expect(two.n).toBe(0);
    await setRepeats("0x0000000000000000000000000000000000000001", false);
    const book = await bookOf("0x0000000000000000000000000000000000000001");
    expect(book).toEqual({ raiser: "0x0000000000000000000000000000000000000001", book: one.book, next: 1, repeats: false });
  });
});

describe("store: the locked copy", () => {
  const seed = bytesToHex(new Uint8Array([0x5e, 0xed, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 0xff]));

  test("lockSeed then openSeed returns the seed; storage holds no form of it; dropSeed empties the store", async () => {
    const name = fresh();
    await lockSeed("intent-1", seed);
    expect(await lockedIntents()).toEqual(["intent-1"]);
    expect(await openSeed("intent-1")).toBe(seed);

    const stored = await dump(name);
    expect(stored.length).toBeGreaterThan(0);
    expect(stored.some((value) => holdsSeed(value, seed))).toBe(false);
    // The checker itself finds the seed when it is there.
    expect(holdsSeed({ x: [new Uint8Array([9, ...hexToBytes(seed), 9])] }, seed)).toBe(true);
    expect(holdsSeed(`prefix${seed.slice(2).toUpperCase()}`, seed)).toBe(true);
    expect(holdsSeed(BigInt(seed), seed)).toBe(true);

    await dropSeed("intent-1");
    expect(await lockedIntents()).toEqual([]);
    expect(await openSeed("intent-1")).toBeUndefined();
  });

  test("the vault key is a stored CryptoKey that cannot be exported", async () => {
    fresh();
    const key = await vaultKey();
    expect(key).toBeInstanceOf(CryptoKey);
    expect(key.extractable).toBe(false);
    expect(key.algorithm.name).toBe("AES-GCM");
    await expect(crypto.subtle.exportKey("raw", key)).rejects.toThrow();
    await expect(crypto.subtle.exportKey("jwk", key)).rejects.toThrow();
    // The same key comes back: the copy written before a reload opens after it.
    closeDb();
    const again = await vaultKey();
    const iv = new Uint8Array(12);
    const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new Uint8Array([1, 2, 3]));
    expect(new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv }, again, sealed))).toEqual(new Uint8Array([1, 2, 3]));
  });

  test("a copy opens only under its own intent and fails closed when altered", async () => {
    const name = fresh();
    await lockSeed("intent-a", seed);
    expect(await openSeed("intent-b")).toBeUndefined();
    // Move intent-a's record under intent-b: the bound intent no longer matches, so it does not open.
    const [record] = (await dump(name)).filter((v) => (v as { intent?: string }).intent === "intent-a") as { iv: Uint8Array; ciphertext: Uint8Array }[];
    closeDb();
    const db: IDBDatabase = await new Promise((resolve) => {
      const request = indexedDB.open(name);
      request.onsuccess = () => resolve(request.result);
    });
    const tx = db.transaction("escrow", "readwrite");
    tx.objectStore("escrow").put({ intent: "intent-b", iv: record!.iv, ciphertext: record!.ciphertext });
    await new Promise((resolve) => (tx.oncomplete = resolve));
    db.close();
    expect(await openSeed("intent-b")).toBeUndefined();
    expect(await openSeed("intent-a")).toBe(seed);
  });

  test("two copies of one seed never share their stored bytes (a fresh IV each time)", async () => {
    const name = fresh();
    await lockSeed("x", seed);
    await lockSeed("y", seed);
    const records = (await dump(name)).filter((v) => typeof (v as { intent?: unknown }).intent === "string") as { ciphertext: Uint8Array }[];
    expect(records).toHaveLength(2);
    expect(Buffer.from(records[0]!.ciphertext).equals(Buffer.from(records[1]!.ciphertext))).toBe(false);
  });

  test("lockSeed refuses something that is not hex bytes", async () => {
    fresh();
    await expect(lockSeed("z", "not hex" as Hex)).rejects.toThrow(TypeError);
  });
});
