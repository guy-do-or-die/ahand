import { MAX_PLACES, MAX_READ, newestOf, openWatch, publicKeyOf, readMark, readWatch, signDeletion, signWatch, storeBlobs, type Hex, type NostrEvent, type NotifyRole, type NotifyTo, type OutboxEntry, type ThanksWatch, type Watch } from "@ahand/deliver";
import type { sdk as Sdk } from "@farcaster/miniapp-sdk";

import { config } from "./config";
import { currentLang } from "./i18n";
import { miniApp } from "./miniapp";
import { deviceClock, get, loadPrefs, put, setPref } from "./store/db";

/**
 * Being told without opening the app (docs/notify.md). The site's notify server (apps/notify, at
 * /api/notify when the configuration says `notify`) sends a Farcaster notification when a gift
 * wrap reaches a watched key or a watched Give is thanked. It keeps nothing: the wish to be told is a
 * watch on the relays (@ahand/deliver notify.ts), and this page writes it. This module is all the
 * app does for it:
 *
 *   - `watchKey`: inside a Farcaster client that gives this page notification details for the
 *     person (the client puts them into the mini app's context once the app is added with
 *     notifications on), keeps a watch for a key on the relays: a Hand's inbox key for its raiser, a
 *     Give's chat key for its giver. Each call, as the page that knows the key opens, gives the watch
 *     back to the relays that lost it. With `ask`, right after the person raised or answered, the
 *     client is asked once on this device to add the app (its own sheet), and only once the server
 *     says it has a key: that one asking is not spent on nothing. With `read`, a genuine message was
 *     read here for the first time: the watch says so, and what comes next rings again.
 *   - `toldSent`: any page, in a client or not, says a wrap it sent was taken by a relay. The
 *     server reads that wrap from a relay before it tells anyone.
 *   - `toldThanked`: the raiser's page says which transaction thanked a Hand, and whose answer.
 *
 * The device keeps each watch as it was signed (store/db.ts `watches`), so a reload writes nothing
 * anew, and one lost by every relay is given again word for word. Another device of the same person
 * finds the watch on the relays and goes on from it: the newest stands, with the places and the
 * marks of both.
 *
 * Nothing here is waited for or shown: a failure leaves the app as it was.
 */

/** The pauses before each time the server is told the same again: a relay or a node it reads may be a moment behind, or a client not answer. */
export const AGAIN_MS = [0, 5_000, 30_000] as const;
/** A watch older than this is written anew when its page opens, so it ends no sooner than sixty days after that. */
export const RENEW_SECONDS = 30 * 24 * 3600;

type Details = { url: string; token: string };
type Client = Pick<typeof Sdk, "on" | "actions"> & { context: Promise<{ client: { notificationDetails?: Details } }> };

/** What the notifier needs from the page: each is the real one in the app, a stand-in in its tests. */
export interface NotifyPorts {
  on: boolean;
  client: () => Promise<Client | undefined>;
  /** The server's public key; undefined while it has none or does not answer. */
  server: () => Promise<string | undefined>;
  post: (path: "/api/notify/sent" | "/api/notify/thanked", body: unknown) => Promise<boolean>;
  relays: readonly string[];
  /** The watch this device keeps for a key, and its writing. */
  kept: (key: string) => Promise<NostrEvent | undefined>;
  keep: (event: NostrEvent) => Promise<void>;
  origin: () => string;
  lang: () => string;
  /** Milliseconds. */
  now: () => number;
  pause: (ms: number) => Promise<void>;
  asked: () => Promise<boolean>;
  markAsked: () => Promise<void>;
}

export interface WatchOptions {
  ask?: boolean;
  /** The Give a thanks is waited for; null once none can come; absent leaves what the watch says. */
  thanks?: ThanksWatch | null;
  /** The gift wrap of a genuine message this device read for the first time. */
  read?: string;
}

/** One key this page wants watched, and what its watch does not say yet. */
interface Want {
  role: NotifyRole;
  secret: Hex;
  key: string;
  thanks?: ThanksWatch | null;
  read: Set<string>;
  /** Tokens taken back. */
  gone: Set<string>;
  /** The relays hold the watch as this page wants it. */
  done: boolean;
}

export function notifier(ports: NotifyPorts) {
  let details: Details | undefined;
  let listening: Promise<void> | undefined;
  /** By key: kept for the page's life, so a watch asked for before the client gave details is written once it does. */
  const wanted = new Map<string, Want>();
  /** The watches waiting to be written. One at a time: a list may know many keys, and each asks every relay. */
  const line: Want[] = [];
  let working: Promise<void> | undefined;
  /** Wraps and transactions already said. */
  const told = new Set<string>();

  const seconds = () => Math.floor(ports.now() / 1000);

  /** `base` as it stands when it says all that is wanted, else the watch that does and takes its place. */
  async function renewed(want: Want, base: NostrEvent | undefined, server: string): Promise<NostrEvent | undefined> {
    const was = base && openWatch(base, want.secret, server);
    let to = (was?.to ?? []).filter((place) => !want.gone.has(place.token));
    if (details) {
      const here: NotifyTo = { via: "farcaster", url: details.url, token: details.token, lang: ports.lang() || "en", site: ports.origin() };
      // Another token is another client of the person's: it stays.
      if (!to.some((place) => JSON.stringify(place) === JSON.stringify(here))) to = [here, ...to.filter((place) => place.token !== here.token)].slice(0, MAX_PLACES);
    }
    const before = was?.read ?? [];
    const read = [...[...want.read].reverse().filter((mark) => !before.includes(mark)), ...before].slice(0, MAX_READ);
    const thanks = want.thanks === undefined ? was?.thanks : want.thanks;
    const next: Watch | undefined = to.length > 0 ? { v: 1, role: want.role, to, read, ...(thanks ? { thanks } : {}) } : undefined;
    if (!base && !next) return undefined;
    if (base && base.created_at > seconds() - RENEW_SECONDS && (was ? JSON.stringify(was) === JSON.stringify(next) : !next && base.content === "")) return base;
    return signWatch(want.secret, server, next, Math.max(seconds(), (base?.created_at ?? 0) + 1));
  }

  async function write(want: Want): Promise<void> {
    const server = await ports.server();
    if (!server) return;
    const [read, gone] = [[...want.read], [...want.gone]];
    const kept = await ports.kept(want.key).catch(() => undefined);
    // Written down before the relays are asked: the page may close at any moment, and the next one gives them this.
    let event = kept && (await renewed(want, kept, server));
    if (event && event !== kept) await ports.keep(event).catch(() => undefined);
    const held = await readWatch(ports.relays, want.key, { now: seconds() });
    const theirs = newestOf(held.values());
    // Another device of the person's wrote a newer one meanwhile: this page goes on from that.
    if (!event || (theirs && theirs.created_at > kept!.created_at && theirs.id !== event.id)) {
      event = await renewed(want, theirs, server);
      if (!event) return;
      await ports.keep(event).catch(() => undefined);
    }
    const id = event.id;
    const lacking = id === kept?.id || id === theirs?.id ? [...held].filter(([, copy]) => copy?.id !== id).map(([url]) => url) : ports.relays;
    const given = lacking.length > 0 && (await storeBlobs(lacking, [event])).ok;
    if (gone.length > 0) {
      const old = [kept?.id, theirs?.id].filter((one) => one !== undefined && one !== id) as string[];
      if (old.length > 0) void storeBlobs(ports.relays, [signDeletion(want.secret, old, seconds())]).catch(() => undefined);
    }
    for (const mark of read) want.read.delete(mark);
    for (const token of gone) want.gone.delete(token);
    want.done = given || [...held.values()].some((copy) => copy?.id === id);
  }

  /** Puts a watch in the line, `first` ahead of the others; resolves once the line is empty. */
  function queue(want: Want, first = false): Promise<void> {
    const at = line.indexOf(want);
    if (at >= 0 && first) line.splice(at, 1);
    if (first) line.unshift(want);
    else if (at < 0) line.push(want);
    working ??= (async () => {
      while (line.length > 0) await write(line.shift()!).catch(() => undefined);
      working = undefined;
    })();
    return working;
  }

  /** New details from the client, or none: every watch of this page goes with them, and the token before is taken back. */
  function take(next: Details | undefined): void {
    const before = details?.token;
    details = next;
    for (const want of wanted.values()) {
      want.done = false;
      if (next) want.gone.delete(next.token);
      if (before && before !== next?.token) want.gone.add(before);
      if (next || want.gone.size > 0) void queue(want);
    }
  }

  /** The client's details now, kept up to date from its events: added, notifications on and off, removed. */
  async function follow(client: Client): Promise<void> {
    listening ??= (async () => {
      try {
        details = (await client.context).client.notificationDetails ?? undefined;
      } catch {
        details = undefined;
      }
      client.on("miniAppAdded", ({ notificationDetails }) => take(notificationDetails));
      client.on("notificationsEnabled", ({ notificationDetails }) => take(notificationDetails));
      client.on("notificationsDisabled", () => take(undefined));
      client.on("miniAppRemoved", () => take(undefined));
    })();
    await listening;
  }

  /** Says one thing once, and again after a pause while the server has no answer to it. */
  async function say(id: string, path: "/api/notify/sent" | "/api/notify/thanked", body: unknown): Promise<void> {
    told.add(id);
    for (const ms of AGAIN_MS) {
      if (ms > 0) await ports.pause(ms);
      if (await ports.post(path, body)) return;
    }
    told.delete(id);
  }

  return {
    /**
     * Keeps a watch on `secret`'s key for this person, inside a Farcaster client only. `ask`: the
     * person just raised or answered, and the client has not been asked on this device yet: it shows
     * its own sheet to add the app (notifications come on with it).
     */
    async watchKey(role: NotifyRole, secret: Hex, options: WatchOptions = {}): Promise<void> {
      if (!ports.on) return;
      const client = await ports.client();
      if (!client) return;
      await follow(client);
      const key = publicKeyOf(secret).slice(2);
      const want: Want = wanted.get(key) ?? { role, secret, key, read: new Set(), gone: new Set(), done: false };
      wanted.set(key, want);
      if (options.thanks !== undefined && JSON.stringify(options.thanks) !== JSON.stringify(want.thanks)) {
        want.thanks = options.thanks;
        want.done = false;
      }
      if (options.read) {
        want.read.add(readMark(options.read));
        want.done = false;
      }
      if (!details && options.ask && !(await ports.asked()) && (await ports.server())) {
        await ports.markAsked();
        try {
          const added = await client.actions.addMiniApp();
          if (added?.notificationDetails) take(added.notificationDetails);
        } catch {
          // refused, or the client cannot add this domain: nothing changes
        }
      }
      if (details && !want.done) await queue(want, options.read !== undefined);
    },

    /**
     * Says that a wrap this page sent was taken by a relay: once per wrap, and only for one tried in
     * the last ten minutes, so a page that lists old entries again says nothing.
     */
    toldSent(entry: OutboxEntry): void {
      if (!ports.on || !entry.wrap || entry.acks < 1 || told.has(entry.wrap.id)) return;
      if (entry.lastTry === undefined || ports.now() / 1000 - entry.lastTry > 600) return;
      void say(entry.wrap.id, "/api/notify/sent", { id: entry.wrap.id, to: entry.to, kind: entry.envelope.kind });
    },

    /**
     * Says that transaction `tx` thanked the answer whose giver writes from chat key `to`: the server
     * reads the transaction and tells the giver. An answer that was pasted names no chat key, and its
     * giver is not told.
     */
    toldThanked(tx: Hex, to: string | undefined): void {
      const id = tx.toLowerCase();
      if (!ports.on || !to || told.has(id)) return;
      void say(id, "/api/notify/thanked", { tx: id, to });
    },
  };
}

/**
 * Says something to the notify server, each address a literal path on this site. True once it
 * answered for good, a server with no key (503) too; not while no relay or node it reads has what the
 * page speaks of (404), it is asked too often (429) or what it needs did not answer.
 */
async function postNotify(path: "/api/notify/sent" | "/api/notify/thanked", body: unknown): Promise<boolean> {
  const init: RequestInit = { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), keepalive: true };
  try {
    const answer = await (path === "/api/notify/sent" ? fetch("/api/notify/sent", init) : fetch("/api/notify/thanked", init));
    return answer.status === 503 || (answer.status < 500 && answer.status !== 404 && answer.status !== 429);
  } catch {
    return false;
  }
}

let serverKey: string | undefined;
/** The server's public key, asked once on a page and again until it gives one. */
async function askServerKey(): Promise<string | undefined> {
  if (serverKey) return serverKey;
  try {
    const answer = await fetch("/api/notify/ready");
    const key = answer.ok ? ((await answer.json()) as { key?: unknown }).key : undefined;
    if (typeof key === "string" && /^0x[0-9a-f]{64}$/.test(key)) serverKey = key;
  } catch {
    // no answer: asked again with the next watch
  }
  return serverKey;
}

const here = notifier({
  on: config.notify === true && typeof window !== "undefined",
  client: () => miniApp() as Promise<Client | undefined>,
  server: askServerKey,
  post: postNotify,
  relays: config.relays,
  kept: (key) => get("watches", key),
  keep: (event) => put("watches", event),
  origin: () => window.location.origin,
  lang: () => currentLang(),
  now: () => deviceClock(),
  pause: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  asked: () => loadPrefs().then((prefs) => prefs.notifyAsked === true, () => true),
  markAsked: () => setPref("notifyAsked", true).catch(() => undefined),
});

export const watchKey = here.watchKey;
export const toldSent = here.toldSent;
export const toldThanked = here.toldThanked;
