import { useEffect, useSyncExternalStore } from "react";

import { deviceClock, get, heardIn, onStoreKeys, putIfAbsent, threadOpens, threadOwned, type HeardRecord } from "../../store/db";
import { onTabs, tellTabs } from "../../store/tabs";
import { placeOf, type HeardLine } from "./conversation";

/**
 * The other person's side of a conversation, on both sides of it: the giver's messages on the
 * raiser's device, the raiser's on the giver's. Each message is written to the device's `heard`
 * store when it first reaches this device, with the place it stands at (conversation.ts
 * `placeOf`), and is never written again. So a conversation that was read here stays readable
 * here: after a reload, with no relay in reach, and when the relays no longer keep it. What the
 * relays send again is known by its id and changes nothing.
 *
 * A conversation's id (`thread`) is chosen by its side: the raiser's device uses the Hand and the
 * giver's chat key, the giver's device its own chat key's public half.
 */

const lines = new Map<string, HeardLine[]>();
/** Ids this tab knows to be in the store, so a line kept in memory only can be written later. */
const stored = new Set<string>();
const loads = new Map<string, Promise<void>>();
/** Conversations whose kept messages this tab has read (or could not): what it shows is all the device has. */
const ready = new Set<string>();
/** How many kept messages of a conversation could not be opened: sealed for an account that is not in. */
const locked = new Map<string, number>();
const listeners = new Set<() => void>();
let version = 0;
/** Counts what happened to the accounts' store keys: what was read before the last of it is read once more. */
let keysTurn = 0;

function emit(): void {
  version++;
  for (const listener of [...listeners]) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Calls `listener` whenever any conversation here changes. */
export const onHeard = subscribe;

/** Re-renders the caller when any conversation gains a message. */
export function useHeardVersion(): number {
  return useSyncExternalStore(subscribe, () => version, () => version);
}

const idOf = (thread: string, message: string) => `${thread}:${message}`;
const lineOf = (record: HeardRecord): HeardLine => ({ id: record.id.slice(record.thread.length + 1), text: record.text, at: record.at, pos: record.pos, ...(record.signedReply ? { signedReply: record.signedReply } : {}) });

function take(thread: string, line: HeardLine): void {
  const before = lines.get(thread) ?? [];
  lines.set(thread, [...before.filter((have) => have.id !== line.id), line]);
}

/** `anew`: the account's keys are others now, so a message the store has and that does not open is let go of here too. */
async function read(thread: string, anew = false): Promise<void> {
  let changed = false;
  let sealed = 0;
  let records: HeardRecord[];
  let turn: number;
  do {
    turn = keysTurn;
    records = await heardIn(thread);
  } while (turn !== keysTurn);
  for (const record of records) {
    stored.add(record.id);
    const have = lines.get(thread)?.find((one) => idOf(thread, one.id) === record.id);
    // Sealed for an account that is not in: counted, and not a line.
    if (record.sealed) {
      sealed++;
      if (!anew || !have) continue;
      lines.set(thread, lines.get(thread)!.filter((one) => one !== have));
      changed = true;
      continue;
    }
    const line = lineOf(record);
    // The store's copy stands: it was written first, here or in another tab.
    if (have && have.pos === line.pos) continue;
    take(thread, line);
    changed = true;
  }
  if ((locked.get(thread) ?? 0) !== sealed) {
    locked.set(thread, sealed);
    changed = true;
  }
  if (changed) emit();
}

/** Reads what the device keeps of a conversation into this tab, once. Storage that refuses leaves it empty. */
export function loadHeard(thread: string): Promise<void> {
  let load = loads.get(thread);
  if (!load) {
    load = read(thread)
      .catch(() => undefined)
      .then(() => {
        ready.add(thread);
        emit();
      });
    loads.set(thread, load);
  }
  return load;
}

/** The other person's messages in a conversation, as far as this tab has them. */
export function heardOf(thread: string | undefined): readonly HeardLine[] {
  return thread ? (lines.get(thread) ?? []) : [];
}

/** Loads a conversation's kept messages when the caller mounts, and re-renders it as they come. */
export function useHeard(thread: string | undefined): readonly HeardLine[] {
  useHeardVersion();
  useEffect(() => {
    if (thread) void loadHeard(thread);
  }, [thread]);
  return heardOf(thread);
}

/** How many messages the device keeps of a conversation that this tab cannot open: their account is not in. */
export function useHeardLocked(thread: string | undefined): number {
  useHeardVersion();
  return thread ? (locked.get(thread) ?? 0) : 0;
}

/**
 * Whether what the device keeps of a conversation has been read into this tab. Until then a
 * screen draws none of it, so the conversation appears whole and not one side after the other.
 */
export function useHeardReady(thread: string | undefined): boolean {
  useHeardVersion();
  return thread === undefined || ready.has(thread);
}

/** True when this device did not have the message before. */
async function write(thread: string, line: HeardLine): Promise<boolean> {
  const id = idOf(thread, line.id);
  if (stored.has(id)) return false;
  if (await putIfAbsent("heard", { id, thread, text: line.text, at: line.at, pos: line.pos, ...(line.signedReply ? { signedReply: line.signedReply } : {}) })) {
    stored.add(id);
    tellTabs({ heard: thread });
    return true;
  }
  // Another tab wrote it first: its place stands, so every tab draws the same conversation.
  stored.add(id);
  const kept = await get("heard", id);
  if (kept && kept.pos !== line.pos) {
    take(thread, lineOf(kept));
    emit();
  }
  return false;
}

/**
 * One message of the other person as it reaches this tab, with the signed reply it carried, if any.
 * Known by its id, it changes nothing: a signed reply is the message's and is never added later.
 * New, it takes its place and, with `keep`, is written to the device. Without `keep` it lives in
 * this tab until `keepHeard` (a message whose conversation the device does not hold yet). Where
 * `stands` says no once the device has been read, whoever it was for has left, and nothing of it is
 * shown or written. True when it was written and this device did not have it before.
 */
export async function hear(thread: string, message: { id: string; text: string; at: number; live: boolean; signedReply?: HeardLine["signedReply"] }, keep: boolean, stands: () => boolean = () => true): Promise<boolean> {
  await loadHeard(thread);
  if (!stands()) return false;
  let line = lines.get(thread)?.find((have) => have.id === message.id);
  if (!line) {
    line = { id: message.id, text: message.text, at: message.at, pos: placeOf(message, deviceClock()), ...(message.signedReply ? { signedReply: message.signedReply } : {}) };
    take(thread, line);
    emit();
  }
  return keep && (await write(thread, line).catch(() => false)); // storage refused: it lives in this tab
}

/** Writes to the device what this tab holds of a conversation and has not written yet. */
export async function keepHeard(thread: string): Promise<void> {
  for (const line of lines.get(thread) ?? []) await write(thread, line).catch(() => undefined);
}

// An account's store key arrived or left. A conversation under a Hand (its id names the Hand
// before a bar) is that Hand's raiser's: what this tab holds of it in the clear is let go of, and
// what the device keeps is read again, opened or counted as the key allows. A message the device
// does not hold yet (its write is still going, or its answer has not come) is nowhere else in this
// tab, so it is put back while the account is in. A giver's conversations have no account and stay as they are.
// With one more key of an account that stays in, a conversation is being read by the person: it
// stands as it is until it has been read again, and changes in place.
onStoreKeys((change) => {
  keysTurn++;
  if (change === "more") {
    for (const thread of loads.keys()) if (thread.includes("|") || threadOwned(thread)) void read(thread, true).catch(() => undefined);
    return;
  }
  let changed = false;
  const only = new Map<string, HeardLine[]>();
  for (const thread of [...lines.keys()]) {
    if (!thread.includes("|") && !threadOwned(thread)) continue;
    const here = (lines.get(thread) ?? []).filter((line) => !stored.has(idOf(thread, line.id)));
    if (here.length > 0) only.set(thread, here);
    lines.delete(thread);
    changed = true;
  }
  for (const thread of [...loads.keys()]) {
    if (!thread.includes("|") && !threadOwned(thread)) continue;
    ready.delete(thread);
    loads.delete(thread);
    void loadHeard(thread);
  }
  for (const [thread, here] of only) void putBack(thread, here).catch(() => undefined);
  if (changed) emit();
});

// Another tab wrote a message of a conversation this tab has open: read it from the store.
onTabs((word) => {
  if (word.heard && loads.has(word.heard)) void read(word.heard).catch(() => undefined);
});

async function putBack(thread: string, here: readonly HeardLine[]): Promise<void> {
  await loadHeard(thread);
  if (!(await threadOpens(thread))) return;
  const missing = here.filter((line) => !lines.get(thread)?.some((have) => have.id === line.id));
  for (const line of missing) take(thread, line);
  if (missing.length > 0) emit();
}
