import "fake-indexeddb/auto";

import { afterEach, describe, expect, test } from "bun:test";
import { storeKeyOf } from "@ahand/sdk";

import {
  all,
  closeDb,
  configureDb,
  deviceStoreKey,
  dropStoreKeysOf,
  forHand,
  get,
  handKey,
  heardIn,
  importStoreKey,
  outboxStore,
  ownerKey,
  put,
  putIfAbsent,
  sealKept,
  setStoreKey,
  takeDeviceStoreKey,
  type HandRecord,
  type HeardRecord,
  type InboxRecord,
  type WhyKept,
} from "../../src/store/db";

/**
 * What the device keeps for an account is ciphertext without that account: the raw database (as
 * the browser's own storage inspector shows it) holds none of the words, another account's key
 * opens nothing, a blob moved to another record does not open, and a record read without the key
 * goes back unchanged. Everything a giver's side keeps has no account and stays plain.
 */

const CHAIN = 31337;
const CORE = "0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251";
const ASKER = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const OTHER = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC";
const HAND = handKey(CHAIN, CORE, 7n);
const PEER = `0x${"ab".repeat(32)}`;
const BY = ownerKey(CHAIN, CORE, ASKER);
const WORDS = ["Who knows a quiet flat in Vake", "Two rooms, from June", "I know one near the park", "Is it free in June", "From the first of June", "pepper-salt"];

let run = 0;
let name = "";
afterEach(() => {
  dropStoreKeysOf(ASKER);
  dropStoreKeysOf(OTHER);
  closeDb();
});
function fresh(): void {
  name = `ahand-seal-${process.pid}-${++run}`;
  configureDb({ name });
}

const keyOf = (n: number) => importStoreKey(`0x${n.toString(16).padStart(2, "0").repeat(32)}` as `0x${string}`);
const hand = (): HandRecord => ({ intent: "raise-7", raiser: ASKER.toLowerCase(), chainId: CHAIN, core: CORE.toLowerCase(), book: "0x0123456789abcdef", n: 0, mode: "hidden", title: WORDS[0]!, content: WORDS[1]!, salt: `0x${Buffer.from(WORDS[5]!).toString("hex")}` as `0x${string}`, hand: HAND, handId: "7", status: "up" });
const answer = (): InboxRecord => ({ id: "0xgive", hand: HAND, giveLink: "https://x/#g", firstSeen: 1, words: WORDS[2]!, replyTo: PEER });
const heard = (thread: string): HeardRecord => ({ id: `${thread}:m1`, thread, text: WORDS[4]!, at: 10, pos: 10_500 });
const reply = (extra: Record<string, unknown> = {}) => ({ key: "entry-1", to: PEER, envelope: { v: 1, kind: "note", hand: { chainId: CHAIN, core: CORE, handId: "7" }, text: WORDS[3]!, replyTo: `0x${"cd".repeat(32)}` }, wrap: { id: "w" }, at: 5, relays: {}, acks: 0, of: 1, tries: 0, ...extra });

/** Every value in every store, as raw structured-clone output, flattened to one searchable text. */
async function rawText(): Promise<string> {
  const db: IDBDatabase = await new Promise((resolve, reject) => {
    const request = indexedDB.open(name);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const values: unknown[] = [];
  for (const store of db.objectStoreNames) {
    const request = db.transaction(store, "readonly").objectStore(store).getAll();
    values.push(...(await new Promise<unknown[]>((resolve) => (request.onsuccess = () => resolve(request.result)))));
  }
  db.close();
  const text = (value: unknown): string => {
    if (value instanceof Uint8Array) return Buffer.from(value).toString("latin1") + Buffer.from(value).toString("hex");
    if (Array.isArray(value)) return value.map(text).join(" ");
    if (value && typeof value === "object") return Object.entries(value).map(([k, v]) => `${k} ${text(v)}`).join(" ");
    return String(value);
  };
  return values.map(text).join(" ");
}

/** Writes a value straight into the raw database, past this module: what an earlier build left there. */
async function rawPut(store: string, value: unknown, key?: string): Promise<void> {
  const db: IDBDatabase = await new Promise((resolve, reject) => {
    const request = indexedDB.open(name);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const tx = db.transaction(store, "readwrite");
  if (key === undefined) tx.objectStore(store).put(value);
  else tx.objectStore(store).put(value, key);
  await new Promise((resolve) => (tx.oncomplete = resolve));
  db.close();
}

async function writeAll(): Promise<void> {
  await put("hands", hand());
  await put("inbox", answer());
  await putIfAbsent("heard", heard(`${HAND}|${PEER}`));
  await outboxStore().set("entry-1", reply());
}

describe("what the device keeps for an account", () => {
  test("is ciphertext in the raw database, and opens with the account's key", async () => {
    fresh();
    setStoreKey(BY, await keyOf(1));
    await writeAll();

    const raw = await rawText();
    for (const words of WORDS) expect(raw).not.toContain(words);
    expect(raw).not.toContain(Buffer.from(WORDS[5]!).toString("hex"));
    // The skeleton is there: which Hand, which answer, where to write, when.
    for (const kept of ["raise-7", HAND, "https://x/#g", PEER, "entry-1"]) expect(raw).toContain(kept);

    expect((await forHand("hands", HAND))[0]).toEqual(hand());
    expect(await get("inbox", "0xgive")).toEqual(answer());
    expect(await heardIn(`${HAND}|${PEER}`)).toEqual([heard(`${HAND}|${PEER}`)]);
    expect(await outboxStore().get("entry-1")).toEqual(reply());
  });

  test("without the key a record comes back with no words and its ciphertext, and goes back unchanged", async () => {
    fresh();
    setStoreKey(BY, await keyOf(1));
    await writeAll();
    dropStoreKeysOf(ASKER);

    const [locked] = await forHand("hands", HAND);
    expect(locked).toMatchObject({ intent: "raise-7", title: "", status: "up" });
    expect(locked!.content).toBeUndefined();
    expect(locked!.salt).toBeUndefined();
    expect(locked!.sealed?.by).toBe(BY);
    const lockedAnswer = (await get("inbox", "0xgive"))!;
    expect(lockedAnswer.words).toBeUndefined();
    expect(lockedAnswer).toMatchObject({ giveLink: "https://x/#g", replyTo: PEER, firstSeen: 1 });
    expect((await heardIn(`${HAND}|${PEER}`))[0]).toMatchObject({ text: "", at: 10, pos: 10_500 });
    const lockedReply = (await outboxStore<ReturnType<typeof reply> & { sealed?: unknown }>().get("entry-1"))!;
    expect(lockedReply.envelope.text).toBeUndefined();
    expect(lockedReply.wrap).toEqual({ id: "w" });

    // Whoever writes these back without the key (a status change, a retry's marks) loses nothing.
    await put("hands", { ...locked!, status: "dropped" });
    await put("inbox", { ...lockedAnswer, routeKeys: ["0xa"] });
    await outboxStore().set("entry-1", { ...lockedReply, acks: 1 });
    setStoreKey(BY, await keyOf(1));
    expect((await forHand("hands", HAND))[0]).toEqual({ ...hand(), status: "dropped" });
    expect(await get("inbox", "0xgive")).toEqual({ ...answer(), routeKeys: ["0xa"] });
    expect(await outboxStore().get("entry-1")).toEqual(reply({ acks: 1 }));
  });

  test("a write that finishes after the account left writes no words: sealed with the device's key, open when the account is back", async () => {
    fresh();
    setStoreKey(BY, await keyOf(1));
    await writeAll();
    // Writers that read while the account was in, and write when it has gone (a raise's receipt, an outbox retry, a queued answer).
    const opened = (await forHand("hands", HAND))[0]!;
    const openedAnswer = (await get("inbox", "0xgive"))!;
    const openedReply = (await outboxStore<ReturnType<typeof reply>>().get("entry-1"))!;
    dropStoreKeysOf(ASKER);
    await put("hands", { ...opened, status: "dropped" });
    await put("inbox", { ...openedAnswer, routeKeys: ["0xa"] });
    await outboxStore().set("entry-1", { ...openedReply, acks: 1 });
    await putIfAbsent("heard", { ...heard(`${HAND}|${PEER}`), id: `${HAND}|${PEER}:m2` });
    await put("inbox", { ...answer(), id: "0xnew", words: WORDS[4]! });

    const raw = await rawText();
    for (const words of WORDS) expect(raw).not.toContain(words);
    expect((await forHand("hands", HAND))[0]!.title).toBe("");

    // Back in: its derived key, and beside it the device's, which opens what was written meanwhile.
    setStoreKey(BY, await keyOf(1));
    expect(await takeDeviceStoreKey(BY)).toBe(true);
    expect((await forHand("hands", HAND))[0]).toEqual({ ...hand(), status: "dropped" });
    expect(await get("inbox", "0xgive")).toEqual({ ...answer(), routeKeys: ["0xa"] });
    expect((await get("inbox", "0xnew"))!.words).toBe(WORDS[4]!);
    expect(await outboxStore().get("entry-1")).toEqual(reply({ acks: 1 }));
    expect((await heardIn(`${HAND}|${PEER}`)).map((one) => one.text)).toEqual([WORDS[4]!, WORDS[4]!]);
  });

  test("words put beside ciphertext a tab could not open are not written, and the ciphertext stays as it was", async () => {
    fresh();
    setStoreKey(BY, await keyOf(1));
    await put("hands", hand());
    await put("inbox", { ...answer(), sent: [{ text: WORDS[3]!, at: 9 }] });
    await outboxStore().set("entry-1", reply());
    dropStoreKeysOf(ASKER);
    const locked = (await get("inbox", "0xgive"))!;
    expect(locked.sealed).toBeDefined();
    // A delivered copy of the same answer, its words filled in by a writer that did not see them.
    await put("inbox", { ...locked, words: "words that came again" });
    const lockedReply = (await outboxStore<ReturnType<typeof reply> & { sealed?: unknown }>().get("entry-1"))!;
    await outboxStore().set("entry-1", { ...lockedReply, envelope: { ...lockedReply.envelope, text: "another text" } });
    const raw = await rawText();
    expect(raw).not.toContain("words that came again");
    expect(raw).not.toContain("another text");

    setStoreKey(BY, await keyOf(1));
    expect(await get("inbox", "0xgive")).toEqual({ ...answer(), sent: [{ text: WORDS[3]!, at: 9 }] });
    expect(await outboxStore().get("entry-1")).toEqual(reply());
  });

  test("another account's key opens nothing, and a blob moved to another record does not open", async () => {
    fresh();
    setStoreKey(BY, await keyOf(1));
    await writeAll();
    dropStoreKeysOf(ASKER);
    setStoreKey(ownerKey(CHAIN, CORE, OTHER), await keyOf(1));
    expect((await get("inbox", "0xgive"))!.words).toBeUndefined();
    // The same account with another key (a wrong derivation) opens nothing either.
    setStoreKey(BY, await keyOf(2));
    expect((await get("inbox", "0xgive"))!.words).toBeUndefined();

    // The right key again; the answer's ciphertext is put on another record's place.
    setStoreKey(BY, await keyOf(1));
    const sealed = await new Promise<InboxRecord>((resolve) => {
      const request = indexedDB.open(name);
      request.onsuccess = () => {
        const read = request.result.transaction("inbox").objectStore("inbox").get("0xgive");
        read.onsuccess = () => {
          request.result.close();
          resolve(read.result as InboxRecord);
        };
      };
    });
    await put("inbox", { ...sealed, id: "0xother" });
    expect((await get("inbox", "0xother"))!.words).toBeUndefined();
    expect((await get("inbox", "0xgive"))!.words).toBe(WORDS[2]!);
  });

  test("a giver's side has no account: its conversation and its entries stay plain", async () => {
    fresh();
    setStoreKey(BY, await keyOf(1));
    await put("hands", hand());
    const chat = "ef".repeat(32);
    await putIfAbsent("heard", heard(chat));
    await outboxStore().set("give-1", { ...reply(), key: "give-1", chatKey: `0x${"11".repeat(32)}` });
    dropStoreKeysOf(ASKER);
    expect((await heardIn(chat))[0]!.text).toBe(WORDS[4]!);
    expect((await outboxStore<ReturnType<typeof reply>>().get("give-1"))!.envelope.text).toBe(WORDS[3]!);
  });

  test("what an earlier build kept in the clear is sealed once the account's key is here; a record changed meanwhile is left for the next time", async () => {
    fresh();
    await all("hands"); // the stores are made
    await rawPut("hands", hand());
    await rawPut("inbox", answer());
    await rawPut("heard", heard(`${HAND}|${PEER}`));
    await rawPut("outbox", reply(), "entry-1");
    await rawPut("inbox", { ...answer(), id: "0xlegacy", sent: [{ text: WORDS[3]!, at: 9 }] });
    expect(await rawText()).toContain(WORDS[0]!);

    setStoreKey(BY, await keyOf(1));
    await sealKept(BY);
    const raw = await rawText();
    for (const words of WORDS) expect(raw).not.toContain(words);
    expect((await forHand("hands", HAND))[0]).toEqual(hand());
    expect(await get("inbox", "0xlegacy")).toEqual({ ...answer(), id: "0xlegacy", sent: [{ text: WORDS[3]!, at: 9 }] });
    expect(await outboxStore().get("entry-1")).toEqual(reply());
    // Run again, it changes nothing.
    await sealKept(BY);
    expect(await all("heard")).toEqual([heard(`${HAND}|${PEER}`)]);
  });

  test("an account with no key to derive gets one this device keeps: the same on the next visit, another for another account", async () => {
    fresh();
    const first = await deviceStoreKey(BY);
    expect(first.extractable).toBe(false);
    setStoreKey(BY, first);
    await put("inbox", { ...answer(), hand: HAND });
    await put("hands", hand());
    await put("inbox", answer());
    dropStoreKeysOf(ASKER);
    setStoreKey(BY, await deviceStoreKey(BY));
    expect((await get("inbox", "0xgive"))!.words).toBe(WORDS[2]!);
    dropStoreKeysOf(ASKER);
    setStoreKey(BY, await deviceStoreKey(ownerKey(CHAIN, CORE, OTHER)));
    expect((await get("inbox", "0xgive"))!.words).toBeUndefined();
  });

  test("the store key is the account's: derived from its master by the SDK, 32 bytes for AES-256-GCM", async () => {
    fresh();
    const key = await importStoreKey(await storeKeyOf(`0x${"07".repeat(32)}`));
    expect(key.algorithm).toMatchObject({ name: "AES-GCM", length: 256 });
    expect(key.extractable).toBe(false);
  });

  test("the words of a 👎 put on a Hand the device raised are sealed for its raiser; a helper's, on a Hand it did not raise, stay as they were sent", async () => {
    fresh();
    setStoreKey(BY, await keyOf(1));
    await put("hands", hand());
    const event = { id: "e", pubkey: "p", created_at: 1, kind: 1059, tags: [], content: "sealed record", sig: "s" };
    const why = (id: string, at: string, text: string): WhyKept => ({ id, hand: at, role: "giver", from: ASKER.toLowerCase(), text, mode: "link", textHash: `0x${"12".repeat(32)}`, tx: `0x${"ab".repeat(32)}`, log: 2, event });
    const other = handKey(CHAIN, CORE, 8n);
    await put("whys", why("raised", HAND, "Thanked someone else after a day"));
    await put("whys", why("helped", other, "Never answered the reply"));
    const raw = await rawText();
    expect(raw).not.toContain("Thanked someone else after a day");
    expect(raw).toContain("Never answered the reply");
    expect((await forHand("whys", HAND))[0]).toEqual(why("raised", HAND, "Thanked someone else after a day"));

    // Without the key the record keeps its sealed event, all a resend needs, and gives no words.
    dropStoreKeysOf(ASKER);
    const [locked] = await forHand("whys", HAND);
    expect(locked).toMatchObject({ text: "", event });
    await put("whys", { ...locked!, stored: 5 });
    setStoreKey(BY, await keyOf(1));
    expect((await forHand("whys", HAND))[0]).toEqual({ ...why("raised", HAND, "Thanked someone else after a day"), stored: 5 });
  });

  test("a Hand's inboxSecret and replySecret stay readable without the key: they tell a raise the account cannot rebuild", async () => {
    fresh();
    const inboxSecret = `0x${"71".repeat(32)}` as const;
    const replySecret = `0x${"72".repeat(32)}` as const;
    const withSecrets: HandRecord = { ...hand(), inboxSecret, replySecret };
    setStoreKey(BY, await keyOf(1));
    await put("hands", withSecrets);

    // Before the account confirms its keys (a reload), the raise screen and My hands still see that
    // the link lives only in the locked copy.
    dropStoreKeysOf(ASKER);
    const locked = (await get("hands", "raise-7"))!;
    expect(locked.inboxSecret).toBe(inboxSecret);
    expect(locked.replySecret).toBe(replySecret);

    setStoreKey(BY, await keyOf(1));
    expect(await get("hands", "raise-7")).toEqual(withSecrets);
  });
});
