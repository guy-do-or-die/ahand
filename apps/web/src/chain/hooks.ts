import { costOf, DELEGATION_MARKER, l1FeeOf, readCirclePrice, readHand, readPending, usdcGasEstimate, type Call, type Cost, type CoreRefusal, type Hand, type HandState, type CoreHand } from "@ahand/sdk";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { isAddressEqual, serializeTransaction, type Address, type Hex, type PublicClient } from "viem";

import { config as app } from "../config";
import { pollMsOf } from "../config/schema";
import { clientsOf, gatheredClientOf, watchClientOf } from "./clients";
import { standingOf, type Reached } from "./finality";
import { l1FeeOfCalls } from "./l1";
import { presenceOf, PresenceStore, type PresenceState } from "./presence";
import { simulateAll } from "./simulate";
import { usdcRoute } from "../wallet/route";
import { useUsdcPayer } from "../wallet/who";
import { BlockWatcher, latestTip, type ChainStatus, type Tip } from "./watcher";

/**
 * The chain hooks screens use. One public client and one block watcher per
 * configured chain; every hook that needs "now" takes it from the watcher's latest block. Nothing
 * here reads the device's clock (the clock guard checks).
 */

/** One viem public client per configured chain. */
export const CLIENTS: Record<number, PublicClient> = clientsOf([app.chain]);

/** The same chain for Core's plain reads: those of one moment go as one call (clients.ts). */
const GATHERED: Record<number, PublicClient> = { [app.chain.id]: gatheredClientOf(app.chain, app.forwarder) };

/**
 * A Hand closed this long ago, by the chain's clock, is read no more: Core never opens one again,
 * and its close is in the chain's safe block by then (two to three minutes behind on Base).
 */
const CLOSED_FOR_GOOD_S = 300;

const watchers = new Map<number, BlockWatcher>();

/**
 * The block watcher of a chain (the build's own by default). It reads through its own client
 * with a short timeout and one retry (clients.ts WATCH_TIMING), so "can't reach the network"
 * shows within seconds rather than after viem's 40.
 */
export function watcherOf(chainId: number = app.chain.id): BlockWatcher {
  let watcher = watchers.get(chainId);
  if (!watcher) {
    const client = chainId === app.chain.id ? watchClientOf(app.chain) : clientOf(chainId);
    const intervalMs = chainId === app.chain.id ? pollMsOf(app.chain) : 2000;
    watcher = new BlockWatcher(latestTip(client), { intervalMs, ...(typeof document === "undefined" ? {} : { page: document }) });
    watchers.set(chainId, watcher);
  }
  return watcher;
}

/** The client Core's plain reads go through: `hands`, `thanks`, `pending`, and nothing that calls an account. */
export function readerOf(chainId: number = app.chain.id): PublicClient {
  return GATHERED[chainId] ?? clientOf(chainId);
}

/** The public client of a configured chain; throws for any other. */
export function clientOf(chainId: number = app.chain.id): PublicClient {
  const client = CLIENTS[chainId];
  if (!client) throw new Error(`chain ${chainId} is not configured in this build`);
  return client;
}

/**
 * Whether this build reads a chain and a Core on it: its trusted list, and a client for the chain
 * (as the SDK's `getHandFor` judges). What a device kept from another network, or from a Core this
 * site no longer names, is not read and not listed; it stays in the device's store.
 */
export function trusts(chainId: number, core: string): boolean {
  return CLIENTS[chainId] !== undefined && app.cores.trusted.some((entry) => entry.chainId === chainId && entry.core.toLowerCase() === core.toLowerCase());
}

/** The build's own Core: the canonical one, else the one trusted on the build's chain. */
export const CANONICAL_CORE: Address | undefined = app.cores.canonical ?? app.cores.trusted.find((c) => c.chainId === app.chain.id)?.core;

let presence: PresenceStore | undefined;

/** Whether the build's Core has code on the build's chain (presence.ts): one check for the tab. */
export function corePresence(): PresenceStore {
  presence ??= new PresenceStore(async () => (CANONICAL_CORE ? presenceOf(clientOf(app.chain.id), CANONICAL_CORE) : "here"));
  return presence;
}

/** The build's Core's presence, asked for on first use; with `enabled` false nothing is asked. */
export function useCorePresence(enabled = true): PresenceState {
  const store = corePresence();
  const subscribe = useCallback((listener: () => void) => (enabled ? store.subscribe(listener) : () => undefined), [store, enabled]);
  return useSyncExternalStore(subscribe, store.state, store.state);
}

/** The status of a chain this build does not read: no block will come, and nothing is wrong with the network. */
const NOT_READ: ChainStatus = { stale: false, offline: false };
const notRead = () => NOT_READ;
const nothingToHear = () => () => undefined;

/**
 * The chain's status: its latest block (none before the first), stale and offline flags. A chain
 * this build does not read (an address or an old record may name one) stays without a block, and
 * so does any chain with `listen` false: nothing is asked of the network for it.
 */
export function useChainStatus(chainId: number = app.chain.id, listen = true): ChainStatus {
  const watcher = listen && CLIENTS[chainId] ? watcherOf(chainId) : undefined;
  const status = watcher?.status ?? notRead;
  return useSyncExternalStore(watcher?.subscribe ?? nothingToHear, status, status);
}

export interface Now {
  number: bigint;
  /** Seconds: compare with a Hand's expiry exactly as Core does. */
  timestamp: number;
  /** Blocks stopped arriving: what depends on "now" may be behind. */
  stale: boolean;
}

/** The network's time: the latest block's timestamp and number, or undefined before the first block. */
export function useNow(chainId: number = app.chain.id): Now | undefined {
  const { tip, stale } = useChainStatus(chainId);
  return useMemo(() => (tip ? { number: tip.number, timestamp: tip.timestamp, stale } : undefined), [tip, stale]);
}

export interface BlockRead<T> {
  data?: T;
  error?: unknown;
  /** True until the first answer (or error) for the current key. */
  loading: boolean;
  /** The block whose arrival triggered the read that gave `data`. */
  atBlock?: bigint;
}

/**
 * Runs `read` when `key` changes and again on every new block, keeping the last answer while a
 * new one is on its way. Answers that come back out of order are dropped. `key` undefined, or a
 * chain this build does not read: idle. `over` says of an answer and
 * the block it was asked at that no later block can change it: it is kept and not asked for again.
 * It is never told a later block: an answer from a node that was behind would then stand for good
 * once blocks stopped coming for a while.
 */
export function useBlockRead<T>(asked: string | undefined, read: (tip: Tip) => Promise<T>, chainId: number = app.chain.id, over?: (data: T, at: Tip) => boolean): BlockRead<T> {
  const key = CLIENTS[chainId] ? asked : undefined;
  const { tip } = useChainStatus(chainId);
  const [state, setState] = useState<BlockRead<T> & { key?: string }>({ loading: key !== undefined });
  const ask = useRef(0);
  const reader = useRef(read);
  reader.current = read;
  const last = useRef<{ key: string; data: T; at: Tip } | undefined>(undefined);

  useEffect(() => {
    if (key === undefined || !tip) return;
    if (over && last.current?.key === key && over(last.current.data, last.current.at)) return;
    const mine = ++ask.current;
    reader.current(tip).then(
      (data) => {
        if (mine !== ask.current) return;
        last.current = { key, data, at: tip };
        setState({ key, data, loading: false, atBlock: tip.number });
      },
      (error: unknown) => {
        if (mine === ask.current) setState((before) => ({ ...(before.key === key ? before : {}), key, error, loading: false }));
      },
    );
  }, [key, tip]);

  // A tab opened in the background and refused by the node has nothing to show yet: it goes on asking until it has.
  const missing = key !== undefined && (state.key !== key || state.data === undefined);
  useEffect(() => (missing ? watcherOf(chainId).keep() : undefined), [missing, chainId]);

  if (key === undefined) return { loading: false };
  if (state.key !== key) return { loading: true };
  return state;
}

export interface HandRead {
  coreHand: CoreHand;
  hand: Hand;
  /** `stateAt(now)` at the latest block; undefined before the first block. */
  state?: HandState;
}

/** Whether no later block changes this Hand, read at the block `at` (`CLOSED_FOR_GOOD_S`). */
function closedForGood({ coreHand }: { coreHand: CoreHand }, at: Pick<Tip, "timestamp">): boolean {
  return coreHand.closedAt > 0 && at.timestamp - coreHand.closedAt > CLOSED_FOR_GOOD_S;
}

/** A Hand from Core's `hands(id)`, read again on every block until it is closed for good, with its state at the network's time. */
export function useHand(core: Address | undefined, handId: bigint | undefined, chainId: number = app.chain.id): BlockRead<HandRead> {
  const now = useNow(chainId);
  const key = core && handId !== undefined ? `${chainId}:${core}:${handId}` : undefined;
  const read = useBlockRead(key, async () => readHand(readerOf(chainId), core!, handId!), chainId, closedForGood);
  if (!read.data) return read as BlockRead<HandRead>;
  const { coreHand, hand, stateAt } = read.data;
  return { ...read, data: { coreHand, hand, ...(now ? { state: stateAt(now.timestamp) } : {}) } };
}

/** What Core holds for a payee in a token (`pending`), read again on every block, until `over` says of it what it says in `useBlockRead`. */
export function usePending(core: Address | undefined, token: Address | undefined, payee: Address | undefined, chainId: number = app.chain.id, over?: (held: bigint, at: Tip) => boolean): BlockRead<bigint> {
  const key = core && token && payee ? `${chainId}:${core}:${token}:${payee}` : undefined;
  return useBlockRead(key, () => readPending(readerOf(chainId), core!, token!, payee!), chainId, over);
}

/**
 * Where a landed action stands, looked at again on every block: in a block, safe,
 * final, or "reorged" when the block at its height is no longer the one it landed in.
 * The block's hash is checked until it is safe.
 */
export function useFinality(landed: { blockNumber: bigint; blockHash: Hex } | undefined, chainId: number = app.chain.id): BlockRead<Exclude<Reached, "sent"> | "reorged"> {
  const key = landed ? `${chainId}:${landed.blockNumber}:${landed.blockHash}` : undefined;
  const best = useRef<Exclude<Reached, "sent"> | "reorged" | undefined>(undefined);
  const read = useBlockRead(
    key,
    async () => {
      const before = best.current;
      const checkHash = before !== "safe" && before !== "final";
      const standing = await standingOf(clientOf(chainId), landed!, checkHash);
      // Once final it stays final; a tag that lags never moves it back.
      if (before === "final" || (before === "safe" && standing === "in-block")) return before;
      best.current = standing;
      return standing;
    },
    chainId,
  );
  useEffect(() => {
    best.current = undefined;
  }, [key]);
  return read;
}

/** An action's gas in USDC before the press (the SDK's `usdcGasEstimate` at today's gas price and Circle's own price). */
export interface UsdcCost {
  amount: bigint;
  /** Circle's price: USDC units for one ether. */
  perEther: bigint;
  /** The address's first operation: it also carries the delegation. */
  first: boolean;
}

async function usdcCostOf(client: PublicClient, from: Address, gas: bigint): Promise<UsdcCost | undefined> {
  const route = usdcRoute();
  if (!route) return undefined;
  const [code, gasPrice, price] = await Promise.all([client.getCode({ address: from }), client.getGasPrice(), readCirclePrice(client, route.gas.paymaster)]);
  const first = !(code?.toLowerCase() === `${DELEGATION_MARKER}${route.gas.account.slice(2)}`.toLowerCase());
  return { amount: usdcGasEstimate(gas, gasPrice, price, { first }), perEther: price.perEther, first };
}

export type CostRead =
  | { status: "idle" | "checking" }
  | {
      status: "ok";
      gas: bigint;
      cost: Cost;
      l1Fee?: bigint;
      /** Only the first call could be checked ahead. */
      partial: boolean;
      /** Gas paid in USDC: what the one user operation should take, in USDC units, and at what price of an ether. */
      usdc?: UsdcCost;
    }
  | { status: "refused"; step: number; refusal: CoreRefusal }
  | { status: "failed"; step: number; message: string }
  | { status: "offline" };

/**
 * What these calls would cost, in money: simulated first, in order, as `from`
 * would send them, then priced with the build's dated snapshot (`costOf`). On a chain with
 * Ethereum behind it the L1 data fee of each call comes from the OP Stack oracle, asked with the
 * transaction as it will be sent (`l1FeeOfCalls`). A refusal is
 * returned instead of a price, so a screen says it before anyone presses anything.
 */
export function useCost(calls: readonly Call[] | undefined, from: Address | undefined, chainId: number = app.chain.id): CostRead {
  const payer = useUsdcPayer();
  const usdc = payer !== undefined && from !== undefined && chainId === app.chain.id && isAddressEqual(payer, from);
  const key = calls && calls.length > 0 && from ? JSON.stringify([chainId, from, usdc, calls], (_, v) => (typeof v === "bigint" ? v.toString() : v)) : undefined;
  const [state, setState] = useState<{ key?: string; read: CostRead }>({ read: { status: "idle" } });

  useEffect(() => {
    if (!key) return;
    let live = true;
    setState({ key, read: { status: "checking" } });
    (async (): Promise<CostRead> => {
      const client = clientOf(chainId);
      let simulation: Awaited<ReturnType<typeof simulateAll>>;
      try {
        simulation = await simulateAll(client, calls!, from!);
      } catch {
        return { status: "offline" };
      }
      if (!simulation.ok) {
        return "refusal" in simulation
          ? { status: "refused", step: simulation.step, refusal: simulation.refusal }
          : { status: "failed", step: simulation.step, message: simulation.failure };
      }
      const gas = simulation.gas.reduce((sum, g) => sum + g, 0n);
      let l1Fee: bigint | undefined;
      if (chainId === app.chain.id && app.chain.hasL1) {
        try {
          l1Fee = await l1FeeOfCalls(client, chainId, calls!, simulation.gas, from!);
        } catch {
          l1Fee = undefined; // the price without the L1 part is still shown, with its date
        }
      }
      const inUsdc = usdc ? await usdcCostOf(client, from!, gas).catch(() => undefined) : undefined;
      return { status: "ok", gas, cost: costOf(gas, app.prices, l1Fee), ...(l1Fee !== undefined ? { l1Fee } : {}), partial: !simulation.complete, ...(inUsdc ? { usdc: inUsdc } : {}) };
    })().then((read) => {
      if (live) setState({ key, read });
    });
    return () => {
      live = false;
    };
  }, [key]); // `key` carries calls, from and chain

  if (!key) return { status: "idle" };
  return state.key === key ? state.read : { status: "checking" };
}
