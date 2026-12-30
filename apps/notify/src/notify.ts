import { bellOf, commentsBellOf, fetchWrap, newestOf, openWatch, placeOf, publicKeyOf, readMark, readWatch, type Hex, type NotifyTo, type ThanksWatch, type Watch } from "@ahand/deliver";
import { keccak256, stringToBytes } from "viem";

import type { ReadPaid, Thanks, Tipped } from "./chain.ts";
import { checkDetails, DEDUPE_SECONDS, NOTIFY_HOSTS, sendNote, webhookEventOf, webhookShapeOf, type Note, type Sent } from "./farcaster.ts";
import { checkPush, PUSH_HOSTS, sendPush, vapidOf, type Vapid } from "./push.ts";
import { COMMENT_ID, HAND_KEY, type ReadSaid } from "./said.ts";
import { LANGS, PATHS, WORDS, type Happened } from "./words.ts";

/**
 * The notify server as one web-standard handler, `(Request) => Promise<Response>`: tells a person
 * in a Farcaster client, or in a browser that took Web Push (push.ts), that something came to their Hand, so they need not open the app to look
 * (docs/notify.md). It stores nothing: who wants to be told, and where, is a watch on the relays
 * (@ahand/deliver notify.ts), written by the person's page for this server's key alone, and what was
 * told already is the client's to know, by the notification's id. A running function only remembers
 * the latest ids it told, so the same thing said again does not reach the client each time: a client
 * may count every post against the person's limit. Six addresses under
 * /api/notify/, the first asked with GET, the rest with POST:
 *
 *   ready      the server's public key, for which a page writes a watch, and its VAPID key, with which
 *              a browser subscribes to Web Push. A page asks for them before it asks the person for
 *              anything; a server with no key answers 503.
 *   sent       the sender's page says it sent gift wrap `id` to key `to`. The server reads that very
 *              wrap and the key's watch from the relays, and tells only when it has both.
 *   thanked    the raiser's page says transaction `tx` thanked the answer whose chat key is `to`. The
 *              server reads the receipt and the key's watch, and tells only when the Give the watch
 *              waits with is the one `Given` names.
 *   tipped     the tipper's page says transaction `tx` tipped the answer whose chat key is `to`. As for
 *              a thanks: told only when Tip logged a payout to whoever signed that Give, on that Hand.
 *   commented  the node of an open list says comment `id` came under public Hand `hand`. The server
 *              reads the comment from the list and the Hand's inbox key from its own address (said.ts),
 *              and tells the raiser unless they wrote it or have seen it.
 *   farcaster  the manifest's webhookUrl: the client's events (added, removed, notifications on
 *              and off). Answered and dropped: the token comes from the watch, so nothing of
 *              these is needed, and the fid in them is never kept.
 *
 * It logs counts, never keys, ids or tokens. Anybody can name a wrap they saw on a relay, so the answer
 * says only what they could see there themselves: never whether someone watches, whether the message
 * was read, or what the client said. The page therefore says everything twice (apps/web notify.ts).
 * A thanks or a tip the client had no room for (one notification per 30 s for a token), or whose post got
 * no answer or a failing one (5xx), is held in memory after the answer, and tried once more half a
 * minute later, while the function runs: the page that said it may be closed by then. Before that
 * try the watch is read anew, so what was taken back in the meantime is not told, and a try that
 * comes much later than that, from a function the host held still, is not made at all. What `sent`
 * names gets no such try: a stranger needs only a fresh key, a wrap and a watch to make one, and
 * each would hold the function half a minute; the page that said it says it again 30 s later.
 */

export const API = "/api/notify";
/** A wrap older than this (by its own time, back-dated up to two days) is not told. */
export const FRESH_SECONDS = 3 * 24 * 3600;
/** A thanks or a tip older than this is not told: less than the day a client drops repeats for, so no one can make it ring again later. */
export const THANKS_SECONDS = DEDUPE_SECONDS - 4 * 3600;
export const MAX_BODY = 8 * 1024;
/** How long the relays have to answer, all asked at once: a dead one is waited for this long and no longer. */
export const RELAYS_MS = 2_500;
/** At most this many notifications told are remembered by a running function, the latest; as many again may wait for a second try. */
export const MAX_TOLD = 2_000;
/**
 * How long a place the client had no room for waits for its second try. A client takes one
 * notification per 30 s for a token, and the one that filled it went out at most that long before.
 */
export const LIMITED_AGAIN_MS = 32_000;
/**
 * How much later than that a second try may still be made: the relays read again take up to 2.5 s.
 * One later still comes from a function the host held still meanwhile, and is not made.
 */
export const AGAIN_SLACK_MS = 5_000;

export interface NotifyConfig {
  relays: readonly string[];
  /** Hosts a notification URL may name (farcaster.ts). */
  hosts?: readonly string[];
  /** Hosts a push subscription's address may name (push.ts). */
  pushHosts?: readonly string[];
  /** The server's secret key. Undefined: it says so (503) to every call but the webhook. */
  key: Hex | undefined;
  /** Reads the thanks of the trusted Cores and the tips of the site's Tip alone (chain.ts). */
  readPaid: ReadPaid;
  /** Reads a comment of the open lists (said.ts). Undefined where the site has none. */
  readSaid?: ReadSaid;
  fetch?: typeof fetch;
  /** Seconds. */
  now?: () => number;
  log?: (line: string) => void;
  /** Keeps work running past the answer: the host's waitUntil. By default the work just runs on, as it does in a process that stays. */
  later?: (work: Promise<unknown>) => void;
  /** Waits that long, in milliseconds. */
  pause?: (ms: number) => Promise<void>;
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

/** Whether a thanks on the chain is for the Give a watch waits with, or a tip for its signer on its Hand: Tip logs no `dataHash`. */
function isFor(watch: ThanksWatch, paid: Thanks | Tipped): boolean {
  return (
    watch.chainId === paid.chainId &&
    watch.core.toLowerCase() === paid.core.toLowerCase() &&
    BigInt(watch.handId) === paid.handId &&
    watch.signer.toLowerCase() === paid.signer.toLowerCase() &&
    (!("dataHash" in paid) || watch.dataHash.toLowerCase() === paid.dataHash.toLowerCase())
  );
}

export function notifyFunction(config: NotifyConfig): (request: Request) => Promise<Response> {
  const now = config.now ?? (() => Math.floor(Date.now() / 1000));
  const hosts = config.hosts ?? NOTIFY_HOSTS;
  const pushHosts = config.pushHosts ?? PUSH_HOSTS;
  const vapid: Vapid | undefined = config.key && vapidOf(config.key);
  const log = config.log ?? (() => undefined);
  const fetchFn = config.fetch ?? fetch;
  const later = config.later ?? ((work: Promise<unknown>) => void work);
  const pause = config.pause ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  /** Notifications a place took, by a hash of the id and the token, until a client would show the same one again. */
  const told = new Map<string, number>();
  /** Notifications waiting for their second try, by the same hash: one try each, however often they are said. */
  const waiting = new Set<string>();

  const taken = (one: string) => (told.get(one) ?? -Infinity) > now() - DEDUPE_SECONDS;
  function remember(one: string) {
    told.delete(one);
    told.set(one, now());
    if (told.size > MAX_TOLD) told.delete(told.keys().next().value!);
  }

  /** The newest watch `to` signed that this server can open; undefined where nobody asked. Throws when no relay answered. */
  async function watchOf(key: Hex, to: string): Promise<Watch | undefined> {
    const held = await readWatch(config.relays, to, { timeoutMs: RELAYS_MS, now: now() });
    if (held.size === 0) throw new Error("no relay answered");
    const event = newestOf(held.values());
    return event && openWatch(event, key, to);
  }

  /**
   * The watch as it stands now, when it still asks for what is about to be told; undefined when it
   * does not any more (read since, taken back). Throws when no relay answered.
   */
  type Still = () => Promise<Watch | undefined>;

  /**
   * Tries a place once more, after the answer, once the client has room again or may answer: the
   * page that said it may be gone by then. Skipped when this function told it meanwhile (the page
   * said it again), when the watch read anew no longer asks for it or for this place, and when the
   * try comes later than it should, as from a function the host held still during the pause.
   */
  function tryAgain(one: string, to: NotifyTo, send: () => Promise<Sent>, still: Still) {
    if (waiting.has(one) || waiting.size >= MAX_TOLD) return;
    waiting.add(one);
    const from = now();
    const late = () => now() - from > (LIMITED_AGAIN_MS + AGAIN_SLACK_MS) / 1000;
    later(
      (async () => {
        try {
          await pause(LIMITED_AGAIN_MS);
          if (taken(one)) return;
          if (late()) return log("notify: a second try came too late, not made");
          // With no relay to ask, what was read a moment ago stands.
          const watch = await still().catch(() => "unknown" as const);
          if (watch !== "unknown" && !watch?.to.some((place) => place.via === to.via && placeOf(place) === placeOf(to))) return;
          if (late()) return log("notify: a second try came too late, not made");
          const sent = await send();
          if (sent.failed) log(`notify: a client's URL failed (${sent.failed})`);
          if (sent.successful.length > 0) remember(one);
          log(`notify: told at ${sent.successful.length} of 1 on a second try`);
        } catch (error) {
          log(`notify: a second try failed (${error instanceof Error ? error.message.slice(0, 120) : "error"})`);
        } finally {
          waiting.delete(one);
        }
      })(),
    );
  }

  /** How one place is told, by the way it travels; undefined for one this server does not post to. */
  function senderOf(to: NotifyTo, happened: Happened, id: string): { place: string; send: () => Promise<Sent> } | undefined {
    const site = siteOf(to.site);
    if (!site) return undefined;
    const { title, body } = WORDS[LANGS.find((lang) => lang === to.lang) ?? "en"][happened];
    const targetUrl = `${site}${PATHS[happened]}`;
    if (to.via === "webpush") {
      const push = vapid && checkPush(to, pushHosts);
      // The tag is the notification's id: what one person's two operators tell of one thing stands once.
      return push && { place: push.endpoint, send: () => sendPush(push, { title, body, url: targetUrl, tag: `ahand-${id}` }, vapid!, fetchFn) };
    }
    const details = checkDetails(to, hosts);
    const note: Note = { id: `ahand-${id}`, title, body, targetUrl };
    return details && { place: details.token, send: () => sendNote({ url: details.url, tokens: [details.token] }, note, fetchFn) };
  }

  /** Tells one place. True when the client or the push service took it. With `still`, a place that had no room or did not answer is tried once more. */
  async function tellAt(to: NotifyTo, happened: Happened, id: string, still: Still | undefined): Promise<boolean> {
    const sender = senderOf(to, happened, id);
    if (!sender) return false;
    const one = keccak256(stringToBytes(`${id} ${sender.place}`));
    if (taken(one)) return false;
    const sent = await sender.send();
    if (sent.failed) log(`notify: a ${to.via === "webpush" ? "push service" : "client's URL"} failed (${sent.failed})`);
    if (still && (sent.rateLimited.length > 0 || sent.again)) tryAgain(one, to, sender.send, still);
    if (sent.successful.length === 0) return false;
    remember(one);
    return true;
  }

  /** Tells every place of a watch. Said again, whoever was told already is not: the id is the same. */
  async function tell(watch: Watch, happened: Happened, id: string, still?: Still): Promise<Response> {
    const outcomes = await Promise.all(watch.to.map((to) => tellAt(to, happened, id, still)));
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
    // No second try here: the page says it again, and anyone could make one (above).
    return tell(watch, watch.role === "giver" ? "reply" : kind === "give" ? "answer" : "message", await bellOf(watch, key, to));
  }

  const thanked = (key: Hex, body: Record<string, unknown>) => paid("thanks", key, body);
  const tipped = (key: Hex, body: Record<string, unknown>) => paid("tip", key, body);

  /** Tells a giver of the thanks, or the tip, that transaction `tx` holds for the Give their watch waits with. */
  async function paid(what: "thanks" | "tip", key: Hex, body: Record<string, unknown>): Promise<Response> {
    const tx = hex64(body.tx);
    const to = hex64(body.to);
    if (!tx || !to) return json(400, { ok: false, why: "expected {tx, to}" });
    const [found, watch] = await Promise.all([config.readPaid(`0x${tx}`), watchOf(key, to)]);
    if (!found) return json(404, { ok: false, why: "no such successful transaction" });
    const payments: readonly (Thanks | Tipped)[] = what === "thanks" ? found.thanks : found.tips;
    const give = watch?.thanks;
    if (!give || !payments.some((one) => isFor(give, one)) || found.at < now() - THANKS_SECONDS) return done();
    const still: Still = async () => {
      const anew = await watchOf(key, to);
      const waits = anew?.thanks;
      return waits && payments.some((one) => isFor(waits, one)) && found.at >= now() - THANKS_SECONDS ? anew : undefined;
    };
    return tell(watch, what, await bellOf(watch, key, to, `${what} ${tx}`), still);
  }

  async function commented(key: Hex, body: Record<string, unknown>): Promise<Response> {
    const { hand, id } = body;
    if (typeof hand !== "string" || !HAND_KEY.test(hand) || typeof id !== "string" || !COMMENT_ID.test(id)) return json(400, { ok: false, why: "expected {hand, id}" });
    const said = await config.readSaid?.(hand, id);
    if (!said) return json(404, { ok: false, why: "no list of this site has this comment" });
    if (said.own || said.at < now() - FRESH_SECONDS) return done();
    const watch = await watchOf(key, said.to);
    // Comments come in one order everywhere, so what stands up to the last one seen was seen.
    if (watch?.role !== "raiser" || (watch.said !== undefined && said.ids.indexOf(id) <= said.ids.indexOf(watch.said))) return done();
    return tell(watch, "comment", await commentsBellOf(watch, key, said.to));
  }

  return async (request) => {
    const url = new URL(request.url);
    const what = url.pathname.startsWith(`${API}/`) ? url.pathname.slice(API.length + 1) : "";
    if (!["ready", "sent", "thanked", "tipped", "commented", "farcaster"].includes(what)) return json(404, { ok: false, why: "not here" });
    const method = what === "ready" ? "GET" : "POST";
    if (request.method !== method) return new Response(null, { status: 405, headers: { allow: method } });
    const key = config.key;
    if (what === "ready") return key ? json(200, { ok: true, key: publicKeyOf(key), push: vapid!.publicKey }) : json(503, { ok: false, why: "this server has no key" });
    const text = await request.text();
    if (text.length > MAX_BODY) return json(413, { ok: false, why: "too large" });
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      if (what === "farcaster") log(`notify: the client said something that is not JSON (${text.length} characters)`);
      return json(400, { ok: false, why: "not JSON" });
    }
    if (what === "farcaster") {
      // A client posts again what was not answered with 200, and nothing of it is kept here: so
      // whatever it said is taken, and what was no event the server knows is told in the log.
      const event = webhookEventOf(body);
      log(event ? `notify: the client said ${event}` : `notify: the client said no event it knows (${webhookShapeOf(body)})`);
      return json(200, { ok: event !== undefined });
    }
    if (!key) return json(503, { ok: false, why: "this server has no key" });
    try {
      const asked = (body ?? {}) as Record<string, unknown>;
      return await { sent, thanked, tipped, commented }[what as "sent" | "thanked" | "tipped" | "commented"](key, asked);
    } catch (error) {
      log(`notify: ${what} failed (${error instanceof Error ? error.message.slice(0, 120) : "error"})`);
      return json(502, { ok: false, why: "the chain, the relays or the list did not answer" });
    }
  };
}
