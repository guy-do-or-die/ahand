import { ed25519 } from "@noble/curves/ed25519";
import { schnorr, secp256k1 } from "@noble/curves/secp256k1";
import { bytesToHex, formatUnits, getAddress, hashMessage, hexToBytes, isAddress, sha256, stringToBytes, type Address, type Hex } from "viem";
import { publicKeyToAddress } from "viem/accounts";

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

/** BSIP-22: one entry of `author.wallets`, a wallet's own word that an author key is its. */
export type BitsocialWallet = {
  address: Address;
  /** Unix seconds: the one in the signed text. */
  timestamp: number;
  signature: { signature: Hex; type: "eip191" };
};

/** Who signed a 65-byte EIP-191 signature as the network takes it: v 27 or 28, s in the lower half. */
function signerOfText(text: string, signature: Hex): Address | undefined {
  if (!/^0x[0-9a-fA-F]{130}$/.test(signature)) return undefined;
  const bytes = hexToBytes(signature);
  const v = bytes[64]!;
  if (v !== 27 && v !== 28) return undefined;
  try {
    const compact = secp256k1.Signature.fromCompact(bytes.slice(0, 64));
    if (compact.hasHighS()) return undefined;
    const key = compact.addRecoveryBit(v - 27).recoverPublicKey(hashMessage(text).slice(2));
    return publicKeyToAddress(bytesToHex(key.toRawBytes(false)));
  } catch {
    return undefined;
  }
}

/**
 * The entry a comment carries under `author.wallets.eth`, from the wallet's answer to
 * `bitsocialWalletProofText`. Undefined when the answer is not that account's own key over that
 * text: BSIP-22 knows no contract account, and a node refuses the whole comment over a bad entry.
 */
export function bitsocialWalletOf(authorAddress: string, wallet: Address, timestamp: number, signature: Hex): BitsocialWallet | undefined {
  // Some wallets write the recovery bit as 0 or 1.
  const written = /^0x[0-9a-fA-F]{128}0[01]$/.test(signature) ? (`${signature.slice(0, -2)}${signature.endsWith("0") ? "1b" : "1c"}` as Hex) : signature;
  const signer = signerOfText(bitsocialWalletProofText(authorAddress, wallet, timestamp), written);
  if (signer?.toLowerCase() !== wallet.toLowerCase()) return undefined;
  return { address: getAddress(wallet), timestamp, signature: { signature: written, type: "eip191" } };
}

/** The account that says an author key is its (`author.wallets.eth`), or undefined when none says so or its signature does not hold. */
function walletIn(author: unknown, authorAddress: string): Address | undefined {
  const entry = (author as { wallets?: { eth?: Partial<BitsocialWallet> } } | undefined)?.wallets?.eth;
  if (typeof entry?.address !== "string" || !isAddress(entry.address, { strict: false })) return undefined;
  if (entry.signature?.type !== "eip191" || typeof entry.signature.signature !== "string" || !Number.isSafeInteger(entry.timestamp)) return undefined;
  return bitsocialWalletOf(authorAddress, entry.address, entry.timestamp!, entry.signature.signature)?.address;
}

/** What a post says of its Hand's terms, in one line: a list's own reader sees no card. */
export interface PostTerms {
  /** The reward in the token's smallest units. */
  reward: bigint;
  /** The token's decimals, for a token whose amounts are dollars; absent, the reward is not named. */
  decimals?: number;
  /** When the Hand ends, unix seconds. */
  expiry: number;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function termsLine({ reward, decimals, expiry }: PostTerms): string {
  const date = new Date(expiry * 1000);
  const until = `pen until ${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
  if (reward === 0n || decimals === undefined) return `O${until}`;
  const [whole = "0", part = ""] = formatUnits(reward, decimals).split(".");
  return `Reward $${whole}${part ? `.${part.padEnd(2, "0")}` : ""} · o${until}`;
}

/**
 * A post's text: the Hand's terms in one line, then its details. The raiser's app writes it and a
 * community's node, which reads the same terms from Core, expects this text or the details alone.
 */
export function handPostContent(details: string, terms: PostTerms): string {
  return details ? `${termsLine(terms)}\n\n${details}` : termsLine(terms);
}

/** A public comment under a Hand's post. */
export interface HandComment {
  communityPublicKey: string;
  communityName?: string;
  /** The post's CID. */
  postCid: string;
  content: string;
  /** Unix seconds; now when absent. */
  timestamp?: number;
  /**
   * `displayName` is what other clients write over the comment, unproved. `wallets` is the account
   * the author says they are, where they chose to (`bitsocialWalletOf`).
   */
  author?: { displayName?: string; wallets?: { eth: BitsocialWallet } };
}

/** The longest comment a node of an aHand community takes. */
export const COMMENT_MAX = 1_000;

type Signed<T> = T & { protocolVersion: string; signature: SignedHandPost["signature"] };

function signed<T extends { [key: string]: CborValue | undefined }>(secret: Hex, fields: T): T & { signature: SignedHandPost["signature"] } {
  const key = hexToBytes(secret);
  if (key.length !== 32) throw new Error("a post secret is 32 bytes");
  return {
    ...fields,
    signature: {
      signature: base64(ed25519.sign(cborOf(fields), key)),
      publicKey: base64(ed25519.getPublicKey(key)),
      type: "ed25519",
      signedPropertyNames: Object.keys(fields),
    },
  };
}

/** Signs a comment under a Hand's post: the publication a community's node passes on as it is. */
export function signHandComment(secret: Hex, comment: HandComment): Signed<HandComment & { parentCid: string; timestamp: number }> {
  return signed(secret, {
    communityPublicKey: comment.communityPublicKey,
    ...(comment.communityName ? { communityName: comment.communityName } : {}),
    protocolVersion: BITSOCIAL_PROTOCOL_VERSION,
    timestamp: comment.timestamp ?? Math.floor(Date.now() / 1000),
    postCid: comment.postCid,
    parentCid: comment.postCid,
    content: comment.content,
    ...(comment.author ? { author: comment.author } : {}),
  });
}

/** What a comment's own signature stands for. */
export interface ReadComment {
  /** The author's address, as every client of the network shows it. */
  author: string;
  /** The author's ed25519 public key. */
  publicKey: Uint8Array;
  /** The account whose own signature says this author is its (BSIP-22), where one does. */
  wallet?: Address;
  content: string;
  /** Unix seconds, by the author's clock. */
  timestamp: number;
}

function unbase64(text: string): Uint8Array {
  const raw = atob(text);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/**
 * Reads a comment somebody else handed over (a community's node): undefined unless its author signed
 * these very words, for this community and under this post. So a node can leave a comment out, and
 * cannot write or change one.
 */
export function readHandComment(publication: unknown, at: Pick<HandComment, "communityPublicKey" | "communityName" | "postCid">): ReadComment | undefined {
  try {
    const all = publication as Record<string, CborValue | undefined> & { signature: SignedHandPost["signature"] };
    const { signature: sig } = all;
    if (sig.type !== "ed25519" || !Array.isArray(sig.signedPropertyNames)) return undefined;
    const names = new Set(sig.signedPropertyNames.map(String));
    const fields = Object.fromEntries([...names].map((name) => [name, all[name]]));
    const { content, timestamp, postCid, communityPublicKey, communityName } = fields;
    if (typeof content !== "string" || typeof timestamp !== "number" || postCid !== at.postCid) return undefined;
    // A client may name the community by its key, its name or both; whichever it signed must be this one.
    if (communityPublicKey === undefined && communityName === undefined) return undefined;
    if (communityPublicKey !== undefined && communityPublicKey !== at.communityPublicKey) return undefined;
    if (communityName !== undefined && communityName !== at.communityName) return undefined;
    const publicKey = unbase64(sig.publicKey);
    if (!ed25519.verify(unbase64(sig.signature), cborOf(fields), publicKey)) return undefined;
    const author = bitsocialAddressOf(publicKey);
    const wallet = walletIn(fields.author, author);
    return { author, publicKey, content, timestamp, ...(wallet ? { wallet } : {}) };
  } catch {
    // Not a comment's shape, or a value no post carries.
    return undefined;
  }
}

/** The Hand and the comment's author a raiser's mark binds. */
export interface RaiserMark {
  chainId: number;
  core: Address;
  handId: bigint;
  /** The comment author's address in the community. */
  author: string;
}

const markOf = ({ chainId, core, handId, author }: RaiserMark): Hex => sha256(stringToBytes(`aHand.comment/1 ${chainId} ${core.toLowerCase()} ${handId} ${author}`));

/**
 * The raiser's word that a comment's author is the raiser: a signature by the Hand's inbox secret,
 * whose public half the Hand's description names. Anybody may post a public Hand into a list, so
 * being the post's author proves nothing.
 */
export function signRaiserMark(inboxSecret: Hex, mark: RaiserMark): Hex {
  return bytesToHex(schnorr.sign(markOf(mark).slice(2), inboxSecret.slice(2)));
}

/** Whether the mark is the raiser's, by the inbox key of the Hand's own description. */
export function isRaiserMark(signature: unknown, inbox: Hex, mark: RaiserMark): boolean {
  try {
    return typeof signature === "string" && schnorr.verify(signature.slice(2), markOf(mark).slice(2), inbox.slice(2));
  } catch {
    return false;
  }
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
  return signed(secret, fields);
}
