import { TX_GAS_LIMIT, decodeCoreError, decodeSignalsError, type Call, type CoreRefusal } from "@ahand/sdk";
import { createWalletClient, custom, type Account, type Address, type Chain, type EIP1193Provider, type Hex, type PublicClient, type TransactionReceipt, type Transport, type WalletClient } from "viem";

import { DroppedError, fateOf, follow, lagBlocks, LetGoError, sinceNow, type Fate, type Probe, type Progress, type Reached, type Sent, type Since } from "../chain/finality";
import { stopWith } from "../lib/abort";
import { isNetworkError } from "../chain/errors";
import { simulateAll, simulateOne } from "../chain/simulate";
import { walletSaid } from "./said";
import { prepareFreeOp, type FreePorts, type FreeRoute } from "./freeop";
import { handOver, opFateOf, prepareUserOp, refusalOfOp, signalsRefusalOfOp, throttled, watchPorts, type OpFailure, type OpFate, type Signing, type UserOpPorts, type UsdcRoute, type WatchPorts } from "./userop";

/**
 * Sending, without React. `useSend` wraps it.
 *
 * 1. Every call is simulated first, in order. A refusal comes back as data (Core's error, or the
 *    chain's message) and nothing is sent.
 * 2. When the wallet reports atomic support for this chain (EIP-5792 `atomic`: supported or
 *    ready), all calls go as one batch that must run whole, unless a call carries its own gas (a
 *    thank at its worst), which a batch cannot say. Otherwise one call after another, each
 *    waited for in a block before the next; before each later step `between(step, of)` lets the
 *    screen check again (a thank re-asks Core's `checkGive`), and the step is simulated again.
 * 3. The intent is handed to `onIntent` before the wallet is asked (who sends, the account's
 *    `pending` nonce, the latest block, the action), and again once the wallet answers with the
 *    hash or the batch's id, then the batch's hash: a reload always finds it and can `resume` it.
 * 4. Nothing is ever sent twice from here: no retry, no resend after a drop or a reorg.
 * 5. A wallet error that is not a refusal (4001) or "this account can't" (4100, 4200) may come
 *    after the transaction left: it is "unknown", carries the intent, and never reads "nothing was
 *    sent". `resume` then settles it from the account's nonce and the action's own effect
 *    (`fateOf`, chain/finality.ts): landed (under whichever hash carried it), or "dropped" when
 *    nothing from it left the account. A followed hash ends the same way when it is replaced or
 *    dropped, so no follow runs for ever on a hash nobody knows.
 * 6. After the last step lands, `settled` follows it to Final through the chain's own tags.
 * 7. With `usdc` (a wallet Privy keeps, on a build that pays gas in USDC: wallet/userop.ts), the
 *    calls go as one user operation that carries the whole action, and the intent is a "userop"
 *    one: its hash is known, and kept, before the bundler is asked. What may not go that way (the
 *    bundler not answering, an address with other code, too little USDC for the gas alone) goes
 *    the ETH way, as steps, when the account has ETH to pay with; with none the send fails and
 *    says why.
 */

/** What a send does, kept with its intent so a reload knows which effect to look for. */
export type SendAction = "raise" | "approve" | "fund" | "extend" | "withdraw" | "refund" | "thank" | "setup" | "tip" | "mint" | "down" | "donate" | "transfer";

/**
 * What a send's effect carries beyond its action and place (a withdraw's destination and amount),
 * kept with its intent as strings so a reload's probe knows its own send by them too.
 */
export type SendEffect = Readonly<Record<string, string>>;

/** One call's action and the probe of its effect (see wallet/effects.ts). */
export interface StepInfo {
  action: SendAction;
  effect?: SendEffect;
  probe?: Probe;
}

interface Known {
  chainId: number;
  /** The account the wallet was asked to send from. */
  from?: Address;
  /** Its `pending` transaction count just before the wallet was asked. */
  nonce?: number;
  /** The latest block then: the effect of this send is looked for from here on. */
  fromBlock?: number;
  action?: SendAction;
  /** The step's `effect`, for the probe a reload builds. */
  effect?: SendEffect;
}

export type Intent =
  | (Known & { kind: "tx"; /** Unknown until the wallet answers. */ hash?: Hex; /** 0-based */ step: number; of: number })
  | (Known & { kind: "batch"; /** Unknown until the wallet answers. */ id?: string; of: number; hash?: Hex })
  | (Known & {
      kind: "userop";
      /** The calls it carries: one step on screen. */
      of: number;
      /** The operation's hash, known from its signature on, before the bundler is asked. */
      opHash: Hex;
      /** Its EntryPoint nonce (key 0): the account's operations after it have higher ones. */
      opNonce: number;
      /** The bundler it was handed to, and the EntryPoint: a reload asks the same one. */
      bundler: string;
      entryPoint: Address;
      /** The bundle's transaction, once the bundler names it. */
      hash?: Hex;
    });

export type { Probe } from "../chain/finality";

export interface SendProgress {
  phase: "checking" | "between" | "asking" | "watching";
  /** 0-based; the batch is step 0 of 1 on screen, though it carries `calls.length` calls. */
  step: number;
  of: number;
  atomic: boolean;
  reached?: Reached;
  hash?: Hex;
  reorged?: boolean;
  /** The wait has run its course and the send was not found: it is looked for still, and the person may stop waiting. */
  unseen?: boolean;
  /** Gas paid in USDC: the action is one user operation. */
  usdc?: boolean;
  /** Which of Privy's windows the person is asked in now (the lens says what it is). */
  signing?: Signing;
  /** Beside it, in USDC units: the permit's value, or the most the operation's gas may take. */
  amount?: bigint;
}

interface Failed<R extends string> {
  ok: false;
  reason: R;
  /** The step that did not go: 0-based. */
  step: number;
  /** Hashes of the steps that were sent before it, in order. */
  sent: Hex[];
  /** What the wallet answered, when the failure is its own: its code and short message, for the lens (wallet/said.ts). */
  said?: string;
}

export type SendResult =
  | {
      ok: true;
      atomic: boolean;
      /** The last step that landed (0-based) and how many there were; a resumed step may not be the last. */
      step: number;
      of: number;
      hashes: Hex[];
      receipt: TransactionReceipt;
      /** Resolves with "final" once the chain says so (or rejects when stopped). */
      settled: Promise<Reached>;
    }
  | (Failed<"refused"> & { refusal: CoreRefusal })
  | (Failed<"failed-check"> & { message: string })
  | Failed<"rejected">
  | Failed<"cannot-send">
  /** The screen stopped following (or `between` said no); a send already made may still land. */
  | (Failed<"stopped"> & { intent?: Intent })
  | (Failed<"reverted"> & { hash: Hex; refusal?: CoreRefusal; /** The name Signals gives its refusal, when it was Signals that refused: for the lens. */ named?: string })
  /** Not known whether the transaction left the wallet: never "nothing was sent". */
  | (Failed<"unknown"> & { intent: Intent; message: string })
  /** Its nonce went to another transaction and its effect is not on the chain: nothing from it left the account, and nothing from it ever will. */
  | (Failed<"dropped"> & { intent: Intent })
  /** The wallet is on another network and would not switch: nothing was sent. */
  | Failed<"wrong-network">
  /** Gas is paid in USDC and the account has too little of it for the action and about `gas` more (USDC units): nothing was sent. */
  | (Failed<"short-gas"> & { gas: bigint })
  /** aHand was to pay the gas and does not, for a reason of its server's or this address's; nothing was sent, and the next press is the person's own to pay for. */
  | (Failed<"not-free"> & { message: string })
  /** Gas is paid in ETH and the account has `have` of the about `need` the cost takes (wei): nothing was sent. */
  | (Failed<"short-eth"> & { need: bigint; have: bigint; message?: string })
  | (Failed<"offline" | "error" | "needs-wallet"> & { message: string });

export type SignedInWallet = WalletClient<Transport, Chain, Account>;

/**
 * A wallet client over a wallet's own provider. With `dataSuffix` (aHand's Builder Code,
 * ERC-8021) viem appends it to each transaction's data, and asks a batch for it through EIP-5792's
 * `dataSuffix` capability marked optional: a wallet without that capability sends the batch
 * untagged, never refuses it. The calls themselves stay as the SDK built them, so a simulation, a
 * `cast send` line and the exit page carry no tag.
 */
export function walletOver(provider: EIP1193Provider, address: Address, chain: Chain, pollingInterval: number, dataSuffix?: Hex): SignedInWallet {
  return createWalletClient({ account: address, chain, transport: custom(keepingFirstError(provider)), pollingInterval, ...(dataSuffix ? { dataSuffix } : {}) });
}

/**
 * When a wallet fails a send with "invalid input" and the like, viem asks again by
 * `wallet_sendTransaction`, and gives the first error back only if that method is unknown to the
 * wallet by JSON-RPC's code (-32601). A wallet that says it by EIP-1193's codes (4200, 4100)
 * would put "this account can't send" in the place of what really went wrong, so those are
 * handed to viem as -32601.
 */
function keepingFirstError(provider: EIP1193Provider): { request: (args: { method: string; params?: unknown }) => Promise<unknown> } {
  return {
    request: async (args) => {
      try {
        return await provider.request(args as never);
      } catch (error) {
        const code = (error as { code?: unknown } | undefined)?.code;
        if (args.method !== "wallet_sendTransaction" || (code !== 4200 && code !== 4100)) throw error;
        throw Object.assign(new Error("The wallet has no wallet_sendTransaction."), { code: -32601 });
      }
    },
  };
}

export interface SendEnv {
  client: PublicClient;
  chainId: number;
  /** Waits until the next look is worth it: the block watcher's next tip, or a poll interval. */
  tick: (landed?: boolean) => Promise<void>;
  signal?: AbortSignal;
  /** The person stopped waiting: the look that begins next is the last, no later step is asked for, and a send that look finds is followed as ever. */
  letGo?: () => boolean;
  /** Pauses before a read between two steps is tried again (`BETWEEN_MS`), for tests. */
  pauses?: readonly number[];
}

/**
 * How long a read between two steps waits before each new try. A step already went through, and a
 * phone that comes back from its wallet's window is often without a network for some seconds: to
 * stop there would leave the action half done.
 */
const BETWEEN_MS = [500, 1_000, 2_000, 4_000, 6_000];

/** A read for `step`: the first step's failure is told at once, a later one's is tried again first. */
async function readFor<T>(env: SendEnv, step: number, read: () => Promise<T>): Promise<T> {
  for (const pause of step === 0 ? [] : (env.pauses ?? BETWEEN_MS)) {
    try {
      return await read();
    } catch (error) {
      if (env.signal?.aborted || !isNetworkError(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, pause));
    }
  }
  return read();
}

export interface SendOptions {
  onIntent?: (intent: Intent) => void | Promise<void>;
  /** Each call's action and effect probe, in order (a batch uses the last). */
  steps?: readonly StepInfo[];
  /**
   * Before each later step (1-based count of steps already done = `step`): false stops; Core's
   * refusal ends the send as "refused"; a throw (the network did not answer) ends it as "offline".
   */
  between?: (step: number, of: number) => boolean | void | CoreRefusal | Promise<boolean | void | CoreRefusal>;
  onProgress?: (progress: SendProgress) => void;
  /** The wallet takes no batches and is not asked (a wallet Privy keeps: its RPC has no EIP-5792). */
  noBatches?: boolean;
  /**
   * The send of the same action the person let go of, still able to land (`lookAgain`): the new one goes only where the two
   * exclude each other. When its nonce is used by the time this one is made ready, it may have landed after the look, and
   * when the account's next one is below it, this one would leave it free to run: nothing is asked of the wallet, and the end is "stopped" with that very intent, to be followed.
   */
  after?: Intent;
  /** Pay the gas in USDC: the ports (wallet/userop.ts `viemPorts`) and the route. */
  usdc?: { ports: () => Promise<UserOpPorts>; route: UsdcRoute };
  /** aHand pays the gas (wallet/freeop.ts), or nothing is sent ("not-free"): a person told that it is free is never charged by the same press. */
  free?: { ports: () => Promise<FreePorts>; route: FreeRoute };
}

function codeOf(error: unknown): number | undefined {
  let node: unknown = error;
  const seen = new Set<unknown>();
  while (node && typeof node === "object" && !seen.has(node)) {
    seen.add(node);
    const code = (node as { code?: unknown }).code;
    if (typeof code === "number" && ((code >= 4000 && code < 5000) || (code >= 5700 && code < 5800))) return code;
    node = (node as { cause?: unknown }).cause;
  }
  return undefined;
}

function messageOf(error: unknown): string {
  const short = (error as { shortMessage?: unknown } | undefined)?.shortMessage;
  if (typeof short === "string" && short) return short;
  return error instanceof Error ? error.message.split("\n")[0]! : String(error);
}

/** viem's errors thrown before the request reaches the wallet: nothing left. */
function beforeAsking(error: unknown): "wrong-network" | "error" | undefined {
  const name = (error as { name?: unknown } | undefined)?.name;
  if (name === "ChainMismatchError") return "wrong-network";
  if (name === "ChainNotFoundError" || name === "AccountNotFoundError" || name === "AccountTypeNotSupportedError") return "error";
  return undefined;
}

/**
 * How a wallet's error is read: 4001 the person said no, and 5750 no to what a batch needs of the
 * account (EIP-5792); 4100/4200 the account can't do it, nor, 5700 to 5760, such a batch; an
 * error viem raised before asking. Anything else may come after the transaction left the wallet
 * (an internal error, a timeout, the page's own RPC failing after the broadcast): unknown.
 */
function walletFailure(error: unknown, step: number, sent: Hex[], intent: Intent): SendResult {
  const code = codeOf(error);
  const answer = walletSaid(error);
  const said = answer ? { said: answer } : {};
  if (code === 4001 || code === 5750) return { ok: false, reason: "rejected", step, sent, ...said };
  if (code === 4100 || code === 4200 || (code !== undefined && code >= 5700)) return { ok: false, reason: "cannot-send", step, sent, ...said };
  const before = beforeAsking(error);
  if (before === "wrong-network") return { ok: false, reason: "wrong-network", step, sent };
  if (before === "error") return { ok: false, reason: "error", step, sent, message: messageOf(error) };
  return { ok: false, reason: "unknown", step, sent, intent, message: messageOf(error), ...said };
}

/** A follow that ended without a receipt: dropped, stopped by the screen, or (anything else) unknown. */
function followFailure(error: unknown, step: number, sent: Hex[], intent: Intent, signal: AbortSignal | undefined): SendResult {
  if (error instanceof DroppedError) return { ok: false, reason: "dropped", step, sent, intent };
  if (signal?.aborted || error instanceof LetGoError) return { ok: false, reason: "stopped", step, sent, intent };
  return { ok: false, reason: "unknown", step, sent, intent, message: messageOf(error) };
}

/** The least each account's next nonce can be, by the client that saw its last transaction land (`sawLand`). */
const nextNonces = new WeakMap<PublicClient, Map<string, number>>();

/** A send of this account at `nonce` is in a block: the next one's nonce is past it, whatever a node says. */
function sawLand(client: PublicClient, sent: { from?: Address; nonce?: number }, receipt: TransactionReceipt): void {
  // Carried by another account (a relayer, a bundler): this one's nonce may not have moved.
  if (!sent.from || sent.nonce === undefined || receipt.from.toLowerCase() !== sent.from.toLowerCase()) return;
  const known = nextNonces.get(client) ?? new Map<string, number>();
  nextNonces.set(client, known);
  const account = sent.from.toLowerCase();
  known.set(account, Math.max(known.get(account) ?? 0, sent.nonce + 1));
}

/**
 * What the wallet is about to be asked: the account's pending nonce and the latest block, read now.
 * A node a block behind still counts the step that has just landed as not sent. With that step's
 * nonce the next one would look used by another transaction, and be called dropped while it waits.
 */
async function knownBefore(env: SendEnv, from: Address): Promise<{ nonce: number; fromBlock: number }> {
  const [nonce, block] = await Promise.all([env.client.getTransactionCount({ address: from, blockTag: "pending" }), env.client.getBlockNumber({ cacheTime: 0 })]);
  return { nonce: Math.max(nonce, nextNonces.get(env.client)?.get(from.toLowerCase()) ?? 0), fromBlock: Number(block) };
}

/**
 * Whether a new transaction would go at another nonce than one let go of (`SendOptions.after`), so both could run: past it,
 * for that one has used its nonce since it was looked for, or stands in a pool; or below it, where a send it was asked for beside was lost.
 */
function passedBy(after: Intent | undefined, from: Address, nonce: number): boolean {
  return after !== undefined && after.kind !== "userop" && after.from === from && after.nonce !== undefined && nonce !== after.nonce;
}

/** The same of the EntryPoint's nonces (key 0), which it counts apart from the account's. */
const nextOpNonces = new WeakMap<PublicClient, Map<string, bigint>>();

/** The EntryPoint's own record of this operation stands in the transaction that carried it: its nonce is used, whatever a node says. */
function sawRun(client: PublicClient, intent: Extract<Intent, { kind: "userop" }>, receipt: TransactionReceipt): void {
  const op = intent.opHash.toLowerCase();
  // Not one of a build whose operations had keys of their own: it says nothing of key 0.
  if (!intent.from || !Number.isSafeInteger(intent.opNonce) || !receipt.logs.some((log) => log.address.toLowerCase() === intent.entryPoint.toLowerCase() && log.topics[1]?.toLowerCase() === op)) return;
  const known = nextOpNonces.get(client) ?? new Map<string, bigint>();
  nextOpNonces.set(client, known);
  const account = intent.from.toLowerCase();
  const next = BigInt(intent.opNonce) + 1n;
  if (next > (known.get(account) ?? 0n)) known.set(account, next);
}

/** The ports, whose reading of the account's next operation nonce is never below what this page saw used: a bundler turns down one used already, and a person with no ETH would be asked for ETH. */
function pastRun<P extends { read(): Promise<{ opNonce: bigint }> }>(client: PublicClient, from: Address, ports: P): P {
  const read = async () => {
    const before = await ports.read();
    const next = nextOpNonces.get(client)?.get(from.toLowerCase()) ?? 0n;
    return next > before.opNonce ? { ...before, opNonce: next } : before;
  };
  return { ...ports, read };
}

function sentOf(intent: Intent): Omit<Sent, "hash"> | undefined {
  if (!intent.from || intent.nonce === undefined) return undefined;
  return { from: intent.from, nonce: intent.nonce, ...(intent.fromBlock !== undefined ? { fromBlock: intent.fromBlock } : {}) };
}

/** How long a wallet has to say what it can do before the calls go one after another. */
export const CAPABILITIES_WAIT_MS = 3_000;

/** Whether the wallet can run these calls as one that must go whole (EIP-5792 `atomic`). */
export async function canBatch(wallet: SignedInWallet, chainId: number, waitMs = CAPABILITIES_WAIT_MS): Promise<boolean> {
  try {
    // A wallet that never answers (a Farcaster client's, seen 2026-12-08) must not hold the send: after a while, one call after another.
    const capabilities = (await orSilent(wallet.getCapabilities({ account: wallet.account, chainId }), waitMs)) as { atomic?: { status?: string } } | undefined;
    const status = capabilities?.atomic?.status;
    return status === "supported" || status === "ready";
  } catch {
    return false; // a wallet without EIP-5792 answers with an error: one call after another
  }
}

/** The wallet's answer, or nothing once `waitMs` have passed without one. */
function orSilent<T>(answer: Promise<T>, waitMs: number): Promise<T | undefined> {
  return Promise.race([answer, new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), waitMs))]);
}

/** Replays a reverted call on the block before it, to name Core's error (as `ahand.sh` does) or Signals'. */
async function refusalOfRevert(client: PublicClient, from: Address, call: Call, receipt: TransactionReceipt): Promise<{ refusal?: CoreRefusal; named?: string }> {
  try {
    await client.call({
      account: from,
      to: call.to,
      data: call.data,
      ...(call.value ? { value: call.value } : {}),
      blockNumber: receipt.blockNumber > 0n ? receipt.blockNumber - 1n : 0n,
    });
    return {}; // an earlier action in the same block changed what Core saw
  } catch (error) {
    const refusal = decodeCoreError(error);
    if (refusal) return { refusal };
    const named = decodeSignalsError(error);
    return named ? { named } : {};
  }
}

/** Follows a hash: `landed` resolves with its first receipt, `settled` with the last state reached. */
function watch(env: SendEnv, hash: Hex, report: (progress: Progress) => void, known?: { sent?: Omit<Sent, "hash">; probe?: Probe }) {
  // One controller stands for both ways the watch ends: its own stop, and the caller's signal
  // (lib/abort.ts). AbortSignal.any would say the same, but Safari has it only from 17.4, and
  // without it this line threw right after the transaction had been sent.
  const { stop, release } = stopWith(env.signal);
  const signal = stop.signal;
  let land!: (receipt: TransactionReceipt) => void;
  let fail!: (error: unknown) => void;
  const landed = new Promise<TransactionReceipt>((resolve, reject) => {
    land = resolve;
    fail = reject;
  });
  const settled = follow(env.client, hash, {
    tick: env.tick,
    signal,
    ...(env.letGo ? { letGo: env.letGo } : {}),
    ...(known?.sent ? { sent: known.sent } : {}),
    ...(known?.probe ? { probe: known.probe } : {}),
    onProgress: (progress) => {
      report(progress);
      if (progress.reached === "in-block" && progress.receipt) land(progress.receipt);
    },
  }).then((result) => result.reached);
  settled.catch(fail);
  // Nobody may be listening to `settled` (an earlier step): its end must not be an unhandled rejection.
  // Either way the watch is over, and the caller's signal is let go of.
  settled.then(release, release);
  return { landed, settled, stop: () => stop.abort(new Error("stopped following")) };
}

/**
 * What the calls should cost in ETH, and what the account has: each call's own gas, or what the
 * check found it uses (calls it could not check count nothing), at the chain's gas price and a
 * fifth more (what viem asks a wallet to allow), with any ETH the calls carry. "offline" when the
 * chain does not answer: the wallet then decides, as before.
 */
async function ethNeeded(env: SendEnv, from: Address, calls: readonly Call[], simulated: readonly bigint[]): Promise<{ need: bigint; have: bigint } | "offline"> {
  let price: bigint, have: bigint;
  try {
    [price, have] = await Promise.all([env.client.getGasPrice(), env.client.getBalance({ address: from })]);
  } catch {
    return "offline";
  }
  const fee = (price * 6n) / 5n;
  let need = 0n;
  calls.forEach((call, i) => {
    need += (call.gas ?? simulated[i] ?? 0n) * fee + (call.value ?? 0n);
  });
  return { need, have };
}

/** Simulates, then sends `calls` from the wallet's account as a batch or as steps. */
export async function sendCalls(env: SendEnv, wallet: SignedInWallet, calls: readonly Call[], options: SendOptions = {}): Promise<SendResult> {
  const { onIntent, between, onProgress, steps } = options;
  const from = wallet.account.address;
  const of = calls.length;
  const sent: Hex[] = [];
  if (of === 0) throw new Error("nothing to send");
  if (steps && steps.length !== of) throw new Error("one step description per call");
  // No network carries a transaction past this gas (EIP-7825): the wallet is not asked.
  const tooMuch = calls.findIndex((call) => call.gas !== undefined && call.gas > BigInt(TX_GAS_LIMIT));
  if (tooMuch >= 0) return { ok: false, reason: "failed-check", step: tooMuch, sent, message: `the gas of step ${tooMuch + 1} is past what one transaction may use (${TX_GAS_LIMIT})` };

  onProgress?.({ phase: "checking", step: 0, of, atomic: false });
  let simulation: Awaited<ReturnType<typeof simulateAll>>;
  try {
    simulation = await simulateAll(env.client, calls, from);
  } catch (error) {
    return { ok: false, reason: "offline", step: 0, sent, message: messageOf(error) };
  }
  if (!simulation.ok) {
    return "refusal" in simulation
      ? { ok: false, reason: "refused", step: simulation.step, sent, refusal: simulation.refusal }
      : { ok: false, reason: "failed-check", step: simulation.step, sent, message: simulation.failure };
  }

  // Two sends at one nonce never both run, and the EntryPoint counts its own nonces apart from the
  // account's: after an operation let go of only an operation goes, after a transaction only a transaction.
  const gone = options.after?.from === from ? options.after : undefined;
  const after = gone?.kind;
  const goneAt = gone?.kind === "userop" ? gone.opNonce : undefined;
  let fallback: string | undefined;
  let shortGas: SendResult | undefined;
  const callsGas = simulation.gas.reduce((sum, gas) => sum + gas, 0n);
  if (options.free) {
    // aHand's own send is an operation too: beside a transaction let go of it could run as well.
    if (after !== undefined && after !== "userop") return { ok: false, reason: "not-free", step: 0, sent, message: "a transaction let go of may still run" };
    const { ports, route } = options.free;
    const way: OpWay<FreePorts> = { ports, server: route.server, entryPoint: route.gas.entryPoint, prepare: (open, onSigning) => prepareFreeOp(pastRun(env.client, from, open), route, calls, callsGas, onSigning, goneAt) };
    const viaOp = await sendUserOperation(env, from, calls, options, way);
    if (!("fallback" in viaOp)) return viaOp;
    return { ok: false, reason: "not-free", step: 0, sent: [], message: viaOp.fallback };
  }
  if (options.usdc && (after === undefined || after === "userop")) {
    const { ports, route } = options.usdc;
    const way: OpWay<UserOpPorts> = { ports, server: route.bundler, entryPoint: route.gas.entryPoint, prepare: (open, onSigning) => prepareUserOp(pastRun(env.client, from, open), route, calls, callsGas, onSigning, goneAt) };
    const viaOp = await sendUserOperation(env, from, calls, options, way);
    if (!("fallback" in viaOp)) return viaOp;
    // The ETH way, when the account has ETH to pay with (checked next).
    ({ fallback, shortGas } = viaOp);
  }

  if (after === "userop") return shortGas ?? { ok: false, reason: "offline", step: 0, sent, message: fallback ?? "an operation let go of may still run" };

  // The cost in ETH, before the wallet is asked: a wallet refuses (or fails) an account that cannot
  // pay it, and then nothing says how much is missing.
  const eth = await ethNeeded(env, from, calls, simulation.gas);
  // Only the USDC for the gas is missing, and the ETH does not cover the cost either: the USDC is what is asked for.
  if (shortGas && (eth === "offline" || eth.have < eth.need)) return shortGas;
  if (eth === "offline" && fallback !== undefined) return { ok: false, reason: "offline", step: 0, sent, message: fallback };
  if (eth !== "offline" && eth.have < eth.need) return { ok: false, reason: "short-eth", step: 0, sent, ...eth, ...(fallback !== undefined ? { message: fallback } : {}) };

  // A call that carries its own gas goes as a step of its own: EIP-5792 lets no call of a batch
  // name its gas, and the wallet's estimate of the batch is the least with which it goes through.
  const atomic = of > 1 && !options.noBatches && calls.every((call) => call.gas === undefined) && (await canBatch(wallet, env.chainId));
  if (atomic) return sendBatch(env, wallet, calls, options);

  for (let step = 0; step < of; step++) {
    const call = calls[step]!;
    if (step > 0) {
      if (env.letGo?.()) return { ok: false, reason: "stopped", step, sent };
      onProgress?.({ phase: "between", step, of, atomic });
      let answer: boolean | void | CoreRefusal;
      try {
        answer = await between?.(step, of);
      } catch (error) {
        // The check between could not be made: the earlier step stands, and nothing is said of the next one's merit.
        return { ok: false, reason: "offline", step, sent, message: messageOf(error) };
      }
      if (answer === false) return { ok: false, reason: "stopped", step, sent };
      if (answer && typeof answer === "object") return { ok: false, reason: "refused", step, sent, refusal: answer };
      // The chain may have moved while the earlier step was waited for: ask again.
      onProgress?.({ phase: "checking", step, of, atomic });
      try {
        const again = await readFor(env, step, () => simulateOne(env.client, call, from, step));
        if (!again.ok) {
          return "refusal" in again
            ? { ok: false, reason: "refused", step, sent, refusal: again.refusal }
            : { ok: false, reason: "failed-check", step, sent, message: again.failure };
        }
      } catch (error) {
        return { ok: false, reason: "offline", step, sent, message: messageOf(error) };
      }
    }

    // Before the wallet is asked: the nonce and the block, and the intent handed over.
    let before: { nonce: number; fromBlock: number };
    try {
      before = await readFor(env, step, () => knownBefore(env, from));
    } catch (error) {
      return { ok: false, reason: "offline", step, sent, message: messageOf(error) };
    }
    if (step === 0 && passedBy(options.after, from, before.nonce)) return { ok: false, reason: "stopped", step, sent, intent: options.after! };
    const info = steps?.[step];
    const asked: Intent = { kind: "tx", chainId: env.chainId, step, of, from, ...before, ...(info ? { action: info.action, ...(info.effect ? { effect: info.effect } : {}) } : {}) };
    await onIntent?.(asked);

    onProgress?.({ phase: "asking", step, of, atomic });
    let hash: Hex;
    try {
      hash = await wallet.sendTransaction({
        account: wallet.account,
        chain: wallet.chain,
        to: call.to,
        data: call.data,
        ...(call.value ? { value: call.value } : {}),
        ...(call.gas !== undefined ? { gas: call.gas } : {}),
      });
    } catch (error) {
      return walletFailure(error, step, sent, asked);
    }
    sent.push(hash);
    const intent: Intent = { ...asked, hash };
    await onIntent?.(intent);

    const followed = watch(
      env,
      hash,
      (p) => onProgress?.({ phase: "watching", step, of, atomic, reached: p.reached, hash: p.hash, ...(p.reorged ? { reorged: true } : {}), ...(p.unseen ? { unseen: true } : {}) }),
      { sent: { from, ...before }, ...(info?.probe ? { probe: info.probe } : {}) },
    );
    let receipt: TransactionReceipt;
    try {
      receipt = await followed.landed;
    } catch (error) {
      return followFailure(error, step, sent, intent, env.signal);
    }
    sawLand(env.client, intent, receipt);
    if (receipt.transactionHash !== hash) {
      // Replaced (a speed-up): the action landed under another hash, which is the one kept.
      sent[sent.length - 1] = receipt.transactionHash;
      await onIntent?.({ ...intent, hash: receipt.transactionHash });
    }
    if (receipt.status === "reverted") {
      followed.stop();
      return { ok: false, reason: "reverted", step, sent, hash: receipt.transactionHash, ...(await refusalOfRevert(env.client, from, call, receipt)) };
    }
    if (step < of - 1) {
      followed.stop(); // the last step's block comes later and settles every block before it
      continue;
    }
    return { ok: true, atomic, step, of, hashes: sent, receipt, settled: followed.settled };
  }
  throw new Error("unreachable");
}

async function sendBatch(env: SendEnv, wallet: SignedInWallet, calls: readonly Call[], options: SendOptions): Promise<SendResult> {
  const { onIntent, onProgress, steps } = options;
  const of = calls.length;
  const sent: Hex[] = [];
  const from = wallet.account.address;
  let before: { nonce: number; fromBlock: number };
  try {
    before = await knownBefore(env, from);
  } catch (error) {
    return { ok: false, reason: "offline", step: 0, sent, message: messageOf(error) };
  }
  if (passedBy(options.after, from, before.nonce)) return { ok: false, reason: "stopped", step: 0, sent, intent: options.after! };
  const last = steps?.[of - 1];
  const asked: Intent = { kind: "batch", chainId: env.chainId, of, from, ...before, ...(last ? { action: last.action, ...(last.effect ? { effect: last.effect } : {}) } : {}) };
  await onIntent?.(asked);
  onProgress?.({ phase: "asking", step: 0, of, atomic: true });
  let id: string;
  try {
    ({ id } = await wallet.sendCalls({
      account: wallet.account,
      chain: wallet.chain,
      calls: calls.map((call) => ({ to: call.to, data: call.data, ...(call.value ? { value: call.value } : {}) })),
      forceAtomic: true,
    }));
  } catch (error) {
    return walletFailure(error, 0, sent, asked);
  }
  const intent: Intent = { ...asked, id };
  await onIntent?.(intent);
  return followBatch(env, wallet, intent, { ...options, ...(last?.probe ? { probe: last.probe } : {}) });
}

/** An operation that may not go this way, of which nothing was handed over or taken. `shortGas`: what to say when the ETH way is closed too. */
interface EthWay {
  fallback: string;
  shortGas?: SendResult;
}

/** How a failure before the bundler took the operation reads as a send's result. */
function opFailed(failure: Exclude<OpFailure, { kind: "passed" }>): SendResult | EthWay {
  switch (failure.kind) {
    case "fallback":
      return { fallback: failure.why };
    case "rejected":
      return { ok: false, reason: "rejected", step: 0, sent: [], ...(failure.said ? { said: failure.said } : {}) };
    case "short": {
      const shortGas: SendResult = { ok: false, reason: "short-gas", step: 0, sent: [], gas: failure.gas };
      return failure.gasOnly ? { fallback: "too little USDC for the gas", shortGas } : shortGas;
    }
    case "offline":
      return { ok: false, reason: "offline", step: 0, sent: [], message: failure.message };
    case "error":
      return { ok: false, reason: "error", step: 0, sent: [], message: failure.message, ...(failure.said ? { said: failure.said } : {}) };
  }
}

/** Who takes a user operation and how it is made ready: the bundler, its gas in USDC, or aHand's own server. */
interface OpWay<P extends WatchPorts & Pick<UserOpPorts, "send">> {
  ports: () => Promise<P>;
  /** The JSON-RPC address that takes it, kept with the intent. */
  server: string;
  entryPoint: Address;
  prepare(ports: P, onSigning: (signing: Signing | undefined, amount?: bigint) => void): ReturnType<typeof prepareUserOp>;
}

/**
 * The whole action as one user operation: signed (with the delegation and the permit when they
 * are needed), its intent kept with its hash, handed to the bundler, then followed by its receipt.
 * `{ fallback }` when it may not go this way and nothing was handed over.
 */
async function sendUserOperation<P extends WatchPorts & Pick<UserOpPorts, "send">>(env: SendEnv, from: Address, calls: readonly Call[], options: SendOptions, way: OpWay<P>): Promise<SendResult | EthWay> {
  const { onIntent, onProgress, steps } = options;
  const of = calls.length;
  const last = steps?.[of - 1];
  let ports: P;
  try {
    ports = await way.ports();
  } catch (error) {
    return { fallback: messageOf(error) };
  }
  onProgress?.({ phase: "asking", step: 0, of: 1, atomic: true, usdc: true });
  const made = await way.prepare(ports, (signing, amount) =>
    onProgress?.({ phase: "asking", step: 0, of: 1, atomic: true, usdc: true, ...(signing ? { signing } : {}), ...(signing && amount !== undefined ? { amount } : {}) }),
  );
  if (!made.ok) {
    const { failure } = made;
    return failure.kind === "passed" ? { ok: false, reason: "stopped", step: 0, sent: [], intent: options.after! } : opFailed(failure);
  }
  const { prepared } = made;
  const asked: Extract<Intent, { kind: "userop" }> = {
    kind: "userop",
    chainId: env.chainId,
    of: 1,
    from,
    fromBlock: prepared.fromBlock,
    opHash: prepared.opHash,
    opNonce: Number(prepared.op.nonce),
    bundler: way.server,
    entryPoint: way.entryPoint,
    ...(last ? { action: last.action, ...(last.effect ? { effect: last.effect } : {}) } : {}),
  };
  await onIntent?.(asked);
  const answer = await handOver(ports, prepared);
  if (!answer.ok) {
    if ("unknown" in answer) return { ok: false, reason: "unknown", step: 0, sent: [], intent: asked, message: answer.unknown };
    return opFailed(answer.failure);
  }
  return settleUserOp(env, asked, throttled(ports), { ...options, ...(last?.probe ? { probe: last.probe } : {}) });
}

/**
 * Follows a user operation to its bundle's receipt (the bundler's word, or the action's own effect
 * when the bundler is gone), then follows that transaction like any other. Sends nothing. Failed
 * calls inside a bundle that went through read "reverted", with Core's refusal when it is Core's.
 */
async function settleUserOp(
  env: SendEnv,
  intent: Extract<Intent, { kind: "userop" }>,
  ports: WatchPorts,
  options: Pick<SendOptions, "onIntent" | "onProgress"> & { probe?: Probe },
): Promise<SendResult> {
  const { onProgress, onIntent, probe } = options;
  onProgress?.({ phase: "watching", step: 0, of: 1, atomic: true, usdc: true, reached: "sent" });
  // The wait is counted from the hand-over (or a reload), never from before Privy's windows opened.
  let since: Since | undefined;
  let unseen = false;
  for (;;) {
    if (env.signal?.aborted) return { ok: false, reason: "stopped", step: 0, sent: [], intent };
    const last = env.letGo?.() === true;
    since ??= await sinceNow(env.client, intent.fromBlock).catch(() => undefined);
    // Until the wait's start is known, only the bundler's receipt and the effect are looked at.
    const fate: OpFate = await opFateOf(env.client, ports, { opHash: intent.opHash, opNonce: intent.opNonce, fromBlock: intent.fromBlock ?? 0, from: intent.from! }, probe, since).catch(
      (): OpFate => ({ state: "waiting" }),
    );
    if (!since && (fate.state === "unseen" || fate.state === "dropped")) {
      await env.tick();
      continue;
    }
    if (env.signal?.aborted) return { ok: false, reason: "stopped", step: 0, sent: [], intent };
    if (fate.state === "dropped") return { ok: false, reason: "dropped", step: 0, sent: [], intent };
    if (fate.state === "unseen" && !unseen) {
      unseen = true;
      onProgress?.({ phase: "watching", step: 0, of: 1, atomic: true, usdc: true, reached: "sent", unseen });
    }
    if (fate.state === "landed") {
      const hash = fate.receipt.transactionHash;
      const found = { ...intent, hash };
      sawRun(env.client, intent, fate.receipt);
      if (!fate.success) {
        // Its hash is not kept: the bundle itself went through, and a page opened again on the hash alone would tell it as sent.
        const refusal = refusalOfOp(fate.reason);
        const named = refusal ? undefined : signalsRefusalOfOp(fate.reason);
        return { ok: false, reason: "reverted", step: 0, sent: [hash], hash, ...(refusal ? { refusal } : {}), ...(named ? { named } : {}) };
      }
      await onIntent?.(found);
      return followLast(env, found, 0, 1, true, { ...options, usdc: true });
    }
    if (last && fate.state === "unseen") return { ok: false, reason: "stopped", step: 0, sent: [], intent };
    await env.tick();
  }
}

/**
 * Waits for a batch's hash through the wallet (EIP-5792 `wallet_getCallsStatus`), then follows it.
 * A wallet that does not answer for its id (it keeps batches only for so long, another device's never
 * had this one, or it stays silent) is not the last word: the chain is asked too, for the action's own
 * effect. One that says "pending" is believed.
 * Such a batch is never called dropped: another account may carry it, whatever this one's nonce says.
 * One that says "failed" and names no transaction is not believed: MetaMask says so of a batch the
 * person sped up, and of one its own node lost sight of, and either may have paid. The account's
 * nonce and the action's effect decide then, as for a send whose answer was lost.
 */
async function followBatch(
  env: SendEnv,
  wallet: SignedInWallet,
  intent: Extract<Intent, { kind: "batch" }>,
  options: Pick<SendOptions, "onIntent" | "onProgress"> & { probe?: Probe },
): Promise<SendResult> {
  const { onIntent, onProgress } = options;
  const { of } = intent;
  let hash = intent.hash;
  let since: Since | undefined;
  let unseen = false;
  onProgress?.({ phase: "watching", step: 0, of, atomic: true, reached: "sent" });
  while (!hash) {
    if (env.signal?.aborted) return { ok: false, reason: "stopped", step: 0, sent: [], intent };
    const last = env.letGo?.() === true;
    let nowhere = false;
    const status = intent.id ? await orSilent(wallet.getCallsStatus({ id: intent.id }), CAPABILITIES_WAIT_MS).catch(() => undefined) : undefined;
    const carried = status?.receipts?.at(-1)?.transactionHash;
    if (status?.status === "failure") {
      // A smart account's calls can fail inside a transaction that itself goes through: its receipt says nothing of them.
      if (carried) return { ok: false, reason: "reverted", step: 0, sent: [carried], hash: carried };
      const { id: _failed, ...unnamed } = intent;
      if (sentOf(intent)) return settleUnknown(env, unnamed, options);
      return { ok: false, reason: "error", step: 0, sent: [], message: "the wallet reports that the batch failed" };
    }
    if (carried) hash = carried;
    else if (!status && sentOf(intent)) {
      since ??= await sinceNow(env.client, intent.fromBlock).catch(() => undefined);
      const fate: Fate = since ? await fateOf(env.client, intent, options.probe, since).catch((): Fate => ({ state: "waiting" })) : { state: "waiting" };
      nowhere = fate.state === "unseen" || fate.state === "dropped";
      if (fate.state === "landed") hash = fate.receipt.transactionHash;
      else if (nowhere && !unseen) {
        unseen = true;
        onProgress?.({ phase: "watching", step: 0, of, atomic: true, reached: "sent", unseen });
      }
    }
    if (!hash && last && nowhere) return { ok: false, reason: "stopped", step: 0, sent: [], intent };
    if (!hash) await env.tick();
  }
  const withHash = { ...intent, hash };
  await onIntent?.(withHash);
  return followLast(env, withHash, 0, of, true, options);
}

async function followLast(
  env: SendEnv,
  intent: Intent & { hash: Hex },
  step: number,
  of: number,
  atomic: boolean,
  options: Pick<SendOptions, "onIntent" | "onProgress"> & { probe?: Probe; usdc?: boolean },
): Promise<SendResult> {
  const { onProgress, onIntent, probe } = options;
  const { hash } = intent;
  const sent = sentOf(intent);
  const usdc = options.usdc ? { usdc: true } : {};
  const followed = watch(
    env,
    hash,
    (p) => onProgress?.({ phase: "watching", step, of, atomic, ...usdc, reached: p.reached, hash: p.hash, ...(p.reorged ? { reorged: true } : {}), ...(p.unseen ? { unseen: true } : {}) }),
    { ...(sent ? { sent } : {}), ...(probe ? { probe } : {}) },
  );
  let receipt: TransactionReceipt;
  try {
    receipt = await followed.landed;
  } catch (error) {
    return followFailure(error, step, [hash], intent, env.signal);
  }
  if (sent) sawLand(env.client, sent, receipt);
  if (receipt.transactionHash !== hash) await onIntent?.({ ...intent, hash: receipt.transactionHash });
  if (receipt.status === "reverted") {
    followed.stop();
    return { ok: false, reason: "reverted", step, sent: [receipt.transactionHash], hash: receipt.transactionHash };
  }
  // A batch lands whole: its last call is the last step that landed.
  return { ok: true, atomic, step: atomic ? of - 1 : step, of, hashes: [receipt.transactionHash], receipt, settled: followed.settled };
}

/**
 * An intent with no hash (the wallet's answer was lost, or a reload came before it): its fate,
 * read on every tick from the account's nonce and the action's effect, until it landed (then
 * followed like any hash) or was dropped. Sends nothing.
 */
async function settleUnknown(env: SendEnv, intent: Intent, options: Pick<SendOptions, "onIntent" | "onProgress"> & { probe?: Probe }): Promise<SendResult> {
  const step = intent.kind === "tx" ? intent.step : 0;
  const atomic = intent.kind === "batch";
  onProgress(options, { phase: "watching", step, of: intent.of, atomic, reached: "sent" });
  // The wait is counted from here: a reload, or the wallet's lost answer.
  let since: Since | undefined;
  let unseen = false;
  for (;;) {
    if (env.signal?.aborted) return { ok: false, reason: "stopped", step, sent: [], intent };
    const last = env.letGo?.() === true;
    since ??= await sinceNow(env.client, intent.fromBlock).catch(() => undefined);
    const fate: Fate = since ? await fateOf(env.client, intent, options.probe, since).catch((): Fate => ({ state: "waiting" })) : { state: "waiting" };
    if (env.signal?.aborted) return { ok: false, reason: "stopped", step, sent: [], intent };
    if (fate.state === "dropped") return { ok: false, reason: "dropped", step, sent: [], intent };
    if (fate.state === "unseen" && !unseen) {
      unseen = true;
      onProgress(options, { phase: "watching", step, of: intent.of, atomic, reached: "sent", unseen });
    }
    if (fate.state === "landed") {
      const found = { ...intent, hash: fate.receipt.transactionHash };
      await options.onIntent?.(found);
      return followLast(env, found, step, intent.of, atomic, options);
    }
    if (last && fate.state === "unseen") return { ok: false, reason: "stopped", step, sent: [], intent };
    await env.tick();
  }
}

function onProgress(options: Pick<SendOptions, "onProgress">, progress: SendProgress): void {
  options.onProgress?.(progress);
}

/**
 * Picks up a stored intent after a reload, or settles one whose answer was "unknown": watches the
 * known hash, or reads the account's nonce and the action's effect (`probe`), and sends nothing.
 * A batch whose hash was not known yet asks the wallet that holds it, when there is one.
 */
export async function resume(
  env: SendEnv,
  intent: Intent,
  options: Pick<SendOptions, "onIntent" | "onProgress"> & { wallet?: SignedInWallet; probe?: Probe } = {},
): Promise<SendResult> {
  if (intent.chainId !== env.chainId) throw new Error(`this intent is on chain ${intent.chainId}, not ${env.chainId}`);
  if (intent.kind === "userop") {
    if (intent.hash) return followLast(env, { ...intent, hash: intent.hash }, 0, 1, true, { ...options, usdc: true });
    if (!intent.from) return { ok: false, reason: "error", step: 0, sent: [], message: "the user operation's account was not kept" };
    return settleUserOp(env, intent, throttled(watchPorts(env.client, intent.bundler, intent.entryPoint, intent.from)), options);
  }
  if (intent.hash) return followLast(env, { ...intent, hash: intent.hash }, intent.kind === "tx" ? intent.step : 0, intent.of, intent.kind === "batch", options);
  if (intent.kind === "batch" && intent.id && options.wallet) return followBatch(env, options.wallet, intent, options);
  if (sentOf(intent)) return settleUnknown(env, intent, options);
  return { ok: false, reason: "needs-wallet", step: 0, sent: [], message: "connect the wallet that holds this batch to find it" };
}

/** A wait that has long run its course: a look that cannot be finished says "unseen". */
const LONG_AGO: Since = { block: 0, at: 0 };

/** How long a look the network cut short waits before each new try. */
const LOOK_MS = [1_000, 3_000];

/**
 * A block up to which nothing of this send has run: its nonce was still free there. A send days old is
 * then looked for in the newest blocks alone, and not through thousands of reads of the logs between
 * while the person who pressed waits. An account with code may act in another's transaction, whatever
 * its own nonce says, so nothing is known of one (code set after the send takes a nonce itself), nor
 * of an operation whose nonce is not one of key 0. Throws when the node does not tell its past state.
 */
async function untouchedTo(client: PublicClient, intent: Intent): Promise<bigint> {
  const { from } = intent;
  if (!from) return 0n;
  const blockNumber = (await client.getBlockNumber({ cacheTime: 0 })) - BigInt(lagBlocks(client));
  if (blockNumber <= BigInt(intent.fromBlock ?? 0)) return 0n;
  if (intent.kind === "userop") {
    if (!Number.isSafeInteger(intent.opNonce)) return 0n;
    return (await watchPorts(client, intent.bundler, intent.entryPoint, from).opNonce(blockNumber)) <= BigInt(intent.opNonce) ? blockNumber : 0n;
  }
  if (intent.nonce === undefined) return 0n;
  const [used, code] = await Promise.all([client.getTransactionCount({ address: from, blockNumber }), client.getCode({ address: from, blockNumber })]);
  return used <= intent.nonce && (code === undefined || code === "0x") ? blockNumber : 0n;
}

/**
 * One look at a send the person let go of, just before the same action is sent anew: minutes may
 * lie between, and it may have landed or come into a pool meanwhile. "found": it has, or its nonce
 * went too lately to tell, and it is to be followed (`resume`); "open": nowhere, and it may still
 * come (`SendOptions.after`); "over": it never will. A look the network cut short says nothing of
 * the send, so it is made again, and "offline" is the answer while the chain does not speak at all.
 * Where it does and will not finish the look (it refuses its logs), the send is "open".
 */
export async function lookAgain(client: PublicClient, intent: Intent, probe?: Probe): Promise<"found" | "open" | "over" | "offline"> {
  const { from, fromBlock } = intent;
  let cut = false;
  const failed = (error: unknown): never => {
    cut ||= isNetworkError(error);
    throw error;
  };
  const untouched = await untouchedTo(client, intent).catch(() => 0n);
  // `fateOf` calls a send unseen when its probe fails after so long a wait: why it failed is kept here.
  const effect: Probe | undefined = probe && ((asked, since) => probe(asked, since.fromBlock < untouched ? { ...since, fromBlock: untouched } : since).catch(failed));
  const look = async (): Promise<Fate | OpFate> => {
    if (intent.kind !== "userop") return fateOf(client, intent, effect, LONG_AGO);
    if (!from) return { state: "unseen" };
    return opFateOf(client, watchPorts(client, intent.bundler, intent.entryPoint, from), { opHash: intent.opHash, opNonce: intent.opNonce, fromBlock: fromBlock ?? 0, from }, effect, LONG_AGO);
  };
  for (const again of [...LOOK_MS, undefined]) {
    cut = false;
    const { state } = await look().catch(failed).catch((): Fate => ({ state: "unseen" }));
    if (state === "landed" || state === "waiting") return "found";
    if (!cut) return state === "unseen" ? "open" : "over";
    if (again !== undefined) await pause(again)();
  }
  return client.getBlockNumber({ cacheTime: 0 }).then(
    () => "open",
    () => "offline",
  );
}

/**
 * Whether nothing of a send let go of can come any more, for its nonce went in a block. One whose
 * nonce only stood in a pool may be lost from it and come again, and the new send still goes after
 * it (`SendOptions.after`). So it does after one whose nonce went a moment ago: the look before may
 * have been made without that block. The EntryPoint counts an operation's nonce only once it ran.
 */
export async function nonceWent(client: PublicClient, intent: Intent): Promise<boolean> {
  if (intent.kind === "userop") return true;
  if (!intent.from || intent.nonce === undefined) return false;
  const { from: address, nonce } = intent;
  try {
    const tip = Number(await client.getBlockNumber({ cacheTime: 0 }));
    if ((await client.getTransactionCount({ address, blockTag: "latest" })) <= nonce) return false;
    // A node that does not tell its past state says nothing against it, as in `fateOf`.
    const settled = await client.getTransactionCount({ address, blockNumber: BigInt(Math.max(tip - lagBlocks(client), 0)) }).catch((error) => (isNetworkError(error) ? 0 : undefined));
    return settled === undefined || settled > nonce;
  } catch {
    return false;
  }
}

/** Waits `ms` with the event loop's timer (a pause, not a reading of any clock). */
export function pause(ms: number): () => Promise<void> {
  return () => new Promise((resolve) => setTimeout(resolve, ms));
}
