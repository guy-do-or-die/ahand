/** Nodes of one chain, asked the same thing until two of them say the same. */
import type { PublicClient } from "viem";

import { PATIENCE, said, type Patience } from "./found.ts";

export interface Node {
  url: string;
  client: PublicClient;
}
export const hostOf = ({ url }: Node) => new URL(url).host;

/** What `sharedAnswer` heard. */
export interface Shared<T> {
  /** The answer two nodes gave, and those two. */
  value?: T;
  by: Node[];
  /** Every other answer, with the fields it differs in. */
  odd: string[];
  /** Why a node gave none. */
  silent: string[];
  /** How many nodes answered. */
  told: number;
}

/**
 * Asks `nodes` the same until two of them say the same: the first two together, then one at a
 * time. A node that gives no answer or another one is asked again after a pause, so that one
 * stumble is not told as a lie.
 */
export async function sharedAnswer<T>(nodes: readonly Node[], read: (client: PublicClient) => Promise<T>, patience: Patience = PATIENCE): Promise<Shared<T>> {
  const answers = new Map<Node, { value: T; text: string }>();
  const silent = new Map<Node, string>();
  const ask = async (node: Node) => {
    try {
      const value = await read(node.client);
      answers.set(node, { value, text: textOf(value) });
      silent.delete(node);
    } catch (error) {
      answers.delete(node);
      silent.set(node, `${hostOf(node)}: ${said(error)}`);
    }
  };
  const sharing = () => {
    for (const { text } of answers.values()) {
      const by = [...answers].filter(([, answer]) => answer.text === text);
      if (by.length >= 2) return by;
    }
    return undefined;
  };
  const oddOnes = () => {
    const by = sharing();
    return by ? [...answers.keys()].filter((node) => !by.some(([other]) => other === node)) : [];
  };
  for (let left = patience.tries; left > 0; left--) {
    if (left < patience.tries) await Bun.sleep(patience.pauseMs);
    if (sharing()) await Promise.all(oddOnes().map(ask));
    else {
      if (answers.size > 1) answers.clear();
      const rest = nodes.filter((node) => !answers.has(node));
      while (!sharing() && rest.length) await Promise.all(rest.splice(0, answers.size ? 1 : 2).map(ask));
    }
    if (sharing() && oddOnes().length === 0) break;
  }
  const by = sharing();
  const first = by?.[0]![1] ?? [...answers.values()][0];
  const odd = [...answers].filter(([, answer]) => answer.text !== first?.text).map(([node, answer]) => `${hostOf(node)}: ${differences(JSON.parse(first!.text), JSON.parse(answer.text))}`);
  return { ...(by ? { value: by[0]![1].value } : {}), by: by?.map(([node]) => node) ?? [], odd, silent: [...silent.values()], told: answers.size };
}

/** An answer as text, for comparing. */
const textOf = (value: unknown) => JSON.stringify(value, (_, each) => (typeof each === "bigint" ? each.toString() : each));

/** The fields two answers differ in, by path. */
function differences(a: unknown, b: unknown, path = ""): string {
  if (JSON.stringify(a) === JSON.stringify(b)) return "";
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return `${path}: ${JSON.stringify(a)} and ${JSON.stringify(b)}`;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])]
    .map((key) => differences((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key], path ? `${path}.${key}` : key))
    .filter(Boolean)
    .join("; ");
}
