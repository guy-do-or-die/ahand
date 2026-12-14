import { encodePacked, maxUint256, parseAbi, type Address, type Hex } from "viem";

import type { Usdc, UsdcGas } from "@ahand/abi";

import type { PublicClient } from "./client.js";
import {
  approveCall,
  extendCall,
  fundCall,
  raiseCall,
  refundCall,
  setupCall,
  thankCall,
  withdrawCall,
  type AccountSetup,
  type Call,
  type RaiseTerms,
} from "./tx.js";
import type { SignedGive, SignedShake } from "./types.js";

/**
 * Gas paid in USDC: each action's own calls go as one ERC-4337 user operation from the person's
 * own address (an EIP-7702 delegation to Simple7702Account), and Circle Paymaster v0.8 takes the
 * gas in USDC under an EIP-2612 permit. No key, account or server of anyone's but a bundler, which
 * anyone may run. The addresses are `@ahand/abi`'s `usdcGasOf(chainId)`.
 *
 * One user operation carries one action, never two: `raise` and `fund` are an approve and the call
 * (the approve only when Core's allowance falls short), `thank` is the giver's account setup when
 * it is needed and the thank, and `extend`, `refund` and `withdraw` are their one call. What a
 * wallet without a bundler sends as transactions one after another is the same list.
 *
 * Nothing here signs or sends.
 */

/** The actions that move money or change a Hand. */
export type Action = "raise" | "fund" | "extend" | "thank" | "refund" | "withdraw";

/** One action's calls, in the order they run: the calls of one user operation. */
export interface ActionCalls {
  action: Action;
  calls: Call[];
}

/** An approve for `need` when Core's `allowance` is known to fall short of it; an unknown allowance asks for one. */
function approveIfShort(token: Address, core: Address, need: bigint, allowance: bigint | undefined): Call[] {
  if (need === 0n) return [];
  return allowance !== undefined && allowance >= need ? [] : [approveCall(token, core, need)];
}

/** Raises a Hand: the approve of the reward when Core may not take it yet, then the raise. */
export function raiseCalls(core: Address, terms: RaiseTerms, options: { allowance?: bigint } = {}): ActionCalls {
  return { action: "raise", calls: [...approveIfShort(terms.token, core, terms.reward, options.allowance), raiseCall(core, terms)] };
}

/** Adds to a reward: the approve of `amount` when Core may not take it yet, then the fund. */
export function fundCalls(core: Address, token: Address, handId: bigint, amount: bigint, options: { allowance?: bigint } = {}): ActionCalls {
  return { action: "fund", calls: [...approveIfShort(token, core, amount, options.allowance), fundCall(core, handId, amount)] };
}

/** Moves a Hand's expiry later, as one action. */
export function extendCalls(core: Address, handId: bigint, expiry: number): ActionCalls {
  return { action: "extend", calls: [extendCall(core, handId, expiry)] };
}

/** Thanks a Give: the giver's account set up first when it is not deployed yet (`setupCall`), then the thank. */
export function thankCalls(
  core: Address,
  handId: bigint,
  signedShakes: readonly SignedShake[],
  signedGive: SignedGive,
  options: { setup?: AccountSetup; dataHash?: Hex } = {},
): ActionCalls {
  const thank = thankCall(core, handId, signedShakes, signedGive, options.dataHash);
  return { action: "thank", calls: options.setup ? [setupCall(options.setup), thank] : [thank] };
}

/** Returns an expired Hand's reward to its raiser, as one action. */
export function refundCalls(core: Address, handId: bigint): ActionCalls {
  return { action: "refund", calls: [refundCall(core, handId)] };
}

/** Sends waiting money on, as one action (`withdrawCall`). */
export function withdrawCalls(core: Address, token: Address, payee: Address, to: Address, amount: bigint): ActionCalls {
  return { action: "withdraw", calls: [withdrawCall(core, token, payee, to, amount)] };
}

/** What Circle Paymaster v0.8 answers about its price; the rest of its ABI is not needed here. */
export const CIRCLE_PAYMASTER_ABI = parseAbi([
  "function token() view returns (address)",
  "function fetchPrice() view returns (uint256)",
  "function feeSpread() view returns (uint32)",
  "function additionalGasCharge() view returns (uint32)",
  "function paused() view returns (bool)",
]);

/** The paymaster's gas limits, as Circle's guide gives them: its validation (the permit and the prefund) and its `postOp`. */
export const CIRCLE_VERIFICATION_GAS = 200_000n;
/** The gas of the paymaster's `postOp`, as Circle's guide gives it. */
export const CIRCLE_POST_OP_GAS = 35_000n;

/**
 * The most the paymaster may take, in USDC units: 0.05 USDC, ten raises' gas on Base at the prices
 * of 2026-11-29. The permit names this much and no more, so what Circle could take beyond the gas
 * of the operations already sent, by an upgrade of its proxy, stays this small.
 */
export const PERMIT_CAP = 50_000n;

/** How Circle prices gas now, read from its contract. */
export interface CirclePrice {
  /** USDC units for one ether (1e18 wei): its Chainlink ETH/USD, in the token's decimals. */
  perEther: bigint;
  /** Circle's mark-up, in basis points (0 on both networks on 2026-11-29). */
  spreadBps: number;
  /** The gas Circle adds for its own `postOp` (35 000). */
  extraGas: bigint;
}

/** Reads `fetchPrice`, `feeSpread` and `additionalGasCharge`. Throws as viem throws when the network fails. */
export async function readCirclePrice(client: PublicClient, paymaster: Address): Promise<CirclePrice> {
  const [perEther, spreadBps, extraGas] = await Promise.all([
    client.readContract({ address: paymaster, abi: CIRCLE_PAYMASTER_ABI, functionName: "fetchPrice" }),
    client.readContract({ address: paymaster, abi: CIRCLE_PAYMASTER_ABI, functionName: "feeSpread" }),
    client.readContract({ address: paymaster, abi: CIRCLE_PAYMASTER_ABI, functionName: "additionalGasCharge" }),
  ]);
  return { perEther, spreadBps, extraGas: BigInt(extraGas) };
}

/**
 * What Circle takes, in USDC units, for `gasCost` wei of gas at `gasPrice`: exactly its `FeeLib`
 * (`calculateUserChargeWithSpread`): its own extra gas at that price added, rounded up by one unit,
 * then the spread. With the operation's most (`maxCost` at `maxFeePerGas`) it is the prefund
 * Circle takes before the calls run; with the gas used and the price paid, the charge.
 */
export function circleCharge(gasCost: bigint, gasPrice: bigint, price: CirclePrice): bigint {
  const base = ((price.extraGas * gasPrice + gasCost) * price.perEther) / 10n ** 18n + 1n;
  return base + (base * BigInt(price.spreadBps)) / 10_000n;
}

/** A user operation's gas limits, as the bundler fills them. */
export interface OpLimits {
  callGasLimit: bigint;
  verificationGasLimit: bigint;
  preVerificationGas: bigint;
  paymasterVerificationGasLimit?: bigint;
  paymasterPostOpGasLimit?: bigint;
  maxFeePerGas: bigint;
}

/** The prefund Circle takes from the account before the calls run: the operation's most, priced at its `maxFeePerGas`. */
export function circlePrefund(op: OpLimits, price: CirclePrice): bigint {
  const gas = op.callGasLimit + op.verificationGasLimit + op.preVerificationGas + (op.paymasterVerificationGasLimit ?? 0n) + (op.paymasterPostOpGasLimit ?? 0n);
  return circleCharge(gas * op.maxFeePerGas, op.maxFeePerGas, price);
}

/**
 * The gas a user operation adds to its calls, measured on Base Sepolia on 2026-11-29 with the
 * Core deployed there (approve + raise, Circle paymaster with a permit, Simple7702Account, EntryPoint 0.8): the
 * operation used 400 916 gas where the same two calls cost 220 537 as two transactions, and 462 567
 * when it also carried the account's EIP-7702 delegation. Base Sepolia's data fee is higher than
 * Base's, so on Base this is an upper bound.
 */
export const OP_OVERHEAD_GAS = 180_400n;
/** What the delegation adds to the first operation of an address. */
export const DELEGATION_GAS = 62_000n;

/**
 * What a user operation carrying calls estimated at `callsGas` (as transactions) should cost in
 * USDC at `gasPrice`, before anything is signed: for the screen's "about", not for a limit.
 */
export function usdcGasEstimate(callsGas: bigint, gasPrice: bigint, price: CirclePrice, options: { first?: boolean } = {}): bigint {
  const gas = callsGas + OP_OVERHEAD_GAS + (options.first ? DELEGATION_GAS : 0n);
  return circleCharge(gas * gasPrice, 0n, { ...price, extraGas: 0n });
}

/**
 * The EIP-2612 permit that lets the paymaster take up to `value` of the person's USDC, with no
 * deadline (Circle's guide: `MAX_UINT256`). The domain is the network's own USDC `name` and
 * `version` (`@ahand/abi`'s `usdcOf`), which differ between Base and Base Sepolia.
 */
export function circlePermit(usdc: Usdc, chainId: number, owner: Address, gas: Pick<UsdcGas, "paymaster">, value: bigint, nonce: bigint) {
  return {
    domain: { name: usdc.name, version: usdc.version, chainId, verifyingContract: usdc.address },
    types: {
      Permit: [
        { name: "owner", type: "address" },
        { name: "spender", type: "address" },
        { name: "value", type: "uint256" },
        { name: "nonce", type: "uint256" },
        { name: "deadline", type: "uint256" },
      ],
    },
    primaryType: "Permit" as const,
    message: { owner, spender: gas.paymaster, value, nonce, deadline: maxUint256 },
  };
}

/**
 * The paymaster's data after its address and gas limits: mode 0, then, with a permit, the token,
 * the permit's value and its signature (`encodePacked(uint8 0, USDC, value, signature)`). Without
 * one the paymaster takes the gas from the allowance it already has.
 */
export function circlePaymasterData(usdc: Address, permit?: { value: bigint; signature: Hex }): Hex {
  if (!permit) return encodePacked(["uint8"], [0]);
  return encodePacked(["uint8", "address", "uint256", "bytes"], [0, usdc, permit.value, permit.signature]);
}
