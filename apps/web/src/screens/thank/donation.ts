import { askingSideOf, donationCounts, leastDonation, namesAuthor, readDonation, readDonees, rootOf, SIGNALS_ABI, type Donation, type DonationSide, type Donee, type Give, type SignalsList } from "@ahand/sdk";
import { isAddressEqual, type Address, type Hex, type PublicClient } from "viem";

/**
 * A donation from either side of a thanked Hand (AHandSignals `donate`), without React: who makes
 * it, which funds it can go to, how much is offered first, and which marks appear with it.
 */

/** What a Hand in Core says of itself that a donation reads. */
export interface DonatedHand {
  raiser: Address;
  token: Address;
  reward: bigint;
  dataHash: Hex;
}

/** What Signals says of the Hand for one side, read on every block. */
export interface DonationPlace {
  /** The token Signals counts in now: a Hand in another takes no plain donation. */
  measure: Address;
  donees: Donee[];
  asker: Address | undefined;
  giveMinted: boolean;
  /** This side's donation, once it made one, with the fund's account. */
  donation?: Donation & { account: Address };
}

export async function readDonationPlace(client: PublicClient, signals: Address, handId: bigint, side: DonationSide): Promise<DonationPlace> {
  const [{ asker, giveMinted, donation }, donees, measure] = await Promise.all([
    readDonation(client, signals, handId, side),
    readDonees(client, signals),
    client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "measure" }),
  ]);
  if (!donation) return { measure, donees, asker, giveMinted };
  // A fund taken off the list since keeps its account under its number.
  const [account] = await client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "donees", args: [donation.doneeId] });
  return { measure, donees, asker, giveMinted, donation: { ...donation, account } };
}

/**
 * The account this side donates with, and whether the Hand's thank has to be minted first (a Hand
 * with data while nobody is recorded as having asked). Undefined when Signals lets nobody on this
 * device donate on the asking side: the list names an author, or is not here to be shown.
 */
export function donorOf(side: DonationSide, hand: DonatedHand, give: Give, asker: Address | undefined, list: SignalsList | undefined): { donor: Address; mint: boolean } | undefined {
  if (side === "giving") return { donor: give.signer, mint: false };
  const recorded = askingSideOf(hand, asker);
  if (recorded) return { donor: recorded, mint: false };
  return list && !namesAuthor(list) ? { donor: hand.raiser, mint: true } : undefined;
}

/** The funds this side can give to: never the raiser, the thanked giver or the donor itself (Signals refuses them). */
export function fundsFor(donees: readonly Donee[], hand: DonatedHand, give: Give, donor: Address): Donee[] {
  return donees.filter(({ account }) => ![hand.raiser, give.signer, donor].some((one) => isAddressEqual(one, account)));
}

/** The amount the field starts with: two whole dollars, the least that counts one to each side, or the least Signals takes, in whole dollars, when that is more. */
export function firstAmount(reward: bigint, decimals: number): bigint {
  const whole = 10n ** BigInt(decimals);
  const least = (leastDonation(reward) + whole - 1n) / whole;
  return (least > 2n ? least : 2n) * whole;
}

/** How many of each mark one card gets. */
export interface Marks {
  thank: number;
  give: number;
  up: bigint;
}

/**
 * The marks that appear with the donation, on the donor's card and on the other side's: the 🙏 and
 * the 🙌 not minted yet, and each side's growth of 👍 (`counted` is what each counted so far). A
 * giver's donation mints and counts for the giver alone.
 */
export function marksOf(input: { side: DonationSide; amount: bigint; decimals: number; place: Pick<DonationPlace, "asker" | "giveMinted">; counted: { asking: bigint; giving: bigint } }): { asking: Marks; giving: Marks } {
  const { side, place, counted } = input;
  const more = donationCounts(input.amount, input.decimals, side);
  const grown = (before: bigint, add: bigint) => rootOf(before + add) - rootOf(before);
  return {
    asking: { thank: side === "asking" && !place.asker ? 1 : 0, give: 0, up: grown(counted.asking, more.asking) },
    giving: { thank: 0, give: place.giveMinted ? 0 : 1, up: grown(counted.giving, more.giving) },
  };
}

/** A card's marks as a sentence names them: "🙏 +1, 👍 +1", each kept on one line with its number. Empty when there are none. */
export function marksText({ thank, give, up }: Marks): string {
  return [thank > 0 ? `🙏\u00a0+${thank}` : "", give > 0 ? `🙌\u00a0+${give}` : "", up > 0n ? `👍\u00a0+${up}` : ""].filter(Boolean).join(", ");
}
