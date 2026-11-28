import { keysMarkOf, keysTypedData, masterOf, NotAKeySignatureError, storeKeyOf } from "@ahand/sdk";
import { useSyncExternalStore } from "react";
import type { Address, Hex } from "viem";

import type { TypedOutcome } from "../wallet/useTypedSigner";
import { onWhoChange, whoNow } from "../wallet/who";
import { dropHeld, dropHeldFor, heldKey, holdKey, keepStoreKeysOf } from "./key-carry";
import { bookOf, deviceStoreKey, dropStoreKeysOf, importStoreKey, keepMark, keptMark, ownerKey, sealKept, setRepeats, setStoreKey, takeDeviceStoreKey } from "./db";

/**
 * The keys confirmation: the one module /raise and /my ask it through.
 *
 * The master it gives can rebuild every link the account raised on this device and open the
 * replies sent to them, so it lives in this tab's memory only, never in storage, the console or a
 * request; a reload asks again. One confirmation serves the whole tab: a raise that asked it
 * leaves /my unlocked for the same account, chain and Core, and the other way round.
 *
 * First time on this device for an account, the confirmation is asked twice and the answers
 * compared; the verdict ("repeats" or not) is kept in the device's `books`. An account whose
 * answers differ (a passkey, an MPC or smart account) gives no master: nothing is derived from it.
 * Nor does one whose answers repeat but are not its own key's signature (a smart account with a
 * key owner, a wrapped one): its verdict stays "repeats", and `notKey` says why there is no master.
 *
 * The verdict is watched ever after. With it the device keeps a mark of what the first
 * confirmation gave (`keysMarkOf` of the master: not a secret, and nothing of any key), and every
 * later confirmation is compared with it. One that gives another master (the same key moved into
 * a wallet that signs with fresh randomness, a signer's update) gives none here: `changed`. On
 * such a visit the account is served as one whose answers differ: a new Hand's keys are made at
 * random and kept by the device, never derived from an answer no later visit can get again. What
 * was raised from the earlier answer stays sealed until that answer is back, and then both open.
 * A device that holds the verdict and no mark yet (an earlier build's) asks twice once more.
 *
 * The same confirmation opens what the device keeps for the account: its store key is derived
 * from the master and handed to the store for as long as the account is in (`openStore`), and let
 * go of when it leaves (`forgetAccount`).
 *
 * Storage is optional here, the same way for both screens: a device that cannot read `books`
 * (a private window) asks twice, as for a new account; one that cannot write the verdict keeps it
 * for this tab only.
 */

export interface Unlocked {
  /** Present only for an account whose confirmations repeat and are its own key's signature. */
  master?: Hex;
  repeats: boolean;
  /** The confirmations repeat, but they are not the account's own key's signature: no master. */
  notKey?: true;
  /** This confirmation is not the one this device first saw from the account: no master is made from it. */
  changed?: true;
}

/** The mark kept for an account whose confirmation repeats and gives no master. */
const NO_MASTER = "none";

export type KeysTyped = ReturnType<typeof keysTypedData>;
export type UnlockOutcome = { ok: true; unlocked: Unlocked } | { ok: false; reason: "rejected" | "no-wallet" | "wrong-network" | "failed"; message?: string };

const unlocked = new Map<string, Unlocked>();
/** Accounts whose last confirmation was refused or failed: the lock does not open by itself for them. */
const refused = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;

function emit(): void {
  version++;
  for (const listener of listeners) listener();
}

/** The session key of an account on a chain and Core: the keys message is bound to all three. */
export function sessionKey(chainId: number, core: string, raiser: string): string {
  return ownerKey(chainId, core, raiser);
}

/**
 * Gives the device's store the account's store key (store/db.ts "sealing"), so what the device
 * keeps for the account opens while it is in, and what it writes is sealed. With a master the key
 * is derived from it, the same on every visit and written nowhere; an account that gives no
 * master gets the key this device keeps for it. Where storage refuses there is nothing to seal.
 */
async function openStore(by: string, session: Unlocked): Promise<void> {
  try {
    if (session.master) {
      const bytes = await storeKeyOf(session.master);
      // Carried into this load already (key-carry.ts): the same key, so nothing is read again.
      if (heldKey(by) !== bytes) setStoreKey(by, await importStoreKey(bytes));
      holdKey(by, bytes);
      // What a "changed" visit sealed with the device's key opens beside it.
      await takeDeviceStoreKey(by).catch(() => false);
    } else {
      // A derived key carried into this load is not this visit's: nothing new is sealed with it.
      dropHeldFor(by);
      setStoreKey(by, await deviceStoreKey(by));
    }
    void sealKept(by).catch(() => undefined);
  } catch {
    // No store key: reads and writes go on in the clear, as on a device that cannot store.
  }
}

/** Who is in now, in one spelling: what an asking compares before and after its awaits. */
const inNow = (): string | undefined => whoNow()?.toLowerCase();

/**
 * Opens the store for an account and keeps it open only if whoever was in when it began is still
 * in: a logout (or another account) that lands while the keys are being made must not find them
 * put back after it. False when the account left meanwhile; everything opened for it is let go of.
 */
async function openWhileIn(raiser: Address, by: string, session: Unlocked, asker: string | undefined): Promise<boolean> {
  if (inNow() !== asker) return false;
  await openStore(by, session);
  if (inNow() === asker) return true;
  dropStoreKeysOf(raiser);
  dropHeld(raiser);
  return false;
}

/**
 * For an account this device knows answers differently each time (`repeatsOnDevice` false): the
 * key the device keeps for it, without a question, since its confirmation would give nothing to
 * derive. A raise by such an account then seals its words as it writes them and reads them back
 * open, as it does for one that confirmed. The account is not said to be unlocked by it.
 */
export async function openKeptStore(chainId: number, core: Address, raiser: Address): Promise<void> {
  await openWhileIn(raiser, sessionKey(chainId, core, raiser), { repeats: false }, inNow());
}

export function unlockedFor(chainId: number, core: string, raiser: string | undefined): Unlocked | undefined {
  return raiser ? unlocked.get(sessionKey(chainId, core, raiser)) : undefined;
}

/** Whether the last keys confirmation asked of this account was refused or failed (in this tab). */
export function unlockRefusedFor(chainId: number, core: string, raiser: string | undefined): boolean {
  return raiser ? refused.has(sessionKey(chainId, core, raiser)) : false;
}

/** Re-renders the caller when an account is unlocked or its confirmation fails; returns a number that changes then. */
export function useSessionVersion(): number {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => version,
    () => version,
  );
}

/**
 * Lets go of everything this tab holds for an account: its master and the verdict of its last
 * confirmation. Called when the account leaves (logged out, its session gone, another in its
 * place): the master must not outlive the account's presence, or "Log out" would leave a tab
 * that can still rebuild its links and open its replies until someone reloads it.
 */
export function forgetAccount(raiser: string): void {
  const tail = `:${raiser.toLowerCase()}`;
  let changed = false;
  for (const key of [...unlocked.keys()]) if (key.endsWith(tail)) changed = unlocked.delete(key) || changed;
  for (const key of [...refused]) if (key.endsWith(tail)) changed = refused.delete(key) || changed;
  // What the device keeps for the account is ciphertext again from here on, in this tab and after a reload of it.
  dropStoreKeysOf(raiser);
  dropHeld(raiser);
  if (changed) emit();
}

onWhoChange((left, now) => {
  if (left) forgetAccount(left);
  // Whoever is in now reads only their own: a key carried for another account goes.
  if (now) keepStoreKeysOf(now);
});

/** What this device learned about the account's answers: undefined when it has not (or cannot read it). */
export async function repeatsOnDevice(raiser: Address): Promise<boolean | undefined> {
  return (await bookOf(raiser).catch(() => undefined))?.repeats;
}

/**
 * Asks the account for the keys confirmation, twice until this device holds something to compare
 * the answer with, and keeps the result for this tab.
 */
export async function unlock(chainId: number, core: Address, raiser: Address, sign: (typed: KeysTyped) => Promise<TypedOutcome>): Promise<UnlockOutcome> {
  const key = sessionKey(chainId, core, raiser);
  refused.delete(key);
  const asker = inNow();
  const outcome = await ask(chainId, core, raiser, sign, asker);
  // An account that left meanwhile is not remembered as refused: back in, its lock opens as usual.
  if (!outcome.ok && inNow() === asker) {
    refused.add(key);
    emit();
  }
  return outcome;
}

async function ask(chainId: number, core: Address, raiser: Address, sign: (typed: KeysTyped) => Promise<TypedOutcome>, asker: string | undefined): Promise<UnlockOutcome> {
  const by = sessionKey(chainId, core, raiser);
  const typed = keysTypedData(chainId, core, raiser);
  const first = await sign(typed);
  if (!first.ok) return { ok: false, reason: first.reason, ...(first.message ? { message: first.message } : {}) };
  const verdict = await repeatsOnDevice(raiser);
  const kept = verdict ? await keptMark(raiser, by).catch(() => undefined) : undefined;
  // Asked again when there is nothing to compare the answer with: no verdict yet, or a verdict and no mark.
  let same = verdict === true;
  if (verdict === undefined || (verdict && kept === undefined)) {
    const second = await sign(typed);
    if (!second.ok) return { ok: false, reason: second.reason, ...(second.message ? { message: second.message } : {}) };
    same = first.signature.toLowerCase() === second.signature.toLowerCase();
    if (verdict === undefined) await setRepeats(raiser, same).catch(() => undefined); // storage refused: the verdict holds for this tab
  }
  // Keys are made only from a key's own signature that recovers to the raiser (the SDK refuses an
  // account's or a passkey's, which may be stored or predictable): for such a signature this device
  // keeps a random seed and inbox, as it does when answers differ. Only that refusal is caught; any
  // other failure is reported, never turned into a locked copy.
  // An account that repeated before and does not now has changed, and its verdict stays: the
  // earlier answer may come back, and what was made from it with it.
  let result: Unlocked = verdict && !same ? { repeats: false, changed: true } : { repeats: false };
  if (same) {
    let master: Hex | undefined;
    try {
      master = await masterOf(first.signature, { chainId, core, raiser });
    } catch (err) {
      if (!(err instanceof NotAKeySignatureError)) return { ok: false, reason: "failed", message: err instanceof Error ? err.message : String(err) };
    }
    const mark = master ? await keysMarkOf(master) : NO_MASTER;
    if (kept === undefined) await keepMark(raiser, by, mark).catch(() => undefined); // storage refused: asked twice again next time
    const was = kept ?? mark;
    if (was === NO_MASTER) result = { repeats: true, notKey: true };
    else if (master && was === mark) result = { master, repeats: true };
    else result = { repeats: false, changed: true };
  }
  // The store key first: whoever hears that the account is unlocked reads and writes sealed records at once.
  if (!(await openWhileIn(raiser, by, result, asker))) return { ok: false, reason: "failed", message: "the account left before its keys were opened" };
  unlocked.set(by, result);
  emit();
  return { ok: true, unlocked: result };
}
