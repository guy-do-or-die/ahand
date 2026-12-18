import { askingSideOf, donationCounts, namesAuthor, readDonation, readDonees, rootOf, SIGNALS_ABI, type Donation, type DonationSide, type Donee, type Give, type SignalsList } from "@ahand/sdk";
import { isAddressEqual, parseEventLogs, type Address, type Hex, type Log, type PublicClient } from "viem";

/**
 * What either side of a thanked Hand can still leave in AHandSignals, without React: money to a
 * fund (`donate`), or the marks alone (`mintThank`, `mintGive`). Who does it, which funds the money
 * can go to, and which marks appear.
 */

/** What a Hand in Core says of itself that is read here. */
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

/**
 * The account that records this side's marks with no money, while some are left: the raiser its 🙏,
 * with the 🙌 not minted yet, under the same rules as `donorOf`, and the helper its own 🙌. Both
 * cost only gas, and neither comes twice.
 */
export function minterOf(side: DonationSide, hand: DonatedHand, give: Give, place: Pick<DonationPlace, "asker" | "giveMinted">, list: SignalsList | undefined): { donor: Address; mint: true } | undefined {
  if (side === "giving" ? place.giveMinted : place.asker) return undefined;
  const who = donorOf(side, hand, give, place.asker, list);
  return who && { donor: who.donor, mint: true };
}

/** The funds this side can give to: never the raiser, the thanked giver or the donor itself (Signals refuses them). */
export function fundsFor(donees: readonly Donee[], hand: DonatedHand, give: Give, donor: Address): Donee[] {
  return donees.filter(({ account }) => ![hand.raiser, give.signer, donor].some((one) => isAddressEqual(one, account)));
}

/** How many of each mark one card gets. */
export interface Marks {
  thank: number;
  give: number;
  up: bigint;
}

/**
 * The marks that appear with a donation, or with a mint (an `amount` of zero), on the donor's card and on the other side's: the 🙏 and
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

/** A card's marks as a sentence names them, kept on one line: "🙏 👍", with a number only where more than one 👍 comes, "🙏 👍 +3". Empty when there are none. */
export function marksText({ thank, give, up }: Marks): string {
  return [thank > 0 ? "🙏" : "", give > 0 ? "🙌" : "", up > 0n ? "👍" : "", up > 1n ? `+${up}` : ""].filter(Boolean).join("\u00a0");
}

/**
 * What this payer gave to a fund for this Hand, read from the receipt of its own send: Signals'
 * `Donated`, and only Signals'. The receipt of a bundle carries other people's operations too,
 * and any contract can emit an event of the same shape, so the emitter, the Hand and the payer are
 * checked before a sum or a fund is named. With no payer known (a send followed after a reload)
 * the first of Signals' own for this Hand is taken.
 */
export function donatedIn(logs: readonly Log[], signals: Address, handId: bigint, payer: Address | undefined) {
  const own = logs.filter((log) => isAddressEqual(log.address, signals));
  return parseEventLogs({ abi: SIGNALS_ABI, logs: own, eventName: "Donated" }).find((log) => log.args.handId === handId && (payer === undefined || isAddressEqual(log.args.payer, payer)))?.args;
}
