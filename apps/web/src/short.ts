import {
  LinkError,
  addressFromRest,
  cardNames,
  cardReader,
  makeShortRecords,
  openPartInCard,
  openPartOf,
  openReader,
  restInOpenRecord,
  restInRecord,
  restOf,
  seenShort,
  shortAddressOf,
  shortReader,
  type SeenShort,
} from "@ahand/sdk";
import type { NostrEvent } from "@ahand/deliver";

import { keepMade, tendRead } from "./short-keep";

/**
 * The short link in this app (`@ahand/sdk` short.ts for the format, `@ahand/deliver` short.ts for
 * the relays). A pass or a raise writes the long address as always; `makeShort` then stores it on
 * the delivery relays and returns the short one, or nothing when two relays did not serve it back.
 * The records are signed by a key used once and thrown away, and each record's key is checked
 * against what it holds, so nobody can put another record in its place or have it deleted.
 * The long address is always shown too. `openShort` and `openOpenShort` turn a short link that
 * arrived back into the long address it points at; the screens then open that one exactly as
 * before.
 *
 * Relays that keep only the first event sent to one key (`first`, the configuration's
 * `firstRelays`) get the records before any other relay shows them, and are read with the rest:
 * there, nobody's events sent to the same key can come before the short link's.
 *
 * `@ahand/deliver` is loaded only when a short link is written or read, so the start page never
 * carries Nostr.
 */

export interface Short {
  /** What is copied and sent: `/<open key>` for a public Hand, `/<card key>#K` when the address shows a card, `/h/#K` otherwise. */
  link: string;
  /** What the QR code holds: `/h/#K` as digits, or the open link itself. */
  qr: string;
}

/** How long a writer waits, for each of the two steps, for two relays to take the records and serve them back before it gives the long link only: enough for a phone on a slow network. */
export const STORE_MS = 8_000;
/** How long a reader waits for any relay before it says the short link was not found. */
export const FETCH_MS = 8_000;

/** What `makeShort` takes besides the address. */
export interface MakeShort {
  /** The address hides nothing (a public Hand, passed on as it came): an open short link, with nothing after `#`. */
  open?: boolean;
  /** Relays that keep only the first event sent to one key, given the records first. */
  first?: readonly string[];
  /** Pauses of the looking after (short-keep.ts), for tests. */
  tend?: readonly number[];
}

/**
 * Stores `address` (a long address on `site`) and returns its short form. A key used once signs
 * the records and is thrown away when this function returns. The sealed records are kept on this
 * device and looked after (short-keep.ts).
 */
export async function makeShort(address: string, site: string, relays: readonly string[], options: MakeShort = {}): Promise<Short | undefined> {
  const first = options.first ?? [];
  const all = [...new Set([...first, ...relays])];
  if (all.length === 0) return undefined;
  const { blobUntil, newBlobSigner, sealBlob, storeBlobs } = await import("@ahand/deliver");
  const rest = restOf(address, site);
  // A bare address shows no card: only that it is a Hand (/h/).
  const form = openPartOf(rest) === "/h/" ? "bare" : options.open ? "open" : "card";
  const made = makeShortRecords(rest, form);
  const sign = newBlobSigner();
  const events = made.records.map((record) => sealBlob({ sign, rcpt: record.rcpt, conversation: record.conversation }, record.text));
  const stored = await storeBlobs(all, events, { timeoutMs: STORE_MS, first });
  if (!stored.ok) return undefined;
  // Not waited for: the link is ready, and its copies are seen to from here on (short-keep.ts).
  void keepMade(all, events, blobUntil(events[0]!)!, options.tend);
  return shortAddressOf(site, made);
}

/** The short link a held address carries after `#`, if it is one; throws a `LinkError` for a short link under a wrong path. */
export function shortHeld(before: string, fragment: string): SeenShort | undefined {
  return seenShort(before, fragment);
}

/**
 * A short link whose stored address no relay gave within `FETCH_MS`. Not that it ended: a link
 * carries no date, and a relay serves no record past its `expiration`, so a record that ended and
 * one a relay lost or never took look the same from here. `relays` are the ones asked; `answered`
 * is false when none of them answered at all, which is the network's failure and not the link's.
 */
export class ShortNotFound extends Error {
  override readonly name = "ShortNotFound";
  constructor(readonly relays: readonly string[] = [], readonly answered = true) {
    super("no relay gave the address this short link points at");
  }
}

function split(address: string): { before: string; fragment: string } {
  const mark = address.indexOf("#");
  return { before: address.slice(0, mark), fragment: address.slice(mark + 1) };
}

function originOf(before: string, site: string): string {
  return before === "" ? site : new URL(before).origin;
}

/**
 * The long address a short link with a key after `#` points at, put back on the site the short
 * link arrived on (or `site` when it was pasted alone), split at `#` as the link store keeps it.
 */
export async function openShort(seen: SeenShort, before: string, site: string, relays: readonly string[], options: { first?: readonly string[]; tend?: readonly number[] } = {}): Promise<{ before: string; fragment: string }> {
  const all = [...new Set([...(options.first ?? []), ...relays])];
  const { fetchBlobEvent } = await import("@ahand/deliver");
  // A card's path must name the very address the key holds: another card key before the same `#` is not this link.
  const accept = (text: string) => restInRecord(seen.key, text) !== undefined && (seen.cardKey === undefined || cardNames(seen.cardKey, text));
  let answered = false;
  const found = await fetchBlobEvent(all, shortReader(seen.key), { timeoutMs: FETCH_MS, accept, onAnswer: () => (answered = true) });
  if (found === undefined) throw new ShortNotFound(all, answered);
  const rest = restInRecord(seen.key, found.text)!;
  if (seen.cardKey && openPartOf(rest) === "/h/") throw new LinkError("malformed", "a card short link cannot point to /h/");
  void tendOpened(all, seen, found.event, options.tend);
  return split(addressFromRest(originOf(before, site), rest));
}

/** The long address an open short link (`/<open key>`, nothing after `#`) points at, put back on the site it arrived on. */
export async function openOpenShort(openKey: Uint8Array, origin: string, relays: readonly string[], options: { first?: readonly string[]; tend?: readonly number[] } = {}): Promise<{ before: string; fragment: string }> {
  const all = [...new Set([...(options.first ?? []), ...relays])];
  const { fetchBlobEvent } = await import("@ahand/deliver");
  let answered = false;
  const found = await fetchBlobEvent(all, openReader(openKey), { timeoutMs: FETCH_MS, accept: (text) => restInOpenRecord(openKey, text) !== undefined, onAnswer: () => (answered = true) });
  if (found === undefined) throw new ShortNotFound(all, answered);
  void tendRead(all, [found.event], options.tend).catch(() => {});
  return split(addressFromRest(origin, restInOpenRecord(openKey, found.text)!));
}

/** The reader's part in keeping the link: its record, and the card's where it has one, go back to the relays that lost them (short-keep.ts). */
async function tendOpened(relays: readonly string[], seen: SeenShort, event: NostrEvent, tend?: readonly number[]): Promise<void> {
  try {
    const { fetchBlobEvent } = await import("@ahand/deliver");
    const cardKey = seen.cardKey;
    const card = cardKey ? await fetchBlobEvent(relays, cardReader(cardKey), { timeoutMs: FETCH_MS, accept: (text) => openPartInCard(cardKey, text) !== undefined }) : undefined;
    await tendRead(relays, card ? [event, card.event] : [event], tend);
  } catch {
    // The link is open all the same.
  }
}
