import { bytesToHex, concat, sha256, stringToBytes, type Hex } from "viem";

import { LinkError, fromBase64Url, fromText, toDigits, toText } from "./link.js";

/**
 * The short link (v2): an unforgeable pointer to a whole aHand address kept elsewhere, encrypted.
 *
 * The creator generates a fresh ephemeral Nostr keypair (`sign`, `author` = 32-byte x-only pubkey)
 * and a 16-byte random key `K`. Only the public `author` and `K` travel in the URL; `sign` is
 * discarded immediately after publishing the blobs, so nobody holding the link or seeing the open
 * path can ever overwrite or spam-evict the stored blobs on relays.
 *
 * Two shapes of the short address:
 *
 *   <site>/<author>#<0x21 || K>             43-char base64url author in path (card preview),
 *                                           17-byte (23-char) fragment
 *   <site>/h/#<0x21 || author || K>         bare / QR shape: 49-byte (66-char or 118-digit) fragment
 *
 * Recipient keys are derived solely from the public `author` (for the preview open-part blob)
 * and `(author, K)` (for the full address blob) via SHA-256 with "aHand.short/2 " labels.
 */

/** The first byte of a short link, which no version 1 link starts with. */
export const SHORT_KIND = 0x21;
/** The bytes of a short link's random key. */
export const SHORT_KEY_BYTES = 16;
/** The bytes of the public key that signed what a short link points to. */
export const SHORT_AUTHOR_BYTES = 32;
/** Characters of the open key (32-byte x-only Nostr author pubkey) in a path: 32 bytes in base64url. */
export const OPEN_KEY_CHARS = 43;

const LABEL = "aHand.short/2 ";
const ORDER = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;

function labelled(label: string, input: Uint8Array): Uint8Array {
  return sha256(concat([stringToBytes(LABEL + label), input]), "bytes");
}

function checkKey(key: Uint8Array, what: string): void {
  if (!(key instanceof Uint8Array) || key.length !== SHORT_KEY_BYTES) throw new LinkError("malformed", `${what} is ${SHORT_KEY_BYTES} bytes`);
}

function checkAuthor(author: Uint8Array): void {
  if (!(author instanceof Uint8Array) || author.length !== SHORT_AUTHOR_BYTES) throw new LinkError("malformed", `a short link's author is ${SHORT_AUTHOR_BYTES} bytes`);
}

/** A fresh random 16-byte short key K. */
export function newShortKey(): Uint8Array {
  return globalThis.crypto.getRandomValues(new Uint8Array(SHORT_KEY_BYTES));
}

/** A secp256k1 secret from a label and input bytes, retrying if 0 or >= curve order. */
function scalar(label: string, input: Uint8Array): Hex {
  for (let round = 0; ; ++round) {
    const value = BigInt(bytesToHex(labelled(round === 0 ? label : `${label}/${round}`, input)));
    if (value > 0n && value < ORDER) return `0x${value.toString(16).padStart(64, "0")}`;
  }
}

/** Reader keys (`author` pubkey + `rcpt` decryption secret) for the open preview blob (`openPartOf`). */
export function openBlobReader(author: Uint8Array): { author: Hex; rcpt: Hex } {
  checkAuthor(author);
  return { author: bytesToHex(author), rcpt: scalar("open-rcpt", author) };
}

/** Reader keys (`author` pubkey + `rcpt` decryption secret) for the full address blob (`restOf`). */
export function fullBlobReader(author: Uint8Array, key: Uint8Array): { author: Hex; rcpt: Hex } {
  checkAuthor(author);
  checkKey(key, "a short link's key");
  return { author: bytesToHex(author), rcpt: scalar("full-rcpt", concat([author, key])) };
}

/** What `toShortAddress` writes a short address from. */
export interface ShortParts {
  /** Scheme, host and, if the site has one, a path of its own, without a slash at the end. */
  site: string;
  /** 32-byte x-only Nostr pubkey of the ephemeral author that signed the blobs. */
  author: Uint8Array;
  /** 16-byte random key K. */
  key: Uint8Array;
  /** Writes `/<open key>` before `#`, so a site can draw the Hand's card. */
  card?: boolean;
  /** `digits` for a QR code. */
  form?: "text" | "digits";
}

function fragmentOf(parts: ShortParts): string {
  const bytes = parts.card
    ? Uint8Array.from([SHORT_KIND, ...parts.key])
    : Uint8Array.from([SHORT_KIND, ...parts.author, ...parts.key]);
  return parts.form === "digits" ? toDigits(bytes) : toText(bytes);
}

/** Writes a short address. */
export function toShortAddress(parts: ShortParts): string {
  checkAuthor(parts.author);
  checkKey(parts.key, "a short link's key");
  if (/[\s?#]/.test(parts.site) || parts.site.endsWith("/")) throw new LinkError("malformed", "this site's address cannot carry a short link");
  const open = toText(parts.author);
  if (parts.card && /^[0-9]+$/.test(open)) throw new LinkError("malformed", "an open key of digits only would read as a Hand's number");
  const before = parts.card ? `${parts.site}/${open}` : `${parts.site}/h/`;
  return `${before}#${fragmentOf(parts)}`;
}

/** Parsed fragment payload for a v2 short link, or undefined for anything else (including v1). */
export function shortKeyIn(fragment: string): { author?: Uint8Array; key: Uint8Array } | undefined {
  let bytes: Uint8Array;
  try {
    bytes = fromText(fragment, { maxBytes: 1 + SHORT_AUTHOR_BYTES + SHORT_KEY_BYTES });
  } catch {
    return undefined;
  }
  if (bytes[0] !== SHORT_KIND) return undefined;
  if (bytes.length === 1 + SHORT_KEY_BYTES) return { key: bytes.slice(1) };
  if (bytes.length === 1 + SHORT_AUTHOR_BYTES + SHORT_KEY_BYTES) {
    return { author: bytes.slice(1, 1 + SHORT_AUTHOR_BYTES), key: bytes.slice(1 + SHORT_AUTHOR_BYTES) };
  }
  return undefined;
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
  if (bytes.length !== SHORT_AUTHOR_BYTES) throw new LinkError("malformed", "not an open key");
  return bytes;
}

/** What `seenShort` reads out of a short address. */
export interface SeenShort {
  author: Uint8Array;
  key: Uint8Array;
  /** Whether `/<open key>` stood before `#`. */
  card: boolean;
}

/**
 * Reads a short address: what stood before `#` (empty when a bare short link was pasted alone) and
 * the fragment. Undefined when the fragment is not a v2 short link.
 */
export function seenShort(before: string, fragment: string): SeenShort | undefined {
  const parsed = shortKeyIn(fragment);
  if (!parsed) return undefined;
  if (before === "") {
    if (!parsed.author) throw new LinkError("malformed", "a card short link needs its open key path");
    return { author: parsed.author, key: parsed.key, card: false };
  }
  let path: string;
  try {
    const url = new URL(before);
    if (url.search !== "") throw new LinkError("malformed", "a short link takes nothing in the query");
    path = url.pathname;
  } catch (error) {
    if (error instanceof LinkError) throw error;
    throw new LinkError("malformed", "not a web address");
  }
  if (path.endsWith("/h/")) {
    if (!parsed.author) throw new LinkError("malformed", "a bare short link must carry its full key");
    return { author: parsed.author, key: parsed.key, card: false };
  }
  const open = openKeyIn(path);
  if (!open) throw new LinkError("malformed", "a short link stands under /h/ or under its open key");
  if (parsed.author && toText(open) !== toText(parsed.author)) throw new LinkError("another-hand", "the open key before # is not this link's");
  return { author: open, key: parsed.key, card: true };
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
