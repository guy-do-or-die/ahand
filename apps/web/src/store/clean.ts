import { checkEnvelope, publicKeyOf, type OutboxEntry } from "@ahand/deliver";
import type { Address, Hex } from "viem";

import { handKey, type HeldRecord, type ShakenRecord } from "./db";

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
const ADDRESS = /^0x[0-9a-f]{40}$/i;
const MESSAGE = /^[0-9a-f]{64}$/i;
const KEY = /^[0-9a-z-]{1,80}$/i;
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

/** A Hand passed on from another device of the account. */
export function cleanShaken(value: unknown): ShakenRecord | undefined {
  const r = value as Partial<ShakenRecord> | null | undefined;
  if (!r || typeof r !== "object" || !Number.isSafeInteger(r.chainId) || !isAddress(r.core) || typeof r.handId !== "string" || !/^\d{1,78}$/.test(r.handId)) return undefined;
  if (!Number.isInteger(r.position) || r.position! < 0 || r.position! > 1000 || (r.payee !== undefined && !isAddress(r.payee)) || (r.by !== undefined && !isAddress(r.by))) return undefined;
  const hand = handKey(r.chainId!, r.core, r.handId);
  return { id: `${hand}:${r.position}`, hand, chainId: r.chainId!, core: r.core, handId: r.handId, position: r.position!, ...(r.payee ? { payee: r.payee } : {}), ...(r.by ? { by: r.by } : {}) };
}
