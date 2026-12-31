import { CORE_ABI, DATA_FORMAT, findLaterHands, giveHash, handLogsAt, LATER_HANDS_BATCH, LATER_HANDS_CAP, mintRaiseCall, mintShakeCall, mintThankCall, namesAuthor, readHand, routeOf, type Call, type CoreHand, type HandRecord, type SignalsList } from "@ahand/sdk";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { encodeAbiParameters, isAddressEqual, keccak256, zeroAddress, zeroHash, type Address, type Hex, type PublicClient } from "viem";

import { config } from "../config";
import { countAfter, SIGNALS_ABI } from "../screens/down/model";
import { t, useLang } from "../i18n";
import { TID } from "../testids";
import { exactMoney } from "../screens/raise/exact";
import { count } from "../ui/format";
import { useLens, useOpenOne, Dots, Proof, day } from "../ui";
import { calm, drawIn, reveal } from "../ui/reveal";
import type { DownOn } from "../screens/down/why";
import { SignalRing } from "../ui/SignalRing";
import type { Probe } from "../chain/finality";
import { useWho } from "../wallet/who";
import { mintedProbe, raiseMintedProbe, shakeMintedProbe, takesMany, useKeptSend, type SendResult } from "../wallet";
import { sendFailure } from "./send-failure";
import { SendNote } from "./SendNote";

/**
 * A person's Signals in their sheet, from AHandSignals beside Core, all six: ✋ the hands they
 * raised, 🤝 the thanked hands they passed on (one a hand), 🙌 those whose answer was thanked,
 * 🙏 the thanked hands they asked through, 👍 what their donations count, 👎 the 👎 others put
 * on them. Each count is what Signals holds, so a ✋ or a 🤝 nobody has taken yet is not in it;
 * 👍 and 👎 are the square root of whole dollars, as Signals gives them. A hand is a Signal, never
 * a button of its own action.
 *
 * They stand in two rows (`SignalsRow`), every Signal in its place for everybody and in both views,
 * so a count is always found where it was. A Signal is one piece wherever it stands: its count in
 * the middle of a round and its hand standing out of the round's edge (ui/SignalRing.tsx), a zero
 * in a quiet tone. In either row the hands of the left half stand out to the left and those of the
 * right half to the right, so the block is the same on both sides of its middle. The two kinds
 * are two rows and two shapes, so they are told apart before anything is read.
 *
 * First 👍 and 👎, what is counted for and against the person, the larger of the two rows: each
 * in a ring inked as far as the next one is, and beside the ring its words and the sum behind the
 * arc ("$0.28 of $1"), so a small sum shows before it comes to a Signal. On a screen too narrow
 * for the two side by side they stand one under the other. This is how 👍 stands under a donation
 * too (`UpNext`).
 *
 * Then the gestures, in the order a Hand goes through them: what the person did, counted in
 * Hands, each on a disc, four equal places across the block. They have no words on the page until one is pressed: its line then
 * stands under the row, and pressing it again takes the line away.
 *
 * Under 👍 and 👎 stand the facts of the hands the person raised, read from Core: how many, how many
 * thanked, how many went back. An honest refund then does not read as theft. They stand only when
 * there is a 👎 to read them against, and only in someone else's sheet: they are for a reader
 * judging a person, and a person knows their own hands. The lens adds the two sums as Signals
 * holds them.
 *
 * The 👎 of someone's sheet is pressed as a disc is: under it then stand the 👎 put on the account,
 * the newest first, each with what it took, the side it was put on and the day, and under each
 * its words where this device can read them (screens/down/why.ts): every word on a public Hand,
 * and on one that hides its words only where a link of it is here. No Hand is named, for a Hand's
 * number beside a person ties the two together: the lens adds it, as the chain shows it anyway.
 * The Downs are found by Signals' past state on the first press, never by a search of logs.
 *
 * Three reads, apart: the counts on every block (`readSignals`, three calls to Signals); the facts
 * once (`readFacts`); what waits for the viewer once a look (`readWaiting`). The two slower ones
 * find Hands by their numbers and never search logs from the deployment on, and when one fails the
 * counts stand as they were.
 */
export const SIGNAL_ROWS = [
  { id: 1n, hand: "✋", key: "common.person.signals.raise" },
  { id: 2n, hand: "🤝", key: "common.person.signals.shake" },
  { id: 3n, hand: "🙌", key: "common.person.signals.give" },
  { id: 4n, hand: "🙏", key: "common.person.signals.thank" },
  { id: 5n, hand: "👍", key: "common.person.signals.up" },
  { id: 6n, hand: "👎", key: "common.person.signals.down" },
] as const;

const SIGNAL_RAISE = 1n;
const SIGNAL_SHAKE = 2n;
const SIGNAL_THANK = 4n;
const SIGNAL_UP = 5n;
const SIGNAL_DOWN = 6n;

export interface SignalsRead {
  counts: bigint[];
  /** What the person's donations count, in millionths of a whole token: their 👍 are its root. */
  counted: bigint;
  /** What is counted against the person, in the same millionths: their 👎 are its root. */
  downed: bigint;
}

/** The hands a person raised, as Core keeps them: read once there is a 👎 to read them against. */
export interface HandFacts {
  raised: number;
  thanked: number;
  returned: number;
}

/**
 * What waits to be recorded for the viewer: the hands they raised whose ✋ nobody has recorded,
 * oldest first, the thanked hands whose route names them as a Shake's payee and whose 🤝 they have
 * not taken, and the thanked hands they raised whose 🙏 nobody has minted, the last two each with
 * the call that takes it.
 */
export interface Waiting {
  raise: bigint[];
  shake: { handId: bigint; call: Call }[];
  thank: { handId: bigint; call: Call }[];
}

/** The gestures whose Signals can wait for the viewer. */
export type WaitingKind = "raise" | "shake" | "thank";

/**
 * Where this device finds a thanked Hand's whole root list, as Signals is shown it: undefined when
 * nothing kept here holds it. `thanked` is the hash of the Give the raiser thanked, so the answer
 * that was thanked is looked at first. What it gives is checked again (`holdsList`).
 */
export type ListKept = (handId: bigint, dataHash: Hex, thanked: Hex) => Promise<SignalsList | undefined>;

/** Where a read looks: Signals, the one Core it reads, and the forwarder that takes many reads in one request. */
export interface SignalsPlace {
  signals: Address;
  core: Address;
  forwarder?: Address | null;
}

/**
 * The counts and the two sums of one account: three reads of Signals, made on every block while a
 * sheet stands. Nothing of Core is read here, so what the sheet always shows never waits on, or
 * falls with, the slower looks below.
 */
export async function readSignals(client: PublicClient, signals: Address, account: Address): Promise<SignalsRead> {
  const [counts, counted, downed] = (await Promise.all([
    client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "balanceOfBatch", args: [SIGNAL_ROWS.map(() => account), SIGNAL_ROWS.map((row) => row.id)] }),
    client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "counted", args: [account] }),
    client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "downed", args: [account] }),
  ])) as [bigint[], bigint, bigint];
  return { counts, counted, downed };
}

/** Whether a read has a 👎 to set the hands' facts against. 👎 is found by its id, not by its place in the list. */
export function isDowned(read: SignalsRead | undefined): boolean {
  return read !== undefined && (read.downed > 0n || (read.counts[SIGNAL_ROWS.findIndex((row) => row.id === SIGNAL_DOWN)] ?? 0n) > 0n);
}

/** How many reads go in one request through the forwarder: as many as `findLaterHands` puts in one, and always an even number, so two reads of one Hand side by side share a request. */
const READS_A_REQUEST = LATER_HANDS_BATCH - (LATER_HANDS_BATCH % 2);
/** Where there is no forwarder at all, how many reads, each a request of its own, stand open at once. */
const READS_AT_ONCE = 8;

/**
 * Many reads, `READS_A_REQUEST` in one request through the forwarder (Multicall3's `aggregate3`),
 * one request after another. With none given the chain's own Multicall3 is used where viem knows
 * one, as `findLaterHands` does; without either each read is a request of its own, a few at once.
 * Reads in one request through a forwarder are answered by one node in one state.
 */
async function readEach<T>(client: PublicClient, forwarder: Address | null | undefined, contracts: { address: Address; abi: unknown; functionName: string; args: unknown[] }[]): Promise<T[]> {
  if (contracts.length === 0) return [];
  const through = forwarderOf(client, forwarder);
  const read: T[] = [];
  const step = through ? READS_A_REQUEST : READS_AT_ONCE;
  for (let from = 0; from < contracts.length; from += step) {
    const part = contracts.slice(from, from + step);
    read.push(...((through ? await client.multicall({ contracts: part as never, multicallAddress: through, allowFailure: false, batchSize: 0 }) : await Promise.all(part.map((one) => client.readContract(one as never)))) as T[]));
  }
  return read;
}

/** The forwarder reads go through: the one configured, else the chain's own Multicall3 where viem knows one. */
function forwarderOf(client: PublicClient, forwarder: Address | null | undefined): Address | undefined {
  return forwarder ?? client.chain?.contracts?.multicall3?.address ?? undefined;
}

/** A Hand as the look for what waits needs it: whose it is, whether it closed, and the hash of the Give its raiser thanked (zero while none was). */
interface Numbered {
  handId: bigint;
  raiser: Address;
  closedAt: number;
  thanked: Hex;
}

/**
 * Every Hand of Core by its number, newest first, at most as many as `findLaterHands` reads: one
 * read of `hands(id)` each and, beside it in the same request, `thanks(id)`, 100 Hands a request
 * through the forwarder, and no log. The same reads that find the account's own Hands (`handsOf`)
 * say which Hands were closed and which of them were thanked, so the look for a 🤝 named on the
 * chain asks nothing of Core more than the one for the account's ✋. `together`: the two reads of
 * each Hand came from one node in one state, so a closed Hand with no thank went back to its
 * raiser, and was not thanked on a block that node had not seen. `older`: Hands past that many
 * that are read all the same, in the same way, after them (those this device passed on).
 */
async function everyHand(client: PublicClient, at: SignalsPlace, older: readonly bigint[] = []): Promise<{ hands: Numbered[]; together: boolean }> {
  const newest = await client.readContract({ address: at.core, abi: CORE_ABI, functionName: "handsCount" });
  const reads = newest < BigInt(LATER_HANDS_CAP) ? Number(newest) : LATER_HANDS_CAP;
  const window = Array.from({ length: reads }, (_, back) => newest - BigInt(back));
  const oldest = newest - BigInt(reads);
  const ids = [...window, ...[...new Set(older)].filter((handId) => handId > 0n && handId <= oldest).sort((a, b) => (a < b ? 1 : -1))];
  // Two reads a Hand, side by side, and a request holds an even number of them: a Hand's pair never parts.
  const read = await readEach<unknown>(client, at.forwarder, ids.flatMap((handId) => [{ address: at.core, abi: CORE_ABI, functionName: "hands", args: [handId] }, { address: at.core, abi: CORE_ABI, functionName: "thanks", args: [handId] }]));
  const hands = ids.map((handId, index) => {
    const hand = read[index * 2] as readonly [Address, number, number, number];
    const thanks = read[index * 2 + 1] as readonly [Hex, Hex];
    return { handId, raiser: hand[0], closedAt: Number(hand[3]), thanked: thanks[0] };
  });
  return { hands, together: forwarderOf(client, at.forwarder) !== undefined };
}

/**
 * The hands an account raised, by their numbers and not by logs (the SDK's `findLaterHands` from
 * Hand 0): Core numbers its Hands, so a request reads 200 of them through the forwarder, whatever
 * the chain's age. No log is read from the deployment on.
 */
async function handsOf(client: PublicClient, at: SignalsPlace, account: Address): Promise<bigint[]> {
  const look = await findLaterHands(client, at.core, 0n, account, { forwarder: at.forwarder ?? null });
  return (await look.run()).map((hand) => hand.handId);
}

/** The facts of the hands a person raised: how many, how many were thanked, how many went back. Read once, not on every block. */
export async function readFacts(client: PublicClient, at: SignalsPlace, account: Address): Promise<HandFacts> {
  const hands = await handsOf(client, at, account);
  const now = Number((await client.getBlock()).timestamp);
  const states = await Promise.all(hands.map(async (handId) => (await readHand(client, at.core, handId)).stateAt(now)));
  return { raised: hands.length, thanked: states.filter((state) => state === "thanked").length, returned: states.filter((state) => state === "refunded").length };
}

/** A Hand as Core keeps it, and that it is closed: a node a block behind may not know the thank yet. */
async function closedHandOf(client: PublicClient, core: Address, handId: bigint): Promise<CoreHand> {
  const [raiser, expiry, openedAt, closedAt, token, payoutGasK, minClaimBps, reward, rootKey, dataHash] = await client.readContract({ address: core, abi: CORE_ABI, functionName: "hands", args: [handId] });
  if (closedAt === 0) throw new Error(`Hand ${handId} is not closed on this node`);
  return { handId, raiser, expiry, openedAt, closedAt, token, payoutGasK, minClaimBps, reward, rootKey, dataHash };
}

/** The thanked Give and the Hand's whole route, rebuilt from what Core said in the blocks of the thank (the SDK's `handLogsAt` and `routeOf`). Throws when it was not read whole. */
async function thankedRouteOf(client: PublicClient, core: Address, coreHand: CoreHand): Promise<NonNullable<ReturnType<typeof routeOf>>> {
  const logs = await handLogsAt(client, core, coreHand.handId, coreHand.closedAt);
  // Only the closing's logs and the Hand's own fields are read by `routeOf`.
  const record: HandRecord = { chainId: client.chain?.id ?? 0, core, handId: coreHand.handId, block: 0n, coreHand, thank: { giveHash: zeroHash, dataHash: zeroHash }, logs, pending: [], coreHasCode: true };
  const route = routeOf(record);
  if (!route) throw new Error(`the thanked route of Hand ${coreHand.handId} was not read`);
  return route;
}

/**
 * The call that takes one 🤝: the thanked Give and the Hand's whole route (`thankedRouteOf`), and
 * the account's first place in that route. The account sends it itself, so it needs no consent.
 * Undefined only for a thanked route that was read and does not name the account, which never
 * changes. Anything not read whole throws.
 */
export async function shakeCallOf(client: PublicClient, signals: Address, core: Address, handId: bigint, account: Address): Promise<Call | undefined> {
  const route = await thankedRouteOf(client, core, await closedHandOf(client, core, handId));
  const position = route.shakes.findIndex((shake) => isAddressEqual(shake.payee, account));
  return position >= 0 ? mintShakeCall(signals, handId, route.give, route.shakes, position) : undefined;
}

/** Whether a list is the whole one behind `dataHash` as Signals hashes it (`aHand.data/1`): names sorted, none twice, a value for each. */
export function holdsList(dataHash: Hex, list: SignalsList): boolean {
  if (list.names.length !== list.values.length) return false;
  for (let at = 1; at < list.names.length; ++at) if (list.names[at - 1]!.toLowerCase() >= list.names[at]!.toLowerCase()) return false;
  try {
    return keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "bytes32[]" }, { type: "bytes32[]" }], [DATA_FORMAT, list.names, list.values])).toLowerCase() === dataHash.toLowerCase();
  } catch {
    return false;
  }
}

/**
 * The call that mints one 🙏 (Signals' `mintThank`), which anyone may send: it records the raiser
 * as the one who asked, and mints the giver's 🙌 too unless that was minted. It takes two things,
 * and is made only when both are known and checked:
 *
 * - the Give the raiser thanked, rebuilt from Core's `Given` in the blocks of the thank
 *   (`thankedRouteOf`) and checked against the hash Core keeps of it (`thanked`), as Signals checks it;
 * - on a Hand with data, its whole root list, from what this device keeps (`listOf`), checked
 *   against the Hand's dataHash (`holdsList`). A Hand without data needs none.
 *
 * The list is looked for before any log is read, so a Hand whose list is not here costs one read a
 * look. Undefined: not now, no list here (a later look, or another device, may have it). Null:
 * never from here, since the list names an author, whom only the author's own `mintThankByAuthor`
 * records. Anything not read whole throws.
 */
export async function thankCallOf(client: PublicClient, signals: Address, core: Address, handId: bigint, thanked: Hex, listOf?: ListKept): Promise<Call | null | undefined> {
  const coreHand = await closedHandOf(client, core, handId);
  const list = coreHand.dataHash === zeroHash ? { names: [], values: [] } : await listOf?.(handId, coreHand.dataHash, thanked);
  // A Hand without data has no list to check: Signals reads none for it.
  if (!list || (coreHand.dataHash !== zeroHash && !holdsList(coreHand.dataHash, list))) return undefined;
  if (namesAuthor(list)) return null;
  const route = await thankedRouteOf(client, core, coreHand);
  if (giveHash(route.hand, route.give).toLowerCase() !== thanked.toLowerCase()) throw new Error(`the Give read for Hand ${handId} is not the one thanked`);
  return mintThankCall(signals, handId, route.give, list);
}

/** A Hand the account raised and its raiser thanked, as the 🙏 step needs it: the hash of the Give thanked. */
export interface OwnThanked {
  handId: bigint;
  thanked: Hex;
}

/** How a look reads what waits: what it keeps between looks, and where it finds what Core does not hold. */
export interface WaitingWays {
  /** The account's thanked Hands as the last look found them, kept by the caller: a 🙏 alone is looked for again from them (`readThanks`) with no read of every Hand. */
  own?: OwnThanked[];
  /** The Hands whose 🙏 waited at the last look on a list this device did not hold, kept by the caller: only what is kept here for them can change that. */
  listless?: Set<bigint>;
  /** Hands of which nothing will ever wait here: kept by the caller, so each is read once. */
  never?: Set<bigint>;
  /** How many times each Hand's route could not be read: kept by the caller, so a Hand that failed twice stands behind the rest. */
  failed?: Map<bigint, number>;
  /** The call that takes a Hand's 🤝, once made: kept by the caller, since a thanked route never changes, so it is not read again while it waits. */
  calls?: Map<bigint, Call>;
  /** Where a thanked Hand's root list is found on this device; without it only Hands without data have a 🙏 to offer. */
  listOf?: ListKept;
  shakeOf?: typeof shakeCallOf;
  thankOf?: typeof thankCallOf;
}

/** A Hand whose route failed this many times stands behind those not yet tried. */
const FAILED_BEHIND = 2;

/**
 * What waits for the viewer, read once when their sheet opens and again after something was
 * recorded or a record of the account's raises came in, never on every block.
 *
 * Every Hand of Core is read by its number (`everyHand`): whose it is, whether it closed and whether
 * it was thanked, in the same requests; past as many as `findLaterHands` reads, only those this
 * device passed on.
 *
 * ✋: the hands the account raised, less those Signals holds a ✋ for (`raiseMinted`, all in one
 * request).
 *
 * 🤝, one a hand and none of the account's own, from every thanked Hand of others: Signals is asked
 * which of them it holds the account's 🤝 for, of all of them alike in one request, so nothing in
 * it tells a Hand this device knows of from the rest, and no Hand that is open or was not thanked
 * is named with the account. Then their routes are read where the thank is (`shakeOf`), first those
 * this device passed on with the account as the Shake's payee (`passes`, its own records and those
 * that came from the account's other devices), until a batch is found, then the rest newest first,
 * `ROUTE_READS` reads a look at most, for a pass this device has no record of. A route is public
 * since its thank, whose `Shaken` names each payee; what the order of those reads still shows a
 * node is which Hands this device passed on, those it reads first.
 *
 * 🙏: of the same hands the account raised, those Core says were thanked and for which Signals
 * records nobody as having asked (`minted`), in one request. Only for what is left the call is
 * made (`thankCallOf`), one Hand after another, until a batch is found.
 *
 * A Hand whose read fails is left out, and waits for the next look; one that failed twice stands
 * behind the rest (`failed`). A call made once is kept (`calls`) and not read again. A Hand of which
 * nothing can ever come here, thanked along a route that does not name the account, whose 🤝
 * Signals holds already, that went back to its raiser, or whose list names an author, goes into
 * `never`, which the caller keeps, and is not read again, so such Hands neither stand in the way of
 * the ones that can be taken nor cost a read each look.
 */
export async function readWaiting(client: PublicClient, at: SignalsPlace, account: Address, passes: readonly bigint[], ways: WaitingWays = {}): Promise<Waiting> {
  const { never = new Set<bigint>(), failed = new Map<bigint, number>(), calls = new Map<bigint, Call>(), listOf, shakeOf = shakeCallOf, thankOf = thankCallOf } = ways;
  // A pass on a Hand older than those every look reads is read by its number too, or its 🤝 would never be offered.
  const { hands: every, together } = await everyHand(client, at, passes);
  const ownHands = every.filter((hand) => isAddressEqual(hand.raiser, account)).reverse();
  const raised = ownHands.map((hand) => hand.handId);
  const recorded = await readEach<boolean>(client, at.forwarder, raised.map((handId) => ({ address: at.signals, abi: SIGNALS_ABI, functionName: "raiseMinted", args: [handId] })));
  const raise = raised.filter((_, index) => !recorded[index]);

  const shake: Waiting["shake"] = [];
  // Read together, a closed Hand with no thank went back to its raiser: nothing of it can ever wait.
  if (together) for (const hand of every) if (hand.closedAt !== 0 && hand.thanked === zeroHash && !isAddressEqual(hand.raiser, account)) never.add(hand.handId);
  const thanked = every.filter((hand) => hand.closedAt !== 0 && hand.thanked !== zeroHash && !isAddressEqual(hand.raiser, account) && !never.has(hand.handId)).map((hand) => hand.handId);
  try {
    const held = await readEach<boolean>(client, at.forwarder, thanked.map((handId) => ({ address: at.signals, abi: SIGNALS_ABI, functionName: "shakeMinted", args: [handId, account] })));
    for (const [index, handId] of thanked.entries()) if (held[index]) never.add(handId);
    const open = thanked.filter((_, index) => !held[index]);
    const mine = new Set(passes);
    // A Hand that failed twice goes behind the rest, so a few a node cannot serve do not hold the look.
    const inTurn = (hands: bigint[]) => [...hands.filter((handId) => (failed.get(handId) ?? 0) < FAILED_BEHIND), ...hands.filter((handId) => (failed.get(handId) ?? 0) >= FAILED_BEHIND)];
    const take = async (handId: bigint): Promise<void> => {
      const kept = calls.get(handId);
      if (kept) {
        shake.push({ handId, call: kept });
        return;
      }
      try {
        const call = await shakeOf(client, at.signals, at.core, handId, account);
        failed.delete(handId);
        if (call) {
          calls.set(handId, call);
          shake.push({ handId, call });
        } else never.add(handId);
      } catch {
        // Not read: the next look asks again.
        failed.set(handId, (failed.get(handId) ?? 0) + 1);
      }
    };
    for (const handId of inTurn(open.filter((handId) => mine.has(handId)))) {
      if (shake.length === SHAKE_BATCH) break;
      await take(handId);
    }
    let reads = 0;
    for (const handId of inTurn(open.filter((handId) => !mine.has(handId)))) {
      if (shake.length === SHAKE_BATCH || reads === ROUTE_READS) break;
      if (!calls.has(handId)) reads++;
      await take(handId);
    }
  } catch {
    // Signals not read: no 🤝 is offered this look.
  }

  const ownThanked = ownHands.filter((hand) => hand.thanked !== zeroHash).map(({ handId, thanked: hash }) => ({ handId, thanked: hash }));
  if (ways.own) ways.own.splice(0, ways.own.length, ...ownThanked);
  const thank = await readThanks(client, at, ownThanked, { ...ways, never });
  return { raise, shake, thank };
}

/**
 * The 🙏 step of `readWaiting` alone, over the account's thanked Hands a look found (`own`): those
 * for which Signals records nobody as having asked (`minted`), in one request, and for what is left
 * the call (`thankCallOf`), one Hand after another, until a batch is found. A record of the raise or
 * an answer kept here later changes only this, so it is asked again without reading every Hand.
 */
export async function readThanks(client: PublicClient, at: SignalsPlace, own: readonly OwnThanked[], ways: WaitingWays = {}): Promise<Waiting["thank"]> {
  const { never = new Set<bigint>(), listOf, thankOf = thankCallOf, listless } = ways;
  const ownThanked = own.filter((hand) => !never.has(hand.handId));
  const minted = await readEach<readonly [Address, boolean]>(client, at.forwarder, ownThanked.map(({ handId }) => ({ address: at.signals, abi: SIGNALS_ABI, functionName: "minted", args: [handId] })));
  const unasked = ownThanked.filter((_, index) => isAddressEqual(minted[index]![0], zeroAddress));
  const thank: Waiting["thank"] = [];
  listless?.clear();
  for (const { handId, thanked: giveHash } of unasked) {
    if (thank.length === THANK_BATCH) break;
    try {
      const call = await thankOf(client, at.signals, at.core, handId, giveHash, listOf);
      if (call) thank.push({ handId, call });
      else if (call === null) never.add(handId);
      else listless?.add(handId);
    } catch {
      // Not read: the next look asks again.
    }
  }
  return thank;
}

type SignalRow = (typeof SIGNAL_ROWS)[number];

/** The sum a Signal comes at: what is counted for 👍, what is counted against for 👎, none for a Signal that is only counted. */
function sumOf(row: SignalRow, read: SignalsRead | undefined): bigint | undefined {
  return row.id === SIGNAL_UP ? read?.counted : row.id === SIGNAL_DOWN ? read?.downed : undefined;
}

/** How far the next Signal of a kind is, 0..1: what is counted (`sum`) of what it comes at. */
function partOf(sum: bigint): number {
  return Number(sum) / Number(countAfter(sum, 0n).next);
}

/** The same in words: "$0.025 of $1 to the next 👍", or, `short`, beside the Signal's own ring, "$0.025 of $1", or, `after`, what a send not yet made would bring it to. */
function NextWords({ sum, hand, testId, short = false, after = false }: { sum: bigint; hand: string; testId: string; short?: boolean; after?: boolean }) {
  const lang = useLang();
  const { next } = countAfter(sum, 0n);
  return (
    <span data-testid={testId} data-value={`${sum}/${next}`}>
      {t(short ? "common.signals.of" : after ? "common.signals.nextAfter" : "common.signals.next", { sum: exactMoney(sum, 6, lang), next: exactMoney(next, 6, lang), hand })}
    </span>
  );
}

/**
 * How far the next 👍 is, outside a sheet: its disc and the words. Under a donation just sent it
 * says where the count stands; `after`, before the press, where the send would bring it.
 */
export function UpNext({ sum, testId, after = false }: { sum: bigint; testId: string; after?: boolean }) {
  return (
    <span className="ah-label mt-1 inline-flex items-center gap-3">
      <SignalRing part={partOf(sum)}>👍</SignalRing>
      <NextWords sum={sum} hand="👍" testId={testId} after={after} />
    </span>
  );
}

type Place = { row: SignalRow; count: bigint | undefined; sum: bigint | undefined };

/** 👍 and 👎 come at a sum, the gestures are only counted: known by the id, so each stands in its own row before anything is read. */
export function comesAtSum(row: SignalRow): boolean {
  return row.id === SIGNAL_UP || row.id === SIGNAL_DOWN;
}

/**
 * The places of the row in the order they are drawn, which is the order of their ids: the gestures
 * as a Hand goes through them, then 👍 and 👎, each with its count and, for those two, the sum it
 * comes at.
 */
export function rowsOf(read: SignalsRead | undefined): Place[] {
  return SIGNAL_ROWS.map((row, index) => ({ row, count: read?.counts[index], sum: sumOf(row, read) }));
}

/** A count as it stands inside a round: a zero in a quiet tone, four figures and more set smaller. */
function Count({ held }: { held: bigint | undefined }) {
  return (
    <span className="ah-signal__count" data-none={held === 0n ? "" : undefined} data-long={held !== undefined && held >= 1000n ? "" : undefined}>
      {held === undefined ? "…" : count(held)}
    </span>
  );
}

/** How many ✋ one press records: a batch the network takes at once. The rest wait for the next press. */
export const RAISE_BATCH = 20;
/** The same for 🤝, whose call carries the Hand's whole route; also how many of them one look makes ready. */
export const SHAKE_BATCH = 8;
/** The same for 🙏, whose call carries the thanked Give and the Hand's whole list. */
export const THANK_BATCH = 8;
/** How many routes a look reads for the 🤝 the chain names, failed reads too: what one look may cost. */
const ROUTE_READS = SHAKE_BATCH;
/** For a wallet that asks about each call apart: a press opens no more windows than this. */
export const ONE_BY_ONE = 3;

/** How many of `sent` the chain has when a send ends: all of them, or those before the step it ended at. A step found again after a lost answer may not be the last. */
export function landedOf(result: SendResult, sent: number): number {
  if (!result.ok) return Math.min(result.step, sent);
  return result.step < result.of - 1 ? Math.min(result.step + 1, sent) : sent;
}

/** What can be taken of one gesture, and how each is known to have landed. */
interface Takable {
  kind: WaitingKind;
  /** One press takes at most so many. */
  batch: number;
  ready: { handId: bigint; call: Call }[];
  probe: (handId: bigint) => Probe;
  testIds: { waiting: string; taken: string; failed: string };
}

/**
 * What waits for the viewer of one gesture is recorded by the press that opens the line of its disc:
 * the disc carries how many wait, and that press sends them, as many as one batch takes, or a few
 * where the wallet asks about each apart (`record`). It sends once, as soon as the device's record of
 * an earlier send is read and the wallet's way of sending is known; a send found on its way is only
 * followed. The press that shuts the line sends nothing. No line asks first and none names a sum: the
 * count in the disc changes when the chain has them, and that is the answer. From the press on, one
 * quiet word under the disc's name says that they go (and which it is at, where the wallet asks about
 * each), and `onGoing` tells the disc; a send that did not go says why there. The fee is the network's
 * own and is not said before the press: a wallet with a window of its own shows it there. Nothing asks
 * for any of this: it stands only in the viewer's sheet, and a Signal left there is lost to nobody,
 * since Signals keeps no term for it. `onTaken` hears which Hands went.
 */
function Take({ mine, of, record, onGoing }: { mine: Mine; of: Takable } & Recording) {
  const lens = useLens();
  const [many, setMany] = useState<boolean>();
  useEffect(() => {
    let live = true;
    takesMany().then(
      (can) => live && setMany(can),
      () => live && setMany(false),
    );
    return () => {
      live = false;
    };
  }, [mine.account]);
  const [end, setEnd] = useState<{ done: number; what?: string; code?: string }>();

  /** What the end of a send says: how many are on the chain, and why the rest did not go. */
  function settle(result: SendResult, sent: bigint[]) {
    if (!result.ok && result.reason === "stopped") return;
    const landed = landedOf(result, sent.length);
    const failure = sendFailure(result, { "failed-check": t("common.person.signals.unrecorded") });
    if (failure && (result.ok || (result.step > 0 && result.reason !== "unknown"))) failure.what = t("common.send.partly");
    setEnd({ done: landed, ...failure });
    // After a refusal too: somebody else may have recorded one of them, and the next look leaves it out.
    mine.onTaken(of.kind, sent.slice(0, landed));
  }
  const kept = useKeptSend(
    `signals:${config.chain.id}:${mine.signals.toLowerCase()}:${mine.account.toLowerCase()}:${of.kind}`,
    { mint: { ofIntent: (intent) => (intent.effect?.hand === undefined ? undefined : of.probe(BigInt(intent.effect.hand))) } },
    (result) => settle(result, []),
    true,
  );
  const { state } = kept.tx;
  const waiting = of.ready.length;
  const plan = useMemo(() => (many === undefined ? [] : of.ready.slice(0, many ? of.batch : ONE_BY_ONE)), [many, of.batch, of.ready.map(({ handId }) => handId).join(",")]);

  const [press, setPress] = useState<"asked" | "sent" | undefined>(record ? "asked" : undefined);
  useEffect(() => {
    if (press !== "asked") return;
    const earlier = kept.resumed || kept.unknown;
    if (!earlier && (kept.holding || many === undefined)) return;
    if (earlier || plan.length === 0) return setPress(undefined);
    setPress("sent");
    const steps = plan.map(({ handId }) => ({ action: "mint" as const, effect: { hand: handId.toString() }, probe: of.probe(handId) }));
    void kept
      .send(plan.map(({ call }) => call), { steps })
      .then((result) => settle(result, plan.map(({ handId }) => handId)))
      .finally(() => setPress(undefined));
  }, [press, many, plan, kept.holding, kept.resumed, kept.unknown]);
  // A send from before, or one whose answer was lost, is said in words and holds nothing.
  const going = press !== undefined && !kept.unknown;
  useEffect(() => {
    onGoing(going);
    return () => onGoing(false);
  }, [going]);

  const apart = going && !state.atomic && state.of > 1;
  return (
    <>
      {/* How many went, for a screen reader: to the eye the count in the disc says it. */}
      {end && end.done > 0 ? (
        <p className="sr-only" role="status" data-testid={of.testIds.taken}>
          {t("common.person.signals.recorded", { marks: String(end.done) })}
        </p>
      ) : null}
      {end?.what ? (
        <p className="ah-label m-0" role="status" data-testid={of.testIds.failed}>
          {end.what}
          {lens && end.code ? ` ${end.code}` : null}
        </p>
      ) : null}
      {kept.unknown ? <SendNote lost {...(kept.said ? { said: kept.said } : {})} stop={kept.stopWaiting} testId={of.testIds.failed} value="lost" /> : kept.resumed && kept.holding ? <SendNote lost={false} stop={kept.stopWaiting} testId={of.testIds.failed} value="on-its-way" /> : null}
      {/* While they go: one quiet word, gone when they are there. */}
      {waiting > 0 ? (
        <p className="ah-label ah-label--dim m-0 empty:hidden" role="status" data-testid={of.testIds.waiting} data-value={waiting}>
          {apart ? t("common.person.signals.recordingOf", { at: state.step + 1, of: state.of }) : going ? t("common.person.signals.recording") : null}
        </p>
      ) : null}
    </>
  );
}

/** What the viewer's own sheet gives the row: their account, what waits for them (none until it is read, or when the read failed), and who hears what was recorded, or, with no Hands, that a press did not go and the look is worth making again. */
export interface Mine {
  signals: Address;
  account: Address;
  waiting: Waiting | undefined;
  onTaken: (kind: WaitingKind, hands: bigint[]) => void;
}

/** `record`: the line was opened by a press on a disc that carried what waits. `onGoing` hears while a recording pressed here is on its way. */
interface Recording {
  record: boolean;
  onGoing: (going: boolean) => void;
}

/** The ✋ that wait: each hand's by Signals' `mintRaise`, which anyone may send. */
function TakeRaise({ mine, ...recording }: { mine: Mine } & Recording) {
  const ready = (mine.waiting?.raise ?? []).map((handId) => ({ handId, call: mintRaiseCall(mine.signals, handId) }));
  return <Take mine={mine} of={{ kind: "raise", batch: RAISE_BATCH, ready, probe: (handId) => raiseMintedProbe(mine.signals, handId), testIds: { waiting: TID.shell.personRaiseWaiting, taken: TID.shell.personRaiseTaken, failed: TID.shell.personRaiseFailed } }} {...recording} />;
}

/** The 🤝 that wait: one for each thanked Hand the account passed on, taken by the account itself (Signals' `mintShake`), by the calls the look made ready. */
function TakeShake({ mine, ...recording }: { mine: Mine } & Recording) {
  return <Take mine={mine} of={{ kind: "shake", batch: SHAKE_BATCH, ready: mine.waiting?.shake ?? [], probe: (handId) => shakeMintedProbe(mine.signals, handId, mine.account), testIds: { waiting: TID.shell.personShakeWaiting, taken: TID.shell.personShakeTaken, failed: TID.shell.personShakeFailed } }} {...recording} />;
}

/** The 🙏 that wait: one for each thanked Hand the account raised that records nobody as having asked, minted by Signals' `mintThank`, which anyone may send, by the calls the look made ready. */
function TakeThank({ mine, ...recording }: { mine: Mine } & Recording) {
  return <Take mine={mine} of={{ kind: "thank", batch: THANK_BATCH, ready: mine.waiting?.thank ?? [], probe: (handId) => mintedProbe(mine.signals, handId, "thank"), testIds: { waiting: TID.shell.personThankWaiting, taken: TID.shell.personThankTaken, failed: TID.shell.personThankFailed } }} {...recording} />;
}

/**
 * `facts`: the hands of someone else, once read, where there is a 👎 to read them against.
 * `mine`: the viewer's own sheet. Only there a gesture's disc carries what waits to be recorded,
 * and the press that opens the line of that disc records it.
 */
export function SignalsRow({ read, lens, facts, mine, account }: { read: SignalsRead | undefined; lens: boolean; facts?: HandFacts | undefined; mine?: Mine | undefined; /** Whose sheet it is: their 👎 opens the 👎 put on them, with their words. */ account?: Address | undefined }) {
  // The disc whose line is open, and whether it carried what waits when it was pressed: that press records it.
  const [pressed, setPressed] = useState<{ id: bigint; record: boolean }>();
  // The 👎 put on the account stand under their 👎 once it is pressed, drawn in and brought into
  // view, and kept there while they are read (ui/open-one.ts).
  const downs = useOpenOne("downs", { local: true, grows: true });
  // A disc's line is drawn in and brought into view with the disc, on the press that opens it or
  // moves it to another disc (ui/reveal.ts); a press that shuts it moves nothing.
  const lineId = useId();
  const line = useRef<HTMLDivElement>(null);
  const disc = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const head = disc.current;
    disc.current = null;
    if (!head || !line.current || pressed === undefined) return;
    drawIn(line.current);
    reveal(head, line.current, { smooth: !calm() });
  }, [pressed?.id]);
  const [going, setGoing] = useState(false);
  const rows = rowsOf(read);
  const gestures = rows.filter(({ row }) => !comesAtSum(row));
  const pickedAt = gestures.findIndex(({ row }) => row.id === pressed?.id);
  const picked = pickedAt < 0 ? undefined : gestures[pickedAt];
  const said = (held: bigint | undefined) => (held === undefined ? "…" : held.toString());
  // What waits for the viewer, by the gesture it is of: ✋, 🤝 and 🙏.
  const waits = (row: SignalRow) => (row.id === SIGNAL_RAISE ? (mine?.waiting?.raise ?? []) : row.id === SIGNAL_SHAKE ? (mine?.waiting?.shake ?? []) : row.id === SIGNAL_THANK ? (mine?.waiting?.thank ?? []) : []);
  return (
    <div className="ah-signals" data-testid={TID.shell.personSignals} data-value={read?.counts.join(",") ?? ""}>
      <div className="ah-signals__sums">
        {rows.map(({ row, count: held, sum }) => {
          if (!comesAtSum(row)) return null;
          const ring = (
            <SignalRing part={sum === undefined ? 0 : partOf(sum)} out={row.hand}>
              <Count held={held} />
            </SignalRing>
          );
          const words = (
            <>
              <span className="ah-signals__name">{t(row.key)}</span>
              {sum === undefined ? "…" : <NextWords short sum={sum} hand={row.hand} testId={row.id === SIGNAL_UP ? TID.shell.personUpNext : TID.shell.personDownNext} />}
            </>
          );
          // Someone's 👎 opens the 👎 put on them; there is nothing to open while none was.
          if (row.id === SIGNAL_DOWN && account && held !== undefined && held + (read?.downed ?? 0n) > 0n)
            return (
              <button key={row.key} ref={downs.headRef} type="button" className="ah-sum ah-sum--press" aria-label={`${t(row.key)}: ${said(held)}`} aria-expanded={downs.open} aria-controls={downs.open ? downs.id : undefined} data-signal={row.hand} data-testid={TID.shell.personDownPress} onClick={downs.toggle}>
                {ring}
                <span className="ah-label ah-sum__words m-0">{words}</span>
              </button>
            );
          return (
            <div key={row.key} className="ah-sum" role="group" aria-label={`${t(row.key)}: ${said(held)}`} data-signal={row.hand}>
              {ring}
              <p className="ah-label m-0">{words}</p>
            </div>
          );
        })}
      </div>
      {downs.open && account ? (
        <div {...downs.body}>
          <DownsLine account={account} lens={lens} />
        </div>
      ) : null}
      {facts ? <p className="ah-label m-0">{t("common.person.signals.facts", { raised: facts.raised, thanked: facts.thanked, returned: facts.returned })}</p> : null}
      <div className="ah-signals__row">
        {gestures.map(({ row, count: held }, at) => {
          const more = waits(row).length;
          const open = picked?.row.id === row.id;
          // A press that records what waits is a press (`aria-pressed`); one that only opens the disc's line under the row opens it (`aria-expanded`).
          const records = open ? pressed!.record : more > 0;
          return (
            <button
              key={row.key}
              type="button"
              className="ah-signal"
              {...(records ? { "aria-pressed": open } : { "aria-expanded": open })}
              aria-controls={open ? lineId : undefined}
              aria-label={`${t(row.key)}: ${said(held)}${more > 0 ? `. ${t("common.person.signals.waiting", { marks: `${more} ${row.hand}` })}` : ""}`}
              data-signal={row.hand}
              // The right half of the row is turned round, as 👎 is over it: its hands stand out to the right, so the row leans to neither side.
              data-turned={at >= gestures.length / 2 ? "" : undefined}
              aria-busy={going && picked?.row.id === row.id ? true : undefined}
              onClick={(event) => {
                // A recording on its way keeps its disc: the row waits for it.
                if (going) return;
                // The press that shuts a line never sends: what waits may have come to the disc after the line was opened, and a refusal may stand in it.
                disc.current = open ? null : event.currentTarget;
                setPressed(open ? undefined : { id: row.id, record: more > 0 });
              }}
            >
              <SignalRing out={row.hand}>
                <Count held={held} />
              </SignalRing>
              {/* What waits to be recorded: a small figure on the disc's edge, in the viewer's own sheet only. */}
              {more > 0 ? (
                <span className="ah-signal__more" aria-hidden="true">
                  {going && picked?.row.id === row.id ? (
                    // On their way: the three dots of a message on its way, in the figure's place.
                    <Dots />
                  ) : (
                    `+${more}`
                  )}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
      {/* What the pressed disc is, under that disc: as far along the row as the disc stands, so the
          words belong to it without naming its hand again. In the viewer's own sheet a recording
          that is on its way, or did not go, is said in the same place. */}
      {picked ? (
        <div ref={line} id={lineId} className="ah-signals__said" style={{ "--at": gestures.length > 1 ? pickedAt / (gestures.length - 1) : 0 } as CSSProperties} data-testid={TID.shell.personSignalSaid} data-value={picked.row.hand}>
          <div className="flex min-w-0 flex-col gap-1">
            <p className="ah-label m-0" role="status">
              <span className="ah-signals__name">{t(picked.row.key)}</span>
            </p>
            {mine && picked.row.id === SIGNAL_RAISE ? <TakeRaise mine={mine} record={pressed!.record} onGoing={setGoing} /> : null}
            {mine && picked.row.id === SIGNAL_SHAKE ? <TakeShake mine={mine} record={pressed!.record} onGoing={setGoing} /> : null}
            {mine && picked.row.id === SIGNAL_THANK ? <TakeThank mine={mine} record={pressed!.record} onGoing={setGoing} /> : null}
          </div>
        </div>
      ) : null}
      {lens && read ? <p className="ah-meta ah-meta--exact m-0 break-all" data-testid={TID.shell.personSignalsExact}>{`counted ${read.counted.toString()}, downed ${read.downed.toString()}`}</p> : null}
    </div>
  );
}

/** What a reader of a 👎 says where there are no words to show (screens/down/why.ts `DownOn`). */
const QUIET = { sealed: "common.person.down.sealed", lost: "common.person.down.lost", unread: "common.person.down.unread", gone: "common.person.down.gone" } as const;

/**
 * The 👎 put on an account, the newest first, under their 👎: what each took, the side it was put
 * on and the day, then its words, or one quiet line where they cannot be read here. Read once, on the
 * press that opened it, and again when who is in changes: what one account could read here is not the
 * next one's.
 */
function DownsLine({ account, lens }: { account: Address; lens: boolean }) {
  const lang = useLang();
  const [found, setFound] = useState<DownOn[] | "failed">();
  const who = useWho();
  useEffect(() => {
    let live = true;
    setFound(undefined);
    import("../screens/down/why")
      .then(({ downsOn }) => downsOn(account))
      .then(
        (downs) => live && setFound(downs),
        () => live && setFound("failed"),
      );
    return () => {
      live = false;
    };
  }, [account, who]);
  if (found === undefined)
    return (
      <p className="ah-label ah-label--dim m-0" role="status" data-testid={TID.shell.personDowns} data-state="reading">
        <Dots />
      </p>
    );
  if (found === "failed")
    return (
      <p className="ah-label ah-label--dim m-0" role="status" data-testid={TID.shell.personDowns} data-state="failed">
        {t("common.person.down.failed")}
      </p>
    );
  return (
    <ul className="m-0 flex list-none flex-col gap-3 p-0" data-testid={TID.shell.personDowns} data-state="read" data-value={found.length}>
      {found.map(({ down, at, words, quiet }) => (
        <li key={`${down.transactionHash}:${down.logIndex}`} className="flex min-w-0 flex-col gap-1" data-testid={TID.shell.personDown} data-quiet={quiet ?? ""}>
          <p className="ah-label m-0">{`👎 ${exactMoney(down.weight, 6, lang)} · ${t(down.role === "raiser" ? "common.person.down.as.raiser" : "common.person.down.as.giver")} · ${day(at, lang)}`}</p>
          {lens ? (
            <Proof>
              <p className="ah-meta ah-meta--exact m-0">
                <span className="block">{`#${down.handId}`}</span>
                <span className="block">{down.transactionHash}</span>
              </p>
            </Proof>
          ) : null}
          {words ? <p className="m-0 whitespace-pre-line break-words">{words}</p> : quiet && quiet !== "none" ? <p className="ah-label ah-label--dim m-0">{t(QUIET[quiet])}</p> : null}
        </li>
      ))}
    </ul>
  );
}
