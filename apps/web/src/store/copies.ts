import type { FoundCopy, NostrEvent, OutboxEntry } from "@ahand/deliver";
import { copySecretsOf, describeHand, earlierStoreKeyOf, findLaterHands, handCopyKeys, inboxSecretOf, keyOfSeed, linesKeysOf, readHand, replyAddressOf, replySecretOf, rootKeyOf, rootSeedOf, type CopyKeys, type CopySecrets, type CoreHand, type Described, type LaterHand, type KeysMessage } from "@ahand/sdk";
import { useEffect, useSyncExternalStore } from "react";
import type { Hex } from "viem";
import { privateKeyToAddress } from "viem/accounts";

import { clientOf } from "../chain";
import { config } from "../config";
import { onWake } from "../shell/wake";
import { signText } from "../wallet/text";
import { copiesOf, type CopyRecord, deviceClock, dropCopies, earlierKept, get, handKey, type HandRecord, handsOf, importStoreKey, keepCopy, keepTold, loadPrefs, markStored, onOwnWrite, outboxStore, ownerKey, put, putIfAbsent, setPref, toldHere, turnHere, turnName } from "./db";
import { cleanEntry, cleanRaised } from "./clean";
import { masterFor, provenKeys, tellOpenings, unlockedFor, type KeysSigner, type Unlocked } from "./keys";
import { changeKeys, followTurn, lookMoved, tendWord, type ChangeOutcome, type Moved, type Side } from "./turn";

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
 * account's confirmation and the root key Core keeps, so no key a relay sees stands for the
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
  /** The shelves of the account's earlier keys (store/turn.ts), on this device's own store: what they hold goes over to this one, and then they are let go of. */
  older?: readonly Pick<Shelf, "by" | "ring">[];
  /** Told when a copy another device sealed opened here. */
  proved?: () => void;
  /** Whether the shelf's keys are the account's latest: nothing is given or asked for while they are not. `fresh`: something new is about to go, so an answer from a while ago is not enough. */
  may?: (fresh: boolean) => Promise<boolean>;
  /** The id a record has by what it says. One that is no record of this shelf has none, and one named otherwise is passed over: it would stand in the place of another. */
  idOf(one: Copied): string | undefined;
  /** Whether nothing is lost with a record under earlier keys: what stands here in its name says the same, or is borne out by what the keys alone can't make. `stand`: every record relays hold in its name under the present keys. */
  keeps?(one: Copied, stand: readonly Copied[]): Promise<boolean>;
  /** Of two records with one name, whether the first is to be taken before the second. */
  before?(one: Copied, other: Copied): Promise<boolean>;
  /** Writes what another device put there, or takes it for what is here already, unless it alone is borne out. False: it is not what it says, and is passed over until the next visit. Throws when that could not be told now: it is read again. */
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

/** Reads a shelf from the relays now and gives them nothing: what is on it before its keys are left behind. */
export async function readShelf(shelf: Shelf, live: () => boolean): Promise<"read" | "unread"> {
  return (await round(shelf, live, true).catch(() => undefined)) ?? "unread";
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
    if (live() && !owed) await letGoOlder(shelf).catch(() => undefined); // the next time then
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

/** What this device holds of an account's earlier shelves, opened. */
export async function openOlder(shelf: Pick<Shelf, "older" | "idOf" | "before">): Promise<Copied[]> {
  const out = new Map<string, Copied>();
  for (const older of shelf.older ?? []) {
    const kept = await copiesOf(older.by);
    if (kept.length === 0) continue;
    const { openCopy, publicKeyOf } = await import("@ahand/deliver");
    const byKey = new Map([...(await older.ring()).values()].map((keys) => [publicPart(keys, publicKeyOf), keys]));
    for (const copy of kept) {
      const keys = byKey.get(copy.event.pubkey);
      for (const one of ((keys && openCopy(keys, copy.event)) ?? []) as Copied[]) {
        if (!copy.ids.includes(one?.id) || shelf.idOf(one) !== one.id) continue;
        const had = out.get(one.id);
        if (!had || (await shelf.before?.(one, had))) out.set(one.id, { id: one.id, k: one.k, r: one.r });
      }
    }
  }
  return [...out.values()];
}

/** The copies under earlier keys whose every record relays hold under the present ones: the relays are asked to delete them, and this device lets go of them. */
async function letGoOlder(shelf: Shelf): Promise<void> {
  if (!shelf.older?.length) return;
  const present = (await copiesOf(shelf.by)).filter((copy) => copy.stored);
  const held = new Set(present.flatMap((copy) => copy.ids));
  // One with a record this build passed over stays: a newer build may know it.
  for (const older of shelf.older) {
    const covered = (await copiesOf(older.by)).filter((copy) => !copy.passed && copy.ids.length > 0 && copy.ids.every((id) => held.has(id)));
    if (covered.length === 0) continue;
    const { openCopy, publicKeyOf, signDeletion, storeBlobs } = await import("@ahand/deliver");
    const byPart = (ring: Ring) => new Map([...ring.values()].map((keys) => [publicPart(keys, publicKeyOf), keys]));
    const ring = byPart(await older.ring());
    const byKey = new Map([...ring].map(([key, keys]) => [key, keys.rcpt]));
    const latest = byPart(await shelf.ring());
    const stand = new Map<string, Copied[]>();
    for (const copy of present) {
      const keys = latest.get(copy.event.pubkey);
      for (const one of ((keys && openCopy(keys, copy.event)) ?? []) as Copied[]) if (copy.ids.includes(one?.id)) stand.set(one.id, [...(stand.get(one.id) ?? []), one]);
    }
    // Whoever had the keys may have put another record under the same name: both stay then, for nobody here can say which is whose.
    const gone: CopyRecord[] = [];
    for (const copy of covered) {
      const keys = ring.get(copy.event.pubkey);
      const records = ((keys && openCopy(keys, copy.event)) ?? []) as Copied[];
      const same = await Promise.all(records.map(async (one) => (await shelf.keeps?.(one, stand.get(one.id) ?? [])) ?? true));
      if (records.length > 0 && same.every(Boolean)) gone.push(copy);
    }
    if (gone.length === 0) continue;
    const under = new Map<string, string[]>();
    for (const copy of gone) under.set(copy.event.pubkey, [...(under.get(copy.event.pubkey) ?? []), copy.id]);
    const deletions = [...under].flatMap(([key, ids]) => (byKey.has(key) ? [signDeletion(byKey.get(key)!, ids, nowS(), 1059)] : []));
    for (const relay of new Set(config.relays)) void storeBlobs([relay], deletions).catch(() => undefined);
    await dropCopies(gone.map((copy) => copy.id));
  }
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
  if (!live() || config.relays.length === 0 || !(await syncOn()) || !((await shelf.may?.(false)) ?? true)) return false;
  const { packCopies, publicKeyOf, sealCopy, storeBlobs } = await import("@ahand/deliver");
  const ring = await shelf.ring();
  const now = nowS();
  const kept = await copiesOf(shelf.by);
  const byKey = new Map([...ring.values()].map((keys) => [publicPart(keys, publicKeyOf), keys.rcpt]));
  const covered = new Set(kept.filter((copy) => byKey.has(copy.event.pubkey)).flatMap((copy) => copy.ids));
  const lacking = (await shelf.mine()).filter((one) => !covered.has(one.id));
  if (lacking.length > 0 && !((await shelf.may?.(true)) ?? true)) return false;
  if (!live()) return false; // the account left, its keys changed, or sync was turned off: nothing more goes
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

/** Reads what the relays hold, and gives them what they lack. `only`: it is read and nothing else, whatever the shelf's keys are. */
async function round(shelf: Shelf, live: () => boolean, only = false): Promise<"read" | "unread" | undefined> {
  if (!live() || config.relays.length === 0 || !(await syncOn()) || (!only && !((await shelf.may?.(false)) ?? true))) return;
  const { acksNeeded, openCopy, publicKeyOf, readCopies, sealCopy, tendBlobs } = await import("@ahand/deliver");
  const given = only ? undefined : giveShelf(shelf, live);
  const ring = await shelf.ring();
  const byKey = new Map([...ring].map(([at, keys]) => [publicPart(keys, publicKeyOf), { at, keys }]));
  const kept = await copiesOf(shelf.by);
  const now = nowS();
  // A copy is written down as the first relay brings it, one after another: the screens show it then, whatever the slower relays do.
  let [waits, fresh, lost] = [0, 0, false];
  let written = Promise.resolve();
  const take = async ({ event, records }: FoundCopy): Promise<void> => {
    if (!live()) return; // the account left meanwhile
    // Asked of the store now: one this device sealed while the round went on comes back too, and shows nothing.
    if (shelf.proved && !kept.some((copy) => copy.id === event.id) && !(await copiesOf(shelf.by)).some((copy) => copy.id === event.id)) shelf.proved();
    const at = byKey.get(event.pubkey)?.at;
    const ids: string[] = [];
    let passed = false;
    try {
      for (const one of records as Copied[]) {
        if (typeof one?.id !== "string" || typeof one.k !== "string") continue;
        if (shelf.idOf(one) !== one.id) {
          passed = true;
          continue;
        }
        // One whose name is here already is shown to the shelf too: it may be borne out where the first is not.
        if (!(await shelf.write({ ...one, at }))) {
          passed = true;
          continue;
        }
        fresh++;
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
  if (only) return how;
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

/** Where the account's shelf stands here: closed (its keys are), off (the person turned sync off on this device), open; or the account's keys changed on another device, and it waits for the account to confirm the new ones, is being asked, or was refused; or somebody hides from this device whether they changed ("jammed", store/turn.ts), and it waits for the person to change them. */
export type CopyState = "closed" | "off" | "waiting" | "asking" | "refused" | "jammed" | "open";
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
 * Off: every shelf closes at once. What came from the account's other devices stays as it is, and
 * so does what the relays hold, sealed. On: they open again, if the account's keys are open here.
 */
export async function setSync(to: boolean): Promise<void> {
  await setPref("syncOff", to ? undefined : true);
  await syncOn();
  if (to) {
    if (here) await opened(here.signed, here.session);
    return;
  }
  closeShelves();
  jams.clear();
  setState(here ? "off" : "closed");
}

export interface Opening {
  signed: KeysMessage;
  session: Unlocked & { master: Hex };
  /** `ownerKey` of the account. */
  by: string;
  /** The account's name at the turn of its keys: what its shelves are kept under here. */
  name: string;
  secrets: CopySecrets;
  older: { name: string; secrets: CopySecrets }[];
}
/** The shelves of a turn stand under the account's name, and under the turn's from the second on. */
const shelfName = (by: string, turn: number | undefined): string => ((turn ?? 1) > 1 ? turnName(by, turn!) : by);
/** The secrets the account's shelves of earlier turns were made from, with their names. */
async function olderOf(by: string, session: Unlocked): Promise<Opening["older"]> {
  const turns = Object.entries(session.earlier ?? {}).filter(([turn]) => turn !== "0");
  return Promise.all(turns.map(async ([turn, master]) => ({ name: shelfName(by, Number(turn)), secrets: await copySecretsOf(master) })));
}
/** Whose keys are open in this tab, whether or not its shelf is. */
let here: Opening | undefined;
let account: Shelf | undefined;

function shelfOf(at: Opening): Shelf {
  const ours = (r: HandRecord) => r.chainId === at.signed.chainId && r.core?.toLowerCase() === at.signed.core.toLowerCase() && r.raiser?.toLowerCase() === at.signed.raiser.toLowerCase();
  const ringFrom = async (from: Hex) => ringOf(from, await coreHands(at.signed.chainId, at.signed.core, at.signed.raiser, (await handsOf(at.signed.raiser)).filter(ours).map((r) => r.handId)));
  return {
    by: at.name,
    ring: () => ringFrom(at.secrets.raised),
    older: at.older.map(({ name, secrets }) => ({ by: name, ring: () => ringFrom(secrets.raised) })),
    proved: () => void provenKeys(at.by),
    may: (fresh) => areLatest(at, "raised", () => void syncAccount(), fresh ? FRESH_MS : undefined),
    idOf(one) {
      const r = one.k === "raised" ? cleanRaised(one.r) : undefined;
      return r && ours(r) ? `raised:${r.intent}` : undefined;
    },
    async mine() {
      const hands = (await handsOf(at.signed.raiser)).filter(ours);
      const roots = new Map((await coreHands(at.signed.chainId, at.signed.core, at.signed.raiser)).map((hand) => [hand.handId.toString(), hand.rootKey.toLowerCase()]));
      // Once the network has it: a raise that was refused is nobody's Hand.
      const whole = await Promise.all(hands.filter((r) => !r.sealed && r.title !== "" && r.n >= 0 && roots.has(r.handId ?? "")).map((r) => withItsKeys(r, at.session)));
      return whole.flatMap((one) => {
        if (!one) return [];
        const { came: _came, ...r } = one;
        return [{ id: `raised:${r.intent}`, k: "raised", r, at: roots.get(r.handId!)! }];
      });
    },
    async keeps(one) {
      const r = one.k === "raised" ? cleanRaised(one.r) : undefined;
      const now = r && (await get("hands", r.intent));
      if (!now || now.sealed) return false;
      return now.came !== true || JSON.stringify(cleanRaised(now)) === JSON.stringify(r) || (await standsUnderItsKey(now, at));
    },
    async write(one) {
      const r = one.k === "raised" ? cleanRaised(one.r) : undefined;
      if (!r || !ours(r)) return false;
      const now = await get("hands", r.intent);
      // This device's own Hand, come back: it has it already.
      if (now && now.came !== true) return true;
      if (!(await isRaised(r, at))) return false;
      if (!(await putIfAbsent("hands", r)) && now && !now.sealed && !(await standsUnderItsKey(now, at)) && (await standsUnderItsKey(r, at))) await put("hands", r);
      return true;
    },
  };
}

/**
 * A Hand's record as another device can open it: one whose keys are from an earlier confirmation
 * carries them, so a device that hears the present one alone has them too. Undefined when that
 * confirmation was not heard here.
 */
export async function withItsKeys(r: HandRecord, session: Unlocked): Promise<HandRecord | undefined> {
  if (r.inboxSecret !== undefined || (r.turn ?? 0) === (session.turn ?? 0)) return r;
  const master = masterFor(session, r);
  if (!master) return undefined;
  const [inboxSecret, replySecret, seed] = await Promise.all([inboxSecretOf(master, r.book, r.n), replySecretOf(master, r.book, r.n), rootSeedOf(master, r.book, r.n)]);
  return { ...r, inboxSecret, replySecret, seed };
}

/** Whether a Hand's record gives the very key the Hand stands under in Core, so its link can be made from it. One that carries the inbox secret alone opens the answers, and may have been written by whoever had the keys. */
async function standsUnderItsKey(r: HandRecord, at: Pick<Opening, "signed" | "session">): Promise<boolean> {
  const root = (await readHand(clientOf(r.chainId), at.signed.core, BigInt(r.handId!))).coreHand.rootKey.toLowerCase();
  if (r.seed !== undefined) return root === privateKeyToAddress(keyOfSeed(r.seed)).toLowerCase();
  const master = masterFor(at.session, r);
  return master !== undefined && root === (await rootKeyOf(master, r.book, r.n)).toLowerCase();
}

/** Whether a Hand another device wrote down is the one Core keeps: raised by this account, under the keys the record stands for, and with these very words. */
export async function isRaised(r: HandRecord, at: Pick<Opening, "signed" | "session">, read: (handId: bigint) => Promise<{ coreHand: Pick<CoreHand, "raiser" | "rootKey" | "dataHash"> }> = (handId) => readHand(clientOf(r.chainId), at.signed.core, handId)): Promise<boolean> {
  if (!r.handId || r.n < 0 || !r.title) return false;
  const { coreHand } = await read(BigInt(r.handId));
  // The account wrote this Hand down once it was up: a node that knows none under the number is behind, and its answer is no answer.
  if (BigInt(coreHand.raiser) === 0n) throw new Error("the node has no such Hand yet");
  if (coreHand.raiser.toLowerCase() !== at.signed.raiser.toLowerCase()) return false;
  try {
    const root = coreHand.rootKey.toLowerCase();
    const master = masterFor(at.session, r);
    // A record that carries the Hand's own secrets needs no master; for any other the root key is the master's.
    if (r.inboxSecret === undefined && (!master || root !== (await rootKeyOf(master, r.book, r.n)).toLowerCase())) return false;
    if (r.seed !== undefined && root !== privateKeyToAddress(keyOfSeed(r.seed)).toLowerCase()) return false;
    return (await describedOf(r, at.session, coreHand.dataHash)) !== undefined;
  } catch {
    return false; // words or keys that make no Hand
  }
}

/**
 * The description a Hand's record stands for, made again from the raiser's own words and the
 * Hand's keys (its own secrets where the record carries them, else the master of its turn), the
 * one of its three shapes whose dataHash is `dataHash`: undefined when none is. A Hand raised where
 * no relay was set up names no inbox, and an older one no reply key; so a record with neither the
 * secrets nor a master here is tried in that shape alone, from its words. Throws for words or keys
 * that make no Hand.
 */
export async function describedOf(r: HandRecord, session: Pick<Unlocked, "master" | "turn" | "earlier"> | undefined, dataHash: Hex): Promise<Described | undefined> {
  const master = session && masterFor(session, r);
  const inboxSecret = r.inboxSecret ?? (master && (await inboxSecretOf(master, r.book, r.n)));
  const inbox = inboxSecret ? ((await import("@ahand/deliver")).publicKeyOf(inboxSecret) as Hex) : undefined;
  const secret = inbox ? (r.replySecret ?? (master && (await replySecretOf(master, r.book, r.n)))) : undefined;
  const reply = secret && replyAddressOf(secret);
  for (const names of [...(inbox && reply ? [{ inbox, reply }] : []), ...(inbox ? [{ inbox }] : []), {}]) {
    const described = describeHand({ mode: r.mode, title: r.title, ...(r.content !== undefined ? { content: r.content } : {}), ...(r.salt && r.mode !== "public" ? { salt: r.salt } : {}), ...names });
    if (described.dataHash.toLowerCase() === dataHash.toLowerCase()) return described;
  }
  return undefined;
}

/** Others that open with the account's shelf and close with it (the helper's side, helped.ts). */
export interface Follower {
  opened(at: Opening): void;
  /** Reads the whole of its shelf now, whatever screen is open, and gives nothing. */
  readAll(): Promise<"read" | "unread">;
  closed(): void;
}
const followers: Follower[] = [];
export function followAccount(one: Follower): void {
  followers.push(one);
}

/**
 * The account's keys opened here, and its shelves with them: what this device has of them is shown at
 * once.
 */
async function opened(signed: KeysMessage, session: Unlocked): Promise<void> {
  const { master } = session;
  if (!master) return;
  const by = ownerKey(signed.chainId, signed.core, signed.raiser);
  const at: Opening = { signed, session: { ...session, master }, by, name: shelfName(by, session.turn), secrets: await copySecretsOf(master), older: await olderOf(by, session) };
  if (unlockedFor(signed.chainId, signed.core, signed.raiser)?.master !== master) return; // the account left, or went over once more
  // The same account under other keys, or once more: its shelves are others now, and a conversation's stays as it is.
  if (account) for (const one of followers) one.closed();
  account = undefined;
  here = at;
  // Heard on an earlier visit, and not gone over to yet.
  const told = await toldHere(signed.raiser, by).catch(() => undefined);
  if (here !== at) return;
  moved = told && session.turn !== undefined && told.turn > session.turn ? told : undefined;
  jams.clear();
  if (config.relays.length === 0) return;
  if (!(await syncOn())) return here === at ? setState("off") : undefined;
  if (here !== at) return;
  account = shelfOf(at);
  setState(moved ? "waiting" : "open");
  for (const one of followers) one.opened(at);
  void syncAccount();
}

/** Done once the keys that opened last are this module's too. */
let ready: Promise<void> = Promise.resolve();
/** What the account said of its keys on another device, while this one has not gone over. */
let moved: Moved | undefined;
const looks = new WeakMap<Opening, Map<Side, { at: number; latest: Promise<boolean> }>>();
/** An answer older than this is asked for again: a page may stand open for days (ms). */
const LOOK_AGAIN_MS = 10 * 60_000;
/** The same before something new goes. */
export const FRESH_MS = 30_000;
/** The sides where so much lies in the word's place that it can't be seen. */
const jams = new Set<Side>();
/** Whether what stands open here may still be written to: not once the account said that its keys changed. */
export const stillOurs = (): boolean => moved === undefined;
/** Another tab of this device went over to later keys. */
const wentOver = async ({ by, signed, session: { turn } }: Opening): Promise<boolean> => turn !== undefined && (await turnHere(signed.raiser, by).catch(() => turn)) > turn;
/**
 * Whether the keys that are open are the account's latest (store/turn.ts), asked for each side apart
 * and again after a while: nothing is given to a shelf or asked of it before. False: they changed on another
 * device, and the account is to confirm the new ones, or nobody can say (too few relays answered, or
 * the place is flooded); then `again` is called after a while. An account's own secret has no turns.
 */
export async function areLatest(at: Opening, side: Side, again: () => void = () => undefined, within = LOOK_AGAIN_MS): Promise<boolean> {
  const over = await wentOver(at);
  if (moved || here !== at) return false;
  const sides = looks.get(at) ?? new Map<Side, { at: number; latest: Promise<boolean> }>();
  looks.set(at, sides);
  const known = sides.get(side);
  if (known && !over && deviceClock() - known.at < within) return (await known.latest) && stillOurs();
  const look = (async () => {
    const { turn } = at.session;
    const jam = () => {
      if (here !== at || moved) return;
      jams.add(side);
      if (state === "open") setState("jammed");
    };
    let found = turn === undefined ? "here" : await lookMoved(at.signed, at.secrets[side], turn, jam).catch(() => "unread" as const);
    if (here !== at || moved) return false;
    if (found === "here" && over) found = "unread"; // the word is there, and these relays have lost it
    if (found === "jammed") jam();
    else if (jams.delete(side) && jams.size === 0 && state === "jammed") setState("open");
    if (found === "here") {
      void tend(at, side).catch(() => undefined);
      return true;
    }
    if (found === "unread" || found === "jammed") {
      settleShelf(side === "raised" ? at.name : `given:${at.name}`, "unread");
      setTimeout(() => {
        sides.delete(side);
        if (here === at) again();
      }, ASKED_AGAIN_MS);
      return false;
    }
    moved = found;
    await keepTold(at.signed.raiser, at.by, found).catch(() => undefined); // this tab knows it all the same
    if (here !== at) return false;
    if (await syncOn()) setState("waiting");
    return false;
  })();
  sides.set(side, { at: deviceClock(), latest: look });
  return look;
}

/** The word that the keys changed is looked after by every device that went over. */
async function tend(at: Opening, side: Side): Promise<void> {
  const { master, turn } = at.session;
  if (turn === undefined || at.older.length === 0) return;
  const kept = await earlierKept(at.by, turn, await importStoreKey(await earlierStoreKeyOf(master)));
  if (kept?.moved) await tendWord({ turn, said: kept.moved }, at.secrets[side], at.older.map((one) => one.secrets[side]));
}

/** Asks the account to confirm the keys it went over to on another device. True once this one has gone over too. */
export async function askMoved(): Promise<boolean> {
  const [at, to] = [here, moved];
  if (!at || !to || state === "asking") return false;
  setState("asking");
  const outcome = await followTurn(at.signed, to, { text: signText }).catch(() => ({ ok: false as const }));
  // Gone over: `opened` was told, and says where the shelf stands now.
  if (outcome.ok) await ready;
  else if (here === at) setState((await syncOn()) ? "refused" : "off");
  return outcome.ok;
}

/**
 * Changes the account's keys (store/turn.ts `changeKeys`). Both shelves are read first: from then on no
 * device reads the earlier ones, and what only they hold must be here to go over. "unread": too few
 * relays answered to say that all of it is. Whoever has the keys can bring that about, so the person may go on
 * without it (`anyway`), and whether the keys changed elsewhere need not be known: the next turn is the same for all.
 */
export function changeAccountKeys(sign: KeysSigner, anyway = false): Promise<ChangeOutcome> {
  // One at a time: a second press, or the control drawn anew while one is under way, waits for that one.
  if (changing) return changing;
  const mine: Promise<ChangeOutcome> = changeOnce(sign, anyway).finally(() => {
    if (changing === mine) changing = undefined;
  });
  changing = mine;
  return mine;
}

/** The change under way, if one is: a control drawn while it goes (the person sheet's settings shut and opened again) shows it. */
export function keysChanging(): Promise<ChangeOutcome> | undefined {
  return changing;
}

let changing: Promise<ChangeOutcome> | undefined;

async function changeOnce(sign: KeysSigner, anyway: boolean): Promise<ChangeOutcome> {
  await ready;
  const [at, shelf] = [here, account];
  // They changed elsewhere already: this device goes over to those.
  const follow = async (): Promise<ChangeOutcome> => ((await askMoved()) ? { ok: true } : { ok: false, reason: "failed" });
  if (moved) return follow();
  if (!at || !shelf) return { ok: false, reason: "no-keys" };
  wanted = true;
  const read = await Promise.all([readShelf(shelf, () => account === shelf), ...followers.map((one) => one.readAll())]);
  if (moved) return follow();
  if (here !== at) return { ok: false, reason: "no-keys" };
  if (!anyway && read.includes("unread")) return { ok: false, reason: "unread" };
  const outcome = await changeKeys(at.signed, sign).catch(() => ({ ok: false, reason: "failed" }) as const);
  // This tab may have heard its own word from one relay while others were still given it, and gone over by that: the change is made.
  const over = (unlockedFor(at.signed.chainId, at.signed.core, at.signed.raiser)?.turn ?? 0) > (at.session.turn ?? Infinity);
  if (outcome.ok || over) await ready;
  return over ? { ok: true } : outcome;
}

/** How long a raise waits to hear whether the account's keys changed elsewhere (ms). */
const LATEST_WAIT_MS = 4_000;
/**
 * Before a Hand's keys are made: whether these are the account's latest, as far as the relays say in a
 * few seconds. "changed": not, and the account did not confirm the new ones. "jammed": somebody hides it.
 */
export async function latestKeys(): Promise<"latest" | "changed" | "jammed"> {
  await ready;
  const at = here;
  if (at && config.relays.length > 0 && (await syncOn())) await Promise.race([areLatest(at, "raised", undefined, FRESH_MS), new Promise((resolve) => setTimeout(resolve, LATEST_WAIT_MS))]);
  // Gone over to what was heard of: they may have changed once more since, so it is asked of those too.
  if (moved) return (await askMoved()) ? latestKeys() : "changed";
  if (at && (await wentOver(at))) return "changed";
  return jams.size > 0 ? "jammed" : "latest";
}

/**
 * The shelf is read and written only once a screen of the raiser's side was shown in this tab. An
 * account's keys may open elsewhere, on the screen of an answer just sent: a read of the raiser's
 * shelf in that second would tell a relay whose answer it was. `on` false: not shown yet (the
 * viewer's own sheet over a screen of the helper's side, shell/PersonSheet.tsx).
 */
let wanted = false;
export function useRaisedCopies(on = true): void {
  useEffect(() => {
    if (wanted || !on) return;
    wanted = true;
    for (const listener of [...stateListeners]) listener();
    void syncAccount();
  }, [on]);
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
  const [shelf, at] = [account, here];
  if (!shelf || !wanted || !at || !(await syncOn()) || !(await areLatest(at, "raised", () => void syncAccount()))) return;
  await syncShelf(shelf, () => account === shelf && stillOurs());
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
    const master = masterFor(at.session, r);
    const secret = r.inboxSecret ?? (master && (await inboxSecretOf(master, r.book, r.n)));
    if (secret) await openLines(secret, (entry) => entry.envelope.kind === "note" && entry.chatKey === undefined && entry.envelope.hand.handId === handId && entry.envelope.hand.chainId === r.chainId && entry.envelope.hand.core.toLowerCase() === at.signed.core.toLowerCase());
  }
}

/** Tells every screen that reads the device's store that something came, or went with its account. */
export function tellCopies(): void {
  for (const listener of [...listeners]) listener();
}

function left(raiser: string): void {
  if (!here?.by.endsWith(`:${raiser.toLowerCase()}`)) return;
  here = undefined;
  moved = undefined;
  // A change it began, whose window may never answer, holds back none begun after.
  changing = undefined;
  jams.clear();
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
      idOf(one) {
        const entry = one.k === "line" ? cleanEntry(one.r) : undefined;
        return entry?.id ? `line:${entry.id}` : undefined;
      },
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
  opened: (signed, session) => void (ready = opened(signed, session).catch(() => undefined)),
  forgotten: left,
});
