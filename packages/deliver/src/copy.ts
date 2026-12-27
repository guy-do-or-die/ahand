/**
 * A person's sealed copies of what their devices keep: blobs (short.ts) sent to a key of their
 * own, one for each Hand, and signed by the same key, so a reader asks for that author's events only and
 * nobody else can put anything in the way. Every blob only adds records and none is ever rewritten,
 * so two devices that write at once lose nothing of each other's, and a relay that lost some is
 * given the very same events back.
 */
import type { NostrEvent } from "nostr-tools/pure";

import { GIFT_WRAP_KIND } from "./wrap.ts";
import { MAX_BLOB_TEXT, blobFilter, openBlob, readFrom, sealBlob, type BlobReader, type ShortRelayOptions } from "./short.ts";

/** How long a copy asks to be kept. */
export const COPY_LIFETIME = 365 * 24 * 60 * 60;
/** The most bytes of JSON one blob holds: base64url makes four characters of three. */
export const MAX_COPY_BYTES = Math.floor((MAX_BLOB_TEXT * 3) / 4);

const ownKey = (keys: BlobReader) => blobFilter(keys)["#p"][0]!;
const b64 = (bytes: Uint8Array) => btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join("")).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64 = (text: string) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (char) => char.charCodeAt(0));

export function sealCopy(keys: Required<BlobReader>, records: readonly unknown[], now?: number): NostrEvent {
  const bytes = new TextEncoder().encode(JSON.stringify({ v: 1, records }));
  return sealBlob({ sign: keys.rcpt, ...keys }, b64(bytes), { lifetime: COPY_LIFETIME, ...(now === undefined ? {} : { now }) });
}

export function openCopy(keys: Required<BlobReader>, event: unknown): unknown[] | undefined {
  if ((event as { pubkey?: unknown } | null)?.pubkey !== ownKey(keys)) return undefined;
  let records: unknown[] | undefined;
  openBlob(keys, event, (text) => {
    try {
      const said = JSON.parse(new TextDecoder().decode(unb64(text))) as { v?: unknown; records?: unknown };
      if (said.v !== 1 || !Array.isArray(said.records)) return false;
      records = said.records;
      return true;
    } catch {
      return false;
    }
  }) ?? (records = undefined);
  return records;
}

/** `records` in as few groups as fit one blob each, in their order. One too large for any is left out and returned apart. */
export function packCopies<T>(records: readonly T[]): { groups: T[][]; tooLarge: T[] } {
  const size = (group: readonly unknown[]) => new TextEncoder().encode(JSON.stringify({ v: 1, records: group })).length;
  const groups: T[][] = [];
  const tooLarge: T[] = [];
  for (const record of records) {
    if (size([record]) > MAX_COPY_BYTES) {
      tooLarge.push(record);
      continue;
    }
    const last = groups.at(-1);
    if (last && size([...last, record]) <= MAX_COPY_BYTES) last.push(record);
    else groups.push([record]);
  }
  return { groups, tooLarge };
}

/** A copy that opened: the event as it was signed, and what it holds. */
export interface FoundCopy {
  event: NostrEvent;
  records: unknown[];
}

export interface CopiesRead {
  /** Every copy found that opens, by its event's id. */
  found: Map<string, FoundCopy>;
  /** What each relay that answered to the end holds of them. */
  held: Map<string, Set<string>>;
}

/** The most keys one request names: a relay may take no more than 100 values in a filter. */
export const COPY_KEYS_AT_ONCE = 100;

/**
 * Reads every copy under any of `ring` from every relay, page after page. `known` ones are not opened again.
 * With `since` only what was made after it is read: then `held` says nothing of what is older.
 * `toTheEnd`: a relay may give fewer than were asked for and say nothing, so a short page is not
 * the last one; the read ends with a page that brings nothing new.
 * `onCopy` is told each copy once, as the first relay brings it: a silent relay holds the end of the read, not what the others gave.
 */
export async function readCopies(relays: readonly string[], ring: readonly Required<BlobReader>[], options: ShortRelayOptions & { known?: ReadonlySet<string>; timeoutMs?: number; page?: number; pages?: number; since?: number; toTheEnd?: boolean; onCopy?: (copy: FoundCopy) => void } = {}): Promise<CopiesRead> {
  const out: CopiesRead = { found: new Map(), held: new Map() };
  const strangers = new Set<string>();
  const page = options.page ?? 100;
  const by = new Map(ring.map((keys) => [ownKey(keys), keys]));
  const names = [...by.keys()];
  const read = async (url: string, holds: Set<string>, some: string[]): Promise<boolean> => {
    let until: number | undefined;
    const seen = new Set<string>();
    for (let n = 0; n < (options.pages ?? 50); n++) {
      let [count, fresh, oldest] = [0, 0, Infinity];
      const how = await readFrom(options.WebSocket ?? globalThis.WebSocket, url, { kinds: [GIFT_WRAP_KIND], "#p": some, authors: some, limit: page, ...(options.since === undefined ? {} : { since: options.since }), ...(until === undefined ? {} : { until }) }, options.timeoutMs ?? 6000, (raw) => {
        const event = raw as NostrEvent;
        count++;
        if (typeof event?.id !== "string" || event.kind !== GIFT_WRAP_KIND || seen.has(event.id)) return false;
        seen.add(event.id);
        fresh++;
        if (typeof event.created_at === "number") oldest = Math.min(oldest, event.created_at);
        if (options.known?.has(event.id) || out.found.has(event.id)) holds.add(event.id);
        else if (!strangers.has(event.id)) {
          const keys = by.get(event.pubkey);
          const records = keys && openCopy(keys, event);
          if (records) {
            const copy = { event: { id: event.id, pubkey: event.pubkey, created_at: event.created_at, kind: event.kind, tags: event.tags, content: event.content, sig: event.sig }, records };
            out.found.set(event.id, copy);
            options.onCopy?.(copy);
            holds.add(event.id);
          } else strangers.add(event.id);
        }
        return false;
      }, undefined, options.as);
      if (how !== "eose") return false;
      if (fresh === 0 || (count < page && !options.toTheEnd)) break;
      until = oldest;
    }
    return true;
  };
  await Promise.all(
    [...new Set(relays)].map(async (url) => {
      const holds = new Set<string>();
      for (let i = 0; i < names.length; i += COPY_KEYS_AT_ONCE) if (!(await read(url, holds, names.slice(i, i + COPY_KEYS_AT_ONCE)))) return;
      out.held.set(url, holds);
    }),
  );
  return out;
}
