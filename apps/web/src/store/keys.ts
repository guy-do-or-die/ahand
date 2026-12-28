import { keyFileLine, keysMarkOf, keysTypedData, masterOf, masterOfOwnSecret, newOwnSecret, NotAKeySignatureError, readKeyFile, storeKeyOf, type KeysMessage } from "@ahand/sdk";
import { useSyncExternalStore } from "react";
import type { Address, Hex } from "viem";

import type { TypedOutcome } from "../wallet/useTypedSigner";
import { inWebClient } from "../miniapp";
import { onWhoChange, whoByClient, whoNow } from "../wallet/who";
import { dropHeld, dropHeldFor, heldKey, holdKey, keepStoreKeysOf } from "./key-carry";
import { bookOf, deviceStoreKey, dropKeptUnlocks, dropStoreKeysOf, importStoreKey, keepMark, keepOwnKey, keepOwnSecret, keepUnlock, keptMark, keptUnlocksOf, loadPrefs, openOwnSecret, ownerKey, ownKeyOf, sealKept, setPref, setRepeats, setStoreKey, takeDeviceStoreKey, type OwnKey } from "./db";
import { browserPasskeys, type PasskeyPort, type PasskeyProblem } from "./passkey";

/**
 * The keys confirmation: the one module /raise and /my ask it through.
 *
 * The master it gives can rebuild every link the account raised on this device and open the
 * replies sent to them. It never reaches the console or a request. By default the device keeps the
 * unlock, sealed under its vault key ("kept unlocks" below), so the next visit of the same account
 * opens its links and replies without asking; a person who chose to be asked on every visit keeps
 * it in this tab's memory only, and a reload asks again. One confirmation serves the whole tab: a
 * raise that asked it leaves /my unlocked for the same account, chain and Core, and the other way round.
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
 * An account whose confirmation gives no master can have keys of its own (`BookRecord.own`): a
 * passkey of this site, or a key file the person keeps, gives its own secret (@ahand/sdk
 * `masterOfOwnSecret`). Once this device knows which, unlocking asks that and not the account: a
 * passkey's answer, or the secret this device keeps for a key file. The master is then as any
 * other, in this tab's memory only, and so is the secret, for as long as the account is in, so a
 * key file can be saved without asking again. What the device kept for the account before (Hands
 * raised with keys of the device's own, records sealed with the device's key) stays as it was and
 * opens beside it.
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
  /** The master is the account's own secret's, from a passkey of this site or a key file. */
  own?: OwnKey["way"];
}

/** The mark kept for an account whose confirmation repeats and gives no master. */
const NO_MASTER = "none";

export type KeysTyped = ReturnType<typeof keysTypedData>;
export type UnlockOutcome = { ok: true; unlocked: Unlocked } | { ok: false; reason: "rejected" | "no-wallet" | "wrong-network" | "failed"; message?: string; /** What the wallet answered, for the lens (wallet/said.ts). */ said?: string };

const unlocked = new Map<string, Unlocked>();
/** The own secret of each account unlocked by one, in this tab's memory only, as its master is. */
const ownSecrets = new Map<string, Hex>();
/** Accounts whose last confirmation was refused or failed: the lock does not open by itself for them. */
const refused = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;
/** Accounts whose kept unlock is being read: no screen asks them meanwhile. */
const restoring = new Set<string>();
/** Session keys whose unlock this device keeps now (written by this tab, or opened from what it kept). */
const keptHere = new Set<string>();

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
  for (const key of [...ownSecrets.keys()]) if (key.endsWith(tail)) ownSecrets.delete(key);
  changed = restoring.delete(raiser.toLowerCase()) || changed;
  for (const key of [...keptHere]) if (key.endsWith(tail)) keptHere.delete(key);
  // What the device keeps for the account is ciphertext again from here on, in this tab and after a reload of it.
  dropStoreKeysOf(raiser);
  dropHeld(raiser);
  if (changed) emit();
}

onWhoChange((left, now) => {
  if (left) forgetAccount(left);
  // Whoever is in now reads only their own: a key carried for another account goes.
  if (now) keepStoreKeysOf(now);
  // And what this device kept of their last unlock opens their links and replies without a question.
  if (now) void restoreUnlocks(now);
});

/** What this device learned about the account's answers: undefined when it has not (or cannot read it). */
export async function repeatsOnDevice(raiser: Address): Promise<boolean | undefined> {
  return (await bookOf(raiser).catch(() => undefined))?.repeats;
}

/**
 * Asks the account for the keys confirmation, twice until this device holds something to compare
 * the answer with (once when it is a Farcaster phone app's own wallet, which repeats), and keeps the result for this tab.
 */
export async function unlock(chainId: number, core: Address, raiser: Address, sign: (typed: KeysTyped) => Promise<TypedOutcome>, passkeys: PasskeyPort = browserPasskeys): Promise<UnlockOutcome> {
  const key = sessionKey(chainId, core, raiser);
  refused.delete(key);
  const asker = inNow();
  const own = await ownKeyOf(raiser, key).catch(() => undefined);
  const outcome = (own ? await openOwn({ chainId, core, raiser }, own, passkeys, asker) : undefined) ?? (await ask(chainId, core, raiser, sign, asker));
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
  if (!first.ok) return first;
  let verdict = await repeatsOnDevice(raiser);
  // A Farcaster phone app's account is the one wallet the app itself keeps, and it is taken to answer
  // the same each time: it is not asked twice. Were it ever to answer differently, the mark kept below
  // tells, as for any account whose answers changed. In Farcaster's web client the account is whatever
  // extension the person chose there, one that signs with fresh randomness too: asked twice, as on the site.
  const phoneApps = whoByClient() && !inWebClient();
  if (verdict === undefined && phoneApps) {
    verdict = true;
    await setRepeats(raiser, true).catch(() => undefined);
  }
  const kept = verdict ? await keptMark(raiser, by).catch(() => undefined) : undefined;
  // Asked again when there is nothing to compare the answer with: no verdict yet, or a verdict and no mark.
  let same = verdict === true;
  if (verdict === undefined || (verdict && kept === undefined && !phoneApps)) {
    const second = await sign(typed);
    if (!second.ok) return second;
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
  await keepFor(by, result);
  emit();
  return { ok: true, unlocked: result };
}

/* ──────────────────────────────────────────────── an account's own keys ── */

/** Why an account's own keys were not opened or made. */
export type OwnProblem = PasskeyProblem | "other-key" | "bad-file" | "keyed" | "storage" | "left";
export type OwnOutcome = { ok: true; unlocked: Unlocked } | { ok: false; reason: OwnProblem };

/** What opens the account's keys on this device, if anything does (`BookRecord.own`). */
export function ownKeyHere(chainId: number, core: string, raiser: string): Promise<OwnKey | undefined> {
  return ownKeyOf(raiser, sessionKey(chainId, core, raiser)).catch(() => undefined);
}

/**
 * Unlocks with what this device knows opens the account's keys. Undefined when that is a key file
 * whose secret this device no longer keeps: the account is asked as before, and the file opens it.
 */
async function openOwn(signed: KeysMessage, own: OwnKey, passkeys: PasskeyPort, asker: string | undefined): Promise<UnlockOutcome | undefined> {
  const by = sessionKey(signed.chainId, signed.core, signed.raiser);
  let secret: Hex;
  if (own.way === "passkey") {
    const asked = await passkeys.ask(signed, own.id);
    // A browser without passkeys (another one on this device's storage): the account is asked as before.
    if (!asked.ok && asked.reason === "unsupported") return undefined;
    if (!asked.ok) return asked.reason === "rejected" ? { ok: false, reason: "rejected" } : { ok: false, reason: "failed", message: asked.reason };
    secret = asked.secret;
  } else {
    const kept = await openOwnSecret(by).catch(() => undefined);
    if (!kept) return undefined;
    secret = kept;
  }
  const outcome = await adopt(signed, secret, own.way, own.way === "passkey" ? own.id : undefined, asker);
  return outcome.ok ? outcome : { ok: false, reason: "failed", message: outcome.reason };
}

/**
 * Makes the master of an account's own secret this tab's, and what this device opens the
 * account with from now on, unless it already knows another: a secret whose master is not the
 * one kept is refused ("other-key"). A passkey's credential id is kept; a key file's secret is kept
 * only when a key file is what opens the account here, never in place of a passkey.
 */
async function adopt(signed: KeysMessage, secret: Hex, way: OwnKey["way"], id: Hex | undefined, asker: string | undefined): Promise<OwnOutcome> {
  const { chainId, core, raiser } = signed;
  const by = sessionKey(chainId, core, raiser);
  const master = await masterOfOwnSecret(secret, signed);
  const mark = await keysMarkOf(master);
  const kept = await ownKeyOf(raiser, by).catch(() => undefined);
  if (kept && kept.mark !== mark) return { ok: false, reason: "other-key" };
  const opensWith = kept?.way ?? way;
  try {
    if (!kept) await keepOwnKey(raiser, by, way === "passkey" && id ? { way, id, mark } : { way: "file", mark });
    if (opensWith === "file") await keepOwnSecret(by, secret);
  } catch {
    return { ok: false, reason: "storage" };
  }
  const result: Unlocked = { master, repeats: (await repeatsOnDevice(raiser)) === true, own: opensWith };
  // The same way in as a confirmation: kept open only if whoever began this is still in.
  if (!(await openWhileIn(raiser, by, result, asker))) return { ok: false, reason: "left" };
  ownSecrets.set(by, secret);
  unlocked.set(by, result);
  refused.delete(by);
  await keepFor(by, result, secret);
  emit();
  return { ok: true, unlocked: result };
}

/**
 * Whether the account may take keys of its own here: it is unlocked in this tab, and either keys
 * of its own opened it, or its confirmation gives no master and not because it changed (what it
 * raised before waits for its earlier answer, which keys of its own would never ask for again).
 * Never an account that is not unlocked yet: a key file someone else made and handed over would
 * otherwise put keys that person knows in place of the ones an account's own confirmation makes.
 */
function mayTakeOwn(by: string): boolean {
  const session = unlocked.get(by);
  return session !== undefined && (session.own !== undefined || (session.master === undefined && session.changed !== true));
}

const OWN_PROBLEMS: readonly string[] = ["rejected", "no-prf", "unsupported", "other-account", "failed", "other-key", "bad-file", "keyed", "storage", "left"];

/** Whether an unlock's failure message is one of keys of an account's own, to be said in their words. */
export function isOwnProblem(message: string | undefined): message is OwnProblem {
  return message !== undefined && OWN_PROBLEMS.includes(message);
}

/** Makes a passkey of this site for the account and opens its keys with it. `label` names it in the credential manager. */
export async function makePasskey(chainId: number, core: Address, raiser: Address, label: string, passkeys: PasskeyPort = browserPasskeys): Promise<OwnOutcome> {
  const by = sessionKey(chainId, core, raiser);
  const session = unlocked.get(by);
  if (!session || session.master !== undefined || session.changed || (await ownKeyOf(raiser, by).catch(() => undefined))) return { ok: false, reason: "keyed" };
  const asker = inNow();
  const made = await passkeys.make({ chainId, core, raiser }, label);
  if (!made.ok) return { ok: false, reason: made.reason };
  return adopt({ chainId, core, raiser }, made.secret, "passkey", made.id, asker);
}

/** Opens the account's keys with a passkey of this site made on another device (one the person picks). */
export async function openWithPasskey(chainId: number, core: Address, raiser: Address, passkeys: PasskeyPort = browserPasskeys): Promise<OwnOutcome> {
  if (!mayTakeOwn(sessionKey(chainId, core, raiser))) return { ok: false, reason: "keyed" };
  const asker = inNow();
  const asked = await passkeys.ask({ chainId, core, raiser });
  if (!asked.ok) return { ok: false, reason: asked.reason };
  return adopt({ chainId, core, raiser }, asked.secret, "passkey", asked.id, asker);
}

/** Makes a key file's secret for the account and opens its keys with it: for a browser without passkeys that answer. */
export async function makeKeyFile(chainId: number, core: Address, raiser: Address): Promise<OwnOutcome> {
  const by = sessionKey(chainId, core, raiser);
  const session = unlocked.get(by);
  if (!session || session.master !== undefined || session.changed || (await ownKeyOf(raiser, by).catch(() => undefined))) return { ok: false, reason: "keyed" };
  return adopt({ chainId, core, raiser }, newOwnSecret(), "file", undefined, inNow());
}

/** Opens the account's keys with the text of a key file, if the file is this account's on this chain and Core. */
export async function openWithKeyFile(chainId: number, core: Address, raiser: Address, text: string): Promise<OwnOutcome> {
  const read = readKeyFile(text);
  if (!read) return { ok: false, reason: "bad-file" };
  if (read.signed.chainId !== chainId || read.signed.core.toLowerCase() !== core.toLowerCase() || read.signed.raiser.toLowerCase() !== raiser.toLowerCase()) return { ok: false, reason: "other-account" };
  if (!mayTakeOwn(sessionKey(chainId, core, raiser))) return { ok: false, reason: "keyed" };
  return adopt(read.signed, read.secret, "file", undefined, inNow());
}

/** The key line of the account's key file, while its own secret is in this tab; undefined otherwise. */
export function keyFileLineFor(chainId: number, core: Address, raiser: Address): string | undefined {
  const secret = ownSecrets.get(sessionKey(chainId, core, raiser));
  return secret ? keyFileLine(secret, { chainId, core, raiser }) : undefined;
}

/* ──────────────────────────────────────────────────── kept unlocks ── */

/*
 * By default an unlock is kept on this device, so a person is not asked for it on every visit
 * (`keepUnlock` in db.ts: the result and, when keys of the account's own opened it, their secret,
 * sealed under the device's vault key and bound to the account, chain and Core). When the same
 * account is in again, the kept unlock opens its store, links and replies without a question.
 *
 *   - Not kept: an unlock whose answer was not the one this device first saw (`changed`): the next
 *     visit asks again, since the earlier answer may come back and open what was made from it.
 *   - Taken out: when the person logs out (`forgetKeptUnlocks`), and all of them when the person
 *     chooses to be asked on every visit (`setAskUnlock`). An account that only goes away (another
 *     account in the wallet, a session that ended) leaves its unlock kept for its next visit.
 *   - Where storage refuses nothing is kept, and the confirmation is asked as before.
 */

let askUnlock = false;

/** Starts with the choice this device kept: asked on every visit, or kept (the default). Called once at boot. */
export function initAskUnlock(saved: boolean | undefined): void {
  askUnlock = saved === true;
  emit();
}

/** Whether links and replies are unlocked anew on every visit on this device. */
export function asksUnlockEachVisit(): boolean {
  return askUnlock;
}

/** The person's choice. Asked on every visit: every unlock this device kept is taken out. Kept: whatever is unlocked in this tab is kept now. */
export async function setAskUnlock(next: boolean): Promise<void> {
  askUnlock = next;
  emit();
  await setPref("askUnlock", next ? true : undefined).catch(() => undefined);
  if (next) {
    keptHere.clear();
    await afterKeeps(() => dropKeptUnlocks());
  } else for (const [by, result] of unlocked) await keepFor(by, result, ownSecrets.get(by));
  emit();
}

/** Re-renders the caller when the choice flips; returns it. */
export function useAskUnlock(): boolean {
  useSessionVersion();
  return askUnlock;
}

/** The keeps under way, one after another: a log out or a choice to keep none waits for them, then takes out what they wrote. */
let keeping: Promise<unknown> = Promise.resolve();

function afterKeeps(drop: () => Promise<void>): Promise<void> {
  const done = keeping.then(drop, drop).catch(() => undefined);
  keeping = done;
  return done;
}

/**
 * Keeps an unlock on this device, unless it is not to be kept: asked on every visit (by this tab's
 * choice, or by the one storage holds, which another tab may have made), a changed answer, or an
 * account that is no longer the one in. Whether it was kept is remembered for the screens.
 */
function keepFor(by: string, result: Unlocked, secret?: Hex): Promise<void> {
  const run = async () => {
    if (askUnlock || result.changed) return;
    if ((await loadPrefs().catch(() => ({ askUnlock: true }))).askUnlock === true) {
      askUnlock = true;
      return;
    }
    const who = inNow();
    if (!who || !by.endsWith(`:${who}`) || !unlocked.has(by)) return;
    const own = secret ?? ownSecrets.get(by);
    try {
      await keepUnlock(by, {
        repeats: result.repeats,
        ...(result.master ? { master: result.master } : {}),
        ...(result.notKey ? { notKey: true as const } : {}),
        ...(result.own ? { own: result.own } : {}),
        ...(result.own && own ? { secret: own } : {}),
      });
      keptHere.add(by);
    } catch {
      // Storage refused: nothing is kept, and the next visit asks as before.
    }
  };
  const done = keeping.then(run, run);
  keeping = done.catch(() => undefined);
  return done;
}

/** Whether this device keeps the account's unlock for its next visit. */
export function keptFor(chainId: number, core: string, raiser: string | undefined): boolean {
  return raiser !== undefined && keptHere.has(sessionKey(chainId, core, raiser));
}

/** Whether the unlock this device kept for the account is being read: the lock is opening by itself. */
export function restoringFor(raiser: string | undefined): boolean {
  return raiser !== undefined && restoring.has(raiser.toLowerCase());
}

/**
 * Opens what this device kept of the account's unlocks, on every chain and Core it kept one for,
 * with no question. A master whose mark is not the one this device keeps for the account is not
 * taken: that unlock is asked again.
 */
export async function restoreUnlocks(raiser: Address): Promise<void> {
  if (askUnlock) return;
  const who = raiser.toLowerCase();
  const asker = inNow();
  if (asker !== who || restoring.has(who)) return;
  restoring.add(who);
  emit();
  try {
    const found = await keptUnlocksOf(raiser).catch(() => []);
    for (const { by, kept } of found) {
      if (unlocked.has(by)) continue;
      if (kept.master && !kept.own && (await keptMark(raiser, by).catch(() => undefined)) !== (await keysMarkOf(kept.master))) continue;
      const result: Unlocked = { repeats: kept.repeats, ...(kept.master ? { master: kept.master } : {}), ...(kept.notKey ? { notKey: true as const } : {}), ...(kept.own ? { own: kept.own } : {}) };
      if (!(await openWhileIn(raiser, by, result, asker))) return;
      unlocked.set(by, result);
      keptHere.add(by);
      if (kept.secret) ownSecrets.set(by, kept.secret);
      refused.delete(by);
    }
  } finally {
    restoring.delete(who);
    emit();
  }
}

/** The person logged out: nothing of the account's unlocks stays on this device. */
export async function forgetKeptUnlocks(raiser: string): Promise<void> {
  const tail = `:${raiser.toLowerCase()}`;
  for (const key of [...keptHere]) if (key.endsWith(tail)) keptHere.delete(key);
  await afterKeeps(() => dropKeptUnlocks(raiser));
}
