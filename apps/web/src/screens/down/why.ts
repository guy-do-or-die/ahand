import { BLOB_LIFETIME, WRAP_BACKDATE, fetchBlobs, newBlobSigner, sealBlob, storeBlobs, tendBlobs, type NostrEvent } from "@ahand/deliver";
import { CORE_ABI, decodeWhy, downInLogs, encodeWhy, findDownsOn, openAddress, publicWhyKeys, readHand, readHandDowns, readThankedGiver, textCommitOf, whyFits, whyHandOf, whyKeysOf, whyKeysOfHand, WHY_BUCKET, type DownLog, type WhyHand, type WhyKeys, type WhyRecord } from "@ahand/sdk";
import { getAddress, type Address, type Hex, type PublicClient, type TransactionReceipt } from "viem";
import { generatePrivateKey } from "viem/accounts";

import { clientOf } from "../../chain";
import { publicClientOf, WATCH_TIMING } from "../../chain/clients";
import { config } from "../../config";
import { listingOf, type Comment } from "../../lists";
import { answered } from "../../store/answered";
import { all, deviceClock, forHand, handKey, put, remove, type WhyKept } from "../../store/db";
import { onWhoChange, whoNow } from "../../wallet/who";
import type { Role } from "./model";
import { GET_HAND, OPTIONS } from "../my/place";

/**
 * The words of a 👎 (`@ahand/sdk` why.ts) on this site: sealed into one record a 👎 and kept on
 * the delivery relays, where every reader of the Hand finds them under the Hand's own tag.
 *
 * Who reads them. On a public Hand, everyone: its words key comes from the dataHash Core keeps.
 * On an unlisted or hidden one, whoever holds a link of it, the raiser included: the key comes from
 * the salt inside the link, which is never before `#` and never on the chain. The two read the same
 * way, for the salt is in every link of an unlisted Hand as of a hidden one.
 *
 * The author's device keeps the words from the press on (store `whys`), before the 👎 is sent: they
 * are sealed and go out once the 👎's receipt names its place, or, when the tab closed or the send's
 * end was not known, once /down finds that 👎 on the chain on the next look. A record no relay kept
 * goes again on the next look, and is given back to a relay that lost it whenever a reader of the
 * Hand finds it.
 */

/** How long the relays are given to keep a record and serve it back. */
const STORE_MS = 6_000;
/** How long a read of the records waits for the relays. */
const READ_MS = 6_000;

const placeOf = (hand: WhyHand) => handKey(hand.chainId, hand.core, hand.handId);

/**
 * The words keys of Hands whose link was opened in this tab: such a reader holds the link, and
 * keeps nothing of it on the device. They go with the account that leaves: another map takes their
 * place, so a look under way then writes nothing into the one the next person reads.
 */
let opened = new Map<string, WhyKeys>();
onWhoChange((left) => {
  if (left) opened = new Map();
});

/** Notes that this tab opened a link of the Hand, with the keys it gives. */
export function keepWhyKeys(hand: WhyHand, keys: WhyKeys | undefined): void {
  if (keys?.mode === "link") opened.set(placeOf(hand), keys);
}

/**
 * The words keys of a Hand that hides its words, as this device holds them: a link opened in this
 * tab, an answer kept here for it or sent from here (its give link carries the Hand's link part), or
 * the raiser's own record of its salt. The answers that came to the Hand are its raiser's, and their
 * links are kept unsealed: they are read only while the raiser is in. Undefined when nothing here
 * holds the salt.
 */
export async function keptWhyKeys(hand: WhyHand, { dataHash, raiser }: { dataHash: Hex; raiser: Address }): Promise<WhyKeys | undefined> {
  const place = placeOf(hand);
  const kept = opened;
  const here = kept.get(place);
  if (here) return here;
  const remember = (keys: WhyKeys) => (kept.set(place, keys), keys);
  const raised = (await answered(forHand("hands", place))) ?? [];
  const salt = raised.find((one) => one.salt)?.salt;
  if (salt) return remember(whyKeysOf("link", salt, hand));
  const sameHand = (one: { chainId: number; core: string; handId: string }) => one.chainId === hand.chainId && one.core.toLowerCase() === hand.core.toLowerCase() && one.handId === hand.handId.toString();
  const [came, given, held] = await Promise.all([whoNow()?.toLowerCase() === raiser.toLowerCase() ? answered(forHand("inbox", place)) : undefined, answered(all("given")), answered(all("held"))]);
  const links = [...(came ?? []), ...[...(given ?? []), ...(held ?? [])].filter((one) => sameHand(one.hand))].map((one) => one.giveLink);
  for (const link of [...new Set(links)].slice(0, 3)) {
    const keys = await openAddress(link, GET_HAND, OPTIONS).then(
      (one) => whyKeysOfHand(dataHash, one.ofHand, hand),
      () => undefined,
    );
    if (keys?.mode === "link") return remember(keys);
  }
  return undefined;
}

/* ------------------------------------------------------------------ the chain */

/**
 * Reads through each client in turn until one answers, the one that answered last first: a node
 * that keeps no past state answers a read of it with no data, which is an answer, so a fallback
 * transport never moves on from it. `last` is kept by the caller.
 */
export async function inTurn<T>(clients: readonly PublicClient[], read: (client: PublicClient) => Promise<T>, last: { at: number } = { at: 0 }): Promise<T> {
  let failed: unknown;
  // Another read may move `last` meanwhile: this one goes round from where it began.
  const from = last.at;
  for (let step = 0; step < clients.length; step++) {
    const at = (from + step) % clients.length;
    try {
      const out = await read(clients[at]!);
      last.at = at;
      return out;
    } catch (error) {
      failed = error;
    }
  }
  throw failed;
}

/**
 * One client for each RPC of the build's chain, by itself, made on first use: with the short wait
 * of the chain's other reads, so a node that takes a request and says nothing gives way to the
 * next, and with the usual wait and retries, for a node that is only slow and the only one that
 * keeps the past.
 */
let singles: { short: PublicClient[]; long: PublicClient[] } | undefined;
/** The RPC that last served Signals' past state, whichever wait it was given. */
const pastState = { at: 0 };

/**
 * The Downs put on `account` (`findDownsOn`), read through each RPC of the chain in turn until one
 * keeps the past state it needs, beginning with the one that kept it last. Every look gives each a
 * short wait first, so a node that was slow once and then falls silent does not hold the next one.
 */
function downsFound(chainId: number, account: Address): Promise<DownLog[]> {
  const signals = config.signals!;
  const range = signals.fromBlock === undefined ? {} : { fromBlock: BigInt(signals.fromBlock) };
  if (chainId !== config.chain.id || config.chain.rpcUrls.length < 2) return findDownsOn(clientOf(chainId), signals.address, account, range);
  const alone = config.chain.rpcUrls.map((url) => ({ ...config.chain, rpcUrls: [url] }));
  const { short, long } = (singles ??= { short: alone.map((one) => publicClientOf(one, { ...WATCH_TIMING, retryCount: 0 })), long: alone.map((one) => publicClientOf(one)) });
  const read = (client: PublicClient) => findDownsOn(client, signals.address, account, range);
  return inTurn(short, read, pastState).catch(() => inTurn(long, read, pastState));
}

/** What the Downs on one Hand took, as Signals keeps it (`downs(handId)`): nothing on either side where none was put. */
type Taken = Awaited<ReturnType<typeof readHandDowns>>;

/**
 * Every 👎 put on one Hand that ended, thanked or not, found by Signals' state alone
 * (`downsFound`): those on its raiser, by whoever the raiser replied to, and the one on the signer
 * of the Give it thanked. Only the side `taken` names is looked at, or both where that is not known.
 * Undefined when they could not be read, or when fewer were found than Signals took them for: the
 * node that keeps the past may be some blocks behind the one that was asked first.
 */
async function downsOfHand(hand: WhyHand, taken: Taken | undefined): Promise<DownLog[] | undefined> {
  const client = clientOf(hand.chainId);
  try {
    const [[raiser], thanked] = await Promise.all([
      client.readContract({ address: hand.core, abi: CORE_ABI, functionName: "hands", args: [hand.handId] }),
      !taken || taken.againstGiver ? readThankedGiver(client, hand.core, hand.handId) : undefined,
    ]);
    const on = new Set([...(!taken || taken.againstRaiser > 0n ? [raiser] : []), ...(thanked ? [thanked.giver] : [])].map((account) => getAddress(account)));
    const found = (await Promise.all([...on].map((account) => downsFound(hand.chainId, account)))).flat().filter((down) => down.handId === hand.handId);
    const onRaiser = found.reduce((sum, down) => (down.role === "raiser" ? sum + down.amount : sum), 0n);
    if (taken && (onRaiser < taken.againstRaiser || (taken.againstGiver && !found.some((down) => down.role === "giver")))) return undefined;
    return found;
  } catch {
    return undefined;
  }
}

/* ------------------------------------------------------------------ writing */

/** The words one account puts on one side of a Hand: Signals takes one 👎 there, so they are known by it from the press on. */
export function whyIdOf(hand: WhyHand, role: Role, from: Address): string {
  return `${placeOf(hand)}|${role}|${from.toLowerCase()}`;
}

/**
 * Keeps the words of a 👎 before it is sent, with what they commit to: a tab closed while it goes,
 * or a send whose end is not known, leaves them here, to go once the 👎's place is known
 * (`sendKeptWhy`). Kept again, with other words, before another press, unless the words kept were
 * already sealed with their 👎's place: Signals takes one 👎 there, so that record stays as it is.
 * A store that says nothing is waited for once (store/answered.ts) and written to no more: the 👎
 * goes, and its words with it from memory.
 */
export async function keepWhy(hand: WhyHand, keys: WhyKeys, text: string, role: Role, from: Address): Promise<WhyKept> {
  const kept: WhyKept = { id: whyIdOf(hand, role, from), hand: placeOf(hand), role, from: from.toLowerCase(), text, mode: keys.mode, textHash: textCommitOf(text, keys.commit) };
  let waited = false;
  const keep = async (): Promise<WhyKept> => {
    const before = await whyIn(hand, kept.id);
    if (before?.event) return before;
    if (!waited) await put("whys", kept);
    return kept;
  };
  const out = await answered(keep());
  waited = true;
  return out ?? kept;
}

/** Lets go of words kept for a press that put a 👎 without them. */
export async function forgetWhy(hand: WhyHand, role: Role, from: Address): Promise<void> {
  await answered(remove("whys", whyIdOf(hand, role, from)));
}

/** The words this device kept for its own 👎 on one side of a Hand, if it kept any. */
export function keptWhyOf(hand: WhyHand, role: Role, from: Address): Promise<WhyKept | undefined> {
  return answered(whyIn(hand, whyIdOf(hand, role, from)));
}

async function whyIn(hand: WhyHand, id: string): Promise<WhyKept | undefined> {
  return (await forHand("whys", placeOf(hand)).catch(() => [])).find((one) => one.id === id);
}

/**
 * The record of a 👎's words, sealed under the Hand's tag: always in one bucket, and with its end
 * counted from its back-dated `created_at`, so neither its length nor its end says the second it
 * was made, which a 👎 on the chain would tie it to.
 */
export function sealWhy(hand: WhyHand, keys: WhyKeys, text: string, tx: Hex, log: number): NostrEvent {
  const record: WhyRecord = { v: 1, hand: whyHandOf(hand), kind: "down", text, tx, log };
  return sealBlob({ sign: newBlobSigner(), ...keys.reader }, encodeWhy(record), { bucket: WHY_BUCKET, fromCreated: true });
}

/** Gives a sealed record to the relays: kept as stored once they serve it back. */
async function sendWhy(kept: WhyKept): Promise<WhyKept> {
  if (!kept.event) return kept;
  const stored = await storeBlobs(config.relays, [kept.event], { timeoutMs: STORE_MS }).catch(() => undefined);
  if (!stored?.ok) return kept;
  const out = { ...kept, stored: deviceClock() };
  await answered(put("whys", out));
  return out;
}

/**
 * The place of the 👎 that kept words were for, when the device did not see its receipt: among the
 * Downs on `against` (`findDownsOn`), the one this account put on this Hand. "other" when that 👎
 * commits to other words; undefined while none is found.
 */
async function placeOnChain(kept: WhyKept, hand: WhyHand, against: Address): Promise<{ tx: Hex; log: number } | "other" | undefined> {
  const signals = config.signals;
  if (!signals) return undefined;
  const downs = await downsFound(hand.chainId, getAddress(against)).catch(() => undefined);
  const down = downs?.find((one) => one.handId === hand.handId && one.role === kept.role && one.from.toLowerCase() === kept.from);
  if (!down) return undefined;
  if (down.textHash.toLowerCase() !== kept.textHash.toLowerCase()) return "other";
  return { tx: down.transactionHash, log: down.logIndex };
}

/**
 * Brings kept words as far as they go now: once the 👎's place is known (given by its receipt, or
 * found on the chain) sealed with it and kept so, then given to the relays until they serve it back.
 * Undefined when the 👎 on the chain commits to other words: these are let go of. Words sealed for
 * an account that is not in wait for it; a record sealed before goes out all the same.
 */
export async function sendKeptWhy(kept: WhyKept, hand: WhyHand, keys: WhyKeys | undefined, against: Address, place?: { tx: Hex; log: number }): Promise<WhyKept | undefined> {
  if (kept.event) return kept.stored ? kept : sendWhy(kept);
  if (!keys || !kept.text) return kept;
  const at = place ?? (await placeOnChain(kept, hand, against));
  if (at === "other") {
    await answered(remove("whys", kept.id));
    return undefined;
  }
  if (!at) return kept;
  const sealed: WhyKept = { ...kept, tx: at.tx.toLowerCase() as Hex, log: at.log, event: sealWhy(hand, keys, kept.text, at.tx, at.log) };
  await answered(put("whys", sealed));
  return sendWhy(sealed);
}

/** How a 👎's why reads in a list: 👎, a space, the words, so the list's other clients read it as one. */
export const WHY_MARK = "👎 ";

/** When a list that has not proven a why yet is asked again, ms after the first ask: its node reads the receipt through its own RPC, which may not have it yet. */
const SAY_AGAIN = [5_000, 20_000, 60_000];

/**
 * Also says a public Hand's why under its post in each list that has it, signed by a key used once
 * and with the 👎's place, which the list proves before it takes it. A list that could not prove it
 * yet, or did not answer, is asked again a few times; one that already has it counts as said. A why
 * is never anonymous: its words commit to the 👎's own account on the chain. Never throws, and
 * nobody waits for it: the relays hold the words in any case.
 */
export async function sayWhy(hand: WhyHand, text: string, tx: Hex, log: number, wait: (ms: number) => Promise<void> = (ms) => new Promise((done) => setTimeout(done, ms))): Promise<boolean> {
  const ref = { chainId: hand.chainId, core: hand.core, handId: hand.handId.toString() };
  const said = await Promise.all(
    (config.lists ?? []).map(listingOf).map(async (listing) => {
      for (let n = 0; ; n++) {
        const thread = await listing.thread(ref, undefined).catch(() => undefined);
        const offered = thread ? await listing.say(ref, thread.entry, WHY_MARK + text, { secret: generatePrivateKey() }, { tx, log }).catch(() => undefined) : undefined;
        if (offered?.ok || (!offered?.ok && offered?.detail === "why-said")) return true;
        const again = !offered || offered.reason === "unreachable" || offered.detail === "down-unproven";
        if (!again || n >= SAY_AGAIN.length) return false;
        await wait(SAY_AGAIN[n]! - (SAY_AGAIN[n - 1] ?? 0));
      }
    }),
  );
  return said.some(Boolean);
}

/**
 * Whatever draws as nothing before the words: every character that is not a letter, a number, a
 * symbol or a punctuation mark (format and control marks, spaces, combining marks and variation
 * selectors), and the letters and the symbol that are drawn blank (the Hangul fillers, the Braille blank).
 */
const LEAD = /^(?:[^\p{L}\p{N}\p{S}\p{P}]|[\u115F\u1160\u3164\uFFA0\u2800])+/u;

/** Whether a comment's words begin with 👎, whatever marks of format or spaces stand before it: on this site 👎 is a 👎's words, and only proven ones are drawn. */
export function saysDown(text: string): boolean {
  return text.replace(LEAD, "").startsWith("👎");
}

/** The comments of a list drawn as comments: none that says a 👎 or names one, since a proven one stands once as the why and one not proven nowhere. */
export function drawnComments<T extends Pick<Comment, "text" | "down">>(comments: readonly T[]): T[] {
  return comments.filter((one) => !one.down && !saysDown(one.text));
}

/** A list's comment that names a 👎 as the record its words would be, for the reader to prove (`readWhys`). */
export function recordOfComment(hand: WhyHand, comment: Pick<Comment, "text" | "down">): WhyRecord | undefined {
  if (!comment.down || !comment.text.startsWith(WHY_MARK)) return undefined;
  return { v: 1, hand: whyHandOf(hand), kind: "down", text: comment.text.slice(WHY_MARK.length), tx: comment.down.tx.toLowerCase() as Hex, log: comment.down.log };
}

/* ------------------------------------------------------------------ reading */

/** One 👎's words, proven: the record and the 👎 it belongs to. */
export interface Why {
  record: WhyRecord;
  down: DownLog;
  mode: WhyKeys["mode"];
  /** The time of the 👎's block, seconds; absent where it was not read. */
  at?: number;
}

/** How many 👎 a Hand's whys are proven for at most: one on its helper and one a helper on its raiser, so a few dozen, and records that name more are someone's flood. */
const MOST_DOWNS = 32;
/** Receipts read at once. */
const AT_ONCE = 4;

/**
 * The records under a Hand's tag that open with its keys and name it, each with its sealed event,
 * and whether any relay answered to the end: none did, and nothing is known of the records.
 */
async function recordsOf(hand: WhyHand, keys: WhyKeys): Promise<{ found: { record: WhyRecord; event: NostrEvent }[]; answered: boolean }> {
  const name = whyHandOf(hand);
  let answered = false;
  const found = await fetchBlobs(config.relays, keys.reader, { timeoutMs: READ_MS, accept: (text) => decodeWhy(text)?.hand === name, onAnswer: () => (answered = true) }).catch(() => []);
  return { found: found.map(({ text, event }) => ({ record: decodeWhy(text)!, event })), answered };
}

/** Whoever reads a record that holds gives it back to a relay that lost it; one that does not hold goes nowhere. */
function tend(events: readonly NostrEvent[]): void {
  if (events.length > 0) void tendBlobs(config.relays, events).catch(() => undefined);
}

/** The receipts read in this tab, by transaction: a receipt that was found does not change. */
const receipts = new Map<string, Promise<TransactionReceipt | undefined>>();

function receiptOf(client: ReturnType<typeof clientOf>, tx: Hex): Promise<TransactionReceipt | undefined> {
  const id = `${client.chain?.id ?? 0}:${tx.toLowerCase()}`;
  const known = receipts.get(id);
  if (known) return known;
  const read = client.getTransactionReceipt({ hash: tx }).catch(() => undefined);
  receipts.set(id, read);
  // One that was not found may be found later.
  void read.then((receipt) => receipt || receipts.delete(id));
  return read;
}

/** A record and, where the relays gave it, its sealed event. */
type Found = { record: WhyRecord; event?: NostrEvent };

/**
 * The records that are the words of one of the Hand's own Downs, as found on the chain: one a 👎,
 * by its place, and only where its words make the 👎's `textHash`. Records that name any other
 * place are nobody's words, however many they are. Each comes with the events that hold.
 */
export function provenAgainst(hand: WhyHand, keys: Pick<WhyKeys, "commit" | "mode">, records: readonly Found[], downs: readonly DownLog[]): { proven: Map<string, Why>; held: NostrEvent[] } {
  const name = whyHandOf(hand);
  const places = new Map(downs.map((down) => [`${down.transactionHash.toLowerCase()}:${down.logIndex}`, down]));
  const proven = new Map<string, Why>();
  const held: NostrEvent[] = [];
  for (const { record, event } of records) {
    const id = `${record.tx.toLowerCase()}:${record.log}`;
    const down = places.get(id);
    if (record.hand !== name || !down || !whyFits(record, down, keys.commit)) continue;
    if (event) held.push(event);
    if (!proven.has(id)) proven.set(id, { record, down, mode: keys.mode });
  }
  return { proven, held };
}

/**
 * The whys of one Hand that hold, the oldest first, each the words of one of the Hand's own Downs
 * (Signals' `Down` of this Hand whose `textHash` its words make). One a 👎: Signals takes one
 * `textHash`. Signals is asked first whether any was put (`downs(handId)`): where none was, no
 * relay is asked and no past state read, unless a list names one, for a node may answer from
 * before it. The Downs are then found on the chain (`downsOfHand`), so records that name other
 * places, however many, hide none. Only where they could not be read is each record proven by its
 * 👎's receipt instead: one a transaction, a few at once, for `MOST_DOWNS` transactions at most,
 * what a list proved first, then what the relays carry.
 */
export async function readWhys(hand: WhyHand, keys: WhyKeys, listed: readonly WhyRecord[] = []): Promise<Why[]> {
  const signals = config.signals?.address;
  if (!signals) return [];
  const client = clientOf(hand.chainId);
  const name = whyHandOf(hand);
  // What a list carries of a public Hand stands beside what the relays carry, and is proven the same way.
  const named: Found[] = keys.mode === "public" ? listed.map((record) => ({ record })) : [];
  const taken = await readHandDowns(client, signals, hand.handId).catch(() => undefined);
  const none = taken !== undefined && taken.againstRaiser === 0n && !taken.againstGiver;
  if (none && named.length === 0) return [];
  const [{ found }, downs] = await Promise.all([recordsOf(hand, keys), none ? undefined : downsOfHand(hand, taken)]);
  const records = [...named, ...found];
  const { proven, held } = downs ? provenAgainst(hand, keys, records, downs) : await provenByReceipts(client, signals, name, keys, records);
  tend(held);
  // Each why is dated by its 👎's block, the one time nobody's clock says.
  const times = new Map<bigint, number>();
  await Promise.all([...new Set([...proven.values()].map((why) => why.down.blockNumber))].map(async (block) => client.getBlock({ blockNumber: block }).then((one) => times.set(block, Number(one.timestamp)), () => undefined)));
  for (const why of proven.values()) {
    const at = times.get(why.down.blockNumber);
    if (at !== undefined) why.at = at;
  }
  return [...proven.values()].sort((a, b) => (a.down.blockNumber === b.down.blockNumber ? a.down.logIndex - b.down.logIndex : a.down.blockNumber < b.down.blockNumber ? -1 : 1));
}

/** The records proven by their 👎's receipts, where the Hand's Downs could not be found on the chain. */
async function provenByReceipts(client: ReturnType<typeof clientOf>, signals: Address, name: string, keys: WhyKeys, records: readonly Found[]): Promise<{ proven: Map<string, Why>; held: NostrEvent[] }> {
  const byTx = new Map<string, Found[]>();
  for (const one of records) {
    if (one.record.hand !== name) continue;
    const tx = one.record.tx.toLowerCase();
    if (!byTx.has(tx) && byTx.size >= MOST_DOWNS) continue;
    byTx.set(tx, [...(byTx.get(tx) ?? []), one]);
  }
  const proven = new Map<string, Why>();
  const held: NostrEvent[] = [];
  const txs = [...byTx];
  for (let at = 0; at < txs.length; at += AT_ONCE) {
    await Promise.all(
      txs.slice(at, at + AT_ONCE).map(async ([tx, ofTx]) => {
        const receipt = await receiptOf(client, tx as Hex);
        if (!receipt || receipt.status !== "success") return;
        for (const { record, event } of ofTx) {
          const id = `${tx}:${record.log}`;
          const down = downInLogs(receipt.logs, signals, record.log);
          if (!down || !whyFits(record, down, keys.commit)) continue;
          if (event) held.push(event);
          if (!proven.has(id)) proven.set(id, { record, down, mode: keys.mode });
        }
      }),
    );
  }
  return { proven, held };
}

/**
 * A 👎 on a person, with what a reader of it can say of its words: `words` where they were found
 * and hold; else why not. "none": it carries none. "sealed": nothing here can read them, the Hand
 * hiding its words and no link of it being here, or the Hand being public and its record gone: the
 * two are not told apart, as a reader without the link cannot tell them. "lost": the reader holds
 * the link, a relay answered, and no record came. "unread": no relay answered. "gone": the relays
 * keep words 180 days, and these may be older (`wordsGone`).
 */
export interface DownOn {
  down: DownLog;
  /** The block's time, seconds. */
  at: number;
  words?: string;
  quiet?: "none" | "sealed" | "lost" | "unread" | "gone";
}

const ZERO = /^0x0{64}$/;

/**
 * Whether the relays may have let a 👎's words go by now, both in seconds of the chain: a record
 * ends 180 days after its `created_at`, which is back-dated up to two days before it was sealed, so
 * its end may come two days before 180 days from the 👎's block.
 */
export function wordsGone(at: number, now: number): boolean {
  return at > 0 && now > at + BLOB_LIFETIME - WRAP_BACKDATE;
}

/**
 * The Downs put on `account`, the newest first, each with its words as this device can read them
 * (shell/signals.tsx, the 👎 of a person's sheet). Downs are found by Signals' state alone
 * (`findDownsOn`); a Hand's records are read once, under its public tag and, where this device holds
 * its link, under the tag its salt gives. Only the records that hold are given back to the relays.
 */
export async function downsOn(account: Address): Promise<DownOn[]> {
  const signals = config.signals;
  const core = config.cores.canonical;
  if (!signals || !core) return [];
  const chainId = config.chain.id;
  const client = clientOf(chainId);
  const downs = await downsFound(chainId, getAddress(account));
  const byHand = new Map<bigint, DownLog[]>();
  for (const down of downs) byHand.set(down.handId, [...(byHand.get(down.handId) ?? []), down]);
  const words = new Map<string, string>();
  const sealed = new Set<bigint>();
  const answered = new Set<bigint>();
  const held: NostrEvent[] = [];
  await Promise.all(
    [...byHand].map(async ([handId, ofHand]) => {
      if (ofHand.every((down) => ZERO.test(down.textHash))) return;
      const hand: WhyHand = { chainId, core: core as Address, handId };
      const read = await readHand(client, core as Address, handId).catch(() => undefined);
      if (!read) return;
      const { dataHash } = read.coreHand;
      const keys = [publicWhyKeys(dataHash, hand), await keptWhyKeys(hand, read.coreHand)].filter((one): one is WhyKeys => one !== undefined);
      if (keys.length === 1) sealed.add(handId);
      for (const one of keys) {
        const { found, answered: some } = await recordsOf(hand, one);
        if (some) answered.add(handId);
        for (const { record, event } of found) {
          const down = ofHand.find((each) => whyFits(record, each, one.commit));
          if (!down) continue;
          words.set(`${down.transactionHash}:${down.logIndex}`, record.text);
          held.push(event);
        }
      }
    }),
  );
  tend(held);
  const blocks = new Map<bigint, number>();
  await Promise.all([...new Set(downs.map((down) => down.blockNumber))].map(async (block) => blocks.set(block, Number((await client.getBlock({ blockNumber: block })).timestamp))));
  // Past the relays' 180 days by the chain's own time, the one "now" of the app.
  const now = await client.getBlock().then((block) => Number(block.timestamp), () => undefined);
  return downs.map((down) => {
    const said = words.get(`${down.transactionHash}:${down.logIndex}`);
    const at = blocks.get(down.blockNumber) ?? 0;
    if (said) return { down, at, words: said };
    if (ZERO.test(down.textHash)) return { down, at, quiet: "none" };
    if (now !== undefined && wordsGone(at, now)) return { down, at, quiet: "gone" };
    if (!answered.has(down.handId)) return { down, at, quiet: "unread" };
    return { down, at, quiet: sealed.has(down.handId) ? "sealed" : "lost" };
  });
}
