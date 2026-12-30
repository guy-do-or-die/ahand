import { bytesToHex, concat, encodeAbiParameters, getAddress, hexToBytes, isAddress, isAddressEqual, keccak256, numberToBytes, parseEventLogs, sha256, stringToBytes, zeroHash, type Address, type Hex, type Log } from "viem";

import type { PublicClient } from "./client.js";
import { isDataOf, type Statement } from "./data.js";
import { STATEMENT } from "./describe.js";
import { SIGNALS_ABI, downLogOf, type DownLog } from "./down.js";
import { fromBase64Url, type MatchedData } from "./link.js";

/**
 * The words of a 👎 (AHandSignals `Down`'s `textHash`), kept where its readers can find them. Signals
 * never reads `textHash`: the chain keeps only what the words commit to, and the words themselves
 * travel as one record a 👎, sealed as a short link's record is (`@ahand/deliver` short.ts) under a
 * key of the Hand's own.
 *
 * Who reads them goes by what the Hand hides. A public Hand hides nothing: its words key is worked
 * out from its dataHash, which anyone reads in Core, and its `textHash` is the bare hash of the
 * words. An unlisted or hidden Hand has one secret that every holder of its link shares with the
 * raiser and that nobody else has, the salt behind `private` (describe.ts): its words key comes
 * from the salt, so only those who hold a link find and open the record, and its `textHash` is
 * keyed by the same secret, so nobody can check a guess of short words against the chain.
 *
 * A record names the 👎's transaction and the place of its event there, so a reader proves it with
 * one receipt and no search of logs (`verifyWhy`): Signals' own `Down`, of this Hand, whose
 * `textHash` these words make.
 */

/** The longest why, in characters, as the /down field takes it. */
export const WHY_MAX = 280;
/** Every record is padded to this bucket at least, so the length of the words says nothing. */
export const WHY_BUCKET = 4096;
/** A record's text begins so. */
const PREFIX = "w1.";
const LABEL = "aHand.why/1 ";
const ORDER = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
/** Domain of a keyed commitment: keccak256("aHand.down.text/1"). */
const COMMIT_DOMAIN = keccak256(stringToBytes("aHand.down.text/1"));

/** Where a Hand stands: a 👎's words are keyed to this Hand alone, not to another raised with the same salt. */
export interface WhyHand {
  chainId: number;
  core: Address;
  handId: bigint;
}

/** Who reads a Hand's whys: everyone ("public"), or whoever holds a link of the Hand ("link"). */
export type WhyMode = "public" | "link";

/** What the words of one Hand's 👎 are sealed and committed with. */
export interface WhyKeys {
  mode: WhyMode;
  /** The secret key the three below come from. */
  key: Hex;
  /** What keys `textHash` on a Hand that hides its words; none on a public Hand, whose `textHash` is the bare hash. */
  commit?: Hex;
  /** The recipient key the records are sent to, and their shared NIP-44 conversation key (`BlobReader`). */
  reader: { rcpt: Hex; conversation: Hex };
}

function labelled(label: string, ...parts: Uint8Array[]): Uint8Array {
  return sha256(concat([stringToBytes(LABEL + label), ...parts]), "bytes");
}

/** A secp256k1 secret from a label and input bytes, retrying if 0 or past the curve order (as short.ts does). */
function scalar(label: string, input: Uint8Array): Hex {
  for (let round = 0; ; ++round) {
    const value = BigInt(bytesToHex(labelled(round === 0 ? label : `${label}/${round}`, input)));
    if (value > 0n && value < ORDER) return `0x${value.toString(16).padStart(64, "0")}`;
  }
}

/**
 * The words keys of one Hand, from `ikm`: the salt of an unlisted or hidden Hand ("link"), or the
 * dataHash of a public one ("public"). The Hand's chain, Core and number go into the key.
 */
export function whyKeysOf(mode: WhyMode, ikm: Hex, hand: WhyHand): WhyKeys {
  if (!/^0x[0-9a-fA-F]{64}$/.test(ikm)) throw new Error("a words key comes from 32 bytes");
  const key = labelled("key", numberToBytes(BigInt(hand.chainId), { size: 32 }), hexToBytes(getAddress(hand.core)), numberToBytes(hand.handId, { size: 32 }), hexToBytes(ikm));
  return {
    mode,
    key: bytesToHex(key),
    ...(mode === "link" ? { commit: bytesToHex(labelled("commit", key)) } : {}),
    reader: { rcpt: scalar("rcpt", key), conversation: bytesToHex(labelled("conversation", key)) },
  };
}

/** A public Hand's words keys: anyone works them out from the dataHash Core keeps. */
export function publicWhyKeys(dataHash: Hex, hand: WhyHand): WhyKeys {
  return whyKeysOf("public", dataHash, hand);
}

function valueIn(list: readonly Statement[], name: string): Hex | undefined {
  return list.find((statement) => statement.name === name)?.value;
}

/**
 * The words keys of a Hand from what an opened link of it holds (`opened.ofHand`): the salt of an
 * unlisted or hidden Hand, or the dataHash of a public one. Undefined where the Hand hides its
 * words and the link does not carry the list behind `private`, or the root list is not there.
 */
export function whyKeysOfHand(dataHash: Hex, ofHand: MatchedData, hand: WhyHand): WhyKeys | undefined {
  if (dataHash.toLowerCase() === zeroHash) return publicWhyKeys(dataHash, hand);
  const root = ofHand.statements.find((list) => isDataOf(dataHash, list));
  if (!root) return undefined;
  const hiddenHash = valueIn(root, STATEMENT.private);
  if (hiddenHash === undefined) return publicWhyKeys(dataHash, hand);
  const hidden = ofHand.statements.find((list) => isDataOf(hiddenHash, list));
  const salt = hidden && valueIn(hidden, STATEMENT.salt);
  return salt ? whyKeysOf("link", salt, hand) : undefined;
}

/** The words as they are committed to: NFC, line ends as LF, trimmed. */
export function whyTextOf(text: string): string {
  return text.normalize("NFC").replace(/\r\n?/g, "\n").trim();
}

/**
 * What a 👎's `textHash` is for these words: zero for none; the bare keccak256 of their UTF-8 on a
 * public Hand; on one that hides its words, keccak256 of (domain, `commit`, keccak256 of the words),
 * so nobody without the Hand's link can test a guess.
 */
export function textCommitOf(text: string, commit?: Hex): Hex {
  const words = whyTextOf(text);
  if (!words) return zeroHash;
  const bare = keccak256(stringToBytes(words));
  if (!commit) return bare;
  return keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" }], [COMMIT_DOMAIN, commit, bare]));
}

/** One 👎's words as they travel: the Hand, the words, and where the 👎 stands on the chain. */
export interface WhyRecord {
  v: 1;
  /** `<chain>/<core>/<number>`. */
  hand: string;
  kind: "down";
  text: string;
  /** The 👎's transaction. */
  tx: Hex;
  /** The place of its `Down` among the logs of the block (`logIndex`). */
  log: number;
}

/** A Hand's name in a record, the same however its Core's address is written. */
export function whyHandOf(hand: WhyHand): string {
  return `${hand.chainId}/${hand.core.toLowerCase()}/${hand.handId}`;
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** The record as a blob's text: printable, without spaces. */
export function encodeWhy(record: WhyRecord): string {
  return PREFIX + base64Url(stringToBytes(JSON.stringify({ v: record.v, hand: record.hand, kind: record.kind, text: record.text, tx: record.tx.toLowerCase(), log: record.log })));
}

/** A record read back, or undefined for any text that is not one. */
export function decodeWhy(text: string): WhyRecord | undefined {
  if (!text.startsWith(PREFIX)) return undefined;
  try {
    const value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(fromBase64Url(text.slice(PREFIX.length)))) as Record<string, unknown>;
    const { v, hand, kind, text: words, tx, log } = value;
    if (v !== 1 || kind !== "down" || typeof hand !== "string" || typeof words !== "string" || typeof tx !== "string" || typeof log !== "number") return undefined;
    const [chain, core, handId, ...more] = hand.split("/");
    if (more.length > 0 || !/^[0-9]{1,15}$/.test(chain ?? "") || !isAddress(core ?? "") || !/^[0-9]{1,78}$/.test(handId ?? "")) return undefined;
    if (!/^0x[0-9a-f]{64}$/.test(tx) || !Number.isSafeInteger(log) || log < 0) return undefined;
    if (!whyTextOf(words) || [...words].length > WHY_MAX) return undefined;
    return { v, hand, kind, text: words, tx: tx as Hex, log };
  } catch {
    return undefined;
  }
}

/** Whether a record's words are this 👎's: its transaction and place, its Hand, and the `textHash` the words make. */
export function whyFits(record: WhyRecord, down: Pick<DownLog, "handId" | "textHash" | "transactionHash" | "logIndex">, commit?: Hex): boolean {
  return (
    record.tx.toLowerCase() === down.transactionHash.toLowerCase() &&
    record.log === down.logIndex &&
    BigInt(record.hand.split("/")[2]!) === down.handId &&
    down.textHash.toLowerCase() !== zeroHash &&
    textCommitOf(record.text, commit).toLowerCase() === down.textHash.toLowerCase()
  );
}

/**
 * The 👎 a record's words belong to, from its transaction's receipt: the log at its place, emitted
 * by `signals` and no other contract, Signals' `Down` of this Hand, in a transaction that went
 * through, whose `textHash` the words make. Undefined for anything else, a receipt not found
 * included.
 */
export async function verifyWhy(client: PublicClient, record: WhyRecord, at: { signals: Address; hand: WhyHand; commit?: Hex }): Promise<DownLog | undefined> {
  if (record.hand !== whyHandOf(at.hand)) return undefined;
  const receipt = await client.getTransactionReceipt({ hash: record.tx }).catch(() => undefined);
  if (!receipt || receipt.status !== "success") return undefined;
  const down = downInLogs(receipt.logs, at.signals, record.log);
  return down && whyFits(record, down, at.commit) ? down : undefined;
}

/** Signals' `Down` at one place among a receipt's logs, if that log is one. */
export function downInLogs(logs: readonly Log[], signals: Address, logIndex: number): DownLog | undefined {
  const log = logs.find((one) => one.logIndex === logIndex && isAddressEqual(one.address, signals));
  if (!log) return undefined;
  const [parsed] = parseEventLogs({ abi: SIGNALS_ABI, logs: [log], eventName: "Down", strict: true });
  return parsed ? downLogOf(parsed) : undefined;
}
