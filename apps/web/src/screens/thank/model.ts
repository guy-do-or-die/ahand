import {
  BPS,
  CORE_ABI,
  TIP_ABI,
  payeeProblem,
  payeeRefused,
  receiptOf,
  usdText,
  type Give,
  type HandEventName,
  type HandLog,
  type PayeeContext,
  type PayeeProblem,
  type Receipt,
  type SignedShake,
} from "@ahand/sdk";
import { decodeEventLog, getAddress, isAddressEqual, parseEventLogs, toEventSelector, zeroAddress, type Address, type Hex, type Log } from "viem";

/**
 * The thank screen's arithmetic and judgements, without React and without the network, so each
 * can be tested on its own. Everything here mirrors what Core does in `thank` (AHandCore.sol
 * `_payShakers`, `_payGiver`, `_pay`): a Shake's margin is `mulDiv(reward, claimBps -
 * nextClaimBps, 10 000)`, rounded down; the giver gets what is left; a payout of zero touches no
 * token and logs nothing.
 */

/** One row of "who gets what", predicted from the route before anything is sent. */
export interface Payout {
  /** "passed": a shaker's Shake; "helped": the Give's payee. */
  kind: "passed" | "helped";
  /** The Shake's position on the route; absent for the giver. */
  position?: number;
  /** Where it lands. A Shake that keeps nothing names the zero address. */
  payee: Address;
  /** The share in basis points: a Shake's margin (`claimBps − nextClaimBps`), or the Give's claim. */
  bps: number;
  amount: bigint;
  /** The numbers the amount is worked out from, for the row's formula. */
  formula: { reward: bigint; bps: number; amount: bigint; rest?: bigint };
  /** A tip's share that is not moved: the tipper's own, or one for Tip or Core. It stays with the tipper. */
  stays?: boolean;
}

/** What Core would pay on `thank` with this reward, row by row in Core's order. */
export function predictPayouts(reward: bigint, signedShakes: readonly SignedShake[], give: Give): Payout[] {
  const rows: Payout[] = [];
  let rest = reward;
  signedShakes.forEach(({ shake }, position) => {
    const bps = shake.claimBps - shake.nextClaimBps;
    const amount = (reward * BigInt(bps)) / BigInt(BPS);
    rest -= amount;
    rows.push({ kind: "passed", position, payee: shake.payee, bps, amount, formula: { reward, bps, amount } });
  });
  rows.push({
    kind: "helped",
    payee: give.payee,
    bps: give.claimBps,
    amount: rest,
    formula: { reward, bps: give.claimBps, amount: rest, rest: reward - rest },
  });
  return rows;
}

/**
 * What AHandTip would move for a tip of `amount` (AHandTip.sol `tip`), row by row in its order:
 * the thank's split of the amount, each shaker its margin of 10 000 rounded down, the Give's payee
 * the rest with the dust. A share for the tipper, Tip or Core is counted and not moved: it stays
 * with the tipper, and never passes to the giver.
 */
export function predictTip(amount: bigint, signedShakes: readonly SignedShake[], give: Give, ctx: { tipper: Address | undefined; tip: Address; core: Address }): Payout[] {
  const stays = (payee: Address) => (ctx.tipper !== undefined && isAddressEqual(payee, ctx.tipper)) || isAddressEqual(payee, ctx.tip) || isAddressEqual(payee, ctx.core);
  return predictPayouts(amount, signedShakes, give).map((row) => (row.amount > 0n && stays(row.payee) ? { ...row, amount: 0n, stays: true } : row));
}

/**
 * Whether a tip along this route from `tipper` would pay a pass anything: a pass kept a share
 * (AHandTip splits a tip only by the signed margins) for someone other than the tipper, Tip or
 * Core, whose share would stay, and no payee on the route is one a tip is never sent to
 * (`tipStops`). Any amount says it: the largest share of a tip is worked out of one this large.
 */
export function tipPaysPasses(signedShakes: readonly SignedShake[], give: Give, ctx: PayeeContext & { tipper: Address; tip: Address }): boolean {
  if (tipStops(predictPayouts(0n, signedShakes, give), ctx).length > 0) return false;
  return predictTip(10n ** 30n, signedShakes, give, ctx).some((row) => row.kind === "passed" && row.amount > 0n && !isAddressEqual(row.payee, zeroAddress));
}

/**
 * The most the amount of a tip may name, for the rows Tip would move of that very amount: the
 * balance, or no bound where part of it stays with the tipper, for then less leaves than is named
 * and it is what leaves that is held to the balance. A share can stay by rounding alone, so an
 * estimate on another amount does not say it.
 */
export function mostToName(payouts: readonly Payout[], balance: bigint): bigint | undefined {
  return payouts.some((row) => row.stays) ? undefined : balance;
}

/**
 * Whether the transaction's own Tip logs moved what the screen said: one tip of this Hand by this
 * payer in its token, along this route and to this Give, every row predicted to a payee, of that
 * amount, and nothing else. Tip names the route in `Tipped` and the Give in `GiverTipped`, which is
 * not logged when nothing moved to the giver: the route alone says it then. Every log
 * of Tip names its Hand and its payer, so other tips in the same transaction (one that a bundler
 * sends for several people) are not taken for it. Read from the receipt, so it needs no second read.
 */
export function tippedAsPredicted(receipt: { logs: readonly Log[] }, payouts: readonly Payout[], at: { tip: Address; handId: bigint; tipper: Address; token: Address; routeHash: Hex; giveHash: Hex }): boolean {
  const logs = parseEventLogs({ abi: TIP_ABI, logs: receipt.logs.filter((log) => isAddressEqual(log.address, at.tip)), args: { handId: at.handId, tipper: at.tipper } });
  const tipped = logs.filter((log) => log.eventName === "Tipped");
  const moved = logs.flatMap((log) => (log.eventName === "Tipped" ? [] : [`${log.args.payee.toLowerCase()}:${log.args.amount}`]));
  const expected = payouts.filter((row) => row.amount > 0n).map((row) => `${row.payee.toLowerCase()}:${row.amount}`);
  const same = (one: Hex, other: Hex) => one.toLowerCase() === other.toLowerCase();
  const named = logs.every((log) => (log.eventName === "Tipped" ? isAddressEqual(log.args.token, at.token) && same(log.args.routeHash, at.routeHash) : log.eventName !== "GiverTipped" || same(log.args.giveHash, at.giveHash)));
  return tipped.length === 1 && named && moved.length === expected.length && expected.every((row, index) => moved[index] === row);
}

/** What the one tip of this Hand by this payer along this route moved, from the transaction's own log: for a tip found on the device after a reload, whose amount no field holds any more. */
export function tippedIn(receipt: { logs: readonly Log[] }, at: { tip: Address; handId: bigint; tipper: Address; routeHash: Hex }): bigint | undefined {
  const logs = parseEventLogs({ abi: TIP_ABI, eventName: "Tipped", logs: receipt.logs.filter((log) => isAddressEqual(log.address, at.tip)), args: { handId: at.handId, tipper: at.tipper } });
  const mine = logs.filter((log) => log.args.routeHash.toLowerCase() === at.routeHash.toLowerCase());
  return mine.length === 1 ? mine[0]!.args.amount : undefined;
}

/** A payee the screen must speak about: refused (Core's, Tip's or Signals' own address) or flagged (the raiser, the token). */
export interface PayeeFinding {
  row: number;
  payee: Address;
  problem: Exclude<PayeeProblem, "ok" | "zero">;
}

/**
 * The payees on this route that need a word. A Shake that keeps nothing names no
 * one and is skipped; a zero payee where money would land never reaches here, because Core's
 * `checkGive` refuses it first (`ZeroPayee`, `AnonymousMargin`).
 */
export function payeeFindings(payouts: readonly Payout[], ctx: PayeeContext): PayeeFinding[] {
  const found: PayeeFinding[] = [];
  payouts.forEach((payout, row) => {
    if (payout.kind === "passed" && payout.bps === 0) return;
    const problem = payeeProblem(payout.payee, ctx);
    if (problem === "ok" || problem === "zero") return;
    found.push({ row, payee: payout.payee, problem });
  });
  return found;
}

/**
 * The payees a tip is never sent to. Signals' own address keeps what Tip sends it. The token's own
 * address refuses it or keeps it: USDC refuses every transfer to itself, and Tip moves each share
 * straight from the tipper, so one refused share fails the whole tip.
 */
export function tipStops(payouts: readonly Payout[], ctx: PayeeContext): PayeeFinding[] {
  return payeeFindings(payouts, ctx).filter((finding) => finding.problem === "signals" || finding.problem === "token");
}

/** Whether any finding stops the thank or the tip: money paid to Core's, Tip's or Signals' own address stays there for good. */
export function payeeRefusedIn(findings: readonly PayeeFinding[]): boolean {
  return findings.some((finding) => payeeRefused(finding.problem));
}

/** A transaction receipt's log, as viem returns it. */
export interface RawLog {
  address: Address;
  topics: readonly Hex[];
  data: Hex;
  blockNumber: bigint | null;
  blockHash: Hex | null;
  transactionHash: Hex | null;
  logIndex: number | null;
}

const HAND_EVENTS = new Set<HandEventName>(["Raised", "Funded", "Extended", "Shaken", "Given", "Thanked", "Refunded", "Paid", "Pending"]);

/** Core's events about this Hand among a receipt's logs, decoded; every other log is left out. */
export function handLogsOf(logs: readonly RawLog[], core: Address, handId: bigint): HandLog[] {
  const out: HandLog[] = [];
  for (const log of logs) {
    if (!isAddressEqual(log.address, core) || log.topics.length === 0) continue;
    let decoded: { eventName: string; args: unknown };
    try {
      decoded = decodeEventLog({ abi: CORE_ABI, topics: log.topics as [Hex, ...Hex[]], data: log.data });
    } catch {
      continue; // one of Core's events that is not a Hand's (Withdrawn), or not Core's at all
    }
    if (!HAND_EVENTS.has(decoded.eventName as HandEventName)) continue;
    const args = decoded.args as Record<string, bigint | number | Address | Hex>;
    if (args.handId !== handId) continue;
    if (log.blockNumber === null || log.blockHash === null || log.transactionHash === null || log.logIndex === null) continue;
    out.push({
      eventName: decoded.eventName as HandEventName,
      args,
      blockNumber: log.blockNumber,
      blockHash: log.blockHash,
      transactionHash: log.transactionHash,
      logIndex: log.logIndex,
    });
  }
  return out;
}

export type ThankVerdict = { ok: true; receipt: Receipt; payouts: Payout[] } | { ok: false; why: string };

/**
 * Success is declared only from the transaction's own logs: `Thanked` and `Given` for this Hand,
 * the Give's signer and payee as sent, and exactly one `Paid` or `Pending` for each payout above
 * zero, of that amount, to that payee, in Core's order. The amounts are worked out again from the
 * reward `Thanked` logged, so a reward added while the thank was on its way is no false alarm.
 */
export function verifyThanked(logs: readonly HandLog[], expected: { signedShakes: readonly SignedShake[]; give: Give }): ThankVerdict {
  if (logs.length === 0) return { ok: false, why: "no event of this hand in the transaction" };
  let receipt: Receipt;
  try {
    receipt = receiptOf([...logs]);
  } catch (error) {
    return { ok: false, why: (error as Error).message };
  }
  if (receipt.closedBy !== "thank") return { ok: false, why: "the transaction holds no Thanked for this hand" };
  const thanked = receipt.rows[0]!;
  const given = receipt.rows.find((row) => row.eventName === "Given");
  if (!given) return { ok: false, why: "no Given" };
  const signer = given.log.args.signer as Address;
  if (!isAddressEqual(signer, expected.give.signer) || !isAddressEqual(given.payee!, expected.give.payee)) {
    return { ok: false, why: "the Given names another signer or payee than the answer that was sent" };
  }

  const payouts = predictPayouts(thanked.amount ?? 0n, expected.signedShakes, expected.give);
  const paid = receipt.rows.filter((row) => row.eventName === "Paid" || row.eventName === "Pending");
  const owed = payouts.filter((payout) => payout.amount > 0n);
  if (paid.length !== owed.length) return { ok: false, why: `${paid.length} payouts logged, ${owed.length} expected` };
  for (const [index, payout] of owed.entries()) {
    const row = paid[index]!;
    if (row.amount !== payout.amount || !isAddressEqual(row.payee!, payout.payee)) {
      return { ok: false, why: `payout ${index} differs from the route` };
    }
  }
  return { ok: true, receipt, payouts };
}

/** Which receipt rows a later read of the chain's logs found again, by transaction and log index. */
export function landedFlags(receipt: Receipt, read: readonly HandLog[]): boolean[] {
  const seen = new Set(read.map((log) => `${log.transactionHash.toLowerCase()}:${log.logIndex}`));
  return receipt.rows.map((row) => seen.has(`${row.log.transactionHash.toLowerCase()}:${row.log.logIndex}`));
}

/** The shaker a re-signed route dropped, with the share its Shake kept on the earlier route. */
export interface DroppedMargin {
  position: number;
  key: Address;
  payee?: Address;
  bps: number;
}

/** Each dropped shaker's share, read from the earlier route whose keys it held. */
export function droppedMargins(
  dropped: readonly { position: number; key: Address; payee?: Address }[],
  earlier: readonly { keys: readonly Address[]; signedShakes: readonly SignedShake[] }[],
): DroppedMargin[] {
  return dropped.map((shaker) => {
    const route = earlier.find((r) => r.keys[shaker.position] !== undefined && isAddressEqual(r.keys[shaker.position]!, shaker.key));
    const shake = route?.signedShakes[shaker.position]?.shake;
    const bps = shake ? shake.claimBps - shake.nextClaimBps : 0;
    return { ...shaker, bps };
  });
}

/** Whether the zero address: a Shake that names no one. */
export function namesNoOne(address: Address): boolean {
  return isAddressEqual(address, zeroAddress);
}

/**
 * What one transaction cost its sender, read from its receipt. Core takes nothing for itself, so
 * this is all the thanks costs beyond the reward: the network's price for the gas it used.
 */
export interface Spent {
  hash: Hex;
  /** The account that sent it and paid for it. */
  from: Address;
  block: bigint;
  gasUsed: bigint;
  /** Wei per gas actually paid (the receipt's `effectiveGasPrice`). */
  gasPrice: bigint;
  /** The L1 data fee of an OP Stack chain, when the receipt carries one. */
  l1Fee?: bigint;
  /** `gasUsed × gasPrice`, plus the L1 data fee where there is one, in wei. */
  fee: bigint;
  /** aHand paid it: the thanks went as an operation in a transaction of its server's (docs/sponsor.md). */
  byAHand?: true;
}

/** The fields of a transaction receipt this reads; `l1Fee` is there on OP Stack chains only. */
export interface ReceiptFacts {
  transactionHash: Hex;
  from: Address;
  blockNumber: bigint;
  gasUsed: bigint;
  effectiveGasPrice: bigint;
  l1Fee?: unknown;
  logs?: readonly { address: Address; topics: readonly Hex[]; data: Hex }[];
}

/** EntryPoint's record of an operation: its sender and its paymaster are its second and third topics, what it was charged the third word of its data. */
const OPERATION = toEventSelector("UserOperationEvent(bytes32,address,address,uint256,bool,uint256,uint256)");

/** Whether `raiser`'s operation went with nobody charged for it: only a server that pays for the whole transaction sends such a one. */
function paidByAHand(logs: ReceiptFacts["logs"] = [], { raiser, entryPoint }: OwnOperation): boolean {
  return logs.some(
    ({ address, topics, data }) =>
      isAddressEqual(address, entryPoint) && topics[0] === OPERATION && BigInt(topics[2] ?? 0) === BigInt(raiser) && BigInt(topics[3] ?? 1) === 0n && data.length >= 194 && BigInt(`0x${data.slice(130, 194)}`) === 0n,
  );
}

/** Whose operation to look for in a receipt, and at which EntryPoint. */
export interface OwnOperation {
  raiser: Address;
  entryPoint: Address;
}

/** A receipt's extra quantity as wei: a client that knows the chain gives a bigint, another the node's hex. */
function quantity(value: unknown): bigint | undefined {
  if (typeof value === "bigint") return value >= 0n ? value : undefined;
  if (typeof value !== "string" || !/^0x[0-9a-fA-F]+$/.test(value)) return undefined;
  return BigInt(value);
}

export function spentOf(receipt: ReceiptFacts, own?: OwnOperation): Spent {
  const l1Fee = quantity(receipt.l1Fee);
  return {
    ...(own && paidByAHand(receipt.logs, own) ? { byAHand: true as const } : {}),
    hash: receipt.transactionHash,
    from: getAddress(receipt.from),
    block: receipt.blockNumber,
    gasUsed: receipt.gasUsed,
    gasPrice: receipt.effectiveGasPrice,
    ...(l1Fee !== undefined ? { l1Fee } : {}),
    fee: receipt.gasUsed * receipt.effectiveGasPrice + (l1Fee ?? 0n),
  };
}

/** The gas and the fee of every step together. */
export function totalSpent(rows: readonly Spent[]): { gasUsed: bigint; fee: bigint } {
  return rows.reduce((sum, row) => ({ gasUsed: sum.gasUsed + row.gasUsed, fee: sum.fee + row.fee }), { gasUsed: 0n, fee: 0n });
}

/** Wei as dollars at a price snapshot's ETH price, written as the SDK's cost line writes them. */
export function usdOfWei(wei: bigint, ethUsd: number): string {
  return usdText((Number(wei) / 1e18) * ethUsd);
}

/**
 * Whether the thank screen says the Hand is closed to this thanks. A refund closes it outright. A
 * thanks closes it only once Core's record of it is read and names another Give: while that record
 * is unknown, or names this very Give, the thanks may be the raiser's own that has just landed, and
 * calling it "another answer" would tell them their own thanks failed.
 */
export function closedTo(state: string | undefined, thankedGiveHash: Hex | undefined, giveHash: Hex): "refunded" | "other" | undefined {
  if (state === "refunded") return "refunded";
  if (state !== "thanked" || thankedGiveHash === undefined) return undefined;
  return thankedGiveHash.toLowerCase() === giveHash.toLowerCase() ? undefined : "other";
}
