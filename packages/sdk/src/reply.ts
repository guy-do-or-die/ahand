import { concatHex, getAddress, hexToBigInt, hashTypedData, keccak256, numberToHex, recoverAddress, serializeSignature, type Address, type Hex } from "viem";
import { privateKeyToAccount, sign } from "viem/accounts";

import { CURVE_ORDER, HALF_ORDER } from "./verify.js";

/**
 * A reply receipt: the raiser's quiet signature, by the Hand's inbox key, that it replied to one
 * helper on one Hand while the reward stood at one amount. The helper keeps it; Signals takes it
 * when that helper objects to a Hand that was closed past it.
 *
 *   domain  { name: "aHand", version: "signals", chainId, verifyingContract: Signals }
 *   type    Reply(uint256 handId,address helper,uint256 reward)
 *   key     the Hand's inbox key (`inbox.n1`), named by the x of its point alone; the point meant
 *           is the one with the even y, so a secret whose point has an odd y signs negated
 *   check   the signature recovers to the address of that point: the last 20 bytes of
 *           keccak256(x ‖ y), x and y as 32-byte words
 *
 * Everything about the receipt's form is here and nowhere else: what is signed (`replyTypedData`),
 * how (`signReply`) and how it is checked (`checkReply`). A change of the contract's form is a
 * change of this file and its tests.
 *
 * The same inbox secret signs the conversation's Nostr events by BIP-340 Schnorr. The two schemes
 * must never share a nonce, or the secret can be solved for. Schnorr's nonce comes from BIP-340's
 * own tagged hash; this one is RFC 6979's HMAC-DRBG of the secret and this digest (viem's `sign`,
 * which adds no entropy), so the two are drawn apart.
 */

/** The EIP-712 type the inbox key signs. */
export const REPLY_TYPES = {
  Reply: [
    { name: "handId", type: "uint256" },
    { name: "helper", type: "address" },
    { name: "reward", type: "uint256" },
  ],
} as const;

/** Signals' EIP-712 name and version. */
export const SIGNALS_DOMAIN = { name: "aHand", version: "signals" } as const;

/** What a receipt is about, beside the key that signs it. */
export interface ReplyFields {
  /** The chain Signals is on. */
  chainId: number;
  /** Signals' address: the domain's verifying contract. */
  signals: Address;
  handId: bigint;
  /** The signer of the helper's Give. */
  helper: Address;
  /** The Hand's reward in Core at the moment of the reply, in the token's smallest unit. */
  reward: bigint;
}

/** What the inbox key signs. */
export function replyTypedData(fields: ReplyFields) {
  return {
    // Addresses in lower case: they are bytes here, and a checksum's mixed case is not checked twice.
    domain: { ...SIGNALS_DOMAIN, chainId: fields.chainId, verifyingContract: fields.signals.toLowerCase() as Address },
    types: REPLY_TYPES,
    primaryType: "Reply" as const,
    message: { handId: fields.handId, helper: fields.helper.toLowerCase() as Address, reward: fields.reward },
  };
}

/** secp256k1's field. */
const FIELD = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn;
const HEX32 = /^0x[0-9a-fA-F]{64}$/;
const word = (value: bigint) => numberToHex(value, { size: 32 });

function power(base: bigint, exponent: bigint): bigint {
  let result = 1n;
  let b = base % FIELD;
  for (let e = exponent; e > 0n; e >>= 1n) {
    if (e & 1n) result = (result * b) % FIELD;
    b = (b * b) % FIELD;
  }
  return result;
}

/**
 * The point an inbox key names: its x and the even y the curve allows for it, as Signals checks
 * it (x and y under the field's size, y² = x³ + 7, y even); undefined when the x is no point's.
 * The field's prime is 3 mod 4, so the square root is one power.
 */
export function inboxPointOf(x: Hex): { x: bigint; y: bigint } | undefined {
  if (!HEX32.test(x)) return undefined;
  const px = hexToBigInt(x);
  if (px >= FIELD) return undefined;
  const c = (px * px * px + 7n) % FIELD;
  let y = power(c, (FIELD + 1n) / 4n);
  if ((y * y) % FIELD !== c) return undefined;
  if (y & 1n) y = FIELD - y;
  return { x: px, y };
}

/** The address of the point an inbox key names. */
export function inboxAddressOf(x: Hex): Address | undefined {
  const point = inboxPointOf(x);
  if (!point) return undefined;
  return getAddress(`0x${keccak256(concatHex([word(point.x), word(point.y)])).slice(-40)}`);
}

/**
 * The secret that signs for the point with the even y: the inbox secret itself when its own
 * point's y is even, else n − secret, whose point has the same x and the other y.
 */
export function evenSecretOf(secret: Hex): Hex {
  if (!HEX32.test(secret)) throw new Error("an inbox secret is 32 bytes of hex");
  const d = hexToBigInt(secret);
  if (d === 0n || d >= CURVE_ORDER) throw new Error("an inbox secret is between 1 and the curve's order");
  const publicKey = privateKeyToAccount(secret).publicKey; // 0x04 ‖ x ‖ y
  const odd = (hexToBigInt(`0x${publicKey.slice(-64)}`) & 1n) === 1n;
  return odd ? word(CURVE_ORDER - d) : (secret.toLowerCase() as Hex);
}

/**
 * The inbox key's receipt: 65 bytes, r ‖ s ‖ v, s in the curve's lower half and v 27 or 28, the
 * one form OpenZeppelin's ECDSA takes. Deterministic: the same secret and fields give the same
 * bytes (RFC 6979). No wallet is asked; the secret is the one the page already holds.
 */
export async function signReply(inboxSecret: Hex, fields: ReplyFields): Promise<Hex> {
  const signature = await sign({ hash: hashTypedData(replyTypedData(fields)), privateKey: evenSecretOf(inboxSecret) });
  return serializeSignature(signature);
}

/**
 * Whether `signature` is the receipt of the inbox key `inbox` (its x, as the Hand's data names it)
 * for exactly these fields, checked as Signals checks it: a point with the even y, and a
 * signature of 65 bytes with a low s that recovers to that point's address. Never throws.
 */
export async function checkReply(inbox: Hex, fields: ReplyFields, signature: Hex): Promise<boolean> {
  try {
    const expected = inboxAddressOf(inbox);
    if (!expected || !/^0x[0-9a-fA-F]{130}$/.test(signature)) return false;
    const s = hexToBigInt(`0x${signature.slice(66, 130)}`);
    const v = Number.parseInt(signature.slice(130), 16);
    if (s === 0n || s > HALF_ORDER || (v !== 27 && v !== 28)) return false;
    const recovered = await recoverAddress({ hash: hashTypedData(replyTypedData(fields)), signature });
    return recovered.toLowerCase() === expected.toLowerCase();
  } catch {
    return false;
  }
}
