/**
 * The mod (READER.md §4, §7): one process, its keys in RAM, no disk.
 *
 *   bun apps/mod/src/main.ts
 *
 * Configuration is the environment. In the CVM every value but two is a literal of the compose
 * (so the quote covers it); `ACI_KEY` and `MOD_ID_KEY` alone come encrypted (allowed_envs).
 *
 *   MOD_MODE     tee | operator           operator: no quote, the stand and forks only
 *   MOD_ID_KEY   0x… 32 bytes             J_id, the gas key (encrypted env)
 *   ACI_KEY        …                        the model gateway's key (encrypted env; unused with MODEL=stub)
 *   MODEL          stub | aci               stub: the stand-in model (stub.ts), fixed rules, no network
 *   MODEL_ID       google/gemma-4-31b-it    with MODEL=aci, the model at the gateway: one model.ts has a spec
 *                                           for (ACI_MODELS), any other stops the start; unset, the first
 *   CHAIN_ID       84532                    the one chain of Hands and the guard (31337 on the stand)
 *   RPCS           https://a,https://b      that chain's RPCs, the next asked when one fails
 *   CORE, GUARD_FACTORY, USDC   0x…         literals (O7); with ENS on, checked against ENS at start
 *   RELAYS         wss://a,wss://b          where gift wraps to N are read and reveals sent
 *   MAINNET_RPC    https://a,https://b      Ethereum mainnet, read only: a rule that names a person by ENS name
 *   ENS            on | off                 off in the enclave's compose and on the stand; on: ENS on the
 *                                           same chain (Hand names, records, checks)
 *   ENS_UR         0x…                      optional: the UniversalResolver (default ENSv2's on Sepolia)
 *   ENS_CHECK      strict | warn            strict: a mismatch with ENS stops the start
 *   SPAWNER        0x…                      optional; else `ahand.spawner` on the mod's name
 *   PUBLIC_URL     https://…                this mod's base URL, for the Hand's name
 *   PORT           8080
 *   MOD_FREEZE_AT      unix seconds   from then the model's daily cap is $1 (no redeploy at the freeze)
 *   MOD_DAILY_CAP_USD  ≤ 3            the daily cap before the freeze (default $3)
 *   REVEAL_AFTER   safe | N                 the words go out once the thank is in the safe head (default),
 *                                           or N blocks under the latest head (trusts the sequencer: award.ts)
 *
 * Start (§4.1): K and N drawn, J_id read; with ENS on, ENS checked and `ahand.instance` written by
 * J_id with K's signature over (K, N, boot); then the relays are read and HTTP is served.
 */
import {
  checkGive,
  domain,
  fromText,
  guardedWords,
  isAnswerOf,
  MOD_SHARE_BPS,
  openLink,
  peekLink,
  type Hand,
  type LinkOptions,
  type SignedGive,
  type SignedShake,
} from "@ahand/sdk";
import { createHash } from "node:crypto";
import { isAddress, isAddressEqual, type Address, type Hex } from "viem";

import type { AwardBody, Card, CardsPlain, GateBy, GuardedGive, HeldBody, HiddenFields, Outcome, PickInfo, PublicCounts, PublicRule, Rule, Signed } from "./api.ts";
import { ModChain, type ChainConfig, type Terms } from "./chain.ts";
import { Ens } from "./ens.ts";
import { serve } from "./http.ts";
import { HELD_TYPES, guardDomain, instanceRecord, makeKeys, signed, type ModKeys } from "./keys.ts";
import { errorCode, guardProcess, log } from "./log.ts";
import { listen, openWrap, type Arrived } from "./nostr.ts";
import { Spawner } from "./spawn.ts";
import { coreEngine, type Engine, type EngineHand } from "./engine.ts";
import { PersonCheck, withConsent } from "./ensname.ts";
import { isJunk, LIMITS as SIEVE_LIMITS } from "./sieve.ts";
import { SuggestLimits } from "./suggest.ts";
import { noteHeld, revisionOf, type Helpers } from "./revise.ts";
import { ACI_MODELS, aciTransport, Budget, modelById, MODELS, type ModelSpec, type Transport } from "./model.ts";
import { stubTransport } from "./stub.ts";
import { Tee, type Mode } from "./tee.ts";
import { watchPaid } from "./award.ts";

/* ------------------------------------------------------------------ limits */

/**
 * S0 (READER.md §7.4, sieve.ts `LIMITS`): wrap ≤ 24 KiB, text ≤ 4 KiB, a field ≤ 32 characters, ≤ 8 route steps, kind 1059.
 * A Hand keeps at most `perHand` answers and give links: past that a wrap is dropped as over size,
 * so a flood of answers cannot grow the mod's memory without end.
 */
export const LIMITS = { ...SIEVE_LIMITS, perHand: 2_000 } as const;

/** A short fixed-size key for a set that only answers "seen before?". */
export function digest(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("base64");
}

/* ------------------------------------------------------------------ config */

/**
 * When a thanked Hand's words go to its raiser: "safe", once the thank is in the chain's safe head;
 * or N, once the thank is in the state N blocks under the latest head (award.ts `revealAt`).
 */
export type RevealAfter = "safe" | number;

export interface Config {
  mode: Mode;
  model: "stub" | "aci";
  /** The model called: with MODEL=aci the spec of MODEL_ID, else the stand-in's. */
  modelSpec: ModelSpec;
  chain: ChainConfig;
  relays: string[];
  ens?: { check: "strict" | "warn"; ur?: Address };
  spawner?: Address;
  publicUrl?: string;
  port: number;
  /** Step C5a: Ethereum mainnet RPCs, read only, for a rule that names a person by ENS name. */
  mainnet?: string[];
  revealAfter: RevealAfter;
  /**
   * TRUSTED_PROXIES: the socket addresses of proxies that write X-Forwarded-For themselves. Only a
   * request from one of them is keyed by that header's last address; any other by its socket.
   * Phala's gateway is none: it proxies TCP after TLS and writes no header (http.ts `clientOf`).
   */
  trustedProxies?: string[];
}

/** REVEAL_AFTER: unset or "safe", or a whole number of blocks from 1 up; anything else stops the start. */
function revealAfterEnv(v: string | undefined): RevealAfter {
  if (v === undefined || v === "safe") return "safe";
  if (/^[1-9][0-9]{0,5}$/.test(v)) return Number(v);
  throw Object.assign(new Error("REVEAL_AFTER"), { code: "E_CONFIG_REVEAL_AFTER" });
}

function addressEnv(env: Record<string, string | undefined>, key: string): Address {
  const v = env[key];
  if (!v || !isAddress(v)) throw Object.assign(new Error(key), { code: `E_CONFIG_${key}` });
  return v;
}

export function configFrom(env: Record<string, string | undefined>): Config {
  const mode = env.MOD_MODE === "tee" ? "tee" : env.MOD_MODE === "operator" ? "operator" : undefined;
  if (!mode) throw Object.assign(new Error("MOD_MODE"), { code: "E_CONFIG_MODE" });
  const relays = (env.RELAYS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (relays.length === 0 || relays.some((r) => !/^wss?:\/\//.test(r))) throw Object.assign(new Error("RELAYS"), { code: "E_CONFIG_RELAYS" });
  const chainId = Number(env.CHAIN_ID);
  if (!Number.isSafeInteger(chainId) || chainId <= 0) throw Object.assign(new Error("CHAIN_ID"), { code: "E_CONFIG_CHAIN" });
  const rpcs = (env.RPCS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (rpcs.length === 0 || rpcs.some((r) => !/^https?:\/\//.test(r))) throw Object.assign(new Error("RPCS"), { code: "E_CONFIG_RPC" });
  const model = env.MODEL === "aci" ? "aci" : "stub";
  const modelSpec = model === "aci" ? modelById(env.MODEL_ID ?? ACI_MODELS[0]!.id) : MODELS.stub;
  if (!modelSpec) throw Object.assign(new Error("MODEL_ID"), { code: "E_CONFIG_MODEL_ID" });
  return {
    mode,
    model,
    modelSpec,
    chain: {
      chainId,
      rpcs,
      core: addressEnv(env, "CORE"),
      factory: addressEnv(env, "GUARD_FACTORY"),
      usdc: addressEnv(env, "USDC"),
    },
    relays,
    ens:
      env.ENS === "on"
        ? { check: env.ENS_CHECK === "warn" ? "warn" : "strict", ...(env.ENS_UR && isAddress(env.ENS_UR) ? { ur: env.ENS_UR } : {}) }
        : undefined,
    spawner: env.SPAWNER && isAddress(env.SPAWNER) ? env.SPAWNER : undefined,
    publicUrl: env.PUBLIC_URL,
    port: Number(env.PORT ?? "8080"),
    ...(env.MAINNET_RPC ? { mainnet: env.MAINNET_RPC.split(",").map((s) => s.trim()).filter(Boolean) } : {}),
    revealAfter: revealAfterEnv(env.REVEAL_AFTER),
    ...(env.TRUSTED_PROXIES ? { trustedProxies: env.TRUSTED_PROXIES.split(",").map((s) => s.trim()).filter(Boolean) } : {}),
  };
}

/* ------------------------------------------------------------------- state */

export interface Answer {
  seq: number;
  baseBlock: bigint;
  giveHash: Hex;
  envelope: GuardedGive;
  shakes: SignedShake[];
  give: SignedGive;
  card?: Card;
}

export interface ServedHand {
  chainId: number;
  handId: bigint;
  guard: Address;
  owner: Address;
  terms: Terms;
  expiry: number;
  hand: Hand;
  rule: Rule;
  publicRule: PublicRule;
  /** Which probe gate passed the rule: the model, or the stand-in's keyword list. */
  gate: GateBy;
  /**
   * Whether the rule seeks a specific private person, recorded at its acceptance (the raiser's mark
   * or the gate's reading): only then is an answer that tells where someone else is now refused.
   */
  seeksPerson: boolean;
  engine: EngineHand;
  counts: PublicCounts;
  /** S3: a digest of each give link's bytes that checked out (S4, S5); never the link itself. */
  links: Set<string>;
  /** S6: a digest of each exact key → seq of the first. */
  exact: Map<string, number>;
  copies: Map<number, number>;
  seq: number;
  answers: Map<string, Answer>;
  cards: Card[];
  /** Every cardsHash ever published for this Hand: a Pick over any of them is accepted (H7). */
  published: Set<string>;
  plain?: CardsPlain;
  pick?: PickInfo;
  award?: { giveHash: Hex; cardsHash: Hex; txHash: Hex; awardSig: Hex };
  outcome?: Outcome;
  ens?: { name: string; spawnTx?: Hex };
  /** The Hand's name stands: the guard factory's reader says `keyOf(handId) == K`, the award's own gate. */
  nameStands: boolean;
  /** A spawn sent and not yet mined, with its nonce: no second one goes out beside it. */
  spawning?: { tx: Hex; nonce: number };
  /** Failed tries to name it since it last stood. */
  nameTries: number;
  /** The naming try in flight, shared by concurrent callers. */
  naming?: Promise<boolean>;
  /** After the reveal: answers, rule values and salts are gone. */
  erased: boolean;
  /** The Hand's judging chain: S7–S10 per held answer, in arrival order, off the intake queue. */
  judging: Promise<void>;
  /** The award in flight, shared by concurrent calls. */
  awarding?: Promise<AwardBody>;
  /** Reveals no relay acknowledged so far. */
  revealTries: number;
  /** Each helper key's first answer and its one revision (revise.ts), made at the first answer held. */
  helpers?: Helpers;
}

/** One place for every Hand this instance serves, keyed `chainId:handId`. */
export class Mod {
  readonly hands = new Map<string, ServedHand>();
  /** C5a: the second read of a rule's person on mainnet. */
  readonly persons: PersonCheck;
  readonly held = new Map<string, Signed<HeldBody>>();
  boot = 0n;
  /** The latest block time seen on the chain: the clock the core's budget reads (never the host's). */
  chainTime = 0;
  /** Wraps that could not be tied to a Hand (size, unwrap, shape): logged as numbers only. */
  readonly loose = { size: 0, unwrap: 0, shape: 0, unknownHand: 0 };
  /** The most answers and give links one Hand keeps (LIMITS.perHand; lower only in tests). */
  perHand: number = LIMITS.perHand;
  private queue: Promise<void> = Promise.resolve();

  constructor(
    readonly config: Config,
    readonly keys: ModKeys,
    readonly chain: ModChain,
    readonly tee: Tee,
    readonly engine: Engine,
    readonly ens?: Ens,
    readonly spawner?: Spawner,
    persons?: PersonCheck,
  ) {
    this.persons = persons ?? new PersonCheck({ rpcs: config.mainnet ?? [] });
  }

  /** The configured Core is canonical and the configured chain the site's: links may leave both out. */
  linkOptions(): LinkOptions {
    return { canonicalCore: this.config.chain.core, siteChain: this.config.chain.chainId };
  }

  key(chainId: number, handId: bigint | string): string {
    return `${chainId}:${BigInt(handId)}`;
  }

  served(chainId: number, handId: bigint | string): ServedHand | undefined {
    try {
      return this.hands.get(this.key(chainId, handId));
    } catch {
      return undefined;
    }
  }

  /** Answers are taken one at a time, in arrival order: seq is the order of arrival. */
  take(arrived: Arrived): void {
    this.queue = this.queue.then(() => this.intake(arrived)).catch((error) => log("E_PIPELINE", { kind: errorCode(error) }));
  }

  /** Waits until every wrap taken so far went through (tests, the stand). */
  settled(): Promise<void> {
    return this.queue;
  }

  async intake(arrived: Arrived): Promise<void> {
    const wrapBytes = new TextEncoder().encode(JSON.stringify(arrived.wrap)).length;
    if (arrived.wrap.kind !== LIMITS.wrapKind || wrapBytes > LIMITS.wrapBytes) {
      this.loose.size++;
      return;
    }
    // S1
    let opened;
    try {
      opened = openWrap(arrived.wrap, this.keys.nSecret);
    } catch {
      this.loose.unwrap++;
      return;
    }
    const env = guardedGive(opened.content);
    if (!env || env.replyTo.toLowerCase() !== opened.from.toLowerCase()) {
      this.loose.shape++;
      return;
    }
    const h = env.hand.chainId === this.config.chain.chainId && isAddressEqual(env.hand.core as Address, this.config.chain.core)
      ? this.served(env.hand.chainId, env.hand.handId)
      : undefined;
    if (!h) {
      this.loose.unknownHand++;
      return;
    }
    h.counts.received++;
    if (h.erased) return void h.counts.dropped.late++;
    // S0 on the envelope
    if (
      new TextEncoder().encode(env.text).length > LIMITS.textBytes ||
      Object.values(env.fields).some((v) => typeof v !== "string" || [...v].length > LIMITS.fieldChars)
    ) {
      return void h.counts.dropped.size++;
    }
    // S2: the link names this Hand; the rule is accepted; the chain is before the deadline
    let bytes: Uint8Array;
    const linkOptions = this.linkOptions();
    try {
      // A give link travels as a site address (`…/h/#<link>`) or as the link text alone.
      const at = env.giveLink.indexOf("#");
      bytes = fromText(at < 0 ? env.giveLink.trim() : env.giveLink.slice(at + 1).trim(), linkOptions);
      const head = peekLink(bytes, linkOptions);
      if (head.handId !== BigInt(env.hand.handId) || head.chainId !== h.chainId || !isAddressEqual(head.core, this.config.chain.core)) {
        return void h.counts.dropped.route++;
      }
    } catch {
      return void h.counts.dropped.route++;
    }
    const now = await this.chain.now();
    this.chainTime = Math.max(this.chainTime, now.timestamp);
    if (now.timestamp >= h.terms.deadline) return void h.counts.dropped.late++;
    // S3: the same give link twice, byte for byte (whatever address it travels in). Only a digest
    // is kept, and only once the link checked out below: a link that fails costs no memory.
    const linkKey = digest(bytes);
    if (h.links.has(linkKey)) return void h.counts.dropped.dup++;
    // A full Hand keeps nothing more.
    if (h.links.size >= this.perHand || h.answers.size >= this.perHand) return void h.counts.dropped.size++;
    // S4: the Give checks against the route, as Core's checkGive would
    let shakes: SignedShake[];
    let give: SignedGive;
    let giveHash: Hex;
    try {
      const link = await openLink(bytes, async () => h.hand, linkOptions);
      if (!link.signedGive) return void h.counts.dropped.route++;
      if (link.signedShakes.length > LIMITS.routeHops) return void h.counts.dropped.size++;
      shakes = link.signedShakes;
      give = link.signedGive;
      giveHash = await checkGive(domain(h.chainId, this.config.chain.core), h.hand, shakes, give, (s, hash, sig) =>
        this.chain.signerCodeSays(s, hash, sig),
      );
    } catch {
      return void h.counts.dropped.route++;
    }
    // The mod's share: the route starts with the link passed on to J_id, which keeps at least
    // MOD_SHARE_BPS (the SDK's encodeGuardedLive). An answer on any other route, the root link's
    // included, is not served: Core would pay the mod nothing at its thank.
    if (!keepsModShare(shakes, this.keys.jid.address)) return void h.counts.dropped.route++;
    // Hygiene the guard enforces anyway: no Give by the owner or K, none paying the owner or the
    // guard itself, whose money anyone may sweep to the owner.
    if (
      isAddressEqual(give.give.signer, h.owner) ||
      isAddressEqual(give.give.signer, this.keys.k.address) ||
      isAddressEqual(give.give.payee, h.owner) ||
      isAddressEqual(give.give.payee, h.guard)
    ) {
      return void h.counts.dropped.route++;
    }
    // S5: the words are the ones the Give commits to
    const words = guardedWords(env.text, env.fields);
    if (!isAnswerOf(give.give.dataHash, words, env.salt)) return void h.counts.dropped.commit++;
    h.links.add(linkKey);
    // A helper key's second answer is its one revision, in the first's place; a third is refused (revise.ts).
    const revises = revisionOf(h, env.replyTo);
    if (revises === "refused") return void (h.counts.dropped.revision = (h.counts.dropped.revision ?? 0) + 1);
    // S6: exact duplicates after normalising fold into the first (a revision never into its own first)
    const key = digest(this.engine.exactKey(env.text, env.fields));
    const first = h.exact.get(key);
    if (first !== undefined && first !== revises?.seq) {
      h.copies.set(first, (h.copies.get(first) ?? 1) + 1);
      h.counts.dropped.dup++;
      const a = [...h.answers.values()].find((x) => x.seq === first);
      if (a?.card) a.card = { ...a.card, copies: h.copies.get(first)! };
      this.refreshCards(h);
      return;
    }
    const seq = ++h.seq;
    h.exact.set(key, seq);
    // Held: given before any hidden fact is compared, so it is no oracle
    const held = { handId: h.handId.toString(), giveHash, seq, baseBlock: Number(now.block) };
    const heldSig = await this.keys.k.signTypedData({
      domain: guardDomain(h.chainId, h.guard),
      types: HELD_TYPES,
      primaryType: "Held",
      message: { handId: h.handId, giveHash, seq: BigInt(seq), baseBlock: now.block },
    });
    this.held.set(giveHash.toLowerCase(), await signed(this.keys, { chainId: h.chainId, handId: h.handId.toString(), guard: h.guard, held, heldSig } satisfies HeldBody));
    const answer: Answer = { seq, baseBlock: now.block, giveHash, envelope: env, shakes, give };
    h.answers.set(giveHash.toLowerCase(), answer);
    noteHeld(this, h, answer, revises);
    log("I_HELD", { hand: h.handId, seq });
    // S8 junk does not look at the hidden facts: decided here, so the public counter moves at once.
    if (isJunk(env.text, env.fields as Record<string, string>)) {
      h.counts.dropped.junk++;
      return;
    }
    // S7–S10, the verdict and the card run on the Hand's own chain, off this queue: a model call
    // (made only for right fields) must not delay the next answer's Held or counters (REVIEW-1 #4).
    h.judging = h.judging
      .then(() => this.checkOne(h, answer, this.passers(shakes)))
      .catch((error) => log("E_PIPELINE", { hand: h.handId, kind: errorCode(error) }));
  }

  /**
   * The people who passed an answer's link on: its route's passes without the raise's own first
   * pass to J_id, which keeps the mod's share and is no person (the SDK's `encodeGuardedLive`).
   */
  passers(shakes: readonly SignedShake[]): number {
    const own = shakes[0] !== undefined && isAddressEqual(shakes[0].shake.payee, this.keys.jid.address);
    return shakes.length - (own ? 1 : 0);
  }

  /** The core's judgment of one held answer, in arrival order per Hand. */
  private async checkOne(h: ServedHand, answer: Answer, hops: number): Promise<void> {
    // Erased, or a revision took its place (revise.ts): nothing to check, no card to show.
    const gone = () => h.erased || h.answers.get(answer.giveHash.toLowerCase()) !== answer;
    if (gone()) return;
    const env = answer.envelope;
    const out = await h.engine.mod({ text: env.text, fields: env.fields, giveHash: answer.giveHash, hops, seq: answer.seq, copies: h.copies.get(answer.seq) ?? 1 });
    if ("drop" in out || gone()) return;
    // C5a: a rule that names a person counts the person's consent, after a second mainnet read.
    const consent = await this.persons.consentOf({
      person: h.rule.person,
      deadline: h.terms.deadline,
      chainId: h.chainId,
      core: this.config.chain.core,
      handId: h.handId,
      signer: answer.give.give.signer,
      consent: env.consent,
    });
    if (gone()) return;
    answer.card = withConsent(out, consent);
    this.refreshCards(h);
  }

  /** Waits until every wrap taken so far is held and every held answer of `h` is checked. */
  async allChecked(h: ServedHand): Promise<void> {
    await this.queue;
    await h.judging;
  }

  /** Recomputes the one list of cards and remembers its hash as published. */
  refreshCards(h: ServedHand): void {
    const cards = [...h.answers.values()].map((a) => a.card).filter((c): c is Card => !!c);
    h.cards = cards;
    h.plain = this.engine.cardsPlain(cards, h.engine);
    h.published.add(h.plain.cardsHash.toLowerCase());
  }
}

/* ------------------------------------------------------------ the mod's share */

/**
 * Whether a route pays the mod: its first Shake, the one the root key signed, names J_id as payee
 * and keeps at least MOD_SHARE_BPS of the reward. Signatures and claims are checkGive's to check.
 */
export function keepsModShare(shakes: readonly SignedShake[], jid: Address): boolean {
  const first = shakes[0]?.shake;
  return !!first && isAddressEqual(first.payee, jid) && first.claimBps - first.nextClaimBps >= MOD_SHARE_BPS;
}

/* --------------------------------------------------------- the give itself */

const HEX32 = /^0x[0-9a-fA-F]{64}$/;

/** A guarded give (api.ts GuardedGive) checked field by field, or undefined. */
export function guardedGive(value: unknown): GuardedGive | undefined {
  const e = value as Partial<GuardedGive> | null;
  if (!e || typeof e !== "object" || e.v !== 1 || e.kind !== "give") return undefined;
  const h = e.hand;
  if (!h || typeof h !== "object" || !Number.isSafeInteger(h.chainId) || typeof h.core !== "string" || !isAddress(h.core)) return undefined;
  if (typeof h.handId !== "string" || !/^[0-9]{1,78}$/.test(h.handId)) return undefined;
  if (typeof e.giveLink !== "string" || e.giveLink.length === 0 || e.giveLink.length > LIMITS.giveLinkChars) return undefined;
  if (typeof e.text !== "string") return undefined;
  if (typeof e.salt !== "string" || !HEX32.test(e.salt)) return undefined;
  if (typeof e.replyTo !== "string" || !HEX32.test(e.replyTo)) return undefined;
  const fields: HiddenFields = {};
  if (e.fields !== undefined) {
    if (!e.fields || typeof e.fields !== "object" || Array.isArray(e.fields)) return undefined;
    for (const [k, v] of Object.entries(e.fields)) {
      if (!/^h[1-9]$/.test(k) || typeof v !== "string") return undefined;
      fields[k as keyof HiddenFields] = v;
    }
  }
  // C5a: the named person's consent, a signature of 65 bytes or an account's longer one.
  let consent: { sig: Hex } | undefined;
  if (e.consent !== undefined) {
    const sig = (e.consent as { sig?: unknown } | null)?.sig;
    if (typeof sig !== "string" || !/^0x(?:[0-9a-fA-F]{2}){65,2048}$/.test(sig)) return undefined;
    consent = { sig: sig.toLowerCase() as Hex };
  }
  return {
    v: 1,
    kind: "give",
    hand: { chainId: h.chainId, core: h.core as Hex, handId: BigInt(h.handId).toString() },
    giveLink: e.giveLink,
    text: e.text,
    fields,
    salt: e.salt as Hex,
    replyTo: e.replyTo as Hex,
    ...(consent ? { consent } : {}),
  };
}

/** The words a guarded give commits to: the SDK's rule, one implementation for helper and mod. */
export { guardedWords };

/* -------------------------------------------------------------------- boot */

export async function start(env: Record<string, string | undefined> = process.env, engine?: Engine): Promise<{ mod: Mod; stop: () => void; port: number }> {
  guardProcess();
  const config = configFrom(env);
  const keys = makeKeys(env);
  const aciKey = env.ACI_KEY;
  delete env.ACI_KEY;
  log("I_BOOT", { mode: config.mode === "tee" ? "TEE" : "OPERATOR", chain: config.chain.chainId });
  log("I_KEYS", { k: keys.k.address, n: keys.n, jid: keys.jid.address });

  const chain = new ModChain(config.chain, keys.jid);
  const tee = new Tee(config.mode);
  const ens = config.ens ? new Ens(chain, { ...(config.ens.ur ? { ur: config.ens.ur } : {}) }) : undefined;
  const spawner = ens ? new Spawner(ens, chain, config.spawner) : undefined;
  let transport: Transport = stubTransport();
  if (config.model === "aci") {
    if (!aciKey) throw Object.assign(new Error("ACI_KEY"), { code: "E_CONFIG_ACI_KEY" });
    transport = await aciTransport(aciKey);
  }
  let mod: Mod;
  const model = config.modelSpec;
  const budget = Budget.fromConfig(env);
  // In the enclave every caller arrives through Phala's gateway, which writes no client address
  // (http.ts `clientOf`): the per-client limit would be one limit for everyone, spent by a single
  // raise (its suggestions and the gate's three reads). There the shared limit is the only one;
  // the day's budget still bounds what the calls cost.
  const suggestLimits = config.mode === "tee" ? new SuggestLimits(budget, { perClient: 120, perAll: 120 }) : undefined;
  const core = engine ?? coreEngine({ transport, model, budget, now: () => mod.chainTime, ...(suggestLimits ? { suggestLimits } : {}) });
  mod = new Mod(config, keys, chain, tee, core, ens, spawner);

  const now = await chain.now();
  mod.boot = now.block;
  mod.chainTime = now.timestamp;

  if (ens) {
    const c = await ens
      .checkAgainstCompose({ ...config.chain, jid: keys.jid.address })
      .catch((error) => (log("W_ENS", { kind: errorCode(error) }), undefined));
    const ok = !!c && c.core && c.usdc && c.factory && c.jid;
    log(ok ? "I_ENS" : "E_ENS_MISMATCH", c ? { core: c.core, usdc: c.usdc, factory: c.factory, jid: c.jid } : { reached: false });
    if (!ok && config.ens!.check === "strict") throw Object.assign(new Error("ENS"), { code: "E_ENS_MISMATCH" });
    if (spawner) {
      // The guard reads names only through its factory's reader: spawning through any other spawner
      // would name Hands it never reads, and every award would revert NameGone (REVIEW-2 #2).
      const s = await spawner.check().catch((error) => (log("W_SPAWNER", { kind: errorCode(error) }), undefined));
      log(s?.same ? "I_SPAWNER" : "E_SPAWNER_MISMATCH", s ? { ours: s.ours ?? "NONE", reader: s.reader ?? "NONE" } : { reached: false });
      if (!s?.same && config.ens!.check === "strict") throw Object.assign(new Error("SPAWNER"), { code: "E_SPAWNER_MISMATCH" });
    }
    await ens.announce(await instanceRecord(keys, mod.boot));
  }

  // Nostr times are the senders' machines', not the chain's: read from a minute before this start.
  const listener = listen(config.relays, keys.nSecret, Math.floor(Date.now() / 1000) - 60, (a) => mod.take(a));
  const server = serve(mod, config.port);
  const watcher = watchPaid(mod);
  log("I_LISTEN", { port: server.port, relays: config.relays.length });
  return {
    mod,
    port: server.port ?? config.port,
    stop: () => {
      listener.stop();
      watcher.stop();
      server.stop(true);
    },
  };
}

/** Starts the mod or exits 1 with a code: what `bun main.ts` and the CVM's loader run. */
export function main(): void {
  start().catch((error) => {
    log("E_CONFIG", { kind: errorCode(error) });
    process.exit(1);
  });
}

if (import.meta.main) main();

