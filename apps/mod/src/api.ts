/**
 * The mod's HTTP interface: the types the service, the SDK, the CLI and the page share.
 * Types and fixed strings only; no code that does anything.
 *
 * The mod runs in a TDX enclave. Its instance keys live in RAM only:
 *   K   an EVM key: signs every response body, `Held`, `Award` and the `ahand.instance` record;
 *       it is `terms.mod` of the guard and the `mod.k1` statement of the Hand.
 *   N   a Nostr key: answers and rules are sealed to it; it is the `inbox.n1` statement.
 * J_id is the mod's gas key (from the encrypted env): `addr(60)` of mod.ahand.eth.
 * R is the asker's reveal key (`reveal.n1`): cards and the paid words are sealed to it.
 *
 * Wire conventions:
 *   - a uint256 (a Hand's id, an amount) is decimal digits in a string; a block number or a
 *     count is a JSON number;
 *   - addresses and hashes are 0x hex; Nostr keys are 32-byte x-only keys as 0x hex;
 *   - every 200 answer is a `Signed` body (below); a 404 is `{ error: "not-found" }`, unsigned.
 *
 * Paths (CORS for https://*.ahand.in and localhost):
 *   GET  /v1/info                    Signed<InfoBody>
 *   GET  /v1/attest?nonce=0x…32      Signed<AttestBody>
 *   POST /v1/rules                   RulesRequest      → Signed<RulesBody>
 *   GET  /v1/hands/:chain/:id        Signed<HandBody>
 *   GET  /v1/hands/:chain/:id/cards  Signed<CardsBody>  (opens to CardsPlain with R)
 *        needs `Authorization: Nostr <NIP-98 event signed by R>` (u = the full URL, method GET,
 *        created_at within 120 s), else 401; the plaintext is padded to 16384 bytes
 *   GET  /v1/held/:giveHash          Signed<HeldBody> or 404
 *   POST /v1/pick                    PickRequest       → Signed<PickBody>
 *   POST /v1/award/:chain/:id        (no body)         → Signed<AwardBody>
 *   POST /v1/precheck                PrecheckRequest   → Signed<PrecheckBody>   (step C6)
 *   POST /v1/suggest                 SuggestRequest    → Signed<SuggestBody>    (before the raise)
 *   POST /v1/gate                    GateRequest       → Signed<GateBody>       (before the raise)
 *   GET  /v1/mine/:chain/:id?give=0x…32  Signed<MineBody>  (opens to MinePlain with the helper's key)
 *        needs a NIP-98 header signed by the answer's own `replyTo` (u = the full URL with its
 *        query), else 401; a Give that is not held, or not that key's, is the same 404
 */
import type { Address, Hex } from "viem";

import type { Statement } from "@ahand/sdk";

/** Decimal digits of a uint256 (a Hand's id, an amount in the token's smallest unit). */
export type Decimal = string;

/** The API's path prefix. */
export const API_VERSION = "v1" as const;

/** The path patterns, as the service routes them. */
export const PATHS = {
  info: "/v1/info",
  attest: "/v1/attest",
  rules: "/v1/rules",
  hand: "/v1/hands/:chain/:id",
  cards: "/v1/hands/:chain/:id/cards",
  held: "/v1/held/:giveHash",
  pick: "/v1/pick",
  award: "/v1/award/:chain/:id",
  precheck: "/v1/precheck",
  suggest: "/v1/suggest",
  gate: "/v1/gate",
  mine: "/v1/mine/:chain/:id",
} as const;

// ---------------------------------------------------------------------------------------------
// Signed bodies
// ---------------------------------------------------------------------------------------------

/**
 * Every answer the mod gives. `body` is JSON text; `sig` is K's EIP-191 `personal_sign`
 * over that string exactly as sent (65 bytes, r ‖ s ‖ v), so no canonical JSON is needed.
 * A reader parses `body` only after the signature recovers to the K it trusts for that Hand:
 * `terms(id).mod` on chain, equal to the Hand's `mod.k1`, never the current
 * `ahand.instance`. A body about a Hand names its `chainId` and `handId`, so it cannot be shown
 * for another Hand. The type parameter says what `body` parses to; it is not on the wire.
 */
export interface Signed<T> {
  body: string;
  sig: Hex;
  /** Not on the wire: what `body` parses to. */
  readonly __body?: T;
}

/** Fields every body about one Hand carries. */
export interface HandScoped {
  chainId: number;
  handId: Decimal;
}

// ---------------------------------------------------------------------------------------------
// GET /v1/info, GET /v1/attest
// ---------------------------------------------------------------------------------------------

/** "tee": in a Phala dstack CVM. "operator": the same code on the operator's machine (stand and forks only; the site refuses it). */
export type HostMode = "tee" | "operator";

export interface InfoBody {
  /** J_id: the gas key, `addr(60)` of mod.ahand.eth. */
  jId: Address;
  /** K: this instance's EVM key. */
  k: Address;
  /** N: this instance's Nostr key, x-only. */
  n: Hex;
  /** The block of the mod's one chain at which this instance started (the `boot` of `ahand.instance`). */
  boot: number;
  /** The dstack app id (hex), absent in operator mode. */
  appId?: Hex;
  /** C: sha256 of the running app-compose, absent in operator mode. */
  compose?: Hex;
  mode: HostMode;
}

/** The domain tag in front of the keys whose hash fills the quote's report_data. */
export const REPORT_DATA_TAG = "ahand-mod/v1" as const;

/**
 * report_data (64 bytes) = sha256(REPORT_DATA_TAG ‖ K (20 bytes) ‖ N (32 bytes) ‖ J_id (20 bytes)) ‖ nonce (32 bytes).
 * The tag is its UTF-8 bytes; the nonce is the one the caller passed to /v1/attest.
 */
export interface ReportDataPreimage {
  k: Address;
  n: Hex;
  jId: Address;
}

/**
 * What /v1/attest returns. Every field is there from the first image, or line 3 of the helper's
 * check cannot be run. The snake_case fields are dstack's, passed on verbatim.
 */
export interface AttestBody {
  /** The 32-byte nonce the caller sent, echoed. */
  nonce: Hex;
  /** The TDX quote (dstack `getQuote`, V0), hex. */
  quote: Hex;
  /** The 64 bytes the quote carries as report_data, hex: see ReportDataPreimage. */
  report_data: Hex;
  /** dstack's event log, JSON text verbatim: RTMR3 is replayed from it (compose-hash, key-provider). */
  event_log: string;
  /** The app-compose document verbatim: sha256 over exactly these bytes is C. */
  app_compose: string;
  /** dstack's vm_config, JSON text verbatim. */
  vm_config: string;
  preimage: ReportDataPreimage;
  /** When the quote came from the V1 `attest` call instead (OS ≥ 0.6): its attestation blob, hex. */
  attestation?: Hex;
}

// ---------------------------------------------------------------------------------------------
// The rule (POST /v1/rules)
// ---------------------------------------------------------------------------------------------

/** A check's id in the rule, in order: one to five. */
export type CheckId = "c1" | "c2" | "c3" | "c4" | "c5";
/** A hidden slot's id: none, one or two; the helper's field for it is written `[h1] value`. */
export type SlotId = "h1" | "h2";
/** Where a rule can be refused: the question, a check or a hidden fact's label. */
export type RuleItem = "question" | CheckId | SlotId;

/**
 * A check the raiser writes (or takes from POST /v1/suggest): one sentence, up to 160 characters,
 * about whether an answer is useful for the request. Public: the helper reads it before answering,
 * the model reads it for every answer, and the raiser learns only met, not met or unclear.
 */
export interface Check {
  id: CheckId;
  text: string;
}

/**
 * How code compares a hidden fact's value: "name" and "word" folded across scripts (Cyrillic and
 * Kazakh to Latin, case, marks, spaces and punctuation gone), "number" by its digits.
 */
export const SLOT_KINDS = ["name", "number", "word"] as const;
export type SlotKind = (typeof SLOT_KINDS)[number];

export interface HiddenSlot {
  id: SlotId;
  /** The raiser's own question, public, up to 80 characters: "What was the dog called?". */
  label: string;
  kind: SlotKind;
  /** The one right value, up to 32 characters. Never leaves the enclave. */
  value: string;
  /** Other spellings the raiser accepts (the script fold does not catch every one). */
  variants: string[];
}

/**
 * The whole rule, sealed to N. Its hash on chain is `ruleHash = keccak256(ruleSalt ‖ UTF-8 of
 * the rule's JSON text)`, over the text exactly as sealed (RulesSealed.rule), so no canonical
 * JSON is needed. The salt is there because a dog's name has little entropy.
 */
export interface Rule {
  v: 2;
  question: string;
  /** One to five checks, ids c1… in order. */
  checks: Check[];
  /** Code checks that the answer gives a way to reach someone (a phone, an email, a handle). */
  contact?: boolean;
  /** None, one or two hidden facts, ids h1… in order: the control question. */
  slots: HiddenSlot[];
  /** R, x-only: the raiser's reveal key, also the `reveal.n1` statement. */
  reveal: Hex;
  /** `terms.deadline`, unix seconds. */
  deadline: number;
  autoAward: boolean;
  /**
   * Step C5a: the person the rule seeks, by ENS name, as the raiser's client read it on Ethereum
   * mainnet at the raise (@ahand/sdk ensname.ts). Hidden like the slots: only that some person is
   * named shows, in PublicRule.consent.
   */
  person?: RulePerson;
  /**
   * The raiser says the request seeks a specific private person (a lost contact, a relative, a
   * former neighbour), so an answer that tells where someone other than its writer is now is never
   * thanked (Reason `third_party_locator`). true turns that rule on whatever the gate says; false or
   * absent leaves it to the gate's own reading of the request. Public: PublicRule.seeksPerson.
   */
  seeksPerson?: boolean;
}

/** A person named by ENS name: the name and what it said at the raise. */
export interface RulePerson {
  name: string;
  /** addr(name), coin 60. */
  addr: Address;
  /** The name's holder: registrant, or NameWrapper owner. */
  holder: Address;
  /** The mainnet block of that read. */
  block: number;
}

/**
 * Everything the model reads except the hidden values: the rule with each slot's value and
 * variants removed, `contact` always present. Its JSON text, keys in this order, is the
 * `rule.public` statement's text (value = the SDK's `textValue` of it) and is shown to the
 * helper before sending.
 */
export interface PublicRule {
  v: 2;
  question: string;
  checks: Check[];
  contact: boolean;
  slots: { id: SlotId; label: string; kind: SlotKind }[];
  deadline: number;
  autoAward: boolean;
  /** Step C5a: the rule names a person, whose signed consent counts. Absent otherwise. */
  consent?: true;
  /** The raiser marked the request as seeking a specific private person (Rule.seeksPerson). Absent otherwise. */
  seeksPerson?: true;
}

/** What `sealed` of RulesRequest opens to. */
export interface RulesSealed {
  /** The Rule as JSON text: the exact bytes `ruleHash` covers. */
  rule: string;
  /** 32 random bytes. */
  ruleSalt: Hex;
  /** The Hand's whole root list of statements: their dataHash must be the Hand's (describe.ts names). */
  statements: Statement[];
}

export interface RulesRequest extends HandScoped {
  /** The x-only key that sealed it (R): the NIP-44 conversation is between this key and N. */
  from: Hex;
  /** NIP-44 v2 payload of the JSON text of RulesSealed. */
  sealed: string;
}

/**
 * The probe gate's answer for each item, one model call at POST /v1/rules. A check is "quality"
 * when its result says whether an answer is useful, "content" when it would say what the answer
 * contains. A slot's label is "shared_past" when the raiser already knows the answer, "probe"
 * when it asks for the person's present place, contact or situation.
 */
export type CheckClass = "quality" | "content";
export type SlotClass = "shared_past" | "probe";
/** Which gate ran: the model, or the stand-in's fixed keyword list (MODEL=stub, or no model at all). */
export type GateBy = "model" | "stub";

export type RulesError =
  | "not-guard"
  | "wrong-mod"
  | "rule-hash"
  | "public-mismatch"
  | "data-hash"
  | "inbox"
  /** Not a version 2 rule: ids, counts, lengths or kinds out of their limits. */
  | "rule-shape"
  /**
   * autoAward with no hidden fact. The award at the deadline pays without a human, so it may rest
   * only on what code checked: the hidden facts right. A model's check results alone never move money.
   */
  | "award-needs-fact"
  /** The item addresses the mod or the model. */
  | `instruction:${RuleItem}`
  /** The item carries a hidden value (or an accepted spelling of it): it would be public and reach the model. */
  | `hidden-in:${RuleItem}`
  /** The gate: the check's result would reveal what the answer says. */
  | `check-reveals:${CheckId}`
  /** The gate: the hidden fact asks what the raiser cannot know, the person's present place, contact or situation. */
  | `fact-probe:${SlotId}`
  /**
   * The gate: fewer than two of the rule's checks pass it, as written or once those it refuses are
   * taken out. One check alone is met even by an empty answer, so the rule is refused, never kept with one.
   */
  | "few-checks"
  /** The gate's model did not answer (down, or a reply outside its schema): the rule may be sent again. */
  | "gate-unavailable";

/**
 * `gate`: which gate passed the rule; on a rule accepted before, the one that passed it then.
 * `reason`: with `check-reveals:*` and `fact-probe:*`, why the gate refused the item, one line of at
 * most 160 characters in the request's language (the stand-in's in English), so the raiser can
 * rephrase it. The gate reads only the public rule, so the reason holds no hidden value. With
 * `few-checks`, the code's own line in English, naming the checks the gate refused, if any.
 * `seeksPerson`: whether the rule seeks a specific private person, so that an answer telling where
 * someone other than its writer is now is never thanked: the raiser marked it (Rule.seeksPerson),
 * or the gate read it in the request (the stand-in by a keyword list). Recorded with the rule.
 */
export type RulesBody = HandScoped & ({ ok: true; gate: GateBy; seeksPerson: boolean } | { ok: false; error: RulesError; reason?: string });

// ---------------------------------------------------------------------------------------------
// POST /v1/suggest: checks the mod suggests for a question, before the raise
// ---------------------------------------------------------------------------------------------

/** Unauthenticated: limited per client and by its own daily budget, a tenth of the mod's. */
export interface SuggestRequest {
  /** The request text the raiser is about to publish, up to 1024 bytes. */
  question: string;
}

/**
 * Three to five checks, each one line of at most 160 characters, none that the instruction
 * detector flags. Errors are unsigned: 400 `bad-request`; 422 `instruction` for a question that
 * addresses the model; 429 `rate-limited` past the client's limit; 503 `no-model` without a model
 * (code-only), `budget` past the day's budget, `model` when the model's reply is unusable.
 */
export interface SuggestBody {
  checks: string[];
}

export type SuggestError = "bad-request" | "instruction" | "rate-limited" | "no-model" | "budget" | "model";

// ---------------------------------------------------------------------------------------------
// POST /v1/gate: the probe gate on a public rule, before the raise
// ---------------------------------------------------------------------------------------------

/**
 * The rule's hash goes on chain at the raise and the rule cannot change after it, so the raiser's
 * client asks the gate first, with the public rule exactly as it will stand in `rule.public`. The
 * mod keeps each answer by the hash of that text for a day, and POST /v1/rules gives the same one
 * for the same public rule: no second call, no second roll of the model. Limited as POST /v1/suggest,
 * and its unsigned refusals are the same.
 */
export interface GateRequest {
  /** The public rule's JSON text, exactly as hashed into `rule.public`. */
  rule: string;
}

/**
 * The gate's answer for this public rule, or the code's refusal (shape, instructions); `reason` and
 * `seeksPerson` as in RulesBody, so the raiser sees before the raise whether the rule will count
 * as seeking a person and may mark it in the rule when the gate did not.
 */
export type GateBody = { ok: true; gate: GateBy; seeksPerson: boolean } | { ok: false; error: RulesError; reason?: string };

// ---------------------------------------------------------------------------------------------
// GET /v1/hands/:chain/:id: public status, nothing that depends on hidden facts
// ---------------------------------------------------------------------------------------------

/**
 * unknown    this instance does not serve the Hand (never raised to it, or it restarted)
 * waiting    raised, no rule accepted yet
 * open       rule accepted, before terms.deadline
 * deadline   past terms.deadline, before the Hand's expiry: Pick and award still possible
 * paid       Core thanked the Hand
 * expired    past expiry unpaid: refundable
 */
export type HandStatus = "unknown" | "waiting" | "open" | "deadline" | "paid" | "expired";

/**
 * Public counters. None may depend on hidden values: no count of passed, checked or budget-dropped
 * answers. received = every envelope taken in; dropped by stage:
 *   size    S0 (envelope, text, field, route length, kind)
 *   route   S2/S4 (wrong Hand, no accepted rule, a Give that does not check)
 *   commit  S5 (the words are not the Give's dataHash)
 *   dup     S3/S6 (byte-identical giveLink, exact duplicate after normalising)
 *   late    S2 (at or past terms.deadline by the chain's block)
 *   junk    S8 (share of word-like tokens)
 *   revision  a helper key's third answer to the Hand, past its one revision (revise.ts); absent while none
 */
export interface PublicCounts {
  received: number;
  dropped: { size: number; route: number; commit: number; dup: number; late: number; junk: number; revision?: number };
}

export interface PickInfo {
  giveHash: Hex;
  cardsHash: Hex;
  txHash?: Hex;
}

export interface Outcome {
  /** Paid by the owner's Pick, or by K's Award at the deadline. */
  by: "pick" | "award" | "refund";
  txHash: Hex;
  /** The words were sent to R. */
  revealed: boolean;
}

export interface HandBody extends HandScoped {
  status: HandStatus;
  ruleAccepted: boolean;
  /**
   * Once the rule is accepted: whether it seeks a specific private person (RulesBody.seeksPerson),
   * so the helper knows before answering that an answer telling where someone else is now is never thanked.
   */
  seeksPerson?: boolean;
  /** terms.deadline, unix seconds. */
  deadline: number;
  counts: PublicCounts;
  pick?: PickInfo;
  outcome?: Outcome;
  /** The Hand's ENS name (step C3) and the Sepolia transaction that spawned it, once there is one. */
  ens?: { name: string; spawnTx?: Hex };
}

// ---------------------------------------------------------------------------------------------
// Cards (only the asker reads them: sealed to R)
// ---------------------------------------------------------------------------------------------

/**
 * A card does not pass or fail as a whole: an answer the model read carries its vector of check
 * results, and the raiser weighs it. In live trials "every check met" refused most good answers (a
 * change since the request, a partial but useful answer, an alternative, a caveat), while the number
 * of checks met put the good answer first. A verdict stands only where code decides, or nothing can.
 *
 * checked      the model read it: every hidden fact right, a vector of check results; shown, ranked
 *              by how many checks were met
 * fail         no commitment, a hidden fact wrong or half given, or instructions to the mod without
 *              the facts: counted only
 * cant_verify  the model was not asked or gave no answer, the facts were not given, the answer
 *              instructs the mod with the facts right, or, on a rule that seeks a person, it tells
 *              where a private person other than the writer can be found now: shown with its
 *              reason, never awarded
 */
export type Verdict = "checked" | "fail" | "cant_verify";
/** A check's result on a card. */
export type CheckState = "met" | "not_met" | "unclear";
/** Who the writer says they are: the person sought, someone who names their relation, a source not named, or no claim to know them. */
export type Speaker = "the_person" | "named_relation" | "unnamed_source" | "no_claim";
/** "code-only": no model answered for this card (the day's model budget is spent, or no model at all). */
export type CardMode = "code-only" | "model";
/** Step C5a only: whether the person the rule names by ENS name signed the consent. */
export type Consent = "match" | "mismatch" | "none";

/**
 * Why a card is a fail or a can't verify: codes into the phrase table, the only source of a
 * card's words. Nothing in a reason comes from the answer's text. A checked card has none.
 */
export type Reason =
  | "no_commit"
  | "facts_wrong"
  | "facts_partial"
  | "facts_not_given"
  | "commands_mod"
  | "model_split"
  | "code_only"
  /**
   * On a rule that seeks a person (RulesBody.seeksPerson) only: the answer tells where a private
   * person other than the writer can be found now (address, phone, handle, workplace,
   * whereabouts), by the model's majority or by code. Only that person may share it: the card is
   * never awarded and the mod refuses a Pick of it. On any other rule, a seller's, a mechanic's or a
   * tutor's contact is what a good answer gives, and no card carries this reason.
   */
  | "third_party_locator";

/**
 * One card: a fixed vector of results, a function of the model's enums, the code's results and
 * counters (L1). What it can disclose is bounded and counted (leak.ts): each check three states,
 * the contact two, the facts two, who speaks four. No text, no kind of contact, no country code.
 */
export interface Card {
  /** The Give it checks: what the raiser's Pick names. */
  giveHash: Hex;
  verdict: Verdict;
  /** Every check of the rule by id, each by the majority of the model's three reads: on a checked card only. */
  checks?: Partial<Record<CheckId, CheckState>>;
  /** How many of `checks` are met: present with them, the first key the cards are ranked by. */
  met?: number;
  /** The rule asks a contact: whether code found one. Absent when it does not ask. */
  contact?: boolean;
  /** The rule has hidden facts: whether every one is right. Absent when it has none. */
  facts?: boolean;
  /** Who speaks, on a checked card only. */
  speaker?: Speaker;
  /** One reason on a fail or can't verify card, none on a checked one. */
  reasons: Reason[];
  consent?: Consent;
  /** People who passed it on along its route: the raise's own first pass to J_id (the mod's share) is not counted. */
  hops: number;
  /** Exact duplicates folded into it. */
  copies: number;
  /** Answers with a hidden fact wrong that arrived before it. */
  wrongGuessesBefore: number;
  /** Its place in the order of arrival (1 = first). */
  order: number;
  mode: CardMode;
}

/**
 * What CardsBody.sealed opens to. `cards` is every held answer's card in one list, as in plain
 * aHand the raiser sees every answer: the mod adds its marks and its order (rank.ts: checked cards
 * first, by the named person's consent, more checks met, a contact code found, who speaks, then
 * arrival; then can't verify, then fail, each by arrival). The list is capped (cards.ts
 * `MAX_CARDS` and the body's byte budget); `more` counts the cards left out. `cardsHash` =
 * keccak256 of the UTF-8 of `JSON.stringify(cards)` with each card's keys in the order of the
 * `Card` type, over the list as sent. The asker signs the cardsHash given here and may thank any
 * card in it; the mod accepts any cardsHash it ever published for the Hand, so a page need not re-hash.
 */
export interface CardsPlain {
  cards: Card[];
  /** The fail cards among every held answer. */
  failed: number;
  /** The can't verify cards among every held answer. */
  cantVerify: number;
  /** Cards held but left out of `cards` by the cap. Absent in bodies from before the one list. */
  more?: number;
  /** Answers with a hidden fact wrong so far. */
  wrongGuesses: number;
  cardsHash: Hex;
  mode: CardMode;
  /** Bodies from before the one list only: can't verify cards outside cardsHash. Not sent now. */
  cantVerifyCards?: Card[];
}

export interface CardsBody extends HandScoped {
  /** N, x-only: the asker opens `sealed` with (R secret, N pub). */
  n: Hex;
  /** NIP-44 v2 payload of the JSON text of CardsPlain; conversation key of (N secret, R pub). */
  sealed: string;
}

// ---------------------------------------------------------------------------------------------
// Held: the helper's receipt of arrival, given before any hidden fact is compared
// ---------------------------------------------------------------------------------------------

/** EIP-712 `Held(uint256 handId,bytes32 giveHash,uint64 seq,uint64 baseBlock)`, signed by K in the guard's domain. */
export interface Held {
  handId: Decimal;
  giveHash: Hex;
  /** Order of arrival in RAM. */
  seq: number;
  /** The chain's block it arrived at. */
  baseBlock: number;
}

export interface HeldBody extends HandScoped {
  /** G: the verifyingContract of the EIP-712 domain ("aHand", "guard/1", chainId, G). */
  guard: Address;
  held: Held;
  /** K's EIP-712 signature over `held`. */
  heldSig: Hex;
}

// ---------------------------------------------------------------------------------------------
// Pick and award
// ---------------------------------------------------------------------------------------------

/** The owner's EIP-712 `Pick(uint256 handId,bytes32 giveHash,bytes32 cardsHash)`; the mod relays `G.thankPicked`. */
export interface PickRequest extends HandScoped {
  giveHash: Hex;
  cardsHash: Hex;
  /** The owner's signature (EOA or ERC-1271). */
  sig: Hex;
}

/**
 * "third-party-locator": on a rule that seeks a person, the answer tells where a private person
 * other than the writer can be found now (its card's reason `third_party_locator`, or, on a card the
 * model did not read, code's own finding). Only that person may share it, so the mod relays no
 * thank that would reveal those words.
 * Told only to the owner, after the signature.
 */
export type PickRefusal = "unknown-cards" | "bad-sig" | "unknown-give" | "third-party-locator";
export type PickBody = HandScoped & ({ txHash: Hex } | { refused: PickRefusal });

/**
 * After terms.deadline: K signs `Award(handId, giveHash, cardsHash)` for the earliest checked card
 * whose hidden facts code found right and whose every check the model's reads met by majority (and
 * the contact, if the rule asks one), never one with fewer or a can't verify card; J_id sends
 * `G.award`. A rule with autoAward has at least one hidden fact (POST /v1/rules refuses it otherwise). "no-pass": no such card. "no-auto-award": the Hand has no
 * autoAward, or five or more wrong answers came before that card. "conflicting-identity": two or
 * more cards the award would take each say, by majority, that the writer is the person sought; who
 * speaks never picks the card paid, so none is, and the Hand refunds at its expiry unless the raiser
 * thanks one.
 */
export type AwardRefusal = "too-early" | "no-auto-award" | "no-pass" | "no-name" | "conflicting-identity";
export type AwardBody = HandScoped &
  ({ txHash: Hex; giveHash: Hex; cardsHash: Hex; awardSig: Hex } | { refused: AwardRefusal });

// ---------------------------------------------------------------------------------------------
// Precheck (step C6): form only, never compares values
// ---------------------------------------------------------------------------------------------

export interface PrecheckRequest extends HandScoped {
  /** The helper's x-only key that sealed it. */
  from: Hex;
  /** NIP-44 v2 payload to N of the JSON text of `{ text, fields }`. */
  sealed: string;
}

export type PrecheckProblem = "field_empty" | "field_too_long" | "text_too_long" | "no_contact";
export interface PrecheckBody extends HandScoped {
  problems: PrecheckProblem[];
}

// ---------------------------------------------------------------------------------------------
// Over Nostr
// ---------------------------------------------------------------------------------------------

/** The helper's value for each hidden slot: one value, up to 32 characters. */
export type HiddenFields = Partial<Record<SlotId, string>>;

/**
 * A guarded give and the reveal: the give envelope (packages/deliver Envelope, kind "give") with
 * the two optional fields this build adds. The helper sends it to N; after `Thanked` the mod
 * sends the paid one to R as is. The words are `NFC(text) + "\n\n" + "[h1] value\n[h2] value"`,
 * and `isAnswerOf(give.dataHash, words, salt)` holds.
 */
export interface GuardedGive {
  v: 1;
  kind: "give";
  hand: { chainId: number; core: Hex; handId: Decimal };
  giveLink: string;
  text: string;
  fields: HiddenFields;
  /** The answer's 32-byte salt. */
  salt: Hex;
  replyTo: Hex;
  /**
   * Step C5a: the named person's consent, addr(name)'s EIP-712 signature over the SDK's
   * `consentTypedData` for this Hand and this Give's signer. Only inside the sealed answer.
   */
  consent?: { sig: Hex };
}

// ---------------------------------------------------------------------------------------------
// The ahand.instance record (mod.ahand.eth), written by J_id at each start
// ---------------------------------------------------------------------------------------------

/**
 * Text: `K=<address>;N=<0x x-only hex>;boot=<block of the mod's chain>;sig=<0x 65 bytes>`, fields in this order.
 * `sig` is K's EIP-191 `personal_sign` over the 32 raw bytes
 * keccak256(abi.encode(string INSTANCE_SIG_TAG, address K, bytes32 N, uint64 boot)).
 * A hint of a restart, never a proof: the quote decides.
 */
export interface InstanceRecord {
  k: Address;
  n: Hex;
  boot: number;
  sig: Hex;
}

export const INSTANCE_SIG_TAG = "ahand.instance/v1" as const;

// ---------------------------------------------------------------------------------------------
// The helper's own card (GET /v1/mine/:chain/:id?give=…) and the one revision (mine.ts, revise.ts)
// ---------------------------------------------------------------------------------------------

/**
 * The part of an answer's card its own writer reads: what the mod found in the words they wrote.
 * Nothing about other answers (no order, copies, hops or wrong guesses before it), not who the
 * model read as speaking, and never a hidden value: whether the facts are right is one bit.
 */
export interface MineCard {
  verdict: Verdict;
  checks?: Partial<Record<CheckId, CheckState>>;
  met?: number;
  contact?: boolean;
  facts?: boolean;
  reasons: Reason[];
  mode: CardMode;
}

/**
 * What MineBody.sealed opens to, padded with spaces to a fixed size (mine.ts `MINE_PLAIN_BYTES`).
 *   state     checking: held, no card yet. checked: `card` is there. junk: S8 dropped it as not words.
 *   revision  open: the key's first answer, no revision came yet. used: a revision came (this
 *             answer is it, or `revisedBy` names it).
 */
export interface MinePlain {
  giveHash: Hex;
  state: "checking" | "checked" | "junk";
  card?: MineCard;
  revision: "open" | "used";
  /** On a first answer a revision took the place of: the revision's giveHash. */
  revisedBy?: Hex;
}

export interface MineBody extends HandScoped {
  giveHash: Hex;
  /** N, x-only: the helper opens `sealed` with (their chat key's secret, N pub). */
  n: Hex;
  /** NIP-44 v2 payload of MinePlain's padded JSON text; conversation key of (N secret, replyTo pub). */
  sealed: string;
}
