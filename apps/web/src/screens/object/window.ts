/**
 * When an objection can be made on a Hand (AHandSignals `downRaiser`, `downGiver`): from the Hand's
 * end for `WORD_WINDOW`, the last second included. The end is its thank, made before its expiry,
 * else its expiry, refunded or not: a refund does not move it. An open Hand has no end and no
 * objection. These are the app's reading of Signals' rule; Signals itself decides.
 */
export const WORD_WINDOW = 30 * 86_400;

export type HandStateName = "open" | "thanked" | "expired" | "refunded" | "missing" | undefined;

/** The second the Hand ended, or undefined while it is open (or unknown). */
export function handEnd(hand: { state: HandStateName; expiry: number; closedAt: number }, now: number): number | undefined {
  if (hand.state === "thanked") return hand.closedAt;
  if (hand.state === "expired" || hand.state === "refunded" || (hand.state === "open" && now > hand.expiry)) return hand.expiry;
  return undefined;
}

/** The objection window now: its last second and the whole days left, or undefined when it is not open. */
export function objectionWindow(hand: { state: HandStateName; expiry: number; closedAt: number }, now: number): { until: number; daysLeft: number } | undefined {
  const end = handEnd(hand, now);
  if (end === undefined) return undefined;
  const until = end + WORD_WINDOW;
  if (now > until) return undefined;
  return { until, daysLeft: Math.ceil((until - now) / 86_400) };
}
