/**
 * A browser's side of a notification (W3C Push API, RFC 8030, 8291, 8292): the page subscribes in
 * the browser with this server's public VAPID key and puts the subscription into its watch (a
 * `webpush` place). The server encrypts the notification's words to the browser's keys and posts
 * them to the push service the subscription names: Google's, Mozilla's, Apple's or Microsoft's,
 * by the browser. The push service sees when one comes and how long it is, never what it says. The
 * site's own worker (apps/web/public/push/site/sw.js) shows it.
 *
 * The address is posted to from here, so only the push services' hosts are taken (`PUSH_HOSTS`),
 * and no redirect of theirs is followed. A push service drops nothing as a repeat: a notification
 * with the same `tag` takes the place of the one that stands, silently, and one waiting in the
 * service with the same `Topic` is replaced there. One the person already closed shows again.
 *
 * The VAPID key is drawn from the server's own key (`vapidOf`), so there is no second secret:
 * changing NOTIFY_KEY ends the subscriptions as it ends the watches.
 */
import { createECDH, hkdfSync } from "node:crypto";

import type { Hex, WebPushTo } from "@ahand/deliver";
import webpush from "web-push";

import type { Sent } from "./farcaster.ts";

/** The push services of the browsers people use; `*.` stands for any host under that name. */
export const PUSH_HOSTS = ["fcm.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com", "*.notify.windows.com"] as const;

/** How long a push service keeps a notification for a browser that is off: past a day it says nothing new. */
export const PUSH_TTL_SECONDS = 24 * 3600;

/** Whom a push service writes to about this sender, when the site is not an https one (a stand). */
const SUBJECT = "https://ahand.in";

export interface Vapid {
  /** base64url, as the page and web-push take them: 65 bytes uncompressed, and 32. */
  publicKey: string;
  privateKey: string;
}

/** P-256's order: a private key is below it, and not zero. */
const ORDER = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;

/** The server's VAPID key pair, drawn from its own key by HKDF-SHA256: one secret for both. */
export function vapidOf(key: Hex): Vapid {
  const secret = Buffer.from(key.slice(2), "hex");
  for (let round = 0; ; round++) {
    const d = Buffer.from(hkdfSync("sha256", secret, Buffer.alloc(0), `ahand/vapid/v1/${round}`, 32));
    const n = BigInt(`0x${d.toString("hex")}`);
    if (n === 0n || n >= ORDER) continue;
    const ecdh = createECDH("prime256v1");
    ecdh.setPrivateKey(d);
    return { publicKey: ecdh.getPublicKey().toString("base64url"), privateKey: d.toString("base64url") };
  }
}

/** Whether `host` is one of `hosts`, or under one named `*.…`. */
function hostIn(host: string, hosts: readonly string[]): boolean {
  return hosts.some((one) => (one.startsWith("*.") ? host.endsWith(one.slice(1)) && host.length > one.length - 1 : host === one));
}

/** The subscription as a place names it, when its address is an https one on a push service of `hosts`. */
export function checkPush(to: WebPushTo, hosts: readonly string[] = PUSH_HOSTS): WebPushTo | undefined {
  let parsed: URL;
  try {
    parsed = new URL(to.endpoint);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port || !hostIn(parsed.hostname, hosts)) return undefined;
  return to;
}

export interface PushNote {
  title: string;
  body: string;
  /** On the site's own origin: the worker opens nothing else. */
  url: string;
  /** One notification of the same tag stands at a time. */
  tag: string;
}

/**
 * Posts one notification to one browser's push service. The answer is read as Farcaster's is
 * (farcaster.ts `Sent`), the subscription's address standing for the token: taken (2xx), gone
 * (404, 410), over the limit (429), or worth another try (no answer, 5xx).
 */
export async function sendPush(to: WebPushTo, note: PushNote, vapid: Vapid, fetchFn: typeof fetch = fetch, timeoutMs = 3000): Promise<Sent> {
  const none = { successful: [], invalid: [], rateLimited: [] };
  const site = new URL(note.url).origin;
  const request = webpush.generateRequestDetails({ endpoint: to.endpoint, keys: { p256dh: to.p256dh, auth: to.auth } }, JSON.stringify(note), {
    vapidDetails: { subject: site.startsWith("https://") ? site : SUBJECT, ...vapid },
    TTL: PUSH_TTL_SECONDS,
    urgency: "high",
    // A Topic is at most 32 characters of base64url: one waiting in the service is replaced by the next of it.
    // The end of the tag is the end of the notification's id, a hash.
    topic: note.tag.replace(/[^A-Za-z0-9_-]/g, "").slice(-32),
  });
  const headers = Object.fromEntries(Object.entries(request.headers).filter(([name]) => name.toLowerCase() !== "content-length").map(([name, value]) => [name, String(value)]));
  try {
    const answer = await fetchFn(to.endpoint, { method: "POST", headers, body: new Uint8Array(request.body as Buffer), redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
    await answer.body?.cancel().catch(() => undefined);
    if (answer.ok) return { ...none, successful: [to.endpoint] };
    if (answer.status === 404 || answer.status === 410) return { ...none, invalid: [to.endpoint] };
    if (answer.status === 429) return { ...none, rateLimited: [to.endpoint] };
    return { ...none, failed: `answer ${answer.status}`, ...(answer.status >= 500 ? { again: true as const } : {}) };
  } catch (error) {
    return { ...none, failed: error instanceof Error ? error.name : "error", again: true };
  }
}
