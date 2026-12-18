import { LinkError, addressFromRest, fullBlobReader, newShortKey, openBlobReader, openPartOf, restOf, seenShort, toShortAddress, type SeenShort } from "@ahand/sdk";
import type { NostrEvent } from "@ahand/deliver";

import { keepMade, tendRead } from "./short-keep";

/**
 * The short link in this app (`@ahand/sdk` short.ts for the format, `@ahand/deliver` short.ts for
 * the relays). A pass or a raise writes the long address as always; `makeShort` then stores it on
 * the delivery relays using an ephemeral author keypair (`sign` discarded immediately) and returns
 * the short one, or nothing when two relays did not serve it back.
 * The long address is always shown too. `openShort` turns a short link that arrived back into the
 * long address it points at; the screens then open that one exactly as before.
 *
 * `@ahand/deliver` is loaded only when a short link is written or read, so the start page never
 * carries Nostr.
 */

export interface Short {
  /** What is copied and sent: `/<author>#K` when the address shows a card, `/h/#<author+K>` otherwise. */
  link: string;
  /** What the QR code holds: `/h/#<author+K>` as digits. */
  qr: string;
}

/** How long a writer waits for two relays to serve the blob back before it gives the long link only. */
export const STORE_MS = 3_000;
/** How long a reader waits for any relay before it says the short link was not found. */
export const FETCH_MS = 8_000;

/**
 * Stores `address` (a long address on `site`) and returns its short form. An ephemeral signing key
 * is generated once, seals both blobs, and is discarded immediately when this function returns so
 * neither link holders nor preview readers can overwrite or evict the blobs. The sealed blobs are
 * kept on this device and looked after (short-keep.ts); `tend` is its pauses, for tests.
 */
export async function makeShort(address: string, site: string, relays: readonly string[], tend?: readonly number[]): Promise<Short | undefined> {
  if (relays.length === 0) return undefined;
  const { blobUntil, newBlobAuthor, sealBlob, storeBlobs } = await import("@ahand/deliver");
  const { sign, author } = newBlobAuthor();
  const key = newShortKey();
  const rest = restOf(address, site);
  const open = openPartOf(rest);
  // A bare address shows no card: only that it is a Hand (/h/).
  const card = open !== "/h/";
  const fullRead = fullBlobReader(author, key);
  const events = [sealBlob({ sign, rcpt: fullRead.rcpt }, rest), ...(card ? [sealBlob({ sign, rcpt: openBlobReader(author).rcpt }, open)] : [])];
  const stored = await storeBlobs(relays, events, { timeoutMs: STORE_MS });
  if (!stored.ok) return undefined;
  // Not waited for: the link is ready, and its copies are seen to from here on (short-keep.ts).
  void keepMade(relays, events, blobUntil(events[0]!)!, tend);
  return { link: toShortAddress({ site, author, key, card }), qr: toShortAddress({ site, author, key, form: "digits" }) };
}

/** The short link a held address carries, if it is one; throws a `LinkError` for a short link under a wrong path. */
export function shortHeld(before: string, fragment: string): SeenShort | undefined {
  return seenShort(before, fragment);
}

/**
 * A short link whose stored address no relay gave within `FETCH_MS`. Not that it ended: a link
 * carries no date, and a relay serves no record past its `expiration`, so a record that ended and
 * one a relay lost or never took look the same from here. `relays` are the ones asked.
 */
export class ShortNotFound extends Error {
  override readonly name = "ShortNotFound";
  constructor(readonly relays: readonly string[] = []) {
    super("no relay gave the address this short link points at");
  }
}

/**
 * The long address a short link points at, put back on the site the short link arrived on (or
 * `site` when it was pasted alone), split at `#` as the link store keeps it.
 */
export async function openShort(seen: SeenShort, before: string, site: string, relays: readonly string[], tend?: readonly number[]): Promise<{ before: string; fragment: string }> {
  const { fetchBlobEvent } = await import("@ahand/deliver");
  const found = await fetchBlobEvent(relays, fullBlobReader(seen.author, seen.key), { timeoutMs: FETCH_MS });
  if (found === undefined) throw new ShortNotFound(relays);
  const rest = found.text;
  if (seen.card && openPartOf(rest) === "/h/") throw new LinkError("malformed", "a card short link cannot point to /h/");
  void tendOpened(relays, seen, found.event, tend);
  const origin = before === "" ? site : new URL(before).origin;
  const address = addressFromRest(origin, rest);
  const mark = address.indexOf("#");
  return { before: address.slice(0, mark), fragment: address.slice(mark + 1) };
}

/** The reader's part in keeping the link: its record, and the card's where it has one, go back to the relays that lost them (short-keep.ts). */
async function tendOpened(relays: readonly string[], seen: SeenShort, event: NostrEvent, tend?: readonly number[]): Promise<void> {
  try {
    const { fetchBlobEvent } = await import("@ahand/deliver");
    const card = seen.card ? await fetchBlobEvent(relays, openBlobReader(seen.author), { timeoutMs: FETCH_MS }) : undefined;
    await tendRead(relays, card ? [event, card.event] : [event], tend);
  } catch {
    // The link is open all the same.
  }
}
