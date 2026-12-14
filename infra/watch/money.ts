/**
 * The money, read at one block on two nodes that must agree.
 *
 * What Core owes in a token is the rewards of its open Hands and what waits in `pending`. Both are
 * read from Core's own views, never summed from events:
 *
 *   rewards   `hands(1..handsCount)`. A closed Hand never opens again, so after the first look only
 *             the open ones and the new ones are read.
 *   pending   a mapping nobody can list, so its payees have to be known. A payout can start to wait
 *             only in the transaction that closes a Hand: for a refund its payee is the raiser, for
 *             a thank Core's `Pending` logs name it (payouts.ts). The amount is then
 *             `pending(token, payee)` itself, read again at every look until it is zero.
 *
 * What one look learnt (`Books`) is kept for the next. It is only a saving: without it, or when it
 * is of another chain, or when the chain no longer has its block, or when the app lists other
 * tokens, or when the open Hands do not add up with Core's three counters, everything is counted
 * again from Hand 1. Nodes may no longer have the logs of old thanks then: those Hands stay in
 * `unread`, and `core-payees` says whether Core holds money that could be theirs.
 *
 * Only the tokens the app lists are counted. Anyone may raise a Hand in a token of their own, and
 * such a token answers whatever it likes.
 */
import { aHandCoreAbi, aHandSignalsAbi } from "@ahand/abi";
import { erc20Abi, formatUnits, keccak256, parseUnits, stringToBytes, zeroHash, type Address, type Hex, type PublicClient } from "viem";

import { PATIENCE, need, said, type Found, type Patience } from "./found.ts";
import { BOOKS_AGE, LOGS_FOR, type Marks } from "./marks.ts";
import { hostOf, sharedAnswer, type Node } from "./nodes.ts";
import { readPayouts, type Due } from "./payouts.ts";
import type { MoneySpec, SignalsFacts } from "./settings.ts";

/** What is known of Core at one block. Amounts are decimal strings in the token's smallest units, so it keeps as JSON. */
export interface Books {
  chain: number;
  core: Address;
  block: string;
  hash: Hex;
  time: number;
  /** Core's `handsCount`: every Hand up to it has been read. */
  hands: number;
  /** The open Hands in listed tokens. */
  open: Record<string, { token: Address; reward: string }>;
  /** The open Hands in tokens the app does not list: counted, never summed. */
  strange: string[];
  /** Payouts waiting in Core, and the second the oldest of each began to wait. */
  waiting: { token: Address; payee: Address; amount: string; since: number }[];
  /** Thanked Hands whose payouts no node has given yet (payouts.ts): whom they left waiting is not known. */
  unread: Due[];
  /** Core's balance of each listed token. */
  balance: Record<Address, string>;
  /** What left Core since the look before, by token; absent on a first look. */
  left?: Record<Address, string>;
}

/** Everything the money checks read from one node at one block. */
export interface Snapshot {
  books: Books;
  tip: Record<Address, string>;
  code: Record<string, Hex>;
  signals: SignalsFacts | null;
}

/** What left Core between two looks. */
export interface Flow {
  block: string;
  time: number;
  left: Record<Address, string>;
}

const HOUR = 3_600;
const DAY = 86_400;
const lower = (address: Address) => address.toLowerCase() as Address;
const total = (amounts: Iterable<string>) => [...amounts].reduce((sum, amount) => sum + BigInt(amount), 0n);

/** Many reads of one block, in as few calls as they fit in. */
function reader(client: PublicClient, spec: MoneySpec, blockNumber: bigint) {
  return <T>(contracts: readonly { address: Address; abi: unknown; functionName: string; args?: readonly unknown[] }[]) =>
    contracts.length === 0
      ? Promise.resolve([] as T[])
      : (client.multicall({ contracts: contracts as never, blockNumber, allowFailure: false, multicallAddress: spec.multicall, batchSize: 8_192 }) as Promise<T[]>);
}

type HandRow = readonly [raiser: Address, expiry: number, openedAt: number, closedAt: number, token: Address, payoutGasK: number, minClaimBps: number, reward: bigint, rootKey: Address, dataHash: Hex];

/** The Hands at one block: every one, or those open or not yet raised at the look before. */
interface Hands extends Pick<Books, "hash" | "time" | "hands" | "open" | "strange"> {
  /** Whether it was carried on from the look before. */
  carried: boolean;
  /** What these Hands brought into Core since then, by token. */
  came: Record<Address, string>;
  /** Closed since then, with a reward. */
  refunded: { token: Address; payee: Address; since: number }[];
  thanked: Due[];
}

async function readHands(client: PublicClient, spec: MoneySpec, at: bigint, before: Books | undefined): Promise<Hands> {
  const block = await client.getBlock({ blockNumber: at });
  const read = reader(client, spec, at);
  const core = { address: spec.core, abi: aHandCoreAbi } as const;
  const listed = new Set(spec.tokens.map((token) => lower(token.address)));

  const [hands, thanks, refunds] = (await read<bigint>(["handsCount", "thanksCount", "refundsCount"].map((functionName) => ({ ...core, functionName })))).map(Number) as [number, number, number];
  const known = before ? [...Object.keys(before.open), ...before.strange].map(Number) : [];
  const from = before?.hands ?? 0;
  const ids = [...known, ...Array.from({ length: Math.max(0, hands - from) }, (_, i) => from + 1 + i)].sort((a, b) => a - b);
  const rows = await read<HandRow>(ids.map((id) => ({ ...core, functionName: "hands", args: [BigInt(id)] })));

  const open: Books["open"] = {};
  const strange: string[] = [];
  const came: Record<Address, bigint> = {};
  const closed: { hand: number; raiser: Address; token: Address; reward: string; closedAt: number }[] = [];
  rows.forEach(([raiser, , , closedAt, address, , , reward], i) => {
    const hand = ids[i]!;
    const token = lower(address);
    if (!listed.has(token)) {
      if (closedAt === 0) strange.push(String(hand));
      return;
    }
    came[token] = (came[token] ?? 0n) + reward - BigInt(before?.open[hand]?.reward ?? 0);
    if (closedAt === 0) open[hand] = { token, reward: reward.toString() };
    else if (reward > 0n) closed.push({ hand, raiser: lower(raiser), token, reward: reward.toString(), closedAt });
  });
  // Every Hand is open, thanked or refunded, so the open ones are the rest.
  if (Object.keys(open).length + strange.length !== hands - thanks - refunds) {
    need(before, "the node's answers do not add up with Core's counters");
    return readHands(client, spec, at, undefined);
  }
  const ends = await read<readonly [Hex, ...unknown[]]>(closed.map(({ hand }) => ({ ...core, functionName: "thanks", args: [BigInt(hand)] })));
  const isThanked = (_: unknown, i: number) => ends[i]![0] !== zeroHash;
  return {
    hash: block.hash,
    time: Number(block.timestamp),
    carried: before !== undefined,
    hands,
    open,
    strange,
    came: Object.fromEntries(Object.entries(came).map(([token, amount]) => [token, amount.toString()])),
    refunded: closed.filter((each, i) => !isThanked(each, i)).map(({ token, raiser, closedAt }) => ({ token, payee: raiser, since: closedAt })),
    thanked: closed.filter(isThanked).map(({ raiser: _, ...due }) => due),
  };
}

/** What the contracts hold and are at the same block, and what waits in Core for each of `payees`. */
interface Holdings extends Omit<Snapshot, "books"> {
  hash: Hex;
  balance: Books["balance"];
  pending: string[];
}

async function readHoldings(client: PublicClient, spec: MoneySpec, at: bigint, payees: readonly { token: Address; payee: Address }[]): Promise<Holdings> {
  const read = reader(client, spec, at);
  const { hash } = await client.getBlock({ blockNumber: at });
  const pending = await read<bigint>(payees.map(({ token, payee }) => ({ address: spec.core, abi: aHandCoreAbi, functionName: "pending", args: [token, payee] })));
  const heldBy = async (account: Address | null) => {
    const held = account ? await read<bigint>(spec.tokens.map((token) => ({ address: token.address, abi: erc20Abi, functionName: "balanceOf", args: [account] }))) : [];
    return Object.fromEntries(spec.tokens.map((token, i) => [lower(token.address), (held[i] ?? 0n).toString()]));
  };
  const [balance, tip] = [await heldBy(spec.core), await heldBy(spec.tip)];
  const code: Snapshot["code"] = {};
  for (const { name, address } of spec.code) code[name] = keccak256((await client.getCode({ address, blockNumber: at })) ?? "0x");

  let facts: SignalsFacts | null = null;
  if (spec.signals) {
    const of = { address: spec.signals.address, abi: aHandSignalsAbi } as const;
    const [owner, pendingOwner, measure, meta, count] = await read<unknown>(["owner", "pendingOwner", "measure", "meta", "doneesCount"].map((functionName) => ({ ...of, functionName })));
    const rows = await read<readonly [Address, boolean]>(Array.from({ length: Number(count) }, (_, i) => ({ ...of, functionName: "donees", args: [BigInt(i + 1)] })));
    const donees = rows.filter(([, listed]) => listed).map(([account]) => lower(account));
    facts = { owner: owner as Address, pendingOwner: pendingOwner as Address, measure: measure as Address, meta: meta as Address, donees: donees.sort() };
  }
  return { hash, pending: pending.map(String), balance, tip, code, signals: facts };
}

/** Whether `books` are of this very Core, on this very chain: Core has one address on every chain. */
export const isOf = (books: Books, spec: MoneySpec): boolean => books.chain === spec.chain && books.core === spec.core;

/** Whether `books` can be carried on from: they are of this Core and count the tokens listed now. */
const fits = (books: Books, spec: MoneySpec) =>
  isOf(books, spec) && JSON.stringify(Object.keys(books.balance).sort()) === JSON.stringify(spec.tokens.map((token) => lower(token.address)).sort());

/** Everyone for whom money may wait in Core, each with the second they began to wait: who waited before, and whom the Hands closed since name. */
function waitersOf(spec: MoneySpec, hands: Hands, due: readonly Due[], payees: ReadonlyMap<number, ReadonlySet<Address>>, before: Books | undefined): { token: Address; payee: Address; since: number }[] {
  const listed = new Set(spec.tokens.map((token) => lower(token.address)));
  const waiters = new Map<string, { token: Address; payee: Address; since: number }>();
  const named = due.flatMap(({ hand, token, closedAt }) => [...(payees.get(hand) ?? [])].map((payee) => ({ token, payee, since: closedAt })));
  for (const { token, payee, since } of [...(before?.waiting ?? []), ...hands.refunded, ...named]) {
    const key = `${token} ${payee}`;
    if (listed.has(token) && !((waiters.get(key)?.since ?? Infinity) <= since)) waiters.set(key, { token, payee, since: Math.min(since, hands.time) });
  }
  return [...waiters.keys()].sort().map((key) => waiters.get(key)!);
}

/** Whether the block the money was read at is a recent one: nodes that stand still agree with each other too. */
export function freshness(books: Books | undefined, now: number): Found {
  const age = books && now - books.time;
  return { check: "chain-fresh", what: "the block the money is read at is recent", holds: age === undefined ? undefined : age <= BOOKS_AGE, ...(age === undefined ? {} : { detail: `${Math.max(0, Math.round(age / 60))} min old` }) };
}

const NODES = "two nodes of the chain give the same answer";
const AGREE = "no other node says otherwise at that block";

/**
 * A snapshot two nodes agree on, or what stands in the way.
 *
 * The block is the newest that two nodes know Ethereum to have: one node standing still holds no
 * other back, and one that runs ahead leads no other on. `before` counts only where two nodes
 * still have its block, so the memory of another chain, or of one begun anew, is let go.
 */
export async function readTogether(nodes: readonly Node[], spec: MoneySpec, before?: Books, options: { patience?: Patience; logsForMs?: number } = {}): Promise<{ snapshot?: Snapshot; found: Found[] }> {
  const { patience = PATIENCE, logsForMs = LOGS_FOR * 1_000 } = options;
  const safe = new Map<Node, bigint>();
  const silent = new Map<Node, string>();
  for (let left = patience.tries; left > 0 && safe.size < 2; left--) {
    if (left < patience.tries) await Bun.sleep(patience.pauseMs);
    await Promise.all(
      nodes.filter((node) => !safe.has(node)).map(async (node) => {
        try {
          safe.set(node, (await node.client.getBlock({ blockTag: "safe" })).number);
          silent.delete(node);
        } catch (error) {
          silent.set(node, `${hostOf(node)}: ${said(error)}`);
        }
      }),
    );
  }
  const why = [...silent.values()];
  const odd: string[] = [];
  const agree = (): Found => ({ check: "chain-agree", what: AGREE, holds: odd.length === 0, ...(odd.length ? { detail: odd.join("; "), quiet: true } : {}) });
  /** The money was not read: said by `chain-nodes` whatever the reason, so that an odd node told before does not hide it. */
  const unread = (reason?: string): { found: Found[] } => ({
    found: [
      { check: "chain-nodes", what: NODES, holds: false, detail: [...(reason ? [reason] : []), ...new Set(why)].join("; ") || "fewer than two nodes are named" },
      odd.length ? agree() : { check: "chain-agree", what: AGREE, holds: undefined },
    ],
  });
  if (safe.size < 2) return unread();

  let at = [...safe.values()].sort((a, b) => (a < b ? 1 : -1))[1]!;
  const up = nodes.filter((node) => safe.has(node));
  const has = async (books: Books) => {
    const same = await Promise.all(up.map(({ client }) => client.getBlock({ blockNumber: BigInt(books.block) }).then((block) => block.hash === books.hash, () => false)));
    return same.filter(Boolean).length >= 2;
  };
  const kept = before && fits(before, spec) && (await has(before)) ? before : undefined;
  if (kept && BigInt(kept.block) > at) at = BigInt(kept.block);
  // One whose safe block is behind may still have this one among its newest.
  const asked = [...up.filter((node) => safe.get(node)! >= at), ...up.filter((node) => safe.get(node)! < at)];

  const differ = () => unread(`no two of ${asked.map(hostOf).join(", ")} say the same at block ${at}`);
  const first = await sharedAnswer(asked, (client) => readHands(client, spec, at, kept), patience);
  why.push(...first.silent);
  odd.push(...first.odd);
  if (first.told < 2) return unread();
  const hands = first.value;
  if (!hands) return differ();

  // The two that agreed are asked first from here on.
  const order = [...first.by, ...asked.filter((node) => !first.by.includes(node))];
  const due = [...hands.thanked, ...(hands.carried ? kept!.unread : [])];
  const payouts = await readPayouts(order, spec.core, due, logsForMs);
  why.push(...payouts.silent);
  const waiters = waitersOf(spec, hands, due, payouts.payees, before && isOf(before, spec) ? before : undefined);
  const second = await sharedAnswer(order, (client) => readHoldings(client, spec, at, waiters), patience);
  why.push(...second.silent);
  odd.push(...second.odd);
  if (second.told < 2) return unread();
  if (!second.value || second.value.hash !== hands.hash) return differ();

  const { pending, balance, tip, code, signals } = second.value;
  const left = Object.entries(balance).map(([token, held]) => {
    const gone = BigInt(kept?.balance[token as Address] ?? 0) + BigInt(hands.came[token as Address] ?? 0) - BigInt(held);
    // Money sent to Core outside a Hand came in unseen: it must not hide what left at another look.
    return [token, (gone > 0n ? gone : 0n).toString()];
  });
  const books: Books = {
    chain: spec.chain,
    core: spec.core,
    block: at.toString(),
    hash: hands.hash,
    time: hands.time,
    hands: hands.hands,
    open: hands.open,
    strange: hands.strange,
    waiting: waiters.map((waiter, i) => ({ ...waiter, amount: pending[i]! })).filter(({ amount }) => amount !== "0"),
    unread: payouts.unread,
    balance,
    ...(hands.carried ? { left: Object.fromEntries(left) } : {}),
  };
  const read: Found = { check: "chain-nodes", what: NODES, holds: true, detail: [`${second.by.map(hostOf).join(" and ")} at block ${at}`, ...new Set(why)].join("; ") };
  return { snapshot: { books, tip, code, signals }, found: [read, agree()] };
}

/** The flows of the last 24 hours with this look's own. A second look at the same block adds nothing. */
export function flowsWith(flows: readonly Flow[], books: Books): Flow[] {
  const recent = flows.filter((flow) => flow.time > books.time - DAY);
  return books.left && !recent.some((flow) => flow.block === books.block) ? [...recent, { block: books.block, time: books.time, left: books.left }] : recent;
}

const WHAT = {
  "core-balance": "Core's balance covers its open Hands and waiting payouts",
  "core-payees": "whom Core may keep a payout for is known",
  "core-waiting": "no payout waits in Core longer than expected",
  "core-flow": "what left Core is within its usual marks",
  "core-code": "the contracts' code is the recorded code",
  "tip-balance": "Tip holds what it is known to hold",
  "signals-settings": "Signals' settings are the expected ones",
} as const;

/** A short name for one separate trouble, the same at every look. */
const mark = (...parts: (string | number)[]) => keccak256(stringToBytes(parts.join(" "))).slice(2, 12);

/** How far an amount has gone past `least`: 0 below it, then one more each time it doubles. */
function steps(amount: bigint, least: bigint): number {
  let count = 0;
  for (let step = least > 0n ? least : 1n; amount >= step; step *= 2n) count++;
  return count;
}

/** What the money checks say of a snapshot; without one nothing could be looked at. */
export function judge(snapshot: Snapshot | undefined, spec: MoneySpec, marks: Marks, flows: readonly Flow[]): Found[] {
  if (!snapshot) return Object.entries(WHAT).flatMap(([check, what]) => (check === "signals-settings" && !spec.signals ? [] : [{ check, what, holds: undefined }]));
  const { books } = snapshot;
  const found: Found[] = [];
  /** `wrong` holds the separate troubles by name, each with how far it has gone; `seen` is what is said when there is none. */
  const add = (check: keyof typeof WHAT, wrong: Wrong, seen: string) => {
    const troubles = Object.entries(wrong);
    const of = { check, what: WHAT[check], quiet: true };
    if (troubles.length === 0) return void found.push({ ...of, holds: true, detail: seen });
    found.push({ ...of, holds: false, detail: troubles.map(([, [text]]) => text).join("; "), marks: Object.fromEntries(troubles.map(([name, [, far]]) => [mark(spec.chain, check, name), far])) });
  };
  type Wrong = Record<string, [text: string, far: number]>;
  const units = (amounts: Readonly<Record<string, string>> | undefined, token: MoneySpec["tokens"][number]) => parseUnits(amounts?.[token.symbol] ?? "0", token.decimals);

  const short: Wrong = {};
  const gone: Wrong = {};
  const stray: Wrong = {};
  const hidden: Wrong = {};
  const late: Wrong = {};
  const held: string[] = [];
  const flown: string[] = [];
  const hours = (since: number) => Math.floor((books.time - since) / HOUR);
  const told = (wait: Books["waiting"][number]) => {
    const token = spec.tokens.find((each) => lower(each.address) === wait.token)!;
    return `${formatUnits(BigInt(wait.amount), token.decimals)} ${token.symbol} for ${wait.payee}, ${hours(wait.since)} h`;
  };
  for (const token of spec.tokens) {
    const address = lower(token.address);
    const say = (amount: bigint) => `${formatUnits(amount, token.decimals)} ${token.symbol}`;
    const rewards = total(Object.values(books.open).filter((hand) => hand.token === address).map((hand) => hand.reward));
    const waiting = total(books.waiting.filter((wait) => wait.token === address).map((wait) => wait.amount));
    const balance = BigInt(books.balance[address] ?? 0);
    const line = `${say(balance)} held, ${say(rewards)} in open rewards, ${say(waiting)} waiting`;
    held.push(line);
    const least = units(marks.least, token);
    if (balance < rewards + waiting) short[address] = [line, steps(rewards + waiting - balance, least)];
    // A thanked Hand that was not read can have left no more waiting than its reward, and no more than Core holds beyond what it is known to owe.
    const spare = balance - rewards - waiting;
    const unread = total(books.unread.filter((due) => due.token === address).map((due) => due.reward));
    const most = spare < unread ? spare : unread;
    if (most > 0n && most >= least) hidden[address] = [`up to ${say(most)} may wait for someone`, steps(most, least)];

    const limit = marks.outflow[token.symbol];
    // The newest look always counts, however long ago the one before it was.
    const since = (seconds: number) => total(flows.filter((flow) => flow.time > books.time - seconds || flow.block === books.block).map((flow) => flow.left[address] ?? "0"));
    const [hour, day] = [since(HOUR), since(DAY)];
    flown.push(`${say(hour)} in an hour, ${say(day)} in a day`);
    for (const [span, amount] of [["hour", hour], ["day", day]] as const) {
      const most = limit && parseUnits(limit[span], token.decimals);
      if (most !== undefined && amount > most) gone[`${address} ${span}`] = [`${say(amount)} left in ${span === "hour" ? "an hour" : "a day"}, the mark is ${limit![span]}`, steps(amount, most)];
    }

    const tip = BigInt(snapshot.tip[address] ?? 0);
    const known = units(marks.tipHolds, token);
    if (tip !== known) stray[address] = [`Tip holds ${say(tip)}`, steps(tip > known ? tip - known : known - tip, least)];

    const old = books.waiting.filter((wait) => wait.token === address && hours(wait.since) >= marks.waitingHours);
    const small = old.filter((wait) => BigInt(wait.amount) < least);
    for (const wait of old) if (!small.includes(wait)) late[`${address} ${wait.payee} ${wait.since}`] = [told(wait), steps(BigInt(wait.amount), least)];
    const dust = total(small.map((wait) => wait.amount));
    if (small.length > 0 && dust >= least) late[`${address} small`] = [`${say(dust)} in ${small.length} smaller payouts`, steps(dust, least)];
  }
  add("core-balance", short, `${held.join("; ")}; ${Object.keys(books.open).length} open Hands${books.strange.length ? `, ${books.strange.length} more in tokens the app does not list` : ""}`);

  add("core-payees", hidden, books.unread.length ? "Core holds nothing beyond what it is known to owe" : "every thank was read");
  if (books.unread.length) found.at(-1)!.detail = `${books.unread.length} thanked Hands not read yet: ${found.at(-1)!.detail}`;

  add("core-waiting", late, books.waiting.map(told).join("; ") || "nothing waits");
  add("core-flow", gone, flown.join("; "));
  // With no look before it, what left since is not known, unless the flows remembered are already past a mark.
  if (!books.left && Object.keys(gone).length === 0) Object.assign(found.at(-1)!, { holds: undefined, detail: "a first look: nothing to compare with yet" });

  const other: Wrong = {};
  for (const { name, address, hash } of spec.code) if (snapshot.code[name] !== hash) other[`${name} ${snapshot.code[name]}`] = [`${name} ${address} has other code`, 0];
  add("core-code", other, spec.code.map(({ name }) => name).join(", "));
  add("tip-balance", stray, "nothing but that");

  if (spec.signals && snapshot.signals) {
    const changed: Wrong = {};
    const { expected } = spec.signals;
    for (const key of ["owner", "pendingOwner", "measure", "meta"] as const) {
      if (lower(snapshot.signals[key]) !== lower(expected[key])) changed[`${key} ${snapshot.signals[key]}`] = [`${key} is ${snapshot.signals[key]}, expected ${expected[key]}`, 0];
    }
    for (const donee of snapshot.signals.donees) if (!expected.donees.includes(donee)) changed[`donee ${donee}`] = [`${donee} is listed as a donee and is not expected`, 0];
    for (const donee of expected.donees) if (!snapshot.signals.donees.includes(donee)) changed[`no donee ${donee}`] = [`${donee} is expected among the donees and is not listed`, 0];
    add("signals-settings", changed, `owner ${snapshot.signals.owner}, ${snapshot.signals.donees.length} donees`);
  }
  return found;
}
