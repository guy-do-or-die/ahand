// POST /v1/suggest: the checks the mod suggests for a question before the raise, one model call. It
// is unauthenticated, so each client is limited, and the calls have their own daily budget, a tenth
// of the mod's cap, apart from the answers' budget. The raiser may take, change or drop each check;
// the rule they raise with still goes through the code checks and the probe gate.
import { randomBytes } from "node:crypto";
import type { SuggestError } from "./api.ts";
import { CALL_RESERVE_USD, callModel, type Budget, type ModelSpec, type Transport } from "./model.ts";
import { exactKeys, jsonOf, type ChatMessage } from "./observe.ts";
import { askerTextHasInstructions, MAX_CHECK_CHARS, MAX_CHECKS, MAX_QUESTION_BYTES, ruleTextHasInstructions } from "./rule.ts";
import { canon } from "./sieve.ts";

/**
 * The first part was tested live; the paragraph on the forms of a good answer comes from live trials
 * on eleven kinds of request, where checks that took one form of a good answer for the only one
 * refused most honest answers (a change since the request, an alternative, a caveat, an answer in
 * another language). The part on negative and pinning checks comes from a held-out set, where over a
 * third of the checks kept were "does not …", which a vague answer meets, and answers about another
 * district, day or model met every check.
 */
export const SUGGEST_PROMPT =
  'You help a person who asked strangers for help write the checks an arbiter will run on each answer before the person pays for it. The person sees only the results of the checks, never the answer, until they pay. Write 3 to 5 checks. Each check is one short sentence that an answer either meets or does not, about whether the answer is useful for THIS request: specific, actionable, matching the stated constraints. When the request allows alternatives (buy OR rent), write one check that accepts either. Never a check whose result would reveal the content of the answer (no check naming a shop, street, price or person that the request does not name). Write each check as something a good answer does, not something it avoids: a vague answer meets every "does not" check. At least one check must pin the key specifics the request names (the exact place, the date or time, the model or part number, the person or thing), so that an answer about another district, day, model or person fails it. At most one check may be negative, and only when the request itself forbids something: it forbids only that, in the request\'s own terms. Reply as JSON {"checks":[...]}. A good answer can take different forms: \'that\'s me\', a pointer to someone who knows, steps to follow, a dated first-hand report, an object the writer holds or has seen, or the requested text itself. Check against the constraints the request states. Accept answers in any language and answers that report a change since the time the request describes.';

export const MIN_SUGGESTED = 3;

/** The messages for one suggestion: the request between boundary lines. */
export function suggestMessages(question: string, boundary = randomBytes(8).toString("hex")): ChatMessage[] {
  return [
    { role: "system", content: SUGGEST_PROMPT },
    { role: "user", content: [`----- request ${boundary} begins -----`, question.split(boundary).join(""), `----- request ${boundary} ends -----`].join("\n") },
  ];
}

/**
 * No maxLength on an item: under a strict schema the model cut a longer check off mid-word. A check
 * over 160 characters is dropped by `parseSuggestion` instead.
 */
export function suggestSchema() {
  return {
    type: "object",
    additionalProperties: false,
    required: ["checks"],
    properties: { checks: { type: "array", minItems: MIN_SUGGESTED, maxItems: MAX_CHECKS, items: { type: "string" } } },
  } as const;
}

/**
 * The model's reply as checks a rule can take: each trimmed to one line, at most 160 characters, none
 * the instruction detector flags, no two alike, at most five. Fewer than three left: null.
 */
export function parseSuggestion(content: string): string[] | null {
  const x = jsonOf(content);
  if (!exactKeys(x, ["checks"]) || !Array.isArray(x.checks)) return null;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of x.checks) {
    if (typeof item !== "string") return null;
    const text = item.replace(/\s+/g, " ").trim();
    if (text === "" || [...text].length > MAX_CHECK_CHARS || ruleTextHasInstructions(text) || seen.has(canon(text))) continue;
    seen.add(canon(text));
    out.push(text);
  }
  return out.length >= MIN_SUGGESTED ? out.slice(0, MAX_CHECKS) : null;
}

/**
 * The limits of POST /v1/suggest: at most `perClient` calls a client in `windowSec`, and a daily
 * budget of a tenth of the mod's cap, counted at least CALL_RESERVE_USD a call. Times are the host's
 * seconds: whoever moves that clock is the operator, who pays for the calls. At most `maxClients`
 * clients are remembered; the oldest go first.
 */
export class SuggestLimits {
  private readonly clients = new Map<string, number[]>();
  private day = { total: 0, start: 0 };
  readonly perClient: number;
  readonly windowSec: number;
  readonly maxClients: number;
  constructor(
    private readonly budget: Pick<Budget, "capAt">,
    o: { perClient?: number; windowSec?: number; maxClients?: number } = {},
  ) {
    this.perClient = o.perClient ?? 6;
    this.windowSec = o.windowSec ?? 600;
    this.maxClients = o.maxClients ?? 10_000;
  }

  /** The day's budget for suggestions: a tenth of the mod's cap at `now`. */
  dailyUsd(now: number): number {
    return this.budget.capAt(now) / 10;
  }

  /**
   * Counts one request for `client` if it may go: "rate-limited" past the client's limit, "budget"
   * when the day's budget has no room for `calls` model calls (the gate makes three).
   */
  take(client: string, now: number, calls = 1): "ok" | "rate-limited" | "budget" {
    if (now - this.day.start >= 86_400) this.day = { total: 0, start: now };
    const recent = (this.clients.get(client) ?? []).filter((t) => now - t < this.windowSec);
    if (recent.length >= this.perClient) {
      this.clients.set(client, recent);
      return "rate-limited";
    }
    if (this.day.total + calls * CALL_RESERVE_USD > this.dailyUsd(now)) return "budget";
    this.clients.delete(client);
    this.clients.set(client, [...recent, now]);
    while (this.clients.size > this.maxClients) this.clients.delete(this.clients.keys().next().value!);
    return "ok";
  }

  spend(usd: number, now: number): void {
    if (now - this.day.start >= 86_400) this.day = { total: 0, start: now };
    this.day.total += Math.max(usd, CALL_RESERVE_USD);
  }

  /** How many clients are remembered (tests). */
  get size(): number {
    return this.clients.size;
  }
}

export type Suggested = { ok: true; checks: string[] } | { ok: false; error: SuggestError };

/** One suggestion for `question` from `client`, within the limits. */
export async function suggestChecks(o: {
  question: unknown;
  client: string;
  now: number;
  transport: Transport | null;
  model: ModelSpec;
  limits: SuggestLimits;
  extra?: Record<string, unknown>;
}): Promise<Suggested> {
  const q = o.question;
  if (typeof q !== "string" || q.trim() === "" || new TextEncoder().encode(q).length > MAX_QUESTION_BYTES) return { ok: false, error: "bad-request" };
  if (!o.transport) return { ok: false, error: "no-model" };
  if (askerTextHasInstructions(q)) return { ok: false, error: "instruction" };
  const may = o.limits.take(o.client, o.now);
  if (may !== "ok") return { ok: false, error: may };
  const r = await callModel({
    transport: o.transport,
    model: o.model,
    kind: "suggest",
    messages: suggestMessages(q.trim()),
    schema: suggestSchema(),
    parse: parseSuggestion,
    seed: 7,
    maxTokens: 2000,
    ...(o.extra ? { extra: o.extra } : {}),
  });
  o.limits.spend(r.charge, o.now);
  return typeof r.value === "string" ? { ok: false, error: "model" } : { ok: true, checks: r.value };
}
