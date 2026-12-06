import { httpAuth, openSealed, publicKeyOf } from "@ahand/deliver";
import { fromBase64Url, openPublicPart, openSigned, thankTypedData, readGuardDescription, type Hand, type PublicRule } from "@ahand/sdk";
import type { Address, Hex, TypedDataDefinition } from "viem";

/**
 * What the asker's page reads from the mod, and the checks it makes before showing any of it.
 * Pure: no React, no network but the one `fetch` the caller hands in, so the rules run under
 * `bun test`.
 *
 * Trust: the mod's instance key K is the one the Hand's guard keeps in `terms(handId).mod`
 * on the chain, set once at the raise. Every body the mod serves is signed by K over its exact
 * text and names its chain and Hand, so a body for one Hand cannot stand on another's page, and a
 * restarted mod (a fresh K) cannot speak for a Hand it no longer serves. The cards are sealed
 * with NIP-44 between the mod's inbox key N and the asker's key R, which only the asker's link
 * holds (after `#`, never sent anywhere).
 *
 * The wire shapes are the service's own (apps/mod/src/api.ts); each is read again here as
 * untrusted JSON, since only the signature, not the shape, is K's promise.
 */

// ── The signed body ──────────────────────────────────────────────────────

/** A body as the mod serves it: the JSON text and K's EIP-191 signature over exactly that text. */
export interface Signed {
  body: string;
  sig: Hex;
}

export type Refusal =
  /** Not the shape of a signed body. */
  | "malformed"
  /** Signed, but not by this Hand's K. */
  | "wrong-key"
  /** Signed by K, but about another chain or Hand. */
  | "other-hand";

export class ModRefused extends Error {
  override readonly name = "ModRefused";
  constructor(readonly refusal: Refusal) {
    super(`mod body refused: ${refusal}`);
  }
}

const HEX = /^0x[0-9a-fA-F]*$/;
const BYTES32 = /^0x[0-9a-fA-F]{64}$/;
const XONLY = /^(0x)?[0-9a-fA-F]{64}$/;

/** The body's JSON once K's signature over it holds and it names `chainId` and `handId`; throws `ModRefused` otherwise. */
export async function verifyBody(raw: unknown, k: Address, hand: { chainId: number; handId: bigint }): Promise<Record<string, unknown>> {
  if (!raw || typeof raw !== "object") throw new ModRefused("malformed");
  const { body, sig } = raw as Record<string, unknown>;
  if (typeof body !== "string" || typeof sig !== "string" || !HEX.test(sig) || sig.length !== 132) throw new ModRefused("malformed");
  // K's signature over the exact text (the SDK's openSigned); then the Hand the body names.
  const parsed = await openSigned<unknown>({ body, sig: sig as Hex }, k);
  if (parsed === undefined) throw new ModRefused("wrong-key");
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new ModRefused("malformed");
  const named = parsed as Record<string, unknown>;
  if (Number(named.chainId) !== hand.chainId || String(named.handId) !== hand.handId.toString()) throw new ModRefused("other-hand");
  return named;
}

// ── Status ───────────────────────────────────────────────────────────────

export const DROPPED = ["size", "route", "commit", "dup", "late", "junk", "revision"] as const;
export type DroppedReason = (typeof DROPPED)[number];

/** The public status: counters that never depend on the hidden facts (READER §3.3). */
export interface Status {
  status: string;
  ruleAccepted: boolean;
  /** Seconds, Base time. */
  deadline?: number;
  received: number;
  dropped: Record<DroppedReason, number>;
  pick?: { giveHash: Hex; cardsHash: Hex; txHash?: Hex };
  /** How the Hand ended, once it did: by the owner's Pick, K's Award at the deadline, or a refund. */
  outcome?: { by: "pick" | "award" | "refund"; txHash: Hex; revealed: boolean };
  ens?: { name: string; spawnTx?: Hex };
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

/** Reads a verified status body; what is missing counts as zero, what is malformed is left out. */
export function statusOf(body: Record<string, unknown>): Status {
  const counts = (body.counts ?? {}) as Record<string, unknown>;
  const droppedRaw = (counts.dropped ?? {}) as Record<string, unknown>;
  const dropped = Object.fromEntries(DROPPED.map((reason) => [reason, count(droppedRaw[reason])])) as Record<DroppedReason, number>;
  const out: Status = {
    status: typeof body.status === "string" ? body.status : "unknown",
    ruleAccepted: body.ruleAccepted === true,
    received: count(counts.received),
    dropped,
  };
  if (typeof body.deadline === "number" && Number.isSafeInteger(body.deadline)) out.deadline = body.deadline;
  const pick = body.pick as Record<string, unknown> | undefined;
  if (pick && typeof pick.giveHash === "string" && BYTES32.test(pick.giveHash) && typeof pick.cardsHash === "string" && BYTES32.test(pick.cardsHash)) {
    out.pick = { giveHash: pick.giveHash as Hex, cardsHash: pick.cardsHash as Hex };
    if (typeof pick.txHash === "string" && BYTES32.test(pick.txHash)) out.pick.txHash = pick.txHash as Hex;
  }
  const outcome = body.outcome as Record<string, unknown> | undefined;
  if (outcome && (outcome.by === "pick" || outcome.by === "award" || outcome.by === "refund") && typeof outcome.txHash === "string" && BYTES32.test(outcome.txHash)) {
    out.outcome = { by: outcome.by, txHash: outcome.txHash as Hex, revealed: outcome.revealed === true };
  }
  const ens = body.ens as Record<string, unknown> | undefined;
  if (ens && typeof ens.name === "string" && /^[a-z0-9.-]{1,255}$/.test(ens.name)) {
    out.ens = { name: ens.name };
    if (typeof ens.spawnTx === "string" && BYTES32.test(ens.spawnTx)) out.ens.spawnTx = ens.spawnTx as Hex;
  }
  return out;
}

export function droppedTotal(status: Status): number {
  return DROPPED.reduce((sum, reason) => sum + status.dropped[reason], 0);
}

// ── Cards ────────────────────────────────────────────────────────────────

export const VERDICTS = ["checked", "fail", "cant_verify"] as const;
export const CHECK_STATES = ["met", "not_met", "unclear"] as const;
export const SPEAKERS = ["the_person", "named_relation", "unnamed_source", "no_claim"] as const;
export type Verdict = (typeof VERDICTS)[number];
export type CheckState = (typeof CHECK_STATES)[number];
export type Speaker = (typeof SPEAKERS)[number];
export type CheckId = "c1" | "c2" | "c3" | "c4" | "c5";

/**
 * One answer's card (apps/mod/src/api.ts `Card`): a fixed vector of results, a function of codes
 * and counts, never of the answer's words. A checked card carries each of the rule's checks met,
 * not met or unclear, and how many were met; where the rule asks, whether code found a way to
 * reach someone and whether the control questions were answered right.
 */
export interface Card {
  giveHash: Hex;
  verdict: Verdict;
  /** The rule's checks in order, each with its state: on a checked card only. */
  checks: { id: CheckId; state: CheckState }[];
  /** How many of `checks` were met, as the mod counted them. */
  met: number;
  /** Absent when the rule asks no contact. */
  contact?: boolean;
  /** Absent when the rule has no control question. */
  facts?: boolean;
  speaker?: Speaker;
  /** Codes of the phrase table; a code this page has no words for is shown under the lens only. */
  reasons: string[];
  consent?: "match" | "mismatch" | "none";
  hops: number;
  copies: number;
  wrongGuessesBefore: number;
  order: number;
  mode: "code-only" | "model";
  receipt?: string;
}

export interface Cards {
  /**
   * Every held answer's card in one list, in the mod's order (`rankCards`): checked first, then
   * can't be checked, then didn't pass. The raiser may thank any of them.
   */
  cards: Card[];
  /** Of every held answer, how many didn't pass and how many couldn't be checked: the lens's. */
  failed: number;
  cantVerify: number;
  /** Cards held but not in `cards`: the mod's body has room for so many only. */
  more: number;
  wrongGuesses: number;
  cardsHash: Hex;
  mode: "code-only" | "model";
  /** The mod's inbox key N the cards were sealed with (x-only, bare hex). */
  n: string;
}

export class CardsRefused extends Error {
  override readonly name = "CardsRefused";
  constructor(readonly why: "not-yours" | "malformed") {
    super(`cards refused: ${why}`);
  }
}

const REASON = /^[a-z][a-z0-9_.:]{0,47}$/;
const CHECK_ID = /^c[1-5]$/;

export function cardOf(value: unknown): Card {
  if (!value || typeof value !== "object") throw new CardsRefused("malformed");
  const c = value as Record<string, unknown>;
  if (typeof c.giveHash !== "string" || !BYTES32.test(c.giveHash)) throw new CardsRefused("malformed");
  if (!VERDICTS.includes(c.verdict as Verdict)) throw new CardsRefused("malformed");
  const reasons = Array.isArray(c.reasons) ? c.reasons.filter((r): r is string => typeof r === "string" && REASON.test(r)).slice(0, 16) : [];
  const vector = c.checks && typeof c.checks === "object" && !Array.isArray(c.checks) ? (c.checks as Record<string, unknown>) : {};
  const checks = Object.entries(vector)
    .filter(([id, state]) => CHECK_ID.test(id) && CHECK_STATES.includes(state as CheckState))
    .map(([id, state]) => ({ id: id as CheckId, state: state as CheckState }))
    .sort((a, b) => a.id.localeCompare(b.id));
  const card: Card = {
    giveHash: c.giveHash.toLowerCase() as Hex,
    verdict: c.verdict as Verdict,
    checks,
    met: typeof c.met === "number" && Number.isSafeInteger(c.met) && c.met >= 0 && c.met <= checks.length ? c.met : checks.filter((check) => check.state === "met").length,
    reasons,
    hops: count(c.hops),
    copies: count(c.copies),
    wrongGuessesBefore: count(c.wrongGuessesBefore),
    order: count(c.order),
    mode: c.mode === "model" ? "model" : "code-only",
  };
  if (typeof c.contact === "boolean") card.contact = c.contact;
  if (typeof c.facts === "boolean") card.facts = c.facts;
  if (SPEAKERS.includes(c.speaker as Speaker)) card.speaker = c.speaker as Speaker;
  if (c.consent === "match" || c.consent === "mismatch" || c.consent === "none") card.consent = c.consent;
  if (typeof c.receipt === "string" && /^[A-Za-z0-9_:.-]{1,128}$/.test(c.receipt)) card.receipt = c.receipt;
  return card;
}

const VERDICT_RANK: Record<Verdict, number> = { checked: 0, cant_verify: 1, fail: 2 };
const SPEAKER_RANK: Record<Speaker, number> = { the_person: 0, named_relation: 1, unnamed_source: 2, no_claim: 2 };

/**
 * The mod's own order (apps/mod/src/rank.ts `compareCards`): checked cards first, then the named
 * person's consent, more checks met, a contact code found, who speaks, earlier arrival; then can't
 * be checked, then didn't pass, by arrival. The page shows the cards in the order the mod sent them.
 */
export function compareCards(a: Card, b: Card): number {
  const v = VERDICT_RANK[a.verdict] - VERDICT_RANK[b.verdict];
  if (v !== 0) return v;
  if (a.verdict === "checked") {
    const m = (a.consent === "match" ? 0 : 1) - (b.consent === "match" ? 0 : 1);
    if (m !== 0) return m;
    const k = b.met - a.met;
    if (k !== 0) return k;
    const c = (a.contact === false ? 1 : 0) - (b.contact === false ? 1 : 0);
    if (c !== 0) return c;
    const s = SPEAKER_RANK[a.speaker ?? "no_claim"] - SPEAKER_RANK[b.speaker ?? "no_claim"];
    if (s !== 0) return s;
  }
  return a.order - b.order;
}

/** Whether the mod would award this card at the deadline (apps/mod/src/cards.ts `awardsAs`): every check met, the facts right, a contact where asked. */
export function awardsAs(card: Card): boolean {
  return card.verdict === "checked" && card.facts === true && card.checks.length > 0 && card.checks.every((check) => check.state === "met") && card.contact !== false;
}

/**
 * Whether two or more cards the mod would award each say the writer is the person sought (apps/mod/src/cards.ts
 * `conflictingIdentity`): the mod then refuses the award with `conflicting-identity`, and only the raiser can thank one.
 */
export function conflictingIdentity(cards: readonly Card[]): boolean {
  return cards.filter((card) => awardsAs(card) && card.speaker === "the_person").length >= 2;
}

/** The x-only public key of a 32-byte secret, as bare hex. */
export function publicOf(secret: Hex): string {
  return publicKeyOf(secret).slice(2);
}

/** The most cards the page takes from one list; the mod sends at most 32. */
const MAX_CARDS = 64;

/**
 * Opens a verified cards body with the asker's secret R. A body that does not open with R is not
 * this asker's: the page says so and shows nothing (another key gets `invalid MAC`, READER §3.1).
 */
export function openCards(body: Record<string, unknown>, r: Hex): Cards {
  const n = body.n;
  const sealed = body.sealed;
  if (typeof n !== "string" || !XONLY.test(n) || typeof sealed !== "string" || sealed.length > 1 << 20) throw new CardsRefused("malformed");
  let text: string;
  try {
    text = openSealed(sealed, r, n);
  } catch {
    throw new CardsRefused("not-yours");
  }
  let plain: Record<string, unknown>;
  try {
    plain = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new CardsRefused("malformed");
  }
  if (!plain || typeof plain !== "object" || !Array.isArray(plain.cards) || typeof plain.cardsHash !== "string" || !BYTES32.test(plain.cardsHash)) {
    throw new CardsRefused("malformed");
  }
  // A body from before the one list sent the top checked cards, kept can't-verify cards apart and
  // only counted the fails: its cards stand in one list too, and what it left out is `more`.
  // That `more` is a floor: such a body never said how many checked answers ranked below its top
  // three, so those are not counted.
  const apart = Array.isArray(plain.cantVerifyCards) ? plain.cantVerifyCards.slice(0, MAX_CARDS) : [];
  const cards = [...plain.cards.slice(0, MAX_CARDS), ...apart].map(cardOf);
  const failed = count(plain.failed);
  const cantVerify = count(plain.cantVerify);
  return {
    cards,
    failed,
    cantVerify,
    more: typeof plain.more === "number" ? count(plain.more) : failed + Math.max(0, cantVerify - apart.length),
    wrongGuesses: count(plain.wrongGuesses),
    cardsHash: plain.cardsHash.toLowerCase() as Hex,
    mode: plain.mode === "model" ? "model" : "code-only",
    n: n.replace(/^0x/, "").toLowerCase(),
  };
}

// ── The asker's key R, from the link ─────────────────────────────────────

/** R out of the fragment `r=<64 hex>` (with or without 0x); anything else is no key. */
export function revealKeyOf(fragment: string | undefined): Hex | undefined {
  const match = /(?:^|&)r=(?:0x)?([0-9a-fA-F]{64})(?:&|$)/.exec(fragment ?? "");
  return match ? (`0x${match[1]!.toLowerCase()}` as Hex) : undefined;
}

/** The hand's public part `d=<base64url>` the raise put after `#` beside R (raise/guarded.ts `raiserPage`). */
export function publicPartOf(fragment: string | undefined): string | undefined {
  const match = /(?:^|&)d=([A-Za-z0-9_-]+)(?:&|$)/.exec(fragment ?? "");
  return match ? match[1] : undefined;
}

/**
 * The public rule from that part, once it hangs on the dataHash Core keeps for the hand: the
 * checks' words and the control questions as the helpers read them. Anything else is no rule, and
 * the page names the checks by number only.
 */
export function ruleOfPart(part: string | undefined, hand: Hand): PublicRule | undefined {
  if (!part) return undefined;
  try {
    const read = readGuardDescription({ hand, ofHand: openPublicPart(fromBase64Url(part), hand) });
    return "missing" in read ? undefined : read.rulePublic;
  } catch {
    return undefined;
  }
}

// ── Pick ─────────────────────────────────────────────────────────────────

/** What the owner signs to pick: the guard's EIP-712 `Thank`, in the guard's own domain (IAHandGuard: "aHand", "guard", chainId, guard). */
export function pickTypedData(input: { chainId: number; guard: Address; handId: bigint; giveHash: Hex; cardsHash: Hex }): TypedDataDefinition {
  return thankTypedData(input.chainId, input.guard, { handId: input.handId, giveHash: input.giveHash, cardsHash: input.cardsHash }) as TypedDataDefinition;
}

/** The command a person raised through the CLI runs to pick, since this page holds no key of theirs. */
export function pickCommand(input: { chainId: number; handId: bigint; giveHash: Hex; cardsHash: Hex }): string {
  // tools/guard.ts takes the stand slot from STAND_SLOT (else 0) and opens the latest cards itself.
  return `bun tools/guard.ts pick --hand ${input.handId} --give ${input.giveHash}`;
}

// ── Requests ─────────────────────────────────────────────────────────────

export type Fetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** The mod's base URL, without a trailing slash; only http(s). */
export function modBase(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return undefined;
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`;
  } catch {
    return undefined;
  }
}

async function getJson(go: Fetch, url: string, signal?: AbortSignal, headers?: Record<string, string>): Promise<unknown> {
  const response = await go(url, { signal, ...(headers ? { headers } : {}) });
  if (response.status === 404) return undefined;
  // Only a request with the right key's header may read; a refused one is not this key's.
  if (response.status === 401) throw new CardsRefused("not-yours");
  if (!response.ok) throw new Error(`mod answered ${response.status}`);
  return response.json();
}

export async function readStatus(go: Fetch, base: string, k: Address, hand: { chainId: number; handId: bigint }, signal?: AbortSignal): Promise<Status | undefined> {
  const raw = await getJson(go, `${base}/v1/hands/${hand.chainId}/${hand.handId}`, signal);
  return raw === undefined ? undefined : statusOf(await verifyBody(raw, k, hand));
}

export async function readCards(go: Fetch, base: string, k: Address, r: Hex, hand: { chainId: number; handId: bigint }, signal?: AbortSignal): Promise<Cards | undefined> {
  // Only R may read its answers, or even watch them change: the request carries R's NIP-98 header.
  const url = `${base}/v1/hands/${hand.chainId}/${hand.handId}/cards`;
  const raw = await getJson(go, url, signal, { authorization: await httpAuth(url, "GET", r) });
  return raw === undefined ? undefined : openCards(await verifyBody(raw, k, hand), r);
}

export type PickAnswer = { txHash: Hex } | { refused: string };

/** Hands the owner's Pick to the mod, which relays `G.thank`; its answer, too, must be K's for this Hand. */
export async function sendPick(go: Fetch, base: string, k: Address, pick: { chainId: number; handId: bigint; giveHash: Hex; cardsHash: Hex; sig: Hex }): Promise<PickAnswer> {
  const response = await go(`${base}/v1/pick`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...pick, handId: pick.handId.toString() }),
  });
  const raw = await response.json().catch(() => undefined);
  const answer = await verifyBody(raw, k, pick);
  if (typeof answer.txHash === "string" && BYTES32.test(answer.txHash)) return { txHash: answer.txHash as Hex };
  return { refused: typeof answer.refused === "string" ? answer.refused.slice(0, 64) : `status-${response.status}` };
}

/** What the mod says of itself (`/v1/info`), when K signed it: its mode, and in a TEE its dstack app id and compose hash. */
export interface Info {
  mode: "tee" | "operator";
  appId?: string;
  compose?: Hex;
}

export async function readInfo(go: Fetch, base: string, k: Address, signal?: AbortSignal): Promise<Info | undefined> {
  const raw = await getJson(go, `${base}/v1/info`, signal);
  if (!raw || typeof raw !== "object") return undefined;
  const body = await openSigned<Record<string, unknown>>(raw as { body: string; sig: Hex }, k);
  if (!body || (body.mode !== "tee" && body.mode !== "operator")) return undefined;
  const info: Info = { mode: body.mode };
  if (typeof body.appId === "string" && /^(0x)?[0-9a-fA-F]{20,64}$/.test(body.appId)) info.appId = body.appId.replace(/^0x/, "");
  if (typeof body.compose === "string" && /^0x[0-9a-fA-F]{64}$/.test(body.compose)) info.compose = body.compose as Hex;
  return info;
}
