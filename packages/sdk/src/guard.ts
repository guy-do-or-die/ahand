import {
  getAddress,
  hashTypedData,
  isAddressEqual,
  keccak256,
  pad,
  recoverAddress,
  recoverMessageAddress,
  stringToBytes,
  zeroAddress,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";

import type { Check, HandBody, HeldBody, PublicRule, Signed, SlotId } from "../../../apps/mod/src/api.ts";

/** The mod's wire types a helper's app reads (apps/mod/src/api.ts). */
export type {
  Card,
  CardsPlain,
  Check as GuardCheck,
  CheckId,
  CheckState,
  GateBody,
  GateBy,
  GateRequest,
  HandBody,
  HeldBody,
  HiddenFields,
  MineBody,
  MineCard,
  MinePlain,
  PublicRule,
  RulesError,
  Signed,
  SlotId,
  SlotKind,
  Speaker,
  SuggestBody,
  SuggestError,
  SuggestRequest,
  Verdict,
} from "../../../apps/mod/src/api.ts";
import { readHand } from "./chain.js";
import { dataHashOf, isDataOf, normalizeText, textValue, type Statement } from "./data.js";
import { describeHand } from "./describe.js";
import { aHandGuardAbi, aHandGuardFactoryAbi } from "./abi-guard.js";
import { type GuardEns, type HandNameRecords, type ModRecords } from "./ens.js";
import { AWARD_TYPES, GUARD_LIMITS, GUARD_STATEMENT, HELD_TYPES, MOD_NAME, MOD_SHARE_BPS, PICK_TYPES, guardDomain, handName } from "./guard-names.js";
import { encodeLive, openLink, shake, type Attachments, type LinkOptions, type OpenedLink } from "./link.js";
import { BPS, type Eip712Domain, type Hand } from "./types.js";
import type { QuoteCheck } from "./quote.js";

/**
 * The helper's side of a guarded Hand (a Hand with a mod): what the Hand's description says, the
 * words a guarded answer commits to, the mod's signatures, and `checkSealTarget`, the check
 * an app runs before it seals an answer to the mod.
 *
 * A guarded Hand is raised by the asker's own guard clone G (raiser = G), with `terms.mod`
 * = K, the mod's instance key. Its description (describe.ts lists, extended) names:
 *
 *   guard      G, as a 32-byte word
 *   mod      textValue(MOD_NAME): the mod this build trusts, by name
 *   mod.k1   K, as a 32-byte word: every signed body about this Hand is checked against it,
 *              never against the current `ahand.instance`
 *   inbox.n1   N, the mod's Nostr key: answers are sealed to it
 *   reveal.n1  R, the asker's reveal key
 *   rule.hash  keccak256(ruleSalt ‖ rule JSON)
 *   rule.public  textValue of the public rule's JSON text, which rides with the description
 *   author     O, the asker's account, as a 32-byte word
 */

/** An address as a statement's 32-byte word. */
export function addressWord(address: Address): Hex {
  return pad(address.toLowerCase() as Hex, { size: 32 });
}

function addressOfWord(word: Hex | undefined): Address | undefined {
  return word && /^0x0{24}[0-9a-fA-F]{40}$/.test(word) ? getAddress(`0x${word.slice(26)}`) : undefined;
}

/** The mod statement's value: textValue of the mod's name (guard-names.ts). */
export const MOD_VALUE: Hex = textValue(MOD_NAME);

/** What a guarded Hand's description says. */
export interface GuardDescription {
  guard: Address;
  /** Whether `mod` names the pinned mod (MOD_NAME); any other mod is refused. */
  modIsOurs: boolean;
  k: Address;
  inbox: Hex;
  reveal: Hex;
  ruleHash: Hex;
  /** The public rule's JSON text, exactly as hashed. */
  rulePublicText: string;
  rulePublic: PublicRule;
  author?: Address;
  /** The whole root list (what POST /v1/rules seals). */
  statements: Statement[];
}

/** What a guarded Hand's description is built from: the asker's words and the guard's keys. */
export interface GuardedDescription {
  title: string;
  content?: string;
  guard: Address;
  k: Address;
  /** N, the mod's Nostr key. */
  inbox: Hex;
  /** R, the asker's reveal key. */
  reveal: Hex;
  ruleHash: Hex;
  /** The public rule's JSON text, exactly as it will be hashed and shown. */
  rulePublicText: string;
  author: Address;
}

/**
 * A guarded Hand's description, public: the root list (describe.ts's public list and the guard's
 * statements) and every text, all before `#`. The dataHash is what G.raise gives Core.
 */
export function describeGuarded(d: GuardedDescription): { dataHash: Hex; statements: Statement[]; publicPart: Attachments; shape: "described" } {
  const base = describeHand({ mode: "public", title: d.title, ...(d.content ? { content: d.content } : {}), inbox: d.inbox });
  const list: Statement[] = [
    ...(base.publicPart?.statements?.[0] ?? []),
    { name: GUARD_STATEMENT.guard, value: addressWord(d.guard) },
    { name: GUARD_STATEMENT.mod, value: MOD_VALUE },
    { name: GUARD_STATEMENT.modKey, value: addressWord(d.k) },
    { name: GUARD_STATEMENT.reveal, value: d.reveal.toLowerCase() as Hex },
    { name: GUARD_STATEMENT.ruleHash, value: d.ruleHash.toLowerCase() as Hex },
    { name: GUARD_STATEMENT.rulePublic, value: textValue(d.rulePublicText) },
    { name: GUARD_STATEMENT.author, value: addressWord(d.author) },
  ];
  return { dataHash: dataHashOf(list), statements: list, publicPart: { statements: [list], texts: [...(base.publicPart?.texts ?? []), normalizeText(d.rulePublicText)] }, shape: "described" };
}

/**
 * The live link a guarded Hand is published with: the root link passed on once, as any shaker
 * passes a link on (link.ts `shake`: a fresh seed, a Shake signed by the root key), to the mod's
 * J_id, keeping MOD_SHARE_BPS. Helpers answer the link at that next key, so every Give claims at
 * most 10000 − MOD_SHARE_BPS and Core pays the mod its share at the thank, and only then.
 * `seed` is the root key's; the published link carries the next one only.
 */
export async function encodeGuardedLive(route: { domain: Eip712Domain; hand: Hand; seed: Hex; jId: Address }, options: LinkOptions = {}): Promise<Uint8Array> {
  const root = await encodeLive({ domain: route.domain, hand: route.hand, signedShakes: [], seed: route.seed }, options);
  const opened = await openLink(root, async () => route.hand, options);
  const { link } = await shake(opened, { payee: route.jId, nextClaimBps: BPS - MOD_SHARE_BPS }, options);
  return link;
}

/** Whether a Hand's description names a guard: the one sign an app needs to take the guarded path. */
export function isGuarded(opened: Pick<OpenedLink, "hand" | "ofHand">): boolean {
  const root = opened.ofHand.statements.find((list) => isDataOf(opened.hand.dataHash, list));
  return !!root?.some((statement) => statement.name === GUARD_STATEMENT.guard);
}

const SLOT_KINDS = ["name", "number", "word"];
const chars = (text: string) => Array.from(text).length;

/**
 * Parses and checks the shape of a public rule's JSON text (version 2: the question, one to five
 * checks of at most 160 characters, whether a contact is asked, none to two hidden facts each with
 * its label of at most 80 characters and its kind, and `consent` and `seeksPerson` only as true);
 * throws on anything else.
 */
export function parsePublicRule(text: string): PublicRule {
  const rule = JSON.parse(text) as PublicRule;
  if (!rule || rule.v !== 2 || typeof rule.question !== "string") throw new Error("public rule: bad shape");
  if (!Array.isArray(rule.checks) || rule.checks.length < 1 || rule.checks.length > 5) throw new Error("public rule: one to five checks");
  for (const [i, check] of rule.checks.entries())
    if (check?.id !== `c${i + 1}` || typeof check.text !== "string" || check.text.trim() === "" || chars(check.text) > 160) throw new Error("public rule: bad check");
  if (typeof rule.contact !== "boolean") throw new Error("public rule: bad contact");
  if (!Array.isArray(rule.slots) || rule.slots.length > 2) throw new Error("public rule: at most two hidden facts");
  for (const [i, slot] of rule.slots.entries()) {
    if (slot?.id !== `h${i + 1}` || !SLOT_KINDS.includes(slot.kind)) throw new Error("public rule: bad slot");
    if (typeof slot.label !== "string" || slot.label.trim() === "" || chars(slot.label) > 80) throw new Error("public rule: bad slot label");
  }
  if (!Number.isSafeInteger(rule.deadline) || typeof rule.autoAward !== "boolean") throw new Error("public rule: bad deadline");
  if (rule.consent !== undefined && rule.consent !== true) throw new Error("public rule: bad consent");
  if (rule.seeksPerson !== undefined && rule.seeksPerson !== true) throw new Error("public rule: bad seeksPerson");
  return rule;
}

/** The most a card may disclose about one answer, in bits: the mod refuses a rule over it. */
export const DISCLOSURE_CAP_BITS = 14;

/**
 * The bound, in bits, on what one card can tell the raiser about an answer before payment: each
 * check met, not met or unclear, who speaks (four ways), a contact found or not (when the rule
 * asks one), the hidden facts right or not (when it has them), the person's consent (three ways,
 * when it names one), and a handful of fail and can't-verify reasons. Counters (order, hops,
 * copies, wrong guesses before it) come from the sender, not the answer's content, and are apart.
 * The mod counts the exact number by enumerating its verdict function (apps/mod/src/leak.ts
 * `contentBits`) and holds it under this.
 */
export function disclosureBits(rule: Pick<PublicRule, "checks" | "contact" | "slots" | "consent">): number {
  const vectors = 3 ** rule.checks.length * 4 + 8;
  return Math.log2(vectors * (rule.contact ? 2 : 1) * (rule.slots.length > 0 ? 2 : 1) * (rule.consent ? 3 : 1));
}

/**
 * The guarded description from the Hand's root list, or a reason it is not one. Only the list
 * that hashes to the dataHash Core keeps is read.
 */
export function readGuardDescription(opened: Pick<OpenedLink, "hand" | "ofHand">): GuardDescription | { missing: string } {
  const root = opened.ofHand.statements.find((list) => isDataOf(opened.hand.dataHash, list));
  if (!root) return { missing: "description" };
  const value = (name: string) => root.find((statement) => statement.name === name)?.value;
  const guard = addressOfWord(value(GUARD_STATEMENT.guard));
  const k = addressOfWord(value(GUARD_STATEMENT.modKey));
  const inbox = value(GUARD_STATEMENT.inbox);
  const reveal = value(GUARD_STATEMENT.reveal);
  const ruleHash = value(GUARD_STATEMENT.ruleHash);
  const publicValue = value(GUARD_STATEMENT.rulePublic);
  const mod = value(GUARD_STATEMENT.mod);
  if (!guard) return { missing: GUARD_STATEMENT.guard };
  if (!mod) return { missing: GUARD_STATEMENT.mod };
  if (!k) return { missing: GUARD_STATEMENT.modKey };
  if (!inbox) return { missing: GUARD_STATEMENT.inbox };
  if (!reveal) return { missing: GUARD_STATEMENT.reveal };
  if (!ruleHash) return { missing: GUARD_STATEMENT.ruleHash };
  const rulePublicText = publicValue && opened.ofHand.texts.find((text) => textValue(text) === publicValue.toLowerCase());
  if (!rulePublicText) return { missing: GUARD_STATEMENT.rulePublic };
  let rulePublic: PublicRule;
  try {
    rulePublic = parsePublicRule(rulePublicText);
  } catch {
    return { missing: GUARD_STATEMENT.rulePublic };
  }
  const author = addressOfWord(value(GUARD_STATEMENT.author));
  return {
    guard,
    modIsOurs: mod.toLowerCase() === MOD_VALUE,
    k,
    inbox: inbox.toLowerCase() as Hex,
    reveal: reveal.toLowerCase() as Hex,
    ruleHash: ruleHash.toLowerCase() as Hex,
    rulePublicText,
    rulePublic,
    ...(author ? { author } : {}),
    statements: root,
  };
}

/**
 * The words a guarded answer commits to: the text, a blank line, then one line per slot in the
 * slots' order, `[h1] value`, each part normalised (NFC, LF) and trimmed. The mod checks `isAnswerOf(give.dataHash, words, salt)` with
 * the same function, so the helper's app and the mod cannot disagree on a byte.
 */
export function guardedWords(text: string, fields: Partial<Record<string, string>>): string {
  // Trimmed, as the mod trims: a stray space at either end never makes an honest answer "not the Give's".
  const norm = (value: string) => normalizeText(value).trim();
  const lines = Object.keys(fields)
    .filter((slot) => fields[slot] !== undefined)
    .sort()
    .map((slot) => `[${slot}] ${norm(fields[slot] as string)}`);
  // No slot at all (a passer who knows no fact): the text alone, with no blank lines after it.
  return lines.length ? `${norm(text)}\n\n${lines.join("\n")}` : norm(text);
}

/** A slot value as a helper's field keeps it: one line, trimmed, at most 32 characters. */
export function slotValue(typed: string): string {
  return normalizeText(typed).replace(/\s+/g, " ").trim();
}

/**
 * Every field a card can carry, in the order the helper's line lists them (§7.6): the verdict,
 * each of the rule's checks met, not met or unclear, whether a contact was found (when the rule
 * asks), whether the hidden facts were right (when it has them), who speaks, commands to the mod,
 * whether it tells where another person is now, hops, order of arrival, copies and wrong guesses
 * before it, code or model. The checks are the rule's own. Nothing outside this list reaches the
 * raiser before payment.
 *
 * "whereabouts": an answer that tells where a private person other than the writer can be found
 * now (an address, a phone, a handle, a workplace, a place described) is shown to the raiser only as
 * that, and the mod relays no thank for it: only the person may say where they are. Only on a Hand
 * whose rule seeks a person (the mod's signed status, `HandBody.seeksPerson`): the helper sees this
 * line before answering there, and on any other Hand a provider's contact is the answer.
 */
export type CardField =
  | "verdict"
  | { check: Check }
  | "contact"
  | "facts"
  | "speaker"
  | "commands"
  | "whereabouts"
  | "hops"
  | "order"
  | "copies"
  | "wrongGuesses"
  | "mode";

/** `seeksPerson`: whether the Hand's rule seeks a person, as the mod's status says; unknown counts as yes. */
export function cardFields(rule: PublicRule, seeksPerson = true): CardField[] {
  return [
    "verdict",
    ...rule.checks.map((check) => ({ check })),
    ...(rule.contact ? (["contact"] as const) : []),
    ...(rule.slots.length > 0 ? (["facts"] as const) : []),
    "speaker",
    "commands",
    ...(seeksPerson || rule.seeksPerson === true ? (["whereabouts"] as const) : []),
    "hops",
    "order",
    "copies",
    "wrongGuesses",
    "mode",
  ];
}

/** The slots a helper fills, in order. */
export function slotsOf(rule: PublicRule): SlotId[] {
  return rule.slots.map((slot) => slot.id).sort() as SlotId[];
}

// ---------------------------------------------------------------------------------------------
// Signatures
// ---------------------------------------------------------------------------------------------

/**
 * The body of a signed answer, parsed, if K signed it; else undefined. A body about a Hand must
 * name that Hand. K is the Hand's `mod.k1`, never the current `ahand.instance`.
 */
export async function openSigned<T>(signed: Signed<T>, k: Address, hand?: { chainId: number; handId: bigint }): Promise<T | undefined> {
  if (!signed || typeof signed.body !== "string" || typeof signed.sig !== "string") return undefined;
  let signer: Address;
  try {
    signer = await recoverMessageAddress({ message: signed.body, signature: signed.sig });
  } catch {
    return undefined;
  }
  if (!isAddressEqual(signer, k)) return undefined;
  let body: T;
  try {
    body = JSON.parse(signed.body) as T;
  } catch {
    return undefined;
  }
  if (hand) {
    const scoped = body as { chainId?: number; handId?: string };
    if (scoped.chainId !== hand.chainId || scoped.handId !== hand.handId.toString()) return undefined;
  }
  return body;
}

export function pickTypedData(chainId: number, guard: Address, pick: { handId: bigint; giveHash: Hex; cardsHash: Hex }) {
  return { domain: guardDomain(chainId, guard), types: PICK_TYPES, primaryType: "Pick" as const, message: pick };
}

export function awardTypedData(chainId: number, guard: Address, award: { handId: bigint; giveHash: Hex; cardsHash: Hex }) {
  return { domain: guardDomain(chainId, guard), types: AWARD_TYPES, primaryType: "Award" as const, message: award };
}

export function heldTypedData(chainId: number, guard: Address, held: { handId: bigint; giveHash: Hex; seq: bigint; baseBlock: bigint }) {
  return { domain: guardDomain(chainId, guard), types: HELD_TYPES, primaryType: "Held" as const, message: held };
}

/** Whether a Held body is K's receipt for this Give on this Hand's guard. */
export async function checkHeld(body: HeldBody, expect: { chainId: number; guard: Address; handId: bigint; giveHash: Hex; k: Address }): Promise<boolean> {
  try {
    if (body.chainId !== expect.chainId || body.handId !== expect.handId.toString()) return false;
    if (!isAddressEqual(body.guard, expect.guard) || body.held.giveHash.toLowerCase() !== expect.giveHash.toLowerCase()) return false;
    if (body.held.handId !== expect.handId.toString()) return false;
    const digest = hashTypedData(heldTypedData(expect.chainId, expect.guard, { handId: expect.handId, giveHash: expect.giveHash, seq: BigInt(body.held.seq), baseBlock: BigInt(body.held.baseBlock) }));
    return isAddressEqual(await recoverAddress({ hash: digest, signature: body.heldSig }), expect.k);
  } catch {
    return false;
  }
}

/**
 * Whether the mod's address (from its records) is one an app lets its pages reach: a pattern of
 * `guard.endpoints` (`https://*.<gateway>.phala.network`, or an exact origin). One outside them is
 * refused before anything is asked of it.
 */
export function endpointAllowed(url: string, patterns: readonly string[]): boolean {
  let origin: URL;
  try {
    origin = new URL(url);
  } catch {
    return false;
  }
  return patterns.some((pattern) => {
    const wild = pattern.match(/^(https?):\/\/\*\.(.+?)\/?$/);
    if (wild) return origin.protocol === `${wild[1]}:` && origin.hostname.endsWith(`.${wild[2]}`) && origin.port === "";
    try {
      return new URL(pattern).origin === origin.origin;
    } catch {
      return false;
    }
  });
}

/** The 45 bytes of an EIP-1167 clone of `impl`. */
export function cloneCodeOf(impl: Address): Hex {
  return `0x363d3d373d3d3d363d73${impl.slice(2).toLowerCase()}5af43d82803e903d91602b57fd5bf3`;
}

// ---------------------------------------------------------------------------------------------
// checkSealTarget
// ---------------------------------------------------------------------------------------------

/**
 * pass: green. wait: yellow, not a refusal. operator: line 3 on a stand only. fail: red, nothing is
 * sent. not-run: the line was not run. Without a `why`, the check stopped at a red line before it;
 * with a `why`, this build never runs the line (line 6 with pinned records: `names-off`), and
 * that is not a refusal.
 */
export type LineState = "pass" | "wait" | "operator" | "fail" | "not-run";

export const LINE_NAMES = ["hand", "ens", "quote", "mod", "rule", "name", "learns", "seal"] as const;
export type LineName = (typeof LINE_NAMES)[number];

/** One line of the check: what it read, where and at which block, and why it is not green. */
export interface CheckLine {
  n: number;
  name: LineName;
  state: LineState;
  /** A code saying why it is not green (`e.g. "deadline-passed"`). */
  why?: string;
  /** What it read, as short exact values for the lens. */
  facts: Record<string, string>;
  /** The block it was read at. Absent on a line that read no chain (line 2 with pinned records). */
  at?: { chain: "base" | "sepolia"; block: string };
}

/** What a passed check hands the sealing step. */
export interface SealTarget {
  chainId: number;
  handId: bigint;
  core: Address;
  guard: Address;
  k: Address;
  /** N: where the answer is sealed. */
  inbox: Hex;
  /** The mod's base URL. */
  endpoint: string;
  rule: PublicRule;
  slots: SlotId[];
  cardFields: CardField[];
  /** The rule seeks a person, by the mod's signed status (true when the status does not say). */
  seeksPerson: boolean;
  deadline: number;
}

export interface SealCheck {
  ok: boolean;
  lines: CheckLine[];
  target?: SealTarget;
}

export interface SealCheckInput {
  opened: Pick<OpenedLink, "hand" | "ofHand" | "domain">;
  /** A client of the Hand's chain (Base). */
  base: PublicClient;
  /** Where the mod's records come from: ENS (`sepoliaEns`), the build's configuration (`pinnedEns`), or a stand's fixture. */
  ens: GuardEns;
  /** Line 3: the quote's check (quote.ts `checkQuote`), given the mod's URL and what its records say. */
  quote: (endpoint: string, ens: ModRecords) => Promise<QuoteCheck>;
  /**
   * The app's allowed addresses for the mod (`guard.endpoints` of its configuration, `endpointAllowed`
   * patterns): an `agent-endpoint[web]` outside them is a red line 2, said plainly, before the page's
   * CSP would refuse it. Absent: any https address.
   */
  endpoints?: readonly string[];
  /** A stand: line 3 may be "operator", and the records may be a fixture. Never on a public site, where they are ENS's or pinned. */
  stand?: boolean;
  fetch?: typeof fetch;
}

const not = (n: number, name: LineName): CheckLine => ({ n, name, state: "not-run", facts: {} });

/** The mod's URL without a trailing slash. */
function baseUrl(url: string): string {
  return url.replace(/\/+$/, "");
}

/**
 * Lines 1–7 of §8.3 in order; line 8 (seal) is `ready` when they pass and is the sealing step's
 * own. Each line is shown. The first red line stops the check: the lines after it are not run.
 * Both Sepolia RPCs failing is a red line 2.
 *
 * With pinned records (ens.ts `pinnedEns`) nothing is read from ENS. Line 2 holds the same values
 * against the Hand, taken from the build's configuration: its facts say `source: pinned` and it
 * names no block. Line 6 is not run, `not-run` with why `names-off`: a Hand has no name there,
 * and the status is read from the mod's pinned endpoint.
 */
export async function checkSealTarget(input: SealCheckInput): Promise<SealCheck> {
  const { opened, base } = input;
  const fetcher = input.fetch ?? fetch;
  const chainId = opened.domain.chainId;
  const core = opened.domain.verifyingContract;
  const handId = opened.hand.handId;
  const lines: CheckLine[] = LINE_NAMES.map((name, i) => not(i + 1, name));
  const stop = (): SealCheck => ({ ok: false, lines });
  const set = (n: number, line: Omit<CheckLine, "n" | "name">) => {
    lines[n - 1] = { n, name: LINE_NAMES[n - 1], ...line };
    return line.state !== "fail";
  };
  const fail = (n: number, why: string, facts: Record<string, string> = {}, at?: CheckLine["at"]) => set(n, { state: "fail", why, facts, ...(at ? { at } : {}) });

  // The description first: without it there is nothing to check against.
  const said = readGuardDescription(opened);
  if ("missing" in said) {
    fail(1, `description-${said.missing}`);
    return stop();
  }

  // Line 2's records are needed by line 1 (the factory and its IMPL): read them first, show them second.
  let records: ModRecords | undefined;
  let ensError: string | undefined;
  const pinned = input.ens.source === "pinned";
  if (input.ens.source === "fixture" && !input.stand) ensError = "fixture-off-stand";
  else {
    try {
      records = await input.ens.mod(chainId);
    } catch {
      ensError = pinned ? "records-unreadable" : "sepolia-unreachable";
    }
  }

  // 1. The Hand.
  let deadline = 0;
  let terms: { mod: Address; deadline: number; autoAward: boolean; ruleHash: Hex };
  let coreHand: Awaited<ReturnType<typeof readHand>>["coreHand"];
  {
    let now: { number: bigint; timestamp: number };
    try {
      const block = await base.getBlock({ blockTag: "latest" });
      now = { number: block.number as bigint, timestamp: Number(block.timestamp) };
      const read = await readHand(base, core, handId);
      coreHand = read.coreHand;
      const state = read.stateAt(now.timestamp);
      const t = await base.readContract({ address: said.guard, abi: aHandGuardAbi, functionName: "terms", args: [handId] });
      terms = { mod: t.mod, deadline: Number(t.deadline), autoAward: t.autoAward, ruleHash: t.ruleHash };
      deadline = terms.deadline;
      const at = { chain: "base" as const, block: now.number.toString() };
      const facts = { state, raiser: coreHand.raiser, guard: said.guard, deadline: String(deadline), blockTime: String(now.timestamp) };
      if (state !== "open") return fail(1, `hand-${state}`, facts, at), stop();
      if (now.timestamp >= deadline) return fail(1, "deadline-passed", facts, at), stop();
      if (!isAddressEqual(coreHand.raiser, said.guard)) return fail(1, "raiser-not-guard", facts, at), stop();
      const factory = records?.factory;
      if (!factory) return fail(1, ensError ?? "no-factory", facts, at), stop();
      const [impl, isGuard, code] = await Promise.all([
        base.readContract({ address: factory, abi: aHandGuardFactoryAbi, functionName: "IMPL" }),
        base.readContract({ address: factory, abi: aHandGuardFactoryAbi, functionName: "isGuard", args: [said.guard] }),
        base.getCode({ address: said.guard }),
      ]);
      const allFacts = { ...facts, factory, impl };
      if (!isGuard) return fail(1, "not-a-guard", allFacts, at), stop();
      if ((code ?? "0x").toLowerCase() !== cloneCodeOf(impl)) return fail(1, "guard-code", allFacts, at), stop();
      set(1, { state: "pass", facts: allFacts, at });
    } catch {
      return fail(1, "base-unreachable"), stop();
    }
  }

  // 2. The mod's records: ENS's, or the build's pinned ones.
  if (!records) return fail(2, ensError ?? "sepolia-unreachable"), stop();
  {
    // Pinned records were read from no chain: the line then names no block.
    const at = records.block === undefined ? undefined : { chain: "sepolia" as const, block: records.block.toString() };
    const facts: Record<string, string> = { source: input.ens.source, mod: MOD_NAME };
    if (records.jId) facts.jId = records.jId;
    if (records.endpoint) facts.endpoint = records.endpoint;
    if (records.core) facts.core = records.core;
    if (records.token) facts.token = records.token;
    if (records.factory) facts.factory = records.factory;
    if (!said.modIsOurs) return fail(2, "mod-not-ours", facts, at), stop();
    if (!records.jId) return fail(2, "no-mod-address", facts, at), stop();
    if (!records.endpoint || !/^https?:\/\//.test(records.endpoint)) return fail(2, "no-endpoint", facts, at), stop();
    if (input.endpoints && !endpointAllowed(records.endpoint, input.endpoints)) return fail(2, "endpoint-not-allowed", facts, at), stop();
    // Core in the records is the link's own EIP-712 domain: shown, the real check is the quote's.
    if (!records.core || !isAddressEqual(records.core, core)) return fail(2, "core-mismatch", facts, at), stop();
    if (!records.token || !isAddressEqual(records.token, coreHand.token)) return fail(2, "token-mismatch", facts, at), stop();
    // ENS's records are read per chain (Core is ahand.eth's address for it); pinned ones are of one chain only, and must say which.
    if (pinned ? records.factoryChain !== chainId : records.factoryChain !== undefined && records.factoryChain !== chainId) return fail(2, "guards-chain", facts, at), stop();
    set(2, { state: "pass", facts, ...(at ? { at } : {}) });
  }

  // 3. The quote: binds K, N and J_id to the measured image.
  let k: Address;
  let n: Hex;
  /** C, when line 3 passed on a TEE quote. */
  let measured: string | undefined;
  {
    let quote: QuoteCheck;
    try {
      quote = await input.quote(baseUrl(records.endpoint as string), records);
    } catch {
      return fail(3, "mod-unreachable"), stop();
    }
    if (quote.state === "fail") return fail(3, quote.why ?? "quote", quote.facts), stop();
    if (quote.state === "operator" && !input.stand) return fail(3, "operator", quote.facts), stop();
    if (!isAddressEqual(quote.jId, records.jId as Address)) return fail(3, "jid-mismatch", { ...quote.facts, jId: quote.jId }), stop();
    k = quote.k;
    n = quote.n;
    if (quote.state === "pass") measured = quote.facts.compose;
    set(3, { state: quote.state, facts: quote.facts, ...(quote.why ? { why: quote.why } : {}) });
  }

  // 4. The Hand and the mod: one K everywhere, N, the rule's hash, the guard's thresholds.
  {
    const facts = { mod: terms.mod, k1: said.k, k, inbox: said.inbox, n, ruleHash: terms.ruleHash, reward: coreHand.reward.toString(), minClaimBps: String(coreHand.minClaimBps), expiry: String(coreHand.expiry) };
    if (!isAddressEqual(terms.mod, said.k) || !isAddressEqual(said.k, k)) return fail(4, "mod-key", facts), stop();
    if (said.inbox !== n.toLowerCase()) return fail(4, "inbox", facts), stop();
    if (terms.ruleHash.toLowerCase() !== said.ruleHash) return fail(4, "rule-hash", facts), stop();
    if (coreHand.reward < GUARD_LIMITS.minReward || coreHand.minClaimBps < GUARD_LIMITS.floorBps || deadline + GUARD_LIMITS.minAwardWindowSeconds > coreHand.expiry) return fail(4, "thresholds", facts), stop();
    if (said.rulePublic.deadline !== deadline || said.rulePublic.autoAward !== terms.autoAward) return fail(4, "public-rule-terms", facts), stop();
    set(4, { state: "pass", facts });
  }

  // 6 before 5: once the Hand has a name, its status is read through that name only.
  let statusUrl = `${baseUrl(records.endpoint as string)}/v1/hands/${chainId}/${handId}`;
  {
    if (pinned) {
      // No names with pinned records: the line is not run, and says so; nothing is waited for.
      set(6, { state: "not-run", why: "names-off", facts: {} });
    } else if (!records.spawner) {
      set(6, { state: "wait", why: "no-spawner", facts: {} });
    } else {
      let name: HandNameRecords | undefined;
      try {
        name = await input.ens.handName(records.spawner, chainId, handId);
      } catch {
        // Both RPCs failed, or the name's own resolver refused a read: never a default.
        return fail(6, "name-read"), stop();
      }
      if (!name) set(6, { state: "wait", why: "waiting-name", facts: { spawner: records.spawner } });
      else {
        const at = { chain: "sepolia" as const, block: name.block.toString() };
        const facts: Record<string, string> = { name: name.name, resolver: name.resolver, spawned: name.spawned, modRegistry: name.modRegistry, expiry: String(name.expiry) };
        if (name.modRegistry === zeroAddress) return fail(6, "no-mod-registry", facts, at), stop();
        // The spawner names Hands of this Core only, and under the label made from it.
        if (!isAddressEqual(name.spawnerCore, core)) return fail(6, "spawner-core", { ...facts, spawnerCore: name.spawnerCore }, at), stop();
        if (name.name !== handName(chainId, core, handId)) return fail(6, "name-label", facts, at), stop();
        if (!isAddressEqual(name.resolver, name.spawned)) return fail(6, "resolver-changed", facts, at), stop();
        if (name.expiry !== coreHand.expiry) return fail(6, "name-expiry", facts, at), stop();
        if (!name.k || !isAddressEqual(name.k, k)) return fail(6, "name-k", facts, at), stop();
        if (!name.guard || !isAddressEqual(name.guard, said.guard)) return fail(6, "name-guard", facts, at), stop();
        if (!name.inbox || !name.inbox.toLowerCase().includes(n.slice(2).toLowerCase())) return fail(6, "name-inbox", facts, at), stop();
        if (!name.rule || !name.rule.toLowerCase().includes(said.ruleHash.slice(2))) return fail(6, "name-rule", facts, at), stop();
        // The name is this Hand's, on this Core: a Core redeployed on the same chain restarts its ids.
        if (name.hand?.toLowerCase() !== `eip155:${chainId}:${core.toLowerCase()}/${handId}`) return fail(6, "name-hand", { ...facts, hand: name.hand ?? "" }, at), stop();
        // Served by the mod the quote measured: the name's compose is the quote's C (a TEE pass only).
        if (measured && name.compose?.toLowerCase().replace(/^0x/, "") !== measured.toLowerCase().replace(/^0x/, "")) return fail(6, "name-compose", { ...facts, compose: name.compose ?? "" }, at), stop();
        if (!name.endpoint || !/^https?:\/\//.test(name.endpoint)) return fail(6, "name-endpoint", facts, at), stop();
        if (input.endpoints && !endpointAllowed(name.endpoint, input.endpoints)) return fail(6, "endpoint-not-allowed", facts, at), stop();
        statusUrl = baseUrl(name.endpoint);
        set(6, { state: "pass", facts, at });
      }
    }
  }

  // 5. The rule is accepted: a status signed by K, which also says whether the rule seeks a person.
  let seeksPerson = true;
  {
    let body: HandBody | undefined;
    try {
      const answer = await fetcher(statusUrl);
      if (answer.ok) body = await openSigned<HandBody>((await answer.json()) as Signed<HandBody>, k, { chainId, handId });
    } catch {
      return fail(5, "mod-unreachable", { url: statusUrl }), stop();
    }
    if (!body) return fail(5, "status-signature", { url: statusUrl }), stop();
    const facts = { url: statusUrl, status: body.status, ruleAccepted: String(body.ruleAccepted) };
    if (!body.ruleAccepted) return fail(5, "rule-not-accepted", facts), stop();
    if (body.status !== "open") return fail(5, `status-${body.status}`, facts), stop();
    seeksPerson = body.seeksPerson !== false;
    set(5, { state: "pass", facts });
  }

  // 7. What the raiser will learn: the public rule's card fields, shown before the button: how many
  // checks, whether a contact and hidden facts count, whether another person's whereabouts are held
  // back, and the bound in bits on what a card tells.
  const fields = cardFields(said.rulePublic, seeksPerson);
  const bits = disclosureBits(said.rulePublic);
  if (bits > DISCLOSURE_CAP_BITS) return fail(7, "discloses-too-much", { bits: bits.toFixed(1) }), stop();
  set(7, {
    state: "pass",
    facts: {
      checks: String(said.rulePublic.checks.length),
      contact: said.rulePublic.contact ? "asked" : "not asked",
      slots: slotsOf(said.rulePublic).join(","),
      bits: bits.toFixed(1),
    },
  });

  // 8. Sealing is the next step's: ready.
  set(8, { state: "wait", why: "ready", facts: { inbox: n } });

  return {
    ok: true,
    lines,
    target: {
      chainId,
      handId,
      core,
      guard: said.guard,
      k,
      inbox: n.toLowerCase() as Hex,
      endpoint: baseUrl(records.endpoint as string),
      rule: said.rulePublic,
      slots: slotsOf(said.rulePublic),
      cardFields: fields,
      seeksPerson,
      deadline,
    },
  };
}

/** keccak256(ruleSalt ‖ UTF-8 of the rule's JSON text): what `terms.ruleHash` and `rule.hash` hold. */
export function ruleHashOf(ruleSalt: Hex, ruleText: string): Hex {
  return keccak256(new Uint8Array([...hexBytes(ruleSalt), ...stringToBytes(ruleText)]));
}

function hexBytes(hex: Hex): Uint8Array {
  const clean = hex.slice(2);
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/**
 * Line 8's receipt: `GET <endpoint>/v1/held/<giveHash>`, K's signed body and K's EIP-712 `Held`.
 * Undefined while the mod has not taken the answer (404), or when what it gave is not K's.
 */
export async function fetchHeld(target: Pick<SealTarget, "endpoint" | "chainId" | "handId" | "guard" | "k">, giveHash: Hex, fetcher: typeof fetch = fetch): Promise<HeldBody | undefined> {
  const answer = await fetcher(`${target.endpoint}/v1/held/${giveHash}`);
  if (answer.status === 404) return undefined;
  if (!answer.ok) throw new Error(`held: ${answer.status}`);
  const body = await openSigned<HeldBody>((await answer.json()) as Signed<HeldBody>, target.k, { chainId: target.chainId, handId: target.handId });
  if (!body) return undefined;
  return (await checkHeld(body, { chainId: target.chainId, guard: target.guard, handId: target.handId, giveHash, k: target.k })) ? body : undefined;
}
