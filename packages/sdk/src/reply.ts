import { hashTypedData, hexToBigInt, recoverAddress, serializeSignature, type Address, type Hex } from "viem";
import { privateKeyToAddress, sign } from "viem/accounts";

import { HALF_ORDER } from "./verify.js";

/**
 * A signed reply: the raiser's quiet signature, by the Hand's reply key, that it replied to one
 * giver on one Hand while the reward stood at one amount. The giver keeps it; Signals takes it
 * when that giver downs a Hand that was closed past it.
 *
 *   domain  { name: "aHand", version: "signals", chainId, verifyingContract: Signals }
 *   type    Reply(uint256 handId,address giver,uint256 reward,bytes32 dataHash)
 *   key     the Hand's reply key (keys.ts `replySecretOf`); its address stands in the root list
 *           of the Hand's description as `reply.a1` (describe.ts)
 *   check   the signature recovers to that address
 *
 * `giver` is the signer of the Give the conversation began with; `reward` the Hand's reward in
 * Core at the moment of the reply; `dataHash` the Hand's dataHash in Core, so a signed reply cannot be
 * carried to another Hand with other data that took the same number after a reorg.
 *
 * Everything about the signed reply's form is here and nowhere else: what is signed (`replyTypedData`),
 * how (`signReply`) and how it is checked (`checkReply`). The form is not frozen: a change of the
 * contract's form is a change of this file and its tests.
 *
 * The reply key signs nothing else. Its nonce is RFC 6979's (viem's `sign`, with no added entropy):
 * the same secret and fields always give the same signed reply.
 */

/** The EIP-712 type the reply key signs. */
export const REPLY_TYPES = {
  Reply: [
    { name: "handId", type: "uint256" },
    { name: "giver", type: "address" },
    { name: "reward", type: "uint256" },
    { name: "dataHash", type: "bytes32" },
  ],
} as const;

/** Signals' EIP-712 name and version. */
export const SIGNALS_DOMAIN = { name: "aHand", version: "signals" } as const;

/** What a signed reply is about, beside the key that signs it. */
export interface ReplyFields {
  /** The chain Signals is on. */
  chainId: number;
  /** Signals' address: the domain's verifying contract. */
  signals: Address;
  handId: bigint;
  /** The signer of the giver's Give. */
  giver: Address;
  /** The Hand's reward in Core at the moment of the reply, in the token's smallest unit. */
  reward: bigint;
  /** The Hand's dataHash in Core. */
  dataHash: Hex;
}

/** What the reply key signs. */
export function replyTypedData(fields: ReplyFields) {
  return {
    // Addresses in lower case: they are bytes here, and a checksum's mixed case is not checked twice.
    domain: { ...SIGNALS_DOMAIN, chainId: fields.chainId, verifyingContract: fields.signals.toLowerCase() as Address },
    types: REPLY_TYPES,
    primaryType: "Reply" as const,
    message: { handId: fields.handId, giver: fields.giver.toLowerCase() as Address, reward: fields.reward, dataHash: fields.dataHash },
  };
}

/** The address a reply secret signs as: what the Hand's description names under `reply.a1`. */
export function replyAddressOf(replySecret: Hex): Address {
  return privateKeyToAddress(replySecret);
}

/**
 * The reply key's signature: 65 bytes, r ‖ s ‖ v, s in the curve's lower half and v 27 or 28, the
 * one form OpenZeppelin's ECDSA takes. No wallet is asked; the secret is the one the page holds.
 */
export async function signReply(replySecret: Hex, fields: ReplyFields): Promise<Hex> {
  return serializeSignature(await sign({ hash: hashTypedData(replyTypedData(fields)), privateKey: replySecret }));
}

/**
 * Whether `signature` is the signature of the reply key at `reply` (the address the Hand's
 * description names) for exactly these fields, checked as Signals checks it: 65 bytes with a low
 * s and v 27 or 28 that recover to that address. Never throws.
 */
export async function checkReply(reply: Address, fields: ReplyFields, signature: Hex): Promise<boolean> {
  try {
    if (!/^0x[0-9a-fA-F]{40}$/.test(reply) || !/^0x[0-9a-fA-F]{130}$/.test(signature)) return false;
    const s = hexToBigInt(`0x${signature.slice(66, 130)}`);
    const v = Number.parseInt(signature.slice(130), 16);
    if (s === 0n || s > HALF_ORDER || (v !== 27 && v !== 28)) return false;
    const recovered = await recoverAddress({ hash: hashTypedData(replyTypedData(fields)), signature });
    return recovered.toLowerCase() === reply.toLowerCase();
  } catch {
    return false;
  }
}
