import { encodeFunctionData, zeroAddress, type Address } from "viem";

import type { PublicClient } from "./client.js";
import { COUNT_UNIT, SIGNALS_ABI } from "./down.js";
import { approveCall, type Call } from "./tx.js";
import type { Give } from "./types.js";

/**
 * Donations in AHandSignals: what a screen reads before one is made, and the calls that make it.
 *
 * Each side of a thanked Hand donates once, to a donee Signals' owner lists (`readDonees`),
 * exactly 1 % of the reward, which Signals works out itself, in the Hand's token, which must be
 * Signals' measure (`donate`; a Hand in another token is swapped by `donateV3` and `donateV4`,
 * which nothing here builds). A Hand with no reward takes none. The money goes from the donor
 * straight to the donee, so the donor approves Signals first, for exactly that sum: the call names
 * none, and the allowance is the only bound on it. Nothing brings the money back.
 *
 *   asking  the one who asked (`askingSideOf`): half is counted to it, with the odd unit, and half
 *           to the signer of the thanked Give. The 🙏 and the 🙌 not minted yet are minted with it.
 *           On a Hand with data nobody donates until `mintThank` is shown the Hand's list.
 *   giving  the signer of the thanked Give: its half is counted to it, the other half to nobody,
 *           and its 🙌 is minted if it was not. Nobody has to be recorded as having asked.
 *
 * An account's 👍 are the square root of the whole tokens it counted (`rootOf`).
 *
 * Nothing here signs or sends: the writes are `Call`s, as in tx.ts.
 */

/** The side of a thanked Hand that donates: the one who asked, or the signer of the Give it thanked. */
export type DonationSide = "asking" | "giving";

/** What a side of a Hand of this reward donates, as Signals works it out: 1 % of it, rounded up to the token's smallest unit. Zero for no reward, which Signals refuses (`NoReward`). */
export function donationOf(reward: bigint): bigint {
  return (reward + 99n) / 100n;
}

/** The square root of the whole tokens in a sum of millionths, rounded down: the 👍 of `counted`, the 👎 of `downed`. */
export function rootOf(millionths: bigint): bigint {
  const whole = millionths / COUNT_UNIT;
  if (whole < 2n) return whole;
  let x = whole;
  let y = (x + 1n) / 2n;
  while (y < x) {
    x = y;
    y = (x + whole / x) / 2n;
  }
  return x;
}

/** What a donation adds to `counted` of each side, in millionths of one token of a measure of `decimals`. */
export function donationCounts(amount: bigint, decimals: number, side: DonationSide): { asking: bigint; giving: bigint } {
  const counted = (amount * COUNT_UNIT) / 10n ** BigInt(decimals);
  const half = counted / 2n;
  return { asking: side === "asking" ? counted - half : 0n, giving: half };
}

/** A side's donation on a Hand: the donee's number and what reached it, in millionths of one token. */
export interface Donation {
  doneeId: bigint;
  reached: bigint;
}

/** What Signals holds of a thanked Hand: who is recorded as having asked, whether the 🙌 was minted, and a side's donation. */
export async function readDonation(
  client: PublicClient,
  signals: Address,
  handId: bigint,
  side: DonationSide,
): Promise<{ asker: Address | undefined; giveMinted: boolean; donation: Donation | undefined }> {
  const [[asker, giveMinted], [doneeId, reached]] = await Promise.all([
    client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "minted", args: [handId] }),
    client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: side === "asking" ? "donations" : "giverDonations", args: [handId] }),
  ]);
  return { asker: asker === zeroAddress ? undefined : asker, giveMinted, donation: doneeId === 0n ? undefined : { doneeId, reached } };
}

/** A donation to a listed donee: Signals takes 1 % of the reward (`donationOf`). Sent by the side that donates; `give` is the Give the raiser thanked. */
export function donateCall(signals: Address, handId: bigint, give: Give, doneeId: bigint): Call {
  return { to: signals, data: encodeFunctionData({ abi: SIGNALS_ABI, functionName: "donate", args: [handId, give, doneeId] }) };
}

/** Which step of a donation a call is. */
export type DonationStep = "mint" | "approve" | "donate";

/**
 * The calls of one donation in order, each only when it is needed: the mint that records who asked
 * (`mintThankCall`, on a Hand with data while nobody is recorded), the approval of exactly 1 % of
 * the reward when Signals may not move that much yet, then the donation.
 */
export function donationCalls(input: {
  measure: Address;
  signals: Address;
  handId: bigint;
  give: Give;
  doneeId: bigint;
  /** The Hand's reward. */
  reward: bigint;
  /** What Signals may move of the donor's money now. */
  allowance: bigint;
  mint?: Call;
}): { step: DonationStep; call: Call }[] {
  const amount = donationOf(input.reward);
  return [
    ...(input.mint ? [{ step: "mint" as const, call: input.mint }] : []),
    ...(input.allowance < amount ? [{ step: "approve" as const, call: approveCall(input.measure, input.signals, amount) }] : []),
    { step: "donate" as const, call: donateCall(input.signals, input.handId, input.give, input.doneeId) },
  ];
}
