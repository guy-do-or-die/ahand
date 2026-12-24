import { bytesToHex, concat, sha256, stringToBytes, type Hex } from "viem";

import { LinkError, fromBase64Url, fromText, toDigits, toText } from "./link.js";

/**
 * The short link (v3): a pointer to a whole aHand address kept elsewhere, whose key is checked
 * against what it points at.
 *
 * What is stored is a record's text: 16 random bytes of salt (22 characters of base64url) and then
 * the address without its site. A short link's key is the first bytes of a labelled SHA-256 of that
 * salt and that address, so the key itself says what it points at: a reader takes only the record
 * whose text hashes to it, and nobody, not even someone who holds the link, can put another record
 * in its place. Nothing in the link names who wrote the records; they are signed with a key used
 * once and thrown away (`@ahand/deliver`), so nobody can ask a relay to delete them either. The
 * key only finds a record and opens it: the relay is asked for the public key a record is sent to,
 * which is derived from the key and nothing else.
 *
 * Three forms, one per way a Hand is described:
 *
 *   <site>/h/#<0x22 || K>          bare: a hidden Hand, and any QR code. K is 16 bytes (23 characters, 41 digits).
 *   <site>/<card key>#<0x22 || K>  with a card: an unlisted Hand (or any numbered address). The card key, 12 bytes
 *                                  (16 characters), finds a second record that holds only what stood before `#`,
 *                                  so a site and a preview robot can draw the Hand's card. It is checked
 *                                  against that record the same way, and it is on no relay.
 *   <site>/<open key>              open: a public Hand, whose address hides nothing. The open key, 9 bytes
 *                                  (12 characters), finds the record and is checked against it.
 *
 * A record names the public key it is sent to and nothing else, so a relay sees no difference
 * between the three, nor between them and anyone's private messages.
 */

/** The first byte of a short link's key after `#`, which no aHand link of another kind starts with. */
export const SHORT_KIND = 0x22;
/** The bytes of a short link's key K, after `#`. */
export const SHORT_KEY_BYTES = 16;
/** The bytes of a card key, the path of a short link with a card. */
export const CARD_KEY_BYTES = 12;
/** Characters of a card key in a path: 12 bytes in base64url. */
export const CARD_KEY_CHARS = 16;
/** The bytes of an open key, the path of an open short link. */
export const OPEN_KEY_BYTES = 9;
/** Characters of an open key in a path: 9 bytes in base64url. */
export const OPEN_KEY_CHARS = 12;
/** The bytes of a record's salt. */
export const SALT_BYTES = 16;
/** Characters of a record's salt, at the start of its text: 16 bytes in base64url. */
export const SALT_CHARS = 22;
/** The longest text a record holds, salt included (`@ahand/deliver`'s largest bucket). */
export const MAX_RECORD_CHARS = 16_384;
/** The longest address a short link stores, in characters: what a record holds after its salt. */
export const MAX_STORED_CHARS = MAX_RECORD_CHARS - SALT_CHARS;

const LABEL = "aHand.short/3 ";
const ORDER = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const DIGITS_ONLY = /^[0-9]+$/;

function labelled(label: string, ...parts: Uint8Array[]): Uint8Array {
  return sha256(concat([stringToBytes(LABEL + label), ...parts]), "bytes");
}

/** A secp256k1 secret from a label and input bytes, retrying if 0 or >= curve order. */
function scalar(label: string, input: Uint8Array): Hex {
  for (let round = 0; ; ++round) {
    const value = BigInt(bytesToHex(labelled(round === 0 ? label : `${label}/${round}`, input)));
    if (value > 0n && value < ORDER) return `0x${value.toString(16).padStart(64, "0")}`;
  }
}

function checkBytes(bytes: Uint8Array, length: number, what: string): void {
  if (!(bytes instanceof Uint8Array) || bytes.length !== length) throw new LinkError("malformed", `${what} is ${length} bytes`);
}

/** Fresh random salt for a record. */
export function newSalt(): Uint8Array {
  return globalThis.crypto.getRandomValues(new Uint8Array(SALT_BYTES));
}

/** How a short link is written: bare (a hidden Hand, a QR code), with a card (unlisted), or open (public). */
export type ShortForm = "bare" | "card" | "open";

/** The key after `#` of the record that holds `rest` after `salt`. */
export function shortKeyOf(salt: Uint8Array, rest: string): Uint8Array {
  checkBytes(salt, SALT_BYTES, "a record's salt");
  return labelled("key", salt, stringToBytes(rest)).slice(0, SHORT_KEY_BYTES);
}

/** The open key of the record that holds `rest` after `salt`. */
export function openKeyOf(salt: Uint8Array, rest: string): Uint8Array {
  checkBytes(salt, SALT_BYTES, "a record's salt");
  return labelled("open", salt, stringToBytes(rest)).slice(0, OPEN_KEY_BYTES);
}

/** The salt of a card's record: derived from the full record's salt, so the card says nothing of K. */
function cardSaltOf(salt: Uint8Array): Uint8Array {
  return labelled("card-salt", salt).slice(0, SALT_BYTES);
}

/** The card key of the address `rest` stored after `salt`: it names its open part, what stood before `#`. */
export function cardKeyOf(salt: Uint8Array, rest: string): Uint8Array {
  checkBytes(salt, SALT_BYTES, "a record's salt");
  return labelled("card", cardSaltOf(salt), stringToBytes(openPartOf(rest))).slice(0, CARD_KEY_BYTES);
}

/**
 * What finds and opens the records of one key: the secret a record is sent to (its public half is
 * what a relay is asked for) and the NIP-44 conversation key it is sealed with, both derived from
 * the key alone. With the conversation key a reader tells a record from anyone else's event sent
 * to the same key with one hash, not a curve multiplication.
 */
export interface ShortReader {
  rcpt: Hex;
  conversation: Hex;
}

function readerFor(label: string, key: Uint8Array): ShortReader {
  return { rcpt: scalar(`${label}rcpt`, key), conversation: bytesToHex(labelled(`${label}conversation`, key)) };
}

/** What finds and opens the full record of a short link's key. */
export function shortReader(key: Uint8Array): ShortReader {
  checkBytes(key, SHORT_KEY_BYTES, "a short link's key");
  return readerFor("", key);
}

/** What finds and opens a card's record. */
export function cardReader(cardKey: Uint8Array): ShortReader {
  checkBytes(cardKey, CARD_KEY_BYTES, "a card key");
  return readerFor("card-", cardKey);
}

/** What finds and opens an open record. */
export function openReader(openKey: Uint8Array): ShortReader {
  checkBytes(openKey, OPEN_KEY_BYTES, "an open key");
  return readerFor("open-", openKey);
}

function textOf(salt: Uint8Array, body: string): string {
  return toText(salt) + body;
}

/** A record's text split into its salt and what it holds, or undefined for a text that is not one. */
function splitRecord(text: string): { salt: Uint8Array; body: string } | undefined {
  if (typeof text !== "string" || text.length <= SALT_CHARS || text.length > MAX_RECORD_CHARS || text[SALT_CHARS] !== "/") return undefined;
  try {
    const salt = fromBase64Url(text.slice(0, SALT_CHARS));
    return salt.length === SALT_BYTES && toText(salt) === text.slice(0, SALT_CHARS) ? { salt, body: text.slice(SALT_CHARS) } : undefined;
  } catch {
    return undefined;
  }
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, i) => byte === b[i]);
}

/** One record to store: its text, the secret it is sent to and the conversation key it is sealed with. */
export interface ShortRecord extends ShortReader {
  text: string;
}

/** What `makeShortRecords` gives: the records to store and the link that finds them. */
export interface ShortMade {
  form: ShortForm;
  /** The full record first; for a card, its card's record second. */
  records: ShortRecord[];
  /** K, after `#` (bare and card). */
  key?: Uint8Array;
  /** The path of a short link with a card. */
  cardKey?: Uint8Array;
  /** The path of an open short link. */
  openKey?: Uint8Array;
}

/**
 * The records of a short link for `rest` (an address without its site, `restOf`) in `form`: bare
 * for an address that shows nothing before `#` (`/h/`), with a card or open for one that does.
 * A salt whose card or open key would be digits only (a path a reader takes for a Hand's number)
 * is drawn again.
 */
export function makeShortRecords(rest: string, form: ShortForm, salt: Uint8Array = newSalt()): ShortMade {
  if (rest.length > MAX_STORED_CHARS) throw new LinkError("too-long", "an address too long to store");
  const bare = openPartOf(rest) === "/h/";
  if (bare !== (form === "bare")) throw new LinkError("malformed", bare ? "a bare address has no card and is not open" : "an address that shows a Hand is stored with a card or open");
  for (;;) {
    if (form === "open") {
      const openKey = openKeyOf(salt, rest);
      if (!DIGITS_ONLY.test(toText(openKey))) return { form, openKey, records: [{ text: textOf(salt, rest), ...openReader(openKey) }] };
    } else {
      const key = shortKeyOf(salt, rest);
      const full = { text: textOf(salt, rest), ...shortReader(key) };
      if (form === "bare") return { form, key, records: [full] };
      const cardKey = cardKeyOf(salt, rest);
      if (!DIGITS_ONLY.test(toText(cardKey))) {
        return { form, key, cardKey, records: [full, { text: textOf(cardSaltOf(salt), openPartOf(rest)), ...cardReader(cardKey) }] };
      }
    }
    salt = newSalt();
  }
}

/** The address a full record of `key` holds, or undefined when `text` does not hash to that key. */
export function restInRecord(key: Uint8Array, text: string): string | undefined {
  const split = splitRecord(text);
  return split && sameBytes(shortKeyOf(split.salt, split.body), key) ? split.body : undefined;
}

/** The address an open record of `openKey` holds, or undefined when `text` does not hash to that key. */
export function restInOpenRecord(openKey: Uint8Array, text: string): string | undefined {
  const split = splitRecord(text);
  return split && openPartOf(split.body) !== "/h/" && sameBytes(openKeyOf(split.salt, split.body), openKey) ? split.body : undefined;
}

/** What stood before `#` that a card's record holds, or undefined when `text` does not hash to `cardKey`. */
export function openPartInCard(cardKey: Uint8Array, text: string): string | undefined {
  const split = splitRecord(text);
  if (!split || split.body.includes("#") || split.body === "/h/") return undefined;
  const key = labelled("card", split.salt, stringToBytes(split.body)).slice(0, CARD_KEY_BYTES);
  return sameBytes(key, cardKey) ? split.body : undefined;
}

/** Whether the full record's text (`restInRecord` already took it) is the one a card key names. */
export function cardNames(cardKey: Uint8Array, text: string): boolean {
  const split = splitRecord(text);
  return split !== undefined && sameBytes(cardKeyOf(split.salt, split.body), cardKey);
}

/** The short link and the QR code's text for `made` on `site`. */
export function shortAddressOf(site: string, made: ShortMade): { link: string; qr: string } {
  if (/[\s?#]/.test(site) || site.endsWith("/")) throw new LinkError("malformed", "this site's address cannot carry a short link");
  if (made.form === "open") {
    checkBytes(made.openKey!, OPEN_KEY_BYTES, "an open key");
    const link = `${site}/${toText(made.openKey!)}`;
    return { link, qr: link };
  }
  checkBytes(made.key!, SHORT_KEY_BYTES, "a short link's key");
  const fragment = Uint8Array.from([SHORT_KIND, ...made.key!]);
  const qr = `${site}/h/#${toDigits(fragment)}`;
  if (made.form === "bare") return { link: `${site}/h/#${toText(fragment)}`, qr };
  checkBytes(made.cardKey!, CARD_KEY_BYTES, "a card key");
  return { link: `${site}/${toText(made.cardKey!)}#${toText(fragment)}`, qr };
}

/** The key K a fragment carries when it is a short link's, or undefined for anything else (any other link). */
export function shortKeyIn(fragment: string): Uint8Array | undefined {
  let bytes: Uint8Array;
  try {
    bytes = fromText(fragment, { maxBytes: 1 + SHORT_KEY_BYTES });
  } catch {
    return undefined;
  }
  return bytes.length === 1 + SHORT_KEY_BYTES && bytes[0] === SHORT_KIND ? bytes.slice(1) : undefined;
}

function lastSegment(path: string, chars: number): Uint8Array | undefined {
  const found = /^\/([A-Za-z0-9_-]+)$/.exec(path);
  if (!found || found[1].length !== chars || DIGITS_ONLY.test(found[1])) return undefined;
  try {
    const bytes = fromBase64Url(found[1]);
    return toText(bytes) === found[1] ? bytes : undefined;
  } catch {
    return undefined;
  }
}

/** The card key a path is (`/<card key>`), or undefined. */
export function cardKeyIn(path: string): Uint8Array | undefined {
  return lastSegment(path, CARD_KEY_CHARS);
}

/** The open key a path is (`/<open key>`), or undefined. */
export function openKeyIn(path: string): Uint8Array | undefined {
  return lastSegment(path, OPEN_KEY_CHARS);
}

/** What `seenShort` reads out of a short address with a key after `#`. */
export interface SeenShort {
  key: Uint8Array;
  /** The card key that stood before `#`; absent for a bare short link. */
  cardKey?: Uint8Array;
}

/**
 * Reads a short address with a key after `#`: what stood before `#` (empty when the key was
 * pasted alone) and the fragment. Undefined when the fragment is not a short link's key; throws
 * when it is, under a path no short link stands at. Query parameters other than `d` are someone
 * else's (a site a link was posted on adds its own) and are skipped, as `openAddress` skips them.
 */
export function seenShort(before: string, fragment: string): SeenShort | undefined {
  const key = shortKeyIn(fragment);
  if (!key) return undefined;
  if (before === "") return { key };
  let path: string;
  try {
    const url = new URL(before);
    if (url.search.slice(1).split("&").some((part) => part.startsWith("d="))) throw new LinkError("malformed", "a short link has no public part before its #");
    path = url.pathname;
  } catch (error) {
    if (error instanceof LinkError) throw error;
    throw new LinkError("malformed", "not a web address");
  }
  if (path.endsWith("/h/")) return { key };
  const cardKey = cardKeyIn(path);
  if (!cardKey) throw new LinkError("malformed", "a short link stands under /h/ or under its card key");
  return { key, cardKey };
}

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
