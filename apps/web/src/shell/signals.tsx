import { CORE_ABI, readLogWindows, readHand } from "@ahand/sdk";
import { useState } from "react";
import { getAbiItem, type AbiEvent, type Address, type PublicClient } from "viem";

import { countAfter, SIGNALS_ABI } from "../screens/down/model";
import { t, useLang } from "../i18n";
import { TID } from "../testids";
import { exactMoney } from "../screens/raise/exact";
import { count } from "../ui/format";
import { SignalRing } from "../ui/SignalRing";

/**
 * A person's Signals in their sheet, from AHandSignals beside Core: 🙏 the thanked hands they
 * asked through, 🙌 those whose answer was thanked, 👍 what their donations count, 👎 the
 * 👎 others put on them. Each count is what Signals holds; 👍 and 👎 are the square root
 * of whole dollars, as Signals gives them. A hand is a Signal, never a button of its own action.
 *
 * They stand in one row (`SignalsRow`), every Signal in its place for everybody and in both views,
 * so a count is always found where it was: the count inside a round (ui/SignalRing.tsx), a zero in
 * a quiet tone, and the hand under it. The row has two groups with a hairline between them. First
 * the gestures, in the order a Hand goes through them: what the person did, counted in Hands, each
 * on a disc. Then 👍 and 👎: what is counted for and against the person, each in a ring that is
 * inked as far as the next one is. The row is laid out for six places, the four gestures and the
 * two sums, and shrinks its rounds on a narrow screen. One line under the row says in words what
 * the picked Signal is and, for 👍 and 👎, the sum behind the arc, so a small sum shows before it
 * comes to a Signal; it ends with the Signal's hand, so nothing in the row has to mark which one
 * it is about. Pressing a place picks it; the row starts on the one that most needs its words
 * (`firstPicked`).
 *
 * With 👎 stand the facts of the hands the person raised, read from Core: how many, how many
 * thanked, how many went back. An honest refund then does not read as theft. They stand only when
 * there is a 👎 to read them against, and only in someone else's sheet: they are for a reader
 * judging a person, and a person knows their own hands. The lens adds the two sums as Signals
 * holds them.
 */
export const SIGNAL_ROWS = [
  { id: 4n, hand: "🙏", key: "common.person.signals.thank" },
  { id: 3n, hand: "🙌", key: "common.person.signals.give" },
  { id: 5n, hand: "👍", key: "common.person.signals.up" },
  { id: 6n, hand: "👎", key: "common.person.signals.down" },
] as const;

const SIGNAL_UP = 5n;
const SIGNAL_DOWN = 6n;

export interface SignalsRead {
  counts: bigint[];
  /** What the person's donations count, in millionths of a whole token: their 👍 are its root. */
  counted: bigint;
  /** What is counted against the person, in the same millionths: their 👎 are its root. */
  downed: bigint;
  /** The hands the person raised, as Core keeps them, once there is a 👎 to read them against. */
  facts?: { raised: number; thanked: number; returned: number };
}

const RAISED = getAbiItem({ abi: CORE_ABI, name: "Raised" }) as AbiEvent;

export async function readSignals(client: PublicClient, signals: Address, core: Address, account: Address, fromBlock: bigint, facts: boolean): Promise<SignalsRead> {
  const [counts, counted, downed] = (await Promise.all([
    client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "balanceOfBatch", args: [SIGNAL_ROWS.map(() => account), SIGNAL_ROWS.map((row) => row.id)] }),
    client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "counted", args: [account] }),
    client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "downed", args: [account] }),
  ])) as [bigint[], bigint, bigint];
  // 👎 is found by its id, not by its place in the list, so a row added before it changes nothing here.
  const downs = counts[SIGNAL_ROWS.findIndex((row) => row.id === SIGNAL_DOWN)] ?? 0n;
  if (!facts || (downs === 0n && downed === 0n)) return { counts, counted, downed };
  const head = await client.getBlock();
  // Never scan from block 0 on a live chain when deployBlock was not configured.
  if (fromBlock <= 0n && head.number > 10_000n) return { counts, counted, downed };
  const now = Number(head.timestamp);
  const logs = await readLogWindows(client, { fromBlock, toBlock: head.number }, (from, to) => client.getLogs({ address: core, event: RAISED, args: { raiser: account }, fromBlock: from, toBlock: to, strict: true } as never) as unknown as Promise<{ args: { handId: bigint } }[]>);
  const states = await Promise.all(
    logs.map(async (log) => {
      const read = await readHand(client, core, log.args.handId);
      return read.stateAt(now);
    }),
  );
  return { counts, counted, downed, facts: { raised: logs.length, thanked: states.filter((state) => state === "thanked").length, returned: states.filter((state) => state === "refunded").length } };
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

/** The same in words: "$0.025 of $1 to the next 👍". */
function NextWords({ sum, hand, testId }: { sum: bigint; hand: string; testId: string }) {
  const lang = useLang();
  const { next } = countAfter(sum, 0n);
  return (
    <span data-testid={testId} data-value={`${sum}/${next}`}>
      {t("common.signals.next", { sum: exactMoney(sum, 6, lang), next: exactMoney(next, 6, lang), hand })}
    </span>
  );
}

/** How far the next 👍 is, outside a sheet (under a donation just sent): its disc and the words. */
export function UpNext({ sum, testId }: { sum: bigint; testId: string }) {
  return (
    <span className="ah-label mt-1 inline-flex items-center gap-3">
      <SignalRing part={partOf(sum)}>👍</SignalRing>
      <NextWords sum={sum} hand="👍" testId={testId} />
    </span>
  );
}

type Place = { row: SignalRow; count: bigint | undefined; sum: bigint | undefined };

/**
 * The places of the row in the order they are drawn: the gestures by their ids, as a Hand goes
 * through them, then 👍 and 👎, each with its count and, for those two, the sum it comes at.
 */
export function rowsOf(read: SignalsRead | undefined): Place[] {
  return SIGNAL_ROWS.map((row, index) => ({ row, count: read?.counts[index], sum: sumOf(row, read) })).sort((a, b) => Number(a.row.id - b.row.id));
}

/**
 * The Signal the row starts on: 👎 when there is any, then 👍, then the first of the others that
 * is held. With nothing held it is 👍, whose words say what the first one comes at.
 */
export function firstPicked(rows: Place[]): bigint {
  const held = ({ count, sum }: Place) => (count ?? 0n) > 0n || (sum ?? 0n) > 0n;
  const of = (id: bigint) => rows.find((place) => place.row.id === id && held(place));
  return (of(SIGNAL_DOWN) ?? of(SIGNAL_UP) ?? rows.find(held))?.row.id ?? SIGNAL_UP;
}

export function SignalsRow({ read, lens }: { read: SignalsRead | undefined; lens: boolean }) {
  const [pressed, setPressed] = useState<bigint>();
  const rows = rowsOf(read);
  const picked = rows.find(({ row }) => row.id === (pressed ?? firstPicked(rows)))!;
  const place = ({ row, count: held, sum }: Place) => (
    <button key={row.key} type="button" className="ah-signal" aria-pressed={picked.row.id === row.id} aria-label={`${t(row.key)}: ${held === undefined ? "…" : held.toString()}`} data-signal={row.hand} onClick={() => setPressed(row.id)}>
      <SignalRing part={sum === undefined ? undefined : partOf(sum)}>
        <span className="ah-signal__count" data-none={held === 0n ? "" : undefined} data-long={held !== undefined && held >= 1000n ? "" : undefined}>
          {held === undefined ? "…" : count(held)}
        </span>
      </SignalRing>
      <span className="ah-signal__hand" aria-hidden="true">
        {row.hand}
      </span>
    </button>
  );
  return (
    <div className="ah-signals" data-testid={TID.shell.personSignals} data-value={read?.counts.join(",") ?? ""}>
      <div className="ah-signals__row">
        {rows.filter(({ sum }) => sum === undefined).map(place)}
        <span className="ah-signals__rule" aria-hidden="true" />
        {rows.filter(({ sum }) => sum !== undefined).map(place)}
      </div>
      <p className="ah-label m-0" role="status">
        <span className="ah-signals__name">{t(picked.row.key)}</span>{" "}
        {picked.sum !== undefined ? <NextWords sum={picked.sum} hand={picked.row.hand} testId={picked.row.id === SIGNAL_UP ? TID.shell.personUpNext : TID.shell.personDownNext} /> : picked.row.hand}
        {picked.row.id === SIGNAL_DOWN && read?.facts ? <span className="block">{t("common.person.signals.facts", { raised: read.facts.raised, thanked: read.facts.thanked, returned: read.facts.returned })}</span> : null}
      </p>
      {lens && read ? <p className="ah-meta ah-meta--exact m-0 break-all" data-testid={TID.shell.personSignalsExact}>{`counted ${read.counted.toString()}, downed ${read.downed.toString()}`}</p> : null}
    </div>
  );
}
