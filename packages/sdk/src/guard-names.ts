import type { Address, Hex } from "viem";

import type { Eip712Domain } from "./types.js";

/**
 * The names a guarded Hand (a Hand with a mod) is found and checked by: its ENS tree on Ethereum
 * Sepolia (ENSv2), the record keys in it, the statements in the Hand's dataHash, and the EIP-712
 * types of the guard on the Hands' chain. Constants and types only.
 *
 * The Hands live on HANDS_CHAIN_ID (Base Sepolia: Core, the guards, USDC); the names live on
 * ENS_CHAIN_ID (Ethereum Sepolia). Two chains: a guard on Base cannot read a name on Ethereum, so
 * the per-Hand names are off. A build that pins the mod's records (ens.ts `pinnedEns`) reads
 * nothing of the tree below; the tree's readers stay for a build that reads ENS. Every name and
 * check takes the Hands' chain as a parameter; <chain> below is that chain's id.
 *
 * ENS tree (Ethereum Sepolia):
 *
 *   ahand.eth
 *     addr(coinTypeOf(<chain>)) = Core               text ahand.token = eip155:<chain>:<USDC>
 *   └─ mod.ahand.eth
 *        addr(60) = J_id (the mod's gas key)
 *        text ahand.instance        K=…;N=…;boot=…;sig=…  (written by J_id at each start; a hint)
 *        text ahand.demo            eip155:<chain>:<core>/<id> (written by J_id)
 *        text agent-endpoint[web]   the mod's base URL (ENSIP-26)
 *        text agent-context         a short text for other agents (ENSIP-26)
 *        text ahand.guards          eip155:<chain>:<guard factory>
 *        text ahand.spawner         <AHandSpawner address>
 *        text ahand.compose         <hash>[,<hash>] (written once at the freeze)
 *        text agent-registration[<ERC-7930 registry>][<agentId>] = "1"   (ENSIP-25 / ERC-8004)
 *      └─ h<chain>-<core8>-<id>.mod.ahand.eth   one per guarded Hand, spawned by the AHandSpawner
 *           addr(60) = K
 *           text ahand.hand             eip155:<chain>:<core>/<id>
 *           text ahand.guard            G
 *           text ahand.inbox            N
 *           text ahand.rule             ruleHash
 *           text ahand.compose          C
 *           text agent-endpoint[web]    <mod URL>/v1/hands/<chain>/<id>
 *           text agent-context          a short text
 *
 * Where the tree is read, once a Hand's name exists its status is read only through that name.
 */

// ---------------------------------------------------------------------------------------------
// Chains and names
// ---------------------------------------------------------------------------------------------

/** Ethereum Sepolia, where the names live. */
export const ENS_CHAIN_ID = 11155111;

/** The root name. Pinned in code: an asker naming another mod is refused (A3). */
export const AHAND_NAME = "ahand.eth";
/** The mod's name. Pinned in code, the only mod a helper seals to. */
export const MOD_NAME = "mod.ahand.eth";

/** The chain the Hands live on: Core, the guards and USDC. Base Sepolia. */
export const HANDS_CHAIN_ID = 84532;

/** ENSIP-11: an EVM chain's coin type for `addr(name, coinType)`, 0x80000000 | chainId; Ethereum mainnet's is 60 (ENSIP-9). */
export function coinTypeOf(chainId: number): bigint {
  return chainId === 1 ? 60n : BigInt((0x80000000 | chainId) >>> 0);
}

/** `addr(HANDS_COIN_TYPE)` of ahand.eth is the Core: 0x80000000 | 84532 = 2147568180. */
export const HANDS_COIN_TYPE = coinTypeOf(HANDS_CHAIN_ID);
/** ENSIP-9 coin type of Ethereum: `addr(60)`. */
export const ETH_COIN_TYPE = 60;

/** A guarded Hand's label: `h<chainId>-<core8>-<handId>`, core8 = the first 4 bytes of its Core in lowercase hex, as the AHandSpawner's `labelOf` writes it. */
export type HandLabel = `h${number}-${string}-${string}`;
/** A guarded Hand's full name: `h<chainId>-<core8>-<handId>.mod.ahand.eth`. */
export type HandName = `${HandLabel}.${typeof MOD_NAME}`;

/** The label of the name of Hand `handId` of `core` on chain `chainId`; the spawner's `labelOf` stays the source. */
export function handLabel(chainId: number, core: string, handId: bigint | string): HandLabel {
  return `h${chainId}-${core.slice(2, 10).toLowerCase()}-${handId.toString()}`;
}

/** The full name of Hand `handId` of `core` on chain `chainId`. */
export function handName(chainId: number, core: string, handId: bigint | string): HandName {
  return `${handLabel(chainId, core, handId)}.${MOD_NAME}`;
}

/** The longest life a Hand's name gets: the spawner refuses an expiry past now + 180 days. */
export const HAND_NAME_MAX_LIFE_SECONDS = 180 * 24 * 60 * 60;

// ---------------------------------------------------------------------------------------------
// Record keys
// ---------------------------------------------------------------------------------------------

/** Text record keys on ahand.eth. */
export const AHAND_RECORD = {
  /** `eip155:<chainId>:<token>`: the reward token (USDC) the CLI and page raise in. */
  token: "ahand.token",
} as const;

/** ENSIP-26 agent records. */
export const AGENT_RECORD = {
  context: "agent-context",
  web: "agent-endpoint[web]",
  mcp: "agent-endpoint[mcp]",
  a2a: "agent-endpoint[a2a]",
} as const;

/** Text record keys on mod.ahand.eth (besides AGENT_RECORD). */
export const MOD_RECORD = {
  /** `K=<address>;N=<0x x-only>;boot=<block of the mod's chain>;sig=<0x 65 bytes>`: the restart log, a hint only. J_id may write it. */
  instance: "ahand.instance",
  /** `eip155:<chain>:<core>/<id>`: the live demo Hand. J_id may write it. */
  demo: "ahand.demo",
  /** `eip155:<chain>:<factory>`: the guard factory; must equal the literal in the quoted compose. */
  guards: "ahand.guards",
  /** The AHandSpawner's address on Sepolia. */
  spawner: "ahand.spawner",
  /** `<hash>[,<hash>]`: the allowed compose hashes, intersected with the SDK's pin. */
  compose: "ahand.compose",
} as const;

/** Text record keys on a Hand's name h<chain>-<id>.mod.ahand.eth (besides AGENT_RECORD). */
export const HAND_RECORD = {
  /** `eip155:<chainId>:<core>/<id>`. */
  hand: "ahand.hand",
  /** G, the guard that raised it. */
  guard: "ahand.guard",
  /** N, x-only, 0x hex. */
  inbox: "ahand.inbox",
  /** ruleHash. */
  rule: "ahand.rule",
  /** C, the compose hash of the mod that serves the Hand. */
  compose: "ahand.compose",
} as const;

/** The keys J_id has a setter role for, on any node of the mod resolver. */
export const MOD_ID_WRITES = [MOD_RECORD.instance, MOD_RECORD.demo] as const;

/** ERC-8004 IdentityRegistry on Ethereum Sepolia (`getVersion()` = "2.0.0"). */
export const ERC8004_IDENTITY_REGISTRY: Address = "0x8004A818BFB912233c491871b3d84c89A494BD9e";

/**
 * That registry as an ERC-7930 interoperable address, as ENSIP-25 writes it in a key:
 * version 0001, chain type 0000 (eip155), chain reference length 03, aa36a7 (11155111),
 * address length 14, the address.
 */
export const ERC8004_IDENTITY_REGISTRY_7930: Hex = "0x0001000003aa36a7148004a818bfb912233c491871b3d84c89a494bd9e";

/** The ENSIP-25 key on mod.ahand.eth that says agent `agentId` of the registry is this name; its value is "1". */
export type AgentRegistrationKey = `agent-registration[${Hex}][${string}]`;
export function agentRegistrationKey(agentId: bigint | string): AgentRegistrationKey {
  return `agent-registration[${ERC8004_IDENTITY_REGISTRY_7930}][${agentId.toString()}]`;
}

/** ENSv2 EAC role bits (contracts-v2 as deployed on Sepolia); a role's admin bit is the role << 128. */
export const ENS_ROLE = {
  registry: {
    registrar: 1n << 0n,
    unregister: 1n << 12n,
    renew: 1n << 16n,
    setSubregistry: 1n << 20n,
    setResolver: 1n << 24n,
    upgrade: 1n << 124n,
  },
  resolver: {
    setAddress: 1n << 0n,
    setText: 1n << 4n,
  },
  adminShift: 128n,
} as const;

// ---------------------------------------------------------------------------------------------
// Statements in a guarded Hand's dataHash (data.ts, describe.ts)
// ---------------------------------------------------------------------------------------------

/**
 * The statements a guarded Hand adds to its root list. Every value is 32 bytes:
 *   inbox.n1     N, the mod's x-only Nostr key (as in describe.ts)
 *   mod.k1     K, the mod's EVM key, as a 32-byte word (left-padded, like reply.a1)
 *   reveal.n1    R, the asker's x-only reveal key
 *   guard        G, the guard clone that raised it, as a 32-byte word
 *   mod        textValue("mod.ahand.eth"): the mod's name
 *   rule.hash    ruleHash = keccak256(ruleSalt ‖ the rule's JSON text)
 *   rule.public  textValue(the public rule's JSON text): all the model reads but the hidden values
 *   author       O, the asker's account, as a 32-byte word
 * Hidden values never stand in a description.
 */
export const GUARD_STATEMENT = {
  inbox: "inbox.n1",
  mod: "mod",
  modKey: "mod.k1",
  reveal: "reveal.n1",
  guard: "guard",
  ruleHash: "rule.hash",
  rulePublic: "rule.public",
  author: "author",
} as const;

// ---------------------------------------------------------------------------------------------
// The guard: thresholds, EIP-712, thank tags
// ---------------------------------------------------------------------------------------------

/** AHandGuardFactory's constants: what `G.raise` requires. */
export const GUARD_LIMITS = {
  /** minClaimBps ≥ 8000. */
  floorBps: 8000,
  /** payoutGasK ≥ 250. */
  minGasK: 250,
  /** reward ≥ 1 USDC (6 decimals). */
  minReward: 1_000_000n,
  /** deadline + 6 h ≤ expiry. */
  minAwardWindowSeconds: 6 * 60 * 60,
} as const;

/**
 * The mod's share of a guarded Hand's reward: 1%, in basis points. The raise passes the link on
 * once before it is published, with a Shake from the root key whose payee is the mod's J_id and
 * which keeps this much (`encodeGuardedLive`). Core pays it at the thank like any pass-on margin, so
 * the mod is paid only when the Hand is thanked, by the raiser's Pick or the mod's Award; a Hand
 * that ends without a thank pays it nothing.
 */
export const MOD_SHARE_BPS = 100;

export const GUARD_DOMAIN_NAME = "aHand";
export const GUARD_DOMAIN_VERSION = "guard/1";

/** The EIP-712 domain of guard `guard` on chain `chainId`: ("aHand", "guard/1", chainId, G). */
export function guardDomain(chainId: number, guard: Address): Eip712Domain {
  return { name: GUARD_DOMAIN_NAME, version: GUARD_DOMAIN_VERSION, chainId, verifyingContract: guard };
}

/** The owner's choice of an answer; checked by `G.thankPicked` (EOA or ERC-1271). */
export const PICK_TYPES = {
  Pick: [
    { name: "handId", type: "uint256" },
    { name: "giveHash", type: "bytes32" },
    { name: "cardsHash", type: "bytes32" },
  ],
} as const;

/** K's award of the earliest pass after the deadline; checked by `G.award` (needs autoAward). */
export const AWARD_TYPES = {
  Award: [
    { name: "handId", type: "uint256" },
    { name: "giveHash", type: "bytes32" },
    { name: "cardsHash", type: "bytes32" },
  ],
} as const;

/** K's receipt of arrival to the helper; off chain, never checked by the guard. */
export const HELD_TYPES = {
  Held: [
    { name: "handId", type: "uint256" },
    { name: "giveHash", type: "bytes32" },
    { name: "seq", type: "uint64" },
    { name: "baseBlock", type: "uint64" },
  ],
} as const;

export interface PickMessage {
  handId: bigint;
  giveHash: Hex;
  cardsHash: Hex;
}
export type AwardMessage = PickMessage;
export interface HeldMessage {
  handId: bigint;
  giveHash: Hex;
  seq: bigint;
  baseBlock: bigint;
}

/**
 * The tags of the thank's dataHash: keccak256(abi.encode(string tag, bytes32 cardsHash)), so the
 * chain says whether the owner picked or the mod awarded, and over which cards.
 */
export const THANK_TAG = {
  pick: "ahand.guard/pick",
  award: "ahand.guard/award",
} as const;
