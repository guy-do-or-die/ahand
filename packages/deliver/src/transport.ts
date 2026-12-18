/**
 * The carrier: gift wraps published to, and read from, a configured list of relays (NIP-01 over
 * WebSocket). No relay is built in; the caller names every one (see `relays.ts` for the measured
 * public ones).
 *
 * A transport reads each relay over one connection, whatever the number of keys it listens on:
 * the filter names them together in `#p`. A browser opens connections to one host one at a time,
 * so a connection per key made a page with many Hands wait many seconds for its last ones.
 *
 * NIP-42: a relay that asks for authentication gets it, once per key and connection, and only
 * when it refuses a subscription without it (`auth-required:`), whether its challenge came before
 * or after the refusal. A reader signs one AUTH event with each key that subscription reads for,
 * the keys its filter already names in `#p`: the relay then holds signed proof that one connection
 * has all their secrets, which it could keep and show to others. A publisher signs with a fresh
 * throwaway key. A challenge longer than `MAX_CHALLENGE_CHARS` or with other than printable ASCII
 * is ignored, never signed. A relay that still refuses is reported as failed.
 */
import { finalizeEvent, generateSecretKey, getPublicKey, type NostrEvent } from "nostr-tools/pure";
import { bare, newChatKey, prefixed, publicKeyOf, sameHand, secretBytes, type Envelope, type HandRef, type Hex } from "./envelope.ts";
import { GIFT_WRAP_KIND, WRAP_BACKDATE, unwrapEnvelope, verifiedWrap, wrapEnvelope } from "./wrap.ts";

/** How many relays acknowledged (answered OK true, or OK false "duplicate:"), of how many were asked. */
export interface Delivery {
  acks: number;
  of: number;
}

/**
 * One relay's answer to a publish. `reason` is the relay's own message from its OK (NIP-01 prefixes
 * such as `duplicate:`, `blocked:`, `rate-limited:`, `invalid:`, `auth-required:`), or one of ours
 * when it gave none: `timeout:`, `unreachable:`, `closed:`.
 */
export interface RelayAnswer {
  url: string;
  ok: boolean;
  reason: string;
}

/** A send's result: the acknowledgements, each relay's answer, the chat key that signed (keep it to read answers), the message id. */
export interface Sent extends Delivery {
  key: Hex;
  id: string;
  relays: RelayAnswer[];
}

/** A gift wrap ready to publish, the rumor (message) id inside it, and the chat key that signed it. */
export interface Wrapped {
  wrap: NostrEvent;
  id: string;
  key: Hex;
}

/**
 * What a listener learns besides the envelope: the rumor's id (one per message, retries included),
 * the id of the gift wrap it came in (public: relays and the sender's page name it), its time (seconds, the sender's machine), and whether this machine saw it arrive.
 */
export interface Meta {
  id: string;
  wrap: string;
  at: number;
  /**
   * True when the relay pushed it over a connection that had already sent everything it kept
   * (after its EOSE): the message arrived now. False for a message a relay kept from before this
   * connection asked, which says nothing about when it was written.
   */
  live: boolean;
}

/**
 * How one relay's read of an inbox stands. `read`: it sent everything it keeps (EOSE, and no
 * answer of it was cut short by a `limit` or in a NOTICE) and now pushes new messages. `failed`: it could not be
 * reached, refused the subscription (CLOSED, with its reason), wanted authentication it would not
 * accept, did not finish within the time limit, dropped the connection before finishing, or keeps
 * more for the key than `maxPages` pages (`cut:`). The listener keeps retrying a failed relay with growing
 * pauses, and reports `read` if a later attempt succeeds.
 */
export type RelayRead = { url: string; state: "read" } | { url: string; state: "failed"; reason: string };

export interface ListenOptions {
  /** Only envelopes about this Hand reach `onEnvelope` (`sameHand`); others are dropped. */
  hand?: HandRef;
  /** Called whenever a relay's read changes (see `RelayRead`). */
  onRelay?: (read: RelayRead) => void;
  /**
   * Seconds a sender's clock may lag behind this machine's and its message still count as on or
   * after `since`. Default `CLOCK_MARGIN`.
   */
  clockMargin?: number;
}

export interface GiveTransport {
  /** The relays this transport publishes to and reads from, as configured, without repeats. */
  readonly relays: readonly string[];
  /**
   * Wraps `envelope` to the 32-byte x-only key `to`, without touching the network. `from` is the
   * chat key's secret; without one a new random key is made, and returned in `key` for the caller
   * to keep. The envelope's `replyTo` must be that key's public key; it may be left empty, and is
   * then filled in. `at` (seconds) fixes the message's time, so a retry keeps its id.
   */
  wrap(to: Hex, envelope: Envelope | Omit<Envelope, "replyTo">, from?: Hex, at?: number): Wrapped;
  /** Publishes a gift wrap, unchanged, to `relays` (default: all of them); one answer per relay. */
  publish(wrap: NostrEvent, relays?: readonly string[]): Promise<RelayAnswer[]>;
  /** `wrap` then `publish` to every relay. */
  send(to: Hex, envelope: Envelope | Omit<Envelope, "replyTo">, from?: Hex, at?: number): Promise<Sent>;
  /**
   * Reads every relay for gift wraps to `secret`'s key whose messages are from `since` (seconds, the
   * machine's clock, less `clockMargin`) on, and calls `onEnvelope` once per message that opens and
   * passes every check. Keeps listening and reconnects until the returned function is called.
   */
  listen(secret: Hex, onEnvelope: (envelope: Envelope, from: Hex, meta: Meta) => void, since?: number, options?: ListenOptions): () => void;
  /**
   * Asks every listener's connection for a sign of life now, and makes one that is waiting to
   * reconnect try at once. For the moments a page knows its network may have changed under it:
   * it became visible again, or the browser says it is back online.
   */
  check(): void;
}

export interface TransportOptions {
  /** How long a relay has to answer a publish (OK), and a read (EOSE), connection included. Default 3 000 ms. */
  timeoutMs?: number;
  /** Longest wait between reconnection attempts of a listener. Default 30 000 ms. */
  maxBackoffMs?: number;
  /**
   * How long a listener's connection must stay open after a complete read (EOSE) for the next
   * reconnection to wait only the first pause again. Shorter-lived connections keep the pauses
   * growing. Default 30 000 ms.
   */
  stableMs?: number;
  /**
   * How long a listener's connection may say nothing before it is asked for a sign of life (a
   * `REQ` that matches no stored event). A connection that then stays silent for `timeoutMs` is
   * taken as dead, closed and made again: a network that changes under an open page leaves the
   * socket open and carrying nothing, and no `close` ever comes. Default 25 000 ms; 0 never asks.
   */
  pingMs?: number;
  /** The most stored events a filter asks for, and the most pages a cut answer is read in for one key. Default `PAGE_LIMIT`, `MAX_PAGES`. */
  pageLimit?: number;
  maxPages?: number;
  /** The WebSocket constructor; the global one by default. */
  WebSocket?: typeof WebSocket;
}

/**
 * Seconds a sender's clock may lag behind the reader's. Without a margin, an answer written on a
 * phone whose clock is a few minutes slow would fall before the reader's `since` and be skipped.
 */
export const CLOCK_MARGIN = 15 * 60;

/** NIP-42's kind for the client's authentication event. */
const AUTH_KIND = 22242;
const FIRST_PAUSE_MS = 500;
/** The longest NIP-42 challenge signed; real ones are a few dozen characters. */
export const MAX_CHALLENGE_CHARS = 256;
const CHALLENGE = /^[\x20-\x7e]+$/;

/** A relay's AUTH challenge if it is one worth signing: a short string of printable ASCII. */
function challengeOf(msg: unknown[]): string | undefined {
  const c = msg[1];
  return typeof c === "string" && c.length <= MAX_CHALLENGE_CHARS && CHALLENGE.test(c) ? c : undefined;
}
const RELAY_URL = /^wss?:\/\/[^\s/?#]+(\/[^\s#]*)?$/;

function checkRelays(relays: readonly string[]): string[] {
  if (!Array.isArray(relays)) throw new Error("relays: expected a list");
  for (const url of relays) if (typeof url !== "string" || !RELAY_URL.test(url)) throw new Error(`relays: not a WebSocket address (scheme ws or wss): ${url}`);
  return [...new Set(relays)];
}

/**
 * The machine-readable prefix of a relay's message (NIP-01: `prefix: text`), lower case. strfry
 * writes some as `ERROR: auth-required: …`; the inner prefix is the one that says why.
 */
export function reasonPrefix(reason: string): string {
  const m = /^\s*([a-z][a-z0-9-]*):\s*(?:([a-z][a-z0-9-]*):)?/i.exec(reason);
  if (!m) return "";
  const first = m[1]!.toLowerCase();
  return first === "error" && m[2] ? m[2].toLowerCase() : first;
}

/**
 * Whether a refusal will repeat for the same event: the relay judged the event itself (`invalid:`,
 * `blocked:`, `pow:`, `restricted:`) or wants authentication it did not accept (`auth-required:`).
 * Rate limits, errors, timeouts and lost connections may pass on a later try.
 */
export function isFinalRefusal(reason: string): boolean {
  return ["invalid", "blocked", "pow", "restricted", "auth-required"].includes(reasonPrefix(reason));
}

function frame(data: unknown): unknown[] | undefined {
  try {
    const msg: unknown = JSON.parse(String(data));
    return Array.isArray(msg) ? msg : undefined;
  } catch {
    return undefined;
  }
}

function authEvent(url: string, challenge: string, sk: Uint8Array): NostrEvent {
  return finalizeEvent(
    { kind: AUTH_KIND, created_at: Math.floor(Date.now() / 1000), tags: [["relay", url], ["challenge", challenge]], content: "" },
    sk,
  );
}

function closeQuietly(ws: WebSocket | undefined) {
  if (!ws) return;
  ws.onclose = null;
  try {
    ws.close();
  } catch {
    // already closed
  }
}

/** Publishes one event to one relay and reports its answer within the time limit. */
function publishOne(WS: typeof WebSocket, url: string, event: NostrEvent, timeoutMs: number): Promise<RelayAnswer> {
  return new Promise((resolve) => {
    let ws: WebSocket | undefined;
    let done = false;
    let challenge: string | undefined;
    let authId: string | undefined;
    /** The relay answered auth-required before sending its challenge: authenticate when it comes. */
    let wantsAuth = false;
    let authed = false;
    const finish = (ok: boolean, reason: string) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      closeQuietly(ws);
      resolve({ url, ok, reason });
    };
    const authenticate = () => {
      // A throwaway key: the relay learns no one's identity from it.
      const auth = authEvent(url, challenge!, generateSecretKey());
      authId = auth.id;
      ws!.send(JSON.stringify(["AUTH", auth]));
    };
    const timer = setTimeout(() => {
      const why =
        wantsAuth && authId === undefined
          ? " (the relay wants NIP-42 authentication and sent no challenge)"
          : authId !== undefined && !authed
            ? " (the relay did not answer the NIP-42 authentication)"
            : challenge !== undefined
              ? " (the relay asked for NIP-42 authentication)"
              : "";
      // `timeout:`, so the outbox tries again: an unanswered authentication is not a refusal.
      finish(false, `timeout: no answer within ${timeoutMs} ms${why}`);
    }, timeoutMs);
    try {
      ws = new WS(url);
    } catch (err) {
      finish(false, `unreachable: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    ws.onopen = () => ws!.send(JSON.stringify(["EVENT", event]));
    ws.onmessage = (m) => {
      const msg = frame(m.data);
      if (!msg) return;
      if (msg[0] === "AUTH") {
        challenge = challengeOf(msg) ?? challenge;
        if (wantsAuth && challenge !== undefined && authId === undefined) authenticate();
        return;
      }
      if (msg[0] !== "OK") return;
      const reason = typeof msg[3] === "string" ? msg[3] : "";
      if (authId !== undefined && msg[1] === authId) {
        if (msg[2] === true) {
          authed = true;
          ws!.send(JSON.stringify(["EVENT", event]));
        } else finish(false, `auth-required: the relay refused authentication${reason ? `: ${reason}` : ""}`);
        return;
      }
      if (msg[1] !== event.id) return;
      if (msg[2] === true || reasonPrefix(reason) === "duplicate") return finish(true, reason);
      if (reasonPrefix(reason) === "auth-required" && authId === undefined) {
        // NIP-42 lets the challenge come before or after the refusal: answer it now, or when it comes.
        wantsAuth = true;
        if (challenge !== undefined) authenticate();
        return;
      }
      finish(false, reason || "refused: no reason given");
    };
    ws.onerror = () => {
      // onclose follows
    };
    ws.onclose = () => finish(false, "closed: the connection closed before an answer");
  });
}

/**
 * The most subscriptions a reader keeps open on one connection, besides the one a sign of life
 * takes for a moment. relay.ditto.pub announces `max_subscriptions` 20 (NIP-11); the others more.
 */
export const MAX_SUBSCRIPTIONS = 8;
/**
 * The most keys one subscription names in `#p`: the stand relay's limit (infra/relay). strfry
 * refuses a tag filter whose values pass 65 535 bytes together (2 047 keys), ditto announces
 * `max_filter_values` 20 000, and a REQ of 100 keys is about 7 kB, far below the smallest message
 * limit announced (131 072 bytes).
 */
export const MAX_KEYS_PER_SUBSCRIPTION = 100;
/**
 * The most stored events one filter asks a relay for (`limit`). Below the smallest `max_limit` the
 * public relays announce (200, relay.coinos.io), and ditto's `default_limit`, which a filter with no
 * `limit` gets. An answer this long may be cut: the keys it was for are read again, page by page.
 */
export const PAGE_LIMIT = 100;
/** The most pages one key is read in after a cut answer; past them its read is "cut", never "read". */
export const MAX_PAGES = 20;
/** The most filters one page request carries, one per key: the stand relay's own limit (infra/relay MAX_FILTERS). */
export const MAX_FILTERS_PER_REQUEST = 10;
/** A filter no event matches (an id nobody can make), for a sign of life. */
const NOTHING = { ids: ["0".repeat(64)], limit: 0 };

/** One `listen` call's part in a relay's connection. */
interface Reader {
  /** The key read for: x-only, hex, lower case, no 0x. */
  me: string;
  sk: Uint8Array;
  /** The filter's `since` for this key; undefined for everything kept. */
  since: number | undefined;
  onEvent(event: unknown, live: boolean): void;
  report(read: RelayRead): void;
}

/** One subscription on a connection, for the keys of its readers. */
interface Sub {
  id: string;
  readers: Set<Reader>;
  filters: Record<string, unknown>[];
  /** Stored events it sent before its EOSE, and the oldest `created_at` among them. */
  count: number;
  oldest?: number;
  /**
   * A page of a cut answer: one filter per key, the `until` it was sent with, the `created_at` of
   * each event that filter matches, and how many events of the answer name the key at all. A wrap
   * that names two keys of the page may have come for either key's filter, so it is counted for
   * each it matches; one the key's filter does not match still counts in `tagged`, so a relay that
   * ignores `until` does not look as if it sent nothing for the key.
   */
  page?: Map<Reader, { until: number; ats: number[]; tagged: number }>;
  /** The relay sent everything it keeps (EOSE). */
  finished: boolean;
  /** The relay sent a NOTICE before this subscription's EOSE: its answer may have been cut short. */
  noticed?: boolean;
  /** The read ran past its time limit on an open connection: it is watched like one that finished. */
  slow: boolean;
  deadline?: ReturnType<typeof setTimeout>;
  /** The relay's CLOSED reason while the subscription is closed and waits on authentication. */
  closedFor?: string;
  /** Runs while the subscription is closed and waits on authentication. */
  authWait?: ReturnType<typeof setTimeout>;
  /** The relay asked for authentication for this subscription once already. */
  authAsked?: boolean;
}

interface Limits {
  timeoutMs: number;
  maxBackoffMs: number;
  stableMs: number;
  pingMs: number;
  pageLimit: number;
  maxPages: number;
}

/** The filter that reads these readers' keys: one `#p` list, from the earliest `since` any of them asks, at most `limit` events. */
function filterOf(readers: readonly Reader[], limit: number): Record<string, unknown> {
  const filter: Record<string, unknown> = { kinds: [GIFT_WRAP_KIND], "#p": [...new Set(readers.map((r) => r.me))] };
  const sinces = readers.map((r) => r.since);
  if (sinces.every((since) => since !== undefined)) filter.since = Math.min(...(sinces as number[]));
  filter.limit = limit;
  return filter;
}

/** One key's page of a cut answer: its own filter, events no newer than `until`. */
function pageFilter(reader: Reader, until: number, limit: number): Record<string, unknown> {
  return { kinds: [GIFT_WRAP_KIND], "#p": [reader.me], ...(reader.since === undefined ? {} : { since: reader.since }), until, limit };
}

/** Whether an event, to keys `to` at second `at`, is one this reader's page filter, sent with `until`, asks for. */
function inPage(event: unknown, to: readonly string[], at: number, reader: Reader, until: number): boolean {
  const kind = (event as { kind?: unknown } | null)?.kind;
  return kind === GIFT_WRAP_KIND && to.includes(reader.me) && (reader.since === undefined || at >= reader.since) && at <= until;
}

/** A wrap's `created_at`, as a relay sent it (not verified yet). */
function createdAt(event: unknown): number | undefined {
  const at = (event as { created_at?: unknown } | null)?.created_at;
  return typeof at === "number" && Number.isFinite(at) ? at : undefined;
}

/** The keys a gift wrap names in its `p` tags, as a relay sent it (not verified yet). */
function recipients(event: unknown): string[] {
  const tags = (event as { tags?: unknown } | null)?.tags;
  if (!Array.isArray(tags)) return [];
  return tags.filter((t): t is [string, string] => Array.isArray(t) && t[0] === "p" && typeof t[1] === "string").map((t) => t[1].toLowerCase());
}

const newId = () => Math.random().toString(36).slice(2, 10);

/**
 * One connection to one relay, shared by every key a transport listens on there, that reconnects
 * with growing pauses while anyone listens. Keys that start listening together share one
 * subscription (`#p` names them all, at most `MAX_KEYS_PER_SUBSCRIPTION`); a key that comes later
 * gets a subscription of its own on the open connection, and when that would pass
 * `MAX_SUBSCRIPTIONS`, every subscription is closed and the keys asked again together. Each key's
 * read is reported on its own: read when the subscription that names it has sent everything kept
 * (EOSE), failed when that subscription runs past its time limit, or when the connection fails.
 *
 * The pause goes back to its first length only when a connection that completed a read (EOSE)
 * then stayed open for `stableMs`, so neither a relay that accepts the connection and refuses the
 * subscription, nor one that answers in full and then hangs up at once, is hammered. The time
 * limit runs from the moment the socket is made for the keys it opens with, and from the request
 * for a key that comes later: a relay that does not connect, or that closed a subscription and
 * waits on an authentication that never completes, is failed, closed and retried; one that is
 * connected and serving but slow to finish is only reported, and a late EOSE reports it read.
 *
 * A filter asks for at most `pageLimit` stored events, and relays send the newest first. An answer
 * that long may be cut: anyone who knows a key can fill it with wraps and push older ones out, and
 * one key's flood would hide the others of the same filter. So the keys of a cut answer are read
 * again one filter per key, from the oldest `created_at` the answer reached back, in pages that
 * move `until` back while a page is full. A wrap that names several keys of one page counts for
 * each key whose own filter it matches, and `until` moves back only as far as the key's
 * `pageLimit` newest of them: past those it may have come for another key's filter. An answer
 * the relay sent a NOTICE during counts as full, since a relay may say there that it cut it
 * short. A key is reported read only once its last page carried fewer than `pageLimit` events
 * that name it, whatever filter they matched; after a full page whose matches of its own filter
 * reach no further back, or past `maxPages`, it is failed as cut. Pages go one request at a time,
 * beside the subscriptions, which stay open for what comes later.
 *
 * NIP-42: one connection authenticates once for each key it reads for, when a subscription that
 * names the key is refused with `auth-required:` (NIP-42 lets a client authenticate as several
 * keys on one connection). A subscription refused again once all its keys have authenticated
 * fails the connection.
 */
function relayLine(WS: typeof WebSocket, url: string, limits: Limits): { add(reader: Reader): void; remove(reader: Reader): void; check(): void } {
  const { timeoutMs, maxBackoffMs, stableMs, pingMs, pageLimit, maxPages } = limits;
  const readers = new Set<Reader>();
  let pause = FIRST_PAUSE_MS;
  let retry: ReturnType<typeof setTimeout> | undefined;
  /** The current connection, while there is one. */
  let current: { take(reader: Reader): void; drop(reader: Reader): void; ask(): void; shut(): void } | undefined;

  const again = () => {
    if (readers.size === 0 || retry) return;
    retry = setTimeout(() => {
      retry = undefined;
      connect();
    }, pause);
    pause = Math.min(pause * 2, maxBackoffMs);
  };

  const connect = () => {
    if (readers.size === 0) return;
    const startedAt = Date.now();
    const subs = new Map<string, Sub>();
    /** Readers that have no subscription on this connection yet. */
    const pending = new Set<Reader>(readers);
    const pingId = `${newId()}-p`;
    let challenge: string | undefined;
    /** Keys this connection sent an AUTH for (once each), and those the relay accepted. */
    const tried = new Set<string>();
    const authed = new Set<string>();
    /** AUTH event id → the key it was signed with. */
    const authing = new Map<string, string>();
    let opened = false;
    let dead = false;
    /** When a subscription on this connection first completed its read (EOSE), ms. */
    let readAt: number | undefined;
    /** When the relay last said anything on this connection, ms. */
    let heardAt = 0;
    let deadline: ReturnType<typeof setTimeout> | undefined;
    let idle: ReturnType<typeof setInterval> | undefined;
    /** Runs while a sign of life is awaited. */
    let pingWait: ReturnType<typeof setTimeout> | undefined;
    let flushing: ReturnType<typeof setTimeout> | undefined;
    /** Readers whose answer was cut, and how far back and in how many pages they were read so far. */
    const cut = new Map<Reader, { until: number; pages: number }>();
    /** The page request out now, while there is one. */
    let pager: Sub | undefined;
    const socket = (() => {
      try {
        return new WS(url);
      } catch (err) {
        for (const reader of readers) reader.report({ url, state: "failed", reason: `unreachable: ${err instanceof Error ? err.message : String(err)}` });
        again();
        return undefined;
      }
    })();
    if (!socket) return;
    const send = (message: unknown[]) => socket.send(JSON.stringify(message));

    const forget = (sub: Sub) => {
      clearTimeout(sub.deadline);
      clearTimeout(sub.authWait);
      subs.delete(sub.id);
      if (sub === pager) pager = undefined;
    };
    const silence = () => {
      dead = true;
      clearTimeout(deadline);
      clearTimeout(pingWait);
      clearTimeout(flushing);
      clearInterval(idle);
      pingWait = undefined;
      for (const sub of [...subs.values()]) forget(sub);
      if (current === self) current = undefined;
    };
    /** The connection is over: the pause starts afresh only if it read in full and then held. */
    const ended = () => {
      silence();
      if (readAt !== undefined && Date.now() - readAt >= stableMs) pause = FIRST_PAUSE_MS;
      again();
    };
    const fail = (reason: string) => {
      if (dead) return;
      for (const reader of readers) reader.report({ url, state: "failed", reason });
      socket.onopen = null;
      socket.onmessage = null;
      socket.onclose = null;
      try {
        socket.close();
      } catch {
        // already closed
      }
      ended();
    };

    /** Asks for these readers' keys in as few subscriptions as fit, each within `ms`. */
    const open = (batch: Reader[], ms: number) => {
      for (let i = 0; i < batch.length; i += MAX_KEYS_PER_SUBSCRIPTION) {
        const chunk = batch.slice(i, i + MAX_KEYS_PER_SUBSCRIPTION);
        for (const reader of chunk) cut.delete(reader);
        const sub: Sub = { id: newId(), readers: new Set(chunk), filters: [filterOf(chunk, pageLimit)], count: 0, finished: false, slow: false };
        subs.set(sub.id, sub);
        sub.deadline = setTimeout(() => {
          if (sub.finished || dead) return;
          if (sub.closedFor !== undefined) return authStuck(sub);
          // The subscription is open: what the relay sends later is still heard, and a late EOSE reports it read.
          sub.slow = true;
          for (const reader of sub.readers) reader.report({ url, state: "failed", reason: `timeout: the relay did not finish its answer within ${timeoutMs} ms` });
        }, ms);
        send(["REQ", sub.id, ...sub.filters]);
      }
    };

    /** Asks for the next page of the keys whose answer was cut, one request at a time. */
    const nextPage = () => {
      if (dead || !opened || pager !== undefined || cut.size === 0) return;
      const batch = [...cut.keys()].slice(0, MAX_FILTERS_PER_REQUEST);
      const sub: Sub = {
        id: newId(),
        readers: new Set(batch),
        filters: batch.map((reader) => pageFilter(reader, cut.get(reader)!.until, pageLimit)),
        count: 0,
        page: new Map(batch.map((reader) => [reader, { until: cut.get(reader)!.until, ats: [], tagged: 0 }])),
        finished: false,
        slow: false,
      };
      subs.set(sub.id, sub);
      pager = sub;
      sub.deadline = setTimeout(() => {
        if (sub.finished || dead || !subs.has(sub.id)) return;
        if (sub.closedFor !== undefined) return authStuck(sub);
        // Too slow for this page: its keys are not read on this connection, and the others go on.
        for (const reader of sub.readers) {
          cut.delete(reader);
          reader.report({ url, state: "failed", reason: `timeout: the relay did not finish a page of its answer within ${timeoutMs} ms` });
        }
        send(["CLOSE", sub.id]);
        forget(sub);
        nextPage();
      }, timeoutMs);
      try {
        send(["REQ", sub.id, ...sub.filters]);
      } catch {
        fail("closed: the connection could not be written to");
      }
    };

    /** A subscription's stored events are all sent: its keys are read, or read again page by page. */
    const answered = (sub: Sub) => {
      if (!sub.page) {
        if (sub.count < pageLimit && !sub.noticed) {
          for (const reader of sub.readers) reader.report({ url, state: "read" });
          return;
        }
        // Possibly cut: everything newer than the oldest event it reached is in it, for every key.
        for (const reader of sub.readers) cut.set(reader, { until: sub.oldest ?? Math.floor(Date.now() / 1000), pages: 0 });
        return nextPage();
      }
      send(["CLOSE", sub.id]);
      forget(sub);
      for (const [reader, got] of sub.page) {
        const state = cut.get(reader);
        if (!state || !sub.readers.has(reader)) continue;
        state.pages++;
        // How far back this key's own filter was surely answered: its `pageLimit` newest are all
        // in, but a wrap older than them may have come for another key's filter of the same page.
        const ats = got.ats.sort((x, y) => y - x);
        const reached = ats[Math.min(ats.length, pageLimit) - 1];
        // Read only when fewer than `pageLimit` events named the key at all: a relay that ignores
        // `until`, or sends what no filter asked for, must not look as if it sent nothing.
        if (got.tagged < pageLimit && !sub.noticed) {
          cut.delete(reader);
          reader.report({ url, state: "read" });
        } else if (state.pages >= maxPages) {
          cut.delete(reader);
          reader.report({ url, state: "failed", reason: `cut: the relay keeps more than ${pageLimit * maxPages} events for this key, and only the newest were read` });
        } else if (reached === undefined || reached >= state.until) {
          // A page full of one second: `until` cannot reach the rest of that second, so it is cut, never skipped.
          // So is a full page whose events the key's own filter matches reach no further back.
          cut.delete(reader);
          reader.report({
            url,
            state: "failed",
            reason:
              ats.length >= pageLimit
                ? `cut: the relay keeps more than ${pageLimit} events for this key at one second`
                : got.tagged >= pageLimit
                  ? `cut: the relay sent ${pageLimit} or more events for this key in a page, too few of them in its filter to reach further back`
                  : "cut: the relay cut a page of its answer for this key short (NOTICE), and it reached no further back",
          });
        } else {
          state.until = reached;
        }
      }
      nextPage();
    };
    /** Asks for the keys that came while the connection was open. */
    const flush = () => {
      flushing = undefined;
      if (dead || !opened || pending.size === 0) return;
      let batch = [...pending];
      pending.clear();
      const listening = [...subs.values()].filter((sub) => !sub.page).length;
      if (listening + Math.ceil(batch.length / MAX_KEYS_PER_SUBSCRIPTION) > MAX_SUBSCRIPTIONS) {
        // One more would pass the limit: close them all and ask for every key again, together.
        for (const sub of [...subs.values()]) {
          send(["CLOSE", sub.id]);
          if (!sub.page) batch.push(...sub.readers);
          forget(sub);
        }
        batch = [...new Set([...batch, ...cut.keys()])];
        cut.clear();
      }
      try {
        open(batch, timeoutMs);
      } catch {
        fail("closed: the connection could not be written to");
      }
    };

    const authenticate = () => {
      if (challenge === undefined) return;
      for (const sub of subs.values()) {
        if (sub.closedFor === undefined) continue;
        for (const reader of sub.readers) {
          if (tried.has(reader.me)) continue;
          tried.add(reader.me);
          const auth = authEvent(url, challenge, reader.sk);
          authing.set(auth.id, reader.me);
          send(["AUTH", auth]);
        }
      }
    };
    /** The relay closed a subscription, so no EOSE can come for it on this connection: start again. */
    const authStuck = (sub: Sub) => {
      const why = [...sub.readers].some((r) => tried.has(r.me)) ? "it did not answer the NIP-42 authentication" : "it sent no NIP-42 challenge";
      fail(`${sub.closedFor} (${why} within ${timeoutMs} ms)`);
    };

    /**
     * A sign of life: a subscription that matches nothing (`limit: 0`), so the relay answers it
     * with one short frame. Anything the relay says counts. Asked only when every subscription has
     * read in full or ran past its time limit; one still within that limit is left to it.
     */
    const ask = () => {
      if (dead || !opened || pingWait !== undefined) return;
      if (pending.size > 0 || cut.size > 0 || [...subs.values()].some((sub) => !sub.finished && !sub.slow)) return;
      try {
        send(["REQ", pingId, NOTHING]);
      } catch {
        return fail("closed: the connection could not be written to");
      }
      const askedAt = Date.now();
      pingWait = setTimeout(() => {
        pingWait = undefined;
        if (dead || heardAt >= askedAt) return;
        fail(`timeout: the relay went silent (no sign of life within ${timeoutMs} ms)`);
      }, timeoutMs);
    };
    if (pingMs > 0) {
      // Looked at several times within the limit, so a silence is found soon after it reaches it.
      idle = setInterval(() => {
        if (Date.now() - heardAt >= pingMs) ask();
      }, Math.max(50, pingMs / 5));
    }
    deadline = setTimeout(() => {
      if (!opened && !dead) fail(`timeout: no connection within ${timeoutMs} ms`);
    }, timeoutMs);

    socket.onopen = () => {
      opened = true;
      const batch = [...pending];
      pending.clear();
      if (batch.length > 0) open(batch, Math.max(0, startedAt + timeoutMs - Date.now()));
    };
    socket.onmessage = (m) => {
      heardAt = Date.now();
      const msg = frame(m.data);
      if (!msg) return;
      const [type, id] = msg;
      const sub = typeof id === "string" ? subs.get(id) : undefined;
      if (type === "EVENT" && sub) {
        const to = recipients(msg[2]);
        if (!sub.finished) {
          // Counted as the relay sent it, so a page full of junk is known to be full.
          const at = createdAt(msg[2]);
          sub.count++;
          if (at !== undefined && (sub.oldest === undefined || at < sub.oldest)) sub.oldest = at;
          for (const [reader, got] of sub.page ?? []) {
            if (!to.includes(reader.me)) continue;
            got.tagged++;
            if (at !== undefined && inPage(msg[2], to, at, reader, got.until)) got.ats.push(at);
          }
        }
        for (const reader of sub.readers) if (to.includes(reader.me)) reader.onEvent(msg[2], sub.finished && !sub.page);
      } else if (type === "EOSE" && sub) {
        if (sub.finished) return;
        sub.finished = true;
        readAt ??= Date.now();
        clearTimeout(sub.deadline);
        answered(sub);
      } else if (type === "NOTICE") {
        // A NOTICE names no subscription, and a relay may say in one that it cut an answer short
        // (infra/relay: `truncated:`): no answer still coming counts as whole.
        for (const open of subs.values()) if (!open.finished) open.noticed = true;
      } else if ((type === "EOSE" || type === "CLOSED") && id === pingId) {
        // The sign of life came: the subscription it took has done its work.
        if (type === "EOSE") send(["CLOSE", pingId]);
      } else if (type === "AUTH") {
        challenge = challengeOf(msg) ?? challenge;
        authenticate();
      } else if (type === "OK" && typeof id === "string" && authing.has(id)) {
        const key = authing.get(id)!;
        authing.delete(id);
        if (msg[2] !== true) return fail(`auth-required: the relay refused authentication${typeof msg[3] === "string" && msg[3] ? `: ${msg[3]}` : ""}`);
        authed.add(key);
        for (const waiting of [...subs.values()]) {
          if (waiting.closedFor === undefined || ![...waiting.readers].every((r) => authed.has(r.me))) continue;
          waiting.closedFor = undefined;
          clearTimeout(waiting.authWait);
          send(["REQ", waiting.id, ...waiting.filters]);
        }
      } else if (type === "CLOSED" && sub) {
        const reason = typeof msg[2] === "string" && msg[2] ? msg[2] : "closed: the relay closed the subscription";
        const unproven = [...sub.readers].some((r) => !authed.has(r.me));
        if (reasonPrefix(reason) === "auth-required" && !sub.authAsked && unproven) {
          // Once per subscription, and once per key and connection: answer the challenge (now, or
          // when it comes) with each key not yet sent, and ask again once the relay took them all.
          sub.authAsked = true;
          sub.closedFor = reason;
          sub.authWait = setTimeout(() => {
            if (!dead && sub.closedFor !== undefined) authStuck(sub);
          }, timeoutMs);
          authenticate();
          return;
        }
        fail(reason);
      }
    };
    socket.onerror = () => {
      // onclose follows and schedules the reconnection
    };
    socket.onclose = () => {
      if (dead) return;
      const unfinished = new Set([...pending, ...cut.keys()]);
      for (const sub of subs.values()) if (!sub.finished) for (const reader of sub.readers) unfinished.add(reader);
      for (const reader of unfinished) reader.report({ url, state: "failed", reason: "closed: the connection closed before the relay finished its answer" });
      ended();
    };

    const self = {
      take(reader: Reader) {
        pending.add(reader);
        // Keys that start listening in the same moment go out in one request.
        if (opened && flushing === undefined) flushing = setTimeout(flush, 0);
      },
      drop(reader: Reader) {
        pending.delete(reader);
        cut.delete(reader);
        for (const sub of [...subs.values()]) {
          if (!sub.readers.delete(reader) || sub.readers.size > 0) continue;
          forget(sub);
          if (opened) send(["CLOSE", sub.id]);
        }
        nextPage();
      },
      ask,
      shut() {
        const live = opened && socket.readyState === 1;
        const ids = [...subs.keys()];
        silence();
        socket.onopen = null;
        socket.onclose = null;
        socket.onmessage = null;
        try {
          if (live) for (const id of ids) send(["CLOSE", id]);
          socket.close();
        } catch {
          // already closed
        }
      },
    };
    current = self;
  };

  return {
    add(reader) {
      readers.add(reader);
      if (current) current.take(reader);
      else if (!retry) connect();
    },
    remove(reader) {
      if (!readers.delete(reader)) return;
      current?.drop(reader);
      if (readers.size > 0) return;
      // Nobody listens here any more: the connection goes, and a later listener starts afresh.
      clearTimeout(retry);
      retry = undefined;
      pause = FIRST_PAUSE_MS;
      current?.shut();
    },
    check() {
      if (readers.size === 0) return;
      if (retry) {
        // Waiting out a pause: the network may be back, so try now, from the first pause again.
        clearTimeout(retry);
        retry = undefined;
        pause = FIRST_PAUSE_MS;
        connect();
      } else current?.ask();
    },
  };
}

/** A transport over these relays (WebSocket URLs, scheme ws or wss, as configured; none is built in). */
export function nostrTransport(relays: readonly string[], options: TransportOptions = {}): GiveTransport {
  const urls = checkRelays(relays);
  const WS = options.WebSocket ?? globalThis.WebSocket;
  const timeoutMs = options.timeoutMs ?? 3000;
  const maxBackoffMs = options.maxBackoffMs ?? 30_000;
  const stableMs = options.stableMs ?? 30_000;
  const pingMs = options.pingMs ?? 25_000;
  const pageLimit = options.pageLimit ?? PAGE_LIMIT;
  const maxPages = options.maxPages ?? MAX_PAGES;
  /** One connection per relay, shared by every listener of this transport. */
  const lines = new Map<string, ReturnType<typeof relayLine>>();
  const lineTo = (url: string) => {
    let line = lines.get(url);
    if (!line) {
      line = relayLine(WS, url, { timeoutMs, maxBackoffMs, stableMs, pingMs, pageLimit, maxPages });
      lines.set(url, line);
    }
    return line;
  };

  const wrap = (to: Hex, envelope: Envelope | Omit<Envelope, "replyTo">, from?: Hex, at?: number): Wrapped => {
    const key = from ? prefixed(from) : newChatKey().secret;
    const full = { ...envelope, replyTo: (envelope as Envelope).replyTo ?? publicKeyOf(key) } as Envelope;
    const { wrap: event, id } = wrapEnvelope(to, full, key, at ?? Math.floor(Date.now() / 1000));
    // Plain fields only (nostr-tools marks a signed event with a symbol): the outbox stores this as data.
    const plain: NostrEvent = { id: event.id, pubkey: event.pubkey, created_at: event.created_at, kind: event.kind, tags: event.tags, content: event.content, sig: event.sig };
    return { wrap: plain, id, key };
  };

  const publish = (event: NostrEvent, only?: readonly string[]) => {
    const targets = only === undefined ? urls : checkRelays(only);
    return Promise.all(targets.map((url) => publishOne(WS, url, event, timeoutMs)));
  };

  return {
    relays: urls,
    wrap,
    publish,

    async send(to, envelope, from, at) {
      const made = wrap(to, envelope, from, at);
      const answers = await publish(made.wrap);
      return { acks: answers.filter((a) => a.ok).length, of: urls.length, key: made.key, id: made.id, relays: answers };
    },

    listen(secret, onEnvelope, since, listenOptions = {}) {
      const sk = secretBytes(secret);
      const me = bare(getPublicKey(sk));
      const floor = since === undefined ? undefined : Math.floor(since) - (listenOptions.clockMargin ?? CLOCK_MARGIN);
      const relaySince = floor === undefined ? undefined : Math.max(0, floor - WRAP_BACKDATE);
      // A wrap id is marked only once a copy under it verified (its id is the hash of its fields,
      // its signature holds) and opened: a relay that sends junk under a real id cannot shadow the
      // genuine copy from another relay. A verified copy that does not open is remembered apart, so
      // it is not decrypted again: its id fixes its content, so every genuine copy is the same.
      const opened = new Set<string>();
      const unopenable = new Set<string>();
      const seenMessages = new Set<string>();
      const onEvent = (raw: unknown, live: boolean) => {
        const id = (raw as { id?: unknown } | null)?.id;
        if (typeof id !== "string" || opened.has(id) || unopenable.has(id)) return;
        const wrapEvent = verifiedWrap(raw);
        if (!wrapEvent) return; // forged or malformed: the genuine copy may still come from another relay
        let got;
        try {
          got = unwrapEnvelope(wrapEvent, secret);
        } catch {
          unopenable.add(id); // not for this key, or its inner layers fail a check
          return;
        }
        opened.add(id);
        if (floor !== undefined && got.at < floor) return;
        if (listenOptions.hand && !sameHand(got.envelope.hand, listenOptions.hand)) return;
        if (seenMessages.has(got.id)) return;
        seenMessages.add(got.id);
        onEnvelope(got.envelope, got.from, { id: got.id, wrap: id, at: got.at, live });
      };
      const onRead = listenOptions.onRelay ?? (() => {});
      let stopped = false;
      const readers = urls.map((url) => {
        let last: string | undefined;
        const reader: Reader = {
          me,
          sk,
          since: relaySince,
          onEvent: (raw, live) => {
            if (!stopped) onEvent(raw, live);
          },
          report(read) {
            const key = read.state === "read" ? "read" : `failed ${read.reason}`;
            if (stopped || key === last) return;
            last = key;
            onRead(read);
          },
        };
        lineTo(url).add(reader);
        return { url, reader };
      });
      return () => {
        if (stopped) return;
        stopped = true;
        for (const { url, reader } of readers) lineTo(url).remove(reader);
      };
    },

    check() {
      for (const line of [...lines.values()]) line.check();
    },
  };
}
