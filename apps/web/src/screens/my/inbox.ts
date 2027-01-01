import { nostrTransport, publicKeyOf, sameHand, type Envelope, type GiveTransport, type HandRef, type Meta, type SignedReply } from "@ahand/deliver";
import { fromText, getHandFor, giveHash, LinkError, openAddress, openLink, UntrustedCore, type Hand, type LinkHead, type OpenedLink } from "@ahand/sdk";
import { useSyncExternalStore } from "react";
import { keccak256, stringToBytes, type Address, type Hex } from "viem";

import { CLIENTS } from "../../chain";
import { config } from "../../config";
import { watchKey } from "../../notify";
import { onWake } from "../../shell/wake";
import { onWhoChange } from "../../wallet/who";
import { openLines } from "../../store/copies";
import { ANY_TALK, deviceClock, forHand, get, markAccepted, MOST_TALKS, put, putIfAbsent, remove, type InboxRecord } from "../../store/db";
import { placeOf } from "../give/conversation";
import { sendToInbox } from "../give/deliver";
import { hear, keepHeard } from "../give/heard";
import { OPTIONS } from "./place";
import { readBook, type ReadBook } from "./reads";

/**
 * The raiser's side of delivery: this tab listens on each unlocked Hand's
 * inbox key through packages/deliver. A "give" envelope is written to the device's `inbox` store
 * (a give link holds no secret by format) and judged by Core only when shown. A "note" (a
 * giver's message in the conversation) is written to the device's `heard` store when it first
 * arrives (give/heard.ts), under the Hand and that giver's chat key, once the device holds an
 * answer from that key; until then it lives in this tab. The raiser's own replies are outbox
 * entries (`reply`), as the giver's are. So a conversation read here is on the device, and what
 * the relays send again is known by its id.
 *
 * One record per Give: the give link is opened and the
 * record kept under `giveHash(hand, give)`, the id /thank looks it up by, and written only if
 * absent. A relay sends its stored wraps again to every new subscription, so the same Give comes
 * back in every session; its first-seen time stays the one of the first session. A link that
 * cannot be opened now (the network is away) is kept under its message id until it opens, and is
 * then moved to its giveHash with its first-seen time. When two records turn out to be one Give,
 * the earliest first-seen time stands; nothing ever writes a later one over it.
 *
 * Each Hand is listened on for the life of the tab: the session that unlocked it. Whether each
 * relay has answered the read of a Hand's inbox in full, with nothing of it cut, is kept too
 * (reads.ts, from the transport's own word), because only then may the screen say that nothing
 * has arrived.
 *
 * The raiser's role has a transport of its own: all of the tab's Hands are read over one
 * connection to each relay, and a Give's chat key, the giver's role (give/deliver.ts), over
 * another. One filter naming both would tell a relay, in so many words, that whoever raised these
 * Hands also answered those (docs/delivery.md, "What a relay sees").
 */

let transport: GiveTransport | undefined;
let reads: ReadBook | undefined;
/** `handKey` → the inbox key listened on, how to stop, and what to do once a genuine message is read there. */
const listening = new Map<string, { inbox: Hex; stop: () => void; read: (wrap: string) => void }>();
/** `handKey` → answers that arrived and are not in the store yet. */
const storing = new Map<string, number>();
/** Conversations with messages that live in this tab only: the device holds no answer from their key yet. */
const unkept = new Map<string, Set<string>>();
const listeners = new Set<() => void>();
let version = 0;
let stored = 0;

function emit(): void {
  version++;
  for (const listener of listeners) listener();
}

/** The relays this build names, each once; with none, no answer can arrive here by itself. */
export const RELAYS = [...new Set(config.relays)];

/** The raiser's transport: never the giver's (see above). */
function carrier(): GiveTransport {
  reads ??= readBook(emit);
  if (!transport) {
    const made = nostrTransport(RELAYS);
    transport = made;
    // The network may have changed under the page: ask each connection for a sign of life.
    onWake(() => made.check());
  }
  return transport;
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Re-renders the caller when anything here changes: an answer, a thread line, a relay's read. */
export function useInboxVersion(): number {
  return useSyncExternalStore(subscribe, () => version, () => version);
}

/** A number that changes only when an answer was written to the store: the cue to read it again. */
export function useStoredVersion(): number {
  return useSyncExternalStore(subscribe, () => stored, () => stored);
}

/* ───────────────────────────────────────────── one record per Give ── */

/** How a give link is opened here: the Hand's terms as Core keeps them, from `hands(id)`. */
export type GetHand = (head: LinkHead) => Promise<Hand>;

/** `getHandFor` over the build's trusted Cores, each Hand read once per tab (its terms never change). */
function cachedGetHand(): GetHand {
  const read = getHandFor(CLIENTS, config.cores.trusted);
  const cache = new Map<string, Promise<Hand>>();
  return (head) => {
    const key = `${head.chainId}:${head.core.toLowerCase()}:${head.handId}`;
    let hand = cache.get(key);
    if (!hand) {
      hand = read(head);
      cache.set(key, hand);
      hand.catch(() => cache.delete(key)); // a failed read (offline) is asked again next time
    }
    return hand;
  };
}

let handTerms: GetHand | undefined;
let intakes: Promise<unknown> = Promise.resolve();
function defaultGetHand(): GetHand {
  handTerms ??= cachedGetHand();
  return handTerms;
}

/** Who signed the Give a kept give link carries, read with the Hand's terms this tab holds; undefined where it does not open. */
export async function signerOf(giveLink: string): Promise<Address | undefined> {
  try {
    return (await openGiveLink(giveLink, defaultGetHand())).signedGive?.give.signer;
  } catch {
    return undefined;
  }
}

/** Opens a give link as it travels: a whole address (with `#`) or the bare link text. */
export function openGiveLink(text: string, getHand: GetHand): Promise<OpenedLink> {
  const trimmed = text.trim();
  return trimmed.includes("#") ? openAddress(trimmed, getHand, OPTIONS) : openLink(fromText(trimmed), getHand, OPTIONS);
}

/**
 * What makes one copy of a Give: its signatures (the Give's two and every Shake's). A giveHash
 * covers the Give's terms, not its signatures, so a link with a broken confirmation can carry the
 * same giveHash as the good one. Such a copy is kept apart, never in the good one's place.
 */
export function copyOf(opened: OpenedLink): string {
  const signed = opened.signedGive;
  return [signed?.keySig ?? "", signed?.giverSig ?? "", ...opened.signedShakes.map((s) => s.keySig)].join(":").toLowerCase();
}

/** The id a further copy of a Give is kept under, beside the giveHash the first copy holds. */
function copyId(hand: string, id: Hex, copy: string): string {
  return `${hand}:${id}:${keccak256(stringToBytes(copy)).slice(2, 18)}`;
}

/**
 * Writes `record` only if no record has its id; resolves with the record the store keeps.
 * A record already there keeps its first-seen time; only the giver's words, their time and the
 * chat key, which a pasted copy lacks, are filled in from a delivered one. A chat key other than
 * the first is kept beside it (`talks`): which of them is the giver's own cannot be told here.
 */
export async function keepOnce(record: InboxRecord): Promise<InboxRecord> {
  if (await putIfAbsent("inbox", record)) return record;
  const before = await get("inbox", record.id);
  if (!before) return record; // removed meanwhile (moved to its giveHash by another tab): nothing to fill
  const fill: Partial<InboxRecord> = {};
  // A record read without its key holds its words sealed: they are not missing.
  if (!before.words && !before.sealed && record.words) fill.words = record.words;
  // A record an earlier build kept has no time of the helper's: the relays' copy brings it.
  if (before.pos === undefined && record.pos !== undefined) fill.pos = Math.min(record.pos, before.firstSeen);
  if (!before.replyTo && record.replyTo) fill.replyTo = record.replyTo;
  const [talk, had] = [record.replyTo?.toLowerCase(), before.talks ?? []];
  if (talk && before.replyTo && before.replyTo.toLowerCase() !== talk && !had.includes(talk) && !had.includes(ANY_TALK)) fill.talks = [...had, had.length < MOST_TALKS ? talk : ANY_TALK];
  if (Object.keys(fill).length === 0) return before;
  const filled = { ...before, ...fill };
  await put("inbox", filled);
  return filled;
}

/**
 * Keeps one opened copy of a Give, written once: under its giveHash (the id /thank looks it up by)
 * when that id is free or already holds this same copy, else under the copy's own id. Resolves
 * with the record the store keeps for this copy; its first-seen time is never written over.
 */
export async function keepCopy(record: Omit<InboxRecord, "id">, opened: OpenedLink, getHand: GetHand): Promise<InboxRecord> {
  const id = giveHash(opened.hand, opened.signedGive!.give);
  if (await putIfAbsent("inbox", { ...record, id })) return { ...record, id };
  const there = await get("inbox", id);
  const copy = copyOf(opened);
  let same = false;
  if (there) {
    try {
      same = copyOf(await openGiveLink(there.giveLink, getHand)) === copy;
    } catch {
      same = false; // the kept link no longer opens: this copy is kept apart
    }
  }
  return keepOnce({ ...record, id: same || !there ? id : copyId(record.hand, id, copy) });
}

/** Whether a record is kept under a message id (`hand:messageId`): its link had not opened when it came. */
export function isProvisional(record: InboxRecord): boolean {
  const rest = record.id.startsWith(`${record.hand}:`) ? record.id.slice(record.hand.length + 1) : undefined;
  return rest !== undefined && rest !== "" && !rest.includes(":");
}

/**
 * Moves a record kept under a message id to its copy's own id, once the link opens. The earliest
 * first-seen time stands: the provisional record goes only when the record kept now carries a time
 * as early as its own; otherwise both stay and every reader takes the earlier one.
 */
export async function rekey(provisional: InboxRecord, opened: OpenedLink, getHand: GetHand = defaultGetHand()): Promise<InboxRecord> {
  if (!opened.signedGive) return provisional;
  const { id: _old, ...rest } = provisional;
  const kept = await keepCopy(rest, opened, getHand);
  if (kept.id !== provisional.id && kept.firstSeen <= provisional.firstSeen) await remove("inbox", provisional.id);
  return kept;
}

export const MAX_PROVISIONAL_PER_HAND = 50;

/** Parses `handKey(chainId, core, handId)` into a HandRef, or undefined if malformed. */
export function handRefOf(hand: string): HandRef | undefined {
  const parts = hand.split(":");
  if (parts.length !== 3) return undefined;
  const [chainText, core, handId] = parts;
  if (!chainText || !/^[1-9][0-9]*$/.test(chainText)) return undefined;
  if (!core || !/^0x[0-9a-f]{40}$/i.test(core)) return undefined;
  if (!handId || !/^[0-9]{1,78}$/.test(handId)) return undefined;
  const chainId = Number(chainText);
  return Number.isSafeInteger(chainId) ? { chainId, core: core as Hex, handId } : undefined;
}

/** One delivered "give" envelope into the store: one record per copy of a Give, written once. */
export async function intake(hand: string, envelope: Envelope, { id: messageId, wrap, at, live }: Pick<Meta, "id" | "wrap" | "at" | "live">, getHand: GetHand = defaultGetHand()): Promise<InboxRecord | undefined> {
  if (envelope.kind !== "give" || !envelope.giveLink) return undefined;
  const expected = handRefOf(hand);
  if (
    expected &&
    (envelope.hand.chainId !== expected.chainId ||
      envelope.hand.core.toLowerCase() !== expected.core.toLowerCase() ||
      envelope.hand.handId !== expected.handId)
  ) {
    return undefined;
  }
  const now = deviceClock();
  const record: InboxRecord = {
    id: `${hand}:${messageId}`,
    hand,
    giveLink: envelope.giveLink,
    firstSeen: now,
    pos: placeOf({ at, live }, now),
    ...(envelope.text ? { words: envelope.text } : {}),
    replyTo: envelope.replyTo,
    wrap,
  };
  let opened: OpenedLink | undefined;
  try {
    opened = await openGiveLink(envelope.giveLink, getHand);
  } catch (error) {
    // Permanently invalid links or untrusted Cores are dropped before storage.
    if (error instanceof LinkError || error instanceof UntrustedCore) return undefined;
    opened = undefined; // offline or transient RPC error: kept under its message id
  }
  const provisional = await get("inbox", record.id);
  if (opened && !opened.signedGive) return undefined;
  if (!opened?.signedGive) {
    if (provisional) return provisional;
    if ((await forHand("inbox", hand)).filter(isProvisional).length >= MAX_PROVISIONAL_PER_HAND) return undefined;
    return keepOnce(record);
  }
  if (
    expected &&
    (opened.head.chainId !== expected.chainId ||
      opened.head.core.toLowerCase() !== expected.core.toLowerCase() ||
      opened.head.handId.toString() !== expected.handId)
  ) {
    return undefined;
  }
  // An earlier session kept it under its message id: its first-seen time comes along.
  if (provisional) return rekey(provisional, opened, getHand);
  const { id: _message, ...rest } = record;
  return keepCopy(rest, opened, getHand);
}

/**
 * Starts listening on a Hand's inbox, once per tab. `hand` is the store's `handKey`. With no
 * `since`, the relays send every wrap they keep: an answer sent while this device was away still
 * arrives, and the store keeps one record per Give whatever comes again.
 */
export function listenOn(hand: string, secret: Hex, getHand?: GetHand): void {
  if (listening.has(hand) || RELAYS.length === 0) return;
  const inbox = publicKeyOf(secret);
  const wire = carrier();
  const ref = handRefOf(hand);
  // What comes next may ring again (notify.ts).
  const read = (wrap: string) => void watchKey("raiser", secret, { read: wrap });
  reads!.expect(inbox); // before listening, so its first answer is counted
  const stop = wire.listen(
    secret,
    (envelope: Envelope, from: Hex, meta) => {
      if (envelope.kind === "give" && envelope.giveLink) {
        storing.set(hand, (storing.get(hand) ?? 0) + 1);
        // One at a time in this tab, so two copies of one Give never race to be first.
        intakes = intakes
          .then(() => intake(hand, envelope, meta, getHand))
          .then(() => keepThreads(hand)) // the notes that came before their answer are the device's now
          .catch(() => undefined) // storage refused: the answer is lost on reload, like everything else in a private window
          .finally(() => {
            storing.set(hand, storing.get(hand)! - 1);
            stored++;
            emit();
          });
      } else if (envelope.kind === "note" && envelope.text) {
        const message = { id: meta.id, text: envelope.text, at: meta.at, live: meta.live };
        // In the same line as the answers: a note that follows its answer finds the answer stored.
        intakes = intakes
          .then(() => hearNote(hand, from, message, () => listening.get(hand)?.stop === stop))
          .then((genuine) => genuine && read(meta.wrap))
          .catch(() => undefined);
      }
    },
    undefined,
    { ...(ref ? { hand: ref } : {}), onRelay: (relayRead) => reads?.mark(inbox, relayRead) },
  );
  listening.set(hand, { inbox, stop, read });
  emit();
  for (const record of unread.get(hand)?.values() ?? []) void accept(record).catch(() => undefined);
  unread.delete(hand);
}

/**
 * Stops listening on every inbox this tab has open and forgets what it read of them. An inbox is
 * read with its Hand's key, which belongs to the account that unlocked it: when that account
 * leaves, the tab must not go on receiving and storing its answers.
 */
export function stopListening(): void {
  if (listening.size === 0) return;
  for (const { inbox, stop } of listening.values()) {
    stop();
    reads?.forget(inbox);
  }
  listening.clear();
  unread.clear();
  unkept.clear();
  emit();
}

onWhoChange((left) => {
  if (left) stopListening();
});

/** The id of the conversation under one answer (store/db.ts `HeardRecord.thread`): the Hand and the giver's chat key. */
export function threadKey(hand: string, peer: string): string {
  return `${hand}|${peer.toLowerCase()}`;
}

/** The answers the device holds whose giver writes from `peer`. */
async function answersBy(hand: string, peer: string): Promise<InboxRecord[]> {
  const key = peer.toLowerCase();
  return (await forHand("inbox", hand).catch(() => [])).filter((record) => record.replyTo?.toLowerCase() === key);
}

/** Answers Core accepted while their Hand's keys were not confirmed yet, by Hand and gift wrap: what was read is said with those keys. */
const unread = new Map<string, Map<string, InboxRecord>>();

/**
 * Core said yes to an answer: kept with its record, true once it is. The first time it does on this
 * device the raiser has read something genuine, which anything else that reaches the inbox is not.
 * That is said first and kept after, so a page closed in between says it again and never loses it.
 */
export async function accept(record: InboxRecord): Promise<boolean> {
  if (record.wrap) {
    const inbox = listening.get(record.hand);
    if (!inbox) {
      unread.set(record.hand, (unread.get(record.hand) ?? new Map()).set(record.wrap, record));
      return false;
    }
    const kept = await get("inbox", record.id);
    if (!kept) return false;
    if (!kept.accepted) inbox.read(record.wrap);
  }
  await markAccepted(record.id);
  return true;
}

/**
 * One giver's note. It is written to the device only when the device holds an answer from the
 * same chat key: anyone who knows a Hand's inbox key can write to it, and what no answer card
 * would ever show is not kept beyond this tab. True for a note this device did not have, under an
 * answer Core accepted: anyone can send an answer Core refuses and write under it. One whose turn
 * came when the tab no longer listened (`stands`) is let go of: its account has left, and the relays
 * send it again once it is back.
 */
async function hearNote(hand: string, from: Hex, message: { id: string; text: string; at: number; live: boolean }, stands: () => boolean): Promise<boolean> {
  const thread = threadKey(hand, from);
  const answers = await answersBy(hand, from);
  const keep = answers.length > 0;
  if (!stands()) return false;
  if (!keep) unkept.set(hand, (unkept.get(hand) ?? new Set()).add(from.toLowerCase()));
  return (await hear(thread, message, keep, stands)) && answers.some((record) => record.accepted);
}

/** Writes to the device the conversations of this Hand that waited in this tab for their answer. */
async function keepThreads(hand: string): Promise<void> {
  const waiting = unkept.get(hand);
  if (!waiting || waiting.size === 0) return;
  for (const peer of [...waiting]) {
    if ((await answersBy(hand, peer)).length === 0) continue;
    waiting.delete(peer);
    await keepHeard(threadKey(hand, peer));
  }
}

/**
 * How the read of a Hand's inbox stands: relays that answered it in full, relays that could not
 * be read, and whether an answer that arrived is still on its way into the store. Undefined
 * until this tab listens on it.
 */
export function readOf(hand: string): { read: number; failed: number; storing: boolean } | undefined {
  const marks = reads?.marksOf(listening.get(hand)?.inbox ?? "");
  return marks && { ...marks, storing: (storing.get(hand) ?? 0) > 0 };
}

/**
 * Sends the raiser's reply as a "note" to the giver's chat key, from the Hand's inbox key, so the
 * giver can answer back into the same inbox.
 *
 * It goes through the outbox, as the giver's lines do (give/deliver.ts): written down before it is
 * sent, on screen from that moment, and tried again with growing pauses until enough relays hold
 * it, on any page of the site and after a reload. The inbox key signs the wrap here and is not
 * written down (`keepKey: false`): the entry holds the wrap, and a retry needs no key, so it goes
 * on while the Hand is locked. Resolves once it is written down and tried once; rejects when it
 * could not be written down.
 *
 * With `signedReply` (give/signed-reply.ts `signedReplyFor`) the note carries the reply key's signature that the
 * raiser replied to this helper: signed in the page with the key it already holds, no wallet asked.
 */
export async function reply(ref: HandRef, secret: Hex, to: Hex, text: string, signedReply?: SignedReply): Promise<void> {
  await sendToInbox(to, { v: 1, kind: "note", hand: ref, text, ...(signedReply ? { signedReply } : {}) }, secret, { keepKey: false });
  void openOwnLines(ref, secret);
}

/** The raiser's own lines about a Hand, written on any of their devices: read here, and this device's given to the others (store/copies.ts). */
export function openOwnLines(ref: HandRef, secret: Hex): Promise<void> {
  return openLines(secret, (entry) => entry.envelope.kind === "note" && entry.chatKey === undefined && sameHand(entry.envelope.hand, ref)).catch(() => undefined);
}
