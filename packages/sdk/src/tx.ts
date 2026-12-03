import {
  encodeFunctionData,
  parseAbi,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";

import { aHandCoreAbi, aHandTipAbi } from "@ahand/abi";

import { decodeCoreError, type CoreRefusal } from "./errors.js";
import { thankCalldata } from "./gas.js";
import { toCoreSignature } from "./sign.js";
import { unwrapErc6492 } from "./wallet.js";
import type { SignedGive, SignedShake } from "./types.js";

/**
 * Every call that moves money or changes a Hand, as plain `{ to, data, value }`: the same bytes
 * go to a wallet through wagmi, into an EIP-5792 batch, into `exit.html` and into a `cast send`
 * line. Nothing here signs or sends.
 */

/** One call, the same bytes for wagmi, EIP-5792 batches, exit.html and cast. */
export interface Call {
  to: Address;
  data: Hex;
  value?: bigint;
  /**
   * The gas to send it with, where the sender must not leave it to the wallet's estimate: a thank,
   * sent with its worst gas (`worstThankGas`), so no payout gets less than its limit. An estimate
   * finds the least gas with which the call goes through, and a thank can go through with payouts
   * left pending for want of gas.
   */
  gas?: bigint;
}

/** What it takes to set up a smart account that is not deployed yet (ERC-6492). */
export interface AccountSetup {
  forwarder: Address;
  factory: Address;
  factoryData: Hex;
}

/** The terms of `raise`. The reward may be zero. */
export interface RaiseTerms {
  token: Address;
  reward: bigint;
  expiry: number;
  rootKey: Address;
  payoutGasK: number;
  minClaimBps: number;
  dataHash: Hex;
}

/**
 * AHandCore's ABI exactly as forge builds it (`aHandCoreAbi` of `@ahand/abi`), under the SDK's
 * name: every call, read and event decoding here uses it, and so can an application.
 */
export const CORE_ABI = aHandCoreAbi;

const ERC20_ABI = parseAbi(["function approve(address spender, uint256 amount) returns (bool)"]);

/** Multicall3's `aggregate3`: on real networks Multicall3 itself, on the stand a test contract with the same signature. */
export const FORWARDER_ABI = parseAbi([
  "struct Call3 { address target; bool allowFailure; bytes callData; }",
  "struct Result { bool success; bytes returnData; }",
  "function aggregate3(Call3[] calls) returns (Result[] returnData)",
]);

/** Lets Core take `amount` of `token` from the raiser: the step before `raise` or `fund`. Not needed for a reward of zero. */
export function approveCall(token: Address, spender: Address, amount: bigint): Call {
  return { to: token, data: encodeFunctionData({ abi: ERC20_ABI, functionName: "approve", args: [spender, amount] }) };
}

/** Raises a Hand. A reward of zero is valid: Core then never touches the token. */
export function raiseCall(core: Address, terms: RaiseTerms): Call {
  const { token, reward, expiry, rootKey, payoutGasK, minClaimBps, dataHash } = terms;
  if (reward < 0n) throw new RangeError("a reward is not negative");
  return {
    to: core,
    data: encodeFunctionData({
      abi: CORE_ABI,
      functionName: "raise",
      args: [token, reward, expiry, rootKey, payoutGasK, minClaimBps, dataHash],
    }),
  };
}

/** Adds `amount` to an open Hand's reward. Only the raiser, only before expiry. */
export function fundCall(core: Address, handId: bigint, amount: bigint): Call {
  return { to: core, data: encodeFunctionData({ abi: CORE_ABI, functionName: "fund", args: [handId, amount] }) };
}

/** Moves an open Hand's expiry later. Only the raiser, only before the current expiry. */
export function extendCall(core: Address, handId: bigint, expiry: number): Call {
  return { to: core, data: encodeFunctionData({ abi: CORE_ABI, functionName: "extend", args: [handId, expiry] }) };
}

/**
 * A link key's signature in the one form Core takes (65 bytes, v 27 or 28, low s), when it is a
 * key's signature written another way (ERC-2098's 64 bytes, v 0 or 1, the higher s): the signer
 * stays the same. Bytes that are no key's signature in any form are returned as they came, so
 * that Core refuses them with its own error and position instead of the SDK guessing.
 */
export function keySigForCore(keySig: Hex): Hex {
  try {
    return toCoreSignature(keySig);
  } catch {
    return keySig;
  }
}

/**
 * The route and the Give exactly as Core must receive them: every link key's signature (each
 * Shake's and the Give's) in Core's 65-byte form, and the giver's signature unwrapped from
 * ERC-6492. The giver's own signature is otherwise left as it is: it may be a contract's, whose
 * bytes only its code may judge. What `thankCall` writes and what `checkGiveOnChain` asks are the
 * same bytes.
 */
export function forCore(
  signedShakes: readonly SignedShake[],
  signedGive: SignedGive,
): { signedShakes: SignedShake[]; signedGive: SignedGive } {
  return {
    signedShakes: signedShakes.map(({ shake, keySig }) => ({ shake, keySig: keySigForCore(keySig) })),
    signedGive: { ...signedGive, keySig: keySigForCore(signedGive.keySig), giverSig: unwrapErc6492(signedGive.giverSig)?.signature ?? signedGive.giverSig },
  };
}

/**
 * Thanks a Give. Always writes the inner signature of a 6492-wrapped Give (viem's parser) and
 * every link key's signature in Core's 65-byte form (`forCore`).
 */
export function thankCall(
  core: Address,
  handId: bigint,
  signedShakes: readonly SignedShake[],
  signedGive: SignedGive,
  dataHash?: Hex,
): Call {
  const written = forCore(signedShakes, signedGive);
  return { to: core, data: thankCalldata(handId, written.signedShakes, written.signedGive, dataHash) };
}

/** AHandTip: anyone tips a Hand's route from their own money, in the Hand's token, beside Core. */
export const TIP_ABI = aHandTipAbi;

/**
 * Tips a route alone (AHandTip `tipRoute`): its shakers share `amount` by the margins they kept.
 * The caller lets Tip move the amount first (`approveCall(token, tip, amount)`). The route is
 * written as Core takes it (`forCore`), so Core's `checkRoute` reads the same bytes as for a thank.
 */
export function tipRouteCall(tip: Address, handId: bigint, signedShakes: readonly SignedShake[], amount: bigint): Call {
  const shakes = signedShakes.map(({ shake, keySig }) => ({ shake, keySig: keySigForCore(keySig) }));
  return { to: tip, data: encodeFunctionData({ abi: TIP_ABI, functionName: "tipRoute", args: [handId, shakes, amount] }) };
}

/**
 * Tips a route and the Give at its end (AHandTip `tipGive`): `amount` is split as `thank` splits
 * the reward. The caller lets Tip move the amount first. Written as `thankCall` writes them.
 */
export function tipGiveCall(tip: Address, handId: bigint, signedShakes: readonly SignedShake[], signedGive: SignedGive, amount: bigint): Call {
  const written = forCore(signedShakes, signedGive);
  return { to: tip, data: encodeFunctionData({ abi: TIP_ABI, functionName: "tipGive", args: [handId, written.signedShakes, written.signedGive, amount] }) };
}

/** Returns an expired Hand's whole reward to its raiser. Anyone may send it. */
export function refundCall(core: Address, handId: bigint): Call {
  return { to: core, data: encodeFunctionData({ abi: CORE_ABI, functionName: "refund", args: [handId] }) };
}

/** Sends what waits for `payee` in `token` to `to`. Anyone may send it to the payee; only the payee elsewhere. */
export function withdrawCall(core: Address, token: Address, payee: Address, to: Address): Call {
  return {
    to: core,
    data: encodeFunctionData({ abi: CORE_ABI, functionName: "withdraw", args: [token, payee, to] }),
  };
}

/**
 * forwarder.aggregate3([{ factory, factoryData }]): never a call in the sender's own name. The
 * wrapper names any "factory" and any calldata; sent from the raiser's account, "the token,
 * transfer to me" would spend the raiser's money. The forwarder holds nothing and has no
 * allowance, so the call can only act as a stranger. A failing setup fails the whole call.
 */
export function setupCall(setup: AccountSetup): Call {
  return {
    to: setup.forwarder,
    data: encodeFunctionData({
      abi: FORWARDER_ABI,
      functionName: "aggregate3",
      args: [[{ target: setup.factory, allowFailure: false, callData: setup.factoryData }]],
    }),
  };
}

const SHELL_SAFE = /^[A-Za-z0-9_./:@%+=,-]+$/;

function shellWord(text: string): string {
  return SHELL_SAFE.test(text) ? text : `'${text.replaceAll("'", `'\\''`)}'`;
}

/**
 * "cast send <to> <data> --rpc-url $RPC": the same call for a terminal, with `--value` when it
 * carries ether and `--from` when a sender is named. How it signs (`--ledger`, `--account`,
 * `--private-key`) is left to the person who runs it.
 */
export function castLine(call: Call, opts: { rpc?: string; from?: string } = {}): string {
  const words = ["cast", "send", call.to, call.data];
  if (call.value !== undefined && call.value !== 0n) words.push("--value", call.value.toString());
  if (call.gas !== undefined) words.push("--gas-limit", call.gas.toString());
  if (opts.from) words.push("--from", shellWord(opts.from));
  words.push("--rpc-url", opts.rpc === undefined ? "$RPC" : shellWord(opts.rpc));
  return words.join(" ");
}

/**
 * Asks the chain what the call would do if `from` sent it now: an `eth_call`, then an estimate of
 * its gas. A refusal by Core comes back decoded; anything else (a token's own error, a network
 * that cannot be reached) is thrown as viem threw it.
 */
export async function simulate(
  client: PublicClient,
  call: Call,
  from: Address,
): Promise<{ ok: true; gas: bigint } | { ok: false; refusal: CoreRefusal }> {
  const request = { account: from, to: call.to, data: call.data, ...(call.value ? { value: call.value } : {}) };
  try {
    await client.call(request);
    const gas = await client.estimateGas(request);
    return { ok: true, gas };
  } catch (error) {
    const refusal = decodeCoreError(error);
    if (refusal) return { ok: false, refusal };
    throw error;
  }
}
