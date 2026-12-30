import { checkEnvelope, publicKeyOf, type OutboxEntry } from "@ahand/deliver";
import type { Address, Hex } from "viem";

import { handKey, MADE_KEPT, type HandRecord, type HeldRecord, type OwnPass, type ShakenRecord } from "./db";

/**
 * What came to this device from elsewhere, made anew from the fields it may have. Whoever holds a
 * shelf's keys, or a link from device to device, can put anything there, and a record that is not
 * whole would break the list it is shown in. A record that is not what it says comes back undefined;
 * a field nobody knows here is dropped. What a record claims is not judged here.
 */

export interface HelpedRecord {
  entry: OutboxEntry;
  held?: HeldRecord;
}

const HEX32 = /^0x[0-9a-f]{64}$/i;
const SEED = /^0x[0-9a-f]{32}$/i;
const ADDRESS = /^0x[0-9a-f]{40}$/i;
const MESSAGE = /^[0-9a-f]{64}$/i;
const KEY = /^[0-9a-z-]{1,80}$/i;
/** An open short link's path, as `openKeyIn` reads it. */
const OPEN_PATH = /^\/[A-Za-z0-9_-]{12}$/;
/** The last second of 2099: a later time is no time, and one that no calendar has would break the page that says it. */
const LATEST = 4_102_444_799;

const isTime = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0 && (value as number) <= LATEST;
const isHex32 = (value: unknown): value is Hex => typeof value === "string" && HEX32.test(value);
const isAddress = (value: unknown): value is Address => typeof value === "string" && ADDRESS.test(value);
const isText = (value: unknown): value is string | undefined => value === undefined || typeof value === "string";

/** An outbox entry as another device of the person's keeps it: one that got through, with nothing of what the relays did with it. */
export function cleanEntry(value: unknown): OutboxEntry | undefined {
  const e = value as Partial<OutboxEntry> | null | undefined;
  if (!e || typeof e !== "object" || typeof e.key !== "string" || !KEY.test(e.key) || !isHex32(e.to) || !isTime(e.at)) return undefined;
  if (e.id !== undefined && (typeof e.id !== "string" || !MESSAGE.test(e.id))) return undefined;
  if (e.ms !== undefined && !isTime(Math.floor(e.ms / 1000))) return undefined;
  if (e.answerSalt !== undefined && !isHex32(e.answerSalt)) return undefined;
  try {
    const envelope = checkEnvelope(e.envelope);
    if (e.chatKey !== undefined && (!isHex32(e.chatKey) || publicKeyOf(e.chatKey).toLowerCase() !== envelope.replyTo.toLowerCase())) return undefined;
    return {
      key: e.key,
      to: e.to,
      envelope,
      ...(e.chatKey ? { chatKey: e.chatKey } : {}),
      at: e.at,
      ...(e.ms !== undefined ? { ms: Math.floor(e.ms) } : {}),
      ...(e.id !== undefined ? { id: e.id.toLowerCase() } : {}),
      relays: {},
      acks: 1,
      of: 1,
      tries: 1,
      deliveredAt: 0,
      ...(e.answerSalt ? { answerSalt: e.answerSalt } : {}),
    };
  } catch {
    return undefined;
  }
}

/** An answer with its chat key and what was held back of it, both about one conversation and one Hand. */
export function cleanAnswer(value: unknown): HelpedRecord | undefined {
  const r = value as { entry?: unknown; held?: Partial<HeldRecord> } | null | undefined;
  const entry = cleanEntry(r?.entry);
  if (!entry?.chatKey || entry.envelope.kind !== "give" || !entry.envelope.giveLink) return undefined;
  const h = r?.held;
  if (h === undefined) return { entry };
  if (h === null || typeof h !== "object" || !isAddress(h.giver) || !isTime(h.at) || !isText(h.hook) || !isText(h.gist)) return undefined;
  if ((h.sent !== undefined && !isTime(h.sent)) || (h.reply !== undefined && !isAddress(h.reply))) return undefined;
  const { hand, giveLink } = entry.envelope;
  return {
    entry,
    held: {
      id: entry.envelope.replyTo.toLowerCase(),
      hand,
      giveLink,
      giver: h.giver,
      ...(h.reply ? { reply: h.reply } : {}),
      ...(h.hook ? { hook: h.hook } : {}),
      ...(h.gist ? { gist: h.gist } : {}),
      ...(h.sent !== undefined ? { sent: h.sent } : {}),
      at: h.at,
    },
  };
}

const MODES: readonly unknown[] = ["public", "unlisted", "hidden"] satisfies HandRecord["mode"][];
/** A Hand raised on another device of the account: its words, its place in that device's book, and its own secrets where the account's keys do not repeat. */
export function cleanRaised(value: unknown): HandRecord | undefined {
  const r = value as Partial<HandRecord> | null | undefined;
  if (!r || typeof r !== "object" || typeof r.intent !== "string" || r.intent === "" || r.intent.length > 200 || !Number.isSafeInteger(r.chainId) || !isAddress(r.core) || !isAddress(r.raiser)) return undefined;
  if (typeof r.handId !== "string" || !/^\d{1,78}$/.test(r.handId) || typeof r.book !== "string" || !/^0x([0-9a-f]{2}){1,64}$/i.test(r.book) || !Number.isSafeInteger(r.n) || !MODES.includes(r.mode)) return undefined;
  if (typeof r.title !== "string" || !isText(r.content) || [r.salt, r.inboxSecret, r.replySecret, r.txHash].some((one) => one !== undefined && !isHex32(one))) return undefined;
  if ((r.seed !== undefined && (typeof r.seed !== "string" || !SEED.test(r.seed))) || (r.turn !== undefined && (!Number.isSafeInteger(r.turn) || r.turn < 1))) return undefined;
  return {
    intent: r.intent,
    raiser: r.raiser,
    chainId: r.chainId!,
    core: r.core,
    book: r.book,
    n: r.n!,
    mode: r.mode!,
    title: r.title,
    ...(r.content !== undefined ? { content: r.content } : {}),
    ...(r.salt ? { salt: r.salt } : {}),
    hand: handKey(r.chainId!, r.core, r.handId),
    handId: r.handId,
    ...(r.txHash ? { txHash: r.txHash } : {}),
    ...(r.inboxSecret ? { inboxSecret: r.inboxSecret } : {}),
    ...(r.replySecret ? { replySecret: r.replySecret } : {}),
    ...(r.seed ? { seed: r.seed } : {}),
    ...(r.turn !== undefined ? { turn: r.turn } : {}),
    status: "up",
    came: true,
  };
}

/** A Hand passed on from another device of the account. */
/** The passes a record says its device made: each a key's address and, where there is one, the path of an open short link. */
function cleanMade(value: unknown): OwnPass[] {
  if (!Array.isArray(value)) return [];
  return value.slice(-MADE_KEPT).flatMap((one: Partial<OwnPass> | null | undefined) => (isAddress(one?.key) ? [{ key: one.key.toLowerCase(), ...(typeof one.from === "string" && OPEN_PATH.test(one.from) ? { from: one.from } : {}) }] : []));
}

export function cleanShaken(value: unknown): ShakenRecord | undefined {
  const r = value as Partial<ShakenRecord> | null | undefined;
  if (!r || typeof r !== "object" || !Number.isSafeInteger(r.chainId) || !isAddress(r.core) || typeof r.handId !== "string" || !/^\d{1,78}$/.test(r.handId)) return undefined;
  if (!Number.isInteger(r.position) || r.position! < 0 || r.position! > 1000 || (r.payee !== undefined && !isAddress(r.payee)) || (r.by !== undefined && !isAddress(r.by))) return undefined;
  const hand = handKey(r.chainId!, r.core, r.handId);
  const made = cleanMade(r.made);
  return { id: `${hand}:${r.position}`, hand, chainId: r.chainId!, core: r.core, handId: r.handId, position: r.position!, ...(r.payee ? { payee: r.payee } : {}), ...(r.by ? { by: r.by } : {}), ...(made.length > 0 ? { made } : {}) };
}
