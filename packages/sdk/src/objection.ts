import { aHandSignalsAbi } from "@ahand/abi";
import {
  encodeFunctionData,
  isHex,
  keccak256,
  slice,
  stringToBytes,
  zeroAddress,
  zeroHash,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";

import { nameOf, type Statement } from "./data.js";
import { readLogWindows } from "./chain.js";
import { SIGNALS_DOMAIN } from "./reply.js";
import { approveCall, CORE_ABI, type Call } from "./tx.js";
import { GIVE_TYPES, type Give, type Hand } from "./types.js";

/**
 * Objections in AHandSignals: what a screen reads before one is made, and the calls that make it.
 *
 * Two objections exist, each paid by the one who makes it and never to the account it is against:
 *
 *   downRaiser  a helper the raiser replied to and did not thank, against the raiser, with the
 *               reply's receipt (reply.ts). Priced at 1 % of the reward the receipt names; all of
 *               them on a Hand together take at most 1 % of the Hand's reward in Core (its room).
 *   downGiver   the one who asked through a thanked Hand, against the signer of the Give it
 *               thanked. Priced at 1 % of the Hand's whole reward. Once per Hand.
 *
 * The one who asked is the account Signals records so (`minted(handId).asker`): the raiser of a
 * Hand without data while nobody is recorded; on a Hand with data nobody, until `mintThank` is
 * shown the Hand's whole root list and it names no author (the raiser is recorded), or
 * `mintThankByAuthor` records the author the list names. Until then Signals refuses `downGiver` and a
 * donation on the asking side with `AskerNotRecorded`, so there the objection comes after the mint.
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

/** The ids of the four Signals: 🙌 signed the thanked Give, 🙏 asked, 👍 counted, 👎 objected against. */
export const SIGNAL = { give: 3n, thank: 4n, up: 5n, down: 6n } as const;

/** How long after a Hand's end an objection can be made, in seconds: 30 days. */
export const OBJECTION_WINDOW = 30 * 86_400;

/** One whole token of the measure in the units `counted` and `objected` keep: millionths. */
export const COUNT_UNIT = 1_000_000n;

/** An objection costs 1 % of what it is priced by. */
const PERCENT = 100n;

/* ---------------------------------------------------------------- time */

/** The two fields of Core's `hands(id)` that set a Hand's end. */
export interface HandTimes {
  expiry: number;
  closedAt: number;
}

/**
 * When a Hand ended: its thank when it was closed before the expiry, else its expiry, refunded or
 * not. Undefined for a Hand never raised (expiry 0). Before this second no objection is taken.
 */
export function handEndOf(hand: HandTimes): number | undefined {
  if (hand.expiry === 0) return undefined;
  return hand.closedAt !== 0 && hand.closedAt < hand.expiry ? hand.closedAt : hand.expiry;
}

/** The last second an objection is taken on this Hand: its end plus 30 days. */
export function objectionWindowEndOf(hand: HandTimes): number | undefined {
  const end = handEndOf(hand);
  return end === undefined ? undefined : end + OBJECTION_WINDOW;
}

/**
 * Where `now` (a block's timestamp, never the device's clock) stands against the Hand's window:
 * "missing" never raised, "before" not ended yet, "open" an objection is taken, "late" too late.
 */
export function objectionWindowAt(hand: HandTimes, now: number): "missing" | "before" | "open" | "late" {
  const end = handEndOf(hand);
  if (end === undefined) return "missing";
  if (now < end) return "before";
  return now > end + OBJECTION_WINDOW ? "late" : "open";
}

/* ---------------------------------------------------------------- price */

/** What an objection takes of the measure, in its smallest units, and weighs, in millionths of one token. */
export interface ObjectionPrice {
  amount: bigint;
  weight: bigint;
}

/**
 * `_measured` of Signals: a price in the measure's smallest units, rounded down to whole millionths
 * of one token of a measure of `decimals`. Undefined when that weighs nothing: Signals refuses it
 * (ZeroObjection).
 */
export function measuredPrice(price: bigint, decimals: number): ObjectionPrice | undefined {
  const whole = 10n ** BigInt(decimals);
  const weight = (price * COUNT_UNIT) / whole;
  if (weight === 0n) return undefined;
  return { amount: (weight * whole) / COUNT_UNIT, weight };
}

/** The price of a helper's objection against the raiser for a receipt that names `receiptReward`, before the room is looked at. */
export function receiptObjectionPrice(receiptReward: bigint, decimals: number): ObjectionPrice | undefined {
  return measuredPrice(receiptReward / PERCENT, decimals);
}

/** The price of the asker's objection against the giver of a thanked Hand of reward `handReward`. */
export function thankedObjectionPrice(handReward: bigint, decimals: number): ObjectionPrice | undefined {
  return measuredPrice(handReward / PERCENT, decimals);
}

/** The room left against a Hand's raiser: 1 % of its reward in Core, less what objections took. */
export function roomOf(handReward: bigint, takenAgainstRaiser: bigint): bigint {
  const room = handReward / PERCENT - takenAgainstRaiser;
  return room > 0n ? room : 0n;
}

/**
 * What a helper's objection takes now: its receipt's price, or what is left of the room when that
 * is less. Undefined when nothing is left (NoRoom) or it weighs nothing (ZeroObjection).
 */
export function raiserObjectionTakes(receiptReward: bigint, room: bigint, decimals: number): ObjectionPrice | undefined {
  if (room === 0n) return undefined;
  const price = receiptReward / PERCENT;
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

/** What the objections on a Hand took: against its raiser in the Hand's token, and whether the giver's was made. */
export async function readSaid(client: PublicClient, signals: Address, handId: bigint): Promise<{ againstRaiser: bigint; againstGiver: boolean }> {
  const [againstRaiser, againstGiver] = await client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "said", args: [handId] });
  return { againstRaiser, againstGiver };
}

/**
 * The room left against a Hand's raiser: 1 % of its reward in Core (`hands`) less what Signals
 * records as taken (`said(handId).againstRaiser`), in the Hand's token's smallest units.
 */
export async function readRoom(
  client: PublicClient,
  at: { signals: Address; core: Address; handId: bigint },
): Promise<{ room: bigint; taken: bigint; reward: bigint }> {
  const [hand, said] = await Promise.all([
    client.readContract({ address: at.core, abi: CORE_ABI, functionName: "hands", args: [at.handId] }),
    readSaid(client, at.signals, at.handId),
  ]);
  const reward = hand[7];
  return { room: roomOf(reward, said.againstRaiser), taken: said.againstRaiser, reward };
}

/** Whether `helper` already objected against this Hand's raiser: each helper does so once. */
export function readObjectedBy(client: PublicClient, signals: Address, handId: bigint, helper: Address): Promise<boolean> {
  return client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "objectedBy", args: [handId, helper] });
}

/** A Hand's end and the end of its 30-day window, read from Core; undefined for a Hand never raised. */
export async function readObjectionWindow(
  client: PublicClient,
  core: Address,
  handId: bigint,
): Promise<{ end: number; windowEnd: number } | undefined> {
  const hand = await client.readContract({ address: core, abi: CORE_ABI, functionName: "hands", args: [handId] });
  const times = { expiry: hand[1], closedAt: hand[3] };
  const end = handEndOf(times);
  return end === undefined ? undefined : { end, windowEnd: end + OBJECTION_WINDOW };
}

/** A donee the owner lists now: the number an objection or a donation names, and where the money goes. */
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

/** An account's sums and Signals: `counted` and `objected` in millionths of one token, and its four Signals. */
export interface AccountSignals {
  counted: bigint;
  objected: bigint;
  give: bigint;
  thank: bigint;
  up: bigint;
  down: bigint;
}

/** What Signals holds of one account. */
export async function readAccountSignals(client: PublicClient, signals: Address, account: Address): Promise<AccountSignals> {
  const [counted, objected, balances] = await Promise.all([
    client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "counted", args: [account] }),
    client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "objected", args: [account] }),
    client.readContract({
      address: signals,
      abi: SIGNALS_ABI,
      functionName: "balanceOfBatch",
      args: [[account, account, account, account], [SIGNAL.give, SIGNAL.thank, SIGNAL.up, SIGNAL.down]],
    }),
  ]);
  const [give, thank, up, down] = balances;
  return { counted, objected, give, thank, up, down };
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

/** A receipt as Signals takes it: the reward the reply names, the reply key's signature, and the Hand's whole list. */
export interface SignalsReceipt extends SignalsList {
  reward: bigint;
  sig: Hex;
}

/**
 * The receipt Signals takes, from the reply key's signature (reply.ts `signReply`) and the Hand's
 * whole root list, as `signalsListOf` gives it.
 */
export function signalsReceiptOf(input: { reward: bigint; sig: Hex; statements: readonly Statement[] }): SignalsReceipt {
  return { reward: input.reward, sig: input.sig, ...signalsListOf(input.statements) };
}

/** What `checkReceipt` says: the receipt holds, or the name of the error `downRaiser` would give. */
export type ReceiptCheck = { ok: true } | { ok: false; error: SignalsErrorName | "unknown"; selector: Hex };

/**
 * Signals' own check of a receipt for `helper` on a Hand (`checkReceipt`): the list, the receipt
 * key, the signature, the reward, the helper, and that the helper has not objected yet. It does not
 * look at the Hand's end, its window, its token or the room, so it can be asked while the Hand is
 * open. Signals answers with a selector, zero when the receipt holds; it is named here.
 */
export async function checkReceiptOnChain(
  client: PublicClient,
  at: { signals: Address; handId: bigint; helper: Address },
  receipt: SignalsReceipt,
): Promise<ReceiptCheck> {
  const selector = await client.readContract({
    address: at.signals,
    abi: SIGNALS_ABI,
    functionName: "checkReceipt",
    args: [at.handId, at.helper, receipt.reward, receipt.sig, receipt.names, receipt.values],
  });
  if (/^0x0{8}$/.test(selector)) return { ok: true };
  return { ok: false, error: signalsErrorOf(selector) ?? "unknown", selector };
}

/** One objection, as its `Down` event says it. */
export interface DownLog {
  handId: bigint;
  from: Address;
  to: Address;
  side: "raiser" | "giver";
  /** What it took, in the measure's smallest units. */
  amount: bigint;
  /** What it added to `objected` of `to`, in millionths of one token. */
  weight: bigint;
  /** What its price is 1 % of: the receipt's reward, or the Hand's reward. */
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
 * A Hand's objections from `fromBlock` (e.g. the block of its end) to `toBlock` (default: the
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
  return logs.map((log) => ({
    handId: log.args.handId,
    from: log.args.from,
    to: log.args.to,
    side: log.args.side === 0 ? "raiser" : "giver",
    amount: log.args.amount,
    weight: log.args.weight,
    base: log.args.base,
    byCounted: log.args.byCounted,
    doneeId: log.args.doneeId,
    textHash: log.args.textHash,
    blockNumber: log.blockNumber,
    transactionHash: log.transactionHash,
    logIndex: log.logIndex,
  }));
}

/* ---------------------------------------------------------------- writes */

/** How an objection is paid: to a listed donee in fresh units, or out of the payer's counted sum. */
export type ObjectionPayment = { byCounted: true } | { byCounted: false; doneeId: bigint };

/** What both objections carry beside their own fields: how they are paid and what they commit to. */
export interface ObjectionTerms {
  payment: ObjectionPayment;
  /** What the objection commits to (e.g. `textValue` of its words); Signals never reads it. */
  textHash: Hex;
}

function paymentArgs(payment: ObjectionPayment): [boolean, bigint] {
  return payment.byCounted ? [true, 0n] : [false, payment.doneeId];
}

/** A helper's objection against the raiser of Hand `handId`, with the reply's receipt. Sent by the helper itself. */
export function downRaiserCall(signals: Address, handId: bigint, receipt: SignalsReceipt, terms: ObjectionTerms): Call {
  const [byCounted, doneeId] = paymentArgs(terms.payment);
  return {
    to: signals,
    data: encodeFunctionData({ abi: SIGNALS_ABI, functionName: "downRaiser", args: [handId, receipt, byCounted, doneeId, terms.textHash] }),
  };
}

/** The asker's objection against the signer of `give`, the Give the raiser thanked on Hand `handId`. Sent by the asker itself. */
export function downGiverCall(signals: Address, handId: bigint, give: Give, terms: ObjectionTerms): Call {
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
 * Lets Signals take `amount` of the measure from the payer: the step before an objection paid in
 * fresh units (Signals pays the donee straight from the payer). Not needed out of counted.
 */
export function objectionApprovalCall(measure: Address, signals: Address, amount: bigint): Call {
  return approveCall(measure, signals, amount);
}

/** The calls of one objection in order: the approval when it is paid in fresh units, then the objection. */
export function objectionCalls(input: { measure: Address; signals: Address; amount: bigint; payment: ObjectionPayment; objection: Call }): Call[] {
  return input.payment.byCounted ? [input.objection] : [objectionApprovalCall(input.measure, input.signals, input.amount), input.objection];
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
 * Who donates on a thanked Hand's asking side and objects against its giver, as Signals decides it:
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
