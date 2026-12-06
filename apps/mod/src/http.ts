/**
 * The mod's HTTP API (api.ts, READER.md §7.3). Public; CORS for https://*.ahand.in and
 * localhost. Every 200 answer is `{ body, sig }`: the JSON text and K's personal_sign over it.
 * A 404 is `{ error: "not-found" }` and a malformed request `{ error: "bad-request" }`, unsigned.
 * Nothing secret is ever in a body in the clear: cards go sealed to R, padded to one fixed size,
 * and only to a request R signed (NIP-98).
 */
import { decrypt, encrypt, getConversationKey } from "nostr-tools/nip44";
import { hexToBytes } from "nostr-tools/utils";
import { verifyEvent } from "nostr-tools/pure";
import { isAddressEqual, type Hex } from "viem";

import type {
  CardsBody,
  CardsPlain,
  HandBody,
  HandStatus,
  InfoBody,
  PickRequest,
  PrecheckBody,
  PrecheckProblem,
  PrecheckRequest,
  RulesBody,
  RulesRequest,
  RulesSealed,
  GateBody,
  GateRequest,
  SuggestBody,
  SuggestError,
  SuggestRequest,
} from "./api.ts";
import { award, pick } from "./award.ts";
import { mine } from "./mine.ts";
import { signed } from "./keys.ts";
import { ensureName } from "./spawn.ts";
import { errorCode, log } from "./log.ts";
import { LIMITS, type Mod, type ServedHand } from "./main.ts";
import { parseNonce } from "./tee.ts";

const ORIGIN = /^(https:\/\/([a-z0-9-]+\.)*ahand\.in|https?:\/\/(localhost|127\.0\.0\.1)(:[0-9]{1,5})?)$/;
const HEX32 = /^0x[0-9a-fA-F]{64}$/;
const DECIMAL = /^[0-9]{1,78}$/;
const MAX_BODY = 64 * 1024;

function cors(req: Request): Record<string, string> {
  const origin = req.headers.get("origin");
  if (!origin || !ORIGIN.test(origin)) return {};
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "content-type, authorization",
    "access-control-max-age": "600",
    vary: "origin",
  };
}

function json(req: Request, status: number, value: unknown): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...cors(req) },
  });
}

async function ok(mod: Mod, req: Request, value: unknown): Promise<Response> {
  return json(req, 200, await signed(mod.keys, value));
}

const notFound = (req: Request) => json(req, 404, { error: "not-found" });
const bad = (req: Request) => json(req, 400, { error: "bad-request" });

async function body<T>(req: Request): Promise<T | undefined> {
  const text = await req.text();
  if (text.length > MAX_BODY) return undefined;
  try {
    return JSON.parse(text) as T;
  } catch {
    return undefined;
  }
}

function openSealed<T>(mod: Mod, from: Hex, sealed: string): T | undefined {
  try {
    const key = getConversationKey(hexToBytes(mod.keys.nSecret), from.replace(/^0x/, "").toLowerCase());
    return JSON.parse(decrypt(sealed, key)) as T;
  } catch {
    return undefined;
  }
}

/* ------------------------------------------------------------------ routes */

async function info(mod: Mod, req: Request): Promise<Response> {
  const p = await mod.tee.info().catch(() => ({}) as { app_id?: string; compose_hash?: Hex });
  const out: InfoBody = {
    jId: mod.keys.jid.address,
    k: mod.keys.k.address,
    n: mod.keys.n,
    boot: Number(mod.boot),
    mode: mod.config.mode,
    ...(p.app_id ? { appId: (p.app_id.startsWith("0x") ? p.app_id : `0x${p.app_id}`) as Hex } : {}),
    ...(p.compose_hash ? { compose: p.compose_hash } : {}),
  };
  return ok(mod, req, out);
}

async function attest(mod: Mod, req: Request, url: URL): Promise<Response> {
  const nonce = parseNonce(url.searchParams.get("nonce"));
  if (!nonce) return bad(req);
  try {
    return await ok(mod, req, await mod.tee.attest(mod.keys, nonce));
  } catch (error) {
    log("E_ATTEST", { kind: errorCode(error) });
    return json(req, 503, { error: "attest" });
  }
}

/**
 * POST /v1/rules: the raiser's rule, sealed to N; checked against the chain and the Hand's
 * description, then by code (rule.ts) and by the probe gate (gate.ts), which names the gate that ran.
 */
async function rules(mod: Mod, req: Request): Promise<Response> {
  const r = await body<RulesRequest>(req);
  if (!r || r.chainId !== mod.config.chain.chainId || typeof r.handId !== "string" || !DECIMAL.test(r.handId)) return bad(req);
  if (typeof r.from !== "string" || !HEX32.test(r.from) || typeof r.sealed !== "string") return bad(req);
  const scope = { chainId: r.chainId, handId: BigInt(r.handId).toString() };
  const handId = BigInt(r.handId);
  const done = (value: RulesBody) => ok(mod, req, value);

  const existing = mod.served(r.chainId, handId);
  if (existing) return done({ ...scope, ok: true, gate: existing.gate, seeksPerson: existing.seeksPerson });

  const sealed = openSealed<RulesSealed>(mod, r.from as Hex, r.sealed);
  if (!sealed) return done({ ...scope, ok: false, error: "rule-hash" });

  const facts = await mod.chain.hand(handId);
  if (facts.state !== "open") return done({ ...scope, ok: false, error: "not-guard" });
  const guard = facts.hand.raiser;
  if (!(await mod.chain.isGuard(guard).catch(() => false))) return done({ ...scope, ok: false, error: "not-guard" });
  const terms = await mod.chain.terms(guard, handId);
  if (!isAddressEqual(terms.modKey, mod.keys.k.address)) return done({ ...scope, ok: false, error: "wrong-mod" });

  const checked = await mod.engine.checkRule(sealed, {
    handDataHash: facts.hand.dataHash,
    k: mod.keys.k.address,
    n: mod.keys.n,
    from: r.from as Hex,
    guard,
    ruleHash: terms.ruleHash,
    handId: handId.toString(),
  });
  if (!checked.ok) {
    log("E_RULE", { hand: handId, code: checked.error.toUpperCase().replace(/[-:]/g, "_") });
    return done({ ...scope, ok: false, error: checked.error, ...(checked.reason ? { reason: checked.reason } : {}) });
  }
  if (checked.rule.deadline !== terms.deadline || checked.rule.autoAward !== terms.modThanks) {
    return done({ ...scope, ok: false, error: "rule-hash" });
  }
  const owner = await mod.chain.owner(guard);
  const h: ServedHand = {
    chainId: r.chainId,
    handId,
    guard,
    owner,
    terms,
    expiry: facts.expiry,
    hand: facts.hand,
    rule: checked.rule,
    publicRule: checked.publicRule,
    gate: checked.gate,
    seeksPerson: checked.seeksPerson,
    engine: mod.engine.newHand({ rule: checked.rule, handId, rewardUsd: Number(facts.reward) / 1e6, seeksPerson: checked.seeksPerson }),
    counts: { received: 0, dropped: { size: 0, route: 0, commit: 0, dup: 0, late: 0, junk: 0 } },
    links: new Set(),
    exact: new Map(),
    copies: new Map(),
    seq: 0,
    answers: new Map(),
    cards: [],
    published: new Set(),
    erased: false,
    judging: Promise.resolve(),
    revealTries: 0,
    nameStands: false,
    nameTries: 0,
  };
  mod.hands.set(mod.key(r.chainId, handId), h);
  mod.refreshCards(h);
  log("I_RULE", { hand: handId });

  void ensureName(mod, h);
  return done({ ...scope, ok: true, gate: checked.gate, seeksPerson: checked.seeksPerson });
}

async function statusOf(mod: Mod, h: ServedHand): Promise<HandStatus> {
  if (h.outcome) return h.outcome.by === "refund" ? "expired" : "paid";
  const now = await mod.chain.now();
  if (now.timestamp >= h.expiry) return "expired";
  if (now.timestamp >= h.terms.deadline) return "deadline";
  return "open";
}

async function hand(mod: Mod, req: Request, chainId: number, handId: bigint): Promise<Response> {
  const h = mod.served(chainId, handId);
  const scope = { chainId, handId: handId.toString() };
  if (!h) {
    const out: HandBody = { ...scope, status: "unknown", ruleAccepted: false, deadline: 0, counts: { received: 0, dropped: { size: 0, route: 0, commit: 0, dup: 0, late: 0, junk: 0 } } };
    return ok(mod, req, out);
  }
  const out: HandBody = {
    ...scope,
    status: await statusOf(mod, h),
    ruleAccepted: true,
    seeksPerson: h.seeksPerson,
    deadline: h.terms.deadline,
    counts: h.counts,
    ...(h.pick ? { pick: h.pick } : {}),
    ...(h.outcome ? { outcome: h.outcome } : {}),
    ...(h.ens ? { ens: h.ens } : {}),
  };
  return ok(mod, req, out);
}

/** The plaintext of every cards body is padded to this many bytes, so its length says nothing (REVIEW-1 #1/#15). */
export const CARDS_PLAIN_BYTES = 16_384;
/** The most can't-verify cards shown behind "show all"; the count stays exact. */
export const MAX_CANT_VERIFY_CARDS = 24;
/** How far a NIP-98 token's time may be from this machine's. */
const AUTH_SKEW_SECONDS = 120;
const HTTP_AUTH_KIND = 27235;

/**
 * Whether `req` carries a NIP-98 `Authorization: Nostr <base64 event>` signed by `pub` (x-only)
 * for this path and method, made within two minutes of now. Only R may poll its cards: nobody
 * else can even watch them change.
 */
export function authorizedBy(req: Request, pub: Hex, path: string): boolean {
  const header = req.headers.get("authorization") ?? "";
  const m = /^Nostr ([A-Za-z0-9+/=_-]{1,4096})$/.exec(header);
  if (!m) return false;
  let event: { kind?: unknown; pubkey?: unknown; created_at?: unknown; tags?: unknown };
  try {
    event = JSON.parse(Buffer.from(m[1]!, "base64").toString("utf8"));
  } catch {
    return false;
  }
  if (!event || event.kind !== HTTP_AUTH_KIND || event.pubkey !== pub.replace(/^0x/, "").toLowerCase()) return false;
  if (typeof event.created_at !== "number" || Math.abs(event.created_at - Date.now() / 1000) > AUTH_SKEW_SECONDS) return false;
  const tags = Array.isArray(event.tags) ? (event.tags as unknown[][]) : [];
  const tag = (name: string) => tags.find((t) => Array.isArray(t) && t[0] === name)?.[1];
  const u = tag("u");
  if (typeof u !== "string" || tag("method") !== req.method) return false;
  let uPath: string;
  try {
    uPath = new URL(u).pathname.replace(/\/+$/, "");
  } catch {
    return false;
  }
  if (uPath !== path) return false;
  try {
    return verifyEvent(event as Parameters<typeof verifyEvent>[0]);
  } catch {
    return false;
  }
}

/** The cards' JSON, the "show all" list capped, padded with trailing spaces (JSON.parse ignores them) to a fixed size. */
export function paddedCards(plain: CardsPlain): string {
  const capped: CardsPlain = { ...plain, ...(plain.cantVerifyCards ? { cantVerifyCards: plain.cantVerifyCards.slice(0, MAX_CANT_VERIFY_CARDS) } : {}) };
  let text = JSON.stringify(capped);
  while (Buffer.byteLength(text) > CARDS_PLAIN_BYTES && capped.cantVerifyCards?.length) {
    capped.cantVerifyCards = capped.cantVerifyCards.slice(0, -1);
    text = JSON.stringify(capped);
  }
  return text + " ".repeat(Math.max(0, CARDS_PLAIN_BYTES - Buffer.byteLength(text)));
}

async function cards(mod: Mod, req: Request, chainId: number, handId: bigint, path: string): Promise<Response> {
  const h = mod.served(chainId, handId);
  if (!h || !h.plain) return notFound(req);
  if (!authorizedBy(req, h.rule.reveal, path)) return json(req, 401, { error: "unauthorized" });
  const key = getConversationKey(hexToBytes(mod.keys.nSecret), h.rule.reveal.replace(/^0x/, "").toLowerCase());
  const out: CardsBody = { chainId, handId: handId.toString(), n: mod.keys.n, sealed: encrypt(paddedCards(h.plain), key) };
  return ok(mod, req, out);
}

/**
 * The most characters of a precheck's sealed text: a text at the 4 KB limit with every character
 * escaped twice in JSON, the fields and NIP-44's padding fit with room. Anything longer is refused
 * before it is opened.
 */
export const MAX_PRECHECK_SEALED = 32 * 1024;

/**
 * POST /v1/precheck, unsigned: every length is checked before any pattern runs over the text, so
 * the contact pattern never sees more than the 4 KB an answer may carry (a 48 KB text took the
 * whole process for seconds).
 */
async function precheck(mod: Mod, req: Request): Promise<Response> {
  const r = await body<PrecheckRequest>(req);
  if (!r || typeof r.handId !== "string" || !DECIMAL.test(r.handId) || typeof r.from !== "string" || !HEX32.test(r.from)) return bad(req);
  if (typeof r.sealed !== "string" || r.sealed.length > MAX_PRECHECK_SEALED) return bad(req);
  const h = mod.served(r.chainId, r.handId);
  if (!h) return notFound(req);
  const x = openSealed<{ text?: unknown; fields?: Record<string, unknown> }>(mod, r.from as Hex, r.sealed);
  if (!x) return bad(req);
  const problems: PrecheckProblem[] = [];
  const text = typeof x.text === "string" ? x.text : "";
  const tooLong = text.length > LIMITS.textBytes || new TextEncoder().encode(text).length > LIMITS.textBytes;
  if (tooLong) problems.push("text_too_long");
  for (const slot of h.publicRule.slots) {
    const v = x.fields?.[slot.id];
    if (typeof v !== "string" || v.trim() === "") problems.push("field_empty");
    // a code point is at most two UTF-16 units: a longer string is over the limit without counting
    else if (v.length > 2 * LIMITS.fieldChars || [...v].length > LIMITS.fieldChars) problems.push("field_too_long");
  }
  // A text over the limit is refused as it is; the pattern runs only on one that could be sent, and
  // only when the rule asks a contact.
  if (!tooLong && h.publicRule.contact && !/\+?\d[\d\s().-]{6,}\d|[^\s@]+@[^\s@]+\.[a-z]{2,}|(^|\s)@[a-z0-9_.]{2,}/i.test(text)) problems.push("no_contact");
  const out: PrecheckBody = { chainId: r.chainId, handId: r.handId, problems: [...new Set(problems)] };
  return ok(mod, req, out);
}

/** The HTTP status of each refusal of POST /v1/suggest. */
const SUGGEST_STATUS: Record<SuggestError, number> = { "bad-request": 400, instruction: 422, "rate-limited": 429, "no-model": 503, budget: 503, model: 503 };

/**
 * Who asks, for the per-client limit: the socket's address, or, when the socket is a proxy the
 * operator named in TRUSTED_PROXIES, the last address that proxy added to X-Forwarded-For. A header
 * from anyone else is the client's own word and is not read, so a client cannot name itself anew
 * on each call. In the enclave the socket is Phala's gateway for every client: the gateway
 * terminates TLS and copies the bytes, and writes no X-Forwarded-For (dstack gateway
 * `proxy/tls_terminate.rs`), so the per-client limit there is one limit for all, beside the
 * global one and the day's budget (suggest.ts `SuggestLimits`).
 */
export function clientOf(req: Request, server?: { requestIP(req: Request): { address: string } | null }, trusted: readonly string[] = []): string {
  const socket = server?.requestIP(req)?.address;
  if (socket !== undefined && trusted.includes(socket)) {
    const last = req.headers.get("x-forwarded-for")?.split(",").map((x) => x.trim()).filter(Boolean).at(-1);
    if (last) return last.slice(0, 64);
  }
  return (socket ?? "unknown").slice(0, 64);
}

/** POST /v1/suggest: unsigned refusals, a signed list of checks. */
async function suggest(mod: Mod, req: Request, client: string): Promise<Response> {
  const r = await body<SuggestRequest>(req);
  const out = await mod.engine.suggest(r && typeof r === "object" ? r.question : undefined, client, Math.floor(Date.now() / 1000));
  if (!out.ok) return json(req, SUGGEST_STATUS[out.error], { error: out.error });
  return ok(mod, req, { checks: out.checks } satisfies SuggestBody);
}

/** POST /v1/gate: the gate's answer for a public rule before the raise, signed; limits as POST /v1/suggest. */
async function pregate(mod: Mod, req: Request, client: string): Promise<Response> {
  const r = await body<GateRequest>(req);
  const out = await mod.engine.pregate(r && typeof r === "object" ? r.rule : undefined, client, Math.floor(Date.now() / 1000));
  if (!out.ok) return json(req, SUGGEST_STATUS[out.error], { error: out.error });
  return ok(mod, req, out.body satisfies GateBody);
}

/* ------------------------------------------------------------------ server */

type Server = { requestIP(req: Request): { address: string } | null };

export function route(mod: Mod): (req: Request, server?: Server) => Promise<Response> {
  return async (req, server) => {
    const url = new URL(req.url);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(req) });
    const p = url.pathname.replace(/\/+$/, "") || "/";
    try {
      if (req.method === "GET" && p === "/v1/info") return await info(mod, req);
      if (req.method === "GET" && p === "/v1/attest") return await attest(mod, req, url);
      if (req.method === "POST" && p === "/v1/rules") return await rules(mod, req);
      if (req.method === "POST" && p === "/v1/pick") {
        const r = await body<PickRequest>(req);
        if (!r || !Number.isSafeInteger(r.chainId) || typeof r.handId !== "string" || !DECIMAL.test(r.handId)) return bad(req);
        return await ok(mod, req, await pick(mod, r));
      }
      if (req.method === "POST" && p === "/v1/precheck") return await precheck(mod, req);
      if (req.method === "POST" && p === "/v1/suggest") return await suggest(mod, req, clientOf(req, server, mod.config.trustedProxies));
      if (req.method === "POST" && p === "/v1/gate") return await pregate(mod, req, clientOf(req, server, mod.config.trustedProxies));
      let m = /^\/v1\/hands\/([0-9]{1,12})\/([0-9]{1,78})(\/cards)?$/.exec(p);
      if (m && req.method === "GET") {
        const chainId = Number(m[1]);
        const handId = BigInt(m[2]);
        return m[3] ? await cards(mod, req, chainId, handId, p) : await hand(mod, req, chainId, handId);
      }
      m = /^\/v1\/held\/(0x[0-9a-fA-F]{64})$/.exec(p);
      if (m && req.method === "GET") {
        const held = mod.held.get(m[1].toLowerCase());
        return held ? json(req, 200, held) : notFound(req);
      }
      m = /^\/v1\/mine\/([0-9]{1,12})\/([0-9]{1,78})$/.exec(p);
      if (m && req.method === "GET") {
        const out = mine(mod, req, url, Number(m[1]), BigInt(m[2]));
        return "body" in out ? await ok(mod, req, out.body) : json(req, out.status, { error: out.error });
      }
      m = /^\/v1\/award\/([0-9]{1,12})\/([0-9]{1,78})$/.exec(p);
      if (m && req.method === "POST") return await ok(mod, req, await award(mod, Number(m[1]), BigInt(m[2])));
      return notFound(req);
    } catch (error) {
      log("E_HTTP", { kind: errorCode(error) });
      return json(req, 500, { error: "internal" });
    }
  };
}

export function serve(mod: Mod, port: number) {
  const handle = route(mod);
  return Bun.serve({ port, hostname: "0.0.0.0", fetch: (req, server) => handle(req, server), maxRequestBodySize: MAX_BODY });
}
