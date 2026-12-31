import { BLOB_LIFETIME, fetchBlobs, newBlobSigner, sealBlob, storeBlobs, tendBlobs, type NostrEvent } from "@ahand/deliver";
import { decodeWhy, downInLogs, encodeWhy, findDownsOn, openAddress, publicWhyKeys, readHand, whyFits, whyHandOf, whyKeysOf, whyKeysOfHand, WHY_BUCKET, type DownLog, type WhyHand, type WhyKeys, type WhyRecord } from "@ahand/sdk";
import { getAddress, type Address, type Hex, type TransactionReceipt } from "viem";
import { generatePrivateKey } from "viem/accounts";

import { clientOf } from "../../chain";
import { config } from "../../config";
import { listingOf, type Comment } from "../../lists";
import { all, deviceClock, forHand, handKey, put, type WhyKept } from "../../store/db";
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
 * The author's device keeps the sealed event from the press on (store `whys`): it goes out once the
 * 👎's receipt names its place, again on the next look when no relay kept it, and is given back to
 * a relay that lost it whenever a reader of the Hand finds it.
 */

/** How long the relays are given to keep a record and serve it back. */
const STORE_MS = 6_000;
/** How long a read of the records waits for the relays. */
const READ_MS = 6_000;

const placeOf = (hand: WhyHand) => handKey(hand.chainId, hand.core, hand.handId);

/** The words keys of Hands whose link was opened in this tab: such a reader holds the link, and keeps nothing of it on the device. */
const opened = new Map<string, WhyKeys>();

/** Notes that this tab opened a link of the Hand, with the keys it gives. */
export function keepWhyKeys(hand: WhyHand, keys: WhyKeys | undefined): void {
  if (keys?.mode === "link") opened.set(placeOf(hand), keys);
}

/**
 * The words keys of a Hand that hides its words, as this device holds them: a link opened in this
 * tab, an answer kept here for it or sent from here (its give link carries the Hand's link part), or
 * the raiser's own record of its salt. Undefined when nothing here holds the salt.
 */
export async function keptWhyKeys(hand: WhyHand, dataHash: Hex): Promise<WhyKeys | undefined> {
  const place = placeOf(hand);
  const here = opened.get(place);
  if (here) return here;
  const raised = await forHand("hands", place).catch(() => []);
  const salt = raised.find((one) => one.salt)?.salt;
  if (salt) return remember(hand, whyKeysOf("link", salt, hand));
  const sameHand = (one: { chainId: number; core: string; handId: string }) => one.chainId === hand.chainId && one.core.toLowerCase() === hand.core.toLowerCase() && one.handId === hand.handId.toString();
  const links = [
    ...(await forHand("inbox", place).catch(() => [])).map((one) => one.giveLink),
    ...(await all("given").catch(() => [])).filter((one) => sameHand(one.hand)).map((one) => one.giveLink),
    ...(await all("held").catch(() => [])).filter((one) => sameHand(one.hand)).map((one) => one.giveLink),
  ];
  for (const link of [...new Set(links)].slice(0, 3)) {
    const keys = await openAddress(link, GET_HAND, OPTIONS).then(
      (one) => whyKeysOfHand(dataHash, one.ofHand, hand),
      () => undefined,
    );
    if (keys?.mode === "link") return remember(hand, keys);
  }
  return undefined;
}

function remember(hand: WhyHand, keys: WhyKeys): WhyKeys {
  opened.set(placeOf(hand), keys);
  return keys;
}

/* ------------------------------------------------------------------ writing */

/**
 * Seals the words of the 👎 put in `tx` at `log`, keeps the sealed record on this device and
 * gives it to the relays. True once the relays serve it back; false leaves it kept, to be sent
 * again (`sendKeptWhys`).
 */
export async function putWhy(hand: WhyHand, keys: WhyKeys, text: string, tx: Hex, log: number): Promise<boolean> {
  const event = sealWhy(hand, keys, text, tx, log);
  const kept: WhyKept = { id: `${tx.toLowerCase()}:${log}`, hand: placeOf(hand), text, mode: keys.mode, event };
  await put("whys", kept).catch(() => undefined);
  return sendWhy(kept);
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

async function sendWhy(kept: WhyKept): Promise<boolean> {
  const stored = await storeBlobs(config.relays, [kept.event], { timeoutMs: STORE_MS }).catch(() => undefined);
  if (!stored?.ok) return false;
  await put("whys", { ...kept, stored: deviceClock() }).catch(() => undefined);
  return true;
}

/** How a 👎's why reads in a list: 👎, a space, the words, so the list's other clients read it as one. */
export const WHY_MARK = "👎 ";

/**
 * Also says a public Hand's why under its post in each list that has it, signed by a key used once
 * and with the 👎's place, which the list proves before it takes it. A why is never anonymous: its
 * words commit to the 👎's own account on the chain. Never throws, and nobody waits for it: the
 * relays hold the words in any case.
 */
export async function sayWhy(hand: WhyHand, text: string, tx: Hex, log: number): Promise<boolean> {
  const ref = { chainId: hand.chainId, core: hand.core, handId: hand.handId.toString() };
  const said = await Promise.all(
    (config.lists ?? []).map(listingOf).map(async (listing) => {
      const thread = await listing.thread(ref, undefined).catch(() => undefined);
      if (!thread) return false;
      return (await listing.say(ref, thread.entry, WHY_MARK + text, { secret: generatePrivateKey() }, { tx, log }).catch(() => ({ ok: false }))).ok;
    }),
  );
  return said.some(Boolean);
}

/** Marks of format and spaces of every kind before the words. */
const LEAD = /^[\p{Cf}\p{Zs}\s]+/u;

/** Whether a comment's words begin with 👎, whatever marks of format or spaces stand before it: on this site 👎 is a 👎's words, and only proven ones are drawn. */
export function saysDown(text: string): boolean {
  return text.replace(LEAD, "").startsWith("👎");
}

/** A list's comment that names a 👎 as the record its words would be, for the reader to prove (`readWhys`). */
export function recordOfComment(hand: WhyHand, comment: Pick<Comment, "text" | "down">): WhyRecord | undefined {
  if (!comment.down || !comment.text.startsWith(WHY_MARK)) return undefined;
  return { v: 1, hand: whyHandOf(hand), kind: "down", text: comment.text.slice(WHY_MARK.length), tx: comment.down.tx.toLowerCase() as Hex, log: comment.down.log };
}

/** The words this device put on a Hand, each with whether the relays keep them; those that did not go out are sent again. */
export async function keptWhys(hand: WhyHand, again = false): Promise<WhyKept[]> {
  const kept = await forHand("whys", placeOf(hand)).catch(() => []);
  if (!again) return kept;
  return Promise.all(kept.map(async (one) => (one.stored ? one : (await sendWhy(one)) ? { ...one, stored: deviceClock() } : one)));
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

/**
 * The whys of one Hand that hold, the oldest first: each proven by its 👎's receipt (Signals' own
 * `Down` of this Hand whose `textHash` its words make). One a 👎: Signals takes one `textHash`.
 * One receipt a transaction, a few at once, for `MOST_DOWNS` transactions at most: what a list
 * proved comes first, then what the relays carry.
 */
export async function readWhys(hand: WhyHand, keys: WhyKeys, listed: readonly WhyRecord[] = []): Promise<Why[]> {
  const signals = config.signals?.address;
  if (!signals) return [];
  const client = clientOf(hand.chainId);
  const name = whyHandOf(hand);
  const { found } = await recordsOf(hand, keys);
  // What a list carries of a public Hand stands beside what the relays carry, and is proven the same way.
  const records: { record: WhyRecord; event?: NostrEvent }[] = [...(keys.mode === "public" ? listed.map((record) => ({ record })) : []), ...found];
  const byTx = new Map<string, { record: WhyRecord; event?: NostrEvent }[]>();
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

/**
 * A 👎 on a person, with what a reader of it can say of its words: `words` where they were found
 * and hold; else why not. "none": it carries none. "sealed": nothing here can read them, the Hand
 * hiding its words and no link of it being here, or the Hand being public and its record gone: the
 * two are not told apart, as a reader without the link cannot tell them. "lost": the reader holds
 * the link, a relay answered, and no record came. "unread": no relay answered. "gone": the relays
 * keep words 180 days, and these are older.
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
  const downs = await findDownsOn(client, signals.address, getAddress(account), signals.fromBlock === undefined ? {} : { fromBlock: BigInt(signals.fromBlock) });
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
      const keys = [publicWhyKeys(dataHash, hand), await keptWhyKeys(hand, dataHash)].filter((one): one is WhyKeys => one !== undefined);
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
  const now = Math.floor(Date.now() / 1000);
  return downs.map((down) => {
    const said = words.get(`${down.transactionHash}:${down.logIndex}`);
    const at = blocks.get(down.blockNumber) ?? 0;
    if (said) return { down, at, words: said };
    if (ZERO.test(down.textHash)) return { down, at, quiet: "none" };
    if (at > 0 && now > at + BLOB_LIFETIME) return { down, at, quiet: "gone" };
    if (!answered.has(down.handId)) return { down, at, quiet: "unread" };
    return { down, at, quiet: sealed.has(down.handId) ? "sealed" : "lost" };
  });
}
