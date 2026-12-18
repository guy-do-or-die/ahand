import { isAddressEqual, type Address } from "viem";

import { leavesDown } from "../give/signed-reply";

/**
 * The one line over the raiser's reply field that says a reply lets the giver put a Down
 * (`my.reply.down`, drawn by Answer.tsx), kept free of React so it is tested on its own.
 *
 * It stands where a reply to this giver is signed and the Hand's reward leaves a Down, by the
 * measure Signals counts in on the chain now: until that is read, or where it cannot be, nothing
 * is said. It stands only before the first such reply on this device (`said`, the
 * `signedReplySaid` pref) and while nothing has been replied to this giver.
 */
export function replyDownShown(at: {
  /** The reply field is there: the inbox key and the giver's chat key are known. */
  field: boolean;
  signals: boolean;
  /** The token Signals counts in, read from the chain; undefined until read or where it cannot be. */
  measure: Address | undefined;
  replySecret: boolean;
  token: Address | undefined;
  reward: bigint | undefined;
  decimals: number | undefined;
  /** Whether the device has said it already; undefined until the prefs are read. */
  said: boolean | undefined;
  /** A signed reply went from this page. */
  replied: boolean;
  /** Replies to this giver on the device. */
  notes: number;
}): boolean {
  const signed = at.signals && at.measure !== undefined && at.replySecret && at.token !== undefined && isAddressEqual(at.token, at.measure);
  const leaves = signed && at.reward !== undefined && at.decimals !== undefined && leavesDown(at.reward, at.decimals);
  return Boolean(at.field && leaves && at.said === false && !at.replied && at.notes === 0);
}

/**
 * Whether a reply that went leaves the line recorded as said on this device: only where the line
 * stood over the field for that reply and the reply went signed. A reply signed by the build's
 * measure while Signals' was not read went under no line, so the line still stands for the next.
 */
export const replyDownSaidBy = (shown: boolean, signed: boolean): boolean => shown && signed;
