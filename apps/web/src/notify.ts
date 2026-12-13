import { signedWatch, type Hex, type NotifyRole, type OutboxEntry, type ThanksWatch } from "@ahand/deliver";
import type { sdk as Sdk } from "@farcaster/miniapp-sdk";

import { config } from "./config";
import { currentLang } from "./i18n";
import { miniApp } from "./miniapp";
import { deviceClock, loadPrefs, setPref } from "./store/db";

/**
 * Being told without opening the app (docs/notify.md). The site's notify server (apps/notify, at
 * /api/notify when the configuration says `notify`) sends a Farcaster notification when a gift
 * wrap reaches a watched key or a watched Give is thanked. This module is all the app does for it:
 *
 *   - `watchKey`: inside a Farcaster client that gives this page notification details for the
 *     person (the client puts them into the mini app's context once the app is added with
 *     notifications on), asks the server to watch a key: a Hand's inbox key for its raiser, a
 *     Give's chat key for its giver, the Give itself for its thanks. Signed by that key, so only
 *     whoever reads a key can have its messages told. With `ask`, right after the person raised
 *     or answered, the client is asked once on this device to add the app (its own sheet), and only
 *     once the server says it can keep a watch: that one asking is not spent on nothing.
 *   - `toldSent`: any page, in a client or not, says a wrap it sent was taken by a relay. The
 *     server reads that wrap from a relay before it tells anyone.
 *   - `toldThanked`: the raiser's page says which transaction thanked a Hand.
 *
 * Nothing here is waited for or shown: a failure leaves the app as it was.
 */

/** The pauses before each time the server is told the same again: a relay or a node it reads may be a moment behind, or a client not answer. */
export const AGAIN_MS = [0, 5_000, 30_000] as const;

type Details = { url: string; token: string };
type Client = Pick<typeof Sdk, "on" | "actions"> & { context: Promise<{ client: { notificationDetails?: Details } }> };

/** What the notifier needs from the page: each is the real one in the app, a stand-in in its tests. */
export interface NotifyPorts {
  on: boolean;
  client: () => Promise<Client | undefined>;
  /** Whether the server can keep a watch now. */
  ready: () => Promise<boolean>;
  post: (path: "/api/notify/watch" | "/api/notify/sent" | "/api/notify/thanked", body: unknown) => Promise<boolean>;
  origin: () => string;
  lang: () => string;
  /** Milliseconds. */
  now: () => number;
  pause: (ms: number) => Promise<void>;
  asked: () => Promise<boolean>;
  markAsked: () => Promise<void>;
}

export function notifier(ports: NotifyPorts) {
  let details: Details | undefined;
  let listening: Promise<void> | undefined;
  /** What this page asked to be watched, so a watch made before the client gave details is sent once it does. */
  const wanted = new Map<string, { role: NotifyRole; secret: Hex; thanks?: ThanksWatch }>();
  /** `<key>:<token>` already sent from this page. */
  const sent = new Set<string>();
  /** Wraps and transactions already said. */
  const told = new Set<string>();

  async function send(key: string, want: { role: NotifyRole; secret: Hex; thanks?: ThanksWatch }): Promise<void> {
    const to = details;
    if (!to || sent.has(`${key}:${to.token}`)) return;
    sent.add(`${key}:${to.token}`);
    try {
      const body = await signedWatch(`${ports.origin()}/api/notify/watch`, want.secret, { to: { via: "farcaster", url: to.url, token: to.token }, lang: ports.lang() || "en", role: want.role, ...(want.thanks ? { thanks: want.thanks } : {}) }, Math.floor(ports.now() / 1000));
      if (!(await ports.post("/api/notify/watch", body))) sent.delete(`${key}:${to.token}`);
    } catch {
      sent.delete(`${key}:${to.token}`);
    }
  }

  /**
   * The person took notifications off, or the app out of the client: what this page knows to be
   * watched for that token is dropped from the server too, and not only once a notification fails.
   */
  async function drop(from: Details): Promise<void> {
    for (const [key, want] of wanted) {
      sent.delete(`${key}:${from.token}`);
      const body = await signedWatch(`${ports.origin()}/api/notify/watch`, want.secret, { to: { via: "farcaster", url: from.url, token: from.token }, lang: ports.lang() || "en", role: want.role, ...(want.thanks ? { thanks: want.thanks } : {}), stop: true }, Math.floor(ports.now() / 1000));
      await ports.post("/api/notify/watch", body);
    }
  }

  /** New details from the client: everything this page asked to be watched goes with them. */
  function take(next: Details | undefined): void {
    const before = details;
    details = next;
    if (before && !next) void drop(before).catch(() => undefined);
    if (next) for (const [key, want] of wanted) void send(key, want);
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
     * Asks the notify server to watch `secret`'s key for this person, inside a Farcaster client only.
     * `ask`: the person just raised or answered, and the client has not been asked on this device
     * yet: it shows its own sheet to add the app (notifications come on with it).
     */
    async watchKey(role: NotifyRole, secret: Hex, options: { ask?: boolean; thanks?: ThanksWatch } = {}): Promise<void> {
      if (!ports.on) return;
      const client = await ports.client();
      if (!client) return;
      await follow(client);
      const key = `${role}:${secret.toLowerCase()}`;
      const want = { role, secret, ...(options.thanks ? { thanks: options.thanks } : {}) };
      wanted.set(key, want);
      if (!details && options.ask && !(await ports.asked()) && (await ports.ready())) {
        await ports.markAsked();
        try {
          const added = await client.actions.addMiniApp();
          if (added?.notificationDetails) take(added.notificationDetails);
        } catch {
          // refused, or the client cannot add this domain: nothing changes
        }
      }
      await send(key, want);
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

    /** Says that transaction `tx` thanked a Hand: the server reads it and tells the giver. */
    toldThanked(tx: Hex): void {
      const id = tx.toLowerCase();
      if (!ports.on || told.has(id)) return;
      void say(id, "/api/notify/thanked", { tx: id });
    },
  };
}

/**
 * Each address of the notify server, a literal path on this site. True once it answered for good, a
 * server with no store (503) too; not while no relay or node it reads has what the page speaks of (404),
 * it is asked too often (429) or what it needs did not answer.
 */
async function postNotify(path: "/api/notify/watch" | "/api/notify/sent" | "/api/notify/thanked", body: unknown): Promise<boolean> {
  const init: RequestInit = { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), keepalive: true };
  try {
    const answer = await (path === "/api/notify/watch" ? fetch("/api/notify/watch", init) : path === "/api/notify/sent" ? fetch("/api/notify/sent", init) : fetch("/api/notify/thanked", init));
    return answer.status === 503 || (answer.status < 500 && answer.status !== 404 && answer.status !== 429);
  } catch {
    return false;
  }
}

const here = notifier({
  on: config.notify === true && typeof window !== "undefined",
  client: () => miniApp() as Promise<Client | undefined>,
  ready: () => fetch("/api/notify/ready").then((answer) => answer.ok, () => false),
  post: postNotify,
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
