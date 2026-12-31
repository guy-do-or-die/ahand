import type { Call } from "@ahand/sdk";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Hex } from "viem";

import { tally } from "../count";
import { config as app } from "../config";
import type { Reached } from "../chain/finality";
import { clientOf, watcherOf } from "../chain/hooks";
import { canBatch, resume as resumeIntent, sendCalls, type Intent, type Probe, type SendAction, type SendEnv, type SendOptions, type SendProgress, type SendResult } from "./send";
import { freeUsed, notFree, type What } from "./free";
import { freePorts, freeWayOf } from "./freeop";
import { freeRoute, usdcRoute } from "./route";
import { connectedGasOwner, connectedKeptByPrivy, connectedWallet, switchToAppChain, withClientNetworks } from "./state";
import { viemPorts, type Signing } from "./userop";
import { setOpenWindow } from "./window-note";

/**
 * `useSend()`: what a screen calls to move money. It simulates first,
 * sends one atomic batch or steps, hands the intent to `onIntent` before waiting, never resends,
 * resumes a stored intent after a reload, and reports how far it has got for `TxRail`.
 *
 *   const tx = useSend();
 *   const result = await tx.send([approveCall(…), raiseCall(…)], { onIntent: store, between: recheck });
 *   <TxRail reached={tx.state.reached ?? "sent"} local={!hasL1} />
 *
 * The send resolves when the last step is in a block (its receipt is in `result.receipt`); the
 * state goes on to Final by itself. Leaving the screen stops the following, never the action.
 * A result "unknown" (the wallet's answer may have come after the transaction left) is settled by
 * `resume(result.intent, { probe })`, which reads the account's nonce and the action's effect and
 * sends nothing; `useKeptSend` does that, and keeps the intent on the device across a reload.
 */

/**
 * Whether the connected wallet takes many calls at one confirmation: one user operation where gas is
 * paid in USDC, or a batch that goes whole (EIP-5792). Any other is asked for each call apart, so a
 * screen that could send many sends it few.
 */
export async function takesMany(): Promise<boolean> {
  if ((await connectedGasOwner()) !== undefined) return true;
  if (await connectedKeptByPrivy()) return false;
  const wallet = await connectedWallet();
  return wallet !== undefined && canBatch(wallet, app.chain.id);
}

export interface SendState {
  phase: "idle" | SendProgress["phase"] | "done" | "failed";
  /** 0-based step and the number of steps (a batch is one step carrying several calls). */
  step: number;
  of: number;
  atomic: boolean;
  reached?: Reached;
  hash?: Hex;
  /** The last look found the block replaced; the same hash is being watched again. */
  reorged?: boolean;
  /** The send was not found after a fair wait: it is looked for still, and nothing is sent again. */
  unseen?: boolean;
  /** Gas paid in USDC: the action is one user operation. */
  usdc?: boolean;
  /** Which of Privy's windows the person is asked in now (the lens says what it is beside it). */
  signing?: Signing;
  result?: SendResult;
}

const IDLE: SendState = { phase: "idle", step: 0, of: 0, atomic: false };

export interface UseSend {
  state: SendState;
  /** `free`: aHand is asked to pay the gas of this raise or thanks, for a Hand with no reward (wallet/freeop.ts). */
  send(calls: readonly Call[], options?: Pick<SendOptions, "onIntent" | "between" | "steps" | "after"> & { free?: What }): Promise<SendResult>;
  /** Watches a stored intent, or settles an "unknown" one by its nonce and `probe`; sends nothing. */
  resume(intent: Intent, options?: Pick<SendOptions, "onIntent"> & { probe?: Probe }): Promise<SendResult>;
  /** The person stopped waiting: one more whole look at once, and the send ends as "stopped" unless that look finds it. */
  letGo(): void;
  reset(): void;
}

/**
 * One block of the build's chain: the pace of every look at a sent action. While an action is on
 * its way a person is waiting, so the chain is asked at its own pace (a second at the least) and
 * not at the idle poll's, which a build may set far slower to spare its RPC. Once it is in a block
 * the person has what they waited for: safe and final are minutes away, and come with the page's own polls.
 */
function nextBlock(landed = false): Promise<void> {
  const watcher = watcherOf(app.chain.id);
  if (landed) return watcher.nextTip(undefined, true).then(() => undefined);
  const hurry = setInterval(() => void watcher.refresh(), Math.max(app.chain.blockTimeMs, 1_000));
  return watcher
    .nextTip()
    .then(() => undefined)
    .finally(() => clearInterval(hurry));
}

/**
 * A failure that is the wallet's own (it answered with an error, or would not move to the build's
 * chain) and not a refusal, inside a Farcaster client, with what its wallet says of networks after
 * the wallet's own answer (wallet/client-networks.ts): for the lens.
 */
async function resultWithNetworks(result: SendResult): Promise<SendResult> {
  if (result.ok || result.reason === "rejected" || (result.reason !== "wrong-network" && !result.said)) return result;
  const said = await withClientNetworks(result.said);
  return said ? { ...result, said } : result;
}

/** The steps that are counted when their action lands. */
const COUNTED: Partial<Record<SendAction, "raised" | "thanked" | "taken-out">> = { raise: "raised", thank: "thanked", transfer: "taken-out", withdraw: "taken-out" };

/** Counts how a send ended (count.ts): the step its last action stands for, or the reason it did not go. A screen that stopped following says neither. */
function countEnd(result: SendResult, action: SendAction | undefined): void {
  const step = action && COUNTED[action];
  if (!result.ok) {
    if (result.reason !== "stopped") tally("not-sent", result.reason);
  } else if (step && result.step === result.of - 1) tally(step);
}

export function useSend(): UseSend {
  const [state, setState] = useState<SendState>(IDLE);
  const stop = useRef<AbortController | undefined>(undefined);
  const leave = useRef<() => void>(undefined);

  useEffect(() => () => stop.current?.abort(new Error("the screen was left")), []);

  const begin = useCallback((): SendEnv => {
    stop.current?.abort(new Error("a new send began"));
    const controller = new AbortController();
    stop.current = controller;
    let gone = false;
    const left = new Promise<void>((resolve) => {
      leave.current = () => {
        gone = true;
        resolve();
      };
    });
    // The pause under way ends when the person stops waiting; the ones after it, once the send is found, are whole again.
    const tick = (landed?: boolean) => (gone ? nextBlock(landed) : Promise.race([nextBlock(landed), left]));
    return { client: clientOf(app.chain.id), chainId: app.chain.id, tick, signal: controller.signal, letGo: () => gone };
  }, []);

  const onProgress = useCallback((progress: SendProgress) => {
    setOpenWindow(progress.signing ? { signing: progress.signing, ...(progress.amount !== undefined ? { amount: progress.amount } : {}) } : undefined);
    setState((before) => ({
      ...before,
      phase: before.phase === "done" ? "done" : progress.phase,
      step: progress.step,
      of: progress.of,
      atomic: progress.atomic,
      ...(progress.reached ? { reached: progress.reached } : {}),
      ...(progress.hash ? { hash: progress.hash } : {}),
      reorged: progress.reorged === true,
      unseen: progress.unseen === true,
      usdc: progress.usdc === true,
      ...(progress.signing ? { signing: progress.signing } : { signing: undefined }),
    }));
  }, []);

  const finish = useCallback((result: SendResult, action?: SendAction): SendResult => {
    countEnd(result, action);
    setOpenWindow(undefined);
    setState((before) => ({ ...before, phase: result.ok ? "done" : "failed", result }));
    if (result.ok) result.settled.catch(() => undefined);
    return result;
  }, []);

  const send = useCallback<UseSend["send"]>(
    async (calls, { free: asked, ...options } = {}) => {
      const env = begin();
      setState({ ...IDLE, phase: "checking", of: calls.length });
      let wallet = await connectedWallet();
      if (!wallet) return finish({ ok: false, reason: "needs-wallet", step: 0, sent: [], message: "no wallet is connected" });
      if ((await wallet.getChainId().catch(() => undefined)) !== app.chain.id) {
        if (!(await switchToAppChain())) return finish(await resultWithNetworks({ ok: false, reason: "wrong-network", step: 0, sent: [] }));
        wallet = (await connectedWallet()) ?? wallet;
        if ((await wallet.getChainId().catch(() => undefined)) !== app.chain.id) return finish(await resultWithNetworks({ ok: false, reason: "wrong-network", step: 0, sent: [] }));
      }
      // A wallet Privy keeps pays gas in USDC where the build says so; any other pays in ETH.
      const owner = await connectedGasOwner();
      const route = usdcRoute();
      const usdc = owner && route ? { route, ports: () => viemPorts(env.client, owner, route) } : undefined;
      const free = await freeWayOf(asked !== undefined, owner, asked ? freeRoute() : undefined, (owner, route, token) => freePorts(env.client, owner, route, token));
      if (asked && free === "not-free") {
        // Asked for, and there is no login or no way to ask with it: the person was told it is free.
        notFree(asked);
        return finish({ ok: false, reason: "not-free", step: 0, sent: [], message: "aHand could not be asked" }, options.steps?.at(-1)?.action);
      }
      // A wallet Privy keeps takes no batches: it is not asked, so no failed request shows in the console.
      const noBatches = owner !== undefined || (await connectedKeptByPrivy().catch(() => false));
      const result = await resultWithNetworks(await sendCalls(env, wallet, calls, { ...options, onProgress, ...(typeof free === "object" ? { free } : {}), ...(usdc ? { usdc } : {}), ...(noBatches ? { noBatches } : {}) }));
      if (asked && !result.ok && result.reason === "not-free") notFree(asked, /person's day/.test(result.message));
      if (asked && result.ok) freeUsed(asked);
      return finish(result, options.steps?.at(-1)?.action);
    },
    [begin, finish, onProgress],
  );

  const resume = useCallback<UseSend["resume"]>(
    async (intent, options = {}) => {
      const env = begin();
      setState({ ...IDLE, phase: "watching", step: intent.kind === "tx" ? intent.step : 0, of: intent.kind === "userop" ? 1 : intent.of, atomic: intent.kind !== "tx", usdc: intent.kind === "userop", reached: "sent", ...(intent.hash ? { hash: intent.hash } : {}) });
      const wallet = intent.kind === "batch" && !intent.hash && intent.id ? await connectedWallet() : undefined;
      return finish(await resumeIntent(env, intent, { ...options, onProgress, ...(wallet ? { wallet } : {}) }), intent.action);
    },
    [begin, finish, onProgress],
  );

  const letGo = useCallback(() => leave.current?.(), []);

  const reset = useCallback(() => {
    stop.current?.abort(new Error("reset"));
    setState(IDLE);
  }, []);

  return { state, send, resume, letGo, reset };
}
