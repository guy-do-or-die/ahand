import { bellOf, fetchWrap, newestOf, openWatch, publicKeyOf, readMark, readWatch, type Hex, type NotifyTo, type ThanksWatch, type Watch } from "@ahand/deliver";
import { keccak256, stringToBytes } from "viem";

import type { ReadThanks, Thanks } from "./chain.ts";
import { checkDetails, DEDUPE_SECONDS, NOTIFY_HOSTS, sendNote, webhookEventOf } from "./farcaster.ts";
import { LANGS, PATHS, WORDS, type Happened } from "./words.ts";

/**
 * The notify server as one web-standard handler, `(Request) => Promise<Response>`: tells a person
 * in a Farcaster client that something came to their Hand, so they need not open the app to look
 * (docs/notify.md). It stores nothing: who wants to be told, and where, is a watch on the relays
 * (@ahand/deliver notify.ts), written by the person's page for this server's key alone, and what was
 * told already is the client's to know, by the notification's id. A running function only remembers
 * the latest ids it told, so the same thing said again does not reach the client each time: a client
 * may count every post against the person's limit. Four addresses under
 * /api/notify/, the first asked with GET, the rest with POST:
 *
 *   ready      the server's public key, for which a page writes a watch. A page asks for it before
 *              it asks the person for anything; a server with no key answers 503.
 *   sent       the sender's page says it sent gift wrap `id` to key `to`. The server reads that very
 *              wrap and the key's watch from the relays, and tells only when it has both.
 *   thanked    the raiser's page says transaction `tx` thanked the answer whose chat key is `to`. The
 *              server reads the receipt and the key's watch, and tells only when the Give the watch
 *              waits with is the one `Given` names.
 *   farcaster  the manifest's webhookUrl: the client's events (added, removed, notifications on
 *              and off). Answered and dropped: the token comes from the watch, so nothing of
 *              these is needed, and the fid in them is never kept.
 *
 * It logs counts, never keys, ids or tokens. Anybody can name a wrap they saw on a relay, so the answer
 * says only what they could see there themselves: never whether someone watches, whether the message
 * was read, or what the client said. The page therefore says everything twice (apps/web notify.ts).
 */

export const API = "/api/notify";
/** A wrap older than this (by its own time, back-dated up to two days) is not told. */
export const FRESH_SECONDS = 3 * 24 * 3600;
/** A thanks older than this is not told: less than the day a client drops repeats for, so no one can make it ring again later. */
export const THANKS_SECONDS = DEDUPE_SECONDS - 4 * 3600;
export const MAX_BODY = 8 * 1024;
/** How long the relays have to answer, all asked at once: a dead one is waited for this long and no longer. */
export const RELAYS_MS = 2_500;
/** At most this many notifications told are remembered by a running function, the latest. */
export const MAX_TOLD = 2_000;

export interface NotifyConfig {
  relays: readonly string[];
  /** Hosts a notification URL may name (farcaster.ts). */
  hosts?: readonly string[];
  /** The server's secret key. Undefined: it says so (503) to every call but the webhook. */
  key: Hex | undefined;
  /** Reads the thanks of the trusted Cores alone (chain.ts). */
  readThanks: ReadThanks;
  fetch?: typeof fetch;
  /** Seconds. */
  now?: () => number;
  log?: (line: string) => void;
}

const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

const done = () => json(200, { ok: true });

/** A key or an id as a call names it: 64 lowercase hex characters, or undefined. */
const hex64 = (value: unknown) => (typeof value === "string" ? /^(?:0x)?([0-9a-f]{64})$/.exec(value.toLowerCase())?.[1] : undefined);

/** A site's origin, spelled as one: a notification opens a path on it. */
function siteOf(value: string): string | undefined {
  try {
    const { origin, protocol } = new URL(value);
    return origin === value && (protocol === "https:" || protocol === "http:") ? origin : undefined;
  } catch {
    return undefined;
  }
}

/** Whether a thanks on the chain is for the Give a watch waits with. */
function isFor(watch: ThanksWatch, thanks: Thanks): boolean {
  return (
    watch.chainId === thanks.chainId &&
    watch.core.toLowerCase() === thanks.core.toLowerCase() &&
    BigInt(watch.handId) === thanks.handId &&
    watch.signer.toLowerCase() === thanks.signer.toLowerCase() &&
    watch.dataHash.toLowerCase() === thanks.dataHash.toLowerCase()
  );
}

export function notifyFunction(config: NotifyConfig): (request: Request) => Promise<Response> {
  const now = config.now ?? (() => Math.floor(Date.now() / 1000));
  const hosts = config.hosts ?? NOTIFY_HOSTS;
  const log = config.log ?? (() => undefined);
  const fetchFn = config.fetch ?? fetch;
  /** Notifications a place took, by a hash of the id and the token, until a client would show the same one again. */
  const told = new Map<string, number>();

  /** The newest watch `to` signed that this server can open; undefined where nobody asked. Throws when no relay answered. */
  async function watchOf(key: Hex, to: string): Promise<Watch | undefined> {
    const held = await readWatch(config.relays, to, { timeoutMs: RELAYS_MS, now: now() });
    if (held.size === 0) throw new Error("no relay answered");
    const event = newestOf(held.values());
    return event && openWatch(event, key, to);
  }

  /** Tells one place. True when the client took it. */
  async function tellAt(to: NotifyTo, happened: Happened, id: string): Promise<boolean> {
    const details = checkDetails(to, hosts);
    const site = siteOf(to.site);
    if (!details || !site) return false;
    const one = keccak256(stringToBytes(`${id} ${details.token}`));
    if ((told.get(one) ?? -Infinity) > now() - DEDUPE_SECONDS) return false;
    const { title, body } = WORDS[LANGS.find((lang) => lang === to.lang) ?? "en"][happened];
    const sent = await sendNote({ url: details.url, tokens: [details.token] }, { id: `ahand-${id}`, title, body, targetUrl: `${site}${PATHS[happened]}` }, fetchFn);
    if (sent.failed) log(`notify: a client's URL failed (${sent.failed})`);
    if (sent.successful.length === 0) return false;
    told.delete(one);
    told.set(one, now());
    if (told.size > MAX_TOLD) told.delete(told.keys().next().value!);
    return true;
  }

  /** Tells every place of a watch. Said again, whoever was told already is not: the id is the same. */
  async function tell(watch: Watch, happened: Happened, id: string): Promise<Response> {
    const outcomes = await Promise.all(watch.to.map((to) => tellAt(to, happened, id)));
    log(`notify: told at ${outcomes.filter(Boolean).length} of ${outcomes.length}`);
    return done();
  }

  async function sent(key: Hex, body: Record<string, unknown>): Promise<Response> {
    const id = hex64(body.id);
    const to = hex64(body.to);
    const { kind } = body;
    if (!id || !to || (kind !== "give" && kind !== "note")) return json(400, { ok: false, why: "expected {id, to, kind: give | note}" });
    const [wrap, watch] = await Promise.all([fetchWrap(config.relays, id, to, { timeoutMs: RELAYS_MS }), watchOf(key, to)]);
    if (!wrap) return json(404, { ok: false, why: "no relay has this wrap for this key" });
    // Too old, nobody asked, or the page has read it already: nothing to tell.
    if (wrap.created_at < now() - FRESH_SECONDS || !watch || watch.read.includes(readMark(id))) return done();
    return tell(watch, watch.role === "giver" ? "reply" : kind === "give" ? "answer" : "message", await bellOf(watch, key, to));
  }

  async function thanked(key: Hex, body: Record<string, unknown>): Promise<Response> {
    const tx = hex64(body.tx);
    const to = hex64(body.to);
    if (!tx || !to) return json(400, { ok: false, why: "expected {tx, to}" });
    const [found, watch] = await Promise.all([config.readThanks(`0x${tx}`), watchOf(key, to)]);
    if (!found) return json(404, { ok: false, why: "no such successful transaction" });
    const give = watch?.thanks;
    if (!give || !found.thanks.some((thanks) => isFor(give, thanks)) || found.at < now() - THANKS_SECONDS) return done();
    return tell(watch, "thanks", await bellOf(watch, key, to, tx));
  }

  return async (request) => {
    const url = new URL(request.url);
    const what = url.pathname.startsWith(`${API}/`) ? url.pathname.slice(API.length + 1) : "";
    if (!["ready", "sent", "thanked", "farcaster"].includes(what)) return json(404, { ok: false, why: "not here" });
    const method = what === "ready" ? "GET" : "POST";
    if (request.method !== method) return new Response(null, { status: 405, headers: { allow: method } });
    const key = config.key;
    if (what === "ready") return key ? json(200, { ok: true, key: publicKeyOf(key) }) : json(503, { ok: false, why: "this server has no key" });
    const text = await request.text();
    if (text.length > MAX_BODY) return json(413, { ok: false, why: "too large" });
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return json(400, { ok: false, why: "not JSON" });
    }
    if (what === "farcaster") {
      const event = webhookEventOf(body);
      if (!event) return json(400, { ok: false, why: "not a mini app event" });
      log(`notify: the client said ${event}`);
      return json(200, { ok: true });
    }
    if (!key) return json(503, { ok: false, why: "this server has no key" });
    try {
      const asked = (body ?? {}) as Record<string, unknown>;
      return what === "sent" ? await sent(key, asked) : await thanked(key, asked);
    } catch (error) {
      log(`notify: ${what} failed (${error instanceof Error ? error.message.slice(0, 120) : "error"})`);
      return json(502, { ok: false, why: "the chain or the relays did not answer" });
    }
  };
}
