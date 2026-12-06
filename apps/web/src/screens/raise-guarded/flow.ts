import { newChatKey, sealTo } from "@ahand/deliver";
import {
  aHandGuardAbi,
  aHandGuardFactoryAbi,
  answerSalt,
  approveCall,
  describeGuarded,
  domain,
  encodeGuardedLive,
  keyOfSeed,
  newSeed,
  openSigned,
  packAttachments,
  readHand,
  ruleHashOf,
  toAddress,
  type Call,
  type LinkOptions,
  type QuoteCheck,
  type Statement,
} from "@ahand/sdk";
import { encodeFunctionData, erc20Abi, isAddressEqual, isHex, type Abi, type Address, type Hex, type PublicClient } from "viem";
import { privateKeyToAddress } from "viem/accounts";

import type { SendResult, StepInfo } from "../../wallet";
import { raisedIn } from "../raise/link";
import { buildRule, publicOf, type GuardedRule, type RuleForm } from "./rule";

/**
 * Raising a guarded Hand from the page, in the order tools/guard.ts raises one off a stand:
 *
 *   1. the mod's keys from its /v1/info, signed by its own K, at the endpoint the build pins, and
 *      its quote (the helper's line 3, `checkQuote` with the pinned records): a mod that names
 *      another J_id than the pinned one, whose quote does not pass (operator mode only on a stand),
 *      or whose quote names other keys than its /v1/info is refused, and nothing is sent;
 *   2. the rule and the Hand's description (the mod's K and inbox N, the raiser's reveal key R,
 *      the rule's hash and its public part), built here;
 *   3. one send through the app's wallet flow: the raiser's guard clone made if it has no code yet
 *      (`factory.create`), the reward approved to the clone when its allowance is short, and the
 *      raise through the clone;
 *   4. the rule sealed from R to N and handed to the mod (`POST /v1/rules`), its answer checked
 *      against K. A mod that does not take it leaves the Hand up: the screen offers to send it again;
 *   5. the helper link (the live link passed on once to the mod's J_id, which keeps its 1% share, its
 *      words in `d`) and the raiser's page, R after `#`.
 *
 * R and the link's seed are made here at random and live in this tab only: the two links are where
 * they are kept. No React here: the screen passes the wallet's send.
 */

/** Hours a guard keeps between the deadline and the Hand's expiry: tools/guard.ts's, above the guard's MIN_AWARD_WINDOW of six. */
export const AWARD_WINDOW_SECONDS = 7 * 3600;
/** The guard's floors (contracts/src/guard/AHandGuard.sol): the helper keeps 80%, each payout 250k gas. */
export const MIN_CLAIM_BPS = 8000;
export const PAYOUT_GAS_K = 250;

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
}

/**
 * What stopped the raise, as a catalogue id: the mod not answering or not the pinned one, the
 * reward not in the account, or the wallet's send not going (the person said no, another
 * network, a refusal), with the reason under the lens.
 */
export interface GuardedProblem {
  id: "raise-guarded.error.mod" | "raise-guarded.error.otherMod" | "raise-guarded.error.short" | "raise-guarded.error.send" | "common.error.refused" | "common.error.wrongNetwork";
  code?: string;
}

/** A send that did not go, in the screen's words, its reason (or Core's refusal) for the lens. */
export function sendProblem(sent: Extract<SendResult, { ok: false }>): GuardedProblem {
  // Those two sentences say nothing was sent: true only before the first step left.
  if (sent.reason === "rejected" && sent.sent.length === 0) return { id: "common.error.refused" };
  if (sent.reason === "wrong-network" && sent.sent.length === 0) return { id: "common.error.wrongNetwork" };
  return { id: "raise-guarded.error.send", code: sent.reason === "refused" ? sent.refusal.name : sent.reason };
}

export type GuardedOutcome = { ok: true; up: GuardedUp } | { ok: false; problem: GuardedProblem };

const post = (body: unknown): RequestInit => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const base = (endpoint: string) => endpoint.replace(/\/+$/, "");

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
 * Why the mod's quote does not let the raise go, or undefined when it does: the quote passes (or,
 * on a stand only, the mod runs in operator mode) and names the very K, N and J_id its signed
 * /v1/info gave, which the Hand's terms and the sealed rule will use.
 */
export function quoteRefusal(quote: QuoteCheck, keys: ModKeys, stand: boolean): string | undefined {
  if (quote.state === "fail") return `quote: ${quote.why ?? "fail"}`;
  if (quote.state === "operator" && !stand) return "quote: operator";
  if (!isAddressEqual(quote.k, keys.k) || quote.n.toLowerCase() !== keys.n.toLowerCase() || !isAddressEqual(quote.jId, keys.jId)) return "quote: other keys";
  return undefined;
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

/** The raiser's page, as tools/guard.ts prints it: the mod's origin in `?j=`, R after `#`. */
export function raiserPage(site: string, chainId: number, handId: bigint, endpoint: string, rSecret: string): string {
  return `${site.replace(/\/$/, "")}/g/${chainId}/${handId}?j=${encodeURIComponent(endpoint)}#r=${rSecret.replace(/^0x/, "")}`;
}

const call = (to: Address, abi: readonly unknown[], functionName: string, args: readonly unknown[]): Call => ({
  to,
  data: encodeFunctionData({ abi: abi as Abi, functionName, args: args as unknown[] }),
});

/**
 * The calls of step 3, in order: the clone made when it has no code, the approval when the
 * clone's allowance is short, the raise through the clone. Read from the chain now.
 */
export async function raiseCalls(
  ctx: Pick<GuardedContext, "client" | "factory" | "token">,
  owner: Address,
  raise: { reward: bigint; expiry: number; rootKey: Address; dataHash: Hex; mod: Address; deadline: number; autoAward: boolean; ruleHash: Hex },
): Promise<{ guard: Address; calls: Call[]; steps: StepInfo[] }> {
  const guard = (await ctx.client.readContract({ address: ctx.factory, abi: aHandGuardFactoryAbi, functionName: "guardOf", args: [owner] })) as Address;
  const code = await ctx.client.getCode({ address: guard });
  const allowance = await ctx.client.readContract({ address: ctx.token, abi: erc20Abi, functionName: "allowance", args: [owner, guard] });
  const calls: Call[] = [];
  const steps: StepInfo[] = [];
  if (!code || code === "0x") {
    calls.push(call(ctx.factory, aHandGuardFactoryAbi, "create", [owner]));
    steps.push({ action: "setup" });
  }
  if (allowance < raise.reward) {
    calls.push(approveCall(ctx.token, guard, raise.reward));
    steps.push({ action: "approve" });
  }
  calls.push(
    call(guard, aHandGuardAbi, "raise", [
      { token: ctx.token, reward: raise.reward, expiry: raise.expiry, rootKey: raise.rootKey, payoutGasK: PAYOUT_GAS_K, minClaimBps: MIN_CLAIM_BPS, dataHash: raise.dataHash },
      { mod: raise.mod, deadline: raise.deadline, autoAward: raise.autoAward, ruleHash: raise.ruleHash },
    ]),
  );
  steps.push({ action: "raise" });
  return { guard, calls, steps };
}

/** Everything the raise sends and seals, built before anything is sent. */
export interface Prepared {
  rule: GuardedRule;
  ruleText: string;
  ruleSalt: Hex;
  ruleHash: Hex;
  r: { secret: Hex; pub: Hex };
  seed: Hex;
  described: { dataHash: Hex; statements: Statement[]; publicPart: ReturnType<typeof describeGuarded>["publicPart"] };
}

/** Step 2: the rule, its hash, R, the seed and the description naming the mod's K and N. */
export function prepare(form: RuleForm, keys: ModKeys, guard: Address, owner: Address): Prepared {
  const r = newChatKey();
  const rule = buildRule(form, r.pub);
  const ruleText = JSON.stringify(rule);
  const ruleSalt = answerSalt();
  const ruleHash = ruleHashOf(ruleSalt, ruleText);
  const described = describeGuarded({ title: rule.question, guard, k: keys.k, inbox: keys.n, reveal: r.pub, ruleHash, rulePublicText: JSON.stringify(publicOf(rule)), author: owner });
  return { rule, ruleText, ruleSalt, ruleHash, r, seed: newSeed(), described };
}

/** Steps 1 to 5. The reward is in the token's smallest units. */
export async function raiseGuarded(form: RuleForm & { reward: bigint }, ctx: GuardedContext, ports: GuardedPorts): Promise<GuardedOutcome> {
  const fetcher = ctx.fetch ?? fetch;
  ports.onStep("mod");
  let keys: ModKeys;
  try {
    keys = await modKeys(ctx.endpoint, fetcher);
  } catch (error) {
    return { ok: false, problem: { id: "raise-guarded.error.mod", code: error instanceof Error ? error.message : String(error) } };
  }
  if (!isAddressEqual(keys.jId, ctx.jId)) return { ok: false, problem: { id: "raise-guarded.error.otherMod", code: keys.jId } };
  let quote: QuoteCheck;
  try {
    quote = await ctx.quote(base(ctx.endpoint));
  } catch (error) {
    return { ok: false, problem: { id: "raise-guarded.error.mod", code: error instanceof Error ? error.message : String(error) } };
  }
  const refused = quoteRefusal(quote, keys, ctx.stand);
  if (refused) return { ok: false, problem: { id: "raise-guarded.error.otherMod", code: refused } };

  const balance = await ctx.client.readContract({ address: ctx.token, abi: erc20Abi, functionName: "balanceOf", args: [ports.owner] });
  if (balance < form.reward) return { ok: false, problem: { id: "raise-guarded.error.short" } };

  // The clone's address is known before it exists: the description names it.
  const guardAt = (await ctx.client.readContract({ address: ctx.factory, abi: aHandGuardFactoryAbi, functionName: "guardOf", args: [ports.owner] })) as Address;
  const prepared = prepare(form, keys, guardAt, ports.owner);
  const rootKey = privateKeyToAddress(keyOfSeed(prepared.seed));
  const { guard, calls, steps } = await raiseCalls(ctx, ports.owner, {
    reward: form.reward,
    expiry: form.deadline + AWARD_WINDOW_SECONDS,
    rootKey,
    dataHash: prepared.described.dataHash,
    mod: keys.k,
    deadline: form.deadline,
    autoAward: form.autoAward,
    ruleHash: prepared.ruleHash,
  });

  ports.onStep("send");
  const sent = await ports.send(calls, steps);
  if (!sent.ok) return { ok: false, problem: sendProblem(sent) };
  // A bundle may land beside other accounts' calls in one transaction: the Hand is this guard's, with this root key.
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
  return { ok: true, up: { handId, guard, live, raiserPage: raiserPage(ctx.site, ctx.chainId, handId, base(ctx.endpoint), prepared.r.secret), letter, ruleTaken } };
}
