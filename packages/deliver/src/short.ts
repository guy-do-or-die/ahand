/**
 * Blobs of the short link (`@ahand/sdk` short.ts): a stored address, encrypted, kept on the same
 * relays delivery uses.
 *
 * A blob is one event of kind 1059, the kind of a NIP-59 gift wrap, so on a relay it looks like
 * any private message: content NIP-44 v2 from the `sign` key to the `rcpt` key, one `p` tag (the
 * `rcpt` key's public half), signed by `sign`, `created_at` back-dated at random up to two days as
 * NIP-59 asks of every wrap, and a NIP-40 `expiration`. Inside is not a seal but the stored text,
 * padded with spaces to a bucket (512, 1 024, … 16 384 characters), so the size says little about
 * the address. `rcpt` comes from the short link's key, so only its holder can find or open it;
 * `sign` is a key used once and thrown away (`newBlobSigner`), so nobody can ask a relay to delete
 * the blob or write another under its name.
 *
 * A relay is asked for the blobs sent to `rcpt`, and anyone who reads a relay sees that `p` tag:
 * someone may send other events to it. They never open as the short link's record (the reader
 * checks what it opens against the link's key, `@ahand/sdk` short.ts), but they may come first.
 * `fetchBlob` therefore reads every event under the tag, a page at a time, until one is taken.
 *
 * A relay's OK is not taken as storage: a relay past its rate limit was measured answering OK and
 * keeping nothing (2026-11-27). `storeBlobs` counts a relay only when it serves the blobs back, by
 * id, on a new connection. `fetchBlob` asks every relay at once and takes the first copy that
 * verifies and opens.
 *
 * Relays promise nothing about how long they keep a blob, and some were measured to lose it long
 * before its `expiration`. The signing key is gone once the link is made, but a blob is whole: whoever
 * holds the signed event, its writer or a reader, can give the very same event to a relay that has
 * lost it (`tendBlobs`). Nobody can change it or make it live past its `expiration` that way.
 */
import { decrypt, encrypt, getConversationKey } from "nostr-tools/nip44";
import { finalizeEvent, generateSecretKey, getPublicKey, verifyEvent, type NostrEvent } from "nostr-tools/pure";
import { bytesToHex } from "nostr-tools/utils";

import { bare, secretBytes, type Hex } from "./envelope.ts";
import { DELIVERED_ACKS, acksNeeded } from "./relays.ts";
import type { RelayAnswer } from "./transport.ts";
import { GIFT_WRAP_KIND, WRAP_BACKDATE, verifiedWrap } from "./wrap.ts";

/** The secrets used once at creation to sign and encrypt a stored blob; `sign` is never kept in the link. */
export interface BlobWriteKeys {
  sign: Hex;
  rcpt: Hex;
  /**
   * The NIP-44 conversation key itself, when writer and reader share it (a short link's, derived
   * from its key): a reader then opens an event with one hash, not a curve multiplication, and
   * passes over others' events sent to the same key at that cost. Absent: the key `sign` and
   * `rcpt` agree on.
   */
  conversation?: Hex;
}

/** What reads a blob: the secret it is sent to and, where the writer used one, the shared conversation key. */
export interface BlobReader {
  rcpt: Hex;
  conversation?: Hex;
}

function readerOf(reader: Hex | BlobReader): BlobReader {
  return typeof reader === "string" ? { rcpt: reader } : reader;
}

/** A fresh key that signs blobs once and is then thrown away: nothing keeps it, and no link names its public half. */
export function newBlobSigner(): Hex {
  return `0x${bytesToHex(generateSecretKey())}`;
}

/** How long a blob is kept at most: matches Core's 180-day MAX_EXPIRY_PERIOD. */
export const BLOB_LIFETIME = 180 * 24 * 60 * 60;
const BUCKETS = [512, 1024, 2048, 4096, 8192, 16384] as const;
/** The longest text a blob holds. */
export const MAX_BLOB_TEXT = BUCKETS[BUCKETS.length - 1];
const PRINTABLE = /^[\x21-\x7e]+$/;

function bucketOf(length: number, floor = 0): number {
  const bucket = BUCKETS.find((size) => size >= length && size >= floor);
  if (bucket === undefined) throw new Error(`a blob holds at most ${MAX_BLOB_TEXT} characters`);
  return bucket;
}

/** The relay filter that finds a blob: by the public half of the secret it is sent to. */
export function blobFilter(reader: Hex | BlobReader): { kinds: number[]; "#p": string[] } {
  return { kinds: [GIFT_WRAP_KIND], "#p": [getPublicKey(secretBytes(readerOf(reader).rcpt))] };
}

/** Seals `text` (printable ASCII: an address, without white space) into a blob that expires `lifetime` seconds from `now`. */
export function sealBlob(keys: BlobWriteKeys, text: string, options: { now?: number; lifetime?: number; /** Counts the lifetime from the back-dated `created_at`: the end then does not say the second it was made. */ fromCreated?: boolean; /** The smallest bucket: blobs of one kind that should look alike whatever their length all take at least this one. */ bucket?: number } = {}): NostrEvent {
  if (!PRINTABLE.test(text)) throw new Error("a blob holds printable text without spaces");
  const padded = text + " ".repeat(bucketOf(text.length, options.bucket) - text.length);
  const sign = secretBytes(keys.sign);
  const to = getPublicKey(secretBytes(keys.rcpt));
  const now = options.now ?? Math.floor(Date.now() / 1000);
  const back = Math.floor(Math.random() * WRAP_BACKDATE);
  const event = finalizeEvent(
    {
      kind: GIFT_WRAP_KIND,
      created_at: now - back,
      tags: [
        ["p", to],
        ["expiration", String(now - (options.fromCreated ? back : 0) + (options.lifetime ?? BLOB_LIFETIME))],
      ],
      content: encrypt(padded, keys.conversation ? secretBytes(keys.conversation) : getConversationKey(sign, to)),
    },
    sign,
  );
  return { id: event.id, pubkey: event.pubkey, created_at: event.created_at, kind: event.kind, tags: event.tags, content: event.content, sig: event.sig };
}

/**
 * The text in `raw` if it is a blob sent to `reader`: kind 1059, to its `rcpt` key, content that
 * decrypts (with the shared conversation key, or from its signer), printable text in its bucket,
 * that `accept` takes, and a valid signature, checked last as it costs the most. Otherwise
 * undefined. Anyone can send such an event to the same key: what opens here is still checked
 * against the short link's key by its reader (`accept`).
 */
export function openBlob(reader: Hex | BlobReader, raw: unknown, accept: (text: string) => boolean = () => true): string | undefined {
  const { rcpt, conversation } = readerOf(reader);
  if (typeof raw !== "object" || raw === null) return undefined;
  const e = raw as Record<string, unknown>;
  if (typeof e.content !== "string" || e.content.length > 4 * MAX_BLOB_TEXT) return undefined;
  const event = { id: e.id, pubkey: e.pubkey, created_at: e.created_at, kind: e.kind, tags: e.tags, content: e.content, sig: e.sig } as NostrEvent;
  const to = getPublicKey(secretBytes(rcpt));
  if (event.kind !== GIFT_WRAP_KIND || typeof event.pubkey !== "string" || !/^[0-9a-f]{64}$/.test(event.pubkey)) return undefined;
  if (!Array.isArray(event.tags) || !event.tags.some((tag) => Array.isArray(tag) && tag[0] === "p" && tag[1] === to)) return undefined;
  try {
    const padded = decrypt(event.content, conversation ? secretBytes(conversation) : getConversationKey(secretBytes(rcpt), event.pubkey));
    if (!BUCKETS.includes(padded.length as (typeof BUCKETS)[number])) return undefined;
    const text = padded.trimEnd();
    if (text === "" || !PRINTABLE.test(text) || padded.slice(text.length).trim() !== "" || !accept(text)) return undefined;
    return verifyEvent(event) ? text : undefined;
  } catch {
    return undefined;
  }
}

export interface ShortRelayOptions {
  /** The WebSocket constructor; the global one by default. */
  WebSocket?: typeof WebSocket;
  /**
   * The secret of the key the events are sent to. A relay that serves them to their recipient alone
   * (NIP-42, as NIP-17 and NIP-59 advise) is shown it, and only when it asks. Absent: such a relay is not read.
   * Several, where one request names several keys: each is shown, and never one the request does not concern.
   */
  as?: Hex | readonly Hex[];
}

/**
 * Closes a socket without noise. One still connecting is left to finish and closed then: a browser
 * logs an error for every socket closed before it connected, and a read settles while the slower
 * relays are still connecting.
 */
function closeQuietly(ws: WebSocket | undefined) {
  if (!ws) return;
  ws.onclose = null;
  ws.onmessage = null;
  ws.onerror = () => {};
  const close = () => {
    try {
      ws.close();
    } catch {
      // already closed
    }
  };
  if (ws.readyState === 0) ws.onopen = close;
  else close();
}

function parse(data: unknown): unknown[] | undefined {
  try {
    const msg: unknown = JSON.parse(String(data));
    return Array.isArray(msg) ? msg : undefined;
  } catch {
    return undefined;
  }
}

/**
 * One relay, one connection (shared with notify.ts): sends each request, collects what the relay sends under each
 * subscription until its EOSE (or CLOSED), and gives up at `timeoutMs`. `onEvent` may end the
 * read early by returning true.
 */
export function readFrom(
  WS: typeof WebSocket,
  url: string,
  filter: Record<string, unknown>,
  timeoutMs: number,
  onEvent: (event: unknown) => boolean,
  signal?: { stopped: boolean; stops: (() => void)[] },
  as?: Hex | readonly Hex[],
): Promise<"eose" | "found" | "failed"> {
  return new Promise((resolve) => {
    let challenge: string | undefined;
    let wanted = false;
    /** The proofs sent and not answered yet. */
    let auth: Set<string> | undefined;
    const prove = () => {
      if (!wanted || auth || challenge === undefined) return;
      const said = [...new Set(typeof as === "string" ? [as] : as)].map((secret) => finalizeEvent({ kind: 22242, created_at: Math.floor(Date.now() / 1000), tags: [["relay", url], ["challenge", challenge!]], content: "" }, secretBytes(secret)));
      auth = new Set(said.map((one) => one.id));
      for (const one of said) ws!.send(JSON.stringify(["AUTH", one]));
    };
    const sub = Math.random().toString(36).slice(2, 10);
    let ws: WebSocket | undefined;
    let done = false;
    const finish = (how: "eose" | "found" | "failed") => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      closeQuietly(ws);
      resolve(how);
    };
    const timer = setTimeout(() => finish("failed"), timeoutMs);
    signal?.stops.push(() => finish("failed"));
    if (signal?.stopped) return finish("failed");
    try {
      ws = new WS(url);
    } catch {
      return finish("failed");
    }
    ws.onopen = () => ws!.send(JSON.stringify(["REQ", sub, filter]));
    ws.onmessage = (m) => {
      const msg = parse(m.data);
      if (msg?.[0] === "AUTH" && as && typeof msg[1] === "string" && msg[1].length <= 256) {
        challenge = msg[1];
        return prove();
      }
      if (msg?.[0] === "OK" && auth?.delete(String(msg[1]))) {
        if (msg[2] !== true) return finish("failed");
        if (auth.size === 0) ws!.send(JSON.stringify(["REQ", sub, filter]));
        return;
      }
      if (!msg || msg[1] !== sub) return;
      if (msg[0] === "CLOSED" && as && !wanted && String(msg[2]).startsWith("auth-required:")) {
        wanted = true;
        return prove();
      }
      if (msg[0] === "EVENT" && onEvent(msg[2])) finish("found");
      else if (msg[0] === "EOSE") finish("eose");
      else if (msg[0] === "CLOSED") finish("failed");
    };
    ws.onerror = () => {
      // onclose follows
    };
    ws.onclose = () => finish("failed");
  });
}

/** What a read of a blob takes besides the relays and the key. */
export interface BlobReadOptions extends ShortRelayOptions {
  /** How long the whole read may take, in ms (default 8 000). */
  timeoutMs?: number;
  /** Whether an opened text is the one wanted (a short link checks it against its key); any text by default. */
  accept?: (text: string) => boolean;
  /** Events asked for at once (default 500, the most a strfry relay gives to one filter). */
  page?: number;
  /** Pages asked of one relay at most (default 20). */
  pages?: number;
  /** Called for each relay that answered to the end, with the blob or without it: none called means none was reached, which says nothing of the blob. */
  onAnswer?: (relay: string) => void;
}

/**
 * Reads a blob: asks every relay at once and settles with the first copy that opens and is
 * accepted, or with undefined once every relay has answered without one or `timeoutMs` has
 * passed. Relays that are slow or dead do not hold the answer back while another one has it.
 * Others' events under the same tag do not hide the blob: a relay that sent a full page with
 * none accepted is asked for the page before it, up to `pages` of them.
 */
export function fetchBlob(relays: readonly string[], reader: Hex | BlobReader, options: BlobReadOptions = {}): Promise<string | undefined> {
  return fetchBlobEvent(relays, reader, options).then((found) => found?.text);
}

/** `fetchBlob` with the signed event the text came in, for a reader that tends it afterwards (`tendBlobs`). */
export function fetchBlobEvent(relays: readonly string[], reader: Hex | BlobReader, options: BlobReadOptions = {}): Promise<{ text: string; event: NostrEvent } | undefined> {
  return readBlobs(relays, reader, options, true).then((found) => found[0]);
}

/**
 * Every blob under the tag that opens and is accepted, each once, with its signed event: for a tag
 * many blobs share (the words of a Hand's 👎, `@ahand/sdk` why.ts). Settles once every relay has
 * answered to the end, or at `timeoutMs` with what came by then. A relay is read page after page
 * as `fetchBlob` reads it, to the end of what it holds or `pages` of them.
 */
export function fetchBlobs(relays: readonly string[], reader: Hex | BlobReader, options: BlobReadOptions = {}): Promise<{ text: string; event: NostrEvent }[]> {
  return readBlobs(relays, reader, options, false);
}

/** The one pager of `fetchBlobEvent` and `fetchBlobs`: with `first`, it stops at the first blob taken. */
function readBlobs(relays: readonly string[], reader: Hex | BlobReader, options: BlobReadOptions, first: boolean): Promise<{ text: string; event: NostrEvent }[]> {
  const WS = options.WebSocket ?? globalThis.WebSocket;
  const timeoutMs = options.timeoutMs ?? 8000;
  const page = options.page ?? 500;
  const pages = options.pages ?? 20;
  const accept = options.accept ?? (() => true);
  const base = blobFilter(reader);
  const signal = { stopped: false, stops: [] as (() => void)[] };
  const urls = [...new Set(relays)];
  const found = new Map<string, { text: string; event: NostrEvent }>();
  return new Promise((resolve) => {
    let left = urls.length;
    let settled = false;
    const settle = () => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      signal.stopped = true;
      for (const stop of signal.stops.splice(0)) stop();
      resolve([...found.values()]);
    };
    const deadline = setTimeout(settle, timeoutMs);
    if (left === 0) return settle();
    for (const url of urls) {
      void (async () => {
        const seen = new Set<string>();
        let until: number | undefined;
        let stepped = false;
        for (let n = 0; n < pages && !signal.stopped; n++) {
          let count = 0;
          let fresh = 0;
          let oldest = Infinity;
          const how = await readFrom(
            WS,
            url,
            { ...base, limit: page, ...(until === undefined ? {} : { until }) },
            timeoutMs,
            (raw) => {
              count += 1;
              const event = raw as Partial<NostrEvent> | null;
              if (typeof event?.id === "string") {
                if (seen.has(event.id)) return false;
                seen.add(event.id);
              }
              fresh += 1;
              if (typeof event?.created_at === "number") oldest = Math.min(oldest, event.created_at);
              if (typeof event?.id === "string" && found.has(event.id)) return false;
              const text = openBlob(reader, raw, accept);
              if (text === undefined) return false;
              found.set((raw as NostrEvent).id, { text, event: bareEvent(raw as NostrEvent) });
              if (!first) return false;
              settle();
              return true;
            },
            signal,
          );
          if (how === "eose" && n === 0) options.onAnswer?.(url);
          if (how !== "eose" || count < page) break;
          if (fresh > 0) {
            // The page before this one starts at the oldest time seen here, that second included: events already seen are skipped.
            if (!Number.isFinite(oldest)) break;
            until = oldest;
            stepped = false;
          } else {
            // One second fills a whole page, and `until` cannot reach the rest of it: read on from the second before.
            if (until === undefined || stepped) break;
            until -= 1;
            stepped = true;
          }
        }
      })().then(() => {
        left -= 1;
        if (left === 0) settle();
      });
    }
  });
}

/** The event's own seven fields and nothing a relay put beside them. */
export function bareEvent({ id, pubkey, created_at, kind, tags, content, sig }: NostrEvent): NostrEvent {
  return { id, pubkey, created_at, kind, tags, content, sig };
}

/**
 * Reads one gift wrap by its id (a server that tells its recipient something arrived, apps/notify):
 * asks every relay at once and settles with the first copy whose id and signature verify
 * (`verifiedWrap`) and whose `p` tag names `to`, or with undefined once every relay has answered
 * without one or `timeoutMs` (default 4 000) has passed. A relay's copy is all that counts: the
 * caller's word that a wrap was sent is not.
 */
export function fetchWrap(relays: readonly string[], id: string, to: string, options: ShortRelayOptions & { timeoutMs?: number } = {}): Promise<NostrEvent | undefined> {
  const WS = options.WebSocket ?? globalThis.WebSocket;
  const timeoutMs = options.timeoutMs ?? 4000;
  const recipient = bare(to, "recipient").toLowerCase();
  const filter = { ids: [id.toLowerCase()], kinds: [GIFT_WRAP_KIND], limit: 1 };
  const signal = { stopped: false, stops: [] as (() => void)[] };
  return new Promise((resolve) => {
    let left = new Set(relays).size;
    let settled = false;
    const settle = (wrap: NostrEvent | undefined) => {
      if (settled) return;
      settled = true;
      signal.stopped = true;
      for (const stop of signal.stops.splice(0)) stop();
      resolve(wrap);
    };
    if (left === 0) return settle(undefined);
    for (const url of new Set(relays)) {
      void readFrom(
        WS,
        url,
        filter,
        timeoutMs,
        (raw) => {
          const wrap = verifiedWrap(raw);
          if (!wrap || wrap.id !== id.toLowerCase()) return false;
          if (!wrap.tags.some((tag) => tag[0] === "p" && tag[1]?.toLowerCase() === recipient)) return false;
          settle(wrap);
          return true;
        },
        signal,
      ).then(() => {
        left -= 1;
        if (left === 0) settle(undefined);
      });
    }
  });
}

/** Publishes one event to one relay and reports its OK, within `timeoutMs`. */
function publishTo(WS: typeof WebSocket, url: string, event: NostrEvent, timeoutMs: number): Promise<RelayAnswer> {
  return new Promise((resolve) => {
    let ws: WebSocket | undefined;
    let done = false;
    const finish = (ok: boolean, reason: string) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      closeQuietly(ws);
      resolve({ url, ok, reason });
    };
    const timer = setTimeout(() => finish(false, `timeout: no answer within ${timeoutMs} ms`), timeoutMs);
    try {
      ws = new WS(url);
    } catch (err) {
      return finish(false, `unreachable: ${err instanceof Error ? err.message : String(err)}`);
    }
    ws.onopen = () => ws!.send(JSON.stringify(["EVENT", event]));
    ws.onmessage = (m) => {
      const msg = parse(m.data);
      if (!msg || msg[0] !== "OK" || msg[1] !== event.id) return;
      const reason = typeof msg[3] === "string" ? msg[3] : "";
      finish(msg[2] === true || /^duplicate:/i.test(reason), reason);
    };
    ws.onerror = () => {
      // onclose follows
    };
    ws.onclose = () => finish(false, "closed: the connection closed before an answer");
  });
}

/** Asks one relay, on a connection of its own, for `events` by id, and adds to `seen` each it serves whole. */
function seeOn(WS: typeof WebSocket, url: string, events: readonly NostrEvent[], seen: Set<string>, timeoutMs: number, signal?: { stopped: boolean; stops: (() => void)[] }, as?: Hex | readonly Hex[]): Promise<"eose" | "found" | "failed"> {
  return readFrom(
    WS,
    url,
    { ids: events.map((event) => event.id) },
    timeoutMs,
    (raw) => {
      const id = (raw as { id?: unknown } | null)?.id;
      const event = events.find((each) => each.id === id);
      if (event && verifyEvent({ ...(raw as NostrEvent) }) && (raw as NostrEvent).content === event.content) seen.add(event.id);
      return seen.size === events.length;
    },
    signal,
    as,
  );
}

export interface Stored {
  /** Relays that served every blob back, by id, after taking them. */
  kept: string[];
  /** Each relay's answer to each publish, in the order of `events`. */
  answers: RelayAnswer[][];
  /** Whether `need` relays kept them. */
  ok: boolean;
}

/**
 * Publishes `events` to every relay, then reads them back by id from each relay that answered OK
 * to all of them, on a new connection. Relays named in `first` are given the events, and answer,
 * before any other is. `ok` once `need` relays (default `DELIVERED_ACKS`, or all
 * when fewer are configured) served every one back. Settles as soon as that is known, or at
 * `timeoutMs` (default 3 000) for each of the two steps.
 */
export async function storeBlobs(relays: readonly string[], events: readonly NostrEvent[], options: ShortRelayOptions & { timeoutMs?: number; need?: number; first?: readonly string[] } = {}): Promise<Stored> {
  const WS = options.WebSocket ?? globalThis.WebSocket;
  const timeoutMs = options.timeoutMs ?? 3000;
  const urls = [...new Set(relays)];
  // A relay that keeps only the first event under a tag gets the blobs before any other relay shows them to anyone.
  const first = (options.first ?? []).filter((url) => urls.includes(url));
  if (first.length > 0) await Promise.all(first.map((url) => Promise.all(events.map((event) => publishTo(WS, url, event, timeoutMs)))));
  const need = acksNeeded(urls.length, options.need ?? DELIVERED_ACKS);
  const ids = events.map((event) => event.id);
  const answers: RelayAnswer[][] = events.map(() => []);
  const kept: string[] = [];
  const signal = { stopped: false, stops: [] as (() => void)[] };
  await new Promise<void>((resolve) => {
    let left = urls.length;
    const one = () => {
      left -= 1;
      if (left === 0 || kept.length >= need) {
        signal.stopped = true;
        for (const stop of signal.stops.splice(0)) stop();
        resolve();
      }
    };
    if (left === 0) return resolve();
    for (const url of urls) {
      void (async () => {
        const said = await Promise.all(events.map((event) => publishTo(WS, url, event, timeoutMs)));
        said.forEach((answer, index) => answers[index]!.push(answer));
        if (said.every((answer) => answer.ok) && !signal.stopped) {
          const seen = new Set<string>();
          await seeOn(WS, url, events, seen, timeoutMs, signal, options.as);
          if (seen.size === ids.length) kept.push(url);
        }
        one();
      })();
    }
  });
  return { kept, answers, ok: kept.length >= need };
}

export interface Tended {
  /** Relays that already served every event. */
  held: string[];
  /** Relays that had lost some, took them again and then served every one back. */
  restored: string[];
}

/** When a blob stops being kept (its `expiration`, seconds), or undefined for an event that names none. */
export function blobUntil(event: Pick<NostrEvent, "tags">): number | undefined {
  const at = Number(event.tags.find((tag) => tag[0] === "expiration")?.[1]);
  return Number.isSafeInteger(at) && at > 0 ? at : undefined;
}

/**
 * Looks after blobs already stored: asks each relay for `events` by id and gives back to it only
 * those it no longer serves, then reads them again on a new connection, since an OK is not storage.
 * A relay that could not be asked is left alone. Events past their `expiration` are neither asked
 * for nor sent. Never throws.
 */
export async function tendBlobs(relays: readonly string[], events: readonly NostrEvent[], options: ShortRelayOptions & { timeoutMs?: number; now?: number } = {}): Promise<Tended> {
  const WS = options.WebSocket ?? globalThis.WebSocket;
  const timeoutMs = options.timeoutMs ?? 8000;
  const now = options.now ?? Math.floor(Date.now() / 1000);
  const alive = events.filter((event) => (blobUntil(event) ?? Infinity) > now);
  const tended: Tended = { held: [], restored: [] };
  if (alive.length === 0) return tended;
  await Promise.all(
    [...new Set(relays)].map(async (url) => {
      const seen = new Set<string>();
      if ((await seeOn(WS, url, alive, seen, timeoutMs, undefined, options.as)) === "failed") return;
      const lost = alive.filter((event) => !seen.has(event.id));
      if (lost.length === 0) {
        tended.held.push(url);
        return;
      }
      const said = await Promise.all(lost.map((event) => publishTo(WS, url, event, timeoutMs)));
      if (!said.every((answer) => answer.ok)) return;
      const back = new Set<string>();
      await seeOn(WS, url, lost, back, timeoutMs, undefined, options.as);
      if (back.size === lost.length) tended.restored.push(url);
    }),
  );
  return tended;
}
