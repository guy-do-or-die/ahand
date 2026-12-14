/**
 * Whom a thank may have left waiting. Core's `pending` cannot be listed, and the state of a thanked
 * Hand does not keep its payees: only the logs of its thank name them. They are read by windows,
 * the newest thank first, so a window serves every thank in it, however many there are.
 *
 * A Hand counts as read when its `Paid` and `Pending` logs add up to its reward, so a node that
 * leaves logs out is not believed. One node is enough here, since public nodes drop old blocks and
 * the rest can no longer say: a payee's name only says where to look, and how much waits there is
 * asked of two nodes. A name left out by a node that calls the payout paid shows as money in Core
 * that nobody is known for (money.ts). What no node gives, or what there was no time for, is left
 * for the next look.
 */
import { aHandCoreAbi } from "@ahand/abi";
import { findBlockAt, logWindowOf, readLogWindows } from "@ahand/sdk";
import { getAbiItem, type Address, type PublicClient } from "viem";

import { said } from "./found.ts";
import { hostOf, type Node } from "./nodes.ts";

/** A thanked Hand with a reward whose payouts are to be read. */
export interface Due {
  hand: number;
  token: Address;
  reward: string;
  closedAt: number;
}

const EVENTS = [getAbiItem({ abi: aHandCoreAbi, name: "Thanked" }), getAbiItem({ abi: aHandCoreAbi, name: "Paid" }), getAbiItem({ abi: aHandCoreAbi, name: "Pending" })] as const;

/** Gives `tell` each Hand one node can say all of, with the payees left waiting, until the time `until` (ms). */
async function readFrom(client: PublicClient, core: Address, due: readonly Due[], until: number, tell: (hand: number, payees: Address[]) => void): Promise<void> {
  const latest = await client.getBlock({ blockTag: "latest" });
  let left = [...due].sort((a, b) => b.closedAt - a.closedAt || b.hand - a.hand);
  while (left.length > 0 && Date.now() < until) {
    const newest = left[0]!;
    const toBlock = newest.closedAt >= Number(latest.timestamp) ? latest.number : (await findBlockAt(client, newest.closedAt + 1)) - 1n;
    const size = BigInt(logWindowOf(client));
    const fromBlock = toBlock >= size ? toBlock - size + 1n : 0n;
    const logs = await readLogWindows(client, { fromBlock, toBlock }, (from, to) => client.getLogs({ address: core, events: EVENTS, fromBlock: from, toBlock: to, strict: true }));
    const of = new Map<number, typeof logs>();
    for (const log of logs) of.set(Number(log.args.handId), [...(of.get(Number(log.args.handId)) ?? []), log]);
    const read = new Set([newest.hand]);
    for (const { hand, reward } of left) {
      const own = of.get(hand) ?? [];
      const out = own.reduce((sum, log) => (log.eventName === "Thanked" ? sum : sum + log.args.amount), 0n);
      if (!own.some((log) => log.eventName === "Thanked") || out !== BigInt(reward)) continue;
      tell(hand, own.flatMap((log) => (log.eventName === "Pending" ? [log.args.payee.toLowerCase() as Address] : [])));
      read.add(hand);
    }
    left = left.filter(({ hand }) => !read.has(hand));
  }
}

/** The payees left waiting by each Hand of `due`: the first two nodes are asked together, the others for what those two do not give. */
export async function readPayouts(nodes: readonly Node[], core: Address, due: readonly Due[], forMs: number): Promise<{ payees: Map<number, Set<Address>>; unread: Due[]; silent: string[] }> {
  const until = Date.now() + forMs;
  const payees = new Map<number, Set<Address>>();
  const silent: string[] = [];
  const unread = () => due.filter(({ hand }) => !payees.has(hand));
  const ask = async (node: Node, what: readonly Due[]) => {
    try {
      await readFrom(node.client, core, what, until, (hand, names) => void payees.set(hand, new Set([...(payees.get(hand) ?? []), ...names])));
    } catch (error) {
      silent.push(`${hostOf(node)}: ${said(error)}`);
    }
  };
  if (due.length > 0) await Promise.all(nodes.slice(0, 2).map((node) => ask(node, due)));
  for (const node of nodes.slice(2)) if (unread().length > 0) await ask(node, unread());
  return { payees, unread: unread(), silent };
}
