/**
 * The one chain the mod works on (Base Sepolia now; any EVM chain by configuration): what it
 * reads, and the transactions J_id sends there — the guard's thankPicked and award, and with ENS on
 * the Hand's name through the spawner and the `ahand.instance` record. One client for all of it.
 *
 * Time is the chain's: the latest block's number and timestamp, never the host's clock (O10).
 * J_id only relays: `G.thankPicked` with the owner's Pick, and `G.award` with K's Award after the
 * deadline. It moves no money of its own beyond gas, and Core pays exactly the Give's route.
 */
import { readHand, readThank, type Hand, type SignedGive, type SignedShake } from "@ahand/sdk";
import { CORE_ABI, forCore } from "@ahand/sdk";
import {
  createPublicClient,
  createWalletClient,
  fallback,
  http,
  parseAbi,
  type Address,
  type Chain,
  type Hex,
  type LocalAccount,
  type PublicClient,
  type WalletClient,
} from "viem";
import { anvil, baseSepolia, sepolia } from "viem/chains";

/** The guard's ABI as READER.md §6.1 writes it; replaced by S1's abi-guard.ts when it lands. */
export const GUARD_ABI = parseAbi([
  "struct Shake { address nextKey; address payee; uint16 claimBps; uint16 nextClaimBps; bytes32 dataHash; }",
  "struct Give { address signer; address payee; uint16 claimBps; bytes32 routeHash; bytes32 dataHash; }",
  "struct SignedShake { Shake shake; bytes keySig; }",
  "struct SignedGive { Give give; bytes keySig; bytes giverSig; }",
  "struct Terms { address mod; uint40 deadline; bool autoAward; bytes32 ruleHash; }",
  "function owner() view returns (address)",
  "function terms(uint256 handId) view returns (Terms)",
  "function thankPicked(uint256 handId, SignedShake[] shakes, SignedGive give, bytes32 cardsHash, bytes pickSig)",
  "function award(uint256 handId, SignedShake[] shakes, SignedGive give, bytes32 cardsHash, bytes awardSig)",
  "error NotOwner()",
  "error BadPick()",
  "error BadAward()",
  "error OwnerGive()",
  "error TooEarly()",
  "error NoAutoAward()",
]);

export const FACTORY_ABI = parseAbi([
  "function isGuard(address g) view returns (bool)",
  "function guardOf(address owner) view returns (address)",
  "function IMPL() view returns (address)",
  "function CORE() view returns (address)",
  "function USDC() view returns (address)",
  "function NAMES() view returns (address)",
]);

/** The guard's Hand-name gate: `keyOf` is what `G.award` reads; `SPAWNER` only on the ENSv2 reader. */
export const NAMES_ABI = parseAbi([
  "function keyOf(uint256 handId) view returns (address)",
  "function SPAWNER() view returns (address)",
]);

export interface Terms {
  mod: Address;
  deadline: number;
  autoAward: boolean;
  ruleHash: Hex;
}

export interface ChainConfig {
  chainId: number;
  /** One or more RPCs; the next is asked when one fails. */
  rpcs: string[];
  core: Address;
  factory: Address;
  usdc: Address;
}

export interface HandFacts {
  hand: Hand;
  expiry: number;
  openedAt: number;
  closedAt: number;
  reward: bigint;
  state: "missing" | "open" | "expired" | "thanked" | "refunded";
}

export interface Now {
  block: bigint;
  timestamp: number;
}

export function chainOf(chainId: number, rpcs: string[]): Chain {
  const rpcUrls = { default: { http: rpcs } };
  if (chainId === sepolia.id) return { ...sepolia, rpcUrls };
  if (chainId === baseSepolia.id) return { ...baseSepolia, rpcUrls };
  if (chainId === anvil.id) return { ...anvil, rpcUrls };
  return { id: chainId, name: `chain-${chainId}`, nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls };
}

/** The RPCs as one viem transport: each in turn when the one before fails. */
export function transportOf(rpcs: string[]) {
  return rpcs.length === 1 ? http(rpcs[0], { retryCount: 2 }) : fallback(rpcs.map((url) => http(url, { retryCount: 1 })));
}

export class ModChain {
  readonly client: PublicClient;
  readonly wallet: WalletClient;

  private namesAt?: Promise<Address>;

  constructor(
    readonly config: ChainConfig,
    readonly jid: LocalAccount,
  ) {
    const chain = chainOf(config.chainId, config.rpcs);
    this.client = createPublicClient({ chain, transport: transportOf(config.rpcs) }) as PublicClient;
    this.wallet = createWalletClient({ chain, account: jid, transport: transportOf(config.rpcs) });
  }

  /** The latest block's number and time: the mod's only clock. */
  async now(): Promise<Now> {
    const b = await this.client.getBlock({ blockTag: "latest" });
    return { block: b.number, timestamp: Number(b.timestamp) };
  }

  async hand(handId: bigint): Promise<HandFacts> {
    const [{ coreHand, hand, stateAt }, now] = await Promise.all([
      readHand(this.client, this.config.core, handId),
      this.now(),
    ]);
    return {
      hand,
      expiry: coreHand.expiry,
      openedAt: coreHand.openedAt,
      closedAt: coreHand.closedAt,
      reward: coreHand.reward,
      state: stateAt(now.timestamp),
    };
  }

  thank(handId: bigint): Promise<{ giveHash: Hex; dataHash: Hex }> {
    return readThank(this.client, this.config.core, handId);
  }

  /**
   * `thanks(id)` at a block tag ("safe" before an irreversible reveal) or at a block number (a
   * depth under the latest head, REVEAL_AFTER), as the chain the RPC follows now has that block.
   */
  async thankAt(handId: bigint, at: "safe" | "finalized" | "latest" | bigint): Promise<{ giveHash: Hex; dataHash: Hex }> {
    const [giveHash, dataHash] = await this.client.readContract({
      address: this.config.core,
      abi: CORE_ABI,
      functionName: "thanks",
      args: [handId],
      ...(typeof at === "bigint" ? { blockNumber: at } : { blockTag: at }),
    });
    return { giveHash, dataHash };
  }

  isGuard(g: Address): Promise<boolean> {
    return this.client.readContract({ address: this.config.factory, abi: FACTORY_ABI, functionName: "isGuard", args: [g] });
  }

  /** The factory's Hand-name reader: immutable, so read once. */
  names(): Promise<Address> {
    this.namesAt ??= this.client
      .readContract({ address: this.config.factory, abi: FACTORY_ABI, functionName: "NAMES" })
      .catch((error) => {
        this.namesAt = undefined;
        throw error;
      });
    return this.namesAt;
  }

  /** The key Hand `handId`'s name points at, read through the very gate `G.award` uses (0 when gone). */
  async keyOf(handId: bigint): Promise<Address> {
    return this.client.readContract({ address: await this.names(), abi: NAMES_ABI, functionName: "keyOf", args: [handId] });
  }

  /** The spawner the factory's reader reads names through; undefined for a reader without one (the stand's). */
  async readerSpawner(): Promise<Address | undefined> {
    return this.client.readContract({ address: await this.names(), abi: NAMES_ABI, functionName: "SPAWNER" }).catch(() => undefined);
  }

  owner(g: Address): Promise<Address> {
    return this.client.readContract({ address: g, abi: GUARD_ABI, functionName: "owner" });
  }

  async terms(g: Address, handId: bigint): Promise<Terms> {
    const t = await this.client.readContract({ address: g, abi: GUARD_ABI, functionName: "terms", args: [handId] });
    return { mod: t.mod, deadline: Number(t.deadline), autoAward: t.autoAward, ruleHash: t.ruleHash };
  }

  /** ERC-1271 / 7702 answer for a Give signer with code: `isValidSignature(hash, sig) == 0x1626ba7e`. */
  async signerCodeSays(signer: Address, hash: Hex, signature: Hex): Promise<boolean> {
    try {
      const out = await this.client.readContract({
        address: signer,
        abi: parseAbi(["function isValidSignature(bytes32 hash, bytes signature) view returns (bytes4)"]),
        functionName: "isValidSignature",
        args: [hash, signature],
      });
      return out === "0x1626ba7e";
    } catch {
      return false;
    }
  }

  /** J_id relays the owner's Pick: G checks it, Core pays the Give's route. */
  async thankPicked(
    g: Address,
    handId: bigint,
    shakes: readonly SignedShake[],
    give: SignedGive,
    cardsHash: Hex,
    pickSig: Hex,
  ): Promise<Hex> {
    const w = forCore(shakes, give);
    const { request } = await this.client.simulateContract({
      account: this.jid,
      address: g,
      abi: GUARD_ABI,
      functionName: "thankPicked",
      args: [handId, w.signedShakes, w.signedGive, cardsHash, pickSig],
    });
    return this.wallet.writeContract(request);
  }

  /** J_id relays K's Award after the deadline. */
  async award(
    g: Address,
    handId: bigint,
    shakes: readonly SignedShake[],
    give: SignedGive,
    cardsHash: Hex,
    awardSig: Hex,
  ): Promise<Hex> {
    const w = forCore(shakes, give);
    const { request } = await this.client.simulateContract({
      account: this.jid,
      address: g,
      abi: GUARD_ABI,
      functionName: "award",
      args: [handId, w.signedShakes, w.signedGive, cardsHash, awardSig],
    });
    return this.wallet.writeContract(request);
  }

  async wait(hash: Hex): Promise<boolean> {
    const r = await this.client.waitForTransactionReceipt({ hash, timeout: 60_000 });
    return r.status === "success";
  }
}
