import { aHandSignalsAbi } from "@ahand/abi";
import {
  BaseError,
  ContractFunctionZeroDataError,
  encodeFunctionData,
  isHex,
  keccak256,
  slice,
  stringToBytes,
  zeroAddress,
  zeroHash,
  type Address,
  type Hex,
} from "viem";

import type { PublicClient } from "./client.js";
import { nameOf, type Statement } from "./data.js";
import { readLogWindows } from "./chain.js";
import { SIGNALS_DOMAIN } from "./reply.js";
import { approveCall, CORE_ABI, type Call } from "./tx.js";
import { GIVE_TYPES, type Give, type Hand, type Shake } from "./types.js";

/**
 * Downs in AHandSignals: what a screen reads before one is made, and the calls that make it.
 *
 * Two Downs exist, each paid by the one who makes it and never to the account it is against:
 *
 *   downRaiser  a giver the raiser replied to and did not thank, against the raiser, with the
 *               signed reply (reply.ts). Priced at 1 % of the reward the signed reply names or, as
 *               the giver chooses (`byWhole`), of the Hand's whole reward in Core, which is that or
 *               more; all of them on a Hand together take at most 1 % of the Hand's reward in Core
 *               (its room).
 *   downGiver   the one who asked through a thanked Hand, against the signer of the Give it
 *               thanked. Priced at 1 % of the Hand's whole reward. Once per Hand.
 *
 * The one who asked is the account Signals records so (`minted(handId).asker`): the raiser of a
 * Hand without data while nobody is recorded; on a Hand with data nobody, until `mintThank` is
 * shown the Hand's whole root list and it names no author (the raiser is recorded), or
 * `mintThankByAuthor` records the author the list names. Until then Signals refuses `downGiver` and a
 * donation on the asking side with `AskerNotRecorded`, so there the Down comes after the mint.
 *
 * Both are made from the Hand's end (its thank before the expiry, else the expiry) for 30 days,
 * only on a Hand whose token is Signals' measure now. Each is paid in fresh units of the measure to
 * a listed donee (the payer approves Signals first) or out of the payer's own counted sum. In a
 * measure of more than six decimals the price is rounded down to whole millionths of one token.
 *
 * Nothing here signs or sends: the writes are `Call`s, as in tx.ts.
 */

/** AHandSignals' ABI exactly as forge builds it (`aHandSignalsAbi` of `@ahand/abi`). */
export const SIGNALS_ABI = aHandSignalsAbi;

/** The ids of the six Signals: ✋ raised a Hand, 🤝 passed a thanked Hand on, 🙌 signed the thanked Give, 🙏 asked, 👍 counted, 👎 downed. */
export const SIGNAL = { raise: 1n, shake: 2n, give: 3n, thank: 4n, up: 5n, down: 6n } as const;

/** How long after a Hand's end a Down can be made, in seconds: 30 days. */
export const DOWN_WINDOW = 30 * 86_400;

/** One whole token of the measure in the units `counted` and `downed` keep: millionths. */
export const COUNT_UNIT = 1_000_000n;

/** A Down costs 1 % of what it is priced by. */
const PERCENT = 100n;

/* ---------------------------------------------------------------- time */

/** The two fields of Core's `hands(id)` that set a Hand's end. */
export interface HandTimes {
  expiry: number;
  closedAt: number;
}

/**
 * When a Hand ended: its thank when it was closed before the expiry, else its expiry, refunded or
 * not. Undefined for a Hand never raised (expiry 0). Before this second no Down is taken.
 */
export function handEndOf(hand: HandTimes): number | undefined {
  if (hand.expiry === 0) return undefined;
  return hand.closedAt !== 0 && hand.closedAt < hand.expiry ? hand.closedAt : hand.expiry;
}

/** The last second a Down is taken on this Hand: its end plus 30 days. */
export function downWindowEndOf(hand: HandTimes): number | undefined {
  const end = handEndOf(hand);
  return end === undefined ? undefined : end + DOWN_WINDOW;
}

/**
 * Where `now` (a block's timestamp, never the device's clock) stands against the Hand's window:
 * "missing" never raised, "before" not ended yet, "open" a Down is taken, "late" too late.
 */
export function downWindowAt(hand: HandTimes, now: number): "missing" | "before" | "open" | "late" {
  const end = handEndOf(hand);
  if (end === undefined) return "missing";
  if (now < end) return "before";
  return now > end + DOWN_WINDOW ? "late" : "open";
}

/* ---------------------------------------------------------------- price */

/** What a Down takes of the measure, in its smallest units, and weighs, in millionths of one token. */
export interface DownPrice {
  amount: bigint;
  weight: bigint;
}

/**
 * `_measured` of Signals: a price in the measure's smallest units, rounded down to whole millionths
 * of one token of a measure of `decimals`. Undefined when that weighs nothing: Signals refuses it
 * (ZeroDown).
 */
export function measuredPrice(price: bigint, decimals: number): DownPrice | undefined {
  const whole = 10n ** BigInt(decimals);
  const weight = (price * COUNT_UNIT) / whole;
  if (weight === 0n) return undefined;
  return { amount: (weight * whole) / COUNT_UNIT, weight };
}

/** The price of a giver's Down on the raiser for a signed reply that names `replyReward`, before the room is looked at. */
export function replyDownPrice(replyReward: bigint, decimals: number): DownPrice | undefined {
  return measuredPrice(replyReward / PERCENT, decimals);
}

/**
 * What a giver's Down on the raiser is priced by: the reward its signed reply names, or with
 * `byWhole` the Hand's reward in Core, `handReward`, as `downRaiser` takes it. The Down's `base`.
 */
export function raiserDownBase(replyReward: bigint, handReward: bigint, byWhole: boolean): bigint {
  return byWhole ? handReward : replyReward;
}

/** The price of the asker's Down on the giver of a thanked Hand of reward `handReward`. */
export function giverDownPrice(handReward: bigint, decimals: number): DownPrice | undefined {
  return measuredPrice(handReward / PERCENT, decimals);
}

/** The room left against a Hand's raiser: 1 % of its reward in Core, less what Downs took. */
export function roomOf(handReward: bigint, takenAgainstRaiser: bigint): bigint {
  const room = handReward / PERCENT - takenAgainstRaiser;
  return room > 0n ? room : 0n;
}

/**
 * What a giver's Down takes now: 1 % of `base` (`raiserDownBase`), or what is left of the room when
 * that is less. Undefined when nothing is left (NoRoom) or it weighs nothing (ZeroDown).
 */
export function raiserDownTakes(base: bigint, room: bigint, decimals: number): DownPrice | undefined {
  if (room === 0n) return undefined;
  const price = base / PERCENT;
  return measuredPrice(price < room ? price : room, decimals);
}

/* ---------------------------------------------------------------- errors */

type SignalsAbiItem = (typeof aHandSignalsAbi)[number];

/** Every custom error AHandSignals.sol can revert with, its own and OpenZeppelin's. */
export type SignalsErrorName = Extract<SignalsAbiItem, { type: "error" }>["name"];

const SIGNALS_ERRORS_ABI = aHandSignalsAbi.filter(
  (item): item is Extract<SignalsAbiItem, { type: "error" }> => item.type === "error",
);

/** Each of Signals' errors by its four-byte selector, in lower case. */
export const SIGNALS_ERROR_SELECTORS: ReadonlyMap<Hex, SignalsErrorName> = new Map(
  SIGNALS_ERRORS_ABI.map((item) => {
    const signature = `${item.name}(${item.inputs.map((input) => input.type).join(",")})`;
    return [slice(keccak256(stringToBytes(signature)), 0, 4).toLowerCase() as Hex, item.name] as const;
  }),
);

/** The name of the Signals error a selector stands for; undefined for zero or a selector Signals does not have. */
export function signalsErrorOf(selector: Hex): SignalsErrorName | undefined {
  return SIGNALS_ERROR_SELECTORS.get(selector.toLowerCase() as Hex);
}

/**
 * Signals' error inside whatever viem threw on a call, a simulation or an estimate, if it is one:
 * revert data as hex, a `ContractFunctionRevertedError`, or a raw call error, down the causes.
 */
export function decodeSignalsError(error: unknown): SignalsErrorName | undefined {
  const seen = new Set<unknown>();
  let node: unknown = error;
  while (node !== undefined && node !== null && !seen.has(node)) {
    seen.add(node);
    if (typeof node === "string") return isHex(node) && node.length >= 10 ? signalsErrorOf(slice(node, 0, 4)) : undefined;
    if (typeof node !== "object") return undefined;
    const record = node as { raw?: unknown; data?: unknown; cause?: unknown };
    const named = (record.data as { errorName?: unknown } | undefined)?.errorName;
    if (typeof named === "string" && SIGNALS_ERRORS_ABI.some((item) => item.name === named)) return named as SignalsErrorName;
    for (const candidate of [record.raw, record.data, (record.data as { data?: unknown } | undefined)?.data]) {
      if (typeof candidate === "string" && isHex(candidate) && candidate.length >= 10) {
        const found = signalsErrorOf(slice(candidate, 0, 4));
        if (found) return found;
      }
    }
    node = record.cause;
  }
  return undefined;
}

/* ---------------------------------------------------------------- reads */

/** Signals' measure and its decimals, and the Core it reads. */
export async function readSignalsSetup(
  client: PublicClient,
  signals: Address,
): Promise<{ core: Address; measure: Address; decimals: number }> {
  const [core, measure] = await Promise.all([
    client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "core" }),
    client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "measure" }),
  ]);
  const decimals = await client.readContract({ address: measure, abi: DECIMALS_ABI, functionName: "decimals" });
  return { core, measure, decimals };
}

const DECIMALS_ABI = [
  { type: "function", name: "decimals", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint8" }] },
] as const;

/** What a thank keeps in Core beside the Give's hash: its signer, its claim and the number of Shakes. */
export async function readThankedGiver(
  client: PublicClient,
  core: Address,
  handId: bigint,
): Promise<{ giveHash: Hex; giver: Address; claimBps: number; shakesCount: number } | undefined> {
  const [giveHash, , giver, claimBps, shakesCount] = await client.readContract({
    address: core,
    abi: CORE_ABI,
    functionName: "thanks",
    args: [handId],
  });
  return giveHash === zeroHash ? undefined : { giveHash, giver, claimBps, shakesCount };
}

/** What the Downs on a Hand took: against its raiser in the Hand's token, and whether the giver's was made. */
export async function readHandDowns(client: PublicClient, signals: Address, handId: bigint): Promise<{ againstRaiser: bigint; againstGiver: boolean }> {
  const [againstRaiser, againstGiver] = await client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "downs", args: [handId] });
  return { againstRaiser, againstGiver };
}

/**
 * The room left against a Hand's raiser: 1 % of its reward in Core (`hands`) less what Signals
 * records as taken (`downs(handId).againstRaiser`), in the Hand's token's smallest units.
 */
export async function readRoom(
  client: PublicClient,
  at: { signals: Address; core: Address; handId: bigint },
): Promise<{ room: bigint; taken: bigint; reward: bigint }> {
  const [hand, taken] = await Promise.all([
    client.readContract({ address: at.core, abi: CORE_ABI, functionName: "hands", args: [at.handId] }),
    readHandDowns(client, at.signals, at.handId),
  ]);
  const reward = hand[7];
  return { room: roomOf(reward, taken.againstRaiser), taken: taken.againstRaiser, reward };
}

/** Whether `giver` already downed this Hand's raiser: each giver does so once. */
export function readRaiserDownedBy(client: PublicClient, signals: Address, handId: bigint, giver: Address): Promise<boolean> {
  return client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "raiserDownedBy", args: [handId, giver] });
}

/** A Hand's end and the end of its 30-day window, read from Core; undefined for a Hand never raised. */
export async function readDownWindow(
  client: PublicClient,
  core: Address,
  handId: bigint,
): Promise<{ end: number; windowEnd: number } | undefined> {
  const hand = await client.readContract({ address: core, abi: CORE_ABI, functionName: "hands", args: [handId] });
  const times = { expiry: hand[1], closedAt: hand[3] };
  const end = handEndOf(times);
  return end === undefined ? undefined : { end, windowEnd: end + DOWN_WINDOW };
}

/** A donee the owner lists now: the number a Down or a donation names, and where the money goes. */
export interface Donee {
  doneeId: bigint;
  account: Address;
}

/** The donees listed now, by number. A number taken off the list is left out. */
export async function readDonees(client: PublicClient, signals: Address): Promise<Donee[]> {
  const count = await client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "doneesCount" });
  const ids = Array.from({ length: Number(count) }, (_, index) => BigInt(index + 1));
  const read = await Promise.all(
    ids.map((doneeId) => client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "donees", args: [doneeId] })),
  );
  return read.flatMap(([account, listed], index) => (listed ? [{ doneeId: ids[index], account }] : []));
}

/** An account's sums and Signals: `counted` and `downed` in millionths of one token, and how many of each of the six Signals (`SIGNAL`) it holds. */
export interface AccountSignals {
  counted: bigint;
  downed: bigint;
  raise: bigint;
  shake: bigint;
  give: bigint;
  thank: bigint;
  up: bigint;
  down: bigint;
}

/** What Signals holds of one account. */
export async function readAccountSignals(client: PublicClient, signals: Address, account: Address): Promise<AccountSignals> {
  const ids = [SIGNAL.raise, SIGNAL.shake, SIGNAL.give, SIGNAL.thank, SIGNAL.up, SIGNAL.down];
  const [counted, downed, balances] = await Promise.all([
    client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "counted", args: [account] }),
    client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "downed", args: [account] }),
    client.readContract({
      address: signals,
      abi: SIGNALS_ABI,
      functionName: "balanceOfBatch",
      args: [ids.map(() => account), ids],
    }),
  ]);
  const [raise, shake, give, thank, up, down] = balances;
  return { counted, downed, raise, shake, give, thank, up, down };
}

/** Whether Hand `handId`'s ✋ was minted: once a Hand. */
export function readRaiseMinted(client: PublicClient, signals: Address, handId: bigint): Promise<boolean> {
  return client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "raiseMinted", args: [handId] });
}

/** Whether `account` got its 🤝 of Hand `handId`: one an account, however many Shakes of the route name it. */
export function readShakeMinted(client: PublicClient, signals: Address, handId: bigint, account: Address): Promise<boolean> {
  return client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "shakeMinted", args: [handId, account] });
}

/** A Hand's whole root list as Signals is shown it: the names padded to 32 bytes and sorted, the values in the same order. */
export interface SignalsList {
  names: Hex[];
  values: Hex[];
}

/** The list Signals is shown, from the statements of the Hand's root list, in any order, as the Hand's dataHash hashes them (data.ts). */
export function signalsListOf(statements: readonly Statement[]): SignalsList {
  const sorted = statements
    .map(({ name, value }) => ({ name: nameOf(name), value }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { names: sorted.map((s) => s.name), values: sorted.map((s) => s.value) };
}

/** A signed reply as Signals takes it: the reward the reply names, the reply key's signature, and the Hand's whole list. */
export interface SignalsReply extends SignalsList {
  reward: bigint;
  sig: Hex;
}

/**
 * The signed reply Signals takes, from the reply key's signature (reply.ts `signReply`) and the Hand's
 * whole root list, as `signalsListOf` gives it.
 */
export function signalsReplyOf(input: { reward: bigint; sig: Hex; statements: readonly Statement[] }): SignalsReply {
  return { reward: input.reward, sig: input.sig, ...signalsListOf(input.statements) };
}

/** What `checkReply` says: the signed reply holds, or the name of the error `downRaiser` would give. */
export type ReplyCheck = { ok: true } | { ok: false; error: SignalsErrorName | "unknown"; selector: Hex };

/**
 * Signals' own check of a signed reply for `giver` on a Hand (`checkReply`): the list, the reply
 * key, the signature, the reward, the giver, and that the giver has not downed yet. It does not
 * look at the Hand's end, its window, its token or the room, so it can be asked while the Hand is
 * open. Signals answers with a selector, zero when the signed reply holds; it is named here.
 */
export async function checkReplyOnChain(
  client: PublicClient,
  at: { signals: Address; handId: bigint; giver: Address },
  reply: SignalsReply,
): Promise<ReplyCheck> {
  const selector = await client.readContract({
    address: at.signals,
    abi: SIGNALS_ABI,
    functionName: "checkReply",
    args: [at.handId, at.giver, reply.reward, reply.sig, reply.names, reply.values],
  });
  if (/^0x0{8}$/.test(selector)) return { ok: true };
  return { ok: false, error: signalsErrorOf(selector) ?? "unknown", selector };
}

/** One Down, as its `Down` event says it. */
export interface DownLog {
  handId: bigint;
  from: Address;
  to: Address;
  role: "raiser" | "giver";
  /** What it took, in the measure's smallest units. */
  amount: bigint;
  /** What it added to `downed` of `to`, in millionths of one token. */
  weight: bigint;
  /** What its price is 1 % of: on a raiser the signed reply's reward or, as the giver chose, the Hand's reward; on a giver the Hand's reward. */
  base: bigint;
  byCounted: boolean;
  /** The donee it was paid to; 0 when paid out of counted. */
  doneeId: bigint;
  textHash: Hex;
  blockNumber: bigint;
  transactionHash: Hex;
  logIndex: number;
}

/**
 * A Hand's Downs from `fromBlock` (e.g. the block of its end) to `toBlock` (default: the
 * latest), read in windows of at most 2 000 blocks as chain.ts reads Core's logs, in chain order.
 */
export async function readDowns(
  client: PublicClient,
  signals: Address,
  handId: bigint,
  range: { fromBlock: bigint; toBlock?: bigint; chunk?: number },
): Promise<DownLog[]> {
  const toBlock = range.toBlock ?? (await client.getBlockNumber({ cacheTime: 0 }));
  const logs = await readLogWindows(client, { fromBlock: range.fromBlock, toBlock, ...(range.chunk === undefined ? {} : { window: range.chunk }) }, (from, to) =>
    client.getContractEvents({ address: signals, abi: SIGNALS_ABI, eventName: "Down", args: { handId }, fromBlock: from, toBlock: to, strict: true }),
  );
  return logs.map(downLogOf);
}

/** A `Down` event as `DownLog` says it. */
export function downLogOf(log: {
  args: { handId: bigint; from: Address; to: Address; role: number; amount: bigint; weight: bigint; base: bigint; byCounted: boolean; doneeId: bigint; textHash: Hex };
  blockNumber: bigint | null;
  transactionHash: Hex | null;
  logIndex: number | null;
}): DownLog {
  return {
    handId: log.args.handId,
    from: log.args.from,
    to: log.args.to,
    role: log.args.role === 0 ? "raiser" : "giver",
    amount: log.args.amount,
    weight: log.args.weight,
    base: log.args.base,
    byCounted: log.args.byCounted,
    doneeId: log.args.doneeId,
    textHash: log.args.textHash,
    blockNumber: log.blockNumber ?? 0n,
    transactionHash: log.transactionHash ?? zeroHash,
    logIndex: log.logIndex ?? 0,
  };
}

/**
 * The Downs put on `account`, the newest first, found without a search of logs over the range:
 * Signals' `downed` of the account only grows, and every Down makes it grow (`ZeroDown` refuses
 * a weight of nothing), so the blocks where it grew are found by halving the range wherever its two
 * ends differ, reading `downed` at past blocks, about k·log2(N/k) reads for k Downs over N blocks.
 * Each such block's logs are then read alone. Past state needs a node that keeps it: one that
 * refuses a block, or answers it with no data, makes this throw. `fromBlock` is Signals'
 * deployment, or 0 where none is known: a read with no data counts as nothing before it, and
 * anywhere where it is not known.
 */
export async function findDownsOn(client: PublicClient, signals: Address, account: Address, range: { fromBlock?: bigint; toBlock?: bigint } = {}): Promise<DownLog[]> {
  const toBlock = range.toBlock ?? (await client.getBlockNumber({ cacheTime: 0 }));
  const fromBlock = range.fromBlock ?? 0n;
  // Before Signals stands there is no code to read, and nothing was downed. After it, no answer is an answer: a node that keeps no such state makes this throw.
  const at = (blockNumber: bigint) =>
    client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "downed", args: [account], blockNumber }).catch((error: unknown) => {
      const before = range.fromBlock === undefined || blockNumber < fromBlock;
      if (before && error instanceof BaseError && error.walk((cause) => cause instanceof ContractFunctionZeroDataError)) return 0n;
      throw error;
    });
  const low = fromBlock === 0n ? 0n : await at(fromBlock - 1n);
  const high = await at(toBlock);
  const blocks: bigint[] = [];
  /** The blocks in (lo, hi] where `downed` grew, given its values after lo and after hi. */
  const grew = async (lo: bigint, hi: bigint, before: bigint, after: bigint): Promise<void> => {
    if (before === after) return;
    if (hi - lo === 1n) {
      blocks.push(hi);
      return;
    }
    const mid = lo + (hi - lo) / 2n;
    const middle = await at(mid);
    await Promise.all([grew(lo, mid, before, middle), grew(mid, hi, middle, after)]);
  };
  await grew(fromBlock - 1n, toBlock, low, high);
  const found = await Promise.all(
    blocks.map((block) => client.getContractEvents({ address: signals, abi: SIGNALS_ABI, eventName: "Down", args: { to: account }, fromBlock: block, toBlock: block, strict: true })),
  );
  return found
    .flat()
    .map(downLogOf)
    .sort((a, b) => (a.blockNumber === b.blockNumber ? b.logIndex - a.logIndex : a.blockNumber < b.blockNumber ? 1 : -1));
}

/* ---------------------------------------------------------------- writes */

/** How a Down is paid: to a listed donee in fresh units, or out of the payer's counted sum. */
export type DownPayment = { byCounted: true } | { byCounted: false; doneeId: bigint };

/** What both Downs carry beside their own fields: how they are paid and what they commit to. */
export interface DownTerms {
  payment: DownPayment;
  /** What the Down commits to (e.g. `textValue` of its words); Signals never reads it. */
  textHash: Hex;
}

/** What a giver's Down on the raiser carries beside: whether it is priced by the Hand's whole reward (`raiserDownBase`). */
export interface RaiserDownTerms extends DownTerms {
  byWhole: boolean;
}

function paymentArgs(payment: DownPayment): [boolean, bigint] {
  return payment.byCounted ? [true, 0n] : [false, payment.doneeId];
}

/** A giver's Down on the raiser of Hand `handId`, with the signed reply, priced as `terms.byWhole` says. Sent by the giver itself. */
export function downRaiserCall(signals: Address, handId: bigint, reply: SignalsReply, terms: RaiserDownTerms): Call {
  const [byCounted, doneeId] = paymentArgs(terms.payment);
  return {
    to: signals,
    data: encodeFunctionData({ abi: SIGNALS_ABI, functionName: "downRaiser", args: [handId, reply, terms.byWhole, byCounted, doneeId, terms.textHash] }),
  };
}

/** The asker's Down on the signer of `give`, the Give the raiser thanked on Hand `handId`. Sent by the asker itself. */
export function downGiverCall(signals: Address, handId: bigint, give: Give, terms: DownTerms): Call {
  const [byCounted, doneeId] = paymentArgs(terms.payment);
  return {
    to: signals,
    data: encodeFunctionData({
      abi: SIGNALS_ABI,
      functionName: "downGiver",
      args: [handId, give, byCounted, doneeId, terms.textHash],
    }),
  };
}

/**
 * Lets Signals take `amount` of the measure from the payer: the step before a Down paid in
 * fresh units (Signals pays the donee straight from the payer). Not needed out of counted.
 */
export function downApprovalCall(measure: Address, signals: Address, amount: bigint): Call {
  return approveCall(measure, signals, amount);
}

/** The calls of one Down in order: the approval when it is paid in fresh units, then the Down. */
export function downCalls(input: { measure: Address; signals: Address; amount: bigint; payment: DownPayment; down: Call }): Call[] {
  return input.payment.byCounted ? [input.down] : [downApprovalCall(input.measure, input.signals, input.amount), input.down];
}

/* ---------------------------------------------------------------- the one who asked */

/** The name under which a Hand's root list names its author (Signals' `AUTHOR`). */
export const AUTHOR_NAME: Hex = nameOf("author");

/**
 * Whether a list holds the name `author`, whatever its value. Then only that author is ever
 * recorded as having asked, by `mintThankByAuthor`, and `mintThank` refuses the list (`AuthorNamed`);
 * when the value is not an account, or is the signer of the Give the raiser thanked, nobody ever is.
 */
export function namesAuthor(list: SignalsList): boolean {
  return list.names.some((name) => name.toLowerCase() === AUTHOR_NAME.toLowerCase());
}

/** The account Signals records as having asked through Hand `handId` (`minted(handId).asker`); undefined while nobody is. */
export async function readAsker(client: PublicClient, signals: Address, handId: bigint): Promise<Address | undefined> {
  const [asker] = await client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "minted", args: [handId] });
  return asker === zeroAddress ? undefined : asker;
}

/**
 * Who donates on a thanked Hand's asking side and downs its giver, as Signals decides it:
 * the account recorded as having asked (`readAsker`), else the raiser of a Hand without data. On a
 * Hand with data and nobody recorded, nobody does (undefined): Signals says `AskerNotRecorded` until
 * a mint records someone.
 */
export function askingSideOf(hand: { raiser: Address; dataHash: Hex }, asker: Address | undefined): Address | undefined {
  if (asker) return asker;
  return hand.dataHash === zeroHash ? hand.raiser : undefined;
}

/**
 * Mints a thanked Hand's 🙏 for its raiser and its 🙌 for the Give's signer, unless `mintGive` did,
 * and records the raiser as the one who asked (`mintThank`). `give` is the Give the raiser thanked.
 * A Hand with data needs `list`, its whole root list (`signalsListOf`), and it must not name an
 * author (`namesAuthor`); a Hand without data needs none. Anyone may send it.
 */
export function mintThankCall(signals: Address, handId: bigint, give: Give, list: SignalsList = { names: [], values: [] }): Call {
  return {
    to: signals,
    data: encodeFunctionData({ abi: SIGNALS_ABI, functionName: "mintThank", args: [handId, give, list.names, list.values] }),
  };
}

/**
 * Mints a thanked Hand's 🙌 for the signer of `give`, the Give the raiser thanked (`mintGive`): once,
 * and no more needed after `mintThankCall`, which mints it too. It takes no list and records nobody
 * as having asked. Anyone may send it.
 */
export function mintGiveCall(signals: Address, handId: bigint, give: Give): Call {
  return { to: signals, data: encodeFunctionData({ abi: SIGNALS_ABI, functionName: "mintGive", args: [handId, give] }) };
}

/**
 * The EIP-712 type of an author's consent (Signals' `AUTHOR_TYPEHASH`): the Hand itself, by Core's
 * Hand type, so a consent for one Hand does not pass on another raised under its number and data by
 * another raiser.
 */
export const AUTHOR_TYPES = {
  Author: [{ name: "hand", type: "Hand" }],
  Hand: GIVE_TYPES.Hand,
} as const;

/** What an author signs to let anyone record it as the one who asked through `hand` (`mintThankByAuthor`), under Signals' domain. */
export function authorTypedData(at: { chainId: number; signals: Address }, hand: Hand) {
  return {
    domain: { ...SIGNALS_DOMAIN, chainId: at.chainId, verifyingContract: at.signals },
    types: AUTHOR_TYPES,
    primaryType: "Author" as const,
    message: { hand },
  };
}

/* ---------------------------------------------------------------- the one who raised, the ones who passed it on */

/**
 * Mints the ✋ of Hand `handId` for its raiser in Core (`mintRaise`): once a Hand, open, thanked or
 * refunded. Where the Hand's data names an author the ✋ is still the raiser's. Anyone may send it.
 */
export function mintRaiseCall(signals: Address, handId: bigint): Call {
  return { to: signals, data: encodeFunctionData({ abi: SIGNALS_ABI, functionName: "mintRaise", args: [handId] }) };
}

/**
 * Mints a thanked Hand's 🤝 for the payee of the Shake at `position`, counted from 0 at the root key
 * (`mintShake`): one an account on a Hand, for a Shake that kept no margin too. `give` is the Give the
 * raiser thanked and `shakes` its whole route in order, both as `routeOf` (proof.ts) rebuilds them
 * from Core's events. The payee sends it itself and needs no `consent`; anyone else brings the
 * payee's signature of `shakerTypedData`. Signals refuses a Shake that names nobody or the Hand's own
 * raiser (`NoShaker`).
 */
export function mintShakeCall(signals: Address, handId: bigint, give: Give, shakes: readonly Shake[], position: number, consent: Hex = "0x"): Call {
  return {
    to: signals,
    data: encodeFunctionData({ abi: SIGNALS_ABI, functionName: "mintShake", args: [handId, give, shakes, BigInt(position), consent] }),
  };
}

/** The EIP-712 type of a payee's consent to its 🤝 (Signals' `SHAKER_TYPEHASH`), the Hand by Core's Hand type as in `AUTHOR_TYPES`. */
export const SHAKER_TYPES = {
  Shaker: [
    { name: "hand", type: "Hand" },
    { name: "account", type: "address" },
    { name: "position", type: "uint256" },
    { name: "nextKey", type: "address" },
  ],
  Hand: GIVE_TYPES.Hand,
} as const;

/**
 * What the payee of a Shake signs to let anyone mint its 🤝 (`mintShakeCall`), under Signals' domain:
 * the Hand, `account`, the payee itself, the Shake's `position` counted from 0 at the root key, and
 * the `nextKey` it passes the Hand on to. All of it is known once the Shake is made, so it can be
 * signed then, before any thank. It holds on every route that names the account at that place with
 * that next key, whatever margin the Shake keeps. This is not `ShakenBy` (shaker.ts), which says who
 * made a Shake and which Signals never reads.
 */
export function shakerTypedData(at: { chainId: number; signals: Address }, hand: Hand, shake: { account: Address; position: number; nextKey: Address }) {
  return {
    domain: { ...SIGNALS_DOMAIN, chainId: at.chainId, verifyingContract: at.signals },
    types: SHAKER_TYPES,
    primaryType: "Shaker" as const,
    message: { hand, account: shake.account, position: BigInt(shake.position), nextKey: shake.nextKey },
  };
}
