import { aHandSignalsAbi } from "@ahand/abi";
import { COUNT_UNIT, dataHashOf, textCommitOf, giverDownPrice, measuredPrice, nameOf, raiserDownTakes, readDonees, replyDownPrice, roomOf, rootOf, type Donee, type DownPrice, type MatchedData, type Statement } from "@ahand/sdk";
import { encodeFunctionData, getAbiItem, isAddressEqual, parseEventLogs, type Address, type Hex, type AbiEvent, type Log, type PublicClient } from "viem";

import type { Probe } from "../../chain/finality";
import { probeOf } from "../../wallet/effects";

/**
 * The Down's arithmetic and calls (AHandSignals `downRaiser`, `downGiver`), without React.
 * The price is 1 % of a base, rounded down: the reward a giver's signed reply names, or the Hand's
 * whole reward for an asker. A giver's Down takes no more than the room left on the Hand,
 * 1 % of its reward less what the Downs on its raiser took. What is taken has two sizes, and the
 * SDK works both out as Signals does (`DownPrice`): the amount, in the token's smallest units, is
 * what is paid and allowed; the weight, in millionths of a whole token, is what is counted. They are
 * one number only in a measure of six decimals.
 */
export const SIGNALS_ABI = aHandSignalsAbi;
/** A Down that comes to nothing: Signals refuses it. */
export const NOTHING: DownPrice = { amount: 0n, weight: 0n };
/** The 👎 and 👍 ids of AHandSignals. */
export const SIGNAL_UP = 5n;
export const SIGNAL_DOWN = 6n;

export type Role = "raiser" | "giver";

/** What a giver's Down would take of a token of `decimals`: its price, or the room left when that is less; nothing when none is left. */
export function onRaiserTakes(replyReward: bigint, handReward: bigint, takenAgainstRaiser: bigint, decimals: number): { price: DownPrice; takes: DownPrice; room: DownPrice } {
  const room = roomOf(handReward, takenAgainstRaiser);
  return {
    price: replyDownPrice(replyReward, decimals) ?? NOTHING,
    takes: raiserDownTakes(replyReward, room, decimals) ?? NOTHING,
    room: measuredPrice(room, decimals) ?? NOTHING,
  };
}

/**
 * Which line says a Down's price under the form. "giver": 1 % of the Hand's whole reward. On the
 * raiser: "room" when what is left of the room is less than the price, and the line over it says
 * so already; "reply" when the reward the reply names is less than the Hand's reward in Core now,
 * which is so after the raiser added to the reward, and the Hand's card shows the reward now;
 * otherwise "raiser", 1 % of the reward the card shows.
 */
export type PriceLine = "giver" | "raiser" | "reply" | "room";

export function priceLineOf(role: Role, base: bigint, handReward: bigint, takes: bigint, price: bigint): PriceLine {
  if (role === "giver") return "giver";
  if (takes < price) return "room";
  return base < handReward ? "reply" : "raiser";
}

/** What an asker's Down takes: 1 % of the Hand's whole reward. */
export function onGiverTakes(handReward: bigint, decimals: number): DownPrice {
  return giverDownPrice(handReward, decimals) ?? NOTHING;
}

/**
 * Whether Signals takes a Down on this Hand at all: in `measure`, the token Signals counts in on the
 * chain now (shell/funds.tsx `useMeasure`), not the one the build names, with a reward whose 1 %
 * weighs something. Not before the measure and the token's decimals are read.
 */
export function takesDown(hand: { token: Address; reward: bigint }, measure: Address | undefined, decimals: number | undefined): boolean {
  return measure !== undefined && decimals !== undefined && isAddressEqual(hand.token, measure) && onGiverTakes(hand.reward, decimals).weight > 0n;
}

/** What an account's counted sum is after a Down of this weight paid out of it (both in millionths); undefined when the sum does not hold it or there is nothing to pay. */
export function countedAfterOf(counted: bigint, weight: bigint): bigint | undefined {
  return weight > 0n && counted >= weight ? counted - weight : undefined;
}

/** The count a Down leaves on whom it is put: their 👎 before and after, what is counted against them then, and the sum the next 👎 takes (sums in millionths). */
export function countAfter(downed: bigint, weight: bigint): { before: bigint; after: bigint; sum: bigint; next: bigint } {
  const sum = downed + weight;
  const after = rootOf(sum);
  return { before: rootOf(downed), after, sum, next: (after + 1n) ** 2n * COUNT_UNIT };
}

/** The Hand's whole root list, as Signals reads it: the one its dataHash stands for, names sorted. */
export function rootListOf(dataHash: Hex, ofHand: MatchedData): { names: Hex[]; values: Hex[] } | undefined {
  const root = ofHand.statements.find((list: Statement[]) => {
    try {
      return dataHashOf(list).toLowerCase() === dataHash.toLowerCase();
    } catch {
      return false;
    }
  });
  if (!root) return undefined;
  const sorted = root.map(({ name, value }) => ({ name: nameOf(name), value })).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { names: sorted.map((entry) => entry.name), values: sorted.map((entry) => entry.value) };
}

/**
 * Whether showing Signals this list puts the bare hash of the Hand's title on the chain while the
 * rest of its words stand behind a salt: an unlisted Hand's (docs/links.md). A public Hand hides
 * nothing, and a hidden one's list names no title.
 */
export function baresTitle(list: { names: readonly Hex[] }): boolean {
  const has = (name: string) => list.names.some((one) => one.toLowerCase() === nameOf(name).toLowerCase());
  return has("title") && has("private");
}

/**
 * What a Down's words commit to: their text, trimmed, hashed; zero when there are none. On a Hand
 * that hides its words, keyed by `commit`, the key its link's salt gives (`@ahand/sdk` why.ts), so
 * no guess of short words can be checked against the chain; never the bare hash there.
 */
export function textHashOf(text: string, commit?: Hex): Hex {
  return textCommitOf(text, commit);
}

/** A giver's Down on the raiser, priced by the reward the signed reply names or, with `byWhole`, by the Hand's whole reward in Core. */
export function downRaiserCall(signals: Address, handId: bigint, signedReply: { reward: bigint; sig: Hex; names: Hex[]; values: Hex[] }, byWhole: boolean, byCounted: boolean, doneeId: bigint, textHash: Hex) {
  return { to: signals, data: encodeFunctionData({ abi: SIGNALS_ABI, functionName: "downRaiser", args: [handId, signedReply, byWhole, byCounted, doneeId, textHash] }) };
}

export function downGiverCall(signals: Address, handId: bigint, give: { signer: Address; payee: Address; claimBps: number; routeHash: Hex; dataHash: Hex }, byCounted: boolean, doneeId: bigint, textHash: Hex) {
  return { to: signals, data: encodeFunctionData({ abi: SIGNALS_ABI, functionName: "downGiver", args: [handId, give, byCounted, doneeId, textHash] }) };
}

/** A `Down` by this account for this Hand: the 👎 itself, looked for when the wallet's answer was lost. */
export function downProbe(signals: Address, handId: bigint): Probe {
  return probeOf(signals, getAbiItem({ abi: SIGNALS_ABI, name: "Down" }) as AbiEvent, (from) => ({ handId, from }));
}

/**
 * The 👎 this account put on this Hand, read from the receipt of its own send: Signals' `Down`,
 * and only Signals'. The receipt of a bundle carries other people's operations too, a 👎 among
 * them, and any contract can emit an event of the same shape, so the emitter, the Hand and the
 * sender are checked before the page says whether their 👎 grew. The last such one, if any, with
 * its transaction and place, which its words name (why.ts).
 */
export function downIn(logs: readonly Log[], signals: Address, handId: bigint, from: Address) {
  const own = logs.filter((log) => isAddressEqual(log.address, signals));
  const log = parseEventLogs({ abi: SIGNALS_ABI, logs: own, eventName: "Down" })
    .filter((one) => one.args.handId === handId && isAddressEqual(one.args.from, from))
    .at(-1);
  return log && { ...log.args, transactionHash: log.transactionHash, logIndex: log.logIndex };
}

export interface DownReads {
  /** What the Downs on the raiser took, and whether the one on the giver was put. */
  againstRaiser: bigint;
  againstGiver: boolean;
  /** Whether this account put a 👎 on the raiser already. */
  raiserDownedBy: boolean;
  /** The account's counted sum, in millionths of a whole token. */
  counted: bigint;
  /** What is counted against the one the Down is on, in millionths of a whole token. */
  downed: bigint;
  /** The listed donees. */
  donees: Donee[];
  /** The token Signals counts in now: a Hand in another takes no Down. */
  measure: Address;
}

/** Everything the screen reads of Signals for one Hand, the account in and the one the Down is on. */
export async function readDownState(client: PublicClient, signals: Address, handId: bigint, account: Address | undefined, against: Address): Promise<DownReads> {
  const [[againstRaiser, againstGiver], donees, downed, measure, counted, raiserDownedBy] = await Promise.all([
    client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "downs", args: [handId] }),
    readDonees(client, signals),
    client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "downed", args: [against] }),
    client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "measure" }),
    account ? client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "counted", args: [account] }) : Promise.resolve(0n),
    account ? client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "raiserDownedBy", args: [handId, account] }) : Promise.resolve(false),
  ]);
  return { againstRaiser, againstGiver, raiserDownedBy, counted, downed, donees, measure };
}
