import { addressFromRest, blobSecretsOf, newShortKey, openKeyOf, openPartOf, restOf, seenShort, toShortAddress, type SeenShort } from "@ahand/sdk";

/**
 * The short link in this app (`@ahand/sdk` short.ts for the format, `@ahand/deliver` short.ts for
 * the relays). A pass or a raise writes the long address as always; `makeShort` then stores it on
 * the delivery relays and returns the short one, or nothing when two relays did not serve it back.
 * The long address is always shown too. `openShort` turns a short link that arrived back into the
 * long address it points at; the screens then open that one exactly as before.
 *
 * `@ahand/deliver` is loaded only when a short link is written or read, so the start page never
 * carries Nostr.
 */

export interface Short {
  /** What is copied and sent: `/<open key>#K` when the address shows a card, `/h/#K` otherwise. */
  link: string;
  /** What the QR code holds: `/h/#K` as digits. */
  qr: string;
}

/** How long a writer waits for two relays to serve the blob back before it gives the long link only. */
export const STORE_MS = 3_000;
/** How long a reader waits for any relay before it says the short link was not found. */
export const FETCH_MS = 8_000;

/**
 * Stores `address` (a long address on `site`) and returns its short form. The open part (what
 * stood before `#`) is stored apart, under the open key, when the address shows one: a site can
 * then draw the Hand's card for the short link as it does for the long one.
 */
export async function makeShort(address: string, site: string, relays: readonly string[]): Promise<Short | undefined> {
  if (relays.length === 0) return undefined;
  const { sealBlob, storeBlobs } = await import("@ahand/deliver");
  const key = newShortKey();
  const rest = restOf(address, site);
  const open = openPartOf(rest);
  // A bare address shows no card: only that it is a Hand (/h/).
  const card = open !== "/h/";
  const events = [sealBlob(blobSecretsOf(key), rest), ...(card ? [sealBlob(blobSecretsOf(openKeyOf(key)), open)] : [])];
  const stored = await storeBlobs(relays, events, { timeoutMs: STORE_MS });
  if (!stored.ok) return undefined;
  return { link: toShortAddress({ site, key, card }), qr: toShortAddress({ site, key, form: "digits" }) };
}

/** The short link a held address carries, if it is one; throws a `LinkError` for a short link under a wrong path. */
export function shortHeld(before: string, fragment: string): SeenShort | undefined {
  return seenShort(before, fragment);
}

/** A short link whose stored address no relay gave within `FETCH_MS`. */
export class ShortNotFound extends Error {
  override readonly name = "ShortNotFound";
  constructor() {
    super("no relay gave the address this short link points at");
  }
}

/**
 * The long address a short link points at, put back on the site the short link arrived on (or
 * `site` when it was pasted alone), split at `#` as the link store keeps it.
 */
export async function openShort(seen: SeenShort, before: string, site: string, relays: readonly string[]): Promise<{ before: string; fragment: string }> {
  const { fetchBlob } = await import("@ahand/deliver");
  const rest = await fetchBlob(relays, blobSecretsOf(seen.key), { timeoutMs: FETCH_MS });
  if (rest === undefined) throw new ShortNotFound();
  const origin = before === "" ? site : new URL(before).origin;
  const address = addressFromRest(origin, rest);
  const mark = address.indexOf("#");
  return { before: address.slice(0, mark), fragment: address.slice(mark + 1) };
}
