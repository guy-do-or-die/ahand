import { usdcGasOf, usdcOf, type Usdc, type UsdcGas } from "@ahand/abi";
import {
  CIRCLE_PAYMASTER_ABI,
  CIRCLE_POST_OP_GAS,
  CIRCLE_VERIFICATION_GAS,
  DELEGATION_GAS,
  DELEGATION_MARKER,
  OP_OVERHEAD_GAS,
  PERMIT_CAP,
  circlePaymasterData,
  circlePermit,
  circlePrefund,
  readCirclePrice,
  readLogWindows,
  decodeSignalsError,
  refusalOfData,
  usdcGasEstimate,
  type Call,
  type CirclePrice,
  type CoreRefusal,
  type OpLimits,
} from "@ahand/sdk";
import {
  decodeErrorResult,
  decodeFunctionData,
  erc20Abi,
  getAbiItem,
  getTypesForEIP712Domain,
  http,
  HttpRequestError,
  isAddressEqual,
  parseAbi,
  RpcRequestError,
  stringify,
  type AbiEvent,
  type Address,
  type EIP1193Provider,
  type Hex,
  type PublicClient,
  type SignedAuthorization,
  type TransactionReceipt,
  toHex,
} from "viem";
import { toAccount } from "viem/accounts";
import {
  createBundlerClient,
  entryPoint08Abi,
  getUserOperationHash,
  toSimple7702SmartAccount,
  type UserOperation,
} from "viem/account-abstraction";

import { walletSaid } from "./said";
import { blindFor, lagBlocks, receiptOrNothing, waitedEnough, type Probe, type Since } from "../chain/finality";
import type { AppConfig } from "../config/schema";

/**
 * Gas paid in USDC for a wallet Privy keeps (ADR "gas in USDC", docs/app.md): the action's calls go
 * as one ERC-4337 user operation from the person's own address, which delegates by EIP-7702 to
 * Simple7702Account, through the configuration's bundler, and Circle Paymaster v0.8 takes the gas
 * in USDC under an EIP-2612 permit. The person signs up to three things in Privy's frame:
 *
 *   1. the delegation (an EIP-7702 authorization), once per address: Privy's `useSign7702Authorization`;
 *   2. the permit, only when what the paymaster may still take falls short (its cap is the SDK's
 *      `PERMIT_CAP`, 0.05 USDC, so what an upgrade of Circle's proxy could reach stays small; a
 *      second one, when gas costs more, names at most the prefund's ceiling, `opCaps`);
 *   3. the user operation itself (EIP-712), whose hash is known before the bundler is asked.
 *
 * The bundler fills the operation's fee and gas limits, and so the prefund Circle takes. Nothing it
 * filled is signed above a ceiling counted without it (`opCaps`): the fee from the chain's own gas
 * price, the limits from the calls' simulation (or their own named limits) and the measured
 * overhead, the prefund from the estimate of that same gas. Above one the action goes the ETH way,
 * never with a larger permit.
 *
 * The address does not change: Core sees the person's own address as the sender, and every way out
 * that does not use this path (`exit.html`, `ahand.sh`, a crypto app with the same key) still works.
 *
 * What may not go this way goes the ETH way instead (`fallback`): an address whose code is someone
 * else's delegation, a paused paymaster, a bundler that does not answer or turns the operation
 * down before taking it, and an account whose USDC covers the action but not its gas, when its ETH
 * covers the cost. Once the bundler has the operation, nothing is ever sent again: an answer
 * that may have come after it took it is "unknown" and is settled by the operation's hash, its
 * EntryPoint nonce, the EntryPoint's own record of it and the action's own effect, like a
 * transaction (`settleUserOp`, `opFateOf`).
 *
 * The steps run on ports (`UserOpPorts`): `viemPorts` reaches the chain, the bundler and Privy;
 * tests give their own.
 */

/** The wallet that signs: its address, its EIP-1193 provider (typed data) and its EIP-7702 authorization. */
export interface GasOwner {
  address: Address;
  provider: EIP1193Provider;
  signAuthorization(request: { contractAddress: Address; chainId: number; nonce: number }): Promise<SignedAuthorization>;
  /** The person's Privy access token, which the sponsor server checks (wallet/freeop.ts); null when there is none. */
  accessToken?(): Promise<string | null>;
}

/** Where gas in USDC goes on this build: the bundler, and the network's USDC and gas addresses. */
export interface UsdcRoute {
  chainId: number;
  bundler: string;
  usdc: Usdc;
  gas: UsdcGas;
  /**
   * aHand's Builder Code (ERC-8021), appended to the operation's call data as a wallet client
   * appends it to a transaction's input: Base's indexers read it from either. The account's
   * `execute` decodes its arguments and ignores what follows, and the signature covers the bytes.
   */
  dataSuffix?: Hex;
}

/**
 * Where gas in USDC goes on a build: its configuration's bundler, the network's USDC and gas
 * addresses from `@ahand/abi`, and the Builder Code its transactions carry (`dataSuffix`).
 * Undefined without `gas` in the configuration (the local stand, a build that pays gas in ETH
 * only) or on a network the records have no paymaster for.
 */
export function usdcRouteOf(config: Pick<AppConfig, "chain" | "gas">, dataSuffix?: Hex): UsdcRoute | undefined {
  if (!config.gas) return undefined;
  const usdc = usdcOf(config.chain.id);
  const gas = usdcGasOf(config.chain.id);
  if (!usdc || !gas) return undefined;
  return { chainId: config.chain.id, bundler: config.gas.bundler, usdc, gas, ...(dataSuffix ? { dataSuffix } : {}) };
}

/** Which of Privy's windows is open now, for the lens's own words beside it. */
export type Signing = "delegation" | "permit" | "operation";

/** What the chain says about the account before anything is signed. */
export interface Before {
  /** Its code: none, a delegation, or something else. */
  code: Hex | undefined;
  usdc: bigint;
  /** What the paymaster may still take from it. */
  allowance: bigint;
  /** USDC's permit nonce of the account. */
  permitNonce: bigint;
  /** The account's next transaction nonce: the EIP-7702 authorization's nonce. */
  txNonce: number;
  /** The account's next EntryPoint nonce under key 0: the operation's own, and what it is followed by (`opFateOf`). */
  opNonce: bigint;
  eth: bigint;
  price: CirclePrice;
  paused: boolean;
  /** The current gas price, for the estimate before the person is asked. */
  gasPrice: bigint;
  block: number;
}

/** A user operation as the bundler filled it, before its signature. */
export type PreparedOp = Omit<UserOperation<"0.8">, "signature"> & { signature?: Hex };

/** The bundler's word on a sent operation. */
export interface OpReceipt {
  success: boolean;
  txHash: Hex;
  /** The revert data of the calls, when they failed. */
  reason?: Hex;
}

export interface UserOpPorts {
  read(): Promise<Before>;
  signAuthorization(nonce: number): Promise<SignedAuthorization>;
  signPermit(value: bigint, nonce: bigint): Promise<Hex>;
  /** Fills the operation's gas and fees with this nonce and paymaster data (the bundler estimates). */
  prepare(calls: readonly Call[], nonce: bigint, paymasterData: Hex, authorization: SignedAuthorization | undefined): Promise<PreparedOp>;
  signOp(op: PreparedOp): Promise<Hex>;
  hashOf(op: PreparedOp & { signature: Hex }): Hex;
  /** `eth_sendUserOperation`; resolves with the bundler's hash. */
  send(op: PreparedOp & { signature: Hex }): Promise<Hex>;
  receipt(opHash: Hex): Promise<OpReceipt | undefined>;
  /** Whether the bundler still holds the operation (`eth_getUserOperationByHash`). */
  known(opHash: Hex): Promise<boolean>;
  /** The account's EntryPoint nonce (key 0) at `blockNumber`, or now. */
  opNonce(blockNumber?: bigint): Promise<bigint>;
  /**
   * The EntryPoint's own record that the operation ran (its `UserOperationEvent`) in blocks
   * `fromBlock`..`toBlock`, read from the chain, with no bundler: the bundle's transaction, and
   * whether the calls went through. Undefined when it did not run in those blocks.
   */
  ran?(opHash: Hex, fromBlock: number, toBlock: number): Promise<OpReceipt | undefined>;
}

/** What following a handed-over operation reads: the bundler's two answers and the chain's. */
export type WatchPorts = Pick<UserOpPorts, "receipt" | "known" | "opNonce" | "ran">;

/** A send that did not go: why, as `send.ts` says it, or a reason to take the ETH way instead. */
export type OpFailure =
  | { kind: "fallback"; why: string }
  /** `said`: what the wallet answered, for the lens (wallet/said.ts). */
  | { kind: "rejected"; said?: string }
  /** `gasOnly`: the account holds what the calls themselves move, and only the gas does not fit beside it. */
  | { kind: "short"; gas: bigint; gasOnly: boolean }
  | { kind: "offline"; message: string }
  /** The operation let go of, which this one was to exclude by sharing its nonce, has used it: it may have run (`atNonce`). */
  | { kind: "passed" }
  | { kind: "error"; message: string; said?: string };

/**
 * The nonce of an operation sent after another that was let go of: that one's own, or the two could
 * both run. Undefined when it is used already. A node behind may still say less than it. One kept by
 * a build whose operations each had a key of their own (the clock's milliseconds, over 64 bits of
 * nothing) is a number held exactly, and the new one takes that very nonce too.
 */
export function atNonce(next: bigint, after: number | undefined): bigint | undefined {
  if (after === undefined) return next;
  return next > BigInt(after) ? undefined : BigInt(after);
}

/**
 * Everything the bundler or Privy said, with its causes, as one lowercase string. viem writes the
 * whole request into its errors' `message`, so of an error of viem's only its short message and
 * its details are read: the operation's own hex can hold "aa33" or "429" by chance.
 */
function said(error: unknown): string {
  const parts: string[] = [];
  let node: unknown = error;
  const seen = new Set<unknown>();
  while (node && typeof node === "object" && !seen.has(node)) {
    seen.add(node);
    const keys = typeof (node as { shortMessage?: unknown }).shortMessage === "string" ? (["shortMessage", "details"] as const) : (["message"] as const);
    for (const key of keys) {
      const value = (node as Record<string, unknown>)[key];
      if (typeof value === "string") parts.push(value);
    }
    node = (node as { cause?: unknown }).cause;
  }
  if (parts.length === 0) parts.push(String(error));
  return parts.join(" | ").toLowerCase();
}

function codeOf(error: unknown): number | undefined {
  let node: unknown = error;
  const seen = new Set<unknown>();
  while (node && typeof node === "object" && !seen.has(node)) {
    seen.add(node);
    const code = (node as { code?: unknown }).code;
    if (typeof code === "number") return code;
    node = (node as { cause?: unknown }).cause;
  }
  return undefined;
}

/** The person closed Privy's window or said no. */
export function refusedByPerson(error: unknown): boolean {
  return codeOf(error) === 4001 || /user rejected|rejected the request|user denied|exited|closed the modal|user cancel/.test(said(error));
}

/** The paymaster could not take its prefund: the USDC (or what it may take of it) falls short. */
export function shortOfUsdc(error: unknown): boolean {
  return /aa33|exceeds balance|transfer amount exceeds|insufficient allowance|exceeds allowance/.test(said(error));
}

/**
 * Whether the bundler certainly did not take an operation it was handed: somewhere in the error's
 * causes is its own JSON-RPC error with a code, or an HTTP 429, a limit that stands before it. A
 * timeout, a lost connection, any other HTTP status and anything unforeseen may come after it took it.
 */
function notTaken(error: unknown): boolean {
  let node: unknown = error;
  const seen = new Set<unknown>();
  while (node && typeof node === "object" && !seen.has(node)) {
    seen.add(node);
    if (node instanceof RpcRequestError) return typeof node.code === "number";
    if (node instanceof HttpRequestError) return node.status === 429;
    node = (node as { cause?: unknown }).cause;
  }
  return false;
}

/** The USDC an action's calls move out of the account: the approves of the USDC (Core's reward, a fund) and its plain transfers (Take out). */
export function usdcSpent(calls: readonly Call[], usdc: Address, paymaster: Address): bigint {
  let spent = 0n;
  for (const call of calls) {
    if (!isAddressEqual(call.to, usdc)) continue;
    try {
      const decoded = decodeFunctionData({ abi: erc20Abi, data: call.data });
      if (decoded.functionName === "approve" && !isAddressEqual(decoded.args[0], paymaster)) spent += decoded.args[1];
      else if (decoded.functionName === "transfer") spent += decoded.args[1];
    } catch {
      // not an ERC-20 call: nothing of it is counted
    }
  }
  return spent;
}

/** What the account's `execute`/`executeBatch` spends around the calls themselves, on top of their own limits. */
export const EXECUTE_OVERHEAD_GAS = 30_000n;

/** A transaction's own share of its gas limit: 21 000 and its calldata (EIP-2028: 16 a non-zero byte, 4 a zero one). */
export function intrinsicGas(data: Hex): bigint {
  let gas = 21_000n;
  for (let i = 2; i < data.length; i += 2) gas += data.slice(i, i + 2) === "00" ? 4n : 16n;
  return gas;
}

/**
 * The least `callGasLimit` the calls' own limits ask for. A call that names its `gas` (a thank sent
 * with its worst case, so a payee that burns its whole limit still gets it) names a transaction's
 * limit; inside an operation the 21 000 and the calldata are paid through `preVerificationGas`, so
 * only the rest is its execution (an EIP-7623 floor in the limit leaves a little more, never less).
 * An inner call receives at most 63/64 of what is left, and the account's `execute` spends its own
 * share. Zero when no call names one: the bundler's estimate then stands, as a wallet's does.
 */
export function callGasFloor(calls: readonly Call[]): bigint {
  let named = 0n;
  let any = false;
  for (const call of calls) {
    const gas = (call as { gas?: bigint }).gas;
    if (gas === undefined) continue;
    any = true;
    const execution = gas - intrinsicGas(call.data);
    named += execution > 0n ? execution : 0n;
  }
  return any ? (named * 64n) / 63n + EXECUTE_OVERHEAD_GAS : 0n;
}

/** Whether `code` is this account's delegation to `implementation`. */
export function delegatedTo(code: Hex | undefined, implementation: Address): boolean {
  return code !== undefined && code.toLowerCase() === `${DELEGATION_MARKER}${implementation.slice(2)}`.toLowerCase();
}

/** What the screen says before the press: the gas in USDC of calls estimated at `callsGas` as transactions. */
export function gasInUsdc(callsGas: bigint, before: Pick<Before, "gasPrice" | "price" | "code">, route: Pick<UsdcRoute, "gas">): bigint {
  return usdcGasEstimate(callsGas, before.gasPrice, before.price, { first: !delegatedTo(before.code, route.gas.account) });
}

/**
 * The most a bundler's fee may be, in times the chain's own gas price as read before the press.
 * Pimlico's "fast" quote was 1.3 to 1.5 times it on Base and Base Sepolia on 2026-12-18.
 */
export const FEE_CAP_TIMES = 4n;
/**
 * The most an operation's gas limits may add up to, in times the gas the estimate counts (the calls
 * as the chain simulated them or as their own limits name them, plus the measured overhead), beside
 * Circle's own two limits. The spike's operation of 2026-11-29 asked 2.2 times less than this.
 */
export const GAS_CAP_TIMES = 3n;
/**
 * The most the prefund may be, in times the estimate of the gas the ceilings count (the estimate
 * shown before the press, with a call's own named limit in place of its simulation where that is
 * more), where that is above `PERMIT_CAP`.
 */
export const PREFUND_CAP_TIMES = 5n;

/** The ceilings a bundler's answer must stay under before anything of it is signed. */
export interface OpCaps {
  maxFeePerGas: bigint;
  /** The sum of the operation's gas limits. */
  gas: bigint;
  /** In USDC units: also the most a second permit names. */
  prefund: bigint;
}

/**
 * The ceilings for calls estimated at `callsGas`: the fee from the chain's own price, the limits
 * from the simulation (or the calls' own named limits, `callGasFloor`) and the measured overheads,
 * the prefund from the estimate of that same gas, the call gas the operation is priced on (the
 * screen's estimate when no call names a larger limit), never under the permit's cap.
 */
export function opCaps(calls: readonly Call[], callsGas: bigint, before: Pick<Before, "gasPrice" | "code" | "price">, route: Pick<UsdcRoute, "gas">): OpCaps {
  const floor = callGasFloor(calls);
  const callGas = callsGas > floor ? callsGas : floor;
  const counted = callGas + OP_OVERHEAD_GAS + (delegatedTo(before.code, route.gas.account) ? 0n : DELEGATION_GAS);
  const prefund = gasInUsdc(callGas, before, route) * PREFUND_CAP_TIMES;
  return {
    maxFeePerGas: before.gasPrice * FEE_CAP_TIMES,
    gas: counted * GAS_CAP_TIMES + CIRCLE_VERIFICATION_GAS + CIRCLE_POST_OP_GAS,
    prefund: prefund > PERMIT_CAP ? prefund : PERMIT_CAP,
  };
}

/** The sum of an operation's gas limits: what its prefund pays for. */
export function opGas(op: OpLimits): bigint {
  return op.callGasLimit + op.verificationGasLimit + op.preVerificationGas + (op.paymasterVerificationGasLimit ?? 0n) + (op.paymasterPostOpGasLimit ?? 0n);
}

/** Why a filled operation may not be signed, or undefined when it stays under every ceiling. */
export function overCap(op: OpLimits, prefund: bigint, caps: OpCaps): string | undefined {
  if (op.maxFeePerGas > caps.maxFeePerGas) return `the bundler's fee ${op.maxFeePerGas} is above ${caps.maxFeePerGas}`;
  const gas = opGas(op);
  if (gas > caps.gas) return `the bundler's gas limits ${gas} are above ${caps.gas}`;
  if (prefund > caps.prefund) return `the prefund ${prefund} is above ${caps.prefund}`;
  return undefined;
}

export interface PreparedSend {
  op: PreparedOp & { signature: Hex };
  opHash: Hex;
  /** The block before the bundler is asked: the operation's effect is looked for from here on. */
  fromBlock: number;
  /** The most the paymaster takes before the calls run (its prefund), in USDC units. */
  prefund: bigint;
}

/** Asks the person for one signature: tells which window opens, and reads their no and a failure apart. */
export function asker(onSigning: (signing: Signing | undefined, amount?: bigint) => void) {
  return async <T>(signing: Signing, run: () => Promise<T>, amount?: bigint): Promise<{ ok: true; value: T } | { ok: false; failure: OpFailure }> => {
    onSigning(signing, amount);
    try {
      return { ok: true, value: await run() };
    } catch (error) {
      const answer = walletSaid(error);
      return { ok: false, failure: { ...(refusedByPerson(error) ? { kind: "rejected" } : { kind: "error", message: said(error) }), ...(answer ? { said: answer } : {}) } };
    } finally {
      onSigning(undefined);
    }
  };
}

/**
 * Everything before the bundler is asked: the reads, the checks, the person's signatures and the
 * operation's hash. Sends nothing; a failure here never needs settling. `after`: the nonce of an
 * operation let go of, which this one takes (`atNonce`).
 */
export async function prepareUserOp(
  ports: UserOpPorts,
  route: UsdcRoute,
  calls: readonly Call[],
  callsGas: bigint,
  onSigning: (signing: Signing | undefined, amount?: bigint) => void,
  after?: number,
): Promise<{ ok: true; prepared: PreparedSend } | { ok: false; failure: OpFailure }> {
  let before: Before;
  try {
    before = await ports.read();
  } catch (error) {
    return { ok: false, failure: { kind: "offline", message: said(error) } };
  }
  const nonce = atNonce(before.opNonce, after);
  if (nonce === undefined) return { ok: false, failure: { kind: "passed" } };
  const delegated = delegatedTo(before.code, route.gas.account);
  if (!delegated && before.code !== undefined && before.code !== "0x") return { ok: false, failure: { kind: "fallback", why: "the address has code of its own" } };
  if (before.paused) return { ok: false, failure: { kind: "fallback", why: "the paymaster is paused" } };

  // Short before any window: the calls' own USDC and the usual gas.
  const spent = usdcSpent(calls, route.usdc.address, route.gas.paymaster);
  const usual = gasInUsdc(callsGas, before, route);
  const gasOnly = before.usdc >= spent;
  if (before.usdc < spent + usual) return { ok: false, failure: { kind: "short", gas: usual, gasOnly } };

  const ask = asker(onSigning);
  let authorization: SignedAuthorization | undefined;
  if (!delegated) {
    const signed = await ask("delegation", () => ports.signAuthorization(before.txNonce));
    if (!signed.ok) return signed;
    authorization = signed.value;
  }

  // What the paymaster may take: what is left of the last permit, or a new one for the cap.
  // The operation carries one permit at most, and a second one replaces the first before anything
  // is sent, so every permit here is signed for the token's nonce as read: the first one never
  // reached the chain, and a permit for the next nonce would fail inside the paymaster (AA33).
  let room = before.allowance;
  let data = circlePaymasterData(route.usdc.address);
  const permit = async (value: bigint): Promise<OpFailure | undefined> => {
    const signed = await ask("permit", () => ports.signPermit(value, before.permitNonce), value);
    if (!signed.ok) return signed.failure;
    data = circlePaymasterData(route.usdc.address, { value, signature: signed.value });
    room = value;
    return undefined;
  };
  if (room < usual * 2n) {
    const failed = await permit(PERMIT_CAP);
    if (failed) return { ok: false, failure: failed };
  }

  const fill = async (): Promise<{ ok: true; op: PreparedOp } | { ok: false; failure: OpFailure }> => {
    try {
      const op = await ports.prepare(calls, nonce, data, authorization);
      // The bundler estimates the usual case; a call's own limit is the case it must survive.
      const floor = callGasFloor(calls);
      return { ok: true, op: op.callGasLimit < floor ? { ...op, callGasLimit: floor } : op };
    } catch (error) {
      if (shortOfUsdc(error)) return { ok: false, failure: { kind: "short", gas: usual, gasOnly } };
      return { ok: false, failure: { kind: "fallback", why: `the bundler: ${said(error)}` } };
    }
  };
  // The bundler's answer alone sets the fee, the limits and so the prefund: each stays under a
  // ceiling counted from the chain and the estimate, or nothing more is signed and the ETH way is taken.
  const caps = opCaps(calls, callsGas, before, route);
  const priced = (op: PreparedOp): { ok: true; prefund: bigint } | { ok: false; failure: OpFailure } => {
    const prefund = circlePrefund(op, before.price);
    const over = overCap(op, prefund, caps);
    if (over) return { ok: false, failure: { kind: "fallback", why: over } };
    if (before.usdc < spent + prefund) return { ok: false, failure: { kind: "short", gas: prefund, gasOnly } };
    return { ok: true, prefund };
  };
  let filled = await fill();
  if (!filled.ok) return filled;
  let checked = priced(filled.op);
  if (!checked.ok) return checked;
  if (room < checked.prefund) {
    // Gas costs more than the room left: a permit for twice the prefund within the ceiling, and the bundler again.
    const twice = checked.prefund * 2n < caps.prefund ? checked.prefund * 2n : caps.prefund;
    const failed = await permit(twice > PERMIT_CAP ? twice : PERMIT_CAP);
    if (failed) return { ok: false, failure: failed };
    filled = await fill();
    if (!filled.ok) return filled;
    checked = priced(filled.op);
    if (!checked.ok) return checked;
    if (room < checked.prefund) return { ok: false, failure: { kind: "fallback", why: `the prefund ${checked.prefund} is above the permit ${room}` } };
  }
  const prefund = checked.prefund;

  const signed = await ask("operation", () => ports.signOp(filled.op), prefund);
  if (!signed.ok) return signed;
  const op = { ...filled.op, signature: signed.value };
  return { ok: true, prepared: { op, opHash: ports.hashOf(op), fromBlock: before.block, prefund } };
}

/** How the bundler's answer to `eth_sendUserOperation` is read. */
export type SendAnswer = { ok: true; opHash: Hex } | { ok: false; failure: Exclude<OpFailure, { kind: "passed" }> } | { ok: false; unknown: string };

/**
 * Hands the signed operation to the bundler. A JSON-RPC error with a code is the bundler turning
 * it down (it did not take it); a lost connection or a timeout may come after it took it: unknown.
 * Read from the kind of the error, never from its text (`notTaken`).
 */
export async function handOver(ports: Pick<UserOpPorts, "send">, prepared: PreparedSend): Promise<SendAnswer> {
  try {
    const opHash = await ports.send(prepared.op);
    return { ok: true, opHash };
  } catch (error) {
    if (!notTaken(error)) return { ok: false, unknown: said(error) };
    if (shortOfUsdc(error)) return { ok: false, failure: { kind: "short", gas: prepared.prefund, gasOnly: true } };
    return { ok: false, failure: { kind: "fallback", why: `the bundler: ${said(error)}` } };
  }
}

/** What a user operation's fate is, read once: landed (with its bundle's receipt), failed inside, dropped, not seen, or not known yet. */
export type OpFate =
  /** Not to be let go of, as in `Fate`. */
  | { state: "waiting" }
  | { state: "landed"; receipt: TransactionReceipt; success: boolean; reason?: Hex }
  | { state: "unseen" }
  | { state: "dropped" };

/**
 * One look at an operation the bundler may hold: its receipt from the bundler; else the action's
 * own effect from `fromBlock` (`probe`), which needs no bundler. Then the latest block, and the
 * account's EntryPoint nonce at that block.
 *
 * While the nonce is free the operation may still run: waiting while the bundler holds it (or
 * does not answer, for `BLIND_SECONDS` at the most), or until the wait that began at `since` (the hand-over, or a reload) has run
 * its course in blocks and by the clock; after that "unseen", never dropped. The bundler is asked
 * whether it holds it only once that wait is over: until then its word changes nothing.
 *
 * Once the nonce went past it, no operation with its nonce can ever run again: only whether this
 * one ran is open, whoever holds it. That is read from the chain over the whole stretch from
 * `fromBlock` to the block the nonce was read at, so the block that moved the nonce is in it: the
 * EntryPoint's own record of the operation (`ran`), at once, and the action's effect (`probe`).
 * Either found: landed. Neither found after the same wait, and the nonce used `lagBlocks` below the
 * latest block too: "dropped". With neither way to look, nothing is
 * certain and it is waiting; with the probe alone, also while the bundler still lists it. A landed
 * operation is never called dropped. Sends nothing.
 */
export async function opFateOf(
  client: PublicClient,
  ports: WatchPorts,
  sent: { opHash: Hex; opNonce: number; fromBlock: number; from: Address },
  probe?: Probe,
  since?: Since,
): Promise<OpFate> {
  const fromBundler = await ports.receipt(sent.opHash).catch(() => undefined);
  if (fromBundler) return landedAs(client, fromBundler);
  const effect = async (through?: bigint): Promise<OpFate | undefined> => {
    let found: Hex | undefined;
    try {
      found = probe ? await probe(client, { fromBlock: BigInt(sent.fromBlock), from: sent.from, ...(through === undefined ? {} : { through }) }) : undefined;
    } catch (error) {
      if (await blindFor(client, since)) return { state: "unseen" };
      throw error;
    }
    if (!found) return undefined;
    const receipt = await receiptOrNothing(client, found);
    return receipt ? { state: "landed", receipt, success: true } : { state: "waiting" };
  };
  const early = await effect();
  if (early) return early;
  // The block first, then the nonce at that very block: whatever moved the nonce is in a block at
  // or below it, even when two reads go to two nodes of one endpoint and one of them lags behind.
  const block = await client.getBlock({ blockTag: "latest" });
  const nonce = await ports.opNonce(block.number);
  const latest = { block: Number(block.number), at: Number(block.timestamp) };
  if (nonce <= BigInt(sent.opNonce)) {
    if (!waitedEnough(latest, sent.fromBlock, since)) return { state: "waiting" };
    // A bundler that never answers holds nobody for good, as a node that does not.
    const holds = await ports.known(sent.opHash).catch(async () => !(await blindFor(client, since)));
    return { state: holds ? "waiting" : "unseen" };
  }
  const ran = ports.ran ? await ports.ran(sent.opHash, sent.fromBlock, latest.block) : undefined;
  if (ran) return landedAs(client, ran);
  if (!waitedEnough(latest, sent.fromBlock, since)) return { state: "waiting" };
  if (!ports.ran) {
    // Without the EntryPoint's record, a bundler that still lists the operation may list it
    // because it ran (its receipt not asked on this look), and with no probe nothing is certain.
    if (!probe || (await ports.known(sent.opHash).catch(() => true))) return { state: "waiting" };
  }
  // The nodes that found nothing may stand below the one the nonce came from: it has to be used at a block they have all reached.
  const settled = await ports.opNonce(BigInt(Math.max(latest.block - lagBlocks(client), 0))).catch(() => undefined);
  // A node that does not tell its past state leaves it uncertain for good, as in `fateOf`.
  if (settled === undefined) return { state: (await blindFor(client, since)) ? "unseen" : "waiting" };
  if (settled <= BigInt(sent.opNonce)) return { state: "waiting" };
  // Looked for again, now up to a block at or past the one the nonce was read at.
  return (await effect(block.number)) ?? { state: "dropped" };
}

/** An operation the bundler or the EntryPoint says ran: landed once its transaction's receipt is read. */
async function landedAs(client: PublicClient, ran: OpReceipt): Promise<OpFate> {
  const receipt = await receiptOrNothing(client, ran.txHash);
  if (!receipt) return { state: "waiting" };
  return { state: "landed", receipt, success: ran.success, ...(ran.reason ? { reason: ran.reason } : {}) };
}

/** Core's refusal in a failed operation's revert data, when it is Core's. */
export function refusalOfOp(reason: Hex | undefined): CoreRefusal | undefined {
  return firstIn(reason, refusalOfData);
}

/** The name Signals gives its refusal in a failed operation's revert data, when it is Signals'. */
export function signalsRefusalOfOp(reason: Hex | undefined): string | undefined {
  return firstIn(reason, decodeSignalsError);
}

/** What `read` finds in a failed operation's revert data, or in the data Simple7702Account's executeBatch wraps: ExecuteError(uint256 index, bytes error). */
function firstIn<T>(reason: Hex | undefined, read: (data: Hex) => T | undefined): T | undefined {
  if (!reason || reason === "0x") return undefined;
  const direct = read(reason);
  if (direct) return direct;
  try {
    const decoded = decodeErrorResult({ abi: EXECUTE_ERROR, data: reason });
    return read((decoded.args as readonly [bigint, Hex])[1]);
  } catch {
    return undefined;
  }
}

const EXECUTE_ERROR = parseAbi(["error ExecuteError(uint256 index, bytes reason)"]);

/* ───────────────────────────────────────────── the real ports ── */

const ENTRY_POINT_08 = "0.8" as const;

/** A viem account over the person's EIP-1193 provider: it signs typed data (the permit, the operation) and messages, never a transaction. */
export function signerOf(owner: GasOwner) {
  return toAccount({
    address: owner.address,
    async signMessage({ message }) {
      const raw = typeof message === "string" ? toHex(message) : typeof message.raw === "string" ? message.raw : toHex(message.raw);
      return (await owner.provider.request({ method: "personal_sign", params: [raw, owner.address] })) as Hex;
    },
    async signTypedData(typed) {
      const definition = typed as { domain?: Record<string, unknown>; types: Record<string, unknown>; primaryType: string; message: Record<string, unknown> };
      const payload = { ...definition, types: { EIP712Domain: getTypesForEIP712Domain({ domain: definition.domain as never }), ...definition.types } };
      return (await owner.provider.request({ method: "eth_signTypedData_v4", params: [owner.address, stringify(payload)] } as never)) as Hex;
    },
    async signTransaction() {
      throw new Error("a user operation's owner signs no transaction");
    },
  });
}

/**
 * How seldom a follow asks the bundler: on every `BUNDLER_EVERY`th look. Pimlico's public endpoint
 * takes 20 requests a minute from one address, which everybody behind one Wi-Fi shares, and a look
 * comes about every second (useSend.ts `nextBlock`). Between two asks the follow reads the chain
 * only (the action's own effect, the EntryPoint nonce and its record of the operation), which is
 * enough to see it land or fail. Counted in looks, not read from a clock.
 */
export const BUNDLER_EVERY = 15;

/**
 * The bundler's two answers on the first look and then on every `every`th: in between, the
 * receipt is "none yet" and the operation counts as still held, so a skipped ask never reads as
 * "dropped".
 */
export function throttled(ports: WatchPorts, every = BUNDLER_EVERY): WatchPorts {
  const looks = { receipt: 0, known: 0 };
  return {
    async receipt(opHash) {
      if (looks.receipt++ % every !== 0) return undefined;
      return ports.receipt(opHash);
    },
    async known(opHash) {
      if (looks.known++ % every !== 0) return true;
      return ports.known(opHash);
    },
    opNonce: (blockNumber) => ports.opNonce(blockNumber),
    ...(ports.ran ? { ran: ports.ran } : {}),
  };
}

const USER_OPERATION_EVENT = getAbiItem({ abi: entryPoint08Abi, name: "UserOperationEvent" }) as AbiEvent;
const USER_OPERATION_REVERT_REASON = getAbiItem({ abi: entryPoint08Abi, name: "UserOperationRevertReason" }) as AbiEvent;

type EntryPointLog = { transactionHash: Hex; blockNumber: bigint; args: Record<string, unknown> };

/** What following a sent operation needs, and no wallet: the bundler's receipt and holding, the account's EntryPoint nonce, and the EntryPoint's own record. */
export function watchPorts(client: PublicClient, bundler: string, entryPoint: Address, from: Address): WatchPorts {
  const raw = createBundlerClient({ client, transport: http(bundler, { retryCount: 0, timeout: 15_000 }) });
  return {
    async receipt(opHash) {
      const answer = (await raw.request({ method: "eth_getUserOperationReceipt", params: [opHash] })) as { success: boolean; reason?: Hex; receipt: { transactionHash: Hex } } | null;
      if (!answer) return undefined;
      return { success: answer.success, txHash: answer.receipt.transactionHash, ...(answer.reason && answer.reason !== "0x" ? { reason: answer.reason } : {}) };
    },
    async known(opHash) {
      return (await raw.request({ method: "eth_getUserOperationByHash", params: [opHash] })) !== null;
    },
    async opNonce(blockNumber) {
      return client.readContract({ address: entryPoint, abi: entryPoint08Abi, functionName: "getNonce", args: [from, 0n], ...(blockNumber === undefined ? {} : { blockNumber }) });
    },
    async ran(opHash, fromBlock, toBlock) {
      // Window by window, as the probes read (wallet/effects.ts): a public node refuses a long range.
      const logsOf = (event: AbiEvent, start: bigint, end: bigint) =>
        client.getLogs({ address: entryPoint, event, args: { userOpHash: opHash }, fromBlock: start, toBlock: end, strict: true } as never) as unknown as Promise<EntryPointLog[]>;
      const found = await readLogWindows(client, { fromBlock: BigInt(fromBlock), toBlock: BigInt(toBlock) }, (start, end) => logsOf(USER_OPERATION_EVENT, start, end));
      const event = found[0];
      if (!event) return undefined;
      const success = event.args.success === true;
      const reason = success ? undefined : ((await logsOf(USER_OPERATION_REVERT_REASON, event.blockNumber, event.blockNumber))[0]?.args.revertReason as Hex | undefined);
      return { success, txHash: event.transactionHash, ...(reason && reason !== "0x" ? { reason } : {}) };
    },
  };
}

/** The ports over viem: the chain through `client`, the bundler through `route.bundler`, the signatures through Privy. */
export async function viemPorts(client: PublicClient, owner: GasOwner, route: UsdcRoute): Promise<UserOpPorts> {
  const signer = signerOf(owner);
  const account = await toSimple7702SmartAccount({ client, owner: signer as never, implementation: route.gas.account });
  const transport = http(route.bundler, { retryCount: 0, timeout: 30_000 });
  const raw = createBundlerClient({ client, transport });
  const fees = async () => {
    // Pimlico's bundlers say the least they take; any other bundler takes the chain's own estimate.
    // Either is checked against the chain's own gas price before anything is signed (`overCap`).
    try {
      const quote = (await raw.request({ method: "pimlico_getUserOperationGasPrice" as never, params: [] as never })) as { fast: { maxFeePerGas: Hex; maxPriorityFeePerGas: Hex } };
      return { maxFeePerGas: BigInt(quote.fast.maxFeePerGas), maxPriorityFeePerGas: BigInt(quote.fast.maxPriorityFeePerGas) };
    } catch {
      const estimate = await client.estimateFeesPerGas();
      return { maxFeePerGas: estimate.maxFeePerGas, maxPriorityFeePerGas: estimate.maxPriorityFeePerGas };
    }
  };
  const usdcAbi = parseAbi(["function nonces(address) view returns (uint256)"]);
  const watch = watchPorts(client, route.bundler, route.gas.entryPoint, owner.address);
  return {
    async read() {
      const [code, usdc, allowance, permitNonce, txNonce, opNonce, eth, price, paused, gasPrice, block] = await Promise.all([
        client.getCode({ address: owner.address }),
        client.readContract({ address: route.usdc.address, abi: erc20Abi, functionName: "balanceOf", args: [owner.address] }),
        client.readContract({ address: route.usdc.address, abi: erc20Abi, functionName: "allowance", args: [owner.address, route.gas.paymaster] }),
        client.readContract({ address: route.usdc.address, abi: usdcAbi, functionName: "nonces", args: [owner.address] }),
        client.getTransactionCount({ address: owner.address, blockTag: "pending" }),
        watch.opNonce(),
        client.getBalance({ address: owner.address }),
        readCirclePrice(client, route.gas.paymaster),
        client.readContract({ address: route.gas.paymaster, abi: CIRCLE_PAYMASTER_ABI, functionName: "paused" }),
        client.getGasPrice(),
        client.getBlockNumber({ cacheTime: 0 }),
      ]);
      return { code, usdc, allowance, permitNonce, txNonce, opNonce, eth, price, paused, gasPrice, block: Number(block) };
    },
    async signAuthorization(nonce) {
      return owner.signAuthorization({ contractAddress: route.gas.account, chainId: route.chainId, nonce });
    },
    async signPermit(value, nonce) {
      return signer.signTypedData(circlePermit(route.usdc, route.chainId, owner.address, route.gas, value, nonce));
    },
    async prepare(calls, nonce, paymasterData, authorization) {
      const prepared = await raw.prepareUserOperation({
        account,
        // Left out, viem takes a key of its own from the clock for every operation: the nonce that is
        // followed would never move, and two operations could both run.
        nonce,
        calls: calls.map((call) => ({ to: call.to, data: call.data, value: call.value ?? 0n })),
        ...(authorization ? { authorization } : {}),
        ...(route.dataSuffix ? { dataSuffix: route.dataSuffix } : {}),
        paymaster: route.gas.paymaster,
        paymasterData,
        paymasterVerificationGasLimit: CIRCLE_VERIFICATION_GAS,
        paymasterPostOpGasLimit: CIRCLE_POST_OP_GAS,
        ...(await fees()),
      } as never);
      const { account: _account, ...op } = prepared as unknown as PreparedOp & { account?: unknown };
      return op;
    },
    async signOp(op) {
      return account.signUserOperation({ ...op, chainId: route.chainId } as never);
    },
    hashOf(op) {
      return getUserOperationHash({ chainId: route.chainId, entryPointAddress: route.gas.entryPoint, entryPointVersion: ENTRY_POINT_08, userOperation: op as UserOperation<"0.8"> });
    },
    async send(op) {
      return raw.sendUserOperation({ ...(op as UserOperation<"0.8">), entryPointAddress: route.gas.entryPoint } as never);
    },
    ...watch,
  };
}
