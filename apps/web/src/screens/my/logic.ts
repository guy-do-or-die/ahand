import { BPS, type Give, type SignedShake } from "@ahand/sdk";
import { isHex, zeroAddress, type Address, type Hex } from "viem";

/**
 * The plain arithmetic of "My hands", kept free of the chain, the store and React
 * so it is tested on its own.
 */

export const DAY = 86_400;
/** Under this much time left by the network's clock, a hand gets the "keep it open longer?" band. */
export const CARE_BAND_SECONDS = 7 * DAY;

/**
 * A device's code: its 8-byte book, 16 hex characters. Not a secret.
 * Written in four groups of four so a person can read it out; read back with or without the
 * groups, a 0x prefix, spaces or dashes, in either case.
 */
export function formatCode(book: Hex): string {
  const digits = book.slice(2).toLowerCase();
  return digits.match(/.{1,4}/g)!.join(" ");
}

export function parseCode(text: string): Hex | undefined {
  const digits = text.trim().replace(/^0x/i, "").replace(/[\s-]/g, "").toLowerCase();
  if (!/^[0-9a-f]{16}$/.test(digits)) return undefined;
  const book = `0x${digits}` as Hex;
  return isHex(book) ? book : undefined;
}

/** A hand's number as typed: a whole number of at most 78 digits (uint256), or undefined. */
export function parseHandNumber(text: string): bigint | undefined {
  const digits = text.trim().replace(/^#/, "");
  if (!/^[0-9]{1,78}$/.test(digits)) return undefined;
  const value = BigInt(digits);
  return value > 0n ? value : undefined;
}

/**
 * The account's Hands that Core keeps and this device does not. A raise of this device whose
 * number is not known yet is told by its root key, so it never stands in the list twice.
 */
export function notKept<H extends { handId: bigint; rootKey: Address }>(hands: readonly H[], kept: readonly { handId?: string; rootKey?: Address }[]): H[] {
  const numbers = new Set(kept.map((record) => record.handId));
  const roots = new Set(kept.map((record) => record.rootKey?.toLowerCase()));
  return hands.filter((hand) => !numbers.has(hand.handId.toString()) && !roots.has(hand.rootKey.toLowerCase()));
}

/**
 * Time left by the network's clock. Undefined before a block arrives (nothing that depends on
 * "now" is claimed then); zero once the end has come.
 */
export function secondsLeft(expiry: number, now: number | undefined): number | undefined {
  if (now === undefined) return undefined;
  return Math.max(0, expiry - now);
}

/** Whole days left, rounded down; a hand with 6 days and 23 hours left has 6. */
export function daysLeft(seconds: number): number {
  return Math.floor(seconds / DAY);
}

/** Whether an open hand should carry the "keep it open longer?" band. */
export function wantsCare(state: string | undefined, seconds: number | undefined): boolean {
  return state === "open" && seconds !== undefined && seconds < CARE_BAND_SECONDS;
}

export interface SplitRow {
  role: "shaker" | "giver";
  /** A Shake's position on the route; none for the giver. */
  position?: number;
  /** Where the money would land; undefined for a Shake that named no payee (it keeps nothing). */
  payee?: Address;
  amount: bigint;
  /** The share in basis points: claimBps − nextClaimBps for a Shake, the rest for the giver. */
  bps: number;
}

/**
 * Who would get what if this Give were thanked now, by Core's own arithmetic (AHandCore
 * `_payShakers`, `_payGiver`): each Shake's margin is ⌊reward × (claimBps − nextClaimBps) / 10 000⌋,
 * and the giver gets whatever is left, rounding included. A prediction for a reward that can still
 * grow, never a record of money that moved.
 */
export function predictSplit(reward: bigint, signedShakes: readonly SignedShake[], give: Pick<Give, "payee" | "claimBps">): SplitRow[] {
  const rows: SplitRow[] = [];
  let rest = reward;
  signedShakes.forEach(({ shake }, position) => {
    const bps = shake.claimBps - shake.nextClaimBps;
    const amount = (reward * BigInt(bps)) / BigInt(BPS);
    rest -= amount;
    rows.push({ role: "shaker", position, ...(shake.payee === zeroAddress ? {} : { payee: shake.payee }), amount, bps });
  });
  rows.push({ role: "giver", payee: give.payee, amount: rest, bps: give.claimBps });
  return rows;
}

/**
 * What this device can say about a Hand's answers right now. Only `read` lets a screen say there
 * are none: every relay has answered an unlocked read of the inbox (or could not be reached, and
 * at least one answered), and whatever came is stored and judged.
 * - `no-relay`: the build names no relay, so answers reach this device only by being pasted;
 * - `locked`: no keys confirmation this visit (or another account's Hand), so the inbox is unread;
 * - `no-key`: unlocked, but this device does not hold the Hand's reply key;
 * - `reading`: the read is under way;
 * - `unreachable`: no relay could be reached;
 * - `other`: an account is in, and it is not the one this Hand was raised with. The lock opens
 *   for that account only, so nothing here can be unlocked and the screen says which is the matter.
 */
export type InboxSight = "no-relay" | "locked" | "other" | "no-key" | "reading" | "unreachable" | "read";

export function inboxSight(at: {
  /** Relays the build names. */
  relays: number;
  /** An account is in and it is not the Hand's raiser. */
  other?: boolean;
  unlocked: boolean;
  /** Not unlocked yet, and opening by itself with nothing to press (parts.tsx `useOpensItself`). */
  opening?: boolean;
  /** Whether the session gave the Hand's reply key; undefined while it is being worked out. */
  key: boolean | undefined;
  /** Relays that answered the read in full, and relays that could not be read. */
  read: number;
  failed: number;
  /** An answer is still being stored, read back or judged. */
  busy: boolean;
}): InboxSight {
  if (at.relays === 0) return at.busy ? "reading" : "no-relay";
  if (at.other) return "other";
  // Opening by itself is already reading as far as the person is concerned: nothing asks them to unlock.
  if (!at.unlocked) return at.opening ? "reading" : "locked";
  if (at.key === false) return "no-key";
  if (at.key === undefined) return "reading";
  if (at.read === 0 && at.failed >= at.relays) return "unreachable";
  if (at.busy || at.read + at.failed < at.relays) return "reading";
  return "read";
}

export interface WordsLine {
  id: string;
  values?: Record<string, number>;
}

/** The list's line where the number of answers goes: `answers` are those Core accepted. */
export function countLine(sight: InboxSight, answers: number): WordsLine {
  if (answers > 0) return { id: sight === "locked" ? "my.answers.lockedCount" : "my.answers.count", values: { n: answers } };
  switch (sight) {
    case "locked":
      return { id: "my.answers.locked" };
    case "other":
      return { id: "my.answers.other" };
    case "no-key":
      return { id: "my.answers.noKey" };
    case "no-relay":
      return { id: "my.answers.nonePasted" };
    case "reading":
      return { id: "my.answers.reading" };
    case "unreachable":
      return { id: "my.answers.unreachable" };
    case "read":
      return { id: "my.answers.count", values: { n: 0 } };
  }
}

/**
 * The lines over a Hand's answers on its page. `cards` is everything shown under them (answers
 * and refused messages); "Nothing has arrived yet." stands only after a read, over no card.
 */
export function answersLines(sight: InboxSight, cards: number, relaysRead: number): WordsLine[] {
  switch (sight) {
    case "no-relay":
      return [{ id: "my.answers.noRelay" }];
    case "locked":
      return [{ id: cards > 0 ? "my.answers.lockedMore" : "my.answers.locked" }];
    case "other":
      // The page says it once, over the answers, with what to do.
      return [];
    case "no-key":
      return [{ id: "my.answers.noKey" }];
    case "reading":
      return [{ id: "my.answers.reading" }];
    case "unreachable":
      return [{ id: "my.answers.unreachable" }];
    case "read":
      return [{ id: "my.answers.listening", values: { n: relaysRead } }, ...(cards === 0 ? [{ id: "my.answers.none" }] : [])];
  }
}
