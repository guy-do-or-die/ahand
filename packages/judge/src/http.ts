/**
 * The verifier's HTTP API (api.ts, READER.md §7.3). Public; CORS for https://*.ahand.in and
 * localhost. Every 200 answer is `{ body, sig }`: the JSON text and K's personal_sign over it.
 * A 404 is `{ error: "not-found" }` and a malformed request `{ error: "bad-request" }`, unsigned.
 * Nothing secret is ever in a body in the clear: cards go sealed to R.
 */
import { decrypt, encrypt, getConversationKey } from "nostr-tools/nip44";
import { hexToBytes } from "nostr-tools/utils";
import { handName } from "@ahand/sdk";
import { isAddressEqual, zeroHash, type Hex } from "viem";

import type {
  CardsBody,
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
} from "./api.ts";
import { award, pick } from "./award.ts";
import { signed } from "./keys.ts";
import { errorCode, log } from "./log.ts";
import { LIMITS, type Judge, type ServedHand } from "./main.ts";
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
    "access-control-allow-headers": "content-type",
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

async function ok(judge: Judge, req: Request, value: unknown): Promise<Response> {
  return json(req, 200, await signed(judge.keys, value));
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

function openSealed<T>(judge: Judge, from: Hex, sealed: string): T | undefined {
  try {
    const key = getConversationKey(hexToBytes(judge.keys.nSecret), from.replace(/^0x/, "").toLowerCase());
    return JSON.parse(decrypt(sealed, key)) as T;
  } catch {
    return undefined;
  }
}

/* ------------------------------------------------------------------ routes */

async function info(judge: Judge, req: Request): Promise<Response> {
  const p = await judge.tee.info().catch(() => ({}) as { app_id?: string; compose_hash?: Hex });
  const out: InfoBody = {
    jId: judge.keys.jid.address,
    k: judge.keys.k.address,
    n: judge.keys.n,
    boot: Number(judge.boot),
    mode: judge.config.mode,
    ...(p.app_id ? { appId: (p.app_id.startsWith("0x") ? p.app_id : `0x${p.app_id}`) as Hex } : {}),
    ...(p.compose_hash ? { compose: p.compose_hash } : {}),
  };
  return ok(judge, req, out);
}

async function attest(judge: Judge, req: Request, url: URL): Promise<Response> {
  const nonce = parseNonce(url.searchParams.get("nonce"));
  if (!nonce) return bad(req);
  try {
    return await ok(judge, req, await judge.tee.attest(judge.keys, nonce));
  } catch (error) {
    log("E_ATTEST", { kind: errorCode(error) });
    return json(req, 503, { error: "attest" });
  }
}

/** POST /v1/rules: the asker's rule, sealed to N; checked against the chain and the Hand's description. */
async function rules(judge: Judge, req: Request): Promise<Response> {
  const r = await body<RulesRequest>(req);
  if (!r || r.chainId !== judge.config.chain.chainId || typeof r.handId !== "string" || !DECIMAL.test(r.handId)) return bad(req);
  if (typeof r.from !== "string" || !HEX32.test(r.from) || typeof r.sealed !== "string") return bad(req);
  const scope = { chainId: r.chainId, handId: BigInt(r.handId).toString() };
  const handId = BigInt(r.handId);
  const done = (value: RulesBody) => ok(judge, req, value);

  const existing = judge.served(r.chainId, handId);
  if (existing) return done({ ...scope, ok: true });

  const sealed = openSealed<RulesSealed>(judge, r.from as Hex, r.sealed);
  if (!sealed) return done({ ...scope, ok: false, error: "rule-hash" });

  const facts = await judge.base.hand(handId);
  if (facts.state !== "open") return done({ ...scope, ok: false, error: "not-guard" });
  const guard = facts.hand.raiser;
  if (!(await judge.base.isGuard(guard).catch(() => false))) return done({ ...scope, ok: false, error: "not-guard" });
  const terms = await judge.base.terms(guard, handId);
  if (!isAddressEqual(terms.verifier, judge.keys.k.address)) return done({ ...scope, ok: false, error: "wrong-verifier" });

  const checked = judge.engine.checkRule(sealed, {
    handDataHash: facts.hand.dataHash,
    k: judge.keys.k.address,
    n: judge.keys.n,
    from: r.from as Hex,
    guard,
    ruleHash: terms.ruleHash,
  });
  if (!checked.ok) {
    log("E_RULE", { hand: handId, code: checked.error.toUpperCase().replace(/-/g, "_") });
    return done({ ...scope, ok: false, error: checked.error });
  }
  if (checked.rule.deadline !== terms.deadline || checked.rule.autoAward !== terms.autoAward) {
    return done({ ...scope, ok: false, error: "rule-hash" });
  }
  const owner = await judge.base.owner(guard);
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
    engine: judge.engine.newHand({ rule: checked.rule, handId, rewardUsd: Number(facts.reward) / 1e6 }),
    counts: { received: 0, dropped: { size: 0, route: 0, commit: 0, dup: 0, late: 0, junk: 0 } },
    links: new Set(),
    exact: new Map(),
    copies: new Map(),
    seq: 0,
    answers: new Map(),
    cards: [],
    published: new Set(),
    erased: false,
  };
  judge.hands.set(judge.key(r.chainId, handId), h);
  judge.refreshCards(h);
  log("I_RULE", { hand: handId });

  if (judge.spawner) {
    h.ens = { name: handName(r.chainId, handId) };
    const platform = await judge.tee.info().catch(() => ({}) as { compose_hash?: Hex });
    judge.spawner
      .spawn({ handId, expiry: facts.expiry, k: judge.keys.k.address, n: judge.keys.n, guard, ruleHash: terms.ruleHash, compose: platform.compose_hash ?? zeroHash })
      .then((tx) => {
        if (tx && h.ens) h.ens.spawnTx = tx;
      });
  }
  return done({ ...scope, ok: true });
}

async function statusOf(judge: Judge, h: ServedHand): Promise<HandStatus> {
  if (h.outcome) return h.outcome.by === "refund" ? "expired" : "paid";
  const now = await judge.base.now();
  if (now.timestamp >= h.expiry) return "expired";
  if (now.timestamp >= h.terms.deadline) return "deadline";
  return "open";
}

async function hand(judge: Judge, req: Request, chainId: number, handId: bigint): Promise<Response> {
  const h = judge.served(chainId, handId);
  const scope = { chainId, handId: handId.toString() };
  if (!h) {
    const out: HandBody = { ...scope, status: "unknown", ruleAccepted: false, deadline: 0, counts: { received: 0, dropped: { size: 0, route: 0, commit: 0, dup: 0, late: 0, junk: 0 } } };
    return ok(judge, req, out);
  }
  const out: HandBody = {
    ...scope,
    status: await statusOf(judge, h),
    ruleAccepted: true,
    deadline: h.terms.deadline,
    counts: h.counts,
    ...(h.pick ? { pick: h.pick } : {}),
    ...(h.outcome ? { outcome: h.outcome } : {}),
    ...(h.ens ? { ens: h.ens } : {}),
  };
  return ok(judge, req, out);
}

async function cards(judge: Judge, req: Request, chainId: number, handId: bigint): Promise<Response> {
  const h = judge.served(chainId, handId);
  if (!h || !h.plain) return notFound(req);
  const key = getConversationKey(hexToBytes(judge.keys.nSecret), h.rule.reveal.replace(/^0x/, "").toLowerCase());
  const out: CardsBody = { chainId, handId: handId.toString(), n: judge.keys.n, sealed: encrypt(JSON.stringify(h.plain), key) };
  return ok(judge, req, out);
}

async function precheck(judge: Judge, req: Request): Promise<Response> {
  const r = await body<PrecheckRequest>(req);
  if (!r || typeof r.handId !== "string" || !DECIMAL.test(r.handId) || typeof r.from !== "string" || !HEX32.test(r.from)) return bad(req);
  const h = judge.served(r.chainId, r.handId);
  if (!h) return notFound(req);
  const x = openSealed<{ text?: unknown; fields?: Record<string, unknown> }>(judge, r.from as Hex, r.sealed);
  if (!x) return bad(req);
  const problems: PrecheckProblem[] = [];
  const text = typeof x.text === "string" ? x.text : "";
  if (new TextEncoder().encode(text).length > LIMITS.textBytes) problems.push("text_too_long");
  for (const slot of h.publicRule.slots) {
    const v = x.fields?.[slot.id];
    if (typeof v !== "string" || v.trim() === "") problems.push("field_empty");
    else if ([...v].length > LIMITS.fieldChars) problems.push("field_too_long");
  }
  if (!/\+?\d[\d\s().-]{6,}\d|[^\s@]+@[^\s@]+\.[a-z]{2,}|(^|\s)@[a-z0-9_.]{2,}/i.test(text)) problems.push("no_contact");
  const out: PrecheckBody = { chainId: r.chainId, handId: r.handId, problems: [...new Set(problems)] };
  return ok(judge, req, out);
}

/* ------------------------------------------------------------------ server */

export function route(judge: Judge): (req: Request) => Promise<Response> {
  return async (req) => {
    const url = new URL(req.url);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(req) });
    const p = url.pathname.replace(/\/+$/, "") || "/";
    try {
      if (req.method === "GET" && p === "/v1/info") return await info(judge, req);
      if (req.method === "GET" && p === "/v1/attest") return await attest(judge, req, url);
      if (req.method === "POST" && p === "/v1/rules") return await rules(judge, req);
      if (req.method === "POST" && p === "/v1/pick") {
        const r = await body<PickRequest>(req);
        if (!r || !Number.isSafeInteger(r.chainId) || typeof r.handId !== "string" || !DECIMAL.test(r.handId)) return bad(req);
        return await ok(judge, req, await pick(judge, r));
      }
      if (req.method === "POST" && p === "/v1/precheck") return await precheck(judge, req);
      let m = /^\/v1\/hands\/([0-9]{1,12})\/([0-9]{1,78})(\/cards)?$/.exec(p);
      if (m && req.method === "GET") {
        const chainId = Number(m[1]);
        const handId = BigInt(m[2]);
        return m[3] ? await cards(judge, req, chainId, handId) : await hand(judge, req, chainId, handId);
      }
      m = /^\/v1\/held\/(0x[0-9a-fA-F]{64})$/.exec(p);
      if (m && req.method === "GET") {
        const held = judge.held.get(m[1].toLowerCase());
        return held ? json(req, 200, held) : notFound(req);
      }
      m = /^\/v1\/award\/([0-9]{1,12})\/([0-9]{1,78})$/.exec(p);
      if (m && req.method === "POST") return await ok(judge, req, await award(judge, Number(m[1]), BigInt(m[2])));
      return notFound(req);
    } catch (error) {
      log("E_HTTP", { kind: errorCode(error) });
      return json(req, 500, { error: "internal" });
    }
  };
}

export function serve(judge: Judge, port: number) {
  return Bun.serve({ port, hostname: "0.0.0.0", fetch: route(judge), maxRequestBodySize: MAX_BODY });
}
