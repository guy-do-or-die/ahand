import { bytesToHex, concatBytes, getAddress, hexToBytes, isAddress, isAddressEqual, numberToBytes, recoverMessageAddress, recoverTypedDataAddress, sha256, size, slice, stringToBytes, type Address, type Hex } from "viem";
import { privateKeyToAddress } from "viem/accounts";

import { keyOfSeed } from "./link.js";
import { toCoreSignature } from "./sign.js";

/**
 * The raiser's link and inbox keys, from one wallet signature: nothing to store, and the same keys
 * again on any device the raiser's wallet signs on.
 *
 *   master                         = HKDF-Extract(salt = "aHand.keys/1", signature)
 *   rootSeedOf(master, book, n)    = HKDF-Expand(master, "aHand.root/1"  ‖ book ‖ n, 16)
 *   inboxSecretOf(master, book, n) = HKDF-Expand(master, "aHand.inbox/1" ‖ book ‖ n, 32)
 *   postSecretOf(master, book, n, list)
 *                                  = HKDF-Expand(master, "aHand.post/1 " ‖ list ‖ book ‖ n, 32)
 *   storeKeyOf(master)             = HKDF-Expand(master, "aHand.store/1", 32)
 *
 * HKDF-SHA256 as RFC 5869 defines it, computed with WebCrypto's HMAC-SHA256 so that the master can
 * be kept between the two steps (WebCrypto's own HKDF runs both at once; a test checks that the
 * results are the same). `book` is 8 random bytes made once per device and raiser and `n` the
 * raiser's own Hand number in that book, written as 4 bytes, big-endian. The two infos differ, so
 * neither key tells anything about the other, and the inbox key is never derived from a link seed,
 * which every shaker has. The store key is one per account (on a chain and Core): a device seals
 * with it what it keeps for that account, the raiser's own words and the conversations under their
 * Hands, so that without the account what the device holds is ciphertext; it signs nothing and
 * opens nothing on any network.
 *
 * Two forms of the confirmation. The keys message (`keysTypedData`) was the first and names no site;
 * Hands raised with it need it still. The text (`keysText`) is the one an app asks now: it names the
 * site, in the shape a wallet compares with the page that asks, and it has a turn, so an account
 * can go over to other keys. Its master is made apart from the first form's, and the same keys
 * follow from either:
 *
 *   master = HKDF-Extract(salt = "aHand.keys.text/1", signature of keysText(host, …, turn))
 *
 * A key's signature is brought to Core's 65-byte form before it is used, so the same key gives the
 * same master whichever way its wallet writes `v` or `s`. Only the raiser's own key's signature of
 * the keys message is taken: it must recover to the raiser. A signature that is not a key's (a smart
 * account's, a passkey's) is refused, because it is not always a secret: a multisig's service may
 * store its off-chain signatures where anyone can read them, some accounts answer with a fixed or
 * predictable value, and whoever had those bytes would rebuild every root key and inbox secret.
 *
 * An account's own secret. A raiser whose confirmation gives no master (a contract account, a
 * signer that never answers the same way twice) can have 32 secret bytes of its own instead, and
 * the same keys follow from them:
 *
 *   master = HKDF-Extract(salt = "aHand.keys.own/1" ‖ chainId (32) ‖ core (20) ‖ raiser (20), secret)
 *
 * The salt binds the secret to the three things the keys message names, so one secret never gives
 * two accounts, chains or Cores the same keys, and it is not the extract over a signature. The
 * secret comes from a passkey of the site (its PRF output for `passkeySaltOf`, which the site's
 * origin alone can ask for), or is made at random and kept by the person in a key file
 * (`keyFileLine`). Either way the same secret is the same master on every device.
 */

/** The signing domain of the keys message: not Core's, so its signature is never a Shake or a Give. */
export const KEYS_DOMAIN_NAME = "aHand keys";
/** The version in that domain. */
export const KEYS_DOMAIN_VERSION = "1";
/** The message's own words are the warning the wallet shows. */
export const KEYS_PURPOSE = "Rebuilds my aHand links and opens replies to me. I sign this only on a site I trust.";
/** The keys message as `signTypedData` takes it. */
export const KEYS_TYPES = {
  Keys: [
    { name: "purpose", type: "string" },
    { name: "raiser", type: "address" },
  ],
} as const;

const EXTRACT_SALT = "aHand.keys/1";
const TEXT_SALT = "aHand.keys.text/1";
const ROOT_INFO = "aHand.root/1";
const INBOX_INFO = "aHand.inbox/1";
const REPLY_INFO = "aHand.reply/1";
const POST_INFO = "aHand.post/1";
const STORE_INFO = "aHand.store/1";
const EARLIER_STORE_INFO = "aHand.store.earlier/1";
const MARK_INFO = "aHand.mark/1";
const OWN_SALT = "aHand.keys.own/1";
const PASSKEY_SALT = "aHand.passkey/1";
const PASSKEY_USER = "aHand.passkey.user/1";
/** The first word of a key file's key line, and its version. */
export const KEY_FILE_TAG = "aHand-key/1";
/** How many bytes an account's own secret is: a PRF output's size, and a random secret's. */
export const OWN_SECRET_BYTES = 32;
/** How many bytes a book's id is (`newBook`). */
export const BOOK_BYTES = 8;
/** How far `matchRoot` looks by default: Hand numbers 0 to 1 000 of one book. */
export const MATCH_ROOT_MAX_N = 1_000;

/** The EIP-712 keys message: domain {name: "aHand keys", version: "1", chainId, verifyingContract: core}. */
export function keysTypedData(chainId: number, core: Address, raiser: Address) {
  return {
    domain: { name: KEYS_DOMAIN_NAME, version: KEYS_DOMAIN_VERSION, chainId, verifyingContract: core },
    types: KEYS_TYPES,
    primaryType: "Keys" as const,
    message: { purpose: KEYS_PURPOSE, raiser },
  };
}

async function hmac(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const subtle = globalThis.crypto.subtle;
  const imported = await subtle.importKey("raw", key as BufferSource, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await subtle.sign("HMAC", imported, data as BufferSource));
}

/** What the keys message was signed for: the arguments of `keysTypedData`. */
export interface KeysMessage {
  chainId: number;
  core: Address;
  raiser: Address;
}

const NOT_A_SECRET =
  "keys are made only from the raiser's own key's signature of the keys message: another signature (a smart account's, a passkey's) may be stored or predictable, and would give the keys away";

/**
 * `masterOf`'s refusal of a signature that is not the raiser's own key's (a smart account's, a
 * wrapped or a passkey's): an app tells it apart from any other failure by this class.
 */
export class NotAKeySignatureError extends Error {
  constructor() {
    super(NOT_A_SECRET);
    this.name = "NotAKeySignatureError";
  }
}

/** The signature's bytes as the master is made from them: the raiser's key's, in Core's form. */
async function signatureBytes(signature: Hex, signed: KeysMessage): Promise<Uint8Array> {
  if (!/^0x[0-9a-fA-F]*$/.test(signature) || size(signature) === 0) throw new Error("a signature is hex bytes");
  let core: Hex;
  let by: Address;
  try {
    core = toCoreSignature(signature);
    by = await recoverTypedDataAddress({ ...keysTypedData(signed.chainId, signed.core, signed.raiser), signature: core });
  } catch {
    throw new NotAKeySignatureError();
  }
  if (!isAddressEqual(by, signed.raiser)) throw new NotAKeySignatureError();
  return hexToBytes(core);
}

/**
 * HKDF extract over the raiser's signature of the keys message: 32 bytes. Throws unless the
 * signature is a key's and recovers to `signed.raiser` over `keysTypedData(signed…)`.
 */
export async function masterOf(signature: Hex, signed: KeysMessage): Promise<Hex> {
  return bytesToHex(await hmac(stringToBytes(EXTRACT_SALT), await signatureBytes(signature, signed)));
}

function infoOf(label: string, book: Hex, n: number): Uint8Array {
  if (!/^0x[0-9a-fA-F]*$/.test(book) || size(book) !== BOOK_BYTES) throw new Error(`a book is ${BOOK_BYTES} bytes`);
  if (!Number.isInteger(n) || n < 0 || n > 0xffff_ffff) throw new Error("a Hand number is a whole number from 0 to 4 294 967 295");
  const number = new Uint8Array(4);
  new DataView(number.buffer).setUint32(0, n);
  return concatBytes([stringToBytes(label), hexToBytes(book), number]);
}

/** HKDF expand for up to one block (32 bytes): T(1) = HMAC(master, info ‖ 0x01). */
async function expand(master: Hex, info: Uint8Array, length: number): Promise<Hex> {
  if (!/^0x[0-9a-fA-F]*$/.test(master) || size(master) !== 32) throw new Error("a master is 32 bytes");
  const block = await hmac(hexToBytes(master), concatBytes([info, new Uint8Array([1])]));
  return bytesToHex(block.slice(0, length));
}

/** The link seed of the raiser's Hand number `n` in `book`: 16 bytes. */
export async function rootSeedOf(master: Hex, book: Hex, n: number): Promise<Hex> {
  return expand(master, infoOf(ROOT_INFO, book, n), 16);
}

/** The inbox secret of the raiser's Hand number `n` in `book`: 32 bytes, another HKDF info. */
export async function inboxSecretOf(master: Hex, book: Hex, n: number): Promise<Hex> {
  return expand(master, infoOf(INBOX_INFO, book, n), 32);
}

/**
 * The reply secret of the raiser's Hand number `n` in `book`: 32 bytes, another HKDF info. It signs
 * the raiser's replies (reply.ts) and nothing else; its address stands in the
 * Hand's description as `reply.a1`. Kept apart from the inbox secret, which reads and signs the
 * conversation, so a leak of one is not a leak of the other.
 */
export async function replySecretOf(master: Hex, book: Hex, n: number): Promise<Hex> {
  return expand(master, infoOf(REPLY_INFO, book, n), 32);
}

/**
 * The post secret of the raiser's Hand number `n` in `book` for one kind of open list (`list`, such
 * as "bitsocial"): 32 bytes, another HKDF info. It is the secret of the key that signs the Hand's
 * entry there, on the curve that list uses (an ed25519 seed for Bitsocial, bitsocial.ts), so the
 * raiser is the entry's author and whoever keeps the list only checks and passes it on. One key per
 * Hand and kind of list: two entries of one raiser do not share an author, and no secret is used on
 * two curves. It signs nothing else, and no other key follows from it.
 */
export async function postSecretOf(master: Hex, book: Hex, n: number, list: string): Promise<Hex> {
  if (!/^[a-z][a-z0-9-]{0,31}$/.test(list)) throw new Error("a list's name is 1 to 32 small letters, digits and dashes, a letter first");
  return expand(master, infoOf(`${POST_INFO} ${list}`, book, n), 32);
}

/**
 * The account's store key: 32 bytes for a symmetric cipher (the app uses AES-256-GCM), the same on
 * every device the account's key signs on, and unrelated to any root seed or inbox secret.
 */
export async function storeKeyOf(master: Hex): Promise<Hex> {
  return expand(master, stringToBytes(STORE_INFO), 32);
}

/**
 * The key a device seals the masters of the account's earlier confirmations with, apart from its
 * store key: what opens the records of one device, and may be carried over a reload, does not open
 * the account's keys.
 */
export async function earlierStoreKeyOf(master: Hex): Promise<Hex> {
  return expand(master, stringToBytes(EARLIER_STORE_INFO), 32);
}

/**
 * A mark of a master: 16 bytes that are the same whenever the keys confirmation gave the same
 * master, and unrelated to every key made from it. Not a secret. A device keeps it from an
 * account's first confirmation and compares it on every later one, so a signer that stops
 * answering the same way is noticed before anything is made from its new answer.
 */
export async function keysMarkOf(master: Hex): Promise<Hex> {
  return expand(master, stringToBytes(MARK_INFO), 16);
}

/** The keys message's coordinates as bytes: chainId (32), core (20), raiser (20). */
function coordinates(signed: KeysMessage): Uint8Array {
  return concatBytes([numberToBytes(signed.chainId, { size: 32 }), hexToBytes(getAddress(signed.core)), hexToBytes(getAddress(signed.raiser))]);
}

function ownSecretBytes(secret: Hex): Uint8Array {
  if (!/^0x[0-9a-fA-F]*$/.test(secret) || size(secret) !== OWN_SECRET_BYTES) throw new Error(`an account's own secret is ${OWN_SECRET_BYTES} bytes`);
  return hexToBytes(secret);
}

/** The master an account's own secret gives on a chain and Core: 32 bytes, as `masterOf` gives. */
export async function masterOfOwnSecret(secret: Hex, signed: KeysMessage): Promise<Hex> {
  return bytesToHex(await hmac(concatBytes([stringToBytes(OWN_SALT), coordinates(signed)]), ownSecretBytes(secret)));
}

/** 32 random bytes: an account's own secret, for a key file made without a passkey. */
export function newOwnSecret(): Hex {
  return bytesToHex(globalThis.crypto.getRandomValues(new Uint8Array(OWN_SECRET_BYTES)));
}

/**
 * The input a passkey's PRF is evaluated with (`extensions.prf.eval.first`) for an account on a
 * chain and Core: 32 bytes, one per account, so a passkey's answer for one account tells nothing
 * of its answer for another.
 */
export function passkeySaltOf(signed: KeysMessage): Hex {
  return sha256(concatBytes([stringToBytes(PASSKEY_SALT), coordinates(signed)]));
}

/**
 * The first 16 bytes of the user handle a passkey for this account is made with. The other 16 are
 * random, so a second passkey for the same account never takes the first one's place in a
 * credential manager (they replace a passkey with the same handle); these 16 tell, when a passkey
 * answers, whether it was made for this account. Not a secret.
 */
export function passkeyUserOf(signed: KeysMessage): Hex {
  return slice(sha256(concatBytes([stringToBytes(PASSKEY_USER), coordinates(signed)])), 0, 16);
}

/** Whether a passkey's user handle names this account (`passkeyUserOf` as its first 16 bytes). */
export function passkeyIsFor(userHandle: Hex, signed: KeysMessage): boolean {
  return /^0x[0-9a-fA-F]*$/.test(userHandle) && size(userHandle) >= 16 && slice(userHandle, 0, 16).toLowerCase() === passkeyUserOf(signed).toLowerCase();
}

function keyLineCheck(secret: Hex, signed: KeysMessage): Hex {
  return slice(sha256(concatBytes([stringToBytes(KEY_FILE_TAG), coordinates(signed), ownSecretBytes(secret)])), 0, 4);
}

/**
 * A key file's key line: the tag, the chain, Core, the raiser, the secret and 4 check bytes, in
 * one line of plain text. Whoever has the line has the account's keys on that chain and Core.
 */
export function keyFileLine(secret: Hex, signed: KeysMessage): string {
  return [KEY_FILE_TAG, String(signed.chainId), getAddress(signed.core), getAddress(signed.raiser), secret.toLowerCase(), keyLineCheck(secret, signed).slice(2)].join(" ");
}

/** The secret and what it is for, from the key line anywhere in a file's text; undefined when there is none or it does not check. */
export function readKeyFile(text: string): { secret: Hex; signed: KeysMessage } | undefined {
  for (const line of text.split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/);
    if (parts.length !== 6 || parts[0] !== KEY_FILE_TAG) continue;
    const [, chain, core, raiser, secret, check] = parts as [string, string, string, string, string, string];
    if (!/^\d{1,15}$/.test(chain) || !isAddress(core, { strict: false }) || !isAddress(raiser, { strict: false }) || !/^0x[0-9a-fA-F]{64}$/.test(secret) || !/^[0-9a-fA-F]{8}$/.test(check)) continue;
    const signed = { chainId: Number(chain), core: getAddress(core), raiser: getAddress(raiser) };
    if (keyLineCheck(secret as Hex, signed).slice(2) !== check.toLowerCase()) continue;
    return { secret: secret.toLowerCase() as Hex, signed };
  }
  return undefined;
}

/** 8 random bytes, one per device and raiser. */
export function newBook(): Hex {
  return bytesToHex(globalThis.crypto.getRandomValues(new Uint8Array(BOOK_BYTES)));
}

/** The root key address of Hand number `n` in `book`: the address Core keeps as `rootKey`. */
export async function rootKeyOf(master: Hex, book: Hex, n: number): Promise<Address> {
  return privateKeyToAddress(keyOfSeed(await rootSeedOf(master, book, n)));
}

/** The `n` whose root key is `rootKey`, searching 0 to `maxN`. */
export async function matchRoot(master: Hex, book: Hex, rootKey: Address, maxN: number = MATCH_ROOT_MAX_N): Promise<number | undefined> {
  for (let n = 0; n <= maxN; ++n) {
    if (isAddressEqual(await rootKeyOf(master, book, n), rootKey)) return n;
  }
  return undefined;
}

/* ───────────────────────────── the sealed copy an account keeps on the relays ── */

const COPY_RAISED_INFO = "aHand.copy.raised/1";
const COPY_GIVEN_INFO = "aHand.copy.given/1";
const COPY_HAND_SALT = "aHand.copy.hand/1";
const COPY_INBOX_INFO = "aHand.copy.inbox/1";
const COPY_SEAL_INFO = "aHand.copy.seal/1";
const MOVED_INFO = "aHand.moved/1";
const MOVED_SIGN_INFO = "aHand.moved.sign/1";

/** What finds and opens a sealed copy: the secret it is sent to, and the key it is sealed with. */
export interface CopyKeys {
  rcpt: Hex;
  conversation: Hex;
}

/**
 * The two secrets an account's sealed copies are made from: one for the Hands it raised, one for
 * what it answered and passed on. Neither is ever shown to a relay. Each Hand has keys of its own
 * under each (`handCopyKeys`), so no key a relay sees lives longer than one Hand's story, and none
 * says that a raise and an answer are one person's.
 */
export interface CopySecrets {
  raised: Hex;
  given: Hex;
}

/**
 * The keys of the copy of what a person has on one Hand, from their secret and the Hand's root key,
 * which Core keeps for everyone: another device lists the Hands by number, makes the keys and asks.
 */
export async function handCopyKeys(secret: Hex, rootKey: Address): Promise<CopyKeys> {
  const own = bytesToHex(await hmac(stringToBytes(COPY_HAND_SALT), concatBytes([hexToBytes(secret), hexToBytes(rootKey)])));
  return { rcpt: await expand(own, stringToBytes(COPY_INBOX_INFO), 32), conversation: await expand(own, stringToBytes(COPY_SEAL_INFO), 32) };
}

/**
 * The keys confirmation as an app asks it: one text for everything an account has in aHand, in the
 * shape of EIP-4361, so a wallet that knows it compares `host` with the site that asks and warns when
 * they differ. Every part of it is fixed for an account and a turn: the same text, and so the same
 * signature, on every device. It is good for no login: its nonce never changes. `turn` counts from 1
 * and goes up when the person changes the keys (`movedText`).
 */
export function keysText(host: string, signed: KeysMessage, turn = 1): string {
  return textOf(host, signed, `Opens my aHand hands, links, answers and conversations on my devices. Whoever gets this signature can read them and write as me. I sign it only on ${host}.`, `aHandKeys${turnOf(turn)}`);
}

/**
 * What an account signs beside it when it goes over to the keys of `turn`: a word to its other
 * devices, and no secret. They take it only with this signature, so whoever got the earlier keys
 * can't send them anywhere.
 */
export function movedText(host: string, signed: KeysMessage, turn: number): string {
  return textOf(host, signed, "Tells my other devices that my aHand keys changed. It opens nothing.", `aHandMoved${turnOf(turn)}`);
}

function turnOf(turn: number): number {
  if (!Number.isSafeInteger(turn) || turn < 1 || turn > 0xffff_ffff) throw new Error("a turn is a whole number from 1");
  return turn;
}

function textOf(host: string, signed: KeysMessage, says: string, nonce: string): string {
  return [
    `${host} wants you to sign in with your Ethereum account:`,
    getAddress(signed.raiser),
    "",
    says,
    "",
    `URI: https://${host}`,
    "Version: 1",
    `Chain ID: ${signed.chainId}`,
    `Nonce: ${nonce}`,
    "Issued At: 2026-01-01T00:00:00.000Z",
    "Resources:",
    `- eip155:${signed.chainId}:${getAddress(signed.core)}`,
  ].join("\n");
}

/** The signature of a text in Core's form, when it is the raiser's own key's; throws `NotAKeySignatureError` for any other. */
async function textSignature(text: string, signature: Hex, signed: KeysMessage): Promise<Hex> {
  if (!/^0x[0-9a-fA-F]*$/.test(signature) || size(signature) === 0) throw new Error("a signature is hex bytes");
  let core: Hex;
  let by: Address;
  try {
    core = toCoreSignature(signature);
    by = await recoverMessageAddress({ message: text, signature: core });
  } catch {
    throw new NotAKeySignatureError();
  }
  if (!isAddressEqual(by, signed.raiser)) throw new NotAKeySignatureError();
  return core;
}

/** The master from the raiser's signature of `keysText(host, signed, turn)`. Refuses what `masterOf` refuses. */
export async function masterOfText(signature: Hex, host: string, signed: KeysMessage, turn = 1): Promise<Hex> {
  return bytesToHex(await hmac(stringToBytes(TEXT_SALT), hexToBytes(await textSignature(keysText(host, signed, turn), signature, signed))));
}

/** Whether the raiser itself said that its keys are of `turn` now: its own signature of `movedText`. */
export async function saidMoved(signature: Hex, host: string, signed: KeysMessage, turn: number): Promise<boolean> {
  return textSignature(movedText(host, signed, turn), signature, signed).then(() => true, () => false);
}

/**
 * Where a device with the keys of one turn looks for the word that the account has gone over to
 * later ones: made from one of that turn's two copy secrets (`copySecretsOf`), so there is a place for
 * each side and no key a relay sees stands for both.
 */
export async function movedKeysOf(secret: Hex): Promise<CopyKeys> {
  const own = await expand(secret, stringToBytes(MOVED_INFO), 32);
  return { rcpt: await expand(own, stringToBytes(COPY_INBOX_INFO), 32), conversation: await expand(own, stringToBytes(COPY_SEAL_INFO), 32) };
}

/** The key that word is given to the relays with: made from the same side's secret of the later turn, so whoever has the earlier one can't ask a relay to delete it. */
export async function movedSignerOf(secret: Hex): Promise<Hex> {
  return expand(secret, stringToBytes(MOVED_SIGN_INFO), 32);
}

/** The secrets of an account's sealed copies, from its master. */
export async function copySecretsOf(master: Hex): Promise<CopySecrets> {
  return { raised: await expand(master, stringToBytes(COPY_RAISED_INFO), 32), given: await expand(master, stringToBytes(COPY_GIVEN_INFO), 32) };
}

const LINES_SALT = "aHand.lines/1";

/**
 * The keys of a conversation's own lines, from the secret the conversation is written with (a
 * Hand's inbox secret, a Give's chat key). Whoever writes keeps a sealed copy of each line there, and
 * every device that has the secret reads it. The keys tie the lines to nothing else: not to the
 * inbox, not to the account's copy.
 */
export async function linesKeysOf(secret: Hex): Promise<CopyKeys> {
  const own = bytesToHex(await hmac(stringToBytes(LINES_SALT), hexToBytes(secret)));
  return { rcpt: await expand(own, stringToBytes(COPY_INBOX_INFO), 32), conversation: await expand(own, stringToBytes(COPY_SEAL_INFO), 32) };
}

const COPY_CODE_SALT = "aHand.copy.code/1";
/** How many bytes a person without an account carries from the old device to the new one. */
export const COPY_CODE_BYTES = 16;

/** 16 random bytes that stand for the account where there is none. Made anew each time the person asks for another device, not before. */
export function newCopyCode(): Hex {
  return bytesToHex(globalThis.crypto.getRandomValues(new Uint8Array(COPY_CODE_BYTES)));
}

/** The secret of the sealed copies of a person without an account: it stands where an account's `given` does. */
export async function copySecretOfCode(code: Hex): Promise<Hex> {
  if (!/^0x[0-9a-fA-F]*$/.test(code) || size(code) !== COPY_CODE_BYTES) throw new Error(`a copy's code is ${COPY_CODE_BYTES} bytes`);
  return expand(bytesToHex(await hmac(stringToBytes(COPY_CODE_SALT), hexToBytes(code))), stringToBytes(COPY_GIVEN_INFO), 32);
}
