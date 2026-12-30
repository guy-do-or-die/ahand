import { bytesToHex, getAddress, keccak256, pad, size, stringToBytes, zeroHash, type Address, type Hex } from "viem";

import type { AddressShape, OpenedAddress } from "./address.js";
import { dataHashOf, isDataOf, normalizeText, type Statement } from "./data.js";
import { packAttachments, type Attachments, type MatchedData, type OpenedLink } from "./link.js";
import type { Hand } from "./types.js";

/**
 * A Hand's description as this build writes it: lists of statements (`data.ts`) whose names are
 * this application's, not Core's and not the link format's.
 *
 *   title      the hash of the title's text
 *   content    the hash of the details' text
 *   salt       32 random bytes: the dataHash on the chain then confirms no guess of the words
 *   private    the dataHash of a second, hidden list (unlisted and hidden Hands)
 *   inbox.n1   the Hand's inbox: a 32-byte x-only public key replies are wrapped to (NIP-17)
 *   reply.a1   the address of the Hand's reply key, which signs the raiser's replies (reply.ts),
 *              as a 32-byte word; always in the root list, so checking a reply opens nothing
 *
 * Three ways to arrange them, by what stands before `#` (docs/links.md):
 *
 *   public    {title, content, inbox.n1, reply.a1}; the list and both texts in `d`   described address
 *   unlisted  {title, private, reply.a1} and the title in `d`;
 *             private = dataHash {content, salt, inbox.n1}, carried with the details inside the link
 *   hidden    {private, reply.a1}; private = dataHash {title, content, salt, inbox.n1};
 *             both lists and both texts inside the link                         bare address
 *
 * Every word of an unlisted or hidden Hand stands behind the salt, so publishing the root list
 * (Signals' `mintThank`, down.ts) confirms no guess: only an unlisted title, already in `d`,
 * stands in it as a bare hash.
 *
 * A writer of an unlisted (or public) link passes the public part to the encoder as
 * `options.publicPart`, because a link proves its attachments against the Hand together with them:
 *
 *   const d = describeHand({ mode: "unlisted", title, content, inbox });
 *   const publicPart = d.publicPart && packAttachments(d.publicPart);
 *   const link = await encodeLive({ domain, hand, signedShakes: [], seed, attachments: d.linkPart }, { ...options, publicPart });
 *   const address = toAddress({ site, link, shape: d.shape, publicPart: d.publicPart }, options);
 */

/** The names of the statements in a Hand's description. */
export const STATEMENT = {
  title: "title",
  content: "content",
  salt: "salt",
  private: "private",
  inbox: "inbox.n1",
  reply: "reply.a1",
} as const;

/**
 * A public description whose `d` would be longer than the application allows (`publicPartMaxChars`;
 * `PUBLIC_PART_MAX_CHARS` in `@ahand/sdk/app`). Nothing was raised: shorten the words, or
 * describe the Hand unlisted or hidden, where the details ride after `#`.
 */
export class DescriptionTooLarge extends Error {
  override readonly name = "DescriptionTooLarge";
  /** Characters of base64url the `d` part would take (one byte each in the address: all ASCII). */
  readonly chars: number;
  /** The most it may take, in the same characters. */
  readonly max: number;

  constructor(chars: number, max: number) {
    super(`a public description takes ${chars} characters of d before #, more than ${max}`);
    this.chars = chars;
    this.max = max;
  }
}

/** The characters of base64url, unpadded, that `n` bytes take. */
const base64UrlLength = (n: number) => Math.ceil((n * 4) / 3);

/** How much of a description stands before `#`: all of it, the title, or nothing. */
export type DescribeMode = "public" | "unlisted" | "hidden";

/** What `describeHand` takes: the raiser's words and who may see them. */
export interface Description {
  mode: DescribeMode;
  title: string;
  content?: string;
  /** The Hand's inbox: a 32-byte x-only public key (`inbox.n1`). */
  inbox?: Hex;
  /** The address of the Hand's reply key (`reply.a1`), in the root list whatever the mode. */
  reply?: Address;
  /** Unlisted and hidden only; a fresh random one when left out. A public Hand takes none. */
  salt?: Hex;
}

/** What `describeHand` returns: the hash for Core and the two parts for the link. */
export interface Described {
  /** What the raiser gives Core at `raise`. */
  dataHash: Hex;
  /** The address shape the raiser's links take. */
  shape: AddressShape;
  /** The link part: what rides after `#`, inside the link. */
  linkPart?: Attachments;
  /** The public part: what rides before `#`, in `d`, where a site and preview robots see it. */
  publicPart?: Attachments;
  /** The salt used (unlisted and hidden), for the raiser's own list on this device. */
  salt?: Hex;
}


/** The value of a statement about a text that is already normalised: the hash of its bytes. */
function textHash(text: string): Hex {
  return keccak256(stringToBytes(text));
}

function freshSalt(): Hex {
  return bytesToHex(globalThis.crypto.getRandomValues(new Uint8Array(32)));
}

function word32(value: Hex, what: string): Hex {
  if (!/^0x[0-9a-fA-F]*$/.test(value) || size(value) !== 32) throw new Error(`${what} is 32 bytes`);
  return value.toLowerCase() as Hex;
}

/** What an application allows a description to take. */
export interface DescribeLimits {
  /**
   * The most characters the `d` part of a public address may take (base64url, after packing);
   * left out, no limit. A site has one: whatever stands before `#` travels in a request line its
   * server must take (`PUBLIC_PART_MAX_CHARS` in `@ahand/sdk/app`).
   */
  publicPartMaxChars?: number;
}

/**
 * The statements, texts and dataHash of a new Hand's description, arranged for its mode. Texts
 * are normalised here; an empty details text counts as none. A public description whose `d` would
 * pass `limits.publicPartMaxChars` throws `DescriptionTooLarge`; unlisted and hidden have no such limit
 * here (an unlisted title is bounded only by what the address carries).
 */
export function describeHand(d: Description, limits: DescribeLimits = {}): Described {
  const title = normalizeText(d.title);
  if (title.trim() === "") throw new Error("a Hand's title is not empty");
  const content = d.content === undefined ? undefined : normalizeText(d.content);
  const told = content === undefined || content === "" ? undefined : content;
  const inbox = d.inbox === undefined ? undefined : word32(d.inbox, "an inbox key");

  const titled: Statement = { name: STATEMENT.title, value: textHash(title) };
  const detailed: Statement[] = told === undefined ? [] : [{ name: STATEMENT.content, value: textHash(told) }];
  const inboxed: Statement[] = inbox === undefined ? [] : [{ name: STATEMENT.inbox, value: inbox }];
  const replied: Statement[] = d.reply === undefined ? [] : [{ name: STATEMENT.reply, value: replyWord(d.reply) }];
  // One text may stand behind two statements (details that repeat the title) and is attached once,
  // in the public part or the link: an address in which it stood twice would not open.
  const texts = (...list: (string | undefined)[]) => [...new Set(list.filter((text): text is string => text !== undefined))];

  if (d.mode === "public") {
    // Everything is public, so there is nothing for a salt to hide.
    if (d.salt !== undefined) throw new Error("a public Hand takes no salt");
    const list = [titled, ...detailed, ...inboxed, ...replied];
    const publicPart: Attachments = { statements: [list], texts: texts(title, told) };
    const chars = base64UrlLength(packAttachments(publicPart).length);
    if (limits.publicPartMaxChars !== undefined && chars > limits.publicPartMaxChars) throw new DescriptionTooLarge(chars, limits.publicPartMaxChars);
    return { dataHash: dataHashOf(list), shape: "described", publicPart };
  }

  const salt = word32(d.salt ?? freshSalt(), "a salt");
  const salted: Statement = { name: STATEMENT.salt, value: salt };
  if (d.mode === "unlisted") {
    const hidden = [...detailed, salted, ...inboxed];
    const shown: Statement[] = [titled, { name: STATEMENT.private, value: dataHashOf(hidden) }, ...replied];
    return {
      dataHash: dataHashOf(shown),
      shape: "described",
      publicPart: { statements: [shown], texts: [title] },
      linkPart: { statements: [hidden], texts: texts(told === title ? undefined : told) },
      salt,
    };
  }
  if (d.mode === "hidden") {
    // The words sit behind the salt as well: the root list is the one a Hand shows Signals
    // (down.ts), and an unsalted text hash there would let anyone test a guess of the words.
    const hidden = [titled, ...detailed, salted, ...inboxed];
    const root: Statement[] = [{ name: STATEMENT.private, value: dataHashOf(hidden) }, ...replied];
    return { dataHash: dataHashOf(root), shape: "bare", linkPart: { statements: [root, hidden], texts: texts(title, told) }, salt };
  }
  throw new Error(`no such mode: ${String((d as { mode: unknown }).mode)}`);
}

/** What `readDescription` returns: the raiser's words, as far as they arrived. */
export interface ReadDescription {
  /**
   * `none`: the Hand has no description (dataHash 0). `attached`: every word its lists name
   * arrived and matched the dataHash Core keeps. `lost`: the Hand has one and it did not all
   * arrive; whatever did is still returned. A lost description is never shown as an empty Hand.
   */
  status: "none" | "attached" | "lost";
  title?: string;
  content?: string;
  inbox?: Hex;
  /** The address of the Hand's reply key, read from the root list only, and not from one too long for a Down (`MOST_STATEMENTS_FOR_REPLY`). */
  reply?: Address;
}

/** An address as a statement's 32-byte word: its 20 bytes, left-padded with zeros. */
function replyWord(address: Address): Hex {
  if (!/^0x[0-9a-fA-F]{40}$/.test(address)) throw new Error("a reply key's address is 20 bytes");
  return pad(address.toLowerCase() as Hex, { size: 32 });
}

/**
 * The longest root list whose reply key is read. A Down on the raiser shows Signals the whole list,
 * 64 bytes a statement, and `checkReply` says nothing of its length: past about 2 030 statements no
 * transaction carries that Down, so the replies such a key signs promise what cannot be done. This
 * stands far below, with room for a smart account's own bytes, and far above any list written here.
 */
export const MOST_STATEMENTS_FOR_REPLY = 256;

/** The address a `reply.a1` word holds, or undefined when its first 12 bytes are not zero. */
function replyAddressOf(word: Hex): Address | undefined {
  return /^0x0{24}[0-9a-fA-F]{40}$/.test(word) ? getAddress(`0x${word.slice(26)}`) : undefined;
}

function valueIn(lists: readonly Statement[][], name: string): Hex | undefined {
  for (const list of lists) {
    const found = list.find((statement) => statement.name === name);
    if (found) return found.value;
  }
  return undefined;
}

/**
 * The Hand's description, from `opened.ofHand` only: what hangs on the dataHash Core keeps for
 * the Hand. Lists a shaker hung on its own Shake are never read here (they are not the raiser's
 * words). Reads the root list and, if it names one, the hidden list behind `private`.
 */
export function readDescription(opened: OpenedLink): ReadDescription {
  return readDescriptionOf(opened.hand, opened.ofHand);
}

/**
 * The same reader for a Hand and the data matched against its dataHash, where there is no opened
 * link: a described address's `d` (`viewOf`'s `publicPart`), on the Hand's page and in a preview
 * server's cards.
 */
export function readDescriptionOf(hand: Pick<Hand, "dataHash">, matched: MatchedData): ReadDescription {
  if (hand.dataHash.toLowerCase() === zeroHash) return { status: "none" };
  return readOfHand(hand.dataHash, matched);
}

function readOfHand(dataHash: Hex, ofHand: MatchedData): ReadDescription {
  const root = ofHand.statements.find((list) => isDataOf(dataHash, list));
  if (!root) return { status: "lost" };
  const hiddenHash = valueIn([root], STATEMENT.private);
  const hidden = hiddenHash === undefined ? undefined : ofHand.statements.find((list) => isDataOf(hiddenHash, list));
  const lists = hidden ? [root, hidden] : [root];

  const textOf = (value: Hex | undefined) =>
    value === undefined ? undefined : ofHand.texts.find((text) => textHash(text) === value.toLowerCase());
  const titleValue = valueIn(lists, STATEMENT.title);
  const contentValue = valueIn(lists, STATEMENT.content);
  const title = textOf(titleValue);
  const content = textOf(contentValue);
  const inbox = valueIn(lists, STATEMENT.inbox);
  const replyValue = root.length > MOST_STATEMENTS_FOR_REPLY ? undefined : valueIn([root], STATEMENT.reply);
  const reply = replyValue === undefined ? undefined : replyAddressOf(replyValue);

  const whole =
    (hiddenHash === undefined || hidden !== undefined) &&
    (titleValue === undefined || title !== undefined) &&
    (contentValue === undefined || content !== undefined);
  const result: ReadDescription = { status: whole ? "attached" : "lost" };
  if (title !== undefined) result.title = title;
  if (content !== undefined) result.content = content;
  if (inbox !== undefined) result.inbox = inbox;
  if (reply !== undefined) result.reply = reply;
  return result;
}

/**
 * Whether a shaker may write a link received in one shape in another: the same shape, or bare.
 * Never one that shows more, which would publish what the raiser hid; bare is the one shape that hides more, and the
 * one a QR code always takes.
 */
export function canReshape(from: AddressShape, to: AddressShape): boolean {
  return from === to || to === "bare";
}

/**
 * What a shaker passes on with the next link, in `shape`: the same attachments in the same places,
 * or for a bare address everything inside. Use it as
 *
 *   const carry = carryFor(opened, shape);
 *   const publicPart = carry.publicPart && packAttachments(carry.publicPart);
 *   const { link } = await shake(opened, terms, { ...options, publicPart }, carry.linkPart);
 *   const address = toAddress({ site, link, shape, publicPart: carry.publicPart }, options);
 */
export function carryFor(opened: OpenedAddress, shape: AddressShape): { linkPart: Attachments; publicPart?: Attachments } {
  const from = opened.seen.shape;
  if (!canReshape(from, shape)) throw new Error(`a link received ${from} cannot be passed on ${shape}: that would show what was hidden`);
  const linkPart: Attachments = { statements: [...opened.linkPart.statements], texts: [...opened.linkPart.texts] };
  if (shape === from) {
    return shape === "described"
      ? { linkPart, publicPart: { statements: [...opened.publicPart.statements], texts: [...opened.publicPart.texts] } }
      : { linkPart };
  }
  return {
    linkPart: {
      statements: [...linkPart.statements!, ...opened.publicPart.statements],
      texts: [...linkPart.texts!, ...opened.publicPart.texts],
    },
  };
}

