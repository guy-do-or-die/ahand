import { checkWatch, fetchWrap, thanksMaterial, watchKeyOf, type Watch } from "@ahand/deliver";
import type { NostrEvent } from "nostr-tools/pure";
import type { Address, Hex } from "viem";

import type { ReadThanks } from "./chain.ts";
import { checkDetails, NOTIFY_HOSTS, sendNote, webhookEventOf, type Details } from "./farcaster.ts";
import { indexOf, seal, unseal } from "./seal.ts";
import type { Store } from "./store.ts";
import { LANGS, PATHS, WORDS, type Happened, type Lang } from "./words.ts";

/**
 * The notify server as one web-standard handler, `(Request) => Promise<Response>`: tells a person
 * in a Farcaster client that something came to their Hand, so they need not open the app to look
 * (docs/notify.md). Five addresses under /api/notify/, the first asked with GET, the rest with POST:
 *
 *   ready      whether this server can keep a watch now: its store is named and answers. A page asks
 *              it before it asks the person for anything.
 *   watch      the page asks to be told about one key: a Hand's inbox key (its raiser) or a Give's
 *              chat key (its giver), signed by that key (@ahand/deliver `signedWatch`), with the
 *              Farcaster client's URL and token for this person. A giver's watch may name its
 *              Give, so its thanks is told too. With `stop` the same request takes the watch back.
 *   sent       the sender's page says it sent gift wrap `id` to key `to`. The server tells the
 *              key's watchers only once it has read that very wrap, verified, from a relay.
 *   thanked    the raiser's page says transaction `tx` thanked a Hand. The server reads the
 *              receipt, tells the giver whose Give `Given` names, and drops that watch: from then
 *              on the chain says what it was sealed by.
 *   farcaster  the manifest's webhookUrl: the client's events (added, removed, notifications on
 *              and off). Answered and dropped: the token comes from the page, so nothing of
 *              these is needed, and the fid in them is never kept.
 *
 * What it keeps, in the store: each watch sealed by its key (or its Give), under a hash of it
 * (seal.ts), for WATCH_SECONDS; and the ids of the wraps and transactions it has told about, for
 * TOLD_SECONDS. No fid, no Hand and no address in the clear. What it learns on a call it forgets:
 * which key a wrap went to, which Give was thanked. It logs counts, never keys, ids or tokens.
 */

export const API = "/api/notify";
/** How long a watch lasts after it was last asked for: ninety days, past any Hand's time (Core's MAX_EXPIRY_PERIOD is shorter). */
export const WATCH_SECONDS = 90 * 24 * 3600;
/** How long a told wrap or thanks is remembered, so the same one is never told twice: past a wrap's two days of back-dating. */
export const TOLD_SECONDS = 4 * 24 * 3600;
/** A wrap older than this (by its own time, back-dated up to two days) is not told. */
export const FRESH_SECONDS = 3 * 24 * 3600;
/** At most this many watches on one key (devices and clients of one person); the oldest go first. */
export const MAX_WATCHES = 8;
export const MAX_BODY = 8 * 1024;

export interface NotifyConfig {
  relays: readonly string[];
  /** The Cores whose thanks count, on the chain `readThanks` reads. */
  cores: readonly Address[];
  /** Hosts a notification URL may name (farcaster.ts). */
  hosts?: readonly string[];
  /** Undefined: the server says it has no store (503) to every call but the webhook. */
  store: Store | undefined;
  readThanks: ReadThanks;
  readWrap?: (relays: readonly string[], id: string, to: string) => Promise<NostrEvent | undefined>;
  fetch?: typeof fetch;
  /** Seconds. */
  now?: () => number;
  log?: (line: string) => void;
}

/** A watch as kept, sealed: where to tell and in what words. */
interface Kept {
  to: Details;
  lang: Lang;
  role: Watch["role"];
  /** The site the watch came from: a notification opens there (the token is for that mini app's domain). */
  site: string;
  /** Seconds. */
  at: number;
}

const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

const HEX64 = /^[0-9a-f]{64}$/;

export function notifyFunction(config: NotifyConfig): (request: Request) => Promise<Response> {
  const now = config.now ?? (() => Math.floor(Date.now() / 1000));
  const hosts = config.hosts ?? NOTIFY_HOSTS;
  const readWrap = config.readWrap ?? ((relays, id, to) => fetchWrap(relays, id, to));
  const log = config.log ?? (() => undefined);
  const fetchFn = config.fetch ?? fetch;

  async function keptUnder(store: Store, index: string, material: string): Promise<{ sealed: string[]; kept: Kept[] }> {
    const raw = await store.get(index);
    const sealed: string[] = [];
    try {
      const list = raw ? (JSON.parse(raw) as unknown) : [];
      if (Array.isArray(list)) for (const item of list) if (typeof item === "string") sealed.push(item);
    } catch {
      // an unreadable entry is replaced by the next watch
    }
    const kept: Kept[] = [];
    for (const item of sealed) {
      const plain = await unseal(material, item);
      if (!plain) continue;
      const entry = JSON.parse(plain) as Kept;
      // Each watch ends in its own time, however often the list it stands in is written again.
      if (entry.at + WATCH_SECONDS > now()) kept.push(entry);
    }
    return { sealed, kept };
  }

  /** Writes the watches left under `material`, for as long as the youngest of them has still to live. */
  async function write(store: Store, index: string, material: string, left: Kept[]): Promise<void> {
    if (left.length === 0) return store.del(index);
    const until = Math.max(...left.map((k) => k.at)) + WATCH_SECONDS;
    await store.set(index, JSON.stringify(await Promise.all(left.map((k) => seal(material, JSON.stringify(k))))), until - now());
  }

  async function keep(store: Store, scope: "key" | "thanks", material: string, entry: Kept): Promise<void> {
    const index = await indexOf(scope, material);
    const { kept } = await keptUnder(store, index, material);
    const others = kept.filter((k) => k.to.token !== entry.to.token);
    await write(store, index, material, [...others, entry].slice(-MAX_WATCHES));
  }

  /** Drops one token's watch under `material`, as its page asked. */
  async function drop(store: Store, scope: "key" | "thanks", material: string, token: string): Promise<void> {
    const index = await indexOf(scope, material);
    const { kept } = await keptUnder(store, index, material);
    const left = kept.filter((k) => k.to.token !== token);
    if (left.length < kept.length) await write(store, index, material, left);
  }

  /**
   * Tells every watch under `material` that `happened`, as `id`; drops the tokens the client says are
   * gone, and with `once` every watch there when the client has answered for all. `failed`: a client did not
   * answer, so the same may be told again; whoever was told already is not, by the notification's id.
   */
  async function tell(store: Store, scope: "key" | "thanks", material: string, id: string, happenedFor: (role: Kept["role"]) => Happened | undefined, once = false): Promise<{ told: number; failed: boolean }> {
    const index = await indexOf(scope, material);
    const { kept } = await keptUnder(store, index, material);
    if (kept.length === 0) return { told: 0, failed: false };
    let told = 0;
    let failed = false;
    const gone = new Set<string>();
    // One request per client URL, words and site: tokens of one person in two languages are two notes.
    const groups = new Map<string, { url: string; happened: Happened; lang: Lang; site: string; tokens: string[] }>();
    for (const k of kept) {
      const happened = happenedFor(k.role);
      if (!happened) continue;
      const key = `${k.to.url}\n${happened}\n${k.lang}\n${k.site}`;
      const group = groups.get(key) ?? { url: k.to.url, happened, lang: k.lang, site: k.site, tokens: [] };
      group.tokens.push(k.to.token);
      groups.set(key, group);
    }
    for (const group of groups.values()) {
      const words = WORDS[group.lang][group.happened];
      const sent = await sendNote({ url: group.url, tokens: group.tokens }, { id, title: words.title, body: words.body, targetUrl: `${group.site}${PATHS[group.happened]}` }, fetchFn);
      told += sent.successful.length;
      for (const token of sent.invalid) gone.add(token);
      if (sent.failed) {
        failed = true;
        log(`notify: a client's URL failed (${sent.failed})`);
      }
    }
    if (once && !failed) await store.del(index);
    else if (gone.size > 0) await write(store, index, material, kept.filter((k) => !gone.has(k.to.token)));
    return { told, failed };
  }

  /** The answer to a page once someone was told; after a failure what was claimed is let go, so the page's next call tells it. */
  async function answered(store: Store, claim: string, { told, failed }: { told: number; failed: boolean }): Promise<Response> {
    if (!failed) return json(200, { ok: true, told });
    await store.del(claim);
    return json(502, { ok: false, told, why: "the client did not answer" });
  }

  async function ready(store: Store | undefined): Promise<Response> {
    if (!store) return json(503, { ok: false, why: "this server has no store" });
    try {
      await store.get("ready");
      return json(200, { ok: true });
    } catch {
      return json(502, { ok: false, why: "the store did not answer" });
    }
  }

  async function watch(request: Request, store: Store, body: unknown): Promise<Response> {
    const url = new URL(request.url);
    const checked = await checkWatch(body, `${url.origin}${url.pathname}`, now());
    if (!checked.ok) return json(401, { ok: false, why: checked.why });
    const details = checkDetails(checked.watch.to, hosts);
    if (!details) return json(400, { ok: false, why: "these notification details are not a known client's" });
    if (checked.watch.stop) {
      await drop(store, "key", watchKeyOf(checked.watch.key), details.token);
      if (checked.watch.thanks) await drop(store, "thanks", thanksMaterial(checked.watch.thanks), details.token);
      log("notify: a watch dropped by its page");
      return json(200, { ok: true });
    }
    const lang: Lang = LANGS.find((l) => l === checked.watch.lang) ?? "en";
    const entry: Kept = { to: details, lang, role: checked.watch.role, site: url.origin, at: now() };
    await keep(store, "key", watchKeyOf(checked.watch.key), entry);
    if (checked.watch.thanks) await keep(store, "thanks", thanksMaterial(checked.watch.thanks), entry);
    log(`notify: a watch kept${checked.watch.thanks ? ", with its thanks" : ""}`);
    return json(200, { ok: true });
  }

  async function sent(store: Store, body: unknown): Promise<Response> {
    const { id, to, kind } = (body ?? {}) as Record<string, unknown>;
    if (typeof id !== "string" || !HEX64.test(id) || typeof to !== "string" || !HEX64.test(watchKeyOfSafe(to) ?? "") || (kind !== "give" && kind !== "note")) {
      return json(400, { ok: false, why: "expected {id, to, kind: give | note}" });
    }
    const key = watchKeyOfSafe(to)!;
    // Nobody watches this key: nothing to read, nothing to tell.
    if (!(await store.get(await indexOf("key", key)))) return json(200, { ok: true, told: 0 });
    const wrap = await readWrap(config.relays, id, key);
    if (!wrap) return json(404, { ok: false, why: "no relay has this wrap for this key" });
    if (wrap.created_at < now() - FRESH_SECONDS) return json(200, { ok: true, told: 0, why: "too old" });
    const claim = `told:${id}`;
    if (!(await store.claim(claim, TOLD_SECONDS))) return json(200, { ok: true, told: 0, why: "already told" });
    const outcome = await tell(store, "key", key, `ahand-${id}`, (role) => (role === "raiser" ? (kind === "give" ? "answer" : "message") : "reply"));
    log(`notify: a wrap told to ${outcome.told}`);
    return answered(store, claim, outcome);
  }

  async function thanked(store: Store, body: unknown): Promise<Response> {
    const { tx } = (body ?? {}) as Record<string, unknown>;
    if (typeof tx !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(tx)) return json(400, { ok: false, why: "expected {tx}" });
    const found = await config.readThanks(tx.toLowerCase() as Hex);
    if (!found) return json(404, { ok: false, why: "no such successful transaction" });
    if (found.length === 0) return json(200, { ok: true, told: 0, why: "no thanks in it" });
    const claim = `told:${tx.toLowerCase()}`;
    if (!(await store.claim(claim, TOLD_SECONDS))) return json(200, { ok: true, told: 0, why: "already told" });
    const outcome = { told: 0, failed: false };
    for (const thanks of found) {
      if (!config.cores.some((core) => core.toLowerCase() === thanks.core.toLowerCase())) continue;
      const material = thanksMaterial({ chainId: thanks.chainId, core: thanks.core, handId: thanks.handId.toString(), signer: thanks.signer, dataHash: thanks.dataHash });
      const one = await tell(store, "thanks", material, `ahand-thanks-${tx.toLowerCase()}`, (role) => (role === "giver" ? "thanks" : undefined), true);
      outcome.told += one.told;
      outcome.failed ||= one.failed;
    }
    log(`notify: a thanks told to ${outcome.told}`);
    return answered(store, claim, outcome);
  }

  return async (request) => {
    const url = new URL(request.url);
    if (!url.pathname.startsWith(`${API}/`)) return json(404, { ok: false, why: "not here" });
    const what = url.pathname.slice(API.length + 1);
    if (!["ready", "watch", "sent", "thanked", "farcaster"].includes(what)) return json(404, { ok: false, why: "not here" });
    const method = what === "ready" ? "GET" : "POST";
    if (request.method !== method) return new Response(null, { status: 405, headers: { allow: method } });
    if (what === "ready") return ready(config.store);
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
    const store = config.store;
    if (!store) return json(503, { ok: false, why: "this server has no store" });
    try {
      if (what === "watch") return await watch(request, store, body);
      if (what === "sent") return await sent(store, body);
      return await thanked(store, body);
    } catch (error) {
      log(`notify: ${what} failed (${error instanceof Error ? error.message.slice(0, 120) : "error"})`);
      return json(502, { ok: false, why: "the store, the chain or a relay did not answer" });
    }
  };
}

function watchKeyOfSafe(key: string): string | undefined {
  try {
    return watchKeyOf(key);
  } catch {
    return undefined;
  }
}
