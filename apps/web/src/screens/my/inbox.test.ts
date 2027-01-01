import { A, Abroken, B, CHAIN, CORE, SITE, client, deliver, getHand, hashOf, newInbox, offlineGetHand, relay, startRelay, until } from "../../../tests/integration/relay-fixture";

import { newChatKey, nostrTransport, type ChatKey, type Envelope, type OutboxEntry } from "@ahand/deliver";
import { UntrustedCore } from "@ahand/sdk";

import { afterEach, describe, expect, spyOn, test } from "bun:test";

import type { InboxRecord } from "../../store/db";
import type { Judged } from "./answers";

/**
 * The raiser's inbox keeps one record per Give: keyed by its giveHash, the id
 * /thank uses, and written once. The relay sends every wrap it keeps to every new subscription, so
 * each new tab gets the same Give again; its first-seen time must stay the first tab's. Each test
 * loads its own copy of inbox.ts, as a new tab does.
 */

const db = await import("../../store/db");
const { onePerGive } = await import("./answers");
const { checkThank } = await import("../thank/check");
const key = db.handKey(CHAIN, CORE, 7n);
const realNow = Date.now;
const NOV_1 = Date.UTC(2026, 10, 1, 12, 0);
const NOV_5 = Date.UTC(2026, 10, 5, 9, 30);
let tab = 0;

async function session(secret: `0x${string}`, now: number, n: number, read = getHand): Promise<InboxRecord[]> {
  Date.now = () => now;
  try {
    const inbox = (await import(`./inbox.ts?inbox-tab=${++tab}`)) as typeof import("./inbox");
    inbox.listenOn(key, secret, read);
    await until(async () => (await db.forHand("inbox", key)).length >= n, 5_000, `${n} inbox records`);
    await Bun.sleep(150); // anything the relay sends again, and its write
    return await db.forHand("inbox", key);
  } finally {
    Date.now = realNow;
  }
}

afterEach(() => {
  Date.now = realNow;
  db.closeDb();
});

describe("my: one inbox record per Give", () => {
  test("a second session at a later clock keeps the 1 Nov first-seen time", async () => {
    db.configureDb({ name: `inbox-later-session-${process.pid}` });
    const inbox = newInbox();
    await deliver(inbox, A, 1_793_534_000, "I know a quiet flat");

    const day1 = await session(inbox.secret, NOV_1, 1);
    expect(day1.map((r) => [r.id, r.firstSeen])).toEqual([[await hashOf(A), NOV_1]]);

    const day5 = await session(inbox.secret, NOV_5, 1);
    expect(day5.map((r) => [r.id, r.firstSeen, r.words])).toEqual([[await hashOf(A), NOV_1, "I know a quiet flat"]]);
  });

  test("an answer a relay kept while the raiser was away stands at the time it was written; a pasted copy, and a record of an earlier build, take that time with it", async () => {
    db.configureDb({ name: `inbox-written-before-${process.pid}` });
    const written = 1_793_534_000;
    const inbox = newInbox();
    await deliver(inbox, A, written, "I can do it today until 18:00");
    // First seen four days later, which is what a re-signed copy is judged by; said at the helper's time.
    expect((await session(inbox.secret, NOV_5, 1)).map((r) => [r.firstSeen, r.pos])).toEqual([[NOV_5, written * 1000 + 999]]);

    db.closeDb();
    db.configureDb({ name: `inbox-written-before-paste-${process.pid}` });
    Date.now = () => NOV_5;
    await checkThank(A, SITE, client, getHand);
    expect((await db.forHand("inbox", key)).map((r) => r.pos)).toEqual([undefined]);
    expect((await session(inbox.secret, NOV_5 + 60_000, 1)).map((r) => [r.firstSeen, r.pos, r.words])).toEqual([[NOV_5, written * 1000 + 999, "I can do it today until 18:00"]]);
  });

  test("an answer that cannot be opened when it arrives is kept under its message id, then moves to its giveHash with its first time", async () => {
    db.configureDb({ name: `inbox-offline-then-open-${process.pid}` });
    const inbox = newInbox();
    const sent = await deliver(inbox, A, 1_793_534_000);

    const away = await session(inbox.secret, NOV_1, 1, offlineGetHand);
    expect(away.map((r) => [r.id, r.firstSeen])).toEqual([[`${key}:${sent.id}`, NOV_1]]);

    const back = await session(inbox.secret, NOV_5, 1);
    expect(back.length).toBe(1);
    const now = await db.forHand("inbox", key);
    expect(now.map((r) => [r.id, r.firstSeen, r.replyTo])).toEqual([[await hashOf(A), NOV_1, sent.replyTo]]);
  });

  test("a pasted copy first, then the relay's: one record, the paste's time, the relay's words and chat key", async () => {
    db.configureDb({ name: `inbox-paste-then-relay-${process.pid}` });
    Date.now = () => NOV_1;
    const pasted = await checkThank(A, SITE, client, getHand);
    Date.now = realNow;
    expect(pasted.ok).toBe(true);

    const inbox = newInbox();
    const sent = await deliver(inbox, A, 1_793_534_000, "here is my answer");
    await session(inbox.secret, NOV_5, 1);
    const records = await db.forHand("inbox", key);
    expect(records.map((r) => [r.id, r.firstSeen, r.words, r.replyTo])).toEqual([[await hashOf(A), NOV_1, "here is my answer", sent.replyTo]]);
  });

  test("a copy with a broken confirmation, kept first, never takes the good copy's place", async () => {
    db.configureDb({ name: `inbox-broken-first-${process.pid}` });
    const inbox = newInbox();
    await deliver(inbox, Abroken, 1_793_534_000, "the same, badly confirmed");
    await session(inbox.secret, NOV_1, 1);
    // The tab stays open; the good copy arrives an hour later.
    Date.now = () => NOV_1 + 3_600_000;
    await deliver(inbox, A, 1_793_535_000, "the good one");
    await until(async () => (await db.forHand("inbox", key)).length >= 2, 5_000, "the second copy");
    await Bun.sleep(100);
    Date.now = realNow;
    const records = await db.forHand("inbox", key);
    const hash = await hashOf(A);
    expect(await hashOf(Abroken)).toBe(hash); // one giveHash: the signatures are not in it
    const byLink = new Map(records.map((r) => [r.giveLink, r]));
    expect(byLink.get(Abroken)?.id).toBe(hash);
    expect(byLink.get(A)?.id).toMatch(new RegExp(`^${key}:${hash}:[0-9a-f]{16}$`));
    expect(byLink.get(A)?.words).toBe("the good one");

    // /thank on the good copy finds its own record, and its time is the Give's earliest.
    Date.now = () => NOV_5;
    const result = await checkThank(A, SITE, client, getHand);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.checked.record.id).toBe(byLink.get(A)!.id);
    expect(result.checked.firstSeen).toBe(NOV_1);
    expect(result.checked.verdict).toBe("first");
    expect((await db.forHand("inbox", key)).length).toBe(2);
  });

  test("two Gives stay two records", async () => {
    db.configureDb({ name: `inbox-two-gives-${process.pid}` });
    const inbox = newInbox();
    await deliver(inbox, A, 1_793_534_000);
    await deliver(inbox, B, 1_793_535_000);
    const records = await session(inbox.secret, NOV_1, 2);
    expect(records.map((r) => r.id).sort()).toEqual([await hashOf(A), await hashOf(B)].sort());
  });
});

describe("my: the conversation under an answer is the device's", () => {
  const HAND = { chainId: CHAIN, core: CORE, handId: "7" };
  const wire = () => nostrTransport([relay.url]);
  /** A giver's answer from a chat key the test keeps, so it can write notes and read replies. */
  async function answered(box: ChatKey, words: string): Promise<ChatKey> {
    const giver = newChatKey();
    const sent = await wire().send(box.pub, { v: 1, kind: "give", hand: HAND, giveLink: A, text: words }, giver.secret, 1_793_534_000);
    expect(sent.acks).toBe(1);
    return giver;
  }
  const note = (box: ChatKey, giver: ChatKey, text: string, at: number, through = wire()) => through.send(box.pub, { v: 1, kind: "note", hand: HAND, text }, giver.secret, at);
  /** What a tab opened now would read from the device, with no relay asked. */
  async function kept(thread: string): Promise<{ text: string; at: number; pos: number }[]> {
    const heard = (await import(`../give/heard.ts?heard-tab=${++tab}`)) as typeof import("../give/heard");
    await heard.loadHeard(thread);
    return [...heard.heardOf(thread)].sort((x, y) => x.at - y.at).map(({ text, at, pos }) => ({ text, at, pos }));
  }
  async function listening(secret: `0x${string}`, now: number): Promise<typeof import("./inbox")> {
    Date.now = () => now;
    const inbox = (await import(`./inbox.ts?inbox-tab=${++tab}`)) as typeof import("./inbox");
    inbox.listenOn(key, secret, getHand);
    return inbox;
  }

  test("a giver's notes are written to the device as they arrive; a relay that kept nothing takes nothing away", async () => {
    db.configureDb({ name: `inbox-notes-kept-${process.pid}` });
    const box = newInbox();
    const giver = await answered(box, "I know a quiet flat");
    const second = Math.floor(NOV_1 / 1000);
    await note(box, giver, "It is free from June.", second - 120);
    const inbox = await listening(box.secret, NOV_1);
    const thread = inbox.threadKey(key, giver.pub);
    await until(async () => (await db.heardIn(thread)).length === 1, 5_000, "the kept note");
    // One the tab sees arrive, from a clock ten minutes ahead: it stands at the moment it arrived.
    await note(box, giver, "The owner answers after six.", second + 600);
    await until(async () => (await db.heardIn(thread)).length === 2, 5_000, "the note that arrived");
    Date.now = realNow;

    // No relay is asked: this is what the device holds.
    expect(await kept(thread)).toEqual([
      { text: "It is free from June.", at: second - 120, pos: NOV_1 - 120_000 + 999 },
      { text: "The owner answers after six.", at: second + 600, pos: NOV_1 },
    ]);
    // Heard again in a later session, each is still one record with its first place.
    await listening(box.secret, NOV_5);
    await Bun.sleep(300);
    Date.now = realNow;
    expect((await db.heardIn(thread)).map((record) => record.pos).sort()).toEqual([NOV_1 - 120_000 + 999, NOV_1]);
  });

  test("a note kept by a relay from a clock that runs ahead stands no later than it was first read here", async () => {
    db.configureDb({ name: `inbox-notes-ahead-${process.pid}` });
    const box = newInbox();
    const giver = await answered(box, "I know a quiet flat");
    await note(box, giver, "Written by a clock a day ahead.", Math.floor(NOV_1 / 1000) + 86_400);
    const inbox = await listening(box.secret, NOV_1);
    const thread = inbox.threadKey(key, giver.pub);
    await until(async () => (await db.heardIn(thread)).length === 1, 5_000, "the kept note");
    Date.now = realNow;
    expect((await kept(thread)).map((line) => line.pos)).toEqual([NOV_1]);
  });

  test("a note that came before its answer is kept once the answer is; a stranger's note is not kept", async () => {
    db.configureDb({ name: `inbox-notes-early-${process.pid}` });
    const box = newInbox();
    const giver = newChatKey();
    const stranger = newChatKey();
    await note(box, giver, "I wrote before my answer got through.", 1_793_534_100);
    await note(box, stranger, "Nobody answered from this key.", 1_793_534_100);
    const inbox = await listening(box.secret, NOV_1);
    await Bun.sleep(400);
    expect(await db.all("heard")).toEqual([]);

    expect((await wire().send(box.pub, { v: 1, kind: "give", hand: HAND, giveLink: A, text: "I know a quiet flat" }, giver.secret, 1_793_534_200)).acks).toBe(1);
    await until(async () => (await db.all("heard")).length === 1, 5_000, "the early note, kept with its answer");
    Date.now = realNow;
    expect((await db.all("heard")).map((record) => [record.thread, record.text])).toEqual([[inbox.threadKey(key, giver.pub), "I wrote before my answer got through."]]);
  });

  test("two relays that kept different parts: the conversation is whole, each message once", async () => {
    db.configureDb({ name: `inbox-two-relays-${process.pid}` });
    const other = startRelay({ port: 0, log: () => undefined });
    const relays = (await import("../../config")).config as unknown as { relays: string[] };
    const before = relays.relays;
    relays.relays = [relay.url, other.url];
    try {
      const box = newInbox();
      const giver = await answered(box, "I know a quiet flat"); // on the first relay only
      const onlyOther = nostrTransport([other.url]);
      const both = nostrTransport([relay.url, other.url]);
      await note(box, giver, "one, on the first relay", 1_793_534_300);
      await note(box, giver, "two, on the second relay", 1_793_534_301, onlyOther);
      await note(box, giver, "three, on both", 1_793_534_302, both);
      const inbox = await listening(box.secret, NOV_1);
      const thread = inbox.threadKey(key, giver.pub);
      await until(async () => (await db.heardIn(thread)).length === 3, 5_000, "three notes");
      await Bun.sleep(300);
      Date.now = realNow;
      expect((await kept(thread)).map((line) => line.text)).toEqual(["one, on the first relay", "two, on the second relay", "three, on both"]);
      expect(await db.forHand("inbox", key)).toHaveLength(1);
    } finally {
      relays.relays = before;
      await other.stop();
    }
  });

  test("the tab's Hands share one connection to the relay and the Gives' chat keys another: no filter names both roles", async () => {
    db.configureDb({ name: `inbox-two-roles-${process.pid}` });
    const counted = relay as typeof relay & { counts(): { clients: number; subscriptions: number } };
    const { clients, subscriptions } = counted.counts();
    const inbox = (await import(`./inbox.ts?inbox-tab=${++tab}`)) as typeof import("./inbox");
    const hands = [7n, 8n, 9n].map((id) => ({ key: db.handKey(CHAIN, CORE, id), box: newInbox() }));
    for (const { key: hand, box } of hands) inbox.listenOn(hand, box.secret, getHand);
    const { listenFor } = await import("../give/deliver");
    const chats = [newChatKey(), newChatKey()];
    const stops = chats.map((chat) => listenFor(chat.secret, hands[0]!.box.pub, HAND));
    await until(() => hands.every(({ key: hand }) => inbox.readOf(hand)?.read === 1), 5_000, "every Hand read");
    await until(() => counted.counts().subscriptions === subscriptions + 2, 5_000, "the chat keys' subscription");
    // Three Hands in one subscription on one connection, two chat keys in one on another.
    expect(counted.counts().clients).toBe(clients + 2);

    // The giver's side hears the raiser's reply on its own connection.
    const heardBefore = (await db.all("heard")).length;
    await wire().send(chats[1]!.pub, { v: 1, kind: "note", hand: HAND, text: "a reply" }, hands[0]!.box.secret);
    await until(async () => (await db.all("heard")).length > heardBefore, 5_000, "the reply heard");
    stops.forEach((stop) => stop());
    inbox.stopListening();
    await until(() => counted.counts().clients === clients, 3_000, "both connections closed once no one listens");
  });

  test("when the account leaves, the tab stops listening: a note sent afterwards is not stored until someone is back in", async () => {
    db.configureDb({ name: `inbox-leave-${process.pid}` });
    const who = await import("../../wallet/who");
    const box = newInbox();
    const giver = await answered(box, "I know a quiet flat");
    const inbox = await listening(box.secret, NOV_1);
    const thread = inbox.threadKey(key, giver.pub);
    await note(box, giver, "While you are in.", Math.floor(NOV_1 / 1000));
    await until(async () => (await db.heardIn(thread)).length === 1, 5_000, "the first note");
    expect(inbox.readOf(key)).toBeDefined();

    who.setWho("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");
    who.setWho(undefined);
    expect(inbox.readOf(key)).toBeUndefined();
    await note(box, giver, "After you left.", Math.floor(NOV_1 / 1000) + 5);
    await Bun.sleep(500);
    expect((await db.heardIn(thread)).map((record) => record.text)).toEqual(["While you are in."]);

    // Back in: the same tab listens again and reads what it missed.
    inbox.listenOn(key, box.secret, getHand);
    await until(async () => (await db.heardIn(thread)).length === 2, 5_000, "the note sent meanwhile");
    Date.now = realNow;
  });

  test("notes still waiting their turn behind an answer when the account leaves are not shown after it, and come again when it is back", async () => {
    db.configureDb({ name: `inbox-leave-queue-${process.pid}` });
    const who = await import("../../wallet/who");
    const { heardOf } = await import("../give/heard");
    const box = newInbox();
    const giver = await answered(box, "I know a quiet flat");
    who.setWho("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");
    const inbox = (await import(`./inbox.ts?inbox-tab=${++tab}`)) as typeof import("./inbox");
    const thread = inbox.threadKey(key, giver.pub);
    // The network holds the answer's Hand back, and the notes wait behind it.
    let asked = false;
    let give = () => undefined as void;
    const held = new Promise<void>((resolve) => (give = resolve));
    inbox.listenOn(key, box.secret, async () => ((asked = true), await held, getHand()));
    await until(() => asked, 5_000, "the answer being opened");
    await note(box, giver, "My phone is 1.", 1_793_534_100);
    await note(box, giver, "And 2.", 1_793_534_101);
    await Bun.sleep(300);

    who.setWho(undefined);
    give();
    await until(async () => (await db.forHand("inbox", key)).length === 1, 5_000, "the answer in the store");
    await Bun.sleep(300);
    expect(heardOf(thread)).toEqual([]);

    inbox.listenOn(key, box.secret, getHand);
    await until(async () => (await db.heardIn(thread)).length === 2, 5_000, "the notes, sent again");
    expect(heardOf(thread).map((line) => line.text).sort()).toEqual(["And 2.", "My phone is 1."]);
    inbox.stopListening();
  });

  test("the raiser's reply is an outbox entry with its wrap and no key, and reaches the giver as the Hand's inbox", async () => {
    db.configureDb({ name: `inbox-own-replies-${process.pid}` });
    const box = newInbox();
    const giver = await answered(box, "I know a quiet flat");
    await session(box.secret, NOV_1, 1);

    const inbox = (await import(`./inbox.ts?inbox-tab=${++tab}`)) as typeof import("./inbox");
    await inbox.reply(HAND, box.secret, giver.pub, "Thank you. Is it free in June?");
    const store = db.outboxStore<OutboxEntry>();
    const entries = (await Promise.all((await store.keys()).map((k) => store.get(k)))).filter((entry) => entry?.to === giver.pub);
    expect(entries).toHaveLength(1);
    const entry = entries[0]!;
    expect(entry.envelope).toEqual({ v: 1, kind: "note", hand: HAND, text: "Thank you. Is it free in June?", replyTo: box.pub });
    expect(entry.chatKey).toBeUndefined();
    expect(entry.wrap).toBeDefined();
    expect(entry.acks).toBe(1);
    // The Hand's inbox key is nowhere in what the device wrote down.
    expect(JSON.stringify(entry)).not.toContain(box.secret.slice(2));

    const heard: { text?: string; from: string }[] = [];
    const stop = wire().listen(giver.secret, (envelope, from) => heard.push({ text: envelope.text, from }));
    await until(() => heard.length === 1, 5_000, "the reply at the giver's key");
    stop();
    expect(heard).toEqual([{ text: "Thank you. Is it free in June?", from: box.pub }]);
  });
});

describe("my: what lets the raiser's bell ring again", () => {
  test("an answer Core accepted and a note under it, each once; never what does not open, what Core did not accept or a stranger's note", async () => {
    db.configureDb({ name: `inbox-read-${process.pid}` });
    const watched = spyOn(await import("../../notify"), "watchKey").mockResolvedValue(undefined);
    const box = newInbox();
    const [giver, liar, stranger] = [newChatKey(), newChatKey(), newChatKey()];
    const wire = nostrTransport([relay.url]);
    const write = async (from: ChatKey, envelope: Pick<Envelope, "kind" | "text" | "giveLink">) => {
      const { wrap } = wire.wrap(box.pub, { v: 1, hand: { chainId: CHAIN, core: CORE, handId: "7" }, ...envelope }, from.secret);
      await wire.publish(wrap);
      return wrap.id;
    };
    try {
      const inbox = (await import(`./inbox.ts?inbox-tab=${++tab}`)) as typeof import("./inbox");
      inbox.listenOn(key, box.secret, getHand);
      await write(stranger, { kind: "give", giveLink: "junk" });
      await write(liar, { kind: "give", giveLink: Abroken });
      const answer = await write(giver, { kind: "give", giveLink: A });
      await until(async () => (await db.forHand("inbox", key)).length === 2, 5_000, "both records");
      await write(stranger, { kind: "note", text: "noise" });
      await write(liar, { kind: "note", text: "noise under an answer Core refuses" });
      await until(async () => (await db.all("heard")).length === 1, 5_000, "the liar's note");
      expect(watched.mock.calls).toEqual([]);

      const record = (await db.forHand("inbox", key)).find((one) => one.giveLink === A)!;
      expect(record.wrap).toBe(answer);
      await inbox.accept(record);
      await inbox.accept(record);
      const note = await write(giver, { kind: "note", text: "The owner answers after six." });
      await until(() => watched.mock.calls.length === 2, 5_000, "the read note");
      // A later session hears all of it again, and reads nothing new.
      const later = (await import(`./inbox.ts?inbox-tab=${++tab}`)) as typeof import("./inbox");
      later.listenOn(key, box.secret, getHand);
      await Bun.sleep(400);
      later.stopListening();
      inbox.stopListening();
      expect(watched.mock.calls).toEqual([
        ["raiser", box.secret, { read: answer }],
        ["raiser", box.secret, { read: note }],
      ]);
    } finally {
      watched.mockRestore();
    }
  });

  test("an answer accepted before the Hand's keys are known is read once they are, on this page or a later one, and is said before it is kept", async () => {
    db.configureDb({ name: `inbox-unread-${process.pid}` });
    const box = newInbox();
    const record: InboxRecord = { id: "0xaa", hand: key, giveLink: A, firstSeen: NOV_5, wrap: "ab".repeat(32) };
    await db.put("inbox", record);
    const kept: boolean[] = [];
    const notify = await import("../../notify");
    const watched = spyOn(notify, "watchKey").mockImplementation(async () => void kept.push((await db.get("inbox", record.id))?.accepted === true));
    try {
      const locked = (await import(`./inbox.ts?inbox-tab=${++tab}`)) as typeof import("./inbox");
      expect(await locked.accept(record)).toBe(false);
      // That page closed with its keys never confirmed: the next one finds the answer still to be read.
      expect((await db.get("inbox", record.id))!.accepted).toBeUndefined();
      const inbox = (await import(`./inbox.ts?inbox-tab=${++tab}`)) as typeof import("./inbox");
      expect(await inbox.accept(record)).toBe(false);
      inbox.listenOn(key, box.secret, getHand);
      await until(async () => (await db.get("inbox", record.id))!.accepted === true, 5_000, "the answer read");
      expect(await inbox.accept(record)).toBe(true);
      inbox.stopListening();
      expect(watched.mock.calls).toEqual([["raiser", box.secret, { read: record.wrap }]]);
      expect(kept).toEqual([false]);
    } finally {
      watched.mockRestore();
    }
  });
});

describe("my: one card per Give", () => {
  const answer = (giveHash: `0x${string}`): Judged => ({ verdict: "answer", giveHash, opened: {} as never, needsSetup: false, block: 1n });
  const record = (id: string, firstSeen: number, extra: Partial<InboxRecord> = {}): InboxRecord => ({ id, hand: key, giveLink: A, firstSeen, ...extra });

  test("copies of one Give are one card, at the earliest time, with the words of whichever copy carried them", () => {
    const shown = onePerGive([
      { record: record("0xaa", NOV_5, { words: "hello", replyTo: "0x01" }), judged: answer("0xaa") },
      { record: record(`${key}:rumor`, NOV_1), judged: answer("0xAA") },
      { record: record("0xbb", NOV_5 + 1), judged: answer("0xbb") },
      { record: record("refused", 0), judged: { verdict: "refused", messageId: "my.refused.notGive" } },
      { record: record("checking", 1) },
    ]);
    expect(shown.map((read) => [read.record.id, read.record.firstSeen, read.record.words ?? null, read.record.replyTo ?? null])).toEqual([
      [`${key}:rumor`, NOV_1, "hello", "0x01"],
      ["0xbb", NOV_5 + 1, null, null],
      ["checking", 1, null, null],
      ["refused", 0, null, null],
    ]);
  });

  test("two different Gives in one conversation are both marked, and one Give delivered twice is not", () => {
    const shown = onePerGive<{ record: InboxRecord; judged: Judged; twin?: true }>([
      { record: record("0xaa", 1, { replyTo: "0x01" }), judged: answer("0xaa") },
      { record: record("0xaa2", 2, { replyTo: "0x01" }), judged: answer("0xaa") },
      { record: record("0xbb", 3, { replyTo: "0xAB" }), judged: answer("0xbb") },
      { record: record("0xcc", 4, { replyTo: "0xab" }), judged: answer("0xcc") },
      { record: record("0xdd", 5), judged: answer("0xdd") },
      { record: record("0xee", 6), judged: answer("0xee") },
    ]);
    expect(shown.map((read) => [read.record.id, read.twin ?? false])).toEqual([["0xaa", false], ["0xbb", true], ["0xcc", true], ["0xdd", false], ["0xee", false]]);
  });

  test("every chat key a Give came under counts, and so does one that Core refused or was not asked about yet", () => {
    type Read = { record: InboxRecord; judged?: Judged; twin?: true };
    const marks = (reads: Read[]) => onePerGive<Read>(reads).filter((read) => read.judged?.verdict === "answer").map((read) => read.twin ?? false);
    const thief = { record: record("0xbb", 2, { replyTo: "0x01", giveLink: B }), judged: answer("0xbb") };
    // Somebody else sent the helper's own answer again first, under a key of theirs: the helper's stands beside it.
    expect(marks([{ record: record("0xaa", 1, { replyTo: "0x99", talks: ["0x01"] }), judged: answer("0xaa") }, thief])).toEqual([true, true]);
    for (const judged of [undefined, { verdict: "offline" }, { verdict: "refused", messageId: "my.refused.notGive" }] as (Judged | undefined)[]) expect(marks([{ record: record("0xaa", 1, { replyTo: "0x01" }), ...(judged ? { judged } : {}) }, thief])).toEqual([true]);
    // More keys than are kept: nothing can be ruled out.
    expect(marks([{ record: record("0xaa", 1, { replyTo: "0x99", talks: [db.ANY_TALK] }), judged: answer("0xaa") }, thief])).toEqual([true, true]);
    expect(marks([{ record: record("0xaa", 1, { replyTo: "0x99", talks: ["0x02"] }), judged: answer("0xaa") }, thief])).toEqual([false, false]);
  });

  test("an answer that comes again under another chat key keeps both, once each", async () => {
    const inbox = await import("./inbox");
    db.configureDb({ name: `inbox-talks-${process.pid}` });
    const send = (replyTo: string, id: string) => inbox.intake(key, { v: 1, kind: "give", hand: { chainId: CHAIN, core: CORE, handId: "7" }, giveLink: A, replyTo: replyTo as `0x${string}` }, { id, wrap: id, at: 1, live: false }, getHand);
    const [first, ...others] = Array.from({ length: db.MOST_TALKS + 3 }, () => newChatKey().pub.toLowerCase());
    await send(first!, "m0");
    await send(others[0]!, "m1");
    await send(others[0]!, "m1");
    const kept = async () => (await db.forHand("inbox", key)).map((one) => [one.replyTo, one.talks]);
    expect(await kept()).toEqual([[first, [others[0]]]]);
    for (const [n, one] of others.entries()) await send(one, `m${n}`);
    expect(await kept()).toEqual([[first, [...others.slice(0, db.MOST_TALKS), db.ANY_TALK]]]);
  });

  test("tips sent to two copies of one answer stand on its one card", () => {
    const [shown] = onePerGive([
      { record: record("0xaa", NOV_5, { tipped: [{ tx: "0x01", amount: "10" }] }), judged: answer("0xaa") },
      { record: record("0xaa:copy", NOV_1, { tipped: [{ tx: "0x02", amount: "5" }] }), judged: answer("0xaa") },
    ]);
    expect(shown!.record.tipped).toEqual([{ tx: "0x02", amount: "5" }, { tx: "0x01", amount: "10" }]);
  });
});

describe("my: the order of the answers", () => {
  test("answers read in one visit stand in the order they were written, not in the one the relay gave them", () => {
    const answer = (giveHash: `0x${string}`): Judged => ({ verdict: "answer", giveHash, opened: {} as never, needsSetup: false, block: 1n });
    const read = (id: `0x${string}`, firstSeen: number, pos?: number) => ({ record: { id, hand: key, giveLink: A, firstSeen, ...(pos === undefined ? {} : { pos }) }, judged: answer(id) });
    const shown = onePerGive([read("0x03", NOV_5, NOV_1 + 3), read("0x01", NOV_5 + 1, NOV_1 + 1), read("0x04", NOV_1 + 4), read("0x02", NOV_5 + 2, NOV_1 + 2)]);
    expect(shown.map((one) => one.record.id)).toEqual(["0x01", "0x02", "0x03", "0x04"]);
  });
});

describe("my: inbox intake drops spam and bounds provisional records", () => {
  const came = (id: string) => ({ id, wrap: "ab".repeat(32), at: 1_793_534_000, live: true });
  const envelope = (giveLink: string, hand = { chainId: CHAIN, core: CORE, handId: "7" }): Envelope => ({
    v: 1,
    kind: "give",
    hand,
    giveLink,
    replyTo: `0x${"11".repeat(32)}`,
  });

  test("drops LinkError, UntrustedCore, and wrong-Hand envelopes without writing to IndexedDB", async () => {
    db.configureDb({ name: `inbox-drop-spam-${process.pid}` });
    const inbox = (await import(`./inbox.ts?inbox-tab=${++tab}`)) as typeof import("./inbox");

    expect(await inbox.intake(key, envelope("not-a-valid-link"), came("m-bad"), getHand)).toBeUndefined();
    expect(
      await inbox.intake(key, envelope(A), came("m-untrusted"), async () => {
        throw new UntrustedCore(CHAIN, CORE);
      }),
    ).toBeUndefined();
    expect(await inbox.intake(db.handKey(CHAIN, CORE, 99n), envelope(A), came("m-wrong-hand"), getHand)).toBeUndefined();
    expect(await inbox.intake(key, envelope(A, { chainId: CHAIN, core: CORE, handId: "99" }), came("m-mismatch"), getHand)).toBeUndefined();

    expect(await db.all("inbox")).toEqual([]);
  });

  test("stores transient offline provisional records up to MAX_PROVISIONAL_PER_HAND", async () => {
    db.configureDb({ name: `inbox-provisional-cap-${process.pid}` });
    const inbox = (await import(`./inbox.ts?inbox-tab=${++tab}`)) as typeof import("./inbox");

    for (let i = 0; i < inbox.MAX_PROVISIONAL_PER_HAND; i++) {
      const kept = await inbox.intake(key, envelope(A), came(`msg-${i}`), offlineGetHand);
      expect(kept?.id).toBe(`${key}:msg-${i}`);
    }
    const overCap = await inbox.intake(key, envelope(A), came("msg-overflow"), offlineGetHand);
    expect(overCap).toBeUndefined();
    expect((await db.forHand("inbox", key)).length).toBe(inbox.MAX_PROVISIONAL_PER_HAND);
  });
});
