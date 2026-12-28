/**
 * A person's sealed copies of what their devices keep: blobs (short.ts) sent to a key of their
 * own, one for each Hand, and signed by the same key, so a reader asks for that author's events only and
 * nobody else can put anything in the way. Every blob only adds records and none is ever rewritten,
 * so two devices that write at once lose nothing of each other's, and a relay that lost some is
 * given the very same events back.
 */
import type { NostrEvent } from "nostr-tools/pure";

import { GIFT_WRAP_KIND } from "./wrap.ts";
import { MAX_BLOB_TEXT, bareEvent, blobFilter, openBlob, readFrom, sealBlob, type BlobReader, type ShortRelayOptions } from "./short.ts";

/** How long a copy asks to be kept. */
export const COPY_LIFETIME = 365 * 24 * 60 * 60;
/** The most bytes of JSON one blob holds: base64url makes four characters of three. */
export const MAX_COPY_BYTES = Math.floor((MAX_BLOB_TEXT * 3) / 4);

const ownKey = (keys: BlobReader) => blobFilter(keys)["#p"][0]!;
const b64 = (bytes: Uint8Array) => btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join("")).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64 = (text: string) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (char) => char.charCodeAt(0));

/** `lifetime`: how long relays are asked to keep it, a year unless said. */
export function sealCopy(keys: Required<BlobReader>, records: readonly unknown[], now?: number, lifetime?: number): NostrEvent {
  const bytes = new TextEncoder().encode(JSON.stringify({ v: 1, records }));
  return sealBlob({ sign: keys.rcpt, ...keys }, b64(bytes), { ...(lifetime === undefined ? { lifetime: COPY_LIFETIME, fromCreated: true } : { lifetime }), ...(now === undefined ? {} : { now }) });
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
/** How long one relay's whole read may take, however many pages it makes of it (ms). */
export const COPY_READ_MS = 20_000;

export interface CopiesOptions extends Omit<ShortRelayOptions, "as"> {
  /** Copies not to be opened again, by their events' ids. */
  known?: ReadonlySet<string>;
  /** How long one page may take (default 6 000). */
  timeoutMs?: number;
  /** How long one relay's whole read may take (default `COPY_READ_MS`). */
  wholeMs?: number;
  page?: number;
  pages?: number;
  /** Only what was made after it (seconds): then `held` says nothing of what is older. */
  since?: number;
  /** A relay may give fewer than were asked for and say nothing, so a short page is not the last one; the read ends with a page that brings nothing new. */
  toTheEnd?: boolean;
  /** Told each copy once, as the first relay brings it: a silent relay holds the end of the read, not what the others gave. */
  onCopy?: (copy: FoundCopy) => void;
}

/**
 * Reads every copy under any of `ring` from every relay, page after page.
 *
 * No relay is believed for another: an event that does not open, under whatever id a relay sent it,
 * says nothing of what the next relay sends under the same id. A relay that sends more than a page
 * holds, or takes longer than `wholeMs` for all of it, has not answered.
 */
export async function readCopies(relays: readonly string[], ring: readonly Required<BlobReader>[], options: CopiesOptions = {}): Promise<CopiesRead> {
  const out: CopiesRead = { found: new Map(), held: new Map() };
  const page = options.page ?? 100;
  const by = new Map(ring.map((keys) => [ownKey(keys), keys]));
  const names = [...by.keys()];
  const read = async (url: string, holds: Set<string>, some: string[], ends: number): Promise<boolean> => {
    let until: number | undefined;
    const seen = new Set<string>();
    const as = some.map((name) => by.get(name)!.rcpt);
    for (let n = 0; n < (options.pages ?? 50); n++) {
      const left = ends - Date.now();
      if (left <= 0) return false;
      let [count, fresh, oldest] = [0, 0, Infinity];
      const how = await readFrom(options.WebSocket ?? globalThis.WebSocket, url, { kinds: [GIFT_WRAP_KIND], "#p": some, authors: some, limit: page, ...(options.since === undefined ? {} : { since: options.since }), ...(until === undefined ? {} : { until }) }, Math.min(options.timeoutMs ?? 6000, left), (raw) => {
        const event = raw as NostrEvent;
        if (++count > page) return true; // more than was asked for: such a relay is not read
        if (typeof event?.id !== "string" || !/^[0-9a-f]{64}$/.test(event.id) || event.kind !== GIFT_WRAP_KIND || seen.has(event.id)) return false;
        seen.add(event.id);
        fresh++;
        if (typeof event.created_at === "number") oldest = Math.min(oldest, event.created_at);
        if (options.known?.has(event.id) || out.found.has(event.id)) holds.add(event.id);
        else {
          const keys = by.get(event.pubkey);
          const records = keys && openCopy(keys, event);
          if (records) {
            const copy = { event: bareEvent(event), records };
            out.found.set(event.id, copy);
            options.onCopy?.(copy);
            holds.add(event.id);
          }
        }
        return false;
      }, undefined, as);
      if (how !== "eose") return false;
      if (fresh === 0 || (count < page && !options.toTheEnd)) break;
      until = oldest;
    }
    return true;
  };
  await Promise.all(
    [...new Set(relays)].map(async (url) => {
      const holds = new Set<string>();
      const ends = Date.now() + (options.wholeMs ?? COPY_READ_MS);
      for (let i = 0; i < names.length; i += COPY_KEYS_AT_ONCE) if (!(await read(url, holds, names.slice(i, i + COPY_KEYS_AT_ONCE), ends))) return;
      out.held.set(url, holds);
    }),
  );
  return out;
}

/** No relay is taken to give fewer events than this to one request when it has more. */
const SURELY_GIVEN = 20;
/** A place for a word or two that holds more events than this, a long one counted once for each thousand characters, is flooded. */
const CROWD = 50;

/** A word left under a key (`readWords`): its text, the event it came in and the relays that hold it. */
export interface FoundWord {
  text: string;
  event: NostrEvent;
  relays: string[];
}

export interface WordsRead {
  found: FoundWord[];
  answered: string[];
  crowded: string[];
}

/**
 * Reads every word sent to `reader`, whoever sent it, from every relay to the end. Whoever knows the
 * key can send others there, so none is preferred here: the reader checks each. `answered` names the
 * relays that were read to the end, and `crowded` those where so much lies under the key that a word
 * may be hidden in it: they are read no further. One that takes longer than `wholeMs` is in neither.
 * `onAnswer` is told after each relay, with what was found so far, and ends the read by returning true.
 */
export async function readWords(relays: readonly string[], reader: Required<BlobReader>, options: Omit<CopiesOptions, "known" | "since" | "toTheEnd" | "onCopy"> & { onAnswer?: (so: WordsRead) => boolean } = {}): Promise<WordsRead> {
  const out: WordsRead = { found: [], answered: [], crowded: [] };
  const page = options.page ?? 100;
  const ends = Date.now() + (options.wholeMs ?? COPY_READ_MS);
  const signal = { stopped: false, stops: [] as (() => void)[] };
  const read = async (url: string): Promise<"end" | "crowd" | undefined> => {
    let until: number | undefined;
    let crowd = 0;
    const seen = new Set<string>();
    for (let n = 0; n < (options.pages ?? 50); n++) {
      const left = ends - Date.now();
      if (left <= 0 || signal.stopped) return undefined;
      let [count, fresh, oldest] = [0, 0, Infinity];
      const how = await readFrom(options.WebSocket ?? globalThis.WebSocket, url, { ...blobFilter(reader), limit: page, ...(until === undefined ? {} : { until }) }, Math.min(options.timeoutMs ?? 6000, left), (raw) => {
        const event = raw as NostrEvent;
        if (++count > page) return true;
        if (typeof event?.id !== "string" || seen.has(event.id)) return false;
        seen.add(event.id);
        fresh++;
        crowd += 1 + Math.floor(String(event.content).length / 1000);
        if (crowd > CROWD) return true;
        if (typeof event.created_at === "number") oldest = Math.min(oldest, event.created_at);
        const had = out.found.find((one) => one.event.id === event.id && one.event.sig === event.sig && one.event.content === event.content);
        if (had) {
          had.relays.push(url);
          return false;
        }
        const text = openBlob(reader, event);
        if (text !== undefined) out.found.push({ text, event: bareEvent(event), relays: [url] });
        return false;
      }, signal, reader.rcpt);
      if (crowd > CROWD || count > page) return "crowd";
      if (how !== "eose") return undefined;
      // The end is a page that brings nothing new. A full one of a single second may hide others of that second.
      if (fresh === 0) return count < SURELY_GIVEN ? "end" : "crowd";
      until = oldest;
    }
    return "crowd";
  };
  await Promise.all(
    [...new Set(relays)].map(async (url) => {
      const how = await read(url);
      if (!how || signal.stopped) return;
      (how === "end" ? out.answered : out.crowded).push(url);
      if (!options.onAnswer?.(out)) return;
      signal.stopped = true;
      for (const stop of signal.stops.splice(0)) stop();
    }),
  );
  return out;
}
