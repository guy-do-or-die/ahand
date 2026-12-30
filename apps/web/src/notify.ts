import { blobUntil, joinedMarks, MAX_PLACES, MAX_READ, newestOf, openWatch, placeOf, publicKeyOf, readMark, readWatch, signDeletion, signWatch, storeBlobs, wouldBeSeen, type Hex, type NostrEvent, type NotifyRole, type NotifyTo, type OutboxEntry, type ThanksWatch, type Watch } from "@ahand/deliver";
import type { sdk as Sdk } from "@farcaster/miniapp-sdk";

import { config } from "./config";
import { currentLang } from "./i18n";
import { miniApp } from "./miniapp";
import { PUSH_SCOPE, PUSH_WORKER } from "./push-worker";
import { changeWatch, deviceClock, get, loadPrefs, setPref, type WatchRecord } from "./store/db";

/**
 * Being told without opening the app (docs/notify.md). The site's notify server (apps/notify, at
 * /api/notify when the configuration says `notify`) sends a Farcaster notification, or a Web Push one
 * to a browser that took it, when a gift wrap reaches a watched key or a watched Give is thanked or tipped. It keeps nothing: the wish to be told is a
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
 *     read here for the first time: the watch says so, and what comes next rings again. That is for
 *     any page that knows the key, in a client or not: an answer read on a laptop was read for the
 *     phone too. Such a page writes into a watch that stands and never makes one.
 *   - `askPush`: in an ordinary browser, on the person's press, asks it for notifications and
 *     subscribes in the site's own push worker (/push/site/sw.js, its own scope, so keeping the site
 *     or not leaves it alone). The subscription is one more place in every watch this page keeps,
 *     beside a Farcaster client's, and each page that opens in this browser after gives it again.
 *     A subscription gone or changed since is taken out of them as a token taken back is, and
 *     remembered (`Prefs.pushGone`) so each later page takes it out of the watches it opens.
 *   - `stopPush`: on the person's press, ends this browser's subscription and takes it out of the
 *     watches the same way.
 *   - `toldSent`: any page, in a client or not, says a wrap it sent was taken by a relay. The
 *     server reads that wrap from a relay before it tells anyone.
 *   - `toldThanked`: the raiser's page says which transaction thanked a Hand, and the chat key of the answer.
 *   - `toldTipped`: the same from the page of whoever tipped an answer that came to them.
 *
 * The device keeps each watch as it was signed (store/db.ts `watches`), so a reload writes nothing
 * anew, and one lost by every relay is given again word for word. What was read is kept beside it
 * from the moment it was until a relay holds it, so a page closed at once loses none of it. Another
 * device of the same person finds the watch on the relays and goes on from it: the newest stands,
 * with its places, this device's own and the marks of both. A device that has none of its own writes
 * a first one only when the relays prove to hold none, never because they were slow to answer.
 *
 * Nothing here is waited for or shown: a failure leaves the app as it was.
 */

/** The pauses before each time the server is told the same again, or a watch the relays did not take is given to them again. */
export const AGAIN_MS = [0, 5_000, 30_000] as const;
/** A watch with less than this left is written anew when its page opens. */
export const RENEW_LEFT_SECONDS = 60 * 24 * 3600;

/** What a page says to the server: each a literal path on this site. */
type NotifyPath = "/api/notify/sent" | "/api/notify/thanked" | "/api/notify/tipped";
type Details = { url: string; token: string };
type Client = Pick<typeof Sdk, "on" | "actions"> & { context: Promise<{ client: { notificationDetails?: Details } }> };

/** What the notifier needs from the page: each is the real one in the app, a stand-in in its tests. */
export interface NotifyPorts {
  on: boolean;
  client: () => Promise<Client | undefined>;
  /** The server's public key; undefined while it has none or does not answer. */
  server: () => Promise<string | undefined>;
  post: (path: NotifyPath, body: unknown) => Promise<boolean>;
  relays: readonly string[];
  /** What this device keeps for a key, and changing it in one step (two tabs may): undefined takes it away. */
  kept: (key: string) => Promise<WatchRecord | undefined>;
  keep: (key: string, change: (now: WatchRecord) => WatchRecord | undefined) => Promise<void>;
  origin: () => string;
  lang: () => string;
  /** Milliseconds. */
  now: () => number;
  pause: (ms: number) => Promise<void>;
  asked: () => Promise<boolean>;
  markAsked: () => Promise<void>;
  /** This browser's Web Push subscription in the site's push worker, while notifications are allowed. */
  pushed?: () => Promise<PushSub | undefined>;
  /** The subscription this device last put into its watches, by its address, and changing it. */
  pushedBefore?: () => Promise<string | undefined>;
  markPushed?: (endpoint: string | undefined) => Promise<void>;
  /** Addresses of this browser's subscriptions taken back, which watches this device kept may still name, the newest first, and changing them. */
  pushGone?: () => Promise<readonly string[] | undefined>;
  markPushGone?: (endpoints: string[]) => Promise<void>;
}

/** A browser's push subscription as the watch names it (@ahand/deliver `WebPushTo`): its address and keys, base64url. */
export interface PushSub {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface WatchOptions {
  ask?: boolean;
  /** The Give a thanks or a tip is waited for; null for none; absent leaves what the watch says. */
  thanks?: ThanksWatch | null;
  /** The gift wrap of a genuine message this device read for the first time. */
  read?: string;
  /** The newest comment under the raiser's public Hand they have seen here, by its id. */
  said?: string;
}

/** One key this page wants watched, and what its watch does not say yet. */
interface Want {
  role: NotifyRole;
  secret: Hex;
  key: string;
  thanks?: ThanksWatch | null;
  said?: string;
  /** Marks no relay is known to hold, the newest last; the device keeps them too. */
  read: Set<string>;
  /** Places taken back: Farcaster tokens, push addresses (`placeOf`). */
  gone: Set<string>;
  /** The key was made here just now: no other device can have a watch for it. */
  own: boolean;
  /** The relays hold the watch as this page wants it. */
  done: boolean;
  /** How many times it was written to no end. */
  tries: number;
}

export function notifier(ports: NotifyPorts) {
  let details: Details | undefined;
  let listening: Promise<void> | undefined;
  /** This browser's push subscription, read once on the page and changed by `pushOn`. */
  let push: PushSub | undefined;
  let pushing: Promise<void> | undefined;
  /** This browser's subscriptions taken back (`pushGone`), read once on the page with `push`. */
  let gonePush: string[] = [];
  /** By key: kept for the page's life, so a watch asked for before the client gave details is written once it does. */
  const wanted = new Map<string, Want>();
  /** The watches waiting to be written. One at a time: a list may know many keys, and each asks every relay. */
  const line: Want[] = [];
  let working: Promise<void> | undefined;
  /** Wraps and transactions already said. */
  const told = new Set<string>();

  const seconds = () => Math.floor(ports.now() / 1000);

  /**
   * `base` as it stands when it says all that is wanted and all that was read by `copies`, else the
   * watch that does and takes the place of them all. Undefined where there is nothing to say: none
   * stands and this page has no place to be told at. `anew`: one near its end may be given a new one,
   * which no copy a silent relay holds would outlast.
   */
  async function renewed(want: Want, base: NostrEvent | undefined, copies: readonly NostrEvent[], server: string, anew: boolean): Promise<NostrEvent | undefined> {
    const was = base && openWatch(base, want.secret, server);
    let to = (was?.to ?? []).filter((place) => !want.gone.has(placeOf(place)));
    const lang = ports.lang() || "en";
    const heres: NotifyTo[] = [
      ...(push ? [{ via: "webpush" as const, ...push, lang, site: ports.origin() }] : []),
      ...(details ? [{ via: "farcaster" as const, url: details.url, token: details.token, lang, site: ports.origin() }] : []),
    ];
    // Another token or subscription is another client or browser of the person's: it stays.
    for (const here of heres) if (!to.some((place) => JSON.stringify(place) === JSON.stringify(here))) to = [here, ...to.filter((place) => placeOf(place) !== placeOf(here))].slice(0, MAX_PLACES);
    let before = was?.read ?? [];
    for (const copy of copies) if (copy.id !== base!.id) before = joinedMarks(before, openWatch(copy, want.secret, server)?.read ?? []);
    const read = [...[...want.read].reverse().filter((mark) => !before.includes(mark)), ...before].slice(0, MAX_READ);
    const thanks = want.thanks === undefined ? was?.thanks : want.thanks;
    const said = want.said ?? was?.said;
    const next: Watch | undefined = to.length > 0 ? { v: 1, role: want.role, to, read, ...(said ? { said } : {}), ...(thanks ? { thanks } : {}) } : undefined;
    // Only a token taken back empties a watch: one this page cannot open is not its to take away.
    if (!next && (!base || want.gone.size === 0)) return undefined;
    const old = anew && base !== undefined && (blobUntil(base) ?? 0) - seconds() < RENEW_LEFT_SECONDS;
    if (base && !old && (was ? JSON.stringify(was) === JSON.stringify(next) : !next && base.content === "")) return base;
    return signWatch(want.secret, server, next, { now: seconds(), after: newestOf([base, ...copies]), anew: old });
  }

  /** Writes a watch as this page wants it. True when it is worth another try: the relays did not take it, or did not say what they hold. */
  async function write(want: Want): Promise<boolean> {
    const server = await ports.server();
    if (!server) return false;
    const record = await ports.kept(want.key).catch(() => undefined);
    // What an earlier page had no time to say is older than what this one read.
    want.read = new Set([...(record?.read ?? []).filter((mark) => !want.read.has(mark)), ...want.read].slice(-MAX_READ));
    const [read, gone] = [[...want.read], [...want.gone]];
    const keep = (event: NostrEvent) => ports.keep(want.key, (now) => ({ ...now, event })).catch(() => undefined);
    const kept = record?.event;
    // Written down before the relays are asked: the page may close at any moment, and the next one gives them this.
    const mine = (kept && (await renewed(want, kept, [], server, false))) ?? kept;
    if (mine && mine !== kept) await keep(mine);
    const held = await readWatch(ports.relays, want.key, { now: seconds() });
    const sure = wouldBeSeen(ports.relays, held);
    const copies = [mine, ...held.values()].filter((copy) => copy !== undefined);
    const theirs = newestOf(held.values());
    // Not what this device gave the relays last, nor older: another one wrote it, and this one goes on
    // from there with what it has to add. The times alone do not say so: two that went on from the same
    // watch have the same.
    const another = theirs && ![mine?.id, kept?.id, record?.seen?.id].includes(theirs.id) && theirs.created_at >= (record?.seen?.at ?? 0);
    // Relays slow to answer may hold another device's watch: a first one here would take its place.
    if (copies.length === 0 && !sure && !want.own) return true;
    const event = await renewed(want, another ? theirs : (mine ?? theirs), copies, server, sure);
    if (event) {
      if (event.id !== mine?.id) await keep(event);
      const lacking = copies.some((copy) => copy.id === event.id) ? [...held].filter(([, copy]) => copy?.id !== event.id).map(([url]) => url) : ports.relays;
      const given = lacking.length > 0 && (await storeBlobs(lacking, [event])).ok;
      if (!given && ![...held.values()].some((copy) => copy?.id === event.id)) return true;
      const old = [...new Set(copies.map((copy) => copy.id))].filter((id) => id !== event.id);
      if (gone.length > 0 && old.length > 0) void storeBlobs(ports.relays, [signDeletion(want.secret, old, seconds())]).catch(() => undefined);
    }
    // The relays hold it, or nobody waits to be told: there is nothing left to say.
    for (const mark of read) want.read.delete(mark);
    for (const token of gone) want.gone.delete(token);
    const said = (now: WatchRecord) => {
      const left = now.read.filter((mark) => !read.includes(mark));
      return now.event || left.length > 0 ? { ...now, read: left, ...(event ? { seen: { id: event.id, at: event.created_at } } : {}) } : undefined;
    };
    if (read.length > 0 || (event && event.id !== record?.seen?.id)) await ports.keep(want.key, said).catch(() => undefined);
    want.done = want.read.size === 0 && want.gone.size === 0;
    return false;
  }

  /** Puts a watch in the line, `first` ahead of the others; resolves once the line is empty. */
  function queue(want: Want, first = false): Promise<void> {
    const at = line.indexOf(want);
    if (at >= 0 && first) line.splice(at, 1);
    if (first) line.unshift(want);
    else if (at < 0) line.push(want);
    working ??= (async () => {
      while (line.length > 0) {
        const one = line.shift()!;
        if (await write(one).catch(() => true)) void again(one);
      }
      working = undefined;
    })();
    return working;
  }

  async function again(want: Want): Promise<void> {
    const ms = AGAIN_MS[++want.tries];
    if (ms === undefined) return;
    await ports.pause(ms);
    if (!want.done) await queue(want);
  }

  /** New details from the client, or none: every watch of this page goes with them, and the token before is taken back. */
  function take(next: Details | undefined): void {
    const before = details?.token;
    details = next;
    for (const want of wanted.values()) {
      want.done = false;
      want.tries = 0;
      if (next) want.gone.delete(next.token);
      if (before && before !== next?.token) want.gone.add(before);
      if (next || want.gone.size > 0) void queue(want);
    }
  }

  /**
   * This browser's push subscription now, or none: every watch of this page goes with it, and the one
   * this device put into them before is taken back where it is another.
   */
  function pushTaken(next: PushSub | undefined, before: string | undefined): void {
    push = next;
    void ports.markPushed?.(next?.endpoint).catch(() => undefined);
    // Remembered past this page: a watch it does not open still names it, and its own page takes it out.
    const gone = [...(before && before !== next?.endpoint ? [before] : []), ...gonePush.filter((endpoint) => endpoint !== before && endpoint !== next?.endpoint)].slice(0, MAX_PLACES);
    if (gone.join() !== gonePush.join()) {
      gonePush = gone;
      void ports.markPushGone?.(gone).catch(() => undefined);
    }
    for (const want of wanted.values()) {
      want.done = false;
      want.tries = 0;
      if (next) want.gone.delete(next.endpoint);
      if (before && before !== next?.endpoint) want.gone.add(before);
      if (next || want.gone.size > 0) void queue(want);
    }
  }

  /** Reads this browser's push subscription once on the page; one changed or gone since the last page is taken back. */
  async function followPush(): Promise<void> {
    pushing ??= (async () => {
      const [now, before, gone] = await Promise.all([ports.pushed?.().catch(() => undefined), ports.pushedBefore?.().catch(() => undefined), ports.pushGone?.().catch(() => undefined)]);
      push = now;
      gonePush = [...(gone ?? [])];
      if (before !== now?.endpoint) pushTaken(now, before);
    })();
    await pushing;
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

  /**
   * Says one thing: at once, after a pause while the server has no answer to it, and whatever it
   * answered once more at the end. Its answer does not say whether anyone was told, since anybody may
   * ask, so the page cannot know that a relay was slow or the client had too many at once. Said
   * twice it rings once: the notification's id is the same. For a thanks or a tip, a client that had too many
   * at once, or did not answer, is tried again by the server itself after it answered, so a page
   * closed before the last saying loses nothing of that. For a wrap the last saying here is the
   * only second try.
   */
  async function say(id: string, path: NotifyPath, body: unknown): Promise<void> {
    told.add(id);
    let heard = false;
    for (const [time, ms] of AGAIN_MS.entries()) {
      if (ms > 0 && (!heard || time === AGAIN_MS.length - 1)) await ports.pause(ms);
      if (!heard || time === AGAIN_MS.length - 1) heard = await ports.post(path, body);
    }
    if (!heard) told.delete(id);
  }

  return {
    /**
     * Keeps a watch on `secret`'s key for this person, inside a Farcaster client that gives it details;
     * any other page only adds what was read to one that stands. `ask`: the person just raised or
     * answered with this key, and the client has not been asked on this device yet: it shows its own
     * sheet to add the app (notifications come on with it).
     */
    async watchKey(role: NotifyRole, secret: Hex, options: WatchOptions = {}): Promise<void> {
      if (!ports.on) return;
      const key = publicKeyOf(secret).slice(2);
      const want: Want = wanted.get(key) ?? { role, secret, key, read: new Set(), gone: new Set(), own: false, done: false, tries: 0 };
      want.tries = 0;
      want.own ||= options.ask === true;
      if (options.read) {
        const mark = readMark(options.read);
        want.read.add(mark);
        want.done = false;
        // Before anything is waited for: the page may close now, and no later one reads this for the first time.
        void ports.keep(key, (now) => ({ ...now, read: [...now.read.filter((one) => one !== mark), mark].slice(-MAX_READ) })).catch(() => undefined);
      }
      if (options.thanks !== undefined && JSON.stringify(options.thanks) !== JSON.stringify(want.thanks)) {
        want.thanks = options.thanks;
        want.done = false;
      }
      if (options.said !== undefined && options.said !== want.said) {
        want.said = options.said;
        want.done = false;
      }
      wanted.set(key, want);
      await followPush();
      // A subscription of this browser taken back on another page, still in the watch this device kept for the key.
      const kept = gonePush.length > 0 ? (await ports.kept(key).catch(() => undefined))?.event : undefined;
      const server = kept && (await ports.server());
      for (const place of (server && openWatch(kept, secret, server)?.to) || [])
        if (place.via === "webpush" && push?.endpoint !== place.endpoint && gonePush.includes(place.endpoint)) {
          want.gone.add(place.endpoint);
          want.done = false;
        }
      const client = await ports.client();
      if (client) await follow(client);
      if (client && !details && options.ask && !(await ports.asked()) && (await ports.server())) {
        await ports.markAsked();
        try {
          const added = await client.actions.addMiniApp();
          if (added?.notificationDetails) take(added.notificationDetails);
        } catch {
          // refused, or the client cannot add this domain: nothing changes
        }
      }
      // A page with no place of its own comes only with what was read, now or on an earlier page.
      const tells = details !== undefined || push !== undefined || want.read.size > 0 || want.gone.size > 0 || options.said !== undefined || ((await ports.kept(key).catch(() => undefined))?.read.length ?? 0) > 0;
      if (tells && !want.done) await queue(want, options.read !== undefined);
    },

    /**
     * Says that a wrap this page sent was taken by a relay: each wrap when that first is so, and only one tried in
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

    /**
     * The person allowed this browser to tell them, and it subscribed (`askPush`): every watch this
     * page wants is written with the subscription. Resolves once the line of them is through.
     */
    async pushOn(next: PushSub): Promise<void> {
      if (!ports.on) return;
      await followPush();
      pushTaken(next, push?.endpoint ?? (await ports.pushedBefore?.().catch(() => undefined)));
      await working;
    },

    /**
     * The person turned this browser's notifications off (`stopPush`): its subscription is taken out of
     * every watch this page wants as one gone is, and out of each other this device kept once its page opens.
     */
    async pushOff(): Promise<void> {
      if (!ports.on) return;
      await followPush();
      const before = push?.endpoint ?? (await ports.pushedBefore?.().catch(() => undefined));
      if (push || before) pushTaken(undefined, before);
      await working;
    },

    /** Says that transaction `tx` tipped that answer, as `toldThanked` says a thanks. */
    toldTipped(tx: Hex, to: string | undefined): void {
      const id = tx.toLowerCase();
      if (!ports.on || !to || told.has(id)) return;
      void say(id, "/api/notify/tipped", { tx: id, to });
    },
  };
}

/**
 * Says something to the notify server, each address a literal path on this site. True once it
 * answered, a server with no key (503) too; not while no relay or node it reads has what the
 * page speaks of (404), it is asked too often (429) or none of them answered.
 */
async function postNotify(path: NotifyPath, body: unknown): Promise<boolean> {
  const init: RequestInit = { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), keepalive: true };
  try {
    const answer = await (path === "/api/notify/sent" ? fetch("/api/notify/sent", init) : path === "/api/notify/thanked" ? fetch("/api/notify/thanked", init) : fetch("/api/notify/tipped", init));
    return answer.status === 503 || (answer.status < 500 && answer.status !== 404 && answer.status !== 429);
  } catch {
    return false;
  }
}

let serverKey: string | undefined;
/** The server's VAPID key, base64url, for a browser to subscribe with. */
let serverPush: string | undefined;
/** The server's public key, asked once on a page and again until it gives one. */
async function askServerKey(): Promise<string | undefined> {
  if (serverKey) return serverKey;
  try {
    const answer = await fetch("/api/notify/ready");
    const said = answer.ok ? ((await answer.json()) as { key?: unknown; push?: unknown }) : {};
    if (typeof said.key === "string" && /^0x[0-9a-f]{64}$/.test(said.key)) serverKey = said.key;
    if (typeof said.push === "string" && /^[A-Za-z0-9_-]{87}$/.test(said.push)) serverPush = said.push;
  } catch {
    // no answer: asked again with the next watch
  }
  return serverKey;
}


const base64url = (bytes: ArrayBuffer | null | undefined) => (bytes ? btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") : "");
const bytesOf = (text: string) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

/** Whether this browser can take Web Push from this site: a worker, a push manager and notifications. */
function pushAble(): boolean {
  return config.notify === true && typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

/** An iPhone or iPad, where a page in a tab gets no Web Push: only the site added to the Home Screen does (iOS 16.4). */
function iPhoneTab(): boolean {
  if (typeof navigator === "undefined") return false;
  const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const home = (navigator as { standalone?: boolean }).standalone === true || matchMedia("(display-mode: standalone)").matches;
  return apple && !home;
}

async function pushRegistration(): Promise<ServiceWorkerRegistration | undefined> {
  const found = await navigator.serviceWorker.getRegistration(PUSH_SCOPE);
  // Another worker whose reach holds the scope (the keeper's, at the root) is not this one.
  return found && new URL(found.scope).pathname === PUSH_SCOPE ? found : undefined;
}

/** Once the registration's worker is active: at once when it is, else when the one installing gets there. */
async function activated(registration: ServiceWorkerRegistration): Promise<void> {
  const worker = registration.installing ?? registration.waiting;
  if (registration.active || !worker) return;
  await new Promise<void>((done) => worker.addEventListener("statechange", () => worker.state === "activated" && done()));
}

function subOf(subscription: PushSubscription): PushSub {
  return { endpoint: subscription.endpoint, p256dh: base64url(subscription.getKey("p256dh")), auth: base64url(subscription.getKey("auth")) };
}

/** This browser's subscription for the site, while it may still show notifications. */
async function currentPush(): Promise<PushSub | undefined> {
  if (!pushAble() || Notification.permission !== "granted") return undefined;
  const subscription = await (await pushRegistration())?.pushManager.getSubscription();
  return subscription ? subOf(subscription) : undefined;
}

/**
 * Where this browser stands with Web Push from this site, for the controls that ask (shell/TellMe.tsx):
 *   none     nothing to say here: the site tells nobody, the browser has no Web Push, or the page is in a Farcaster client, which has its own;
 *   iphone   an iPhone's tab: only the site added to the Home Screen can be told;
 *   denied   the person, or the browser, said no to this site;
 *   off      it may be asked;
 *   on       it tells this person, in this browser.
 */
export type PushState = "none" | "iphone" | "denied" | "off" | "on";

export async function pushNow(): Promise<PushState> {
  if (config.notify !== true || typeof window === "undefined" || (await miniApp().catch(() => undefined))) return "none";
  if (!pushAble()) return iPhoneTab() ? "iphone" : "none";
  if (Notification.permission === "denied") return "denied";
  return (await currentPush().catch(() => undefined)) ? "on" : "off";
}

/**
 * What came of asking: `on`; `denied` or `dismissed` by the person; `blocked` when the browser
 * allowed it and its push service would not subscribe (Brave, with Google's push off, as it is by
 * default); `none` when the server or the browser cannot.
 */
export type PushAsk = "on" | "denied" | "dismissed" | "blocked" | "none";

/**
 * On the person's press: this browser stops being told. Its subscription ends at the push service, so
 * nothing reaches it even where a watch still names it, and is taken out of the watches (`pushOff`).
 * The browser's permission stays: the next press subscribes anew without asking it. False when the
 * subscription would not end: it then stays in the watches too, as it still stands.
 */
export async function stopPush(): Promise<boolean> {
  if (!pushAble()) return false;
  try {
    const subscription = await (await pushRegistration())?.pushManager.getSubscription();
    if (subscription && !(await subscription.unsubscribe())) return false;
  } catch {
    return false;
  }
  await here.pushOff();
  return true;
}

/** On the person's press: asks the browser, subscribes with the server's VAPID key, and writes every watch this page wants with it. */
export async function askPush(): Promise<PushAsk> {
  if (!pushAble()) return "none";
  const permission = await Notification.requestPermission().catch(() => "denied" as const);
  if (permission === "denied") return "denied";
  if (permission !== "granted") return "dismissed";
  await askServerKey();
  const key = serverPush;
  if (!key) return "none";
  try {
    const registration = await navigator.serviceWorker.register(PUSH_WORKER, { scope: PUSH_SCOPE, updateViaCache: "none" });
    // A worker just registered is still installing, and a push manager subscribes only with an active one.
    await activated(registration);
    let subscription = await registration.pushManager.getSubscription();
    // One made with another key, the server's before it changed, cannot be pushed to: made anew.
    if (subscription && base64url(subscription.options.applicationServerKey) !== key) {
      await subscription.unsubscribe();
      subscription = null;
    }
    subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytesOf(key) });
    await here.pushOn(subOf(subscription));
    return "on";
  } catch (error) {
    return error instanceof DOMException && error.name === "AbortError" ? "blocked" : "none";
  }
}

const here = notifier({
  on: config.notify === true && typeof window !== "undefined",
  client: () => miniApp() as Promise<Client | undefined>,
  server: askServerKey,
  post: postNotify,
  relays: config.relays,
  kept: (key) => get("watches", key),
  keep: changeWatch,
  origin: () => window.location.origin,
  lang: () => currentLang(),
  now: () => deviceClock(),
  pause: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  asked: () => loadPrefs().then((prefs) => prefs.notifyAsked === true, () => true),
  markAsked: () => setPref("notifyAsked", true).catch(() => undefined),
  pushed: currentPush,
  pushedBefore: () => loadPrefs().then((prefs) => prefs.pushed),
  markPushed: (endpoint) => setPref("pushed", endpoint),
  pushGone: () => loadPrefs().then((prefs) => prefs.pushGone),
  markPushGone: (endpoints) => setPref("pushGone", endpoints),
});

export const watchKey = here.watchKey;
export const toldSent = here.toldSent;
export const toldThanked = here.toldThanked;
export const toldTipped = here.toldTipped;
