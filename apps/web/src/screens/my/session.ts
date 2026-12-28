import { inboxSecretOf, postSecretOf, replyAddressOf, replySecretOf, rootSeedOf } from "@ahand/sdk";
import { publicKeyOf } from "@ahand/deliver";
import type { Address, Hex } from "viem";

import { openSeed, type HandRecord } from "../../store/db";
import { masterFor, type Unlocked } from "../../store/keys";
import { inboxFits, replyFits } from "./rebuild";

/**
 * "Unlock links and replies": one keys confirmation per session,
 * asked through `store/keys.ts` (the same module /raise uses). The device keeps the unlock sealed
 * by default, so the next visit opens without asking; with "Ask each visit" chosen the master lives
 * in this tab's memory only and a reload asks again.
 *
 * An account whose confirmations differ (a passkey, an MPC or smart account) gives a different
 * master each time: then nothing is derived. Its Hands' inbox secrets were stored on the device
 * when they were raised, and a link can be shown again only from the locked copy
 * while it still exists.
 */

export { sessionKey, unlock, unlockedFor, unlockRefusedFor, useSessionVersion, type Unlocked, type UnlockOutcome } from "../../store/keys";

/** What this device can do for one of its Hands once the account is unlocked. */
export interface HandSecrets {
  /** The link's 16-byte seed: derived, or opened from the locked copy. */
  seed?: Hex;
  /** The Hand's inbox secret (a chat key) and its public key. */
  inbox?: { secret: Hex; pub: Hex };
  /**
   * The Hand's reply secret and its address, made or kept the way the inbox secret is. Whether the
   * Hand names it (`reply.a1`) is a question of its own (`replyNamed`): a Hand raised before reply
   * keys does not.
   */
  reply?: { secret: Hex; address: Address };
  /**
   * The inbox secret is the one the device's record carries, not one derived from the account.
   * It is whatever the device's storage says, so it is used only once `checkedSecrets` has
   * compared it with what Core keeps for the Hand.
   */
  inboxKept?: true;
  /** A kept inbox secret is waiting for Core's record of the Hand to be compared with. */
  checking?: true;
  /** A kept inbox secret is not the one the Hand names, so it is not used: nothing is read or written with it. */
  inboxRefused?: true;
  /** The key the Hand was offered to a list of this kind with, so the raiser's comments there have the post's own author. Only a derived one. */
  post?: (kind: string) => Promise<Hex>;
  /** Why there is no seed, when there is none. */
  noSeed?: "no-book" | "copy-dropped";
  /** The seed came from the raise's locked copy, which lives until "I saved the link" (or the sweep). */
  fromCopy?: boolean;
}

/** A Hand that was added by its number and whose place in a book is unknown. */
export function hasBook(record: HandRecord): boolean {
  return record.n >= 0 && /^0x[0-9a-fA-F]{16}$/.test(record.book);
}

/**
 * A Hand's keys are found the way they were made, which the record says: one raised while the
 * account gave no master carries its own inbox secret and has a locked copy, whatever the account
 * gives now (an account's answer can change and come back, store/keys.ts "changed").
 */
export async function secretsOf(record: HandRecord, session: Unlocked): Promise<HandSecrets> {
  // One that came from another device and did not open here says nothing of its own secrets: none are made up for it.
  const master = masterFor(session, record);
  if (master && record.inboxSecret === undefined && !(record.came && record.sealed)) {
    if (!hasBook(record)) return { noSeed: "no-book" };
    const secret = await inboxSecretOf(master, record.book, record.n);
    const reply = await replySecretOf(master, record.book, record.n);
    return { seed: await rootSeedOf(master, record.book, record.n), inbox: { secret, pub: publicKeyOf(secret) }, reply: { secret: reply, address: replyAddressOf(reply) }, post: (kind) => postSecretOf(master, record.book, record.n, kind) };
  }
  const out: HandSecrets = {};
  if (record.inboxSecret) {
    out.inbox = { secret: record.inboxSecret, pub: publicKeyOf(record.inboxSecret) };
    out.inboxKept = true;
  }
  if (record.replySecret) out.reply = { secret: record.replySecret, address: replyAddressOf(record.replySecret) };
  // One whose keys are of the account's earlier ones brought its seed with it (store/copies.ts `withItsKeys`).
  if (record.seed) return { ...out, seed: record.seed };
  const copy = await openSeed(record.intent).catch(() => undefined);
  if (copy) {
    out.seed = copy;
    out.fromCopy = true;
  } else out.noSeed = "copy-dropped";
  return out;
}

/**
 * A Hand's secrets as a screen may use them. A derived inbox secret comes from the account's own
 * confirmation and is used as it is. A kept one comes from the device's storage, which anything
 * that can write there could have changed: it is given out only when, with the Hand's kept words,
 * it gives the dataHash Core keeps for the Hand. Until Core has been read nothing is listened on;
 * a secret that does not fit is not used at all, so the device never reads answers from, or
 * writes replies with, a key the Hand does not name.
 */
/**
 * Whether the Hand names this reply key: its kept words, described with the inbox key it has (or
 * none) and the reply key's address, give the dataHash Core keeps. Only then is a reply signed:
 * one signed by a key the Hand does not name would promise the helper nothing.
 */
export function replyNamed(record: HandRecord, secrets: HandSecrets | undefined, dataHash: Hex | undefined): boolean {
  if (!secrets?.reply || !dataHash) return false;
  const words = { mode: record.mode, title: record.title, ...(record.content !== undefined ? { content: record.content } : {}), ...(record.salt ? { salt: record.salt } : {}) };
  return replyFits(words, secrets.inbox?.pub, dataHash, secrets.reply.address);
}

export function checkedSecrets(record: HandRecord, found: HandSecrets, dataHash: Hex | undefined): HandSecrets {
  if (!found.inbox || !found.inboxKept) return found;
  const { inbox, ...rest } = found;
  if (!dataHash) return { ...rest, checking: true };
  const words = { mode: record.mode, title: record.title, ...(record.content !== undefined ? { content: record.content } : {}), ...(record.salt ? { salt: record.salt } : {}) };
  return inboxFits(words, inbox.pub, dataHash, found.reply?.address) ? found : { ...rest, inboxRefused: true };
}
