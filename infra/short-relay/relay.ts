/**
 * aHand's short-link relay: a NIP-01 relay that keeps only the first record sent to one key.
 *
 * A short link's records (`@ahand/deliver` short.ts) are gift wraps (kind 1059) sent to a key the
 * link derives, and that key's public half is their one `p` tag. On a public relay anyone who
 * reads it sees that tag and may send other events to it; the reader passes them over, as they
 * never hash to the link's key, but they may come first and slow it. This relay takes one event
 * per `p` tag, the first, and refuses every other: the app gives it the records before any other
 * relay shows them to anyone (`storeBlobs`' `first`), so the first is the link's own. It never
 * deletes on request (no kind 5): only an event's own `expiration` ends it.
 *
 * It is meant to stand beside the public relays, not instead of them, and only for short links:
 * a delivery relay must take many wraps for one inbox, so delivery never writes here.
 *
 * What it takes: kind 1059 only, a valid id and signature, exactly one `p` tag, an `expiration`
 * no later than MAX_LIFETIME from now, `created_at` no more than MAX_BACKDATE in the past nor
 * MAX_AHEAD in the future, at most MAX_EVENT_BYTES. Writes are limited per address
 * (WRITES_PER_MINUTE) and the store as a whole (MAX_EVENTS). What it answers: a REQ whose every
 * filter names `ids` or `#p` (nobody can list what is kept), at most MAX_FILTER_VALUES values each,
 * stored events newest first, then EOSE; a subscription ends there, as a record is never pushed
 * to anyone who waits for it. It logs counts, never content,
 * ids or keys. Its store is one SQLite file (`dbPath`), or memory for tests.
 *
 *   SHORT_RELAY_DB=/data/short.db PORT=8080 HOST=0.0.0.0 TRUST_PROXY=fly-client-ip bun infra/short-relay/relay.ts
 */
import { Database } from "bun:sqlite";
import { verifyEvent, type NostrEvent } from "nostr-tools/pure";

/** The one kind kept: a gift wrap (NIP-59), the kind of a short link's record. */
export const GIFT_WRAP_KIND = 1059;
/** Largest event taken, as the UTF-8 bytes of its JSON: a record of 16 384 characters seals to about 22 kB. */
export const MAX_EVENT_BYTES = 32 * 1024;
/** Largest WebSocket message taken: one largest event and its frame. Bun closes the socket on anything longer. */
export const MAX_MESSAGE_BYTES = 2 * MAX_EVENT_BYTES;
/** Events kept at most; past that, a new one is refused until some expire. About 2 GB of the largest. */
export const MAX_EVENTS = 1_000_000;
/** The longest an event may ask to be kept: a short link's 180 days and a day to spare. */
export const MAX_LIFETIME = 181 * 24 * 60 * 60;
/** How far back `created_at` may stand: a gift wrap is back-dated up to two days (NIP-59), and a day to spare. */
export const MAX_BACKDATE = 3 * 24 * 60 * 60;
/** How far ahead of the clock `created_at` may stand. */
export const MAX_AHEAD = 30 * 60;
/** Events one address may write in a minute. A short link is two; a page that tends lost ones gives back a few more. */
export const WRITES_PER_MINUTE = 30;
/** Connections one address may hold at once. */
export const CONNECTIONS_PER_ADDRESS = 20;
/** Subscriptions one connection may hold at once: each ends at its EOSE, as nothing new is ever pushed. */
export const MAX_SUBS_PER_CLIENT = 20;
/** Filters in one REQ. */
export const MAX_FILTERS = 10;
/** Values in one filter's `ids`, `kinds` or `#p`. */
export const MAX_FILTER_VALUES = 100;
/** Events in one answer at most. */
export const MAX_LIMIT = 500;
/** How often expired events are removed. */
export const SWEEP_MS = 60 * 60 * 1000;

const LOOPBACK = new Set(["127.0.0.1", "::1", "localhost"]);

interface Filter {
  ids?: string[];
  kinds?: number[];
  "#p"?: string[];
  since?: number;
  until?: number;
  limit?: number;
}

export interface ShortRelayOptions {
  port: number;
  /** 127.0.0.1 by default. Any other than loopback needs `allowRemote`. */
  hostname?: string;
  allowRemote?: boolean;
  /** The SQLite file; memory when absent (tests). */
  dbPath?: string;
  /** The header a proxy in front names the visitor's address in (`fly-client-ip`); absent: the socket's own address. */
  trustProxy?: string;
  /** Where count lines go; console.log by default. */
  log?: (line: string) => void;
  /** The clock in seconds, for tests. */
  now?: () => number;
  /** Lower limits than the defaults, for tests. */
  limits?: { maxEvents?: number; writesPerMinute?: number };
}

export interface RunningShortRelay {
  port: number;
  url: string;
  /** Counts only: what the log says. */
  counts(): { stored: number; accepted: number; refused: number; taken: number; clients: number };
  /** Removes expired events now (the relay does it every SWEEP_MS on its own). */
  sweep(): number;
  stop(): Promise<void>;
}

/** A copy with only the event's own fields, so verification never trusts a cached flag. */
function eventOf(v: unknown): NostrEvent | undefined {
  if (!v || typeof v !== "object") return undefined;
  const e = v as Record<string, unknown>;
  if (
    typeof e.id !== "string" ||
    typeof e.pubkey !== "string" ||
    typeof e.sig !== "string" ||
    typeof e.content !== "string" ||
    !Number.isInteger(e.kind) ||
    !Number.isInteger(e.created_at) ||
    !Array.isArray(e.tags) ||
    !e.tags.every((t) => Array.isArray(t) && t.every((s) => typeof s === "string"))
  ) {
    return undefined;
  }
  return { id: e.id, pubkey: e.pubkey, created_at: e.created_at as number, kind: e.kind as number, tags: e.tags as string[][], content: e.content, sig: e.sig };
}

const HEX64 = /^[0-9a-f]{64}$/;

/** Why an event is refused (the OK message), or its `p` tag and `expiration` when it may be kept. */
export function judge(event: NostrEvent, now: number): { p: string; expiration: number } | string {
  if (event.kind !== GIFT_WRAP_KIND) return "blocked: this relay keeps short links' records only (kind 1059)";
  const ps = event.tags.filter((tag) => tag[0] === "p");
  if (ps.length !== 1 || !HEX64.test(ps[0]![1] ?? "")) return "invalid: exactly one p tag";
  const expirations = event.tags.filter((tag) => tag[0] === "expiration");
  const expiration = Number(expirations[0]?.[1]);
  if (expirations.length !== 1 || !Number.isSafeInteger(expiration)) return "invalid: exactly one expiration tag";
  if (expiration <= now) return "invalid: already expired";
  if (expiration > now + MAX_LIFETIME) return "invalid: kept 181 days at most";
  if (event.created_at < now - MAX_BACKDATE) return "invalid: created_at too far in the past";
  if (event.created_at > now + MAX_AHEAD) return "invalid: created_at in the future";
  if (!verifyEvent({ ...event })) return "invalid: bad id or signature";
  return { p: ps[0]![1]!, expiration };
}

function isFilter(v: unknown): v is Filter {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const f = v as Record<string, unknown>;
  const strings = (x: unknown) => x === undefined || (Array.isArray(x) && x.every((s) => typeof s === "string"));
  const ints = (x: unknown) => x === undefined || (Array.isArray(x) && x.every((n) => Number.isInteger(n)));
  const int = (x: unknown) => x === undefined || Number.isInteger(x);
  return strings(f.ids) && ints(f.kinds) && strings(f["#p"]) && int(f.since) && int(f.until) && int(f.limit);
}

/** Why a well-formed filter is refused, or undefined when it is served. */
function refusal(f: Filter): string | undefined {
  if (!f.ids && !f["#p"]) return "restricted: a filter must name the events it wants (ids) or the key they were sent to (#p)";
  for (const values of [f.ids, f.kinds, f["#p"]]) {
    if (values && values.length > MAX_FILTER_VALUES) return `restricted: at most ${MAX_FILTER_VALUES} values in ids, kinds or #p`;
  }
  return undefined;
}

export function startShortRelay(options: ShortRelayOptions): RunningShortRelay {
  const hostname = options.hostname ?? "127.0.0.1";
  if (!LOOPBACK.has(hostname) && !options.allowRemote) throw new Error(`short relay: refusing to listen on ${hostname} unless allowRemote`);
  const log = options.log ?? ((line: string) => console.log(line));
  const now = options.now ?? (() => Math.floor(Date.now() / 1000));
  const maxEvents = options.limits?.maxEvents ?? MAX_EVENTS;
  const writesPerMinute = options.limits?.writesPerMinute ?? WRITES_PER_MINUTE;

  const db = new Database(options.dbPath ?? ":memory:", { create: true });
  db.run("PRAGMA journal_mode = WAL");
  db.run("CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, p TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL, expiration INTEGER NOT NULL, json TEXT NOT NULL)");
  db.run("CREATE INDEX IF NOT EXISTS events_expiration ON events (expiration)");
  const count = db.query<{ n: number }, []>("SELECT count(*) AS n FROM events");
  const byP = db.query<{ id: string }, [string, number]>("SELECT id FROM events WHERE p = ? AND expiration > ?");
  const insert = db.query("INSERT INTO events (id, p, created_at, expiration, json) VALUES (?, ?, ?, ?, ?)");
  const removeP = db.query("DELETE FROM events WHERE p = ? AND expiration <= ?");
  const removeExpired = db.query("DELETE FROM events WHERE expiration <= ?");

  let accepted = 0;
  let refused = 0;
  let taken = 0;
  const writes = new Map<string, number[]>();
  const connections = new Map<string, number>();
  let clients = 0;

  const sweep = (): number => removeExpired.run(now()).changes;
  const sweeper = setInterval(sweep, SWEEP_MS);
  const counter = setInterval(() => log(`short relay: ${count.get()!.n} kept, ${accepted} taken, ${refused} refused, ${taken} keys already held, ${clients} clients`), 10 * 60 * 1000);

  /** Whether `address` may write one more event now (a sliding minute). */
  const mayWrite = (address: string): boolean => {
    const t = Date.now();
    const recent = (writes.get(address) ?? []).filter((at) => t - at < 60_000);
    if (recent.length >= writesPerMinute) {
      writes.set(address, recent);
      return false;
    }
    recent.push(t);
    writes.set(address, recent);
    if (writes.size > 100_000) writes.clear();
    return true;
  };

  const answer = (filters: Filter[]): NostrEvent[] => {
    const found = new Map<string, NostrEvent>();
    const at = now();
    for (const f of filters) {
      const limit = Math.min(f.limit ?? MAX_LIMIT, MAX_LIMIT);
      if (limit <= 0) continue;
      const where: string[] = ["expiration > ?"];
      const args: (string | number)[] = [at];
      if (f.ids) {
        where.push(`id IN (${f.ids.map(() => "?").join(",")})`);
        args.push(...f.ids);
      }
      if (f["#p"]) {
        where.push(`p IN (${f["#p"].map(() => "?").join(",")})`);
        args.push(...f["#p"]);
      }
      if (f.kinds && !f.kinds.includes(GIFT_WRAP_KIND)) continue;
      if (f.since !== undefined) {
        where.push("created_at >= ?");
        args.push(f.since);
      }
      if (f.until !== undefined) {
        where.push("created_at <= ?");
        args.push(f.until);
      }
      const rows = db.query<{ json: string }, (string | number)[]>(`SELECT json FROM events WHERE ${where.join(" AND ")} ORDER BY created_at DESC LIMIT ${limit}`).all(...args);
      for (const row of rows) {
        const event = JSON.parse(row.json) as NostrEvent;
        found.set(event.id, event);
      }
    }
    return [...found.values()].sort((a, b) => b.created_at - a.created_at);
  };

  type Socket = Bun.ServerWebSocket<{ address: string }>;
  const send = (ws: Socket, message: unknown[]): void => {
    ws.send(JSON.stringify(message));
  };

  const onEvent = (ws: Socket, raw: unknown) => {
    const event = eventOf(raw);
    const id = typeof (raw as { id?: unknown } | null)?.id === "string" ? (raw as { id: string }).id : "";
    const refuse = (reason: string) => {
      refused += 1;
      send(ws, ["OK", id, false, reason]);
    };
    if (!event) return refuse("invalid: not an event");
    if (new TextEncoder().encode(JSON.stringify(event)).length > MAX_EVENT_BYTES) return refuse("invalid: too large");
    const at = now();
    const judged = judge(event, at);
    if (typeof judged === "string") return refuse(judged);
    const held = byP.get(judged.p, at);
    if (held) {
      if (held.id === event.id) return send(ws, ["OK", event.id, true, "duplicate: already have this event"]);
      taken += 1;
      return refuse("blocked: this key already has its record");
    }
    if (!mayWrite(ws.data.address)) return refuse("rate-limited: too many events from this address");
    if (count.get()!.n >= maxEvents && sweep() === 0) return refuse("error: this relay is full");
    removeP.run(judged.p, at);
    try {
      insert.run(event.id, judged.p, event.created_at, judged.expiration, JSON.stringify(event));
    } catch {
      // Another connection took the key between the read and the write, or the same event arrived twice.
      const again = byP.get(judged.p, at);
      if (again?.id === event.id) return send(ws, ["OK", event.id, true, "duplicate: already have this event"]);
      taken += 1;
      return refuse("blocked: this key already has its record");
    }
    accepted += 1;
    send(ws, ["OK", event.id, true, ""]);
  };

  const onReq = (ws: Socket, message: unknown[]) => {
    const sub = message[1];
    if (typeof sub !== "string" || sub.length === 0 || sub.length > 64) return send(ws, ["NOTICE", "invalid: a subscription needs a name of 1 to 64 characters"]);
    const filters = message.slice(2);
    if (filters.length === 0 || filters.length > MAX_FILTERS || !filters.every(isFilter)) return send(ws, ["CLOSED", sub, `invalid: 1 to ${MAX_FILTERS} filters`]);
    for (const f of filters as Filter[]) {
      const why = refusal(f);
      if (why) return send(ws, ["CLOSED", sub, why]);
    }
    for (const event of answer(filters as Filter[])) send(ws, ["EVENT", sub, event]);
    send(ws, ["EOSE", sub]);
  };

  const info = {
    name: "aHand short links",
    description: "Keeps the first record sent to one key (kind 1059, one p tag) until its expiration, for aHand's short links. Nothing else is kept, nothing is deleted on request, nothing can be listed.",
    supported_nips: [1, 11, 40],
    software: "aHand infra/short-relay",
    limitation: { max_message_length: MAX_MESSAGE_BYTES, max_subscriptions: MAX_SUBS_PER_CLIENT, max_filters: MAX_FILTERS, max_limit: MAX_LIMIT, auth_required: false, payment_required: false },
  };

  const server = Bun.serve<{ address: string }>({
    port: options.port,
    hostname,
    fetch(request, srv) {
      const forwarded = options.trustProxy ? request.headers.get(options.trustProxy) : null;
      const address = forwarded?.trim() || srv.requestIP(request)?.address || "unknown";
      if (request.headers.get("upgrade")?.toLowerCase() === "websocket") {
        if ((connections.get(address) ?? 0) >= CONNECTIONS_PER_ADDRESS) return new Response("too many connections", { status: 429 });
        if (srv.upgrade(request, { data: { address } })) return undefined;
        return new Response("upgrade failed", { status: 400 });
      }
      if (request.headers.get("accept")?.includes("application/nostr+json")) {
        return new Response(JSON.stringify(info), { headers: { "content-type": "application/nostr+json", "access-control-allow-origin": "*" } });
      }
      return new Response("aHand short-link relay: connect with a WebSocket.\n", { headers: { "content-type": "text/plain" } });
    },
    websocket: {
      maxPayloadLength: MAX_MESSAGE_BYTES,
      open(ws) {
        clients += 1;
        connections.set(ws.data.address, (connections.get(ws.data.address) ?? 0) + 1);
      },
      close(ws) {
        clients -= 1;
        const left = (connections.get(ws.data.address) ?? 1) - 1;
        if (left <= 0) connections.delete(ws.data.address);
        else connections.set(ws.data.address, left);
      },
      message(ws, data) {
        let message: unknown;
        try {
          message = JSON.parse(String(data));
        } catch {
          return send(ws, ["NOTICE", "invalid: not JSON"]);
        }
        if (!Array.isArray(message)) return send(ws, ["NOTICE", "invalid: not a message"]);
        if (message[0] === "EVENT") return onEvent(ws, message[1]);
        if (message[0] === "REQ") return onReq(ws, message);
        if (message[0] === "CLOSE") return send(ws, ["CLOSED", String(message[1]), ""]);
        return send(ws, ["NOTICE", "invalid: unknown message"]);
      },
    },
  });

  const port = server.port!;
  log(`short relay: listening on ${hostname}:${port}`);
  return {
    port,
    url: `ws://${hostname.includes(":") ? `[${hostname}]` : hostname}:${port}`,
    counts: () => ({ stored: count.get()!.n, accepted, refused, taken, clients }),
    sweep,
    async stop() {
      clearInterval(sweeper);
      clearInterval(counter);
      await server.stop(true);
      db.close();
    },
  };
}

if (import.meta.main) {
  const env = process.env;
  startShortRelay({
    port: Number(env.PORT ?? 8080),
    hostname: env.HOST ?? "127.0.0.1",
    allowRemote: env.HOST !== undefined && !LOOPBACK.has(env.HOST),
    ...(env.SHORT_RELAY_DB ? { dbPath: env.SHORT_RELAY_DB } : {}),
    ...(env.TRUST_PROXY ? { trustProxy: env.TRUST_PROXY } : {}),
  });
}
