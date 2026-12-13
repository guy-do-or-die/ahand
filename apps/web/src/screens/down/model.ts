import { aHandSignalsAbi } from "@ahand/abi";
import { dataHashOf, nameOf, type MatchedData, type Statement } from "@ahand/sdk";
import { encodeFunctionData, getAbiItem, keccak256, stringToBytes, type Address, type Hex, type AbiEvent, type PublicClient } from "viem";

import type { Probe } from "../../chain/finality";
import { probeOf } from "../../wallet/effects";

/**
 * The Down's arithmetic and calls (AHandSignals `downRaiser`, `downGiver`), without React.
 * The price is 1 % of a base, rounded down: the reward a giver's signed reply names, or the Hand's
 * whole reward for an asker. A giver's Down takes no more than the room left on the Hand,
 * 1 % of its reward less what the Downs on its raiser took. What is taken is also the
 * weight, in millionths of a whole token: one unit for one in a measure of six decimals.
 */
export const SIGNALS_ABI = aHandSignalsAbi;
const PERCENT = 100n;
/** The 👎 and 👍 ids of AHandSignals. */
export const SIGNAL_UP = 5n;
export const SIGNAL_DOWN = 6n;

export type Role = "raiser" | "giver";

/** What a giver's Down would take: its price, or the room left when that is less; zero when none is left. */
export function onRaiserTakes(replyReward: bigint, handReward: bigint, takenAgainstRaiser: bigint): { price: bigint; takes: bigint; room: bigint } {
  const price = replyReward / PERCENT;
  const room = handReward / PERCENT - takenAgainstRaiser;
  const left = room > 0n ? room : 0n;
  return { price, takes: price < left ? price : left, room: left };
}

/** What an asker's Down takes: 1 % of the Hand's whole reward. */
export function onGiverTakes(handReward: bigint): bigint {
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

/** What a Down's words commit to: their text, trimmed, hashed; zero when there are none. */
export function textHashOf(text: string): Hex {
  const trimmed = text.normalize("NFC").replace(/\r\n?/g, "\n").trim();
  return trimmed ? keccak256(stringToBytes(trimmed)) : `0x${"00".repeat(32)}`;
}

export function downRaiserCall(signals: Address, handId: bigint, signedReply: { reward: bigint; sig: Hex; names: Hex[]; values: Hex[] }, byCounted: boolean, doneeId: bigint, textHash: Hex) {
  return { to: signals, data: encodeFunctionData({ abi: SIGNALS_ABI, functionName: "downRaiser", args: [handId, signedReply, byCounted, doneeId, textHash] }) };
}

export function downGiverCall(signals: Address, handId: bigint, give: { signer: Address; payee: Address; claimBps: number; routeHash: Hex; dataHash: Hex }, byCounted: boolean, doneeId: bigint, textHash: Hex) {
  return { to: signals, data: encodeFunctionData({ abi: SIGNALS_ABI, functionName: "downGiver", args: [handId, give, byCounted, doneeId, textHash] }) };
}

/** A `Down` by this account for this Hand: the 👎 itself, looked for when the wallet's answer was lost. */
export function downProbe(signals: Address, handId: bigint): Probe {
  return probeOf(signals, getAbiItem({ abi: SIGNALS_ABI, name: "Down" }) as AbiEvent, (from) => ({ handId, from }));
}

export interface DownReads {
  /** What the Downs on the raiser took, and whether the one on the giver was put. */
  againstRaiser: bigint;
  againstGiver: boolean;
  /** Whether this account put a 👎 on the raiser already. */
  raiserDownedBy: boolean;
  /** The account's counted sum, in millionths of a whole token. */
  counted: bigint;
  /** The listed donees, by number, with their accounts. */
  donees: { id: bigint; account: Address }[];
}

/** Everything the screen reads of Signals for one Hand and one account. */
export async function readDownState(client: PublicClient, signals: Address, handId: bigint, account: Address | undefined): Promise<DownReads> {
  const [said, count, counted, raiserDownedBy] = await Promise.all([
    client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "downs", args: [handId] }),
    client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "doneesCount" }),
    account ? client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "counted", args: [account] }) : Promise.resolve(0n),
    account ? client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "raiserDownedBy", args: [handId, account] }) : Promise.resolve(false),
  ]);
  const ids = Array.from({ length: Number(count) }, (_, index) => BigInt(index + 1));
  const rows = await Promise.all(ids.map((id) => client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "donees", args: [id] })));
  const donees = rows.flatMap((row, index) => {
    const [account, listed] = row as readonly [Address, boolean];
    return listed ? [{ id: ids[index]!, account }] : [];
  });
  const [againstRaiser, againstGiver] = said as readonly [bigint, boolean];
  return { againstRaiser, againstGiver, raiserDownedBy: raiserDownedBy as boolean, counted: counted as bigint, donees };
}
