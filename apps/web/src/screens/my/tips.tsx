import { findBlockAt, giveHash, LOG_WINDOW, logWindowOf, openAddress, readHand, readLogWindows, TIP_ABI } from "@ahand/sdk";
import { encodeEventTopics, formatLog, getAbiItem, isAddressEqual, numberToHex, parseEventLogs, type AbiEvent, type Address, type Hex, type PublicClient, type RpcLog } from "viem";

import { clientOf, useBlockRead, useHand } from "../../chain";
import { config } from "../../config";
import { get, put, remove, type InboxRecord } from "../../store/db";
import { t, useLang } from "../../i18n";
import { TID } from "../../testids";
import { Emoji, gestureEmoji, minute, money } from "../../ui";
import { isListed, useDecimals } from "../hand/useHeld";
import { GET_HAND, OPTIONS } from "./place";

/**
 * What tips reached this device's place on a Hand (AHandTip): read from Tip's own events, so a
 * tip shows wherever the place is listed. A shaker is found by its payee on the Hand
 * (`ShakerTipped` names it); an answer by the hash of its Give (`GiverTipped` names it), so two
 * answers of one person never show each other's tips. What a tip brought an answer is all it moved
 * to the address the Give names: whoever passed the Hand on to themselves gets their own share of
 * the tip there too, as a payout of its own.
 *
 * Scans start at the Hand's `openedAt` block (never from `deployBlock`) and advance an
 * incremental cursor so each block poll only reads new blocks.
 */
export type TipPlace = { kind: "shaker"; payee: Address } | { kind: "giver"; giveLink: string };

/** One tip an answer got: how much it moved to the Give's payee, and its block's time (seconds). `id` names its place on the chain. */
export interface Tip {
  id: string;
  amount: bigint;
  at: number;
}

/** What a place got: the sum of it all and, for an answer, its latest tips one by one, the oldest first. */
export interface Tips {
  sum: bigint;
  tips: Tip[];
}

/** At most this many of an answer's tips are kept one by one, the latest; the sum holds them all. */
export const TIPS_KEPT = 20;

export interface TipCursor extends Tips {
  openedBlock: bigint;
  scannedTo: bigint;
  give?: { hash: Hex; payee: Address };
}

/** Where cursors are kept: this device's IndexedDB on the site (`deviceCursors`), a Map in tests. */
export interface TipCursors {
  get(key: string): Promise<TipCursor | undefined>;
  set(key: string, cursor: TipCursor): Promise<void>;
  drop(key: string): Promise<void>;
}

const SHAKER = getAbiItem({ abi: TIP_ABI, name: "ShakerTipped" }) as AbiEvent;
/** The first topics of Tip's three events: any of them. */
const TIP_TOPICS = (["Tipped", "ShakerTipped", "GiverTipped"] as const).map((eventName) => encodeEventTopics({ abi: TIP_ABI, eventName })[0]!);

type Found = { args: Record<string, unknown> };

/**
 * How many blocks of a place's logs are asked for at once: a day of Base is 432 000, so in the
 * SDK's windows a Hand open for a week takes over a thousand requests before a tip shows. One
 * contract's logs of one Hand are few, and nodes take so wide a range for them.
 */
export const TIPS_SPAN = 50_000n;

/**
 * Reads the blocks span by span and hands each span's logs to `take` before asking for the next.
 * A span the node does not give whole is read in the SDK's windows, and so is all after it; a
 * chain known to take less than the SDK's window is never asked for a span.
 */
async function readSpans<T>(client: PublicClient, fromBlock: bigint, toBlock: bigint, read: (from: bigint, to: bigint) => Promise<readonly T[]>, take: (logs: readonly T[], to: bigint) => Promise<void>): Promise<void> {
  let wide = logWindowOf(client) === LOG_WINDOW;
  for (let from = fromBlock; from <= toBlock; ) {
    const to = from + TIPS_SPAN - 1n < toBlock ? from + TIPS_SPAN - 1n : toBlock;
    let logs: readonly T[] | undefined;
    if (wide) logs = await read(from, to).catch(() => void (wide = false));
    await take(logs ?? (await readLogWindows(client, { fromBlock: from, toBlock: to }, read)), to);
    from = to + 1n;
  }
}

/**
 * The tips to one Give in a Hand's Tip logs, in chain order (pure). Tip logs `Tipped`, then each
 * shaker's payout, then the giver's, so the payouts since the last `Tipped` are one tip's.
 */
export function tipsToGive(raw: readonly RpcLog[], give: { hash: Hex; payee: Address }): { id: string; amount: bigint; block: bigint; at?: number }[] {
  const found: { id: string; amount: bigint; block: bigint; at?: number }[] = [];
  let shares = 0n;
  for (const log of parseEventLogs({ abi: TIP_ABI, logs: raw.map((one) => formatLog(one)) })) {
    if (log.eventName === "Tipped") shares = 0n;
    else if (log.eventName === "ShakerTipped") shares += isAddressEqual(log.args.payee, give.payee) ? log.args.amount : 0n;
    else if (log.args.giveHash.toLowerCase() === give.hash.toLowerCase()) {
      const time = (log as { blockTimestamp?: bigint | null }).blockTimestamp;
      found.push({ id: `${log.blockNumber}-${log.logIndex}`, amount: log.args.amount + shares, block: log.blockNumber!, ...(time ? { at: Number(time) } : {}) });
    }
  }
  return found;
}

/** Cursors in a Map: for tests, and where this device refuses storage. */
export function memoryCursors(map = new Map<string, TipCursor>()): TipCursors {
  return {
    get: async (key) => map.get(key),
    set: async (key, cursor) => void map.set(key, cursor),
    drop: async (key) => void map.delete(key),
  };
}

const spare = new Map<string, TipCursor>();

/**
 * Cursors in this device's IndexedDB (store `cursors`), so a reload goes on from the last block
 * read instead of from the Hand's opening block. Where storage is refused (some private windows),
 * they live in this tab's memory.
 */
export const deviceCursors: TipCursors = {
  async get(key) {
    const record = await get("cursors", `tips:${key}`).catch(() => undefined);
    if (!record) return spare.get(key);
    // One an older build kept for an answer holds no tips and a sum of another count: it is read from the start again.
    if (record.give && !record.tips) return undefined;
    return {
      openedBlock: BigInt(record.from),
      scannedTo: BigInt(record.to),
      sum: BigInt(record.sum),
      tips: (record.tips ?? []).map((tip) => ({ ...tip, amount: BigInt(tip.amount) })),
      ...(record.give?.hash ? { give: { hash: record.give.hash, payee: record.give.payee } } : {}),
    };
  },
  async set(key, cursor) {
    spare.set(key, cursor);
    await put("cursors", { id: `tips:${key}`, from: cursor.openedBlock.toString(), to: cursor.scannedTo.toString(), sum: cursor.sum.toString(), ...(cursor.give ? { give: cursor.give, tips: cursor.tips.map((tip) => ({ ...tip, amount: tip.amount.toString() })) } : {}) }).catch(() => undefined);
  },
  async drop(key) {
    spare.delete(key);
    await remove("cursors", `tips:${key}`).catch(() => undefined);
  },
};

/** The reads on their way, by cursor: a new block while one is out waits for it, never starts a second. */
const inFlight = new Map<string, Promise<Tips>>();

export function clearTipCursors(): void {
  spare.clear();
  inFlight.clear();
}

/**
 * The tips to `place` up to block `headNumber`. The first read starts at the Hand's
 * opening block (never `deployBlock`); later ones read only the blocks after the cursor. One read
 * per cursor is out at a time: a call while one is out gets that read's answer, and the next block
 * goes on from where it got to. A head behind the cursor (another RPC, a reorganised chain) starts
 * the place over.
 */
export function readTipsTo(
  client: PublicClient,
  tip: Address,
  hand: { chainId: number; core: string; handId: string },
  place: TipPlace,
  headNumber: bigint,
  options: {
    deployBlock?: bigint;
    openedAt?: number;
    cursors?: TipCursors;
    getHand?: Parameters<typeof openAddress>[1];
  } = {},
): Promise<Tips> {
  const placeKey = place.kind === "shaker" ? place.payee.toLowerCase() : place.giveLink;
  const cursorKey = `${hand.chainId}:${hand.core.toLowerCase()}:${hand.handId}:${placeKey}`;
  const out = inFlight.get(cursorKey);
  if (out) return out;
  const read = readOnce(client, tip, hand, place, headNumber, cursorKey, options).finally(() => inFlight.delete(cursorKey));
  inFlight.set(cursorKey, read);
  return read;
}

async function readOnce(
  client: PublicClient,
  tip: Address,
  hand: { chainId: number; core: string; handId: string },
  place: TipPlace,
  headNumber: bigint,
  cursorKey: string,
  options: { deployBlock?: bigint; openedAt?: number; cursors?: TipCursors; getHand?: Parameters<typeof openAddress>[1] },
): Promise<Tips> {
  const none: Tips = { sum: 0n, tips: [] };
  const store = options.cursors ?? deviceCursors;
  let cursor = await store.get(cursorKey);

  if (cursor) {
    if (headNumber === cursor.scannedTo) return cursor;
    if (headNumber < cursor.scannedTo) {
      await store.drop(cursorKey);
      cursor = undefined;
    }
  }

  const handId = BigInt(hand.handId);
  const core = hand.core as Address;
  const minBlock = options.deployBlock ?? 0n;

  let openedBlock: bigint;
  let fromBlock: bigint;
  let give = cursor?.give;

  if (cursor) {
    openedBlock = cursor.openedBlock;
    fromBlock = cursor.scannedTo + 1n;
  } else {
    const openedAt = options.openedAt ?? (await readHand(client, core, handId)).coreHand.openedAt;
    if (openedAt === 0) return none;
    let found: bigint;
    try {
      found = await findBlockAt(client, openedAt);
    } catch (error) {
      if (error instanceof RangeError) return none;
      throw error;
    }
    openedBlock = found > minBlock ? found : minBlock;
    if (openedBlock > headNumber) return none;
    fromBlock = openedBlock;
  }

  let { sum, tips } = cursor ?? none;
  /** Kept after each span, so a tab closed halfway goes on from there. */
  const keep = (scannedTo: bigint) => store.set(cursorKey, { openedBlock, scannedTo, sum, tips, ...(give ? { give } : {}) });
  if (place.kind === "shaker") {
    const payee = place.payee;
    await readSpans(
      client,
      fromBlock,
      headNumber,
      (from, to) => client.getLogs({ address: tip, event: SHAKER, args: { handId, payee }, fromBlock: from, toBlock: to, strict: true } as never) as unknown as Promise<Found[]>,
      async (logs, to) => {
        sum = logs.reduce((so, log) => so + (log.args.amount as bigint), sum);
        await keep(to);
      },
    );
  } else {
    if (!give) {
      const opened = await openAddress(place.giveLink, options.getHand ?? GET_HAND, OPTIONS);
      const parsed = opened.signedGive?.give;
      if (!parsed) return none;
      give = { hash: giveHash(opened.hand, parsed), payee: parsed.payee };
    }
    const own = give;
    await readSpans(
      client,
      fromBlock,
      headNumber,
      (from, to) => client.request({ method: "eth_getLogs", params: [{ address: tip, topics: [TIP_TOPICS, numberToHex(handId, { size: 32 })], fromBlock: numberToHex(from), toBlock: numberToHex(to) }] }),
      async (logs, to) => {
        const found = tipsToGive(logs, own);
        // A node may leave the block's time out of a log: then it is asked for.
        const latest = await Promise.all(found.slice(-TIPS_KEPT).map(async ({ id, amount, block, at }) => ({ id, amount, at: at ?? Number((await client.getBlock({ blockNumber: block })).timestamp) })));
        sum = found.reduce((so, one) => so + one.amount, sum);
        tips = [...tips, ...latest].slice(-TIPS_KEPT);
        await keep(to);
      },
    );
  }
  return { sum, tips };
}

/** Whether the site's Tip pays for this Hand: it reads the main Core on the site's own chain. */
function tipStandsFor(hand: { chainId: number; core: string }): boolean {
  const canonical = config.cores.canonical;
  return Boolean(config.tip && canonical && hand.chainId === config.chain.id && isAddressEqual(hand.core as Address, canonical));
}

/** The tips to this place, read incrementally on new blocks; undefined until read, or where no Tip stands. */
export function useTipsTo(hand: { chainId: number; core: string; handId: string }, place: TipPlace | undefined, openedAt?: number): Tips | undefined {
  const tip = config.tip;
  const here = tipStandsFor(hand);
  const key = here && place ? `${hand.handId}:${place.kind === "shaker" ? place.payee : place.giveLink}` : undefined;
  return useBlockRead(
    key,
    (head) =>
      readTipsTo(clientOf(hand.chainId), tip!, hand, place!, head.number, {
        deployBlock: BigInt(config.deployment?.deployBlock ?? 0),
        ...(openedAt !== undefined ? { openedAt } : {}),
      }),
    hand.chainId,
  ).data;
}

/** The tips to this place and how an amount of the Hand's token is written; undefined until read, and while there are none. */
export function useTips(hand: { chainId: number; core: string; handId: string }, place: TipPlace | undefined): (Tips & { say: (amount: bigint) => string }) | undefined {
  const lang = useLang();
  const read = useHand(hand.core as Address, BigInt(hand.handId), hand.chainId);
  const got = useTipsTo(hand, place, read.data?.coreHand.openedAt);
  const token = read.data?.coreHand.token;
  const decimals = useDecimals(token, hand.chainId);
  if (!got?.sum || !token || decimals === undefined) return undefined;
  return { ...got, say: (amount) => money(amount, decimals, lang, { listed: isListed(token) }) };
}

/** Whether an answer was tipped: undefined until its tips are read, false where no Tip stands or the answer has no link. */
export function useTipped(hand: { chainId: number; core: string; handId: string }, giveLink: string | undefined): boolean | undefined {
  const read = useHand(hand.core as Address, BigInt(hand.handId), hand.chainId);
  const got = useTipsTo(hand, giveLink ? { kind: "giver", giveLink } : undefined, read.data?.coreHand.openedAt);
  if (!giveLink || !tipStandsFor(hand)) return false;
  return got && got.sum > 0n;
}

/** The tips a row's place got, in the row's state: the tip's hand and the sum, named in words. Nothing while there are none. */
export function TipsLine({ hand, place }: { hand: { chainId: number; core: string; handId: string }; place: TipPlace | undefined }) {
  const got = useTips(hand, place);
  return got ? <TipsMark amount={got.say(got.sum)} value={got.sum} /> : null;
}

/** A sum of tips as every row says it: the tip's hand, named in words, and the amount. */
export function TipsMark({ amount, value }: { amount: string; value: bigint }) {
  return (
    <span data-testid={TID.my.tipped} data-value={value.toString()}>
      <Emoji>{gestureEmoji("tip")}</Emoji> {t("my.tipped", { amount })}
    </span>
  );
}

/** One tip of an answer in words: the tip's hand, what it was for and how much. */
export function TipWords({ amount }: { amount: string }) {
  return (
    <>
      <Emoji>{gestureEmoji("tip")}</Emoji> {t("give.thread.tip", { amount })}
    </>
  );
}

/** An answer's tips where it has no conversation to stand in: a line for each, with its time. */
export function TipLines({ hand, giveLink }: { hand: { chainId: number; core: string; handId: string }; giveLink: string }) {
  const lang = useLang();
  const got = useTips(hand, { kind: "giver", giveLink });
  return (
    <>
      {got?.tips.map((tip) => (
        <p key={tip.id} className="ah-label m-0 flex flex-wrap gap-x-3" data-event="tip">
          <span>
            <TipWords amount={got.say(tip.amount)} />
          </span>
          <span className="ah-label--dim">{minute(tip.at, lang)}</span>
        </p>
      ))}
    </>
  );
}

/** What was tipped to an answer from this device (`InboxRecord.tipped`): the raiser's own tips, known without reading the chain's logs. */
export function tippedHere(record: InboxRecord): bigint {
  return (record.tipped ?? []).reduce((sum, one) => sum + BigInt(one.amount), 0n);
}
