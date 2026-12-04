import { bytesToHex, concat, sha256, stringToBytes, type Hex } from "viem";

import { LinkError, fromBase64Url, fromText, toDigits, toText } from "./link.js";

/**
 * The short link: a pointer to a whole aHand address kept elsewhere, encrypted.
 *
 * After `#` stands one byte of kind (`SHORT_KIND`) and a key K of 16 random bytes: 17 bytes,
 * 23 characters of base64url, or 41 digits for a QR code. Its first half-byte is 2, so a reader
 * of link version 1 refuses it as unsupported instead of reading it wrongly.
 *
 * Everything else is derived from K here, with SHA-256 and a label per use (K is uniformly random,
 * so a plain labelled hash is a sound derivation):
 *
 *   openKeyOf(K)        16 bytes that may stand before `#` (`/<open key>`): the key of the open
 *                       part, what a preview robot may read. K cannot be learned from it.
 *   blobSecretsOf(k)    two secp256k1 secrets of a 16-byte key: `sign` signs the stored blob,
 *                       `rcpt` is the key it is addressed to. For K they hold the whole address;
 *                       for the open key, the part before `#` only.
 *
 * Where the blobs are kept, and how, is not this package's: `@ahand/deliver` stores them on Nostr
 * relays. What is stored is `restOf` the address: the address without its site, written as is.
 *
 * Two shapes of the short address, by what stands before `#`:
 *
 *   <site>/h/#<K>               that it is a Hand, not which (the one a QR code takes)
 *   <site>/<open key>#<K>       the open part can be read by whoever has the address before `#`:
 *                               a site draws the Hand's card from it, as from `d`
 *
 * The open key is 22 characters of base64url, so it is told apart from the site's pages (none is
 * named with 22 characters) and from a Hand's number by its letters: a K whose open key would be
 * all digits is never made (`newShortKey`).
 *
 * A reader takes the open key in the path only if it is the one K gives: one K cannot be shown
 * under another Hand's card.
 */

export const SHORT_KIND = 0x20;
export const SHORT_KEY_BYTES = 16;
/** Characters of the open key in a path: 16 bytes in base64url. */
export const OPEN_KEY_CHARS = 22;

const LABEL = "aHand.short/1 ";
const ORDER = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;

function labelled(label: string, key: Uint8Array): Uint8Array {
  return sha256(concat([stringToBytes(LABEL + label), key]), "bytes");
}

function checkKey(key: Uint8Array, what: string): void {
  if (!(key instanceof Uint8Array) || key.length !== SHORT_KEY_BYTES) throw new LinkError("malformed", `${what} is ${SHORT_KEY_BYTES} bytes`);
}

/** A fresh K, whose open key is not all digits (it would read as a Hand's number). */
export function newShortKey(): Uint8Array {
  for (;;) {
    const key = globalThis.crypto.getRandomValues(new Uint8Array(SHORT_KEY_BYTES));
    if (!/^[0-9]+$/.test(toText(openKeyOf(key)))) return key;
  }
}

/** The open part's key: what a path carries for a short link with a card. */
export function openKeyOf(key: Uint8Array): Uint8Array {
  checkKey(key, "a short link's key");
  return labelled("open", key).slice(0, SHORT_KEY_BYTES);
}

/** A secp256k1 secret from a label and a key: the hash, hashed again with a counter in the (never seen) case it is 0 or past the curve's order. */
function scalar(label: string, key: Uint8Array): Hex {
  for (let round = 0; ; ++round) {
    const value = BigInt(bytesToHex(labelled(round === 0 ? label : `${label}/${round}`, key)));
    if (value > 0n && value < ORDER) return `0x${value.toString(16).padStart(64, "0")}`;
  }
}

/** The two secrets a stored blob is signed with and addressed to, for K or for an open key. */
export function blobSecretsOf(key: Uint8Array): { sign: Hex; rcpt: Hex } {
  checkKey(key, "a blob's key");
  return { sign: scalar("sign", key), rcpt: scalar("rcpt", key) };
}

export interface ShortParts {
  /** Scheme, host and, if the site has one, a path of its own, without a slash at the end. */
  site: string;
  key: Uint8Array;
  /** Writes `/<open key>` before `#`, so a site can draw the Hand's card. */
  card?: boolean;
  /** `digits` for a QR code. */
  form?: "text" | "digits";
}

function fragmentOf(key: Uint8Array, form: "text" | "digits" = "text"): string {
  const bytes = Uint8Array.from([SHORT_KIND, ...key]);
  return form === "digits" ? toDigits(bytes) : toText(bytes);
}

/** Writes a short address. */
export function toShortAddress(parts: ShortParts): string {
  checkKey(parts.key, "a short link's key");
  if (/[\s?#]/.test(parts.site) || parts.site.endsWith("/")) throw new LinkError("malformed", "this site's address cannot carry a short link");
  const open = toText(openKeyOf(parts.key));
  if (parts.card && /^[0-9]+$/.test(open)) throw new LinkError("malformed", "an open key of digits only would read as a Hand's number");
  const before = parts.card ? `${parts.site}/${open}` : `${parts.site}/h/`;
  return `${before}#${fragmentOf(parts.key, parts.form)}`;
}

/** The K a fragment carries, when the fragment is a short link; undefined for anything else, a version 1 link included. */
export function shortKeyIn(fragment: string): Uint8Array | undefined {
  let bytes: Uint8Array;
  try {
    bytes = fromText(fragment, { maxBytes: 1 + SHORT_KEY_BYTES });
  } catch {
    return undefined;
  }
  if (bytes.length !== 1 + SHORT_KEY_BYTES || bytes[0] !== SHORT_KIND) return undefined;
  return bytes.slice(1);
}

/** The open key a path carries (`/<open key>`, its last segment), or undefined. */
export function openKeyIn(path: string): Uint8Array | undefined {
  const found = /\/([A-Za-z0-9_-]+)$/.exec(path);
  if (!found || found[1].length !== OPEN_KEY_CHARS || /^[0-9]+$/.test(found[1])) return undefined;
  try {
    return fromBase64(found[1]);
  } catch {
    return undefined;
  }
}

function fromBase64(text: string): Uint8Array {
  const bytes = fromBase64Url(text);
  if (bytes.length !== SHORT_KEY_BYTES) throw new LinkError("malformed", "not an open key");
  return bytes;
}

export interface SeenShort {
  key: Uint8Array;
  /** Whether `/<open key>` stood before `#` (checked against K). */
  card: boolean;
}

/**
 * Reads a short address: what stood before `#` (empty when the short link was pasted alone) and
 * the fragment. Undefined when the fragment is not a short link. A path other than `/h/` or
 * `/<open key>`, or an open key other than K's, is refused: the address would show one Hand's card
 * and open another.
 */
export function seenShort(before: string, fragment: string): SeenShort | undefined {
  const key = shortKeyIn(fragment);
  if (!key) return undefined;
  if (before === "") return { key, card: false };
  let path: string;
  try {
    const url = new URL(before);
    if (url.search !== "") throw new LinkError("malformed", "a short link takes nothing in the query");
    path = url.pathname;
  } catch (error) {
    if (error instanceof LinkError) throw error;
    throw new LinkError("malformed", "not a web address");
  }
  if (path.endsWith("/h/")) return { key, card: false };
  const open = openKeyIn(path);
  if (!open) throw new LinkError("malformed", "a short link stands under /h/ or under its open key");
  if (toText(open) !== toText(openKeyOf(key))) throw new LinkError("another-hand", "the open key before # is not this link's");
  return { key, card: true };
}

/** The longest address a short link stores, in characters. */
export const MAX_STORED_CHARS = 16_384;

/**
 * What is stored for an address: everything after the site, from the first `/` (path, `?d=`,
 * `#`, link), checked to be an aHand address shape and not too long. The site is left out: the
 * reader puts back the one the short link arrived on.
 */
export function restOf(address: string, site: string): string {
  if (!address.startsWith(`${site}/`)) throw new LinkError("malformed", "the address is not on this site");
  const rest = address.slice(site.length);
  if (!rest.includes("#")) throw new LinkError("malformed", "an address without a link");
  if (rest.length > MAX_STORED_CHARS) throw new LinkError("too-long", "an address too long to store");
  return rest;
}

/** The open part of a stored address: what stood before `#`, without the site. */
export function openPartOf(rest: string): string {
  const mark = rest.indexOf("#");
  return mark < 0 ? rest : rest.slice(0, mark);
}

/** Puts a stored rest back on a site. A rest that is not a path, or holds white space or a control character, is refused. */
export function addressFromRest(site: string, rest: string, { withLink = true }: { withLink?: boolean } = {}): string {
  if (!rest.startsWith("/") || rest.startsWith("//") || /[\s\\\u0000-\u001f\u007f]/.test(rest) || rest.length > MAX_STORED_CHARS) {
    throw new LinkError("malformed", "not a stored aHand address");
  }
  const marks = rest.split("#").length - 1;
  if (withLink ? marks !== 1 : marks !== 0) throw new LinkError("malformed", "not a stored aHand address");
  return `${site}${rest}`;
}
