import { newChatKey, sealTo } from "@ahand/deliver";
import {
  aHandGuardAbi,
  aHandGuardFactoryAbi,
  answerSalt,
  approveCall,
  describeGuarded,
  domain,
  encodeGuardedLive,
  expiryAfter,
  keyOfSeed,
  newSeed,
  openSigned,
  packAttachments,
  readHand,
  ruleHashOf,
  toAddress,
  toText,
  type Call,
  type GateBody,
  type LinkOptions,
  type QuoteCheck,
  type RulesError,
  type Statement,
  type SuggestBody,
} from "@ahand/sdk";
import { encodeFunctionData, erc20Abi, isAddressEqual, isHex, type Abi, type Address, type Hex, type PublicClient } from "viem";
import { privateKeyToAddress } from "viem/accounts";

import type { SendResult, StepInfo } from "../../wallet";
import { raisedIn } from "./link";
import { buildRule, MAX_QUESTION_BYTES, publicOf, type GuardedRule, type ModForm, type RuleForm, type RuleItem } from "./rule";

/**
 * Raising a hand with a mod from /raise (its Mod piece on), in the order tools/guard.ts raises one
 * off a stand:
 *
 *   1. the mod's keys from its /v1/info, signed by its own K, at the endpoint the build pins, and
 *      its quote (the helper's line 3, `checkQuote` with the pinned records): a mod that names
 *      another J_id than the pinned one, whose quote does not pass (operator mode only on a stand),
 *      or whose quote names other keys than its /v1/info is refused, and nothing is sent to it;
 *   2. the rule and the hand's description (the title and details, the mod's K and inbox N, the
 *      raiser's reveal key R, the rule's hash and its public part), built here;
 *   3. the gate (POST /v1/gate) on the public rule exactly as it will stand in `rule.public`: a
 *      check whose result would say what an answer holds, or a hidden fact the raiser cannot know,
 *      is refused with its item and a reason, before any money moves. A rule it takes comes with
 *      its reading of whether the request seeks a person (true whenever the raiser marked it),
 *      kept for the raiser's screen;
 *   4. one send through the app's wallet flow: the raiser's guard clone made if it has no code yet
 *      (`factory.create`), the reward approved to the clone when its allowance is short, and the
 *      raise through the clone, at the guard's floors (`guardedTerms`);
 *   5. the rule sealed from R to N and handed to the mod (`POST /v1/rules`), its answer checked
 *      against K. A mod that does not take it leaves the hand up: the screen offers to send it again;
 *   6. the helper link (the live link passed on once to the mod's J_id, which keeps its 1% share)
 *      and the raiser's page: R and the hand's public part after `#`, so the page can show each
 *      check's words and check them against the hand.
 *
 * `suggestChecks` asks the mod for checks (POST /v1/suggest) after the same step 1: the question
 * goes to no mod whose quote did not pass. R and the link's seed are made here at random and live
 * in this tab only: the two links are where they are kept. No React here.
 */

/** The guard's floors (contracts/src/guard/AHandGuard.sol): the helper keeps 80%, each payout 250k gas, a reward of one dollar. */
export const MIN_CLAIM_BPS = 8000;
export const PAYOUT_GAS_K = 250;
/** The guard's MIN_MOD_WINDOW: the expiry stands at least a day after the deadline. */
export const MIN_MOD_WINDOW_SECONDS = 24 * 3600;
/** What this page keeps between the deadline and the expiry: the guard's floor, as tools/guard.ts does. */
export const AWARD_WINDOW_SECONDS = MIN_MOD_WINDOW_SECONDS;
const DAY = 86_400;

/** The least reward the guard takes, one dollar, in the token's smallest units. */
export const minReward = (decimals: number) => 10n ** BigInt(decimals);

/** What the raise screen's pieces hold that the terms are made of. */
export interface Chosen {
  reward: bigint;
  days: number;
  minClaimBps: number;
  payoutGasK: number;
}

/** The terms a guarded raise sends. */
export interface GuardedTerms {
  reward: bigint;
  minClaimBps: number;
  payoutGasK: number;
  /** Answers are taken until then: the guard's `terms.deadline`. */
  deadline: number;
  /** The hand's expiry: the award window after the deadline, within Core's cap. */
  expiry: number;
}

/**
 * The terms from what the pieces hold, at the guard's floors: the helper's least share and each
 * payout's room are raised to them, never lowered; answers are taken for the days chosen and the
 * expiry stands the award window after, both within Core's cap. The reward is as chosen: one under
 * the guard's least is refused by the screen, never raised behind the person's back.
 */
export function guardedTerms(chosen: Chosen, now: number, maxExpiryPeriod: number): GuardedTerms {
  const expiry = expiryAfter(now, chosen.days * DAY + AWARD_WINDOW_SECONDS, maxExpiryPeriod);
  return {
    reward: chosen.reward,
    minClaimBps: Math.max(chosen.minClaimBps, MIN_CLAIM_BPS),
    payoutGasK: Math.max(chosen.payoutGasK, PAYOUT_GAS_K),
    deadline: expiry - AWARD_WINDOW_SECONDS,
    expiry,
  };
}

/** Everything a guarded raise is made of: the request's words, the Mod piece, the terms. */
export interface GuardedForm extends ModForm {
  title: string;
  content: string;
  terms: GuardedTerms;
}

/** The request the mod and the model read: the title, and the details under it. */
export function questionOf(title: string, content: string): string {
  return [title.trim(), content.trim()].filter(Boolean).join("\n\n");
}

export function ruleFormOf(form: GuardedForm): RuleForm {
  return {
    question: questionOf(form.title, form.content),
    checks: form.checks,
    contact: form.contact,
    facts: form.facts,
    autoAward: form.autoAward,
    deadline: form.terms.deadline,
    ...(form.seeksPerson === true ? { seeksPerson: true } : {}),
  };
}

export interface GuardedContext {
  client: PublicClient;
  chainId: number;
  core: Address;
  /** The reward's token: the guard's USDC. */
  token: Address;
  /** What the build pins (configuration `guard.pinned`). */
  factory: Address;
  endpoint: string;
  jId: Address;
  site: string;
  options: LinkOptions;
  /** Line 3 of the helper's check for the mod at `endpoint`: the SDK's `checkQuote` with the records the build pins. */
  quote(endpoint: string): Promise<QuoteCheck>;
  /** A stand (a local chain): its mod runs in operator mode and has no quote. Anywhere else "operator" is refused. */
  stand: boolean;
  fetch?: typeof fetch;
}

/** The mod's keys as /v1/info gives them, its signature checked against its own K. */
export interface ModKeys {
  jId: Address;
  k: Address;
  n: Hex;
}

export type GuardedStep = "mod" | "send" | "rule";

export interface GuardedPorts {
  owner: Address;
  send(calls: readonly Call[], steps: readonly StepInfo[]): Promise<SendResult>;
  onStep(step: GuardedStep): void;
}

/** The rule's letter to the mod, kept so it can be sent again. */
export interface RuleLetter {
  endpoint: string;
  k: Address;
  body: { chainId: number; handId: string; from: Hex; sealed: string };
}

export interface GuardedUp {
  handId: bigint;
  guard: Address;
  /** The live link: what helpers open. */
  live: string;
  /** The raiser's page: the answers and the reveal, R after `#`. */
  raiserPage: string;
  letter: RuleLetter;
  /** The mod took the rule. False: send `letter` again (`sendRule`). */
  ruleTaken: boolean;
  /** Whether the rule seeks a person, as the gate said: the raiser marked it, or the gate read it in the request. */
  seeksPerson: boolean;
}

/**
 * What stopped the raise, as a catalogue id: the mod not answering or not the pinned one, the
 * gate refusing an item (with the item and the mod's reason), the reward not in the account, or
 * the wallet's send not going, with the reason under the lens.
 */
export interface GuardedProblem {
  id:
    | "raise.mod.error.mod"
    | "raise.mod.error.otherMod"
    | "raise.mod.error.busy"
    | "raise.mod.error.refused"
    | "raise.mod.error.reveals"
    | "raise.mod.error.probe"
    | "raise.mod.error.instruction"
    | "raise.mod.error.fewChecks"
    | "raise.mod.error.given"
    | "raise.mod.award.needsFact"
    | "raise.mod.error.short"
    | "raise.mod.error.send"
    | "common.error.refused"
    | "common.error.wrongNetwork";
  /** The rule's item the gate refused: the sentence stands under it. */
  item?: RuleItem;
  /** The gate's own reason, one line in the request's language. */
  reason?: string;
  code?: string;
}

/** A send that did not go, in the screen's words, its reason (or Core's refusal) for the lens. */
export function sendProblem(sent: Extract<SendResult, { ok: false }>): GuardedProblem {
  // Those two sentences say nothing was sent: true only before the first step left.
  if (sent.reason === "rejected" && sent.sent.length === 0) return { id: "common.error.refused" };
  if (sent.reason === "wrong-network" && sent.sent.length === 0) return { id: "common.error.wrongNetwork" };
  return { id: "raise.mod.error.send", code: sent.reason === "refused" ? sent.refusal.name : sent.reason };
}

/** A refusal of the rule (the gate's, or POST /v1/rules') in the screen's words, under its item. */
export function gateProblem(error: RulesError, reason?: string): GuardedProblem {
  const at = /^[a-z-]+:(question|c[1-5]|h[12])$/.exec(error);
  const item = at ? (at[1] as RuleItem) : undefined;
  const said = reason ? { reason } : {};
  if (error.startsWith("check-reveals:")) return { id: "raise.mod.error.reveals", item, ...said, code: error };
  if (error.startsWith("fact-probe:")) return { id: "raise.mod.error.probe", item, ...said, code: error };
  if (error.startsWith("instruction:")) return { id: "raise.mod.error.instruction", item, code: error };
  if (error.startsWith("hidden-in:")) return { id: "raise.mod.error.given", item, code: error };
  if (error === "award-needs-fact") return { id: "raise.mod.award.needsFact", code: error };
  if (error === "few-checks") return { id: "raise.mod.error.fewChecks", code: error };
  if (error === "gate-unavailable") return { id: "raise.mod.error.busy", code: error };
  return { id: "raise.mod.error.refused", code: error };
}

/**
 * The raise, or what stopped it. A stop after the gate took the rule (the send) still says the
 * gate's reading of whether the request seeks a person, for the Mod piece to show.
 */
export type GuardedOutcome = { ok: true; up: GuardedUp } | { ok: false; problem: GuardedProblem; seeksPerson?: boolean };

/** The gate's answer: the rule taken, with its reading of whether the request seeks a person, or the refusal in the screen's words. */
export type GateRead = { ok: true; seeksPerson: boolean } | { ok: false; problem: GuardedProblem };

const post = (body: unknown): RequestInit => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const base = (endpoint: string) => endpoint.replace(/\/+$/, "");
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The mod's /v1/info, signed by the K it names. Throws when the mod does not answer or the body is not its K's. */
export async function modKeys(endpoint: string, fetcher: typeof fetch = fetch): Promise<ModKeys> {
  const answer = await fetcher(`${base(endpoint)}/v1/info`);
  if (!answer.ok) throw new Error(`info: ${answer.status}`);
  const signed = (await answer.json()) as { body?: unknown; sig?: unknown };
  if (typeof signed.body !== "string" || typeof signed.sig !== "string" || !isHex(signed.sig)) throw new Error("info: not a signed body");
  const named = JSON.parse(signed.body) as Partial<ModKeys>;
  if (typeof named.k !== "string" || !isHex(named.k) || typeof named.jId !== "string" || typeof named.n !== "string") throw new Error("info: no keys");
  const body = await openSigned<ModKeys>({ body: signed.body, sig: signed.sig }, named.k as Address);
  if (!body) throw new Error("info: not signed by its K");
  return { jId: body.jId, k: body.k, n: body.n };
}

/**
 * Why the mod's quote does not let anything go to it, or undefined when it does: the quote passes
 * (or, on a stand only, the mod runs in operator mode) and names the very K, N and J_id its signed
 * /v1/info gave, which the hand's terms and the sealed rule will use.
 */
export function quoteRefusal(quote: QuoteCheck, keys: ModKeys, stand: boolean): string | undefined {
  if (quote.state === "fail") return `quote: ${quote.why ?? "fail"}`;
  if (quote.state === "operator" && !stand) return "quote: operator";
  if (!isAddressEqual(quote.k, keys.k) || quote.n.toLowerCase() !== keys.n.toLowerCase() || !isAddressEqual(quote.jId, keys.jId)) return "quote: other keys";
  return undefined;
}

/** Step 1: the pinned mod's keys, its quote passed. Nothing is sent to the mod before this holds. */
export async function trustedMod(ctx: GuardedContext): Promise<{ ok: true; keys: ModKeys } | { ok: false; problem: GuardedProblem }> {
  let keys: ModKeys;
  try {
    keys = await modKeys(ctx.endpoint, ctx.fetch ?? fetch);
  } catch (error) {
    return { ok: false, problem: { id: "raise.mod.error.mod", code: message(error) } };
  }
  if (!isAddressEqual(keys.jId, ctx.jId)) return { ok: false, problem: { id: "raise.mod.error.otherMod", code: keys.jId } };
  let quote: QuoteCheck;
  try {
    quote = await ctx.quote(base(ctx.endpoint));
  } catch (error) {
    return { ok: false, problem: { id: "raise.mod.error.mod", code: message(error) } };
  }
  const refused = quoteRefusal(quote, keys, ctx.stand);
  if (refused) return { ok: false, problem: { id: "raise.mod.error.otherMod", code: refused } };
  return { ok: true, keys };
}

/** The checks the mod suggests for a request, or why none came: unsigned refusals by their code, a body not K's as the mod's. */
export type Suggested = { ok: true; checks: string[] } | { ok: false; problem: GuardedProblem };

/** POST /v1/suggest, after step 1. The answer is K's, or it is not taken. */
export async function suggestChecks(question: string, ctx: GuardedContext): Promise<Suggested> {
  const text = question.trim();
  if (!text || new TextEncoder().encode(text).length > MAX_QUESTION_BYTES) return { ok: false, problem: { id: "raise.mod.error.refused", code: "bad-request" } };
  const trusted = await trustedMod(ctx);
  if (!trusted.ok) return trusted;
  const fetcher = ctx.fetch ?? fetch;
  try {
    const answer = await fetcher(`${base(ctx.endpoint)}/v1/suggest`, post({ question: text }));
    const raw = (await answer.json().catch(() => undefined)) as { body?: unknown; sig?: unknown; error?: unknown } | undefined;
    if (!answer.ok) return { ok: false, problem: { id: answer.status === 429 || answer.status === 503 ? "raise.mod.error.busy" : "raise.mod.error.refused", code: typeof raw?.error === "string" ? raw.error.slice(0, 32) : String(answer.status) } };
    if (typeof raw?.body !== "string" || typeof raw.sig !== "string" || !isHex(raw.sig)) return { ok: false, problem: { id: "raise.mod.error.mod", code: "suggest: not a signed body" } };
    const body = await openSigned<SuggestBody>({ body: raw.body, sig: raw.sig }, trusted.keys.k);
    if (!body || !Array.isArray(body.checks)) return { ok: false, problem: { id: "raise.mod.error.mod", code: "suggest: not signed by its K" } };
    return { ok: true, checks: body.checks.filter((check): check is string => typeof check === "string").slice(0, 5) };
  } catch (error) {
    return { ok: false, problem: { id: "raise.mod.error.mod", code: message(error) } };
  }
}

/**
 * How many times the screen asks the mod for checks by itself on one raise: the first time the
 * request is there with the piece on, and once more after the request changed. Then only by the
 * raiser's press. POST /v1/suggest and POST /v1/gate share one small limit a client (6 calls in 10
 * minutes, apps/mod/src/suggest.ts `SuggestLimits`), and the gate before the raise needs room in it.
 */
export const AUTO_ASKS = 2;
/** How long the request stays as typed before the mod is asked by itself: a pause in writing, not between words. */
export const SUGGEST_SETTLE_MS = 3_000;

/** What the Mod piece knows when it decides whether to ask the mod for checks. */
export interface AskState {
  on: boolean;
  /** The request as the mod gets it (`questionOf`), and whether it has a title. */
  question: string;
  titled: boolean;
  /** The piece was switched on just now (not pressed again while on). */
  justOn: boolean;
  /** The checks are the raiser's own: opened with Change or written after a failure. */
  edited: boolean;
  /** The last ask failed (limited, unavailable, out of budget). */
  failed: boolean;
  /** The request the mod was last asked about, whatever it answered. */
  suggestedFor: string | undefined;
  /** The asks made by the screen itself so far. */
  autoAsks: number;
}

/**
 * Whether to ask the mod for checks now: at once as the piece is switched on, after a pause in the
 * typing while the screen still asks by itself, else an action that offers to ask again ("offer"),
 * or nothing where the checks are for the request as it is. Never by itself after a failure or
 * past AUTO_ASKS, and never over the raiser's own checks.
 */
export function nextAsk(s: AskState): "now" | "settle" | "offer" | "none" {
  if (!s.on || !s.titled || s.question.trim() === "" || s.question === s.suggestedFor) return "none";
  if (s.edited) return "offer";
  if (s.justOn) return "now";
  if (s.failed || s.autoAsks >= AUTO_ASKS) return "offer";
  return "settle";
}

/**
 * Step 3: the gate on the public rule's exact text. A rule it takes comes with whether it seeks a
 * person: a rule the raiser marked does whatever the body says, and a body that does not say
 * counts as one that does, as the helper's check counts it (the SDK's `checkSealTarget`).
 */
export async function askGate(publicText: string, keys: ModKeys, ctx: GuardedContext): Promise<GateRead> {
  const fetcher = ctx.fetch ?? fetch;
  const no = (problem: GuardedProblem): GateRead => ({ ok: false, problem });
  try {
    const answer = await fetcher(`${base(ctx.endpoint)}/v1/gate`, post({ rule: publicText }));
    const raw = (await answer.json().catch(() => undefined)) as { body?: unknown; sig?: unknown; error?: unknown } | undefined;
    if (!answer.ok) {
      const code = typeof raw?.error === "string" ? raw.error.slice(0, 32) : String(answer.status);
      return no({ id: answer.status === 429 || answer.status === 503 ? "raise.mod.error.busy" : "raise.mod.error.refused", code });
    }
    if (typeof raw?.body !== "string" || typeof raw.sig !== "string" || !isHex(raw.sig)) return no({ id: "raise.mod.error.mod", code: "gate: not a signed body" });
    const body = await openSigned<GateBody>({ body: raw.body, sig: raw.sig }, keys.k);
    if (!body) return no({ id: "raise.mod.error.mod", code: "gate: not signed by its K" });
    if (body.ok) return { ok: true, seeksPerson: body.seeksPerson !== false || (JSON.parse(publicText) as { seeksPerson?: unknown }).seeksPerson === true };
    return no(gateProblem(body.error, typeof body.reason === "string" ? body.reason.slice(0, 160) : undefined));
  } catch (error) {
    return no({ id: "raise.mod.error.mod", code: message(error) });
  }
}

/** Hands the rule to the mod; true when its answer, signed by K, says it took it. */
export async function sendRule(letter: RuleLetter, fetcher: typeof fetch = fetch): Promise<boolean> {
  try {
    const answer = await fetcher(`${base(letter.endpoint)}/v1/rules`, post(letter.body));
    if (!answer.ok) return false;
    const signed = (await answer.json()) as { body: string; sig: Hex };
    const body = await openSigned<{ ok?: boolean }>(signed, letter.k);
    return body?.ok === true;
  } catch {
    return false;
  }
}

/**
 * The raiser's page, as tools/guard.ts prints it: the mod's origin in `?j=`, R after `#`, and with
 * it the hand's public part (`d`, the attachments the helper link carries before `#`), which the
 * page checks against the hand's dataHash before it shows a check's words.
 */
export function raiserPage(site: string, chainId: number, handId: bigint, endpoint: string, rSecret: string, publicPart?: Uint8Array): string {
  const d = publicPart && publicPart.length > 0 ? `&d=${toText(publicPart)}` : "";
  return `${site.replace(/\/$/, "")}/g/${chainId}/${handId}?j=${encodeURIComponent(endpoint)}#r=${rSecret.replace(/^0x/, "")}${d}`;
}

const call = (to: Address, abi: readonly unknown[], functionName: string, args: readonly unknown[]): Call => ({
  to,
  data: encodeFunctionData({ abi: abi as Abi, functionName, args: args as unknown[] }),
});

/**
 * The calls of step 4, in order: the clone made when it has no code, the approval when the
 * clone's allowance is short, the raise through the clone. Read from the chain now.
 */
export async function raiseCalls(
  ctx: Pick<GuardedContext, "client" | "factory" | "token">,
  owner: Address,
  raise: { terms: GuardedTerms; rootKey: Address; dataHash: Hex; mod: Address; autoAward: boolean; ruleHash: Hex },
): Promise<{ guard: Address; calls: Call[]; steps: StepInfo[] }> {
  const { terms } = raise;
  const guard = (await ctx.client.readContract({ address: ctx.factory, abi: aHandGuardFactoryAbi, functionName: "guardOf", args: [owner] })) as Address;
  const code = await ctx.client.getCode({ address: guard });
  const allowance = await ctx.client.readContract({ address: ctx.token, abi: erc20Abi, functionName: "allowance", args: [owner, guard] });
  const calls: Call[] = [];
  const steps: StepInfo[] = [];
  if (!code || code === "0x") {
    calls.push(call(ctx.factory, aHandGuardFactoryAbi, "create", [owner]));
    steps.push({ action: "setup" });
  }
  if (allowance < terms.reward) {
    calls.push(approveCall(ctx.token, guard, terms.reward));
    steps.push({ action: "approve" });
  }
  calls.push(
    call(guard, aHandGuardAbi, "raise", [
      { token: ctx.token, reward: terms.reward, expiry: terms.expiry, rootKey: raise.rootKey, payoutGasK: terms.payoutGasK, minClaimBps: terms.minClaimBps, dataHash: raise.dataHash },
      { modKey: raise.mod, deadline: terms.deadline, modThanks: raise.autoAward, ruleHash: raise.ruleHash },
    ]),
  );
  steps.push({ action: "raise" });
  return { guard, calls, steps };
}

/** Everything the raise sends and seals, built before anything is sent. */
export interface Prepared {
  rule: GuardedRule;
  ruleText: string;
  publicText: string;
  ruleSalt: Hex;
  ruleHash: Hex;
  r: { secret: Hex; pub: Hex };
  seed: Hex;
  described: { dataHash: Hex; statements: Statement[]; publicPart: ReturnType<typeof describeGuarded>["publicPart"] };
}

/** Step 2: the rule, its hash, R, the seed and the description naming the mod's K and N. */
export function prepare(form: GuardedForm, keys: ModKeys, guard: Address, owner: Address): Prepared {
  const r = newChatKey();
  const rule = buildRule(ruleFormOf(form), r.pub);
  const ruleText = JSON.stringify(rule);
  const publicText = JSON.stringify(publicOf(rule));
  const ruleSalt = answerSalt();
  const ruleHash = ruleHashOf(ruleSalt, ruleText);
  const described = describeGuarded({
    title: form.title.trim(),
    ...(form.content.trim() ? { content: form.content.trim() } : {}),
    guard,
    k: keys.k,
    inbox: keys.n,
    reveal: r.pub,
    ruleHash,
    rulePublicText: publicText,
    author: owner,
  });
  return { rule, ruleText, publicText, ruleSalt, ruleHash, r, seed: newSeed(), described };
}

/** Steps 1 to 6. */
export async function raiseGuarded(form: GuardedForm, ctx: GuardedContext, ports: GuardedPorts): Promise<GuardedOutcome> {
  const fetcher = ctx.fetch ?? fetch;
  ports.onStep("mod");
  const trusted = await trustedMod(ctx);
  if (!trusted.ok) return trusted;
  const { keys } = trusted;

  const balance = await ctx.client.readContract({ address: ctx.token, abi: erc20Abi, functionName: "balanceOf", args: [ports.owner] });
  if (balance < form.terms.reward) return { ok: false, problem: { id: "raise.mod.error.short" } };

  // The clone's address is known before it exists: the description names it.
  const guardAt = (await ctx.client.readContract({ address: ctx.factory, abi: aHandGuardFactoryAbi, functionName: "guardOf", args: [ports.owner] })) as Address;
  const prepared = prepare(form, keys, guardAt, ports.owner);
  const gate = await askGate(prepared.publicText, keys, ctx);
  if (!gate.ok) return gate;
  const { seeksPerson } = gate;

  const rootKey = privateKeyToAddress(keyOfSeed(prepared.seed));
  const { guard, calls, steps } = await raiseCalls(ctx, ports.owner, { terms: form.terms, rootKey, dataHash: prepared.described.dataHash, mod: keys.k, autoAward: form.autoAward, ruleHash: prepared.ruleHash });

  ports.onStep("send");
  const sent = await ports.send(calls, steps);
  if (!sent.ok) return { ok: false, problem: sendProblem(sent), seeksPerson };
  // A bundle may land beside other accounts' calls in one transaction: the hand is this guard's, with this root key.
  const handId = raisedIn(sent.receipt, ctx.core, { raiser: guard, rootKey }).hand.handId;

  ports.onStep("rule");
  const sealed = { rule: prepared.ruleText, ruleSalt: prepared.ruleSalt, statements: prepared.described.statements };
  const letter: RuleLetter = {
    endpoint: base(ctx.endpoint),
    k: keys.k,
    body: { chainId: ctx.chainId, handId: handId.toString(), from: prepared.r.pub, sealed: sealTo(JSON.stringify(sealed), prepared.r.secret, keys.n) },
  };
  const ruleTaken = await sendRule(letter, fetcher);

  const { hand } = await readHand(ctx.client, ctx.core, handId);
  const publicPart = packAttachments(prepared.described.publicPart);
  // The link helpers get is the root link passed on once to the mod's J_id, keeping its share (the SDK's MOD_SHARE_BPS):
  // Core pays it at the thank, and only then.
  const link = await encodeGuardedLive({ domain: domain(ctx.chainId, ctx.core), hand, seed: prepared.seed, jId: keys.jId }, { ...ctx.options, publicPart });
  const live = toAddress({ site: ctx.site, link, shape: "described", publicPart: prepared.described.publicPart }, ctx.options);
  return { ok: true, up: { handId, guard, live, raiserPage: raiserPage(ctx.site, ctx.chainId, handId, base(ctx.endpoint), prepared.r.secret, publicPart), letter, ruleTaken, seeksPerson } };
}
