// The networks aHand runs on: each one's USDC, what paying gas in it takes, and, where it is
// deployed, AHandCore. Hand-written;
// index.ts re-exports it.
import type { Deployment, HexAddress } from "./deployment.js";
import { DEPLOYMENTS } from "./generated.js";

/** Circle's USDC on one network, as its contract answers. */
export interface Usdc {
  readonly address: HexAddress;
  /** `symbol()` */
  readonly symbol: string;
  /** `name()`: the name in the EIP-712 domain of the token's permit signatures. */
  readonly name: string;
  /** `version()`: the version in the EIP-712 domain of the token's permit signatures. */
  readonly version: string;
  /** `decimals()` */
  readonly decimals: number;
}

/**
 * What it takes to pay a network's gas in its USDC: an EIP-7702 account on the person's own address
 * (ERC-4337 EntryPoint 0.8 and the Simple7702Account it delegates to) and Circle's paymaster, which
 * takes the gas in USDC under an EIP-2612 permit. No key, account or server of anyone's but a bundler.
 */
export interface UsdcGas {
  /** ERC-4337 EntryPoint 0.8. */
  readonly entryPoint: HexAddress;
  /** eth-infinitism's Simple7702Account for EntryPoint 0.8: the code the person's address delegates to. */
  readonly account: HexAddress;
  /** Circle Paymaster v0.8 (`TokenPaymasterV08` behind Circle's proxy): `token()` is this network's USDC. */
  readonly paymaster: HexAddress;
}

export interface Network {
  readonly chainId: number;
  readonly name: string;
  readonly usdc: Usdc;
  /** Paying gas in USDC on this network. */
  readonly gas: UsdcGas;
  /** AHandCore's deployment record on this network, or undefined where Core is not deployed. */
  readonly deployment: Deployment | undefined;
}

/**
 * The USDC addresses were checked on chain on 2026-11-22 with read-only calls, each through the
 * network's public endpoint:
 *
 *   Base, https://mainnet.base.org (eth_chainId 8453, block 60755660),
 *   0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913: 1852 bytes of code (a proxy), symbol() "USDC",
 *   name() "USD Coin", decimals() 6; version() "2" (read at block 60759991).
 *
 *   Base Sepolia, https://sepolia.base.org (eth_chainId 84532, block 62098209),
 *   0x036CbD53842c5426634e7929541eC2318f3dCF7e: 1798 bytes of code (a proxy), symbol() "USDC",
 *   name() "USDC", decimals() 6; version() "2" (read at block 62102528).
 *
 * A permit's EIP-712 domain is { name, version, chainId, verifyingContract }. The two tokens answer
 * different names, so a client builds each network's domain from that network's own `name` and
 * `version` here, never from one constant: a domain with the other network's name gives a signature
 * the token refuses. (A permit for one network never verifies on the other anyway, since chainId and
 * verifyingContract differ.)
 *
 * The gas addresses were checked on chain on 2026-11-29 the same way (Base at block 63872310, Base
 * Sepolia at block 65214823); the three are the same on both networks but the paymaster:
 *
 *   EntryPoint 0.8, 0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108: 21738 bytes of code,
 *   supportsInterface(0x01ffc9a7) true.
 *
 *   Simple7702Account, 0xe6Cae83BdE06E4c305530e199D7217f42808555B: 3639 bytes of code, entryPoint()
 *   the EntryPoint above. viem's `toSimple7702SmartAccount` names the same implementation.
 *
 *   Circle Paymaster v0.8 on Base, 0x0578cFB241215b77442a541325d6A4E6dFE700Ec: 141 bytes of code (an
 *   ERC-1967 proxy, implementation 0x46d166896d9465a809a44a8e4d41a98ed7979772, owner Circle's),
 *   token() the Base USDC above, entryPoint() the EntryPoint above, tokenDecimals() 6,
 *   oracleDecimals() 8 (Chainlink ETH/USD), feeSpread() 0, additionalGasCharge() 35000.
 *
 *   Circle Paymaster v0.8 on Base Sepolia, 0x3BA9A96eE3eFf3A69E2B18886AcF52027EFF8966: 141 bytes of
 *   code (implementation 0x6c13185b5b094649937444ea5ea657ca944b2258, `TokenPaymasterV08`, verified on
 *   Blockscout), token() the Base Sepolia USDC above, the same EntryPoint, decimals, spread and
 *   charge; its oracle answers a fixed 3000 USD for an ether there.
 *
 * Ethereum Sepolia was checked the same way on 2026-12-05, through
 * https://ethereum-sepolia-rpc.publicnode.com (eth_chainId 11155111, block 12276248):
 *
 *   USDC, 0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238: 1798 bytes of code (a proxy), symbol() "USDC",
 *   name() "USDC", version() "2", decimals() 6.
 *
 *   The same EntryPoint 0.8 (21738 bytes, supportsInterface(0x01ffc9a7) true) and Simple7702Account
 *   (3639 bytes, entryPoint() that EntryPoint), and the Circle Paymaster v0.8 at Base Sepolia's
 *   address, 0x3BA9A96eE3eFf3A69E2B18886AcF52027EFF8966: 141 bytes of code (implementation
 *   0x959dfd6364e54ffb430459d9bf44d8ee8ba847d0), token() the Sepolia USDC above, the same
 *   EntryPoint, tokenDecimals() 6, oracleDecimals() 8, feeSpread() 0, additionalGasCharge() 35000.
 *
 * NETWORKS and everything in it is frozen: no code that imports it can change where money goes.
 */
const ENTRY_POINT_08 = "0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108";
const SIMPLE_7702_ACCOUNT = "0xe6Cae83BdE06E4c305530e199D7217f42808555B";

export const NETWORKS = {
  8453: {
    chainId: 8453,
    name: "Base",
    usdc: { address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", symbol: "USDC", name: "USD Coin", version: "2", decimals: 6 },
    gas: { entryPoint: ENTRY_POINT_08, account: SIMPLE_7702_ACCOUNT, paymaster: "0x0578cFB241215b77442a541325d6A4E6dFE700Ec" },
    // AHandCore is not deployed on Base yet: contracts/deployments/8453.json is a placeholder.
    deployment: undefined,
  },
  84532: {
    chainId: 84532,
    name: "Base Sepolia",
    usdc: { address: "0x036CbD53842c5426634e7929541eC2318f3dCF7e", symbol: "USDC", name: "USDC", version: "2", decimals: 6 },
    gas: { entryPoint: ENTRY_POINT_08, account: SIMPLE_7702_ACCOUNT, paymaster: "0x3BA9A96eE3eFf3A69E2B18886AcF52027EFF8966" },
    deployment: DEPLOYMENTS[84532],
  },
  11155111: {
    chainId: 11155111,
    name: "Ethereum Sepolia",
    usdc: { address: "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238", symbol: "USDC", name: "USDC", version: "2", decimals: 6 },
    gas: { entryPoint: ENTRY_POINT_08, account: SIMPLE_7702_ACCOUNT, paymaster: "0x3BA9A96eE3eFf3A69E2B18886AcF52027EFF8966" },
    // Core's record, once contracts/deployments/11155111.json exists and DEPLOYMENTS is generated again.
    deployment: (DEPLOYMENTS as Partial<Record<number, Deployment>>)[11155111],
  },
} as const satisfies Record<number, Network>;
for (const network of Object.values(NETWORKS)) {
  Object.freeze(Object.freeze(network).usdc);
  Object.freeze(network.gas);
}
Object.freeze(NETWORKS);

/** The network with this chain id, or undefined when aHand does not run there. */
export function networkOf(chainId: number): Network | undefined {
  return Object.hasOwn(NETWORKS, chainId) ? NETWORKS[chainId as keyof typeof NETWORKS] : undefined;
}

/** AHandCore's address on a chain, or undefined where it is not deployed (Base, today). */
export function coreOf(chainId: number): HexAddress | undefined {
  return networkOf(chainId)?.deployment?.core;
}

/** What paying gas in USDC takes on a network, or undefined when aHand does not run there. */
export function usdcGasOf(chainId: number): UsdcGas | undefined {
  return networkOf(chainId)?.gas;
}

/** The USDC of a network, or undefined when aHand does not run there. */
export function usdcOf(chainId: number): Usdc | undefined {
  return networkOf(chainId)?.usdc;
}
