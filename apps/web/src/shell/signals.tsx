import { CORE_ABI, findLaterHands, handLogsAt, mintRaiseCall, mintShakeCall, readHand, routeOf, type Call, type HandRecord } from "@ahand/sdk";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { isAddressEqual, zeroHash, type Address, type Hex, type PublicClient } from "viem";

import { config } from "../config";
import { countAfter, SIGNALS_ABI } from "../screens/down/model";
import { t, useLang } from "../i18n";
import { TID } from "../testids";
import { exactMoney } from "../screens/raise/exact";
import { count } from "../ui/format";
import { useLens } from "../ui";
import { SignalRing } from "../ui/SignalRing";
import type { Probe } from "../chain/finality";
import { raiseMintedProbe, shakeMintedProbe, takesMany, useKeptSend, type SendResult } from "../wallet";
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
 * What waits to be recorded for the viewer, oldest first: the hands they raised whose ✋ nobody has
 * recorded, and the thanked hands this device passed on for them whose 🤝 they have not taken, each
 * with the call that takes it.
 */
export interface Waiting {
  raise: bigint[];
  shake: { handId: bigint; call: Call }[];
}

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

/** Many reads in one request through the forwarder (Multicall3's `aggregate3`); each alone where there is none. */
async function readEach<T>(client: PublicClient, forwarder: Address | null | undefined, contracts: { address: Address; abi: unknown; functionName: string; args: unknown[] }[]): Promise<T[]> {
  if (contracts.length === 0) return [];
  if (forwarder) return (await client.multicall({ contracts: contracts as never, multicallAddress: forwarder, allowFailure: false })) as T[];
  return (await Promise.all(contracts.map((one) => client.readContract(one as never)))) as T[];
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

/**
 * The call that takes one 🤝: the thanked Give and the Hand's whole route, rebuilt from what Core
 * said in the blocks of the thank (the SDK's `handLogsAt` and `routeOf`), and the account's first
 * place in that route. The account sends it itself, so it needs no consent. Undefined only for a
 * thanked route that was read and does not name the account, which never changes. Anything not read
 * whole throws: a node a block behind may not know the thank yet.
 */
export async function shakeCallOf(client: PublicClient, signals: Address, core: Address, handId: bigint, account: Address): Promise<Call | undefined> {
  const [raiser, expiry, openedAt, closedAt, token, payoutGasK, minClaimBps, reward, rootKey, dataHash] = await client.readContract({ address: core, abi: CORE_ABI, functionName: "hands", args: [handId] });
  if (closedAt === 0) throw new Error(`Hand ${handId} is not closed on this node`);
  const logs = await handLogsAt(client, core, handId, closedAt);
  // Only the closing's logs and the Hand's own fields are read by `routeOf`.
  const record: HandRecord = { chainId: client.chain?.id ?? 0, core, handId, block: 0n, coreHand: { handId, raiser, expiry, openedAt, closedAt, token, payoutGasK, minClaimBps, reward, rootKey, dataHash }, thank: { giveHash: zeroHash, dataHash: zeroHash }, logs, pending: [], coreHasCode: true };
  const route = routeOf(record);
  if (!route) throw new Error(`the thanked route of Hand ${handId} was not read`);
  const position = route.shakes.findIndex((shake) => isAddressEqual(shake.payee, account));
  return position >= 0 ? mintShakeCall(signals, handId, route.give, route.shakes, position) : undefined;
}

/**
 * What waits for the viewer, read once when their sheet opens and again after something was
 * recorded, never on every block.
 *
 * ✋: the hands the account raised (`handsOf`), less those Signals holds a ✋ for (`raiseMinted`,
 * all in one request).
 *
 * 🤝: the Hands this device passed on with the account as the Shake's payee (`passes`, the device's
 * own record: no log is searched for them, so a Hand passed on from another device is not found
 * here), one a Hand and none of the account's own. Core is asked which were thanked, then Signals
 * which of those it holds a 🤝 for, each in one request: so no node hears which account passed on a
 * Hand before the thank has made that public. Only for what is left the route is read where
 * the thank is (`shakeCallOf`), one Hand after another, until a batch is found. A Hand whose read
 * fails is left out, and waits for the next look. A Hand thanked along a route that does not name
 * the account never will: it goes into `elsewhere`, which the caller keeps, and is not read again,
 * so such Hands neither stand in the way of the ones that can be taken nor cost a read each look.
 */
export async function readWaiting(client: PublicClient, at: SignalsPlace, account: Address, passes: readonly bigint[], elsewhere: Set<bigint> = new Set(), callOf: typeof shakeCallOf = shakeCallOf): Promise<Waiting> {
  const raised = await handsOf(client, at, account);
  const recorded = await readEach<boolean>(client, at.forwarder, raised.map((handId) => ({ address: at.signals, abi: SIGNALS_ABI, functionName: "raiseMinted", args: [handId] })));
  const raise = raised.filter((_, index) => !recorded[index]);

  const passed = [...new Set(passes)].filter((handId) => !raised.includes(handId) && !elsewhere.has(handId));
  const thanks = await readEach<readonly [Hex, Hex]>(client, at.forwarder, passed.map((handId) => ({ address: at.core, abi: CORE_ABI, functionName: "thanks", args: [handId] })));
  const thanked = passed.filter((_, index) => thanks[index]![0] !== zeroHash);
  const taken = await readEach<boolean>(client, at.forwarder, thanked.map((handId) => ({ address: at.signals, abi: SIGNALS_ABI, functionName: "shakeMinted", args: [handId, account] })));
  const open = thanked.filter((_, index) => !taken[index]);
  const shake: Waiting["shake"] = [];
  for (const handId of open) {
    if (shake.length === SHAKE_BATCH) break;
    try {
      const call = await callOf(client, at.signals, at.core, handId, account);
      if (call) shake.push({ handId, call });
      else elsewhere.add(handId);
    } catch {
      // Not read: the next look asks again.
    }
  }
  return { raise, shake };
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
/** For a wallet that asks about each call apart: a press opens no more windows than this. */
export const ONE_BY_ONE = 3;

/** How many of `sent` the chain has when a send ends: all of them, or those before the step it ended at. A step found again after a lost answer may not be the last. */
export function landedOf(result: SendResult, sent: number): number {
  if (!result.ok) return Math.min(result.step, sent);
  return result.step < result.of - 1 ? Math.min(result.step + 1, sent) : sent;
}

/** What can be taken of one gesture, and how each is known to have landed. */
interface Takable {
  kind: "raise" | "shake";
  hand: string;
  /** One press takes at most so many. */
  batch: number;
  ready: { handId: bigint; call: Call }[];
  probe: (handId: bigint) => Probe;
  testIds: { waiting: string; taken: string; failed: string };
}

/**
 * What waits for the viewer of one gesture is recorded by the press on its disc: the disc carries
 * how many wait, and pressing it sends them, as many as one batch takes, or a few where the wallet
 * asks about each apart. No line asks first and none names a sum: the count in the disc changes
 * when the chain has them, and that is the answer. While they go, one quiet word says so under the
 * disc's name (and which it is at, where the wallet asks about each); a send that did not go says
 * why there. The fee is the network's own and is not said before the press: a wallet with a window
 * of its own shows it there. Nothing asks for any of this: it stands only in the viewer's sheet,
 * and a Signal left there is lost to nobody, since Signals keeps no term for it. `onTaken` hears
 * which Hands went. The send is kept on the device while it is on its way, so a sheet opened again
 * follows it and sends nothing twice.
 *
 * `armed` counts the presses that ask for a recording: each sends once, as soon as the wallet's
 * way of sending is known, and a press that found nothing to send is forgotten.
 */
function Take({ mine, of, armed, onBusy }: { mine: Mine; of: Takable; armed: number; onBusy: (busy: boolean) => void }) {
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
  const [end, setEnd] = useState<{ done: number; what?: string; code?: string; held?: boolean }>();

  /** What the end of a send says: how many are on the chain, and why the rest did not go. */
  function settle(result: SendResult, sent: bigint[]) {
    if (!result.ok && result.reason === "stopped") return;
    const landed = landedOf(result, sent.length);
    const failure = sendFailure(result, { "failed-check": t("common.person.signals.unrecorded") });
    if (failure && (result.ok || (result.step > 0 && result.reason !== "unknown"))) failure.what = t("common.send.partly");
    setEnd({ done: landed, ...failure, held: !result.ok && result.reason === "unknown" });
    // After a refusal too: somebody else may have recorded one of them, and the next look leaves it out.
    mine.onTaken(of.kind, sent.slice(0, landed));
  }
  const kept = useKeptSend(
    `signals:${config.chain.id}:${mine.signals.toLowerCase()}:${mine.account.toLowerCase()}:${of.kind}`,
    { mint: { ofIntent: (intent) => (intent.effect?.hand === undefined ? undefined : of.probe(BigInt(intent.effect.hand))) } },
    (result) => settle(result, []),
  );
  const { state } = kept.tx;
  const busy = kept.holding || (state.phase !== "idle" && state.phase !== "done" && state.phase !== "failed");
  const waiting = of.ready.length;
  const plan = useMemo(() => (many === undefined ? [] : of.ready.slice(0, many ? of.batch : ONE_BY_ONE)), [many, of.batch, of.ready.map(({ handId }) => handId).join(",")]);
  const calls = useMemo(() => plan.map(({ call }) => call), [plan]);
  const ready = calls.length > 0 && !busy && !end?.held;

  async function go() {
    if (!ready) return;
    setEnd(undefined);
    const steps = plan.map(({ handId }) => ({ action: "mint" as const, effect: { hand: handId.toString() }, probe: of.probe(handId) }));
    settle(await kept.send(calls, { steps }), plan.map(({ handId }) => handId));
  }

  // A press on the disc asks for a recording once. It goes as soon as the device's record of an
  // earlier send is read and the wallet's way of sending is known, and never later by itself: a
  // press that found a send already on its way only follows that one, and one that found nothing
  // to send is forgotten.
  const asked = useRef(0);
  const pending = useRef(false);
  const sending = state.phase !== "idle" && state.phase !== "done" && state.phase !== "failed";
  useEffect(() => {
    if (armed === asked.current) return;
    asked.current = armed;
    pending.current = !sending;
  }, [armed]);
  useEffect(() => {
    if (!pending.current) return;
    if (kept.holding) {
      if (kept.resumed) pending.current = false;
      return;
    }
    if (many === undefined) return;
    pending.current = false;
    if (ready) void go();
  }, [armed, many, ready, kept.holding, kept.resumed]);
  useEffect(() => {
    onBusy(busy);
    return () => onBusy(false);
  }, [busy]);

  const apart = busy && !state.atomic && state.of > 1;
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
      {kept.unknown ? <SendNote lost {...(kept.said ? { said: kept.said } : {})} testId={of.testIds.failed} value="lost" /> : kept.resumed && kept.holding ? <SendNote lost={false} testId={of.testIds.failed} value="on-its-way" /> : null}
      {/* While they go: one quiet word, gone when they are there. */}
      {waiting > 0 ? (
        <p className="ah-label ah-label--dim m-0 empty:hidden" role="status" data-testid={of.testIds.waiting} data-value={waiting}>
          {apart ? t("common.person.signals.recordingOf", { at: state.step + 1, of: state.of }) : busy ? t("common.person.signals.recording") : null}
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
  onTaken: (kind: "raise" | "shake", hands: bigint[]) => void;
}

/** The ✋ that wait: each hand's by Signals' `mintRaise`, which anyone may send. */
function TakeRaise({ mine, armed, onBusy }: { mine: Mine; armed: number; onBusy: (busy: boolean) => void }) {
  const ready = (mine.waiting?.raise ?? []).map((handId) => ({ handId, call: mintRaiseCall(mine.signals, handId) }));
  return <Take mine={mine} of={{ kind: "raise", hand: "✋", batch: RAISE_BATCH, ready, probe: (handId) => raiseMintedProbe(mine.signals, handId), testIds: { waiting: TID.shell.personRaiseWaiting, taken: TID.shell.personRaiseTaken, failed: TID.shell.personRaiseFailed } }} armed={armed} onBusy={onBusy} />;
}

/** The 🤝 that wait: one for each thanked Hand the account passed on, taken by the account itself (Signals' `mintShake`), by the calls the look made ready. */
function TakeShake({ mine, armed, onBusy }: { mine: Mine; armed: number; onBusy: (busy: boolean) => void }) {
  return <Take mine={mine} of={{ kind: "shake", hand: "🤝", batch: SHAKE_BATCH, ready: mine.waiting?.shake ?? [], probe: (handId) => shakeMintedProbe(mine.signals, handId, mine.account), testIds: { waiting: TID.shell.personShakeWaiting, taken: TID.shell.personShakeTaken, failed: TID.shell.personShakeFailed } }} armed={armed} onBusy={onBusy} />;
}

/**
 * `facts`: the hands of someone else, once read, where there is a 👎 to read them against.
 * `mine`: the viewer's own sheet. Only there a gesture's disc carries what waits to be recorded,
 * and a press on that disc records it.
 */
export function SignalsRow({ read, lens, facts, mine }: { read: SignalsRead | undefined; lens: boolean; facts?: HandFacts | undefined; mine?: Mine | undefined }) {
  const [pressed, setPressed] = useState<bigint>();
  // A press on a disc that carries what waits records it: which disc asked, and the how-many-th press it is.
  const [armed, setArmed] = useState<{ id: bigint | undefined; n: number }>({ id: undefined, n: 0 });
  const [recording, setRecording] = useState(false);
  const onBusy = useCallback((busy: boolean) => setRecording(busy), []);
  const rows = rowsOf(read);
  const gestures = rows.filter(({ row }) => !comesAtSum(row));
  const pickedAt = gestures.findIndex(({ row }) => row.id === pressed);
  const picked = pickedAt < 0 ? undefined : gestures[pickedAt];
  const said = (held: bigint | undefined) => (held === undefined ? "…" : held.toString());
  // What waits for the viewer, by the gesture it is of: ✋ and 🤝.
  const waits = (row: SignalRow) => (row.id === SIGNAL_RAISE ? (mine?.waiting?.raise ?? []) : row.id === SIGNAL_SHAKE ? (mine?.waiting?.shake ?? []) : []);
  return (
    <div className="ah-signals" data-testid={TID.shell.personSignals} data-value={read?.counts.join(",") ?? ""}>
      <div className="ah-signals__sums">
        {rows.map(({ row, count: held, sum }) =>
          !comesAtSum(row) ? null : (
            <div key={row.key} className="ah-sum" role="group" aria-label={`${t(row.key)}: ${said(held)}`} data-signal={row.hand}>
              <SignalRing part={sum === undefined ? 0 : partOf(sum)} out={row.hand}>
                <Count held={held} />
              </SignalRing>
              <p className="ah-label m-0">
                <span className="ah-signals__name">{t(row.key)}</span>
                {sum === undefined ? "…" : <NextWords short sum={sum} hand={row.hand} testId={row.id === SIGNAL_UP ? TID.shell.personUpNext : TID.shell.personDownNext} />}
              </p>
            </div>
          ),
        )}
      </div>
      {facts ? <p className="ah-label m-0">{t("common.person.signals.facts", { raised: facts.raised, thanked: facts.thanked, returned: facts.returned })}</p> : null}
      <div className="ah-signals__row">
        {gestures.map(({ row, count: held }, at) => {
          const more = waits(row).length;
          return (
            <button
              key={row.key}
              type="button"
              className="ah-signal"
              aria-pressed={picked?.row.id === row.id}
              aria-label={`${t(row.key)}: ${said(held)}${more > 0 ? `. ${t("common.person.signals.waiting", { marks: `${more} ${row.hand}` })}` : ""}`}
              data-signal={row.hand}
              // The right half of the row is turned round, as 👎 is over it: its hands stand out to the right, so the row leans to neither side.
              data-turned={at >= gestures.length / 2 ? "" : undefined}
              aria-busy={recording && picked?.row.id === row.id ? true : undefined}
              onClick={() => {
                // A recording on its way keeps its disc: the row waits for it.
                if (recording) return;
                if (mine && more > 0) {
                  // The press is the recording: the disc's words stand under it meanwhile.
                  setPressed(row.id);
                  setArmed((before) => ({ id: row.id, n: before.n + 1 }));
                } else {
                  setPressed((now) => (now === row.id ? undefined : row.id));
                  setArmed((before) => ({ id: undefined, n: before.n }));
                }
              }}
            >
              <SignalRing out={row.hand}>
                <Count held={held} />
              </SignalRing>
              {/* What waits to be recorded: a small figure on the disc's edge, in the viewer's own sheet only. */}
              {more > 0 ? (
                <span className="ah-signal__more" aria-hidden="true">
                  {recording && picked?.row.id === row.id ? (
                    // On their way: the three dots of a message on its way, in the figure's place.
                    <span className="ah-chat__writing">
                      <i />
                      <i />
                      <i />
                    </span>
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
        <div className="ah-signals__said" style={{ "--at": gestures.length > 1 ? pickedAt / (gestures.length - 1) : 0 } as CSSProperties} data-testid={TID.shell.personSignalSaid} data-value={picked.row.hand}>
          <div className="flex min-w-0 flex-col gap-1">
            <p className="ah-label m-0" role="status">
              <span className="ah-signals__name">{t(picked.row.key)}</span>
            </p>
            {mine && picked.row.id === SIGNAL_RAISE ? <TakeRaise mine={mine} armed={armed.id === SIGNAL_RAISE ? armed.n : 0} onBusy={onBusy} /> : null}
            {mine && picked.row.id === SIGNAL_SHAKE ? <TakeShake mine={mine} armed={armed.id === SIGNAL_SHAKE ? armed.n : 0} onBusy={onBusy} /> : null}
          </div>
        </div>
      ) : null}
      {lens && read ? <p className="ah-meta ah-meta--exact m-0 break-all" data-testid={TID.shell.personSignalsExact}>{`counted ${read.counted.toString()}, downed ${read.downed.toString()}`}</p> : null}
    </div>
  );
}
