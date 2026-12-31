import { earlierStoreKeyOf, keyFileLine, keysMarkOf, keysText, keysTypedData, masterOf, masterOfOwnSecret, masterOfText, newOwnSecret, NotAKeySignatureError, readKeyFile, storeKeyOf, type KeysMessage } from "@ahand/sdk";
import { useSyncExternalStore } from "react";
import type { Address, Hex } from "viem";

import { config } from "../config";
import type { TextOutcome } from "../wallet/text";
import type { TypedOutcome } from "../wallet/useTypedSigner";
import { inWebClient } from "../miniapp";
import { onWhoChange, whoByClient, whoNow } from "../wallet/who";
import { dropHeld, dropHeldFor, heldKey, holdKey, keepStoreKeysOf } from "./key-carry";
import { bookOf, deviceStoreKey, dropKeptUnlocks, dropStoreKeysOf, earlierKept, handsOf, importStoreKey, keepEarlier, keepMark, keepOwnKey, keepOwnSecret, keepTurn, keepUnlock, keptDeviceKey, keptMark, keptUnlocksOf, loadPrefs, openOwnSecret, ownerKey, ownKeyOf, sealKept, setPref, setRepeats, setStoreKey, takeDeviceStoreKey, turnHere, turnName, type Earlier, type KeptUnlock, type OwnKey } from "./db";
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
 * It is one text for everything (@ahand/sdk `keysText`): it names the site, so a wallet that knows its
 * shape warns when another site asks it, and one answer opens the links, the replies and what the
 * account's other devices keep (store/copies.ts).
 *
 * An account whose answers differ (an MPC account, a wallet that signs with fresh randomness) must be
 * told apart before a Hand's keys are made from one: no later visit would get them again. So the
 * answer is asked a second time and compared before the first raise (`sure`), unless it has shown
 * already that it repeats: on an earlier visit to this device, or by opening what another device of
 * the account sealed (`provenKeys`). Until then `once` stands on it, and what the device writes for
 * the account is sealed with the device's own key, never with one no later visit may get. The verdict ("repeats" or not)
 * is kept in the device's `books`. An account whose answers differ gives no master, and nor does one
 * whose answer is not its own key's signature (a smart account, a passkey): `notKey`.
 *
 * The verdict is watched ever after. With it the device keeps a mark of what the first
 * confirmation gave (`keysMarkOf` of the master: not a secret, and nothing of any key), and every
 * later confirmation is compared with it. One that gives another master (the same key moved into
 * a wallet that signs with fresh randomness, a signer's update) gives none here: `changed`. On
 * such a visit the account is served as one whose answers differ: a new Hand's keys are made at
 * random and kept by the device, never derived from an answer no later visit can get again. What
 * was raised from the earlier answer stays sealed until that answer is back, and then both open.
 *
 * Earlier keys. The confirmation has turns: a person who fears for their keys goes over to the next
 * one (store/turn.ts), and a Hand's record says which turn its keys are from. Before the text there
 * was a first form, typed data that names no site (`keysTypedData`), turn 0 here. A device that
 * raised Hands with it asks for it once more, beside the text. The masters of earlier turns are then
 * kept on the device, sealed under a key only the present one gives, so each is asked once.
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
  /** Which turn of the confirmation the master is from; absent for an own secret's. */
  turn?: number;
  /** The masters of the account's earlier turns, 0 for the first form of the confirmation. */
  earlier?: Record<number, Hex>;
  /** Heard once, and nothing has shown yet that the account answers the same way again: no new Hand's keys are made from it. */
  once?: true;
}

/** Asks the account: for the text, and for the confirmation's first form. */
export interface KeysSigner {
  text(text: string): Promise<TextOutcome>;
  typed(typed: KeysTyped): Promise<TypedOutcome>;
}

/** The site the text names: the one this build is, wherever it is opened from. */
export const KEYS_HOST = new URL(config.site).host;

/** The master a Hand's keys were made from, if it is among those this confirmation opened. */
export function masterFor(session: Pick<Unlocked, "master" | "turn" | "earlier">, record: { turn?: number }): Hex | undefined {
  const turn = record.turn ?? 0;
  return turn === (session.turn ?? 0) ? session.master : session.earlier?.[turn];
}

/** Every master this confirmation opened, with what a Hand's record says of it: the present one first. */
export function mastersOf(session: Unlocked): { master: Hex; turn?: number }[] {
  if (!session.master) return [];
  const before = Object.entries(session.earlier ?? {}).map(([turn, master]) => ({ master, ...(turn === "0" ? {} : { turn: Number(turn) }) }));
  return [{ master: session.master, ...(session.turn === undefined ? {} : { turn: session.turn }) }, ...before];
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
/** Accounts whose person pressed "Log out" and that are still in: nothing of theirs is kept from the press on. */
const leaving = new Set<string>();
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
    if (session.master && session.once) {
      dropHeldFor(by);
      const beside = await Promise.all(mastersOf(session).map(async (one) => importStoreKey(await storeKeyOf(one.master))));
      setStoreKey(by, await deviceStoreKey(by), beside);
    } else if (session.master) {
      const all = await Promise.all(mastersOf(session).map((one) => storeKeyOf(one.master)));
      const bytes: Hex = `0x${all.map((one) => one.slice(2)).join("")}`;
      // Carried into this load already (key-carry.ts): the same keys, so nothing is read again.
      if (heldKey(by) !== bytes) {
        const [now, ...before] = await Promise.all(all.map(importStoreKey));
        // What a "changed" visit sealed with the device's key opens beside it.
        const device = await keptDeviceKey(by).catch(() => undefined);
        setStoreKey(by, now!, device ? [...before, device] : before);
      } else await takeDeviceStoreKey(by).catch(() => false);
      holdKey(by, bytes);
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
let atOpening: { opened(signed: KeysMessage, session: Unlocked): void; forgotten(raiser: string): void } | undefined;
/** What is told when an account's keys open here, and when they go over to a later turn or the account leaves (store/copies.ts). */
export function tellOpenings(who: NonNullable<typeof atOpening>): void {
  atOpening = who;
  for (const [by, session] of unlocked) if (session.master) who.opened(messageOf(by), session);
}

/** The account, chain and Core of a session key. */
function messageOf(by: string): KeysMessage {
  const [chainId, core, raiser] = by.split(":");
  return { chainId: Number(chainId), core: core as Address, raiser: raiser as Address };
}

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
  atOpening?.forgotten(raiser);
  if (changed) emit();
}

onWhoChange((left, now) => {
  if (left) {
    forgetAccount(left);
    leaving.delete(left.toLowerCase());
  }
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
 * Asks the account for the keys confirmation and keeps the result for this tab. `sure`: a Hand's keys
 * are to be made from it, so an answer nothing has shown to repeat is asked a second time.
 */
export async function unlock(chainId: number, core: Address, raiser: Address, sign: KeysSigner, options: { sure?: boolean; passkeys?: PasskeyPort } = {}): Promise<UnlockOutcome> {
  const key = sessionKey(chainId, core, raiser);
  const signed = { chainId, core, raiser };
  refused.delete(key);
  const asker = inNow();
  const own = await ownKeyOf(raiser, key).catch(() => undefined);
  const before = unlocked.get(key);
  let outcome: UnlockOutcome = options.sure && before?.master ? { ok: true, unlocked: before } : ((own ? await openOwn(signed, own, options.passkeys ?? browserPasskeys, asker) : undefined) ?? (await ask(signed, sign, asker)));
  if (outcome.ok && options.sure && outcome.unlocked.once) outcome = await prove(signed, outcome.unlocked, sign, asker);
  // An account that left meanwhile is not remembered as refused: back in, its lock opens as usual.
  if (!outcome.ok && inNow() === asker && !unlocked.has(key)) {
    refused.add(key);
    emit();
  }
  return outcome;
}

const failed = (err: unknown): UnlockOutcome => ({ ok: false, reason: "failed", message: err instanceof Error ? err.message : String(err) });
const LEFT: UnlockOutcome = { ok: false, reason: "failed", message: "the account left before its keys were opened" };

/** The master of an answer; undefined for one that is not a key's own signature. Only that refusal is caught: any other failure is reported, never turned into a locked copy. */
async function heard(master: Promise<Hex>): Promise<Hex | undefined> {
  try {
    return await master;
  } catch (err) {
    if (err instanceof NotAKeySignatureError) return undefined;
    throw err;
  }
}

/** Whether this device raised Hands from the confirmation's first form: their keys, and what is sealed beside them, need it. */
async function raisedAtFirst(signed: KeysMessage): Promise<boolean> {
  const by = sessionKey(signed.chainId, signed.core, signed.raiser);
  const hands = await handsOf(signed.raiser).catch(() => []);
  return hands.some((r) => ownerKey(r.chainId, r.core, r.raiser) === by && r.n >= 0 && r.turn === undefined && r.inboxSecret === undefined && r.came !== true);
}

async function ask(signed: KeysMessage, sign: KeysSigner, asker: string | undefined): Promise<UnlockOutcome> {
  const { chainId, core, raiser } = signed;
  const by = sessionKey(chainId, core, raiser);
  const turn = await turnHere(raiser, by).catch(() => 1);
  const first = await sign.text(keysText(KEYS_HOST, signed, turn));
  if (!first.ok) return first;
  let result: Unlocked;
  try {
    const verdict = await repeatsOnDevice(raiser);
    const master = await heard(masterOfText(first.signature, KEYS_HOST, signed, turn));
    const kept = await keptMark(raiser, turnName(by, turn)).catch(() => undefined);
    const mark = master ? await keysMarkOf(master) : NO_MASTER;
    if (kept === NO_MASTER || (kept === undefined && !master)) {
      // What such an account gives is never made into keys: a raise need not ask it (`repeats` false in the book).
      result = { repeats: true, notKey: true };
      if (verdict === undefined) await setRepeats(raiser, false).catch(() => undefined);
      if (kept === undefined) await keepMark(raiser, turnName(by, turn), mark).catch(() => undefined);
    } else if (kept !== undefined && kept !== mark) {
      // It repeated before and does not now: it has changed, and its verdict stays, for the earlier answer may
      // come back, and what was made from it with it. Never seen to repeat: its answers differ.
      result = verdict ? { repeats: false, changed: true } : { repeats: false };
      if (verdict === undefined) await setRepeats(raiser, false).catch(() => undefined);
    } else if (!master || verdict === false) result = { repeats: false };
    else {
      const opened = await withEarlier(signed, turn, master, sign);
      if ("ok" in opened) return opened;
      if (!opened.masters) result = { repeats: false, changed: true };
      else {
        // The one wallet a Farcaster phone app itself keeps is taken to answer the same each time. In
        // Farcaster's web client the account is whatever extension the person chose there: as on the site.
        const phoneApps = whoByClient() && !inWebClient();
        const sure = kept !== undefined || phoneApps || opened.repeated === true;
        if (sure && verdict === undefined) await setRepeats(raiser, true).catch(() => undefined);
        // Of an account that repeated before the text, a lone answer is not kept: were it not the one that comes back, the account would stay "changed" for good.
        if (kept === undefined && (sure || verdict === undefined)) await keepMark(raiser, turnName(by, turn), mark).catch(() => undefined);
        result = { master, turn, repeats: true, ...(Object.keys(opened.masters).length > 0 ? { earlier: opened.masters } : {}), ...(sure ? {} : { once: true as const }) };
      }
    }
  } catch (err) {
    return failed(err);
  }
  return enter(signed, result, asker);
}

/**
 * The masters of the account's earlier turns: those this device keeps, and the first form's, asked
 * for here once if this device raised Hands from it. None at all (`masters` undefined) when that
 * answer is not the one this device knows: such an account has changed. `repeated`: it is the one, heard now.
 */
async function withEarlier(signed: KeysMessage, turn: number, master: Hex, sign: KeysSigner): Promise<{ masters: Earlier["masters"] | undefined; repeated?: boolean } | Extract<UnlockOutcome, { ok: false }>> {
  const by = sessionKey(signed.chainId, signed.core, signed.raiser);
  const key = await importStoreKey(await earlierStoreKeyOf(master));
  let unread = false;
  const kept = await earlierKept(by, turn, key).catch(() => void (unread = true));
  const masters = { ...kept?.masters };
  if (masters[0] !== undefined) return { masters };
  const before = await firstKept(signed.raiser, by);
  if (before) {
    masters[0] = before;
    if (!unread) await keepEarlier(by, turn, { ...(kept ?? {}), masters }, key).catch(() => undefined);
    return { masters };
  }
  if (!(await raisedAtFirst(signed))) return { masters };
  const typed = await sign.typed(keysTypedData(signed.chainId, signed.core, signed.raiser));
  if (!typed.ok) return typed;
  const first = await firstMaster(signed, typed.signature);
  if (!first) return { masters: undefined };
  masters[0] = first.master;
  // Storage refused: asked again on the next visit. What could not be read is not written over.
  if (!unread) await keepEarlier(by, turn, { ...(kept ?? {}), masters }, key).catch(() => undefined);
  return { masters, repeated: first.known };
}

/** The first form's master, from an unlock this device kept before the text was: its form is not asked for again. */
async function firstKept(raiser: Address, by: string): Promise<Hex | undefined> {
  const kept = (await keptUnlocksOf(raiser).catch(() => [])).find((one) => one.by === by)?.kept;
  if (!kept?.master || kept.own || kept.turn !== undefined) return undefined;
  return (await keptMark(raiser, by).catch(() => undefined)) === (await keysMarkOf(kept.master)) ? kept.master : undefined;
}

/** The first form's master from its answer; undefined for one that is not a key's, or not the one this device knows. */
async function firstMaster(signed: KeysMessage, signature: Hex): Promise<{ master: Hex; known: boolean } | undefined> {
  const was = await keptMark(signed.raiser, sessionKey(signed.chainId, signed.core, signed.raiser)).catch(() => undefined);
  const first = await heard(masterOf(signature, signed));
  return first && (was === undefined || was === (await keysMarkOf(first))) ? { master: first, known: was !== undefined } : undefined;
}

/** Asks an account whose keys are open here for the first form of its confirmation, and keeps what it gives beside them: a Hand raised with it on another device is to be rebuilt here. */
export async function askFirst(signed: KeysMessage, sign: KeysSigner): Promise<Hex | undefined> {
  const by = sessionKey(signed.chainId, signed.core, signed.raiser);
  const asker = inNow();
  const typed = await sign.typed(keysTypedData(signed.chainId, signed.core, signed.raiser));
  const first = typed.ok ? (await firstMaster(signed, typed.signature))?.master : undefined;
  const now = unlocked.get(by);
  if (!first || !now?.master || now.turn === undefined) return undefined;
  const key = await importStoreKey(await earlierStoreKeyOf(now.master));
  const masters = { ...now.earlier, 0: first };
  const kept = await earlierKept(by, now.turn, key).catch(() => undefined);
  await keepEarlier(by, now.turn, { ...kept, masters }, key).catch(() => undefined);
  return (await enter(signed, { ...now, earlier: masters }, asker)).ok ? first : undefined;
}

/** The account's answer once more, compared with the first. */
async function prove(signed: KeysMessage, before: Unlocked, sign: KeysSigner, asker: string | undefined): Promise<UnlockOutcome> {
  const by = sessionKey(signed.chainId, signed.core, signed.raiser);
  const again = await sign.text(keysText(KEYS_HOST, signed, before.turn));
  if (!again.ok) return again;
  try {
    if (inNow() !== asker) return LEFT;
    if ((await heard(masterOfText(again.signature, KEYS_HOST, signed, before.turn))) === before.master) {
      await provenKeys(by);
      return { ok: true, unlocked: unlocked.get(by) ?? before };
    }
  } catch (err) {
    return failed(err);
  }
  // One that repeated before may give its earlier answer again, so its verdict stays.
  const changed = (await repeatsOnDevice(signed.raiser)) === true;
  if (!changed) await setRepeats(signed.raiser, false).catch(() => undefined);
  atOpening?.forgotten(signed.raiser);
  dropStoreKeysOf(signed.raiser);
  await unkeep(by, before.earlier?.[0]);
  return enter(signed, changed ? { repeats: false, changed } : { repeats: false }, asker);
}

/** The account's answer opened what was sealed with it elsewhere, or came twice: it repeats. */
export async function provenKeys(by: string): Promise<void> {
  const session = unlocked.get(by);
  if (!session?.once || !session.master || session.turn === undefined) return;
  const { once: _once, ...sure } = session;
  unlocked.set(by, sure);
  const raiser = by.slice(by.lastIndexOf(":") + 1) as Address;
  await openWhileIn(raiser, by, sure, inNow());
  emit();
  await setRepeats(raiser, true).catch(() => undefined);
  await keepMark(raiser, turnName(by, session.turn), await keysMarkOf(session.master)).catch(() => undefined);
  await keepFor(by, sure);
}

/** Makes what the account gave this tab's. */
async function enter(signed: KeysMessage, session: Unlocked, asker: string | undefined): Promise<UnlockOutcome> {
  const by = sessionKey(signed.chainId, signed.core, signed.raiser);
  // The store key first: whoever hears that the account is unlocked reads and writes sealed records at once.
  if (!(await openWhileIn(signed.raiser, by, session, asker))) return LEFT;
  // Kept before anything says so: a page left as soon as it shows "unlocked" does not ask again on the next visit.
  await keepFor(by, session, undefined, true);
  if (inNow() !== asker) return LEFT;
  unlocked.set(by, session);
  refused.delete(by);
  emit();
  if (session.master) atOpening?.opened(signed, session);
  return { ok: true, unlocked: session };
}

/** The master of a later turn, asked of an account whose keys are open here. */
export async function askTurn(signed: KeysMessage, turn: number, sign: Pick<KeysSigner, "text">): Promise<{ ok: true; master: Hex } | Extract<UnlockOutcome, { ok: false }>> {
  const answer = await sign.text(keysText(KEYS_HOST, signed, turn));
  if (!answer.ok) return answer;
  try {
    const master = await heard(masterOfText(answer.signature, KEYS_HOST, signed, turn));
    return master ? { ok: true, master } : { ok: false, reason: "failed", message: "the answer is not the account's own key's" };
  } catch (err) {
    return failed(err) as Extract<UnlockOutcome, { ok: false }>;
  }
}

/**
 * Goes over to the keys of a later turn (store/turn.ts), with what they leave behind: the masters
 * until now are kept under the new one before this device asks for the new turn, so nothing of
 * the account closes if the page goes at any point.
 */
export async function enterTurn(signed: KeysMessage, turn: number, master: Hex, moved: Hex): Promise<boolean> {
  const by = sessionKey(signed.chainId, signed.core, signed.raiser);
  const asker = inNow();
  const now = unlocked.get(by);
  if (!now?.master || now.turn === undefined || now.turn >= turn) return false;
  let masters: Record<number, Hex> = { ...now.earlier, [now.turn]: now.master };
  try {
    const key = await importStoreKey(await earlierStoreKeyOf(master));
    // Another tab may have come here by a turn this one never saw: its master stays among them.
    masters = { ...(await earlierKept(by, turn, key))?.masters, ...masters };
    await keepEarlier(by, turn, { masters, moved }, key);
    await keepMark(signed.raiser, turnName(by, turn), await keysMarkOf(master));
    await keepTurn(signed.raiser, by, turn);
  } catch {
    // Storage refused: the new keys hold for this tab, and the next visit asks the way this one did.
  }
  return (await enter(signed, { master, turn, repeats: true, earlier: masters, ...(now.once ? { once: true as const } : {}) }, asker)).ok;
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
  atOpening?.opened(signed, result);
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
 *   - Kept with its turn and the masters of earlier ones, and opened only while its turn is the one
 *     this device is at. One heard once is kept as such: a raise still asks for the answer again,
 *     and one that turns out to differ is taken out (`unkeep`).
 *   - Kept before the text was (a master and no turn): it opens no visit, for new keys come from the
 *     text; it gives the first form's master when the text is asked (`firstKept`).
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
 * account that is no longer the one in. Whether it was kept is remembered for the screens. `ahead`:
 * it is not this tab's yet, and becomes so once kept.
 */
function keepFor(by: string, result: Unlocked, secret?: Hex, ahead = false): Promise<void> {
  const run = async () => {
    if (askUnlock || result.changed) return;
    if ((await loadPrefs().catch(() => ({ askUnlock: true }))).askUnlock === true) {
      askUnlock = true;
      return;
    }
    const who = inNow();
    if (!who || leaving.has(who) || !by.endsWith(`:${who}`) || (!ahead && unlocked.get(by) !== result)) return;
    // Another tab changed the keys: what it kept is the later.
    if (result.turn !== undefined && result.turn < (await turnHere(who, by).catch(() => 1))) return;
    const own = secret ?? ownSecrets.get(by);
    try {
      await keepUnlock(by, {
        repeats: result.repeats,
        ...(result.master ? { master: result.master } : {}),
        ...(result.turn === undefined ? {} : { turn: result.turn }),
        ...(result.earlier ? { earlier: result.earlier } : {}),
        ...(result.once ? { once: true as const } : {}),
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

/** Takes out a kept unlock whose answer proved to differ. The first form's master, had from an earlier one, goes back in its place. */
async function unkeep(by: string, first: Hex | undefined): Promise<void> {
  keptHere.delete(by);
  const asks = askUnlock || (await loadPrefs().catch(() => ({ askUnlock: true }))).askUnlock === true;
  await afterKeeps(() => (first && !asks ? keepUnlock(by, { master: first, repeats: true }) : dropKeptUnlocks(by)));
}

/** What a kept unlock opens now, if anything. */
async function openingOf(raiser: Address, by: string, kept: KeptUnlock): Promise<Unlocked | undefined> {
  const { secret: _secret, ...result } = kept;
  if (!kept.master || kept.own) return result;
  if (kept.turn === undefined || kept.turn !== (await turnHere(raiser, by).catch(() => undefined))) return undefined;
  const mark = await keptMark(raiser, turnName(by, kept.turn)).catch(() => undefined);
  if (mark === undefined ? !kept.once : mark !== (await keysMarkOf(kept.master))) return undefined;
  return result;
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
 * with no question. A master whose mark is not the one this device keeps for the account and the
 * turn it is at is not taken: that unlock is asked again.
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
      const result = await openingOf(raiser, by, kept);
      if (!result || unlocked.has(by)) continue;
      if (!(await openWhileIn(raiser, by, result, asker))) return;
      // Asked and answered meanwhile: that answer holds.
      if (unlocked.has(by)) continue;
      unlocked.set(by, result);
      keptHere.add(by);
      if (kept.secret) ownSecrets.set(by, kept.secret);
      refused.delete(by);
      if (result.master) atOpening?.opened(messageOf(by), result);
    }
  } finally {
    restoring.delete(who);
    emit();
  }
}

/** The person logged out: nothing of the account's unlocks stays on this device. */
export async function forgetKeptUnlocks(raiser: string): Promise<void> {
  const tail = `:${raiser.toLowerCase()}`;
  if (inNow() === raiser.toLowerCase()) leaving.add(raiser.toLowerCase());
  for (const key of [...keptHere]) if (key.endsWith(tail)) keptHere.delete(key);
  await afterKeeps(() => dropKeptUnlocks(raiser));
}
