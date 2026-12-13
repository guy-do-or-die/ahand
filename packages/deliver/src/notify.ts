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
 * secret that alone is enough to send one. Nothing in the clear says aHand: the `d` tag is a value
 * only the key's holder can make, so no one can ask a relay to list watches.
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
import { blobUntil, readFrom, type ShortRelayOptions } from "./short.ts";
import { verifiedEvent } from "./wrap.ts";

export const WATCH_KIND = 30078;
/** How long a watch lasts from when it was last written: ninety days. */
export const WATCH_SECONDS = 90 * 24 * 3600;
/** At most this many places to be told at: one person's tokens in different clients. */
export const MAX_PLACES = 4;
/** At most this many marks of what was read: enough for two devices to see they read the same. */
export const MAX_READ = 16;
/** The longest content of a watch that is opened. */
const MAX_WATCH_CHARS = 16 * 1024;

export type NotifyRole = "raiser" | "giver";

/** The Give a giver waits to be thanked for: what Core logs in `Given` beside `Thanked`. */
export interface ThanksWatch {
  chainId: number;
  core: string;
  handId: string;
  signer: string;
  dataHash: string;
}

/**
 * Where a notification goes, by the way it travels. Today one way: a Farcaster client's URL and
 * token for one person. The field `via` names it, so another way (a browser's Web Push
 * subscription, a UnifiedPush endpoint) is one more kind here.
 */
export interface NotifyTo {
  via: "farcaster";
  url: string;
  token: string;
  /** The language of the notification's words. */
  lang: string;
  /** The site's origin: a notification opens there (the token is for that mini app's domain). */
  site: string;
}

export interface Watch {
  v: 1;
  role: NotifyRole;
  to: NotifyTo[];
  /** `readMark`s of the latest genuine messages read, the newest first. */
  read: string[];
  thanks?: ThanksWatch;
}

async function sha256Hex(text: string): Promise<string> {
  return bytesToHex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))));
}

/** How a watch names a message that was read: the start of its gift wrap's id. */
export function readMark(wrapId: string): string {
  return wrapId.slice(0, 16).toLowerCase();
}

/**
 * The event that asks the server whose public key is `server` to tell this key's holder. Without a
 * `watch` it is empty: it takes an earlier one's place on every relay and asks for nothing.
 */
export async function signWatch(secret: Hex, server: string, watch: Watch | undefined, at: number): Promise<NostrEvent> {
  const sk = secretBytes(secret);
  const own = bytesToHex(getConversationKey(sk, getPublicKey(sk)));
  return finalizeEvent(
    {
      kind: WATCH_KIND,
      created_at: at,
      tags: [
        ["d", await sha256Hex(`ahand/watch/v1\n${own}`)],
        ["expiration", String(at + WATCH_SECONDS)],
      ],
      content: watch ? encrypt(JSON.stringify(watch), getConversationKey(sk, bare(server, "server"))) : "",
    },
    sk,
  );
}

/** A request to the relays to delete this key's events `ids` (NIP-09): a relay may heed it or not. */
export function signDeletion(secret: Hex, ids: readonly string[], at: number): NostrEvent {
  return finalizeEvent({ kind: 5, created_at: at, tags: [...ids.map((id) => ["e", id]), ["k", String(WATCH_KIND)]], content: "" }, secretBytes(secret));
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

function isWatch(value: unknown): value is Watch {
  const w = value as Watch | null;
  if (!w || typeof w !== "object" || w.v !== 1 || (w.role !== "raiser" && w.role !== "giver")) return false;
  if (!Array.isArray(w.to) || w.to.length === 0 || w.to.length > MAX_PLACES) return false;
  if (!w.to.every((to) => to?.via === "farcaster" && isText(to.url, 1024) && isText(to.token, 256) && isText(to.lang, 16) && isText(to.site, 256))) return false;
  if (!Array.isArray(w.read) || w.read.length > MAX_READ || !w.read.every((mark) => typeof mark === "string" && /^[0-9a-f]{16}$/.test(mark))) return false;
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
 * a thanks, its transaction's (`tx`) alone. Keyed by what only the two sides of the watch share, so
 * the client that shows the notification cannot match it to a Hand, a message or a transaction.
 */
export function bellOf(watch: Watch, secret: Hex, other: string, tx?: string): Promise<string> {
  const shared = bytesToHex(getConversationKey(secretBytes(secret), bare(other, "other")));
  return sha256Hex(`ahand/bell/v1\n${shared}\n${tx ? `thanks ${tx}` : [...watch.read].sort().join(",")}`);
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
