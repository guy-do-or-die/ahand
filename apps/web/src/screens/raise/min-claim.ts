import { atLeast } from "../../ui/format";

/**
 * The line under the helper's minimum, in money for the reward chosen now: what the helper gets
 * at least, and what is left for those who pass the hand on. Core rounds each kept share down and
 * pays the helper the rest, and the claim may not fall below the minimum, so the helper's least is
 * ui/format.ts `atLeast` and the rest is all the route can keep, together.
 *
 * Two ends say what they cost. At the whole reward nobody who passes it on can keep a share, so
 * the hand may not travel far. At half, the first to pass it on may keep the other half alone.
 * With no reward chosen yet the line stays the rule in words.
 */
export type MinClaimLine =
  | { id: "raise.fine.minClaimWhy" }
  | { id: "raise.fine.minClaimAll"; helper: bigint }
  | { id: "raise.fine.minClaimHalf"; helper: bigint; rest: bigint }
  | { id: "raise.fine.minClaimMoney"; helper: bigint; rest: bigint };

export function minClaimLine(reward: bigint | undefined, minClaimBps: number): MinClaimLine {
  if (reward === undefined || reward <= 0n) return { id: "raise.fine.minClaimWhy" };
  const helper = atLeast(reward, minClaimBps);
  const rest = reward - helper;
  if (rest === 0n) return { id: "raise.fine.minClaimAll", helper };
  if (minClaimBps <= 5_000) return { id: "raise.fine.minClaimHalf", helper, rest };
  return { id: "raise.fine.minClaimMoney", helper, rest };
}
