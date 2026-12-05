import { packetToBytes } from "viem/ens";
import { createPublicClient, decodeFunctionResult, encodeFunctionData, toHex, getAddress, http, isAddress, keccak256, namehash, stringToBytes, zeroAddress, type Address, type Hex, type PublicClient } from "viem";
import { sepolia } from "viem/chains";

import { coinTypeOf, AGENT_RECORD, AHAND_NAME, AHAND_RECORD, HAND_RECORD, MOD_NAME, MOD_RECORD } from "./guard-names.js";

/**
 * The names of Hands with a mod on ENS (ENSv2, Ethereum Sepolia), read at run time.
 *
 *   ahand.eth                 addr(coin of the Hand's chain) = Core, text ahand.token
 *   mod.ahand.eth           addr(60) = J_id, agent-endpoint[web], ahand.guards, ahand.spawner,
 *                             ahand.instance (a hint), ahand.compose, ahand.demo
 *   h<chain>-<core8>-<id>.mod.ahand.eth   one name per guarded Hand, made by the spawner (its labelOf): addr(60) = K,
 *                             ahand.guard, ahand.inbox, ahand.rule, agent-endpoint[web]
 *
 * Names are read through viem's Universal Resolver. A name the registry does not hold still
 * resolves through the UR to its parent's records (checked on Sepolia: a missing h-name walks up
 * to ahand.eth), so a Hand's name is never trusted from the UR alone: its resolver is read from
 * the mod registry and must be the one the spawner made for that Hand (`readHandName`).
 *
 * Two RPCs: the second is asked only when the first fails. Both failing is a failure, never a
 * default.
 */

/** Public Sepolia RPCs with CORS `*` (checked 2026-12-05): the first, and the one asked when it fails. */
export const SEPOLIA_RPCS = ["https://ethereum-sepolia-rpc.publicnode.com", "https://sepolia.gateway.tenderly.co"] as const;

/** ENSv2 on Sepolia: the .eth registry (checked with cast on 2026-12-05). */
export const ETH_REGISTRY: Address = "0xD4eBcbBdF463C9c45784603Db0dDD499BC44A8B4";

/** The text keys this build reads (guard-names.ts), by what they hold. */
const ENS_KEY = {
  token: AHAND_RECORD.token,
  instance: MOD_RECORD.instance,
  demo: MOD_RECORD.demo,
  endpoint: AGENT_RECORD.web,
  guards: MOD_RECORD.guards,
  spawner: MOD_RECORD.spawner,
  compose: MOD_RECORD.compose,
  guard: HAND_RECORD.guard,
  inbox: HAND_RECORD.inbox,
  rule: HAND_RECORD.rule,
  hand: HAND_RECORD.hand,
} as const;


export const REGISTRY_ABI = [
  { type: "function", name: "getSubregistry", stateMutability: "view", inputs: [{ name: "label", type: "string" }], outputs: [{ type: "address" }] },
  { type: "function", name: "getResolver", stateMutability: "view", inputs: [{ name: "label", type: "string" }], outputs: [{ type: "address" }] },
  { type: "function", name: "getExpiry", stateMutability: "view", inputs: [{ name: "anyId", type: "uint256" }], outputs: [{ type: "uint64" }] },
] as const;

export const SPAWNER_ABI = [
  { type: "function", name: "resolverOf", stateMutability: "view", inputs: [{ name: "handId", type: "uint256" }], outputs: [{ type: "address" }] },
  { type: "function", name: "labelOf", stateMutability: "view", inputs: [{ name: "handId", type: "uint256" }], outputs: [{ type: "string" }] },
  { type: "function", name: "CORE", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
] as const;

const UR_ABI = [
  {
    type: "function",
    name: "findResolver",
    stateMutability: "view",
    inputs: [{ name: "name", type: "bytes" }],
    outputs: [{ type: "address" }, { type: "bytes32" }, { type: "uint256" }],
  },
] as const;

/** viem's Universal Resolver on Sepolia. */
export const UNIVERSAL_RESOLVER: Address = sepolia.contracts.ensUniversalResolver.address;

const RESOLVER_ABI = [
  { type: "function", name: "resolve", stateMutability: "view", inputs: [{ name: "name", type: "bytes" }, { name: "data", type: "bytes" }], outputs: [{ type: "bytes" }] },
  { type: "function", name: "addr", stateMutability: "view", inputs: [{ name: "node", type: "bytes32" }, { name: "coinType", type: "uint256" }], outputs: [{ type: "bytes" }] },
  { type: "function", name: "text", stateMutability: "view", inputs: [{ name: "node", type: "bytes32" }, { name: "key", type: "string" }], outputs: [{ type: "string" }] },
] as const;

/** The first address in a record's text: `eip155:<chain>:0x…` or a bare `0x…`. */
export function addressIn(text: string | null | undefined): Address | undefined {
  const found = text?.match(/0x[0-9a-fA-F]{40}(?![0-9a-fA-F])/);
  return found && isAddress(found[0]) ? getAddress(found[0]) : undefined;
}

/** The chain id of a CAIP-10 record (`eip155:<chain>:0x…`), if it names one. */
export function chainIn(text: string | null | undefined): number | undefined {
  const found = text?.match(/^eip155:(\d+):/);
  return found ? Number(found[1]) : undefined;
}

/**
 * A client per RPC; `read` asks the first and, when it throws, the second. What the second
 * answered is said, so a check can show which RPC its block came from.
 */
export interface Sepolia {
  read<T>(ask: (client: PublicClient) => Promise<T>): Promise<T>;
  /** The RPCs in order. */
  readonly rpcs: readonly string[];
}

export function sepoliaReader(rpcs: readonly string[] = SEPOLIA_RPCS, clients?: readonly PublicClient[]): Sepolia {
  const made = clients ?? rpcs.map((url) => createPublicClient({ chain: sepolia, transport: http(url, { timeout: 10_000, retryCount: 0 }) }) as PublicClient);
  if (made.length === 0) throw new Error("no Sepolia RPC");
  return {
    rpcs,
    async read(ask) {
      let last: unknown;
      for (const client of made) {
        try {
          return await ask(client);
        } catch (error) {
          last = error;
        }
      }
      throw last;
    },
  };
}

/** What mod.ahand.eth and ahand.eth say, at one Sepolia block; or the same values as the build pins them (`pinnedEns`). */
export interface ModRecords {
  /** The Sepolia block the records were read at. Absent when they were not read from ENS (pinned). */
  block?: bigint;
  /** ahand.eth's address for the Hand's chain: Core. */
  core?: Address;
  /** ahand.eth's `ahand.token`: the reward token (CAIP-10). */
  token?: Address;
  /** mod.ahand.eth `addr(60)`: J_id. */
  jId?: Address;
  /** `agent-endpoint[web]`: the mod's URL. */
  endpoint?: string;
  /** `ahand.guards`: the guard factory (CAIP-10). */
  factory?: Address;
  factoryChain?: number;
  spawner?: Address;
  instance?: string;
  compose?: string;
  demo?: string;
}

/** Records under a name, through the Universal Resolver. A record that is not set reads as undefined; one that cannot be read throws. */
async function recordsOf(client: PublicClient, name: string, coinType: bigint | undefined, keys: readonly string[]) {
  const [address, ...texts] = await Promise.all([
    // An unset record reads as null; a failed read throws, so the second RPC is asked and two failures are a failure.
    coinType === undefined ? Promise.resolve(null) : client.getEnsAddress({ name, coinType, strict: false }),
    ...keys.map((key) => client.getEnsText({ name, key, strict: false })),
  ]);
  return { address: address ?? undefined, texts: Object.fromEntries(keys.map((key, i) => [key, texts[i] ?? undefined])) as Record<string, string | undefined> };
}

/** Reads ahand.eth and mod.ahand.eth for a Hand on `chainId`, at the latest block of one RPC. */
export async function readModRecords(sepolia: Sepolia, chainId: number): Promise<ModRecords> {
  return sepolia.read(async (client) => {
    const block = await client.getBlockNumber();
    const root = await recordsOf(client, AHAND_NAME, coinTypeOf(chainId), [ENS_KEY.token]);
    const modKeys = [ENS_KEY.endpoint, ENS_KEY.guards, ENS_KEY.spawner, ENS_KEY.instance, ENS_KEY.compose, ENS_KEY.demo] as const;
    const out: ModRecords = { block };
    // A name that is not there resolves to its parent's records: mod.ahand.eth must have its own resolver.
    const [, , offset] = await client.readContract({ address: UNIVERSAL_RESOLVER, abi: UR_ABI, functionName: "findResolver", args: [toHex(packetToBytes(MOD_NAME))] });
    const mod = offset === 0n ? await recordsOf(client, MOD_NAME, 60n, modKeys) : { address: undefined, texts: {} as Record<string, string | undefined> };
    const set = <K extends keyof ModRecords>(key: K, value: ModRecords[K] | undefined) => {
      if (value !== undefined) out[key] = value;
    };
    set("core", root.address && isAddress(root.address) ? getAddress(root.address) : undefined);
    set("token", addressIn(root.texts[ENS_KEY.token]));
    set("jId", mod.address && isAddress(mod.address) ? getAddress(mod.address) : undefined);
    set("endpoint", mod.texts[ENS_KEY.endpoint]);
    set("factory", addressIn(mod.texts[ENS_KEY.guards]));
    set("factoryChain", chainIn(mod.texts[ENS_KEY.guards]));
    set("spawner", addressIn(mod.texts[ENS_KEY.spawner]));
    set("instance", mod.texts[ENS_KEY.instance]);
    set("compose", mod.texts[ENS_KEY.compose]);
    set("demo", mod.texts[ENS_KEY.demo]);
    return out;
  });
}

/** A Hand's own name, read from the registry and its own resolver, never walked up to a parent. */
export interface HandNameRecords {
  name: string;
  block: bigint;
  /** The spawner's resolver for the Hand; zero while the Hand has no name yet. */
  spawned: Address;
  /** The Core the spawner names Hands of (its immutable CORE). */
  spawnerCore: Address;
  /** The mod registry, as ahand.eth's registry names it. */
  modRegistry: Address;
  /** The resolver the mod registry gives the label. */
  resolver: Address;
  /** The name's expiry in the registry, unix seconds. */
  expiry: number;
  k?: Address;
  guard?: Address;
  inbox?: string;
  rule?: string;
  /** `ahand.hand`: eip155:<chain>:<core>/<id>. */
  hand?: string;
  /** `ahand.compose`: C, the compose of the mod that serves the Hand. */
  compose?: string;
  endpoint?: string;
}

/**
 * Reads h<chain>-<id>.mod.ahand.eth. `undefined` when the spawner made no resolver for the Hand
 * yet (no name); otherwise every record of the name, read directly from the resolver the mod
 * registry holds for the label (the UR would walk up to mod.ahand.eth if the name were gone).
 */
export async function readHandName(sepolia: Sepolia, spawner: Address, chainId: number, handId: bigint): Promise<HandNameRecords | undefined> {
  void chainId;
  return sepolia.read(async (client) => {
    const block = await client.getBlockNumber();
    const at = { blockNumber: block };
    const spawned = await client.readContract({ address: spawner, abi: SPAWNER_ABI, functionName: "resolverOf", args: [handId], ...at });
    if (spawned === zeroAddress) return undefined;
    // The label is the spawner's (h<chain>-<core's first 4 bytes>-<id>): the one place it is made.
    const [label, spawnerCore] = await Promise.all([
      client.readContract({ address: spawner, abi: SPAWNER_ABI, functionName: "labelOf", args: [handId], ...at }),
      client.readContract({ address: spawner, abi: SPAWNER_ABI, functionName: "CORE", ...at }),
    ]);
    const name = `${label}.${MOD_NAME}`;
    const ahandRegistry = await client.readContract({ address: ETH_REGISTRY, abi: REGISTRY_ABI, functionName: "getSubregistry", args: ["ahand"], ...at });
    const modRegistry = await client.readContract({ address: ahandRegistry, abi: REGISTRY_ABI, functionName: "getSubregistry", args: [MOD_NAME.split(".")[0]], ...at });
    if (modRegistry === zeroAddress) return { name, block, spawned, spawnerCore, modRegistry, resolver: zeroAddress, expiry: 0 };
    const [resolver, expiry] = await Promise.all([
      client.readContract({ address: modRegistry, abi: REGISTRY_ABI, functionName: "getResolver", args: [label], ...at }),
      client.readContract({ address: modRegistry, abi: REGISTRY_ABI, functionName: "getExpiry", args: [BigInt(keccak256(stringToBytes(label)))], ...at }),
    ]);
    const out: HandNameRecords = { name, block, spawned, spawnerCore, modRegistry, resolver, expiry: Number(expiry) };
    if (resolver === zeroAddress) return out;
    // ENSv2's PermissionedResolver answers only resolve(name, data): no direct addr() or text().
    // A record that is not set comes back empty; a read that reverts throws.
    const node = namehash(name);
    const dnsName = toHex(packetToBytes(name));
    const ask = async <F extends "addr" | "text">(functionName: F, args: F extends "addr" ? readonly [Hex, bigint] : readonly [Hex, string]) => {
      const data = encodeFunctionData({ abi: RESOLVER_ABI, functionName, args } as never);
      const answer = await client.readContract({ address: resolver, abi: RESOLVER_ABI, functionName: "resolve", args: [dnsName, data], ...at });
      return decodeFunctionResult({ abi: RESOLVER_ABI, functionName, data: answer } as never) as F extends "addr" ? Hex : string;
    };
    const text = (key: string) => ask("text", [node, key] as const);
    const [addr, guard, inbox, rule, endpoint, hand, compose] = await Promise.all([
      ask("addr", [node, 60n] as const),
      text(ENS_KEY.guard),
      text(ENS_KEY.inbox),
      text(ENS_KEY.rule),
      text(ENS_KEY.endpoint),
      text(ENS_KEY.hand),
      text(HAND_RECORD.compose),
    ]);
    if (addr.length === 42) out.k = getAddress(addr);
    if (addressIn(guard)) out.guard = addressIn(guard) as Address;
    if (inbox) out.inbox = inbox;
    if (rule) out.rule = rule;
    if (endpoint) out.endpoint = endpoint;
    if (hand) out.hand = hand;
    if (compose) out.compose = compose;
    return out;
  });
}

/**
 * Where a guarded Hand's check takes the mod's records from:
 *
 *   sepolia  ENS, read at run time from Sepolia.
 *   pinned   the build's own configuration (`pinnedEns`), on any chain; nothing is read from ENS.
 *   fixture  a stand's own addresses, on a stand only (a stand's Core lives on a local chain no
 *            ENS name points at).
 */
export interface GuardEns {
  source: "sepolia" | "fixture" | "pinned";
  mod(chainId: number): Promise<ModRecords>;
  /** The Hand's name, or undefined while it has none. Pinned records have no names. */
  handName(spawner: Address, chainId: number, handId: bigint): Promise<HandNameRecords | undefined>;
}

export function sepoliaEns(sepolia: Sepolia = sepoliaReader()): GuardEns {
  return {
    source: "sepolia",
    mod: (chainId) => readModRecords(sepolia, chainId),
    handName: (spawner, chainId, handId) => readHandName(sepolia, spawner, chainId, handId),
  };
}

/** A stand's records, fixed. A Hand there has no name: line 6 waits, as before the spawner. */
export function fixtureEns(records: Omit<ModRecords, "block">): GuardEns {
  return {
    source: "fixture",
    mod: async () => ({ block: 0n, ...records }),
    handName: async () => undefined,
  };
}

/**
 * The mod's records fixed by the caller from the build's own configuration: Core, the reward
 * token, J_id, the mod's endpoint, the guard factory and the chain it stands on (`factoryChain`).
 * No Sepolia block, no spawner, and no Hand name is ever read.
 *
 * What this trusts: the build. Whoever ships it chooses these values, as they already choose the
 * image a quote must measure to (quote.ts `QUOTE_PINS`). The check still holds each value against
 * the chain and the quote: the guard is the pinned factory's clone, the Hand's Core and token are
 * the pinned ones, the quoted compose carries the pinned Core, factory and token, and the quote's
 * J_id is the pinned one.
 *
 * What is lost against ENS. Under a name the records are public: any wallet or agent reads them
 * without this build, and the name's owner, a third party to the build, can change or withdraw
 * them at once. Pinned, nobody outside the build can read them from a name, and no third party
 * can change or stop them: they change only with a new build.
 */
export function pinnedEns(records: Omit<ModRecords, "block">): GuardEns {
  // A spawner belongs to the ENS tree: pinned records carry none, whatever the caller passed.
  const { spawner: _spawner, ...pinned } = records;
  return {
    source: "pinned",
    mod: async () => ({ ...pinned }),
    handName: async () => undefined,
  };
}
