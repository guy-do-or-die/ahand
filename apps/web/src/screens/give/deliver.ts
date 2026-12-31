import { nostrTransport, openOutbox, publicKeyOf, sameHand, type Envelope, type GiveTransport, type HandRef, type Hex, type Outbox, type OutboxEntry, type OutboxStore } from "@ahand/deliver";
import { useEffect, useState, useSyncExternalStore } from "react";

import { trusts } from "../../chain";
import { config } from "../../config";
import { tally } from "../../count";
import { toldSent, watchKey } from "../../notify";
import { onWake } from "../../shell/wake";
import { onStoreKeys, openDb, outboxStore } from "../../store/db";
import { giveLines, onCopies, openLines } from "../../store/copies";
import { arrivedAnswers, dropBrought, giveAnswers, isArrived, isShared } from "../../store/helped";
import { onTabs, tellTabs } from "../../store/tabs";
import { msOf, type HeardLine } from "./conversation";
import { fromInbox } from "./flow";
import { hear, useHeard, useHeardReady } from "./heard";
import { heldOf, keepHeld, letGoHeld } from "./signed-reply";
import { stillDelivering } from "./waiting";

/**
 * The giver's side of delivery. One outbox per tab over the device's
 * IndexedDB (`outbox` store): every envelope is written down before it is sent, keeps its chat key
 * so the thread survives a reload, and is retried while the outbox is open. Where storage is
 * refused (some private windows) the outbox lives in this tab's memory: delivery still works, the
 * retry stops when the tab closes. The relays are the configuration's; none is built in.
 *
 * What is stored: the give link (no secret by format), the giver's words and replies, the salt the
 * words were hashed under (kept by the giver's own devices, never sent to the raiser: only the giver can prove the words), the status and
 * the per-Give chat key (a chat key only: it can sign no Shake and no Give).
 *
 * The raiser's replies to an answer go through the same outbox (my/inbox.ts `reply`), written down
 * with their wrap and without a key: the Hand's inbox key is not the device's to store.
 *
 * Every tab of the site on this device has its own outbox over the one store. A tab tells the
 * others which entry it wrote (store/tabs.ts), so a conversation open in two tabs is the same in
 * both; each retries what is undelivered, and a relay takes the same wrap twice as one.
 */

/**
 * The first pause before an undelivered envelope is tried again while this page is open; the
 * outbox doubles it after each try, up to ten minutes. An envelope counts as delivered once two
 * relays (or every relay, when fewer are configured) acknowledge it (@ahand/deliver).
 */
export const RETRY_MS = 10_000;

let transport: GiveTransport | undefined;
let outbox: Promise<Outbox> | undefined;
/** The outbox's entries have been read from the device into this tab. */
let listed = false;
const entries = new Map<string, OutboxEntry>();
const listeners = new Set<() => void>();
let version = 0;

function notify(): void {
  version++;
  for (const listener of [...listeners]) listener();
}

/** An answer sent from this page has this long to reach enough relays before it is counted as late (count.ts). */
const LATE_MS = 60_000;
/** The answers not counted yet, each with its clock. */
const awaited = new Map<string, ReturnType<typeof setTimeout>>();

function awaitDelivery(key: string): void {
  const late = () => {
    awaited.delete(key);
    tally("answer-late");
  };
  awaited.set(key, setTimeout(late, LATE_MS));
}

function changed(entry: OutboxEntry): void {
  entries.set(entry.key, entry);
  const late = awaited.get(entry.key);
  if (late !== undefined && !stillDelivering(entry)) {
    clearTimeout(late);
    awaited.delete(entry.key);
    tally("answer-delivered");
  }
  notify();
  tellTabs({ outbox: entry.key });
  // A relay took it: the site's notify server may tell the one it is for (notify.ts).
  toldSent(entry);
  if (entry.deliveredAt !== undefined && !gotThrough.has(entry.key)) {
    gotThrough.add(entry.key);
    if (entry.envelope.kind === "note") ownLineThrough(entry);
    // An answer that got through, now or on a later try, goes to the account's other devices.
    if (entry.envelope.kind === "give") giveAnswers();
  }
}

const gotThrough = new Set<string>();
/** A line of one's own got through, on whatever page: it goes to the person's other devices too. */
function ownLineThrough(entry: OutboxEntry): void {
  const chatKey = entry.chatKey ?? arrivedAnswers().find((one) => one.envelope.replyTo.toLowerCase() === entry.envelope.replyTo.toLowerCase())?.chatKey;
  if (chatKey) void openGivenLines(chatKey);
  else void giveLines().catch(() => undefined);
}

/** Counts the readings of the outbox: a later one began with what is true now, and it alone says so. */
let reading = 0;
/**
 * An account's store key arrived or left, and the words of its replies open or close with it; or
 * records of another device were written here: the entries are read from the store again. With
 * `waits` a conversation's own side is not all there until then, and a screen waits for it; without,
 * what is shown stays, and changes once it is read.
 */
const readAgain = (waits: boolean) => {
  if (!outbox) return;
  if (waits) listed = false;
  notify();
  const mine = ++reading;
  const had = [...entries.keys()];
  void outbox
    .then((box) => box.list())
    .catch(() => undefined)
    .then((again) => {
      if (mine !== reading) return;
      // Let go of meanwhile (an answer a link brought): it is shown no longer.
      const still = again && new Set(again.map((entry) => entry.key));
      for (const key of had) if (still && !still.has(key)) entries.delete(key);
      for (const entry of again ?? []) entries.set(entry.key, entry);
      listed = true;
      notify();
    });
};
onStoreKeys((change) => readAgain(change !== "more"));
onCopies(() => readAgain(false));

// Another tab wrote or changed an entry: this tab reads it from the store, and tells nobody.
onTabs((word) => {
  if (!word.outbox || !outbox) return;
  const key = word.outbox;
  void Promise.resolve(outboxStore<OutboxEntry>().get(key))
    .then((entry) => {
      if (!entry) return;
      entries.set(key, entry);
      notify();
    })
    .catch(() => undefined);
});

function memoryStore(): OutboxStore {
  const map = new Map<string, OutboxEntry>();
  return { get: (key) => map.get(key), set: (key, value) => map.set(key, value), delete: (key) => map.delete(key), keys: () => [...map.keys()] };
}

export function relayCount(): number {
  return config.relays.length;
}

/**
 * The giver's transport: it publishes, and reads every Give's chat key in the tab over one
 * connection to each relay. The Hands' inboxes, the raiser's role, are read over another
 * (my/inbox.ts), so no filter names the two roles together.
 */
function transportOf(): GiveTransport {
  if (!transport) {
    const made = nostrTransport(config.relays);
    transport = made;
    // The network may have changed under the page: ask each connection, and try what waits now.
    onWake(() => {
      made.check();
      if (outbox) void retryNow().catch(() => undefined);
    });
  }
  return transport;
}

/** The tab's outbox, opened once. */
export function giverOutbox(): Promise<Outbox> {
  outbox ??= (async () => {
    let store: OutboxStore;
    try {
      await openDb();
      store = outboxStore<OutboxEntry>();
    } catch {
      store = memoryStore();
    }
    const opened = openOutbox(transportOf(), store, { retryMs: RETRY_MS, onChange: changed });
    const mine = reading;
    for (const entry of await opened.list()) entries.set(entry.key, entry);
    // Asked to read them again meanwhile: that reading says when they are all there.
    if (mine === reading) listed = true;
    notify(); // a screen that read the entries before they were loaded draws them now
    return opened;
  })();
  return outbox;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** One outbox entry, re-rendering the caller on every change (an acknowledgement, a retry). */
export function useEntry(key: string | undefined): OutboxEntry | undefined {
  useSyncExternalStore(subscribe, () => version);
  return key ? (entries.get(key) ?? arrivedAnswers().find((entry) => entry.key === key)) : undefined;
}

/**
 * This device's own answers: every "give" envelope the outbox wrote down, newest first,
 * with its chat key, so its thread can be read again after a reload or in a new tab. Only those
 * to a Hand this site reads: an answer kept from another network stays in the outbox (my/Elsewhere.tsx).
 * Opening the outbox also starts its retries while the page is open.
 */
export function useMyAnswers(): { loaded: boolean; entries: OutboxEntry[] } {
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let live = true;
    giverOutbox().then(
      () => live && setLoaded(true),
      () => live && setLoaded(true),
    );
    return () => {
      live = false;
    };
  }, []);
  useSyncExternalStore(subscribe, () => version);
  const here = new Set([...entries.values()].map((entry) => entry.key));
  const gives = [...entries.values(), ...arrivedAnswers().filter((entry) => !here.has(entry.key))].filter((entry) => entry.envelope.kind === "give" && entry.envelope.giveLink && trusts(entry.envelope.hand.chainId, entry.envelope.hand.core));
  return { loaded, entries: gives.sort((a, b) => b.at - a.at || a.key.localeCompare(b.key)) };
}

/** Whether this tab has read what the device's outbox holds: until then a conversation's own side is not all there. */
export function useOutboxListed(): boolean {
  useSyncExternalStore(subscribe, () => version);
  useEffect(() => {
    void giverOutbox().catch(() => undefined);
  }, []);
  return listed;
}

/** Whether the raiser's replies this device keeps for a give have been read into this tab (heard.ts). */
export function useRepliesReady(chatKey: Hex | undefined): boolean {
  return useHeardReady(chatKey ? threadOf(chatKey) : undefined);
}

const inWritingOrder = (a: OutboxEntry, b: OutboxEntry) => msOf(a) - msOf(b) || a.key.localeCompare(b.key);

/** What was written with this chat key, here or on another device of the person: each message once, by its id. One written for an answer that came from another device keeps no key (`sendToInbox`). */
function ownLines(chatKey: Hex): OutboxEntry[] {
  const thread = threadOf(chatKey);
  const seen = new Set<string>();
  return [...entries.values(), ...arrivedAnswers()].filter((entry) => {
    if (entry.chatKey ? entry.chatKey.toLowerCase() !== chatKey.toLowerCase() : entry.envelope.replyTo.toLowerCase() !== thread) return false;
    const id = entry.id ?? entry.key;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

/**
 * The helper's own lines of one conversation: those of their other devices read here, and this one's
 * given to them (store/copies.ts). Only of an answer that another device has or may have: one
 * written with nobody in, and carried nowhere, stays here with all its lines.
 */
export async function openGivenLines(chatKey: Hex): Promise<void> {
  const thread = threadOf(chatKey);
  try {
    if (!(await isShared(thread))) return;
    await giverOutbox();
    const about = [...entries.values(), ...arrivedAnswers()].find((entry) => entry.envelope.kind === "give" && entry.envelope.replyTo.toLowerCase() === thread);
    if (!about) return;
    // To the asker of this very answer: a line to anyone else would stand in another conversation.
    await openLines(chatKey, (entry) => entry.envelope.kind === "note" && entry.envelope.replyTo.toLowerCase() === thread && entry.to.toLowerCase() === about.to.toLowerCase() && sameHand(entry.envelope.hand, about.envelope.hand));
  } catch {
    // the next wake, or the next line, tries again
  }
}

/** Lets go of an answer a link brought here, with its conversation. */
export async function forgetBrought(thread: string): Promise<void> {
  for (const key of await dropBrought(thread)) entries.delete(key);
  // The tab's own copy of its record goes too, and with it the wait for a reply to it (release.ts).
  letGoHeld(thread);
  notify();
}

/** Every entry written with this chat key: the giver's own side of the thread, in the order it was written. */
export function useThreadSent(chatKey: Hex | undefined): OutboxEntry[] {
  useSyncExternalStore(subscribe, () => version);
  if (!chatKey) return [];
  return ownLines(chatKey).sort(inWritingOrder);
}

/**
 * Every note this device wrote to `to` about this Hand: the raiser's own side of the conversation
 * under one answer (`to` is that giver's chat key), in the order it was written. Opens the
 * outbox, which also retries what is undelivered while the page is open.
 */
export function useNotesTo(to: Hex | undefined, hand: HandRef): OutboxEntry[] {
  useSyncExternalStore(subscribe, () => version);
  useEffect(() => {
    void giverOutbox().catch(() => undefined);
  }, []);
  if (!to) return [];
  const peer = to.toLowerCase();
  return [...entries.values()].filter((entry) => entry.envelope.kind === "note" && entry.to.toLowerCase() === peer && sameHand(entry.envelope.hand, hand)).sort(inWritingOrder);
}

/**
 * Sends one envelope through the outbox; resolves after its first try. The entry is on screen as
 * soon as it is written down, before that try. With `keepKey: false` the key signs the wrap and
 * is not stored (the raiser's replies, signed by the Hand's inbox key).
 */
export async function sendToInbox(inbox: Hex, envelope: Omit<Envelope, "replyTo">, chatKey?: Hex, options: { keepKey?: boolean; answerSalt?: Hex; at?: number } = {}): Promise<OutboxEntry> {
  const box = await giverOutbox();
  // An answer from another device of the account: its key stays in the sealed event it came in.
  const kept = chatKey && isArrived(threadOf(chatKey)) ? { ...options, keepKey: false } : options;
  const onWritten = (entry: OutboxEntry) => {
    if (entry.envelope.kind === "give") awaitDelivery(entry.key);
    changed(entry);
  };
  const entry = await box.send(inbox, envelope, chatKey, { ...kept, onWritten });
  changed(entry);
  if (chatKey && envelope.kind === "note" && options.keepKey !== false) void openGivenLines(chatKey);
  return entry;
}

/** Tries every undelivered envelope now. */
export async function retryNow(): Promise<void> {
  const box = await giverOutbox();
  for (const entry of await box.flush()) changed(entry);
}

const pubs = new Map<string, string>();
/** The conversation's id on the giver's device: the chat key's public half (store/db.ts `HeardRecord.thread`). */
function threadOf(chatKey: Hex): string {
  let pub = pubs.get(chatKey);
  if (!pub) {
    pub = publicKeyOf(chatKey).toLowerCase();
    pubs.set(chatKey, pub);
  }
  return pub;
}

/** `thread` → how many callers read it now, how many of them show it to the person, and how to stop listening. */
const hearing = new Map<string, { readers: number; shown: number; stop: () => void }>();

/**
 * A reply that came while its conversation was on no screen is on the device and not read: a mark
 * said then would keep the notification for it, and the next ones, from ringing (notify.ts). Its
 * wrap waits in the held record until the conversation is shown.
 */
async function leaveUnread(thread: string, wrap: string): Promise<void> {
  const record = await heldOf(thread);
  if (record) await keepHeld({ ...record, unread: [...(record.unread ?? []).filter((one) => one !== wrap), wrap].slice(-8) });
}

async function sayRead(thread: string, chatKey: Hex): Promise<void> {
  const record = await heldOf(thread);
  if (!record?.unread?.length) return;
  const { unread } = record;
  // Empty and not left out: the record is written over the one that stands there (signed-reply.ts `keepHeld`).
  await keepHeld({ ...record, unread: [] });
  for (const wrap of unread) void watchKey("giver", chatKey, { read: wrap });
}

/** Every entry the device's outbox holds now, whichever tab wrote it. */
export async function outboxNow(): Promise<OutboxEntry[]> {
  return (await giverOutbox()).list();
}

/**
 * Listens on a Give's chat key while anything on screen reads its conversation: once per
 * conversation, however many places show it, over the giver's connection to each relay. No `since`: the key was made for this Give, so
 * nothing older can be addressed to it, and a floor on the sender's time would drop the replies of
 * a raiser whose clock runs behind. With `unseen` the caller only waits for a signed reply
 * (release.ts): what comes is kept on the device and not counted as read.
 */
export function listenFor(chatKey: Hex, inbox: Hex, hand: HandRef, options: { unseen?: boolean } = {}): () => void {
  const thread = threadOf(chatKey);
  let entry = hearing.get(thread);
  if (!entry) {
    const stop = transportOf().listen(chatKey, (envelope, from, meta) => {
      // Only the Hand's own inbox key is the raiser; anything else addressed to the key is a stranger's.
      if (!fromInbox(from, inbox) || envelope.kind !== "note" || !envelope.text || !sameHand(envelope.hand, hand)) return;
      void hear(thread, { id: meta.id, text: envelope.text, at: meta.at, live: meta.live, ...(envelope.signedReply ? { signedReply: envelope.signedReply } : {}) }, true).then((first) => {
        if (!first) return;
        // The raiser's own word, read: what comes next may ring again (notify.ts).
        if ((hearing.get(thread)?.shown ?? 0) > 0) void watchKey("giver", chatKey, { read: meta.wrap });
        else void leaveUnread(thread, meta.wrap).catch(() => undefined);
      });
    });
    entry = { readers: 0, shown: 0, stop };
    hearing.set(thread, entry);
  }
  entry.readers++;
  if (!options.unseen) {
    entry.shown++;
    void sayRead(thread, chatKey).catch(() => undefined);
  }
  const mine = entry;
  return () => {
    if (!options.unseen) mine.shown--;
    if (--mine.readers > 0) return;
    hearing.delete(thread);
    mine.stop();
  };
}

/**
 * The raiser's replies to this give: gift wraps to the giver's chat key whose sender is the Hand's
 * own inbox key and whose envelope names this Hand. Each is kept on the device when it first
 * arrives (heard.ts), so the conversation is there after a reload whether or not a relay still
 * has it; while this is on screen the relays are listened to for more.
 */
export function useReplies(chatKey: Hex | undefined, inbox: Hex | undefined, hand: HandRef | undefined): readonly HeardLine[] {
  const thread = chatKey ? threadOf(chatKey) : undefined;
  const replies = useHeard(thread);
  const handKey = hand ? `${hand.chainId}:${hand.core.toLowerCase()}:${hand.handId}` : undefined;
  useEffect(() => {
    if (!chatKey || !thread || !inbox || !hand || config.relays.length === 0) return;
    return listenFor(chatKey, inbox, hand);
    // `hand` by its parts: a new object each render names the same Hand.
  }, [chatKey, thread, inbox, handKey]);
  return replies;
}
