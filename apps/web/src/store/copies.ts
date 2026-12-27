import type { FoundCopy, NostrEvent, OutboxEntry } from "@ahand/deliver";
import { copySecretsOf, copyText, describeHand, findLaterHands, handCopyKeys, inboxSecretOf, linesKeysOf, readHand, replyAddressOf, replySecretOf, rootKeyOf, type CopyKeys, type CopySecrets, type LaterHand, type KeysMessage } from "@ahand/sdk";
import { useEffect, useSyncExternalStore } from "react";
import type { Hex } from "viem";

import { clientOf } from "../chain";
import { config } from "../config";
import { onWake } from "../shell/wake";
import { signText } from "../wallet/text";
import { copiesOf, copyKeysKept, deviceClock, dropCopies, dropCopyKeys, handsOf, keepCopy, keepCopyKeys, onOwnWrite, outboxStore, loadPrefs, ownerKey, putIfAbsent, setPref, type CopyRecord, type HandRecord } from "./db";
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
  /** False: only what is new here is given to the relays, and nothing is asked of them. */
  reads?: () => boolean;
  /** Every record of this device that belongs on the shelf. */
  mine(): Promise<Copied[]>;
  /** Writes what another device put there. False: it is not what it says, and is passed over. Throws when that could not be told now: it is read again. */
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

const reads = new Map<string, { full: number; last: number; keys: Set<string> }>();
/** The key of a shelf that has one only. */
export const ONE = "";
/** A shelf of many keys is asked for no oftener than this (seconds). */
const REST = 30;
const running = new Map<string, { run: Promise<void>; again: boolean }>();

/** One round at a time for a shelf; what is asked meanwhile is one more round after it. */
export function syncShelf(shelf: Shelf, live: () => boolean = () => true): Promise<void> {
  const now = running.get(shelf.by);
  if (now) {
    now.again = true;
    return now.run;
  }
  const state = { run: Promise.resolve(), again: false };
  running.set(shelf.by, state);
  state.run = (async () => {
    do {
      state.again = false;
      const asked = shelf.reads?.() ?? true;
      await round(shelf, live).catch(() => undefined); // the next wake, or the next write, tries again
      if (asked && live()) settleShelf(shelf.by);
    } while (state.again && live());
  })().finally(() => running.delete(shelf.by));
  return state.run;
}

/** The shelves read to the end at least once while their account is in: before that "nothing here" is not known. */
const settled = new Set<string>();
export const shelfSettled = (by: string): boolean => settled.has(by);
export function settleShelf(by: string): void {
  if (settled.has(by)) return;
  settled.add(by);
  for (const listener of [...stateListeners]) listener();
}

const until = (copy: CopyRecord) => Number(copy.event.tags.find((tag) => tag[0] === "expiration")?.[1] ?? Infinity);

async function round(shelf: Shelf, live: () => boolean): Promise<void> {
  if (!live() || config.relays.length === 0) return;
  const { openCopy, packCopies, publicKeyOf, readCopies, sealCopy, storeBlobs, tendBlobs } = await import("@ahand/deliver");
  const ring = await shelf.ring();
  const byKey = new Map([...ring].map(([at, keys]) => [publicKeyOf(keys.rcpt).slice(-64).toLowerCase(), { at, keys }]));
  const kept = await copiesOf(shelf.by);
  const now = nowS();
  const covered = new Set(kept.flatMap((copy) => copy.ids));
  let read: { held: Map<string, Set<string>> } | undefined;
  // A copy is written down as the first relay brings it, one after another: the screens show it then, whatever the slower relays do.
  let [waits, fresh, lost] = [0, 0, false];
  let written = Promise.resolve();
  const take = async ({ event, records }: FoundCopy): Promise<void> => {
    if (!live()) return; // the account left meanwhile
    const at = byKey.get(event.pubkey)?.at;
    const ids: string[] = [];
    try {
      for (const one of records as Copied[]) {
        if (typeof one?.id !== "string" || typeof one.k !== "string") continue;
        if (!covered.has(one.id)) {
          if (!(await shelf.write({ ...one, at }))) continue;
          covered.add(one.id);
          fresh++;
        }
        ids.push(one.id);
      }
    } catch {
      lost = true; // not kept: read again from the start next time
      return;
    }
    const copy = { id: event.id, by: shelf.by, event, ids };
    kept.push(copy);
    await keepCopy(copy);
  };
  const onCopy = (copy: FoundCopy) => {
    waits++;
    written = written.then(() => take(copy)).catch(() => void (lost = true)).then(() => {
      if (--waits > 0 || fresh === 0 || !live()) return;
      fresh = 0;
      for (const listener of [...listeners]) listener();
    });
  };
  let full = false;
  const before = reads.get(shelf.by);
  if (ring.size > 0 && (shelf.reads?.() ?? true) && !(ring.size > 100 && before && now - before.last < REST && [...ring.keys()].every((at) => before.keys.has(at)))) {
    // Each key once in this page's life and all of them once a day, then only what was made since: a copy is back-dated up to two days.
    full = !before || now - before.full > DAY;
    const known = { known: new Set(kept.map((copy) => copy.id)), as: [...ring.values()][0]!.rcpt };
    const unread = [...ring].filter(([at]) => full || !before!.keys.has(at)).map(([, keys]) => keys);
    const seen = full ? [] : [...ring].filter(([at]) => before!.keys.has(at)).map(([, keys]) => keys);
    const [first, later] = await Promise.all([unread.length > 0 ? readCopies(config.relays, unread, { ...known, toTheEnd: true, onCopy }) : undefined, seen.length > 0 ? readCopies(config.relays, seen, { ...known, since: before!.last - 2 * DAY - 900, onCopy }) : undefined]);
    await written;
    if (!live()) return; // the account left meanwhile
    read = { held: first?.held ?? new Map() };
    // Every relay answered, or the next wake asks from the start: the one that was silent may alone hold a copy older than the look back.
    if (lost) reads.delete(shelf.by);
    else if ([first, later].every((one) => !one || one.held.size === config.relays.length)) reads.set(shelf.by, { full: full ? now : before!.full, last: now, keys: new Set(ring.keys()) });
  }
  if (read) settleShelf(shelf.by); // what follows is only given, and the screens need not wait for it
  // What the relays will let go of soon is sealed again, with whatever is new here.
  const old = kept.filter((copy) => until(copy) - now < RENEW && byKey.has(copy.event.pubkey));
  const stays = new Set(kept.filter((copy) => !old.includes(copy)).flatMap((copy) => copy.ids));
  const lacking = new Map<string, Copied>();
  for (const copy of old) {
    const { at, keys } = byKey.get(copy.event.pubkey)!;
    for (const one of (openCopy(keys, copy.event) ?? []) as Copied[]) if (copy.ids.includes(one.id) && !stays.has(one.id)) lacking.set(one.id, { ...one, at });
  }
  for (const one of await shelf.mine()) if (!covered.has(one.id)) lacking.set(one.id, one);
  if (!live()) return; // the account left, or sync was turned off: nothing more goes
  const events: NostrEvent[] = [];
  for (const [at, keys] of ring) {
    for (const group of packCopies([...lacking.values()].filter((one) => (one.at ?? ONE) === at).map(({ id, k, r }) => ({ id, k, r }))).groups) {
      const event = sealCopy(keys, group, now);
      // Written down before it is sent: a page that closes now leaves the next one to give it.
      await keepCopy({ id: event.id, by: shelf.by, event, ids: group.map((one) => one.id) });
      events.push(event);
    }
  }
  const as = [...ring.values()][0]?.rcpt;
  for (let i = 0; i < events.length; i += 8) await storeBlobs(config.relays, events.slice(i, i + 8), { ...(as ? { as } : {}) });
  await dropCopies(old.map((copy) => copy.id));
  // What this device has and a relay that answered does not: given back.
  if (full) for (const [relay, ids] of read?.held ?? []) {
    const lost = kept.filter((copy) => !ids.has(copy.id) && !old.includes(copy)).map((copy) => copy.event);
    for (let i = 0; i < lost.length; i += 8) await tendBlobs([relay], lost.slice(i, i + 8), { ...(as ? { as } : {}) });
  }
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
      const r = one.r as HandRecord;
      if (one.k !== "raised" || !ours(r) || !(await isRaised(r, at))) return false;
      await putIfAbsent("hands", { ...r, came: true });
      return true;
    },
  };
}

/** Whether a Hand another device wrote down is the one Core keeps: raised by this account, under the keys the record stands for, and with these very words. */
async function isRaised(r: HandRecord, at: Opening): Promise<boolean> {
  if (!r.handId || r.n < 0 || !r.title) return false;
  const { coreHand } = await readHand(clientOf(r.chainId), at.signed.core, BigInt(r.handId));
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
  const keys = (await copyKeysKept(at.by).catch(() => undefined)) ?? (at.own ? await copySecretsOf(at.master, undefined, at.signed) : undefined);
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
  await keepCopyKeys(at.by, keys).catch(() => undefined); // storage refused: asked again on the next visit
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

/** How far the read of a shelf has come here: nobody asked for it yet, it is going, or it was read to the end once. */
export type ShelfRead = "idle" | "reading" | "read";
/** The raiser's shelf (`helped.ts` has the helper's), once it is open. */
export function useRaisedRead(): ShelfRead {
  return useShelfRead(() => (!wanted ? "idle" : account && settled.has(account.by) ? "read" : "reading"));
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
  account = undefined;
  lines.clear();
  made.clear();
  linesSeen.clear();
  for (const one of followers) one.closed();
}

/* ──────────────────────────────────────────── a conversation's own lines ── */

const lines = new Map<string, Shelf>();

/**
 * The person's own lines written with `secret` (a Hand's inbox secret, a Give's chat key), on
 * every device that has it. A line goes there once relays took the line itself: until then it is
 * this device's to deliver. `owns` picks the outbox entries that are lines of this conversation.
 */
export async function openLines(secret: Hex, owns: (entry: OutboxEntry) => boolean, keep: (entry: OutboxEntry) => Promise<void> = keepEntry): Promise<void> {
  if (config.relays.length === 0 || !(await syncOn())) return;
  const { publicKeyOf } = await import("@ahand/deliver");
  const id = `lines:${publicKeyOf(secret)}`;
  let shelf = lines.get(id);
  if (!shelf) {
    const box = outboxStore<OutboxEntry & { sealed?: unknown }>();
    const ring: Ring = new Map([[ONE, await linesKeysOf(secret)]]);
    shelf = {
      by: id,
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
        const entry = one.r as OutboxEntry;
        if (one.k !== "line" || !entry?.key || !entry.envelope || !owns(entry)) return false;
        for (const key of await box.keys()) if ((await box.get(key))?.id === entry.id) return true;
        await keep(entry);
        return true;
      },
    };
    lines.set(id, shelf);
  }
  const mine = shelf;
  await syncShelf(mine, () => lines.get(id) === mine);
}

async function keepEntry(entry: OutboxEntry): Promise<void> {
  await outboxStore<OutboxEntry>().set(entry.key, entry);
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
