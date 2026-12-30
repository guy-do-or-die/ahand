/**
 * A watch: a person's wish to be told, without opening the app, when something comes to one of their
 * keys. It lives on the relays the messages themselves use, so the notify server (apps/notify) keeps
 * nothing: the page writes it, the server reads it at the moment something came. Both sides are
 * here, so they cannot drift apart.
 *
 * On a relay it is one event of kind 30078 (NIP-78, an app's own data), signed by the watched key
 * itself: a Hand's inbox key for its raiser, a Give's chat key for its giver. So only whoever holds a
 * key can ask to be told of what comes to it, and the server, asking relays for that author, meets
 * nobody else's. The kind is addressable: with one `d` tag a newer watch takes the older one's
 * place. The content is encrypted (NIP-44 v2) to the server's key: where to send a notification is a
 * secret that alone is enough to send one. Nothing in the clear names aHand, but a watch can be told
 * from other apps' data by its shape, and a relay may list every event of the kind. So nothing in it
 * ties one person's watches together: the time is back-dated at random and later ones only count on
 * from it (`signWatch`), the end is drawn at random, the size is one whatever it says, and the `d`
 * tag is a value only the key's holder can make.
 *
 * Which notification is a repeat is decided by what the person has read. The watch carries marks of
 * the latest genuine messages their page read (`read`), and `bellOf` hashes them into the
 * notification's id. A Farcaster client drops a second notification with the same id for a day, so
 * whatever comes rings once until something genuine is read. Two devices that read the same messages
 * arrive at the same id without speaking to each other.
 */
import { decrypt, encrypt, getConversationKey } from "nostr-tools/nip44";
import { finalizeEvent, getPublicKey, type NostrEvent } from "nostr-tools/pure";
import { bytesToHex } from "nostr-tools/utils";

import { bare, secretBytes, type Hex } from "./envelope.ts";
import { acksNeeded } from "./relays.ts";
import { blobUntil, readFrom, type ShortRelayOptions } from "./short.ts";
import { WRAP_BACKDATE, verifiedEvent } from "./wrap.ts";

export const WATCH_KIND = 30078;
/** How long a watch lasts at most: ninety days. */
export const WATCH_SECONDS = 90 * 24 * 3600;
/** Its end is drawn at random this long before that, so it does not say when the watch was written. */
export const WATCH_SPREAD = 10 * 24 * 3600;
/** At most this many places to be told at: one person's tokens in different clients. */
export const MAX_PLACES = 4;
/** At most this many marks of what was read: enough for two devices to see they read the same. */
export const MAX_READ = 16;
/**
 * What a watch says is padded with spaces to the first of these that holds it: the first, for any
 * made by this app. Four places of the longest kind, a browser's push subscription each, fit in it,
 * so a watch says by its size neither how many places it has nor of which kind.
 */
const WATCH_CHARS = [4096, 8192] as const;
/** The longest content of a watch that is opened. */
const MAX_WATCH_CHARS = 16 * 1024;

export type NotifyRole = "raiser" | "giver";

/** The Give a giver waits to be thanked or tipped for: what Core logs in `Given` beside `Thanked`. */
export interface ThanksWatch {
  chainId: number;
  core: string;
  handId: string;
  signer: string;
  dataHash: string;
}

/**
 * Where a notification goes, by the way it travels. The field `via` names it, so another way (a
 * UnifiedPush endpoint) is one more kind here. Both kinds carry the language of the words and the
 * site's origin, where the notification opens.
 */
export type NotifyTo = FarcasterTo | WebPushTo;

/** A Farcaster client's URL and token for one person (the token is for that mini app's domain). */
export interface FarcasterTo {
  via: "farcaster";
  url: string;
  token: string;
  /** The language of the notification's words. */
  lang: string;
  /** The site's origin: a notification opens there. */
  site: string;
}

/**
 * A browser's Web Push subscription (W3C Push API): the push service's address for this browser
 * and site, and the two keys its messages are encrypted to (RFC 8291), base64url as the browser
 * gives them. The push service sees when one comes and how long it is, never what it says.
 */
export interface WebPushTo {
  via: "webpush";
  endpoint: string;
  /** The browser's P-256 public key, 65 bytes. */
  p256dh: string;
  /** The shared authentication secret, 16 bytes. */
  auth: string;
  lang: string;
  site: string;
}

/** What tells one place from another of a watch: a Farcaster token, a push endpoint. */
export function placeOf(to: NotifyTo): string {
  return to.via === "webpush" ? to.endpoint : to.token;
}

export interface Watch {
  v: 1;
  role: NotifyRole;
  to: NotifyTo[];
  /** `readMark`s of the latest genuine messages read, the newest first. */
  read: string[];
  /** The id of the last comment under the Hand its raiser has seen, for a public Hand in an open list. */
  said?: string;
  thanks?: ThanksWatch;
}

async function sha256Hex(text: string): Promise<string> {
  return bytesToHex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))));
}

/** How a watch names a message that was read: the start of its gift wrap's id. */
export function readMark(wrapId: string): string {
  return wrapId.slice(0, 16).toLowerCase();
}

export interface WatchTime {
  /** Seconds, by the writer's clock. */
  now: number;
  /** The watch this one takes the place of. */
  after?: NostrEvent | undefined;
  /** `after` nears its end: this one gets a time and an end of its own. */
  anew?: boolean;
}

/**
 * The marks of two copies of a watch as one list, the newest first. Of `theirs` only what was read
 * since the two last agreed is new: what stands after the last mark they share, `ours` has let go.
 */
export function joinedMarks(ours: readonly string[], theirs: readonly string[]): string[] {
  let shared = theirs.length - 1;
  while (shared >= 0 && !ours.includes(theirs[shared]!)) shared--;
  // Nothing shared by a full list: it has outrun the other.
  if (shared < 0 && ours.length >= MAX_READ) return [...ours];
  return [...theirs.slice(0, shared < 0 ? undefined : shared).filter((mark) => !ours.includes(mark)), ...ours].slice(0, MAX_READ);
}

/**
 * The event that asks the server whose public key is `server` to tell this key's holder. Without a
 * `watch` it is empty: it takes an earlier one's place on every relay and asks for nothing.
 *
 * A first watch is back-dated at random as a gift wrap is, so the watches a page writes one after
 * another do not stand together in time. One that takes another's place is a second later than that
 * one and ends when it would: it says that it changed and not when.
 */
export async function signWatch(secret: Hex, server: string, watch: Watch | undefined, { now, after, anew = false }: WatchTime): Promise<NostrEvent> {
  const sk = secretBytes(secret);
  const own = bytesToHex(getConversationKey(sk, getPublicKey(sk)));
  const until = anew ? undefined : after && blobUntil(after);
  const next = (after?.created_at ?? 0) + 1;
  const text = watch && JSON.stringify(watch);
  const size = text && (WATCH_CHARS.find((chars) => chars >= text.length) ?? text.length);
  return finalizeEvent(
    {
      kind: WATCH_KIND,
      created_at: until ? next : Math.max(next, now - Math.floor(Math.random() * WRAP_BACKDATE)),
      tags: [
        ["d", await sha256Hex(`ahand/watch/v1\n${own}`)],
        ["expiration", String(until ?? now + WATCH_SECONDS - Math.floor(Math.random() * WATCH_SPREAD))],
      ],
      content: text && size ? encrypt(text.padEnd(size), getConversationKey(sk, bare(server, "server"))) : "",
    },
    sk,
  );
}

/** A request to the relays to delete this key's events `ids` (NIP-09): a relay may heed it or not. */
export function signDeletion(secret: Hex, ids: readonly string[], at: number, kind = WATCH_KIND): NostrEvent {
  return finalizeEvent({ kind: 5, created_at: at, tags: [...ids.map((id) => ["e", id]), ["k", String(kind)]], content: "" }, secretBytes(secret));
}

/**
 * What a watch says, opened by either side: the server with its secret and the watched key as
 * `other`, the page with the watched key's secret and the server's key. Undefined for an empty one,
 * one written for another server key, or one that is not a watch.
 */
export function openWatch(event: NostrEvent, secret: Hex, other: string): Watch | undefined {
  if (event.content === "" || event.content.length > MAX_WATCH_CHARS) return undefined;
  try {
    const watch: unknown = JSON.parse(decrypt(event.content, getConversationKey(secretBytes(secret), bare(other, "other"))));
    return isWatch(watch) ? watch : undefined;
  } catch {
    return undefined;
  }
}

const isText = (value: unknown, max: number): value is string => typeof value === "string" && value.length > 0 && value.length <= max;

const base64url = (value: unknown, bytes: number): boolean => typeof value === "string" && value.length === Math.ceil((bytes * 4) / 3) && /^[A-Za-z0-9_-]+$/.test(value);

function isPlace(to: NotifyTo | null): boolean {
  if (!to || typeof to !== "object" || !isText(to.lang, 16) || !isText(to.site, 256)) return false;
  if (to.via === "farcaster") return isText(to.url, 1024) && isText(to.token, 256);
  return to.via === "webpush" && isText(to.endpoint, 1024) && to.endpoint.startsWith("https://") && base64url(to.p256dh, 65) && base64url(to.auth, 16);
}

function isWatch(value: unknown): value is Watch {
  const w = value as Watch | null;
  if (!w || typeof w !== "object" || w.v !== 1 || (w.role !== "raiser" && w.role !== "giver")) return false;
  if (!Array.isArray(w.to) || w.to.length === 0 || w.to.length > MAX_PLACES) return false;
  if (!w.to.every(isPlace)) return false;
  if (!Array.isArray(w.read) || w.read.length > MAX_READ || !w.read.every((mark) => typeof mark === "string" && /^[0-9a-f]{16}$/.test(mark))) return false;
  if (w.said !== undefined && (w.role !== "raiser" || !isText(w.said, 128))) return false;
  if (w.thanks === undefined) return true;
  const t = w.thanks;
  return (
    w.role === "giver" &&
    !!t &&
    Number.isSafeInteger(t.chainId) &&
    [t.core, t.signer].every((address) => /^0x[0-9a-fA-F]{40}$/.test(String(address))) &&
    /^[0-9]{1,78}$/.test(String(t.handId)) &&
    /^0x[0-9a-fA-F]{64}$/.test(String(t.dataHash))
  );
}

/**
 * The id of a notification: about a message, the same until the person reads something genuine; about
 * a thanks or a tip, that and its transaction alone (`paid`: `thanks <tx>`, `tip <tx>`). Keyed by what only the two sides of the watch share, so
 * the client that shows the notification cannot match it to a Hand, a message or a transaction.
 */
export function bellOf(watch: Watch, secret: Hex, other: string, paid?: string): Promise<string> {
  return bell(secret, other, paid ?? [...watch.read].sort().join(","));
}

/**
 * The id of a notification about comments: the same until the raiser sees a newer one, and never an
 * answer's. Anybody may comment, so comments must not stand in for an answer.
 */
export function commentsBellOf(watch: Watch, secret: Hex, other: string): Promise<string> {
  return bell(secret, other, `comments ${watch.said ?? ""}`);
}

function bell(secret: Hex, other: string, about: string): Promise<string> {
  const shared = bytesToHex(getConversationKey(secretBytes(secret), bare(other, "other")));
  return sha256Hex(`ahand/bell/v1\n${shared}\n${about}`);
}

/** The event that stands among copies of a watch: the newest, and of two of one second the one with the lower id (NIP-01). */
export function newestOf(events: Iterable<NostrEvent | undefined>): NostrEvent | undefined {
  let newest: NostrEvent | undefined;
  for (const event of events) {
    if (event && (!newest || event.created_at > newest.created_at || (event.created_at === newest.created_at && event.id < newest.id))) newest = event;
  }
  return newest;
}

/**
 * Asks every relay at once for the watch `key` signed: for each relay that answered, the newest
 * copy it has, or undefined where it has none. A copy counts only when its id and signature verify
 * and its time has not run out. Every relay is waited for, up to `timeoutMs` (default 4 000): one
 * that lost the latest still serves an older one.
 */
export async function readWatch(relays: readonly string[], key: string, options: ShortRelayOptions & { timeoutMs?: number; now?: number } = {}): Promise<Map<string, NostrEvent | undefined>> {
  const author = bare(key, "key");
  const now = options.now ?? Math.floor(Date.now() / 1000);
  const held = new Map<string, NostrEvent | undefined>();
  await Promise.all(
    [...new Set(relays)].map(async (url) => {
      const copies: NostrEvent[] = [];
      const how = await readFrom(options.WebSocket ?? globalThis.WebSocket, url, { kinds: [WATCH_KIND], authors: [author], limit: 4 }, options.timeoutMs ?? 4000, (raw) => {
        const event = verifiedEvent(raw, WATCH_KIND);
        if (event && event.pubkey === author && (blobUntil(event) ?? 0) > now) copies.push(event);
        return false;
      });
      if (how === "eose" || copies.length > 0) held.set(url, newestOf(copies));
    }),
  );
  return held;
}

/**
 * Whether enough relays answered `readWatch` for a watch that stands to have been seen. One stands on
 * as many relays as a delivery needs, so fewer than that may be silent. One quick relay is not
 * enough: it may be one that takes no watches at all, and it answers "none" too.
 */
export function wouldBeSeen(relays: readonly string[], held: ReadonlyMap<string, NostrEvent | undefined>): boolean {
  const all = new Set(relays).size;
  return all - held.size < acksNeeded(all);
}
