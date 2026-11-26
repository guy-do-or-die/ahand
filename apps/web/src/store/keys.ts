import { keysTypedData, masterOf, NotAKeySignatureError, storeKeyOf } from "@ahand/sdk";
import { useSyncExternalStore } from "react";
import type { Address, Hex } from "viem";

import type { TypedOutcome } from "../wallet/useTypedSigner";
import { onWhoChange } from "../wallet/who";
import { dropHeld, heldKey, holdKey, keepStoreKeysOf } from "./key-carry";
import { bookOf, deviceStoreKey, dropStoreKeysOf, importStoreKey, ownerKey, sealKept, setRepeats, setStoreKey } from "./db";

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
}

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
    } else setStoreKey(by, await deviceStoreKey(by));
    void sealKept(by).catch(() => undefined);
  } catch {
    // No store key: reads and writes go on in the clear, as on a device that cannot store.
  }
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
 * Asks the account for the keys confirmation, twice when this device does not yet know whether
 * its answers repeat, and keeps the result for this tab.
 */
export async function unlock(chainId: number, core: Address, raiser: Address, sign: (typed: KeysTyped) => Promise<TypedOutcome>): Promise<UnlockOutcome> {
  const key = sessionKey(chainId, core, raiser);
  refused.delete(key);
  const outcome = await ask(chainId, core, raiser, sign);
  if (!outcome.ok) {
    refused.add(key);
    emit();
  }
  return outcome;
}

async function ask(chainId: number, core: Address, raiser: Address, sign: (typed: KeysTyped) => Promise<TypedOutcome>): Promise<UnlockOutcome> {
  const typed = keysTypedData(chainId, core, raiser);
  const first = await sign(typed);
  if (!first.ok) return { ok: false, reason: first.reason, ...(first.message ? { message: first.message } : {}) };
  let repeats = await repeatsOnDevice(raiser);
  if (repeats === undefined) {
    const second = await sign(typed);
    if (!second.ok) return { ok: false, reason: second.reason, ...(second.message ? { message: second.message } : {}) };
    repeats = first.signature.toLowerCase() === second.signature.toLowerCase();
    await setRepeats(raiser, repeats).catch(() => undefined); // storage refused: the verdict holds for this tab
  }
  // Keys are made only from a key's own signature that recovers to the raiser (the SDK refuses an
  // account's or a passkey's, which may be stored or predictable): for such a signature this device
  // keeps a random seed and inbox, as it does when answers differ. Only that refusal is caught; any
  // other failure is reported, never turned into a locked copy.
  let result: Unlocked = { repeats: false };
  if (repeats) {
    try {
      result = { master: await masterOf(first.signature, { chainId, core, raiser }), repeats: true };
    } catch (err) {
      if (!(err instanceof NotAKeySignatureError)) return { ok: false, reason: "failed", message: err instanceof Error ? err.message : String(err) };
      result = { repeats: true, notKey: true };
    }
  }
  // The store key first: whoever hears that the account is unlocked reads and writes sealed records at once.
  await openStore(sessionKey(chainId, core, raiser), result);
  unlocked.set(sessionKey(chainId, core, raiser), result);
  emit();
  return { ok: true, unlocked: result };
}
