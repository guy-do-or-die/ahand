/**
 * One day of the chain in numbers, from 00:00 to 24:00 UTC: what Core and Tip logged, with the
 * closed Hands' own times from Core's views. Numbers only, never an address. A node may leave logs
 * out and say nothing, so the caller believes the numbers two nodes share (nodes.ts).
 */
import { aHandCoreAbi, aHandTipAbi } from "@ahand/abi";
import { findBlockAt, readLogWindows } from "@ahand/sdk";
import { decodeEventLog, formatUnits, numberToHex, type Address, type Hex, type PublicClient } from "viem";

import type { Books } from "./money.ts";
import type { MoneySpec } from "./settings.ts";

const DAY = 86_400;

/** The sums of one listed token, in its smallest units. */
export interface Sums {
  symbol: string;
  decimals: number;
  raised: bigint;
  thanked: bigint;
  refunded: bigint;
  tipped: bigint;
  /** Began to wait that day. */
  pending: bigint;
  /** Now, at the books' block. */
  openNow: bigint;
  waitingNow: bigint;
}

export interface Day {
  date: string;
  raised: number;
  /** Raised by the watcher's own robot person, of `raised`. */
  robot: number;
  thanked: number;
  refunded: number;
  tips: number;
  pending: number;
  /** Seconds from raise to thank of each Hand thanked that day, shortest first. */
  waits: number[];
  /** Shakes on the route of each Hand thanked that day. */
  shakes: number[];
  openHands: number;
  /** Thanked Hands whose payouts are not read yet: what they left waiting is not in `waitingNow`. */
  unread: number;
  sums: Sums[];
}

interface RawLog {
  address: Address;
  topics: [Hex, ...Hex[]];
  data: Hex;
}

/** The date of the last whole day before `time` (seconds), or of `time` itself with `today`. */
export const dateOf = (time: number) => new Date(time * 1000).toISOString().slice(0, 10);

export async function readDay(client: PublicClient, spec: MoneySpec, books: Books, date: string, robot?: Address): Promise<Day> {
  const start = Date.parse(`${date}T00:00:00Z`) / 1000;
  const end = start + DAY;
  if (!Number.isInteger(start) || end > books.time) throw new Error(`${date} is not a day that has ended`);
  const [fromBlock, after] = [await findBlockAt(client, start), await findBlockAt(client, end)];
  const contracts = [spec.core, ...(spec.tip ? [spec.tip] : [])];
  const logs = await readLogWindows(client, { fromBlock, toBlock: after - 1n }, (from, to) =>
    client.request({ method: "eth_getLogs", params: [{ address: contracts, fromBlock: numberToHex(from), toBlock: numberToHex(to) }] }) as unknown as Promise<RawLog[]>,
  );

  const same = (a: Address, b: Address) => a.toLowerCase() === b.toLowerCase();
  const sums = new Map(
    spec.tokens.map((token) => {
      const of = (rows: readonly { token: Address; amount: string }[]) => rows.filter((row) => same(row.token, token.address)).reduce((sum, row) => sum + BigInt(row.amount), 0n);
      const openNow = of(Object.values(books.open).map(({ token, reward }) => ({ token, amount: reward })));
      return [token.address.toLowerCase(), { symbol: token.symbol, decimals: token.decimals, raised: 0n, thanked: 0n, refunded: 0n, tipped: 0n, pending: 0n, openNow, waitingNow: of(books.waiting) } as Sums];
    }),
  );
  const day: Day = { date, raised: 0, robot: 0, thanked: 0, refunded: 0, tips: 0, pending: 0, waits: [], shakes: [], openHands: Object.keys(books.open).length + books.strange.length, unread: books.unread.length, sums: [...sums.values()] };
  const thanked: bigint[] = [];
  for (const log of logs) {
    const { eventName, args } = decodeEventLog({ abi: same(log.address, spec.core) ? aHandCoreAbi : aHandTipAbi, data: log.data, topics: log.topics }) as { eventName: string; args: Record<string, unknown> };
    const sum = args.token ? sums.get((args.token as Address).toLowerCase()) : undefined;
    if (eventName === "Raised") {
      day.raised++;
      if (robot && same(args.raiser as Address, robot)) day.robot++;
      if (sum) sum.raised += args.reward as bigint;
    } else if (eventName === "Thanked") {
      day.thanked++;
      thanked.push(args.handId as bigint);
      if (sum) sum.thanked += args.reward as bigint;
    } else if (eventName === "Refunded") {
      day.refunded++;
      if (sum) sum.refunded += args.reward as bigint;
    } else if (eventName === "Pending") {
      day.pending++;
      if (sum) sum.pending += args.amount as bigint;
    } else if (eventName === "Tipped") {
      day.tips++;
      if (sum) sum.tipped += args.amount as bigint;
    }
  }
  const core = { address: spec.core, abi: aHandCoreAbi } as const;
  const rows = thanked.length
    ? await client.multicall({
        allowFailure: false,
        multicallAddress: spec.multicall,
        contracts: thanked.flatMap((id) => [{ ...core, functionName: "hands", args: [id] } as const, { ...core, functionName: "thanks", args: [id] } as const]),
      })
    : [];
  for (let i = 0; i < rows.length; i += 2) {
    const [hand, thank] = [rows[i] as readonly unknown[], rows[i + 1] as readonly unknown[]];
    day.waits.push((hand[3] as number) - (hand[2] as number));
    day.shakes.push(thank[4] as number);
  }
  day.waits.sort((a, b) => a - b);
  return day;
}

/** 90 s, 12 min, 5 h, 3 days: the two last digits that matter. */
export function span(seconds: number): string {
  const [size, unit] = ([[DAY, "days"], [3_600, "h"], [60, "min"]] as const).find(([size]) => seconds >= 2 * size) ?? [1, "s"];
  return `${Math.round(seconds / size)} ${unit}`;
}

/** The day as a small Markdown table. */
export function dayText(day: Day): string {
  const middle = day.waits[Math.floor((day.waits.length - 1) / 2)];
  const money = (pick: (sums: Sums) => bigint) => day.sums.map((sums) => `${formatUnits(pick(sums), sums.decimals)} ${sums.symbol}`).join(", ");
  const passes = day.shakes.reduce((sum, n) => sum + n, 0);
  const rows: [string, string][] = [
    ["Hands raised", `${day.raised}${day.robot ? `, ${day.robot} of them by the robot person` : ""}`],
    ["their rewards", money((s) => s.raised)],
    ["Hands thanked", String(day.thanked)],
    ["their rewards", money((s) => s.thanked)],
    ["from raise to thanks", middle === undefined ? "-" : `half within ${span(middle)}, the longest ${span(day.waits.at(-1)!)}`],
    ["Shakes on them", day.thanked ? `${passes}, on ${day.shakes.filter((n) => n > 0).length} of ${day.thanked}` : "-"],
    ["Hands refunded", String(day.refunded)],
    ["their rewards", money((s) => s.refunded)],
    ["tips", `${day.tips}, ${money((s) => s.tipped)}`],
    ["payouts that began to wait", `${day.pending}, ${money((s) => s.pending)}`],
    ["open Hands now", `${day.openHands}, ${money((s) => s.openNow)}`],
    ["waiting payouts now", `${money((s) => s.waitingNow)}${day.unread ? `, with ${day.unread} thanked Hands not read yet` : ""}`],
  ];
  return [`| ${day.date} (UTC) | |`, "|---|---|", ...rows.map(([name, value]) => `| ${name} | ${value} |`)].join("\n");
}
