import { setLogWindow } from "@ahand/sdk";
import { createPublicClient, createTransport, defineChain, http, shouldThrow, type Address, type Chain, type PublicClient, type Transport } from "viem";

import { knownChain } from "../config/chains";
import { pollMsOf, type ChainConfig } from "../config/schema";
import { ccipReadIsHere } from "./ccip";
import { isNetworkError } from "./errors";

/**
 * One viem chain and one public client per configured chain. Pure: the
 * configuration is passed in, so tests build clients for their own anvil. `chain/index.ts` makes
 * the app's one set from the build configuration.
 */

/**
 * The viem chain a configuration describes: viem's own description of its id (config/chains.ts),
 * with the configuration's RPC URLs in place of viem's public ones. The name, currency, explorer,
 * pace, Multicall3, ENS and Base's OP Stack formatters are viem's. Throws for an id aHand does not
 * know (the configuration was refused before that).
 */
export function chainOf(chain: Pick<ChainConfig, "id" | "rpcUrls">): Chain {
  const known = knownChain(chain.id);
  if (!known) throw new Error(`chain ${chain.id} is not one aHand knows`);
  return defineChain({ ...known, rpcUrls: { default: { http: chain.rpcUrls } } });
}

/** How each request of a transport is tried: viem's default is 10 s and three retries. */
export interface TransportTiming {
  timeout?: number;
  retryCount?: number;
}

/**
 * The block watcher's timing: one read of the latest block gets 4 s of a node and, when no node
 * answered, one retry. It is under the watcher's own patience (watcher.ts READ_TIMEOUT_MS), so the
 * second node is asked before the watcher gives up. With viem's defaults (10 s, three retries) an
 * RPC that hangs was noticed only after about 40 s, and the Hand view went on saying "open" all
 * that time.
 */
export const WATCH_TIMING: Required<TransportTiming> = { timeout: 4_000, retryCount: 1 };

/** How long one of several nodes has for the logs: a node scans many blocks for them, and not every public node gives them, so there are fewer to turn to. */
export const LOGS_TIMEOUT_MS = 10_000;

/** A chain's nodes, each list in the order they are asked now: for the logs, and for everything else. */
interface Nodes {
  reads: string[];
  logs: string[];
}

/** One memory for all the clients of a chain: what the block watcher learnt of a node, a read before a send does not learn again. */
const nodesOfChain = new WeakMap<ChainConfig, Nodes>();

function nodesOf(chain: ChainConfig): Nodes {
  const nodes = nodesOfChain.get(chain) ?? { reads: [...chain.rpcUrls], logs: [...chain.rpcUrls] };
  nodesOfChain.set(chain, nodes);
  return nodes;
}

const behind = (list: string[], url: string) => void list.push(...list.splice(list.indexOf(url), 1));

/**
 * Asks `urls` in turn. The next one is asked once the last one failed or has said nothing for
 * `turnMs`, and an earlier one may still answer then: whoever does so first is taken. `passed` is
 * told of each one that lost its turn, with the error or with none for silence.
 */
function askInTurn<T>(urls: readonly string[], turnMs: number, ask: (url: string) => Promise<T>, passed: (url: string, error?: unknown) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const left = [...urls];
    let waiting = 0;
    let done = false;
    const next = () => {
      const url = left.shift();
      if (url === undefined) return;
      waiting += 1;
      let turn = true;
      const goOn = (error?: unknown) => {
        clearTimeout(timer);
        if (done || !turn) return;
        turn = false;
        passed(url, error);
        next();
      };
      const timer = setTimeout(() => goOn(), turnMs);
      const end = (settle: () => void) => {
        done = true;
        clearTimeout(timer);
        settle();
      };
      ask(url).then(
        (answer) => end(() => resolve(answer)),
        (error: Error) => {
          if (shouldThrow(error)) return end(() => reject(error));
          goOn(error);
          waiting -= 1;
          if (waiting === 0) end(() => reject(error));
        },
      );
    };
    next();
  });
}

/**
 * The RPC transport: the configured nodes in order, each asked once, and the next one after a
 * short while, so one that takes a request and never answers does not hold the page. One that is
 * only slow may still answer after its turn. A node that did not answer in its turn, or turned the
 * request away, goes behind the others until they fail too: its silence is waited for once, not at
 * every step. A node that only refuses the logs stays where it is for the rest. What the chain
 * itself refused (a call that reverts) is an answer, and no other node is asked.
 */
export function transportOf(chain: ChainConfig, timing: TransportTiming = {}): Transport {
  const [first, ...rest] = chain.rpcUrls;
  if (!first) throw new Error("a chain needs at least one RPC URL");
  if (rest.length === 0) return http(first, timing);
  const { timeout, retryCount } = timing;
  const nodes = nodesOf(chain);
  return ({ chain: viemChain }) => {
    const once = (url: string, limit?: number) => http(url, { timeout: limit, retryCount: 0 })({ chain: viemChain }).request;
    const read = new Map(chain.rpcUrls.map((url) => [url, once(url, timeout)]));
    const logs = new Map(chain.rpcUrls.map((url) => [url, once(url, LOGS_TIMEOUT_MS)]));
    return createTransport({
      key: "nodes",
      name: "RPC nodes",
      type: "nodes",
      retryCount,
      timeout,
      request(asked, options) {
        const forLogs = asked.method === "eth_getLogs";
        const [list, ask, turnMs] = forLogs ? [nodes.logs, logs, LOGS_TIMEOUT_MS] : [nodes.reads, read, timeout ?? WATCH_TIMING.timeout];
        return askInTurn(
          list,
          turnMs,
          (url) => ask.get(url)!(asked, options) as Promise<never>,
          (url, error) => {
            if (error !== undefined && !isNetworkError(error)) return;
            behind(nodes.logs, url);
            if (!forLogs) behind(nodes.reads, url);
          },
        );
      },
    });
  };
}

/**
 * A public client that polls at the chain's polling interval (`pollMsOf`). Its `ccipRead` names
 * viem's CCIP-Read giver (./ccip.ts), so the giver ships with the chain layer and a failed call
 * on any screen never asks the site for one more file; with the giver present the setting is
 * viem's default. Where the chain names a `logWindow`, the client's log reads start at it (the
 * SDK's `setLogWindow`), so the first read on Base Sepolia is not a refused one of 2 000 blocks.
 */
export function publicClientOf(chain: ChainConfig, timing: TransportTiming = {}): PublicClient {
  const client = createPublicClient({ chain: chainOf(chain), transport: transportOf(chain, timing), pollingInterval: pollMsOf(chain), ...(ccipReadIsHere ? {} : { ccipRead: false }) }) as PublicClient;
  if (chain.logWindow !== undefined) setLogWindow(client, chain.logWindow);
  return client;
}

/** The block watcher's own client: the same RPC, with WATCH_TIMING, so a dead network shows within seconds. */
export function watchClientOf(chain: ChainConfig): PublicClient {
  return publicClientOf(chain, WATCH_TIMING);
}

/** How long a read waits for the others of its moment: rows that open their addresses first ask a few milliseconds apart. */
const GATHER_MS = 10;

/**
 * A client whose contract reads of one moment go to the node as one call, through Multicall3 (the
 * configuration's `forwarder`): a list of fifty Hands is one question for each block, not fifty. It is for
 * Core's own plain reads. Nothing that calls an account goes this way (`checkGive`, a payee): a
 * contract that burns its gas would take its neighbours' answers with it. Without a forwarder
 * each read goes alone.
 */
export function gatheredClientOf(chain: ChainConfig, forwarder: Address | null | undefined): PublicClient {
  if (!forwarder) return publicClientOf(chain);
  const described = chainOf(chain);
  return createPublicClient({
    chain: { ...described, contracts: { ...described.contracts, multicall3: { address: forwarder } } },
    transport: transportOf(chain),
    batch: { multicall: { wait: GATHER_MS, batchSize: 4_096 } },
    ...(ccipReadIsHere ? {} : { ccipRead: false }),
  }) as PublicClient;
}

/** One client per chain id, for the SDK's `getHandFor`. */
export function clientsOf(chains: readonly ChainConfig[]): Record<number, PublicClient> {
  return Object.fromEntries(chains.map((chain) => [chain.id, publicClientOf(chain)]));
}
