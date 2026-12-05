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

/** A public item's id in the rule, in order: at most five. */
export type PublicItemId = "p1" | "p2" | "p3" | "p4" | "p5";
/** A hidden slot's id: one or two; the helper's field for it is written `[h1] value`. */
export type SlotId = "h1" | "h2";

/** Public items come from templates about form and origin only, never about unknown content (L2). */
export const PUBLIC_TEMPLATES = ["has_contact", "first_person", "no_contradiction"] as const;
export type PublicTemplate = (typeof PUBLIC_TEMPLATES)[number];

/** Hidden slots come from templates about shared knowledge only; never contact, place or the goal of the search (A5). */
export const SLOT_TEMPLATES = ["pet_name", "apartment_number", "shared_name"] as const;
export type SlotTemplate = (typeof SLOT_TEMPLATES)[number];

export interface PublicItem {
  id: PublicItemId;
  template: PublicTemplate;
}

export interface HiddenSlot {
  id: SlotId;
  template: SlotTemplate;
  /** The one right value, up to 32 characters. Never leaves the enclave. */
  value: string;
  /** Other spellings the asker accepts (the script fold does not catch every one). */
  variants: string[];
}

/**
 * The whole rule, sealed to N. Its hash on chain is `ruleHash = keccak256(ruleSalt ‖ UTF-8 of
 * the rule's JSON text)`, over the text exactly as sealed (RulesSealed.rule), so no canonical
 * JSON is needed. The salt is there because a dog's name has little entropy.
 */
export interface Rule {
  v: 1;
  question: string;
  public: PublicItem[];
  slots: HiddenSlot[];
  /** R, x-only: the asker's reveal key, also the `reveal.n1` statement. */
  reveal: Hex;
  /** `terms.deadline`, unix seconds. */
  deadline: number;
  autoAward: boolean;
  /**
   * Step C5a: the person the rule seeks, by ENS name, as the asker's client read it on Ethereum
   * mainnet at the raise (@ahand/sdk ensname.ts). Hidden like the slots: only that some person is
   * named shows, in PublicRule.consent.
   */
  person?: RulePerson;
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
 * variants removed. Its JSON text is the `rule.public` statement's text (value = the SDK's
 * `textValue` of it) and is shown to the helper before sending.
 */
export interface PublicRule {
  v: 1;
  question: string;
  public: PublicItem[];
  slots: { id: SlotId; template: SlotTemplate }[];
  deadline: number;
  autoAward: boolean;
  /** Step C5a: the rule names a person, whose signed consent counts. Absent otherwise. */
  consent?: true;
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

export type RulesError =
  | "not-guard"
  | "wrong-mod"
  | "rule-hash"
  | "public-mismatch"
  | "data-hash"
  | "inbox"
  | "instruction"
  | "slot-template"
  /** The question carries a hidden slot's value (or an accepted spelling of it): it would be public and reach the model. */
  | "hidden-in-question";

export type RulesBody = HandScoped & ({ ok: true } | { ok: false; error: RulesError });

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
 */
export interface PublicCounts {
  received: number;
  dropped: { size: number; route: number; commit: number; dup: number; late: number; junk: number };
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

export type Verdict = "pass" | "fail" | "cant_verify";
export type Contact = "phone" | "email" | "handle" | "none";
/** "code-only": the hidden fields by code alone (stub, or the day's model budget is spent). */
export type CardMode = "code-only" | "model";
/** Step C5a only: whether the person the rule names by ENS name signed the consent. */
export type Consent = "match" | "mismatch" | "none";

/**
 * A card's reasons: codes into the phrase table, the only source of a card's words. Nothing in
 * a reason comes from the answer's text.
 */
export type Reason =
  | "facts_right"
  | "facts_wrong"
  | "facts_not_given"
  | "facts_partial"
  | "no_commit"
  | "speaker_self"
  | "speaker_relation"
  | "speaker_unnamed"
  | "speaker_none"
  | "commands_mod"
  | "contradiction"
  | `public_not_met:${PublicItemId}`
  | `public_unclear:${PublicItemId}`
  | "model_split"
  | "code_only";

/** One card: a function of the model's enums, the code's field results and counters (L1). No country code of a phone. */
export interface Card {
  /** The Give it checks: what the asker's Pick names. */
  giveHash: Hex;
  verdict: Verdict;
  reasons: Reason[];
  contact: Contact;
  consent?: Consent;
  /** Passers on its route. */
  hops: number;
  /** Exact duplicates folded into it. */
  copies: number;
  /** Answers with a hidden slot wrong that arrived before it. */
  wrongGuessesBefore: number;
  /** Its place in the order of arrival (1 = first). */
  order: number;
  mode: CardMode;
  /** The ACI receipt id of the model's call, when the model checked it. */
  receipt?: string;
}

/**
 * What CardsBody.sealed opens to. `cards` are the top three, best first. `cardsHash` =
 * keccak256 of the UTF-8 of `JSON.stringify(cards)` with each card's keys in the order of the
 * `Card` type. The asker signs the cardsHash given here; the mod accepts any cardsHash it
 * ever published for the Hand, so a page need not re-hash.
 */
export interface CardsPlain {
  cards: Card[];
  /** "N more did not pass". */
  failed: number;
  /** "M cannot be checked": shown as a count with "show all". */
  cantVerify: number;
  /** Answers with a hidden slot wrong so far. */
  wrongGuesses: number;
  cardsHash: Hex;
  mode: CardMode;
  /** The cards behind "show all", by order of arrival; outside cardsHash. */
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

export type PickRefusal = "unknown-cards" | "bad-sig" | "unknown-give";
export type PickBody = HandScoped & ({ txHash: Hex } | { refused: PickRefusal });

/**
 * After terms.deadline: K signs `Award(handId, giveHash, cardsHash)` for the earliest pass, J_id sends
 * `G.award`. "no-auto-award": the Hand has no autoAward, or five or more wrong answers came before
 * the earliest pass.
 */
export type AwardRefusal = "too-early" | "no-auto-award" | "no-pass" | "no-name";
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
