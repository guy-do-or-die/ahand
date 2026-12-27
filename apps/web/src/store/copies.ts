import type { FoundCopy, NostrEvent, OutboxEntry } from "@ahand/deliver";
import { copySecretsOf, copyStoreKeyOf, copyText, describeHand, findLaterHands, handCopyKeys, inboxSecretOf, linesKeysOf, readHand, replyAddressOf, replySecretOf, rootKeyOf, type CopyKeys, type CopySecrets, type CoreHand, type LaterHand, type KeysMessage } from "@ahand/sdk";
import { useEffect, useSyncExternalStore } from "react";
import type { Hex } from "viem";

import { clientOf } from "../chain";
import { config } from "../config";
import { onWake } from "../shell/wake";
import { signText } from "../wallet/text";
import { copiesOf, copyKeysKept, deviceClock, dropCopies, dropCopyKeys, handKey, handsOf, importStoreKey, keepCopy, keepCopyKeys, markStored, onOwnWrite, outboxStore, loadPrefs, ownerKey, putIfAbsent, setPref, type CopyRecord, type HandRecord } from "./db";
import { cleanEntry, cleanRaised } from "./clean";
import { tellOpenings } from "./keys";

/**
 * What a person's devices keep, on every one of them.
 *
 * A shelf is a set of records sealed under keys only the person's devices can make and given to the
 * relays (packages/deliver copy.ts). A record is added and never changed. The device keeps each
 * signed event too, and gives it back to a relay that lost it. `sync` is the one operation: read
 * what the relays hold, write what is new here, send what they lack. It may run at any moment and
 * any number of times.
 *
 * Two shelves. The account's holds the Hands it raised: their words and their place in the book of
 * the device that raised them. Each Hand's record stands under keys of its own, made from the
 * account's two confirmations and the root key Core keeps, so no key a relay sees stands for the
 * account. A conversation's holds the person's own lines in it, and its keys come from the key the
 * conversation is written with.
 */

export interface Copied {
  id: string;
  k: string;
  r: unknown;
  /** Which of the shelf's keys it stands under (a Hand's root key); said by where it lies, never written in it. */
  at?: string;
}
/** A shelf's keys, by what `Copied.at` says. */
export type Ring = Map<string, Required<CopyKeys>>;

export interface Shelf {
  /** Whose the events are in this device's `copies` store. */
  by: string;
  /** Every key its records may stand under, on this device or another. */
  ring(): Promise<Ring>;
  /** False: what is here is given to the relays, and nothing is asked of them. */
  reads?: () => boolean;
  /** What is read may show that there are more keys to ask for (`helped.ts`): each relay is then asked for those too, in the same round. */
  grows?: true;
  /** Whether a read that too few relays answered is asked again by itself. False: a later visit asks. */
  waited?: () => boolean;
  /** Every record of this device that belongs on the shelf. */
  mine(): Promise<Copied[]>;
  /** Writes what another device put there. False: it is not what it says, and is passed over until the next visit. Throws when that could not be told now: it is read again. */
  write(one: Copied): Promise<boolean>;
}

/** An event is made anew when it has this long left with the relays (seconds). */
const RENEW = 60 * 86_400;
const DAY = 86_400;
const nowS = () => Math.floor(deviceClock() / 1000);

const listeners = new Set<() => void>();
/** Calls `listener` when records of another device were written here. */
export function onCopies(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/* ───────────────────────────────────────────────────── one shelf's sync ── */

/** What each relay was asked for in this page's life: a relay that was silent is asked from the start again, and it alone. */
const reads = new Map<string, Map<string, { full: number; last: number; keys: Set<string> }>>();
/** The key of a shelf that has one only. */
export const ONE = "";
/** A shelf of many keys is asked for no oftener than this (seconds). */
const REST = 30;
/** A shelf too few relays answered about is asked again after this long by itself. */
const ASKED_AGAIN_MS = 30_000;
const again = new Map<string, ReturnType<typeof setTimeout>>();
// By the shelf itself and not by whose it is: one that closed and opened again waits for no round of the closed one.
const running = new WeakMap<Shelf, { run: Promise<void>; again: boolean }>();

/** One round at a time for a shelf; what is asked meanwhile is one more round after it, and what was written meanwhile is given at once. */
export function syncShelf(shelf: Shelf, live: () => boolean = () => true): Promise<void> {
  const now = running.get(shelf);
  if (now) {
    now.again = true;
    void giveShelf(shelf, live);
    return now.run;
  }
  const state = { run: Promise.resolve(), again: false };
  running.set(shelf, state);
  state.run = (async () => {
    do {
      state.again = false;
      const asked = shelf.reads?.() ?? true;
      const how = await round(shelf, live).catch(() => "unread" as const); // the next wake, or the next write, tries again
      if (!live()) return;
      if (asked && how) settleShelf(shelf.by, how);
      if (how === "unread" && !again.has(shelf.by)) {
        const timer = setTimeout(() => {
          again.delete(shelf.by);
          if (live() && (shelf.waited?.() ?? true)) void syncShelf(shelf, live);
        }, ASKED_AGAIN_MS);
        again.set(shelf.by, timer);
      }
    } while (state.again && live());
  })().finally(() => running.delete(shelf));
  return state.run;
}

/**
 * What is known of each shelf while its account is in. "read": enough relays answered to the end
 * that a copy which counts as stored would have been found, so "nothing here" is true. "unread":
 * they did not, and nothing is claimed. A shelf once read stays so: a later silence takes nothing back.
 */
const settled = new Map<string, "read" | "unread">();
export const shelfSettled = (by: string): "read" | "unread" | undefined => settled.get(by);
export function settleShelf(by: string, how: "read" | "unread"): void {
  if (settled.get(by) === how || settled.get(by) === "read") return;
  settled.set(by, how);
  for (const listener of [...stateListeners]) listener();
}

const until = (copy: CopyRecord) => Number(copy.event.tags.find((tag) => tag[0] === "expiration")?.[1] ?? Infinity);
const publicPart = (keys: Required<CopyKeys>, publicKeyOf: (secret: string) => Hex) => publicKeyOf(keys.rcpt).slice(-64).toLowerCase();

const gives = new WeakMap<Shelf, { now: Promise<void>; next?: Promise<void> }>();
/** Gives the relays what is new here and what they have not taken yet: one at a time for a shelf and never behind a read. Whatever is asked while one goes is one more after it. */
function giveShelf(shelf: Shelf, live: () => boolean): Promise<void> {
  const going = gives.get(shelf);
  if (going?.next) return going.next;
  const run = async () => {
    const owed = await give(shelf, live).catch(() => true);
    if (live()) giveLater(shelf, live, owed);
  };
  const mine: { now: Promise<void>; next?: Promise<void> } = going ?? { now: Promise.resolve() };
  const job = mine.now.then(() => {
    mine.now = job;
    delete mine.next;
    return run();
  });
  if (going) mine.next = job;
  else mine.now = job;
  gives.set(shelf, mine);
  void job.then(() => gives.get(shelf) === mine && mine.now === job && !mine.next && gives.delete(shelf));
  return job;
}

/** What the relays did not keep is given again by itself, after a pause that doubles up to `MOST_WAIT_MS`: a relay that refuses is not pressed. */
const FIRST_WAIT_MS = 30_000;
const MOST_WAIT_MS = 15 * 60_000;
const owing = new WeakMap<Shelf, { wait: number; timer?: ReturnType<typeof setTimeout> }>();
function giveLater(shelf: Shelf, live: () => boolean, owed: boolean): void {
  if (!owed) {
    clearTimeout(owing.get(shelf)?.timer);
    owing.delete(shelf);
    return;
  }
  const at = owing.get(shelf) ?? { wait: FIRST_WAIT_MS };
  owing.set(shelf, at);
  if (at.timer !== undefined) return;
  at.timer = setTimeout(() => {
    delete at.timer;
    at.wait = Math.min(at.wait * 2, MOST_WAIT_MS);
    if (live()) void giveShelf(shelf, live);
  }, at.wait);
}

/** Events that went in a group the relays did not keep whole: sent one by one from then on, so one that no relay takes holds back no other. */
const apart = new Set<string>();

/** Resolves with whether something is left that the relays did not keep. */
async function give(shelf: Shelf, live: () => boolean): Promise<boolean> {
  if (!live() || config.relays.length === 0 || !(await syncOn())) return false;
  const { packCopies, publicKeyOf, sealCopy, storeBlobs } = await import("@ahand/deliver");
  const ring = await shelf.ring();
  const now = nowS();
  const kept = await copiesOf(shelf.by);
  const covered = new Set(kept.flatMap((copy) => copy.ids));
  const lacking = (await shelf.mine()).filter((one) => !covered.has(one.id));
  if (!live()) return false; // the account left, or sync was turned off: nothing more goes
  const byKey = new Map([...ring.values()].map((keys) => [publicPart(keys, publicKeyOf), keys.rcpt]));
  // What was written down before and no relays are known to hold goes again, every time, until they do.
  const due = kept.filter((copy) => !copy.stored && until(copy) > now && byKey.has(copy.event.pubkey)).map((copy) => copy.event);
  for (const [at, keys] of ring) {
    for (const group of packCopies(lacking.filter((one) => (one.at ?? ONE) === at).map(({ id, k, r }) => ({ id, k, r }))).groups) {
      const event = sealCopy(keys, group, now);
      // Written down before it is sent: a page that closes now leaves the next one to give it.
      await keepCopy({ id: event.id, by: shelf.by, event, ids: group.map((one) => one.id) });
      due.push(event);
    }
  }
  const groups = due.filter((event) => apart.has(event.id)).map((event) => [event]);
  const whole = due.filter((event) => !apart.has(event.id));
  for (let i = 0; i < whole.length; i += 8) groups.push(whole.slice(i, i + 8));
  let owed = false;
  for (const some of groups) {
    if (!live() || !(await syncOn())) return false;
    // An OK is not storage: only what relays served back counts.
    const { ok } = await storeBlobs(config.relays, some, { as: some.map((event) => byKey.get(event.pubkey)!) });
    if (ok) await markStored(some.map((event) => event.id));
    else owed = true;
    for (const { id } of some) if (ok) apart.delete(id);
    else apart.add(id);
  }
  return owed;
}

async function round(shelf: Shelf, live: () => boolean): Promise<"read" | "unread" | undefined> {
  if (!live() || config.relays.length === 0 || !(await syncOn())) return;
  const { acksNeeded, openCopy, publicKeyOf, readCopies, sealCopy, tendBlobs } = await import("@ahand/deliver");
  const given = giveShelf(shelf, live);
  const ring = await shelf.ring();
  const byKey = new Map([...ring].map(([at, keys]) => [publicPart(keys, publicKeyOf), { at, keys }]));
  const kept = await copiesOf(shelf.by);
  const now = nowS();
  const covered = new Set(kept.flatMap((copy) => copy.ids));
  // A copy is written down as the first relay brings it, one after another: the screens show it then, whatever the slower relays do.
  let [waits, fresh, lost] = [0, 0, false];
  let written = Promise.resolve();
  const take = async ({ event, records }: FoundCopy): Promise<void> => {
    if (!live()) return; // the account left meanwhile
    const at = byKey.get(event.pubkey)?.at;
    const ids: string[] = [];
    let passed = false;
    try {
      for (const one of records as Copied[]) {
        if (typeof one?.id !== "string" || typeof one.k !== "string") continue;
        if (!covered.has(one.id)) {
          if (!(await shelf.write({ ...one, at }))) {
            passed = true;
            continue;
          }
          covered.add(one.id);
          fresh++;
        }
        ids.push(one.id);
      }
    } catch {
      lost = true; // not kept: read again from the start next time
      return;
    }
    const before = kept.findIndex((one) => one.id === event.id);
    // One a relay brought is held by it; one of this device's own stays as it was.
    const stored = before < 0 || kept[before]!.stored;
    const copy: CopyRecord = { id: event.id, by: shelf.by, event, ids, ...(stored ? { stored } : {}), ...(passed ? { passed: true as const } : {}) };
    if (before < 0) kept.push(copy);
    else kept[before] = copy;
    await keepCopy(copy);
  };
  const known = new Set(kept.map((copy) => copy.id));
  const onCopy = (copy: FoundCopy) => {
    if (known.has(copy.event.id)) return; // two relays brought it in the same moment
    known.add(copy.event.id);
    waits++;
    written = written.then(() => take(copy)).catch(() => void (lost = true)).then(() => {
      if (--waits > 0 || fresh === 0 || !live()) return;
      fresh = 0;
      for (const listener of [...listeners]) listener();
    });
  };
  const before = reads.get(shelf.by) ?? new Map<string, { full: number; last: number; keys: Set<string> }>();
  let how: "read" | "unread" | undefined;
  /** What each relay that was asked for everything, and answered, holds. */
  const held = new Map<string, Set<string>>();
  if (shelf.reads?.() ?? true) {
    // A record that was passed over once is put to the shelf again on each visit: the build, or the node that was asked, may have been behind.
    if (before.size === 0) for (const copy of [...kept]) {
      const own = copy.passed && byKey.get(copy.event.pubkey);
      const records = own && openCopy(own.keys, copy.event);
      if (records) await take({ event: copy.event, records });
    }
    const relaysOf = [...new Set(config.relays)];
    const silent = new Set<string>();
    /** The keys each relay was asked for in full or since its last read. */
    const asked = new Map<string, Set<string>>();
    /** Everything read so far is written down, and the keys it shows to be next are among those asked for. */
    const grow = async () => {
      await written;
      if (!shelf.grows || !live()) return;
      for (const [at, keys] of await shelf.ring()) {
        ring.set(at, keys);
        byKey.set(publicPart(keys, publicKeyOf), { at, keys });
      }
    };
    // Each relay goes at its own pace: one that drips holds back what no other brought.
    const ask = async (relay: string): Promise<void> => {
      const was = before.get(relay);
      if (ring.size > 100 && was && now - was.last < REST && [...ring.keys()].every((at) => was.keys.has(at))) return void asked.set(relay, new Set(ring.keys()));
      // Each key once in this page's life and all of them once a day, then only what was made since: a copy is back-dated up to two days.
      const full = !was || now - was.full > DAY;
      for (;;) {
        const had = asked.get(relay);
        const [unread, seen]: Required<CopyKeys>[][] = [[], []];
        for (const [at, keys] of ring) if (!had?.has(at)) (!full && was.keys.has(at) ? seen : unread).push(keys);
        if (!live() || unread.length + seen.length === 0) break;
        const going = new Set(ring.keys());
        const [first, later] = await Promise.all([
          unread.length > 0 ? readCopies([relay], unread, { known, toTheEnd: true, onCopy }) : undefined,
          seen.length > 0 ? readCopies([relay], seen, { known, since: was!.last - 2 * DAY - 900, onCopy }) : undefined,
        ]);
        if (![first, later].every((one) => !one || one.held.has(relay))) return void silent.add(relay);
        asked.set(relay, going);
        if (first && (full || held.has(relay))) held.set(relay, new Set([...(held.get(relay) ?? []), ...first.held.get(relay)!]));
        await grow();
      }
      before.set(relay, { full: full ? now : was.full, last: now, keys: asked.get(relay) ?? new Set(ring.keys()) });
    };
    // A relay that answered early is asked for the keys another one showed to be in use.
    for (let relays = ring.size > 0 ? relaysOf : []; relays.length > 0 && live(); relays = relaysOf.filter((relay) => !silent.has(relay) && [...ring.keys()].some((at) => !asked.get(relay)?.has(at)))) {
      await Promise.all(relays.map(ask));
      await grow();
    }
    const answered = relaysOf.length - silent.size;
    if (!live()) return; // the account left meanwhile
    if (lost) reads.delete(shelf.by);
    else reads.set(shelf.by, before);
    // A copy that counts as stored is on `acksNeeded` relays: with fewer than that silent, one of those that answered has it.
    const relays = relaysOf.length;
    how = !lost && (ring.size === 0 || relays - answered < acksNeeded(relays)) ? "read" : "unread";
    settleShelf(shelf.by, how); // what follows is only given, and the screens need not wait for it
  }
  await given;
  if (!live()) return;
  // What the relays will let go of soon is sealed again under the same key.
  const old = kept.filter((copy) => until(copy) - now < RENEW && byKey.has(copy.event.pubkey));
  if (old.length > 0) {
    const stays = new Set(kept.filter((copy) => !old.includes(copy)).flatMap((copy) => copy.ids));
    for (const copy of old) {
      const { keys } = byKey.get(copy.event.pubkey)!;
      const records = ((openCopy(keys, copy.event) ?? []) as Copied[]).filter((one) => !stays.has(one?.id));
      for (const one of records) stays.add(one?.id);
      const event = records.length > 0 ? sealCopy(keys, records, now) : undefined;
      if (event) await keepCopy({ id: event.id, by: shelf.by, event, ids: records.map((one) => one.id).filter((id) => copy.ids.includes(id)), ...(copy.passed ? { passed: true as const } : {}) });
      await dropCopies([copy.id]);
    }
    await giveShelf(shelf, live);
  }
  // What this device has and a relay that answered does not: given back.
  for (const [relay, ids] of held) {
    const gone = kept.filter((copy) => !ids.has(copy.id) && !old.includes(copy) && byKey.has(copy.event.pubkey)).map((copy) => copy.event);
    for (let i = 0; i < gone.length; i += 8) {
      if (!live()) return;
      const some = gone.slice(i, i + 8);
      await tendBlobs([relay], some, { as: some.map((event) => byKey.get(event.pubkey)!.keys.rcpt) });
    }
  }
  return how;
}

/* ───────────────────────────────────────────────────────── Core's Hands ── */

/** How many of the newest Hands a person's answers are looked for on. An older one is found by its link. */
export const LOOKED_THROUGH = 1000;
const lists = new Map<string, { at: number; hands: Promise<LaterHand[]> }>();
/**
 * Hands Core keeps, by number: an account's own, or everybody's newest. The request for everybody's
 * names nobody. Read again after ten seconds, or at once when `having` names one that was not there.
 */
export async function coreHands(chainId: number, core: Hex, raiser?: Hex, having: readonly (string | undefined)[] = []): Promise<LaterHand[]> {
  const list = await listed(chainId, core, raiser);
  const has = new Set(list.map((hand) => hand.handId.toString()));
  if (having.every((id) => !id || has.has(id))) return list;
  lists.delete(`${chainId}:${core}:${raiser ?? ""}`.toLowerCase());
  return listed(chainId, core, raiser);
}
function listed(chainId: number, core: Hex, raiser?: Hex): Promise<LaterHand[]> {
  const id = `${chainId}:${core}:${raiser ?? ""}`.toLowerCase();
  const had = lists.get(id);
  if (had && deviceClock() - had.at < 10_000) return had.hands;
  const hands = findLaterHands(clientOf(chainId), core, 0n, raiser, { forwarder: config.forwarder ?? null, ...(raiser ? {} : { cap: LOOKED_THROUGH }) }).then((look) => look.run());
  hands.catch(() => lists.delete(id));
  lists.set(id, { at: deviceClock(), hands });
  return hands;
}

const made = new Map<string, Required<CopyKeys>>();
/** The keys of a person's copies on these Hands. */
export async function ringOf(secret: Hex, hands: readonly { rootKey: Hex }[]): Promise<Ring> {
  const ring: Ring = new Map();
  for (const { rootKey } of hands) {
    const at = rootKey.toLowerCase();
    const keys = made.get(secret + at) ?? (await handCopyKeys(secret, rootKey));
    made.set(secret + at, keys);
    ring.set(at, keys);
  }
  return ring;
}

/* ─────────────────────────────────────────────────── the account's shelf ── */

/** Where the account's shelf stands here: closed (its secrets are), off (the person turned sync off on this device), waiting for the account's second confirmation, being asked it, refused, or open. */
export type CopyState = "closed" | "off" | "waiting" | "asking" | "refused" | "open";
let state: CopyState = "closed";
const stateListeners = new Set<() => void>();
function setState(next: CopyState): void {
  state = next;
  for (const listener of [...stateListeners]) listener();
}
export function useCopyState(): CopyState {
  return useSyncExternalStore(
    (listener) => {
      stateListeners.add(listener);
      return () => stateListeners.delete(listener);
    },
    () => state,
    () => state,
  );
}

/**
 * Sync, on unless the person turned it off on this device. A person learns that they need it when
 * the device is gone, and then there is nothing left to turn on. Read from the store before each
 * round, so what one tab was told holds in the others.
 */
let on: boolean | undefined;
export async function syncOn(): Promise<boolean> {
  // A store that cannot be read cannot say the person wants it: nothing leaves then.
  const now = await loadPrefs().then((prefs) => !prefs.syncOff, () => false);
  if (now !== on) {
    on = now;
    for (const listener of [...stateListeners]) listener();
  }
  return now;
}
/** Undefined until the store has answered. */
export function useSyncOn(): boolean | undefined {
  useEffect(() => void syncOn(), []);
  return useSyncExternalStore(
    (listener) => {
      stateListeners.add(listener);
      return () => stateListeners.delete(listener);
    },
    () => on,
    () => on,
  );
}
/**
 * Off: every shelf closes at once and the copy secrets go from this device. What came from the
 * account's other devices stays as it is, and so does what the relays hold, sealed. On: the
 * account is asked its second confirmation again, if its keys are open here.
 */
export async function setSync(to: boolean): Promise<void> {
  await setPref("syncOff", to ? undefined : true);
  await syncOn();
  if (to) {
    if (here) await opened(here);
    return;
  }
  closeShelves();
  setState(here ? "off" : "closed");
  await dropCopyKeys();
}

export interface Opening {
  signed: KeysMessage;
  master: Hex;
  own: boolean;
  by: string;
}
const copyStoreKey = async (at: Opening): Promise<CryptoKey> => importStoreKey(await copyStoreKeyOf(at.master));
/** Whose keys are open in this tab, whether or not its shelf is. */
let here: Opening | undefined;
let account: Shelf | undefined;

function shelfOf(at: Opening, secret: Hex): Shelf {
  const ours = (r: HandRecord) => r.chainId === at.signed.chainId && r.core?.toLowerCase() === at.signed.core.toLowerCase() && r.raiser?.toLowerCase() === at.signed.raiser.toLowerCase();
  return {
    by: at.by,
    ring: async () => ringOf(secret, await coreHands(at.signed.chainId, at.signed.core, at.signed.raiser, (await handsOf(at.signed.raiser)).filter(ours).map((r) => r.handId))),
    async mine() {
      const hands = (await handsOf(at.signed.raiser)).filter(ours);
      const roots = new Map((await coreHands(at.signed.chainId, at.signed.core, at.signed.raiser)).map((hand) => [hand.handId.toString(), hand.rootKey.toLowerCase()]));
      // Once the network has it: a raise that was refused is nobody's Hand.
      return hands.filter((r) => !r.sealed && r.title !== "" && r.n >= 0 && roots.has(r.handId ?? "")).map(({ came: _came, ...r }) => ({ id: `raised:${r.intent}`, k: "raised", r, at: roots.get(r.handId!)! }));
    },
    async write(one) {
      const r = one.k === "raised" ? cleanRaised(one.r) : undefined;
      if (!r || !ours(r) || !(await isRaised(r, at))) return false;
      await putIfAbsent("hands", r);
      return true;
    },
  };
}

/** Whether a Hand another device wrote down is the one Core keeps: raised by this account, under the keys the record stands for, and with these very words. */
export async function isRaised(r: HandRecord, at: Opening, read: (handId: bigint) => Promise<{ coreHand: Pick<CoreHand, "raiser" | "rootKey" | "dataHash"> }> = (handId) => readHand(clientOf(r.chainId), at.signed.core, handId)): Promise<boolean> {
  if (!r.handId || r.n < 0 || !r.title) return false;
  const { coreHand } = await read(BigInt(r.handId));
  // The account wrote this Hand down once it was up: a node that knows none under the number is behind, and its answer is no answer.
  if (BigInt(coreHand.raiser) === 0n) throw new Error("the node has no such Hand yet");
  if (coreHand.raiser.toLowerCase() !== at.signed.raiser.toLowerCase()) return false;
  const { publicKeyOf } = await import("@ahand/deliver");
  try {
    // An account of keys that differ keeps the Hand's own secrets in the record; for any other the root key is the master's.
    if (r.inboxSecret === undefined && coreHand.rootKey.toLowerCase() !== (await rootKeyOf(at.master, r.book, r.n)).toLowerCase()) return false;
    const inbox = publicKeyOf(r.inboxSecret ?? (await inboxSecretOf(at.master, r.book, r.n)));
    const reply = replyAddressOf(r.replySecret ?? (await replySecretOf(at.master, r.book, r.n)));
    // A Hand raised where no relay was set up names no inbox, and an older one no reply key.
    return [{ inbox: inbox as Hex, reply }, { inbox: inbox as Hex }, {}].some((names) => describeHand({ mode: r.mode, title: r.title, ...(r.content !== undefined ? { content: r.content } : {}), ...(r.salt && r.mode !== "public" ? { salt: r.salt } : {}), ...names }).dataHash.toLowerCase() === coreHand.dataHash.toLowerCase());
  } catch {
    return false; // words or keys that make no Hand
  }
}

/** Others that open with the account's shelf and close with it (the helper's side, helped.ts). */
export interface Follower {
  opened(at: Opening, secrets: CopySecrets): void;
  closed(): void;
}
const followers: Follower[] = [];
export function followAccount(one: Follower): void {
  followers.push(one);
}

/**
 * The account's keys opened here. Its shelf opens with the copy keys this device keeps for it; on a
 * device that has none the account is asked its second confirmation, once. Not on /raise: there the
 * account is asked for the raise, and the question waits until the Hand is up (CopyAsk).
 */
async function opened(at: Opening): Promise<void> {
  here = at;
  if (config.relays.length === 0) return;
  if (!(await syncOn())) return here === at ? setState("off") : undefined;
  const keys = (await copyKeysKept(at.by, await copyStoreKey(at)).catch(() => undefined)) ?? (at.own ? await copySecretsOf(at.master, undefined, at.signed) : undefined);
  if (here !== at) return;
  if (keys) return open(at, keys);
  setState("waiting");
  if (!/\/raise$/.test(globalThis.location?.pathname ?? "")) await askSecond();
}

/** Asks the account's second confirmation and opens its shelf. */
export async function askSecond(): Promise<void> {
  const at = here;
  if (!at || state === "asking" || state === "open" || state === "off") return;
  setState("asking");
  const host = new URL(config.site).host;
  const answer = await signText(copyText(host, at.signed)).catch(() => ({ ok: false as const }));
  if (here !== at) return;
  const keys = answer.ok ? await copySecretsOf(at.master, { signature: answer.signature, host }, at.signed).catch(() => undefined) : undefined;
  // Turned off while the window was open: the answer is not used.
  if (here !== at || !(await syncOn())) return;
  if (!keys) return setState("refused");
  await open(at, keys);
}

async function open(at: Opening, keys: CopySecrets): Promise<void> {
  await keepCopyKeys(at.by, keys, await copyStoreKey(at)).catch(() => undefined); // storage refused: asked again on the next visit
  if (!(await syncOn())) return dropCopyKeys(); // turned off meanwhile
  if (here !== at) return;
  account = shelfOf(at, keys.raised);
  setState("open");
  for (const one of followers) one.opened(at, keys);
  await syncAccount();
}

/**
 * The shelf is read and written only once a screen of the raiser's side was shown in this tab. An
 * account's keys may open elsewhere, on the screen of an answer just sent: a read of the raiser's
 * shelf in that second would tell a relay whose answer it was.
 */
let wanted = false;
export function useRaisedCopies(): void {
  useEffect(() => {
    if (wanted) return;
    wanted = true;
    for (const listener of [...stateListeners]) listener();
    void syncAccount();
  }, []);
}

/** How far the read of a shelf has come here: nobody asked for it yet, it is going, it was read to the end once, or too few relays answered to say what is there. */
export type ShelfRead = "idle" | "reading" | "read" | "unread";
/** The raiser's shelf (`helped.ts` has the helper's), once it is open. */
export function useRaisedRead(): ShelfRead {
  return useShelfRead(() => (!wanted ? "idle" : ((account && settled.get(account.by)) ?? "reading")));
}
export function useShelfRead(now: () => ShelfRead): ShelfRead {
  return useSyncExternalStore(
    (listener) => {
      stateListeners.add(listener);
      return () => stateListeners.delete(listener);
    },
    now,
    now,
  );
}

async function syncAccount(): Promise<void> {
  const shelf = account;
  if (!shelf || !wanted || !(await syncOn())) return;
  await syncShelf(shelf, () => account === shelf);
  await giveLines().catch(() => undefined);
}

const linesSeen = new Set<string>();
/**
 * The raiser's lines that got through while no page of their Hand was open, on a retry or after a
 * reload: the inbox secret that finds their shelf is made here, once for each such line.
 */
export async function giveLines(): Promise<void> {
  const at = here;
  if (!at || !account || !wanted || !(await syncOn())) return;
  const box = outboxStore<OutboxEntry & { sealed?: unknown }>();
  const hands = new Map((await handsOf(at.signed.raiser)).filter((r) => r.chainId === at.signed.chainId && r.core?.toLowerCase() === at.signed.core.toLowerCase() && r.n >= 0 && !r.sealed).map((r) => [r.handId, r]));
  const due = new Map<string, HandRecord>();
  for (const key of await box.keys()) {
    const entry = await box.get(key);
    if (!entry?.id || entry.sealed || entry.envelope?.kind !== "note" || entry.chatKey || entry.deliveredAt === undefined || linesSeen.has(entry.id)) continue;
    const { hand } = entry.envelope;
    const record = hand.chainId === at.signed.chainId && hand.core.toLowerCase() === at.signed.core.toLowerCase() ? hands.get(hand.handId) : undefined;
    if (!record) continue;
    linesSeen.add(entry.id);
    due.set(hand.handId, record);
  }
  for (const [handId, r] of due) {
    if (here !== at) return;
    await openLines(r.inboxSecret ?? (await inboxSecretOf(at.master, r.book, r.n)), (entry) => entry.envelope.kind === "note" && entry.chatKey === undefined && entry.envelope.hand.handId === handId && entry.envelope.hand.chainId === r.chainId && entry.envelope.hand.core.toLowerCase() === at.signed.core.toLowerCase());
  }
}

/** Tells every screen that reads the device's store that something came, or went with its account. */
export function tellCopies(): void {
  for (const listener of [...listeners]) listener();
}

function left(raiser: string): void {
  if (!here?.by.endsWith(`:${raiser.toLowerCase()}`)) return;
  here = undefined;
  closeShelves();
  setState("closed");
}

function closeShelves(): void {
  settled.clear();
  reads.clear();
  for (const timer of again.values()) clearTimeout(timer);
  again.clear();
  account = undefined;
  lines.clear();
  made.clear();
  linesSeen.clear();
  for (const one of followers) one.closed();
}

/* ──────────────────────────────────────────── a conversation's own lines ── */

const lines = new Map<string, Shelf>();
/** The conversation opened last: it alone asks silent relays again by itself, the others when they are opened or the page wakes. */
let lastLines: string | undefined;

/**
 * The person's own lines written with `secret` (a Hand's inbox secret, a Give's chat key), on
 * every device that has it. A line goes there once relays took the line itself: until then it is
 * this device's to deliver. `owns` picks the outbox entries that are lines of this conversation.
 */
export async function openLines(secret: Hex, owns: (entry: OutboxEntry) => boolean): Promise<void> {
  if (config.relays.length === 0 || !(await syncOn())) return;
  const { publicKeyOf } = await import("@ahand/deliver");
  const id = `lines:${publicKeyOf(secret).toLowerCase()}`;
  let shelf = lines.get(id);
  if (!shelf) {
    const box = outboxStore<OutboxEntry & { sealed?: unknown }>();
    const ring: Ring = new Map([[ONE, await linesKeysOf(secret)]]);
    const own: Shelf = {
      by: id,
      waited: () => lastLines === id,
      ring: async () => ring,
      async mine() {
        const out: Copied[] = [];
        for (const key of await box.keys()) {
          const entry = await box.get(key);
          if (!entry?.id || entry.sealed || entry.deliveredAt === undefined || entry.envelope?.kind !== "note" || !owns(entry)) continue;
          // What the relays did with the wrap is that device's to know; the key is not said again.
          const { wrap: _wrap, nextTryMs: _next, lastTry: _last, error: _error, chatKey: _key, ...rest } = entry;
          out.push({ id: `line:${entry.id}`, k: "line", r: { ...rest, relays: {}, deliveredAt: 0 } });
        }
        return out;
      },
      async write(one) {
        const entry = one.k === "line" ? cleanEntry(one.r) : undefined;
        if (!entry?.id || entry.envelope.kind !== "note" || entry.chatKey || !owns(entry)) return false;
        // Each line is timed after the last one, so one from years ahead would take every later line there with it.
        if (entry.at > nowS() + 2 * DAY) return false;
        if (lines.get(id) !== own) throw new Error("this conversation was let go of");
        const keys = await box.keys();
        for (const key of keys) if ((await box.get(key))?.id === entry.id) return true;
        // Never in another entry's place, whatever key it names.
        const key = keys.includes(entry.key) ? entry.id : entry.key;
        await box.set(key, { ...entry, key });
        return true;
      },
    };
    shelf = own;
    lines.set(id, own);
  }
  lastLines = id;
  const mine = shelf;
  await syncShelf(mine, () => lines.get(id) === mine);
}

/** Lets go of a conversation's shelf (`thread`: the public half of the key it is written with): its copies leave this device, and a round still going writes nothing more. */
export async function closeLines(thread: string): Promise<void> {
  const id = `lines:${thread.toLowerCase()}`;
  lines.delete(id);
  settled.delete(id);
  reads.delete(id);
  clearTimeout(again.get(id));
  again.delete(id);
  await dropCopies((await copiesOf(id)).map((copy) => copy.id));
}

let soon: ReturnType<typeof setTimeout> | undefined;
onOwnWrite((store) => {
  if (store !== "hands") return;
  clearTimeout(soon);
  soon = setTimeout(() => void syncAccount(), 400);
});
onWake(() => {
  void syncAccount();
  void syncOn().then((may) => {
    if (may) for (const [id, shelf] of lines) void syncShelf(shelf, () => lines.get(id) === shelf);
  });
});
tellOpenings({
  opened: (signed, master, own) => void opened({ signed, master, own, by: ownerKey(signed.chainId, signed.core, signed.raiser) }).catch(() => undefined),
  forgotten: left,
});
