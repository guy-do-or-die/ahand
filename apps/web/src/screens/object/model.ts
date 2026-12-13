import { aHandSignalsAbi } from "@ahand/abi";
import { dataHashOf, nameOf, type MatchedData, type Statement } from "@ahand/sdk";
import { encodeFunctionData, getAbiItem, keccak256, stringToBytes, type Address, type Hex, type AbiEvent, type PublicClient } from "viem";

import type { Probe } from "../../chain/finality";
import { probeOf } from "../../wallet/effects";

/**
 * The objection's arithmetic and calls (AHandSignals `downAsker`, `downGiver`), without React.
 * The price is 1 % of a base, rounded down: the reward a helper's receipt names, or the Hand's
 * whole reward for an asker. A helper's objection takes no more than the room left on the Hand,
 * 1 % of its reward less what the objections against its raiser took. What is taken is also the
 * weight, in millionths of a whole token: one unit for one in a measure of six decimals.
 */
export const SIGNALS_ABI = aHandSignalsAbi;
const PERCENT = 100n;
/** The 👎 and 👍 ids of AHandSignals. */
export const SIGNAL_UP = 5n;
export const SIGNAL_DOWN = 6n;

export type Side = "asker" | "giver";

/** What a helper's objection would take: its price, or the room left when that is less; zero when none is left. */
export function helperTakes(receiptReward: bigint, handReward: bigint, takenAgainstRaiser: bigint): { price: bigint; takes: bigint; room: bigint } {
  const price = receiptReward / PERCENT;
  const room = handReward / PERCENT - takenAgainstRaiser;
  const left = room > 0n ? room : 0n;
  return { price, takes: price < left ? price : left, room: left };
}

/** What an asker's objection takes: 1 % of the Hand's whole reward. */
export function askerTakes(handReward: bigint): bigint {
  return handReward / PERCENT;
}

/** The visible count a sum gives, as Signals gives it: the square root of its whole units, rounded down (the sum in millionths). */
export function visible(millionths: bigint): bigint {
  const whole = millionths / 1_000_000n;
  if (whole < 2n) return whole;
  let x = whole;
  let y = (x + 1n) / 2n;
  while (y < x) {
    x = y;
    y = (x + whole / x) / 2n;
  }
  return x;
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

/** What an objection's words commit to: their text, trimmed, hashed; zero when there are none. */
export function textHashOf(text: string): Hex {
  const trimmed = text.normalize("NFC").replace(/\r\n?/g, "\n").trim();
  return trimmed ? keccak256(stringToBytes(trimmed)) : `0x${"00".repeat(32)}`;
}

export function downAskerCall(signals: Address, handId: bigint, receipt: { reward: bigint; sig: Hex; names: Hex[]; values: Hex[] }, byCounted: boolean, doneeId: bigint, textHash: Hex) {
  return { to: signals, data: encodeFunctionData({ abi: SIGNALS_ABI, functionName: "downAsker", args: [handId, receipt, byCounted, doneeId, textHash] }) };
}

export function downGiverCall(signals: Address, handId: bigint, give: { signer: Address; payee: Address; claimBps: number; routeHash: Hex; dataHash: Hex }, byCounted: boolean, doneeId: bigint, textHash: Hex) {
  return { to: signals, data: encodeFunctionData({ abi: SIGNALS_ABI, functionName: "downGiver", args: [handId, give, byCounted, doneeId, textHash] }) };
}

/** A `Down` by this account for this Hand: the objection itself, looked for when the wallet's answer was lost. */
export function objectedProbe(signals: Address, handId: bigint): Probe {
  return probeOf(signals, getAbiItem({ abi: SIGNALS_ABI, name: "Down" }) as AbiEvent, (from) => ({ handId, from }));
}

export interface ObjectionReads {
  /** What the objections against the raiser took, and whether the one against the giver was made. */
  againstRaiser: bigint;
  againstGiver: boolean;
  /** Whether this account objected against the raiser already. */
  objectedBy: boolean;
  /** The account's counted sum, in millionths of a whole token. */
  counted: bigint;
  /** The listed donees, by number, with their accounts. */
  donees: { id: bigint; account: Address }[];
}

/** Everything the screen reads of Signals for one Hand and one account. */
export async function readObjection(client: PublicClient, signals: Address, handId: bigint, account: Address | undefined): Promise<ObjectionReads> {
  const [said, count, counted, objectedBy] = await Promise.all([
    client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "said", args: [handId] }),
    client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "doneesCount" }),
    account ? client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "counted", args: [account] }) : Promise.resolve(0n),
    account ? client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "objectedBy", args: [handId, account] }) : Promise.resolve(false),
  ]);
  const ids = Array.from({ length: Number(count) }, (_, index) => BigInt(index + 1));
  const rows = await Promise.all(ids.map((id) => client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "donees", args: [id] })));
  const donees = rows.flatMap((row, index) => {
    const [account, listed] = row as readonly [Address, boolean];
    return listed ? [{ id: ids[index]!, account }] : [];
  });
  const [againstRaiser, againstGiver] = said as readonly [bigint, boolean];
  return { againstRaiser, againstGiver, objectedBy: objectedBy as boolean, counted: counted as bigint, donees };
}
