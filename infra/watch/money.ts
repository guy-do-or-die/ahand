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
 *             a thank Core's `Pending` events of that very second name it. The amount is then
 *             `pending(token, payee)` itself, read again at every look until it is zero.
 *
 * What one look learnt (`Books`) is kept for the next. It is only a saving: without it, or when the
 * chain no longer has its block, or when the app lists other tokens, or when the open Hands do not
 * add up with Core's three counters, everything is counted again from Hand 1.
 *
 * Only the tokens the app lists are counted. Anyone may raise a Hand in a token of their own, and
 * such a token answers whatever it likes.
 */
import { aHandCoreAbi, aHandSignalsAbi } from "@ahand/abi";
import { handLogsAt } from "@ahand/sdk";
import { erc20Abi, formatUnits, keccak256, parseUnits, stringToBytes, zeroHash, type Address, type Hex, type PublicClient } from "viem";

import { PATIENCE, need, said, type Found, type Patience } from "./found.ts";
import { BOOKS_AGE, type Marks } from "./marks.ts";
import type { MoneySpec, SignalsFacts } from "./settings.ts";

/** What is known of Core at one block. Amounts are decimal strings in the token's smallest units, so it keeps as JSON. */
export interface Books {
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

async function countBooks(client: PublicClient, spec: MoneySpec, block: { number: bigint; hash: Hex; timestamp: bigint }, before: Books | undefined): Promise<Books | undefined> {
  const read = reader(client, spec, block.number);
  const core = { address: spec.core, abi: aHandCoreAbi } as const;
  const listed = new Set(spec.tokens.map((token) => lower(token.address)));

  const [hands, thanked, refunded] = (await read<bigint>(["handsCount", "thanksCount", "refundsCount"].map((functionName) => ({ ...core, functionName })))).map(Number) as [number, number, number];
  const known = before ? [...Object.keys(before.open), ...before.strange] : [];
  const ids = [...known.map(Number), ...Array.from({ length: hands - (before?.hands ?? 0) }, (_, i) => (before?.hands ?? 0) + 1 + i)].sort((a, b) => a - b);
  const rows = await read<HandRow>(ids.map((id) => ({ ...core, functionName: "hands", args: [BigInt(id)] })));

  const open: Books["open"] = {};
  const strange: string[] = [];
  const came: Record<Address, bigint> = {};
  const closed: { id: number; row: HandRow }[] = [];
  rows.forEach((row, i) => {
    const id = String(ids[i]);
    const token = lower(row[4]);
    if (!listed.has(token)) {
      if (row[3] === 0) strange.push(id);
      return;
    }
    came[token] = (came[token] ?? 0n) + row[7] - BigInt(before?.open[id]?.reward ?? 0);
    if (row[3] === 0) open[id] = { token, reward: row[7].toString() };
    else closed.push({ id: ids[i]!, row });
  });
  // Every Hand is open, thanked or refunded, so the open ones are the rest.
  if (Object.keys(open).length + strange.length !== hands - thanked - refunded) return undefined;

  const waits = new Map((before?.waiting ?? []).map(({ token, payee, since }) => [`${token} ${payee}`, { token, payee, since }]));
  const wait = (token: Address, payee: Address, since: number) => {
    const key = `${lower(token)} ${lower(payee)}`;
    const was = waits.get(key);
    if (!was || was.since > since) waits.set(key, { token: lower(token), payee: lower(payee), since });
  };
  const thanks = await read<readonly [Hex, ...unknown[]]>(closed.map(({ id }) => ({ ...core, functionName: "thanks", args: [BigInt(id)] })));
  for (const [i, { id, row }] of closed.entries()) {
    const [raiser, , , closedAt, token] = row;
    if (thanks[i]![0] === zeroHash) {
      wait(token, raiser, closedAt);
      continue;
    }
    const logs = await handLogsAt(client, spec.core, BigInt(id), closedAt);
    need(logs.some((log) => log.eventName === "Thanked"), "the node does not serve the logs of a closed Hand");
    for (const log of logs) if (log.eventName === "Pending") wait(token, (log.args as unknown as { payee: Address }).payee, closedAt);
  }
  const pairs = [...waits.values()].sort((a, b) => (a.token + a.payee < b.token + b.payee ? -1 : 1));
  const amounts = await read<bigint>(pairs.map(({ token, payee }) => ({ ...core, functionName: "pending", args: [token, payee] })));
  const held = await read<bigint>(spec.tokens.map((token) => ({ address: token.address, abi: erc20Abi, functionName: "balanceOf", args: [spec.core] })));

  const balance: Books["balance"] = {};
  const left: NonNullable<Books["left"]> = {};
  spec.tokens.forEach((token, i) => {
    const address = lower(token.address);
    balance[address] = held[i]!.toString();
    if (before?.balance[address] === undefined) return;
    const gone = BigInt(before.balance[address]) + (came[address] ?? 0n) - held[i]!;
    // Money sent to Core outside a Hand came in unseen: it must not hide what left at another look.
    left[address] = (gone > 0n ? gone : 0n).toString();
  });
  return {
    core: spec.core,
    block: block.number.toString(),
    hash: block.hash,
    time: Number(block.timestamp),
    hands,
    open,
    strange,
    waiting: pairs.map((pair, i) => ({ ...pair, amount: amounts[i]!.toString() })).filter((pair) => pair.amount !== "0"),
    balance,
    ...(before ? { left } : {}),
  };
}

/** Core's books at block `at`, carried on from `before` where the chain still has its block. */
export async function readBooks(client: PublicClient, spec: MoneySpec, at: bigint, before?: Books): Promise<Books> {
  const block = await client.getBlock({ blockNumber: at });
  const tokens = spec.tokens.map((token) => lower(token.address)).sort();
  const same = before && before.core === spec.core && JSON.stringify(Object.keys(before.balance).sort()) === JSON.stringify(tokens);
  const kept = same && (await client.getBlock({ blockNumber: BigInt(before.block) })).hash === before.hash ? before : undefined;
  const books = (kept && (await countBooks(client, spec, block, kept))) ?? (await countBooks(client, spec, block, undefined));
  need(books, "the node's answers do not add up with Core's counters");
  return books;
}

export async function readSnapshot(client: PublicClient, spec: MoneySpec, at: bigint, before?: Books): Promise<Snapshot> {
  const read = reader(client, spec, at);
  const books = await readBooks(client, spec, at, before);
  const { tip, signals } = spec;
  const held = tip ? await read<bigint>(spec.tokens.map((token) => ({ address: token.address, abi: erc20Abi, functionName: "balanceOf", args: [tip] }))) : [];
  const code: Snapshot["code"] = {};
  for (const { name, address } of spec.code) code[name] = keccak256((await client.getCode({ address, blockNumber: at })) ?? "0x");

  let facts: SignalsFacts | null = null;
  if (signals) {
    const of = { address: signals.address, abi: aHandSignalsAbi } as const;
    const [owner, pendingOwner, measure, meta, count] = await read<unknown>(["owner", "pendingOwner", "measure", "meta", "doneesCount"].map((functionName) => ({ ...of, functionName })));
    const rows = await read<readonly [Address, boolean]>(Array.from({ length: Number(count) }, (_, i) => ({ ...of, functionName: "donees", args: [BigInt(i + 1)] })));
    const donees = rows.filter(([, listed]) => listed).map(([account]) => lower(account));
    facts = { owner: owner as Address, pendingOwner: pendingOwner as Address, measure: measure as Address, meta: meta as Address, donees: donees.sort() };
  }
  return { books, tip: Object.fromEntries(spec.tokens.map((token, i) => [lower(token.address), (held[i] ?? 0n).toString()])), code, signals: facts };
}

/** Whether the block the money was read at is a recent one: nodes that stand still agree with each other too. */
export function freshness(books: Books | undefined, now: number): Found {
  const age = books && now - books.time;
  return { check: "chain-fresh", what: "the block the money is read at is recent", holds: age === undefined ? undefined : age <= BOOKS_AGE, ...(age === undefined ? {} : { detail: `${Math.max(0, Math.round(age / 60))} min old` }) };
}

const NODES = "two nodes of the chain answer";
const AGREE = "the two nodes say the same at one block";

/** A snapshot two nodes agree on, or what stands in the way. */
export async function readTogether(
  nodes: readonly { url: string; client: PublicClient }[],
  spec: MoneySpec,
  before?: Books,
  patience: Patience = PATIENCE,
): Promise<{ snapshot?: Snapshot; found: Found[] }> {
  let found: Found[] = [];
  for (let left = patience.tries; left > 0; left--) {
    if (left < patience.tries) await Bun.sleep(patience.pauseMs);
    const troubles: string[] = [];
    const host = (url: string) => new URL(url).host;
    // Each node's newest block that Ethereum already has: the oldest of them is on every node.
    const heads = await Promise.all(
      nodes.map(async (node) => {
        try {
          return { ...node, safe: (await node.client.getBlock({ blockTag: "safe" })).number };
        } catch (error) {
          troubles.push(`${host(node.url)}: ${said(error)}`);
          return undefined;
        }
      }),
    );
    const up = heads.filter((head) => head !== undefined);
    const told: { url: string; snapshot: Snapshot }[] = [];
    if (up.length >= 2) {
      let at = up.reduce((least, head) => (head.safe < least ? head.safe : least), up[0]!.safe);
      if (before && BigInt(before.block) > at) at = BigInt(before.block);
      // Two at once; a node that gives up is replaced by the next.
      for (let next = 0; told.length < 2 && next < up.length; ) {
        const asked = up.slice(next, next + 2 - told.length);
        next += asked.length;
        const answers = await Promise.allSettled(asked.map((node) => readSnapshot(node.client, spec, at, before)));
        answers.forEach((answer, i) => {
          if (answer.status === "fulfilled") told.push({ url: asked[i]!.url, snapshot: answer.value });
          else troubles.push(`${host(asked[i]!.url)}: ${said(answer.reason)}`);
        });
      }
    }
    if (told.length < 2) {
      found = [
        { check: "chain-nodes", what: NODES, holds: false, detail: troubles.join("; ") || "fewer than two nodes are named" },
        { check: "chain-agree", what: AGREE, holds: undefined },
      ];
      continue;
    }
    const [one, two] = told as [(typeof told)[0], (typeof told)[0]];
    const same = JSON.stringify(one.snapshot) === JSON.stringify(two.snapshot);
    found = [
      { check: "chain-nodes", what: NODES, holds: true, detail: `${host(one.url)} and ${host(two.url)} at block ${one.snapshot.books.block}` },
      { check: "chain-agree", what: AGREE, holds: same, ...(same ? {} : { detail: differences(one.snapshot, two.snapshot), quiet: true }) },
    ];
    if (same) return { snapshot: one.snapshot, found };
  }
  return { found };
}

/** The fields two snapshots differ in, by path. */
function differences(a: unknown, b: unknown, path = ""): string {
  if (JSON.stringify(a) === JSON.stringify(b)) return "";
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return `${path}: ${JSON.stringify(a)} and ${JSON.stringify(b)}`;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])]
    .map((key) => differences((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key], path ? `${path}.${key}` : key))
    .filter(Boolean)
    .join("; ");
}

/** The flows of the last 24 hours with this look's own. A second look at the same block adds nothing. */
export function flowsWith(flows: readonly Flow[], books: Books): Flow[] {
  const recent = flows.filter((flow) => flow.time > books.time - DAY);
  return books.left && !recent.some((flow) => flow.block === books.block) ? [...recent, { block: books.block, time: books.time, left: books.left }] : recent;
}

const WHAT = {
  "core-balance": "Core's balance covers its open Hands and waiting payouts",
  "core-waiting": "no payout waits in Core longer than expected",
  "core-flow": "what left Core is within its usual marks",
  "core-code": "the contracts' code is the recorded code",
  "tip-balance": "Tip holds what it is known to hold",
  "signals-settings": "Signals' settings are the expected ones",
} as const;

/** A short name for one separate trouble, the same at every look. */
const mark = (...parts: (string | number)[]) => keccak256(stringToBytes(parts.join(" "))).slice(2, 12);

/** What the money checks say of a snapshot; without one nothing could be looked at. */
export function judge(snapshot: Snapshot | undefined, spec: MoneySpec, marks: Marks, flows: readonly Flow[]): Found[] {
  if (!snapshot) return Object.entries(WHAT).flatMap(([check, what]) => (check === "signals-settings" && !spec.signals ? [] : [{ check, what, holds: undefined }]));
  const { books } = snapshot;
  const found: Found[] = [];
  /** `wrong` holds the separate troubles by name; `seen` is what is said when there is none. */
  const add = (check: keyof typeof WHAT, wrong: Record<string, string>, seen: string) => {
    const troubles = Object.entries(wrong);
    found.push({ check, what: WHAT[check], holds: troubles.length === 0, quiet: true, detail: troubles.map(([, text]) => text).join("; ") || seen, ...(troubles.length ? { marks: troubles.map(([name]) => mark(check, name)) } : {}) });
  };

  const short: Record<string, string> = {};
  const gone: Record<string, string> = {};
  const stray: Record<string, string> = {};
  const held: string[] = [];
  const flown: string[] = [];
  for (const token of spec.tokens) {
    const address = lower(token.address);
    const say = (amount: bigint) => `${formatUnits(amount, token.decimals)} ${token.symbol}`;
    const rewards = total(Object.values(books.open).filter((hand) => hand.token === address).map((hand) => hand.reward));
    const waiting = total(books.waiting.filter((wait) => wait.token === address).map((wait) => wait.amount));
    const balance = BigInt(books.balance[address] ?? 0);
    const line = `${say(balance)} held, ${say(rewards)} in open rewards, ${say(waiting)} waiting`;
    held.push(line);
    if (balance < rewards + waiting) short[address] = line;

    const limit = marks.outflow[token.symbol];
    // The newest look always counts, however long ago the one before it was.
    const since = (seconds: number) => total(flows.filter((flow) => flow.time > books.time - seconds || flow.block === books.block).map((flow) => flow.left[address] ?? "0"));
    const [hour, day] = [since(HOUR), since(DAY)];
    flown.push(`${say(hour)} in an hour, ${say(day)} in a day`);
    if (limit && hour > parseUnits(limit.hour, token.decimals)) gone[`${address} hour`] = `${say(hour)} left in an hour, the mark is ${limit.hour}`;
    if (limit && day > parseUnits(limit.day, token.decimals)) gone[`${address} day`] = `${say(day)} left in a day, the mark is ${limit.day}`;

    const tip = BigInt(snapshot.tip[address] ?? 0);
    if (tip !== parseUnits(marks.tipHolds?.[token.symbol] ?? "0", token.decimals)) stray[address] = `Tip holds ${say(tip)}`;
  }
  add("core-balance", short, `${held.join("; ")}; ${Object.keys(books.open).length} open Hands${books.strange.length ? `, ${books.strange.length} more in tokens the app does not list` : ""}`);

  const late: Record<string, string> = {};
  const hours = (since: number) => Math.floor((books.time - since) / HOUR);
  const told = (wait: Books["waiting"][number]) => {
    const token = spec.tokens.find((each) => lower(each.address) === wait.token)!;
    return `${formatUnits(BigInt(wait.amount), token.decimals)} ${token.symbol} for ${wait.payee}, ${hours(wait.since)} h`;
  };
  for (const wait of books.waiting) if (hours(wait.since) >= marks.waitingHours) late[`${wait.token} ${wait.payee} ${wait.since}`] = told(wait);
  add("core-waiting", late, books.waiting.map(told).join("; ") || "nothing waits");
  add("core-flow", gone, books.left ? flown.join("; ") : "a first look: nothing to compare with yet");

  const other: Record<string, string> = {};
  for (const { name, address, hash } of spec.code) if (snapshot.code[name] !== hash) other[`${name} ${snapshot.code[name]}`] = `${name} ${address} has other code`;
  add("core-code", other, spec.code.map(({ name }) => name).join(", "));
  add("tip-balance", stray, "nothing but that");

  if (spec.signals && snapshot.signals) {
    const changed: Record<string, string> = {};
    const { expected } = spec.signals;
    for (const key of ["owner", "pendingOwner", "measure", "meta"] as const) {
      if (lower(snapshot.signals[key]) !== lower(expected[key])) changed[`${key} ${snapshot.signals[key]}`] = `${key} is ${snapshot.signals[key]}, expected ${expected[key]}`;
    }
    for (const donee of snapshot.signals.donees) if (!expected.donees.includes(donee)) changed[`donee ${donee}`] = `${donee} is listed as a donee and is not expected`;
    for (const donee of expected.donees) if (!snapshot.signals.donees.includes(donee)) changed[`no donee ${donee}`] = `${donee} is expected among the donees and is not listed`;
    add("signals-settings", changed, `owner ${snapshot.signals.owner}, ${snapshot.signals.donees.length} donees`);
  }
  return found;
}
