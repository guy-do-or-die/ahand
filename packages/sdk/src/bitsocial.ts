import { ed25519 } from "@noble/curves/ed25519";
import { hexToBytes, stringToBytes, type Hex } from "viem";

/**
 * A Hand's post in a Bitsocial community (pkc-js protocol 1.0.0), signed by the raiser's own key
 * for that Hand (`postSecretOf` in keys.ts), so the raiser is the post's author and a community's
 * node only checks the post against Core and passes it on.
 *
 * pkc-js signs a publication as ed25519 over the CBOR of its signed fields, maps written with their
 * keys sorted by length and then byte by byte (cborg's default, as RFC 7049 §3.9 asks). The signature
 * names the fields it covers; the author's address is the libp2p peer id of the key, which pkc-js
 * derives from `signature.publicKey`. This module writes that CBOR itself (strings, whole numbers,
 * booleans, maps and lists are all a post carries), so the app needs no CBOR library; a test holds
 * its bytes and signature to the ones pkc-js accepted on 2026-12-18.
 */

/** The pkc-js protocol version a post is written for. */
export const BITSOCIAL_PROTOCOL_VERSION = "1.0.0";

/** A value a post's signed fields may hold. */
export type CborValue =
  | string
  | number
  | boolean
  | null
  | readonly CborValue[]
  | { readonly [key: string]: CborValue | undefined };

/** What the raiser's post says: the Hand's own words and its link. */
export interface HandPost {
  /** The community's public key (its `12D3KooW…` address). */
  communityPublicKey: string;
  /** The community's name (`ahand.bso`), when it has one: a node refuses a post to a named community that is not signed with its name. */
  communityName?: string;
  title: string;
  content: string;
  /** The Hand's address to open: its open short link (`<site>/<open key>`). */
  link: string;
  /** Unix seconds; now when absent. */
  timestamp?: number;
  /** Extra author fields, such as a BSIP-22 wallet proof under `wallets`. */
  author?: { readonly [key: string]: CborValue | undefined };
}

/** A post signed for a community: what a node's relay route takes as it is. */
export interface SignedHandPost {
  communityPublicKey: string;
  communityName?: string;
  protocolVersion: string;
  timestamp: number;
  title: string;
  content?: string;
  link: string;
  author?: HandPost["author"];
  signature: {
    signature: string;
    publicKey: string;
    type: "ed25519";
    signedPropertyNames: string[];
  };
}

function head(major: number, value: number): Uint8Array {
  if (!Number.isSafeInteger(value) || value < 0)
    throw new Error("a CBOR length or number is a whole number from 0");
  if (value < 24) return Uint8Array.of((major << 5) | value);
  if (value < 0x100) return Uint8Array.of((major << 5) | 24, value);
  if (value < 0x10000)
    return Uint8Array.of((major << 5) | 25, value >> 8, value & 0xff);
  if (value < 0x1_0000_0000)
    return Uint8Array.of(
      (major << 5) | 26,
      value >>> 24,
      (value >> 16) & 0xff,
      (value >> 8) & 0xff,
      value & 0xff,
    );
  const high = Math.floor(value / 0x1_0000_0000);
  const low = value >>> 0;
  return Uint8Array.of(
    (major << 5) | 27,
    high >>> 24,
    (high >> 16) & 0xff,
    (high >> 8) & 0xff,
    high & 0xff,
    low >>> 24,
    (low >> 16) & 0xff,
    (low >> 8) & 0xff,
    low & 0xff,
  );
}

function joined(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

function compareKeys(a: Uint8Array, b: Uint8Array): number {
  if (a.length !== b.length) return a.length - b.length;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i]! - b[i]!;
  return 0;
}

/** Deterministic CBOR as pkc-js (cborg) writes it: map keys by length, then byte by byte; undefined fields left out. */
export function cborOf(value: CborValue): Uint8Array {
  if (value === null) return Uint8Array.of(0xf6);
  if (value === true) return Uint8Array.of(0xf5);
  if (value === false) return Uint8Array.of(0xf4);
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value))
      throw new Error("a post carries whole numbers only");
    return value >= 0 ? head(0, value) : head(1, -1 - value);
  }
  if (typeof value === "string") {
    const bytes = stringToBytes(value);
    return joined([head(3, bytes.length), bytes]);
  }
  if (Array.isArray(value))
    return joined([
      head(4, value.length),
      ...value.map((item) => cborOf(item)),
    ]);
  const entries = Object.entries(
    value as { [key: string]: CborValue | undefined },
  )
    .filter((entry): entry is [string, CborValue] => entry[1] !== undefined)
    .map(([key, item]) => ({ key: cborOf(key), item: cborOf(item) }))
    .sort((a, b) => compareKeys(a.key, b.key));
  return joined([
    head(5, entries.length),
    ...entries.flatMap(({ key, item }) => [key, item]),
  ]);
}

function base64(bytes: Uint8Array): string {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text);
}

const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** The author address pkc-js shows for an ed25519 public key: the libp2p peer id (base58btc of the identity multihash of its protobuf). */
export function bitsocialAddressOf(publicKey: Uint8Array): string {
  if (publicKey.length !== 32)
    throw new Error("an ed25519 public key is 32 bytes");
  const bytes = joined([
    Uint8Array.of(0x00, 0x24, 0x08, 0x01, 0x12, 0x20),
    publicKey,
  ]);
  let n = 0n;
  for (const byte of bytes) n = (n << 8n) | BigInt(byte);
  let out = "";
  while (n > 0n) {
    out = BASE58[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const byte of bytes) {
    if (byte !== 0) break;
    out = "1" + out;
  }
  return out;
}

/** The post key's public half and its author address, from a post secret. */
export function bitsocialAuthorOf(secret: Hex): {
  publicKey: Uint8Array;
  address: string;
} {
  const publicKey = ed25519.getPublicKey(hexToBytes(secret));
  return { publicKey, address: bitsocialAddressOf(publicKey) };
}

/** BSIP-22: the text a wallet signs (EIP-191) to say "this author key is mine". */
export function bitsocialWalletProofText(
  authorAddress: string,
  wallet: string,
  timestamp: number,
): string {
  return JSON.stringify({
    domainSeparator: "bitsocial-author-wallet",
    authorPublicKey: authorAddress,
    walletAddress: wallet.toLowerCase(),
    timestamp,
  });
}

/** Signs a Hand's post with its post secret (`postSecretOf`): the publication a community's node passes on as it is. */
export function signHandPost(secret: Hex, post: HandPost): SignedHandPost {
  const fields = {
    communityPublicKey: post.communityPublicKey,
    ...(post.communityName ? { communityName: post.communityName } : {}),
    protocolVersion: BITSOCIAL_PROTOCOL_VERSION,
    timestamp: post.timestamp ?? Math.floor(Date.now() / 1000),
    title: post.title,
    // A Hand without details has none: pkc-js leaves out what a post does not carry.
    ...(post.content ? { content: post.content } : {}),
    link: post.link,
    ...(post.author ? { author: post.author } : {}),
  };
  const key = hexToBytes(secret);
  if (key.length !== 32) throw new Error("a post secret is 32 bytes");
  const signature = ed25519.sign(cborOf(fields), key);
  return {
    ...fields,
    signature: {
      signature: base64(signature),
      publicKey: base64(ed25519.getPublicKey(key)),
      type: "ed25519",
      signedPropertyNames: Object.keys(fields),
    },
  };
}
