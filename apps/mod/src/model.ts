// The model behind the checks (READER §7.5, §7.7): Phala ACI (OpenAI-compatible, the compose's
// MODEL_ID in a GPU TEE, a signed receipt per answer), Venice E2EE as a fallback. The only network code of the mod core.
// Keys come from the caller; nothing here reads or writes a key file.
import type { Hex } from "viem";
import { COLLATERAL_SOURCES } from "@ahand/sdk";
import type { Card, CardMode, HiddenFields, Rule } from "./api.ts";
import { makeCard } from "./cards.ts";
import { checkFields, GuessLedger, type CompiledSlot } from "./fields.ts";
import { assertCardSafe } from "./leak.ts";
import { isJunk } from "./sieve.ts";
import { buildMessages, codeFacts, observationSchema, parseObservation, redact, type ChatMessage, type Observation } from "./observe.ts";
import type { PublicRule } from "./api.ts";
import { checkIds, compileSlots, publicOf } from "./rule.ts";
import { decide, needsModel, shapeOf, type CardShape, type DecideInput, type Decision } from "./verdict.ts";

/**
 * A model the mod can call: its id at the gateway, its prices per token, whether it takes `seed`,
 * and the `reasoning_effort` it is sent for an observation or a suggestion (`observe`) and for the
 * probe gate (`gate`); a model without `effort` is never sent one. What a model takes is the
 * gateway's catalogue (`supported_parameters` of GET /v1/models): a parameter it does not list is
 * left out. `free`: the stand-in model (stub.ts), whose calls cost nothing and spend no budget.
 */
export type ModelSpec = {
  id: string;
  usdPerIn: number;
  usdPerOut: number;
  seed: boolean;
  effort?: { observe: string; gate: string };
  free?: true;
};

/**
 * Prices per token and parameters from the Phala and Venice catalogues (read 6 Dec 2026). Gemma 4
 * takes `seed` and a strict json_schema but no `reasoning_effort`, nor does GLM 5.3 Flash.
 */
export const MODELS = {
  gptOss120b: { id: "openai/gpt-oss-120b", usdPerIn: 0.15e-6, usdPerOut: 0.6e-6, seed: true, effort: { observe: "low", gate: "medium" } },
  gemma4_31b: { id: "google/gemma-4-31b-it", usdPerIn: 0.15e-6, usdPerOut: 0.46e-6, seed: true },
  qwen4_35b: { id: "qwen/qwen4-35b-a3b", usdPerIn: 0.06e-6, usdPerOut: 0.36e-6, seed: true, effort: { observe: "low", gate: "medium" } },
  glm53Flash: { id: "z-ai/glm-5.3-flash", usdPerIn: 0.15e-6, usdPerOut: 0.5e-6, seed: true },
  veniceGlmE2ee: { id: "e2ee-glm-5-3-flash", usdPerIn: 0.16e-6, usdPerOut: 0.54e-6, seed: false },
  stub: { id: "stub", usdPerIn: 0, usdPerOut: 0, seed: true, free: true },
} as const satisfies Record<string, ModelSpec>;

/** The models MODEL_ID may name with MODEL=aci, by their id at the gateway; the first is the default. */
export const ACI_MODELS: readonly ModelSpec[] = [MODELS.gemma4_31b, MODELS.gptOss120b, MODELS.qwen4_35b];

/** The known model whose gateway id is `id`, or undefined: the mod never calls a model it has no spec for. */
export function modelById(id: string): ModelSpec | undefined {
  return ACI_MODELS.find((m) => m.id === id);
}

/** The extra body keys of a call: the model's reasoning effort for that kind of call, when it takes one. */
export function effortOf(model: ModelSpec, kind: keyof NonNullable<ModelSpec["effort"]>): Record<string, unknown> {
  return model.effort && !model.free ? { reasoning_effort: model.effort[kind] } : {};
}

export const PHALA_ACI_URL = "https://inference.phala.com/v1";
export const VENICE_URL = "https://api.venice.ai/api/v1";

/** The name of the strict schema a call answers in: an observation of one answer, the probe gate of a rule, or suggested checks. */
export type CallKind = "observation" | "gate" | "suggest";

export type ChatBody = {
  model: string;
  messages: ChatMessage[];
  temperature: 0;
  seed?: number;
  max_tokens: number;
  response_format: { type: "json_schema"; json_schema: { name: CallKind; strict: true; schema: unknown } };
  [extra: string]: unknown;
};
export type ChatResult = { content: string; inTokens: number; outTokens: number; receipt?: string };

/** One chat completion. Errors are codes only (the logger prints codes, never text). */
export interface Transport {
  readonly name: string;
  chat(body: ChatBody): Promise<ChatResult>;
}

export class ModelError extends Error {
  constructor(readonly code: "E_MODEL_HTTP" | "E_ACI_RECEIPT" | "E_MODEL_OUTPUT" | "E_MODEL_BUDGET" | "E_VENICE_ATTEST" | "E_VENICE_DEPS") {
    super(code);
  }
}

/**
 * An OpenAI-compatible transport. For Phala ACI pass the pinned `fetch` of `connectAci` (from
 * `@phala/aci-verifier`) and its `verifyReceipt`: with `requireReceipt` an answer without a verified
 * receipt raises E_ACI_RECEIPT, and no verdict is made from it. `verifyReceipt` gets the model the
 * call asked for, which the receipt must name.
 */
export function openAiTransport(o: {
  name: string;
  baseURL: string;
  apiKey: string;
  fetch?: (input: string, init: RequestInit) => Promise<Response>;
  requireReceipt?: boolean;
  verifyReceipt?: (id: string, model: string) => Promise<boolean>;
  receiptHeader?: string;
}): Transport {
  const f = o.fetch ?? ((i: string, init: RequestInit) => fetch(i, init));
  return {
    name: o.name,
    async chat(body) {
      const r = await f(`${o.baseURL}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${o.apiKey}` },
        body: JSON.stringify(body),
      });
      if (!r.ok) throw Object.assign(new ModelError("E_MODEL_HTTP"), { status: r.status });
      const receipt = r.headers.get(o.receiptHeader ?? "x-receipt-id") ?? undefined;
      const j = (await r.json()) as { choices?: { message?: { content?: string } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
      if (o.requireReceipt) {
        if (!receipt) throw new ModelError("E_ACI_RECEIPT");
        if (o.verifyReceipt && !(await o.verifyReceipt(receipt, body.model).catch(() => false))) throw new ModelError("E_ACI_RECEIPT");
      }
      return {
        content: j.choices?.[0]?.message?.content ?? "",
        inTokens: j.usage?.prompt_tokens ?? 0,
        outTokens: j.usage?.completion_tokens ?? 0,
        ...(receipt ? { receipt } : {}),
      };
    },
  };
}

// --------------------------------------------------------------------------------- Venice E2EE

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const unhex = (h: string) => new Uint8Array(Buffer.from(h, "hex"));

type Secp = {
  getSharedSecret(priv: Uint8Array, pub: Uint8Array, compressed: boolean): Uint8Array;
  getPublicKey(priv: Uint8Array, compressed: boolean): Uint8Array;
  utils: { randomPrivateKey?(): Uint8Array; randomSecretKey?(): Uint8Array };
};

async function secp(): Promise<Secp> {
  try {
    const m = (await import("@noble/curves/secp256k1" as string)) as { secp256k1: Secp };
    return m.secp256k1;
  } catch {
    throw new ModelError("E_VENICE_DEPS");
  }
}

async function aesKey(shared: Uint8Array): Promise<CryptoKey> {
  const ikm = await crypto.subtle.importKey("raw", shared.slice(1, 33), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: new TextEncoder().encode("ecdsa_encryption") },
    ikm,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/**
 * Venice end-to-end encryption: every message is encrypted to the model's attested key, the streamed
 * reply is encrypted to a fresh client key. `verifyAttestation` must check the TDX quote binds the
 * signing key and our nonce (with @phala/dcap-qvl); without it the transport refuses.
 */
export function veniceE2eeTransport(o: {
  apiKey: string;
  model: string;
  verifyAttestation: (att: { intel_quote: string; signing_address: string; signing_key: string }, nonce: string) => Promise<boolean>;
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
}): Transport {
  const f = o.fetch ?? ((i: string, init?: RequestInit) => fetch(i, init));
  return {
    name: "venice-e2ee",
    async chat(body) {
      const s = await secp();
      const rand = () => (s.utils.randomSecretKey ?? s.utils.randomPrivateKey)!.call(s.utils);
      const nonce = hex(crypto.getRandomValues(new Uint8Array(32)));
      const att = (await (await f(`${VENICE_URL}/tee/attestation?model=${encodeURIComponent(o.model)}&nonce=${nonce}`)).json()) as {
        intel_quote: string;
        signing_address: string;
        signing_key?: string;
        signing_public_key?: string;
      };
      let pub = att.signing_key ?? att.signing_public_key ?? "";
      if (pub.length === 128) pub = "04" + pub;
      if (!(await o.verifyAttestation({ ...att, signing_key: pub }, nonce).catch(() => false))) throw new ModelError("E_VENICE_ATTEST");
      const enc = async (plain: string) => {
        const eph = rand();
        const k = await aesKey(s.getSharedSecret(eph, unhex(pub), false));
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, k, new TextEncoder().encode(plain)));
        return hex(new Uint8Array([...s.getPublicKey(eph, false), ...iv, ...ct]));
      };
      const me = rand();
      const dec = async (h: string) => {
        const b = unhex(h);
        const k = await aesKey(s.getSharedSecret(me, b.slice(0, 65), false));
        return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: b.slice(65, 77) }, k, b.slice(77)));
      };
      const { response_format: _rf, seed: _seed, ...rest } = body;
      const messages = await Promise.all(body.messages.map(async (m) => ({ role: m.role, content: await enc(m.content) })));
      const r = await f(`${VENICE_URL}/chat/completions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${o.apiKey}`,
          "X-Venice-TEE-Client-Pub-Key": hex(s.getPublicKey(me, false)),
          "X-Venice-TEE-Model-Pub-Key": pub,
          "X-Venice-TEE-Signing-Algo": "ecdsa",
        },
        body: JSON.stringify({ ...rest, model: o.model, stream: true, stream_options: { include_usage: true }, messages }),
      });
      if (!r.ok) throw Object.assign(new ModelError("E_MODEL_HTTP"), { status: r.status });
      let content = "";
      let inTokens = 0;
      let outTokens = 0;
      for (const line of (await r.text()).split("\n")) {
        if (!line.startsWith("data: ") || line.includes("[DONE]")) continue;
        const j = JSON.parse(line.slice(6)) as { choices?: { delta?: { content?: string } }[]; usage?: { prompt_tokens: number; completion_tokens: number } };
        if (j.usage) [inTokens, outTokens] = [j.usage.prompt_tokens, j.usage.completion_tokens];
        const c = j.choices?.[0]?.delta?.content;
        if (c) content += await dec(c);
      }
      return { content, inTokens, outTokens, receipt: r.headers.get("x-venice-request-id") ?? undefined };
    },
  };
}

// --------------------------------------------------------------------------------- budget (S9)

export const CALL_RESERVE_USD = 0.002;

/**
 * The least model budget a Hand gets, whatever its reward: at 5% alone a $1 Hand had $0.05, about
 * eight answers at three reads, two an hour. The day's cap still holds over every Hand.
 */
export const HAND_FLOOR_USD = 0.25;

/** The mod-wide daily cap on model spend: $3 until the freeze (W3), $1 after (READER A9, S9). */
export const DAILY_CAP_USD = { beforeFreeze: 3, afterFreeze: 1 } as const;

/**
 * Model spend: per Hand 5% of the reward, at least HAND_FLOOR_USD and at most $1, at most a quarter
 * of that per hour, and one daily
 * cap for the whole mod ($3 before W3, $1 after). Past any limit the Hand runs code-only.
 * Time is Base block time in seconds, passed in by the service. With `freezeAt` the cap drops to
 * $1 by itself from that time on, so the frozen image needs no redeploy for it.
 */
export class Budget {
  private hand = new Map<string, { total: number; hour: number; hourStart: number }>();
  private day = { total: 0, start: 0 };
  private dailyCapUsd: number;
  private freezeAt: number | undefined;
  constructor(o: number | { dailyCapUsd?: number; freezeAt?: number } = {}) {
    const x = typeof o === "number" ? { dailyCapUsd: o } : o;
    this.dailyCapUsd = x.dailyCapUsd ?? DAILY_CAP_USD.beforeFreeze;
    this.freezeAt = x.freezeAt;
  }

  /**
   * From the service's config (env or compose literals): MOD_DAILY_CAP_USD overrides the cap,
   * MOD_FREEZE_AT (unix seconds) is when it drops to $1. Bad values are ignored, never raise it.
   */
  static fromConfig(env: Readonly<Record<string, string | undefined>>): Budget {
    const cap = Number(env.MOD_DAILY_CAP_USD);
    const at = Number(env.MOD_FREEZE_AT);
    return new Budget({
      dailyCapUsd: Number.isFinite(cap) && cap >= 0 && cap <= DAILY_CAP_USD.beforeFreeze ? cap : DAILY_CAP_USD.beforeFreeze,
      ...(Number.isSafeInteger(at) && at > 0 ? { freezeAt: at } : {}),
    });
  }

  setDailyCap(usd: number): void {
    this.dailyCapUsd = usd;
  }

  /** The daily cap in force at `now`. */
  capAt(now: number): number {
    return this.freezeAt !== undefined && now >= this.freezeAt ? Math.min(this.dailyCapUsd, DAILY_CAP_USD.afterFreeze) : this.dailyCapUsd;
  }

  /** A Hand's model budget: 5% of its reward, at least HAND_FLOOR_USD (about forty answers of three reads, ten an hour), at most $1. */
  static handLimit(rewardUsd: number): number {
    return Math.min(1, Math.max(HAND_FLOOR_USD, 0.05 * rewardUsd));
  }

  /** Whether the day's cap has room for `usd` more, whatever the Hand. */
  canSpendDay(now: number, usd = CALL_RESERVE_USD): boolean {
    if (now - this.day.start >= 86_400) this.day = { total: 0, start: now };
    return this.day.total + usd <= this.capAt(now);
  }

  /** Spent today outside any Hand: the probe gate of a rule. */
  spendDay(usd: number, now: number): void {
    if (now - this.day.start >= 86_400) this.day = { total: 0, start: now };
    this.day.total += usd;
  }

  canSpend(handId: string, rewardUsd: number, now: number, usd = CALL_RESERVE_USD): boolean {
    if (now - this.day.start >= 86_400) this.day = { total: 0, start: now };
    const h = this.hand.get(handId);
    const lim = Budget.handLimit(rewardUsd);
    const hour = h && now - h.hourStart < 3600 ? h.hour : 0;
    return this.day.total + usd <= this.capAt(now) && (h?.total ?? 0) + usd <= lim && hour + usd <= lim / 4;
  }

  spend(handId: string, usd: number, now: number): void {
    const h = this.hand.get(handId) ?? { total: 0, hour: 0, hourStart: now };
    if (now - h.hourStart >= 3600) [h.hour, h.hourStart] = [0, now];
    h.total += usd;
    h.hour += usd;
    this.hand.set(handId, h);
    this.day.total += usd;
  }
}

// --------------------------------------------------------------------------------- one answer

/**
 * Every answer the model reads is read this many times, with seeds one apart, and each check is
 * taken by its majority: in live trials an injected fake boundary or fake JSON won one seed in
 * three and never a majority.
 */
export const OBSERVATIONS = 3;

/**
 * One call to the model in one strict schema, counted: what the provider reported at its prices
 * (`usd`), and what the budget counts (`charge`), each call at least CALL_RESERVE_USD, so a gateway
 * that says "0 tokens", or fails after taking the request, still runs the budget down.
 */
export async function callModel<T>(o: {
  transport: Transport;
  model: ModelSpec;
  kind: CallKind;
  messages: ChatMessage[];
  schema: unknown;
  parse: (content: string) => T | null;
  seed: number;
  maxTokens?: number;
  extra?: Record<string, unknown>;
}): Promise<{ value: T | ModelError["code"]; usd: number; charge: number; receipt?: string }> {
  let r: ChatResult;
  try {
    r = await o.transport.chat({
      model: o.model.id,
      messages: o.messages,
      temperature: 0,
      ...(o.model.seed ? { seed: o.seed } : {}),
      max_tokens: o.maxTokens ?? 4000,
      response_format: { type: "json_schema", json_schema: { name: o.kind, strict: true, schema: o.schema } },
      ...o.extra,
    });
  } catch (e) {
    return { value: e instanceof ModelError ? e.code : "E_MODEL_HTTP", usd: 0, charge: o.model.free ? 0 : CALL_RESERVE_USD };
  }
  const usd = r.inTokens * o.model.usdPerIn + r.outTokens * o.model.usdPerOut;
  const charge = o.model.free ? 0 : Math.max(usd, CALL_RESERVE_USD);
  return { value: o.parse(r.content) ?? "E_MODEL_OUTPUT", usd, charge, ...(r.receipt ? { receipt: r.receipt } : {}) };
}

export type ModelRun = {
  decision: Decision;
  observations: Observation[];
  receipts: string[];
  /** What the provider reported, at its prices. */
  usd: number;
  /** What the budget counts: each call at least CALL_RESERVE_USD, more when the provider reported more. */
  charge: number;
  calls: number;
  error?: ModelError["code"];
};

/**
 * Ask the model about one answer whose hidden facts code found right, and decide. The text is
 * redacted here, so no caller can hand the model a hidden value. The answer is read OBSERVATIONS
 * times at once, seeds `seed`, `seed + 1`, …, and every decision is taken over all of them: each
 * check by its majority (else unclear), who speaks by its majority (else no claim), instructions to
 * the judge on any one read. Any call that fails leaves "can't verify", whatever the others said.
 * `allow` is asked once, for the whole batch: the budget must have room for every call of it.
 */
export async function checkWithModel(o: {
  transport: Transport;
  model: ModelSpec;
  rule: PublicRule;
  slots: readonly CompiledSlot[];
  text: string;
  input: Omit<DecideInput, "observations" | "modelFailed">;
  seed?: number;
  observations?: number;
  maxTokens?: number;
  extra?: Record<string, unknown>;
  /** Called once before the batch; false stops it (budget). */
  allow?: () => boolean;
}): Promise<ModelRun> {
  const ids = checkIds(o.rule);
  const messages = buildMessages(o.rule, redact(o.text, o.slots));
  const schema = observationSchema(ids);
  const n = o.observations ?? OBSERVATIONS;
  const seed = o.seed ?? 7;
  const fail = (error: ModelError["code"], r: Omit<ModelRun, "decision" | "error">): ModelRun => ({ decision: decide({ ...o.input, observations: null, modelFailed: true }), ...r, error });
  if (o.allow && !o.allow()) return fail("E_MODEL_BUDGET", { observations: [], receipts: [], usd: 0, charge: 0, calls: 0 });
  const results = await Promise.all(
    Array.from({ length: n }, (_, i) =>
      callModel({
        transport: o.transport,
        model: o.model,
        kind: "observation",
        messages,
        schema,
        parse: (content) => parseObservation(content, ids),
        seed: seed + i,
        ...(o.maxTokens !== undefined ? { maxTokens: o.maxTokens } : {}),
        ...(o.extra ? { extra: o.extra } : {}),
      }),
    ),
  );
  const observations = results.map((r) => r.value).filter((v): v is Observation => typeof v !== "string");
  const run = {
    observations,
    receipts: results.flatMap((r) => (r.receipt ? [r.receipt] : [])),
    usd: results.reduce((a, r) => a + r.usd, 0),
    charge: results.reduce((a, r) => a + r.charge, 0),
    calls: n,
  };
  const failed = results.find((r) => typeof r.value === "string");
  if (failed) return fail(failed.value as ModelError["code"], run);
  return { decision: decide({ ...o.input, observations }), ...run };
}

// --------------------------------------------------------------------------------- Phala ACI

/**
 * The Phala ACI transport with TLS pinned to the attested key and every receipt verified
 * (`@phala/aci-verifier`). `unpinned` is for a local smoke run only: plain
 * TLS, the receipt id is kept but not verified. The gateway's quote is verified with its collateral
 * from Phala's PCCS, and from Intel's PCS when that fails (`COLLATERAL_SOURCES`, as the helper's
 * check does): Phala's PCCS timed out or reset the connection on several starts in a row.
 */
export async function aciTransport(apiKey: string, o: { unpinned?: boolean; baseURL?: string } = {}): Promise<Transport & { close(): Promise<void> }> {
  const baseURL = o.baseURL ?? PHALA_ACI_URL;
  if (o.unpinned) return { ...openAiTransport({ name: "phala-aci-unpinned", baseURL, apiKey }), close: async () => {} };
  // a literal import, so `bun build` puts the verifier into the image's single file
  const { connectAci } = await import("@phala/aci-verifier/bun");
  let conn: Awaited<ReturnType<typeof connectAci>> | undefined;
  let failed: unknown;
  for (const pccsUrl of COLLATERAL_SOURCES) {
    try {
      conn = await connectAci({ baseURL: new URL(baseURL).origin, timeoutMs: 20_000, pccsUrl });
      break;
    } catch (error) {
      failed = error;
    }
  }
  if (!conn) throw failed;
  const c = conn;
  const t = openAiTransport({
    name: "phala-aci",
    baseURL,
    apiKey,
    fetch: (i, init) => c.fetch(i, init),
    requireReceipt: true,
    verifyReceipt: async (id, model) => {
      const a = await c.verifyReceipt(id);
      return a.transcript.verdict.verified === true && receiptNames(a.receipt, model);
    },
  });
  return { ...t, close: () => c.close() };
}

/**
 * Whether a receipt the verifier passed names the model the call asked for: its own `model`, and
 * the `model_id` of its verified upstream when it gives one, which an upstream may write without
 * the vendor's part (Tinfoil's "gpt-oss-120b" for "openai/gpt-oss-120b"; Phala's own GPUs write
 * "google/gemma-4-31b-it" whole). The verifier checks the gateway's signature, the request's and
 * the response's hashes and that a verified upstream session served the call, but not which model
 * that session runs: the gateway (Phala's, attested) routes by the request's model, and Gemma 4 has
 * three upstreams (Phala, Chutes, Tinfoil), so the mod reads the model off the signed receipt too.
 */
export function receiptNames(receipt: unknown, model: string): boolean {
  if (receipt === null || typeof receipt !== "object") return false;
  const r = receipt as { model?: unknown; event_log?: unknown };
  if (r.model !== model) return false;
  const events = Array.isArray(r.event_log) ? (r.event_log as { type?: unknown; result?: unknown; model_id?: unknown }[]) : [];
  const named = (id: unknown) => id === undefined || id === model || (typeof id === "string" && id !== "" && model.endsWith(`/${id}`));
  return events.filter((e) => e?.type === "upstream.verified" && e.result === "verified").every((e) => named(e.model_id));
}

// --------------------------------------------------------------------------------- one Hand

/**
 * One guarded Hand's judging state in RAM: the compiled slots, the wrong-guess ledger, and the model.
 * The service calls `checkAnswer` after Held, in arrival order. `transport` null = code only: every
 * answer with the facts right is a "can't verify" (MODEL=stub is the stand-in model, stub.ts).
 */
export class HandMod {
  readonly slots: CompiledSlot[];
  readonly publicRule: PublicRule;
  readonly shape: CardShape;
  readonly ledger: GuessLedger;
  /** The model's receipt id per answer it checked, by lower-case giveHash: kept off the card, handed out with the reveal. */
  private readonly receipts = new Map<string, string>();
  constructor(
    readonly o: {
      rule: Rule;
      handId: string;
      /** The reward in USD (USDC units / 1e6): sets the model budget. */
      rewardUsd: number;
      budget: Budget;
      transport: Transport | null;
      model?: ModelSpec;
      /** Base block time, seconds. */
      now: () => number;
      seed?: number;
      /** Whether the rule seeks a person, as its acceptance recorded (gate.ts); without it, the raiser's mark alone. */
      seeksPerson?: boolean;
    },
  ) {
    this.slots = compileSlots(o.rule);
    this.publicRule = publicOf(o.rule);
    this.shape = shapeOf(this.publicRule, o.seeksPerson);
    this.ledger = new GuessLedger(this.slots);
  }

  get mode(): CardMode {
    return this.o.transport ? "model" : "code-only";
  }

  /** The model's receipt id for the answer `giveHash`, if the model checked it. */
  receiptOf(giveHash: string): string | undefined {
    return this.receipts.get(giveHash.toLowerCase());
  }

  /** Wrong answers so far, all slots (CardsPlain.wrongGuesses). */
  get wrongGuesses(): number {
    return this.ledger.wrongGuesses;
  }

  /** A revision replaced the answer `giveHash`: its wrong guess, if it was one, no longer counts (revise.ts). */
  forget(giveHash: string): boolean {
    return this.ledger.forget(giveHash.toLowerCase());
  }

  /**
   * S7 fields, S8 junk, S9 budget, S10 redaction and the model, the verdict, the card and its L4
   * check. `committed` is the S5 result (default true: the service drops a failed S5 before Held).
   * Throws E_CARD_LEAK if the card fails the self-check: issue nothing.
   */
  async checkAnswer(a: { text: string; fields: HiddenFields; giveHash: Hex; hops: number; seq: number; copies: number; committed?: boolean }): Promise<Card | { drop: "junk" }> {
    const fields = checkFields(this.slots, a.fields);
    const wrongGuessesBefore = this.ledger.record(fields, a.fields, a.giveHash.toLowerCase());
    if (isJunk(a.text, a.fields as Record<string, string>)) return { drop: "junk" };
    const code = codeFacts(a.text, a.fields);
    const input = { committed: a.committed ?? true, fields: fields.outcome, code, shape: this.shape };
    let decision = decide({ ...input, observations: null });
    const { budget, handId, rewardUsd, now, transport } = this.o;
    const model: ModelSpec = this.o.model ?? MODELS.gptOss120b;
    // the stand-in model costs nothing: no budget stands in its way
    // room for every call of the batch, before the first
    const allow = () => model.free === true || budget.canSpend(handId, rewardUsd, now(), OBSERVATIONS * CALL_RESERVE_USD);
    if (transport && needsModel(input) && allow()) {
      const r = await checkWithModel({
        transport,
        model,
        rule: this.publicRule,
        slots: this.slots,
        text: a.text,
        input,
        ...(this.o.seed !== undefined ? { seed: this.o.seed } : {}),
        extra: effortOf(model, "observe"),
        allow,
      });
      budget.spend(handId, r.charge, now());
      decision = r.decision;
      const receipt = r.receipts.at(-1);
      if (receipt && /^[A-Za-z0-9_-]{1,80}$/.test(receipt)) this.receipts.set(a.giveHash.toLowerCase(), receipt);
    }
    const card = makeCard({
      giveHash: a.giveHash,
      decision,
      hops: a.hops,
      copies: a.copies,
      wrongGuessesBefore,
      order: a.seq,
    });
    assertCardSafe(card, { text: a.text, fields: a.fields }, this.shape);
    return card;
  }
}
