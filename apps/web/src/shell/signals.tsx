import { collectRecord, CORE_ABI, mintRaiseCall, mintShakeCall, readLogWindows, readHand, routeOf, type Call } from "@ahand/sdk";
import { useEffect, useMemo, useState } from "react";
import { getAbiItem, isAddressEqual, type AbiEvent, type Address, type PublicClient } from "viem";

import { clientOf, useCost } from "../chain";
import { config } from "../config";
import { countAfter, SIGNALS_ABI } from "../screens/down/model";
import { t, useLang } from "../i18n";
import { TID } from "../testids";
import { exactMoney } from "../screens/raise/exact";
import { count } from "../ui/format";
import { CostLine, QuietButton, useLens } from "../ui";
import { SignalRing } from "../ui/SignalRing";
import type { Probe } from "../chain/finality";
import { raiseMintedProbe, shakeMintedProbe, useKeptSend } from "../wallet";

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
 * in a quiet tone. The two kinds
 * are two rows and two shapes, so they are told apart before anything is read.
 *
 * First 👍 and 👎, what is counted for and against the person, the larger of the two rows: each
 * in a ring inked as far as the next one is, and beside the ring its words and the sum behind the
 * arc ("$0.28 of $1"), so a small sum shows before it comes to a Signal. On a screen too narrow
 * for the two side by side they stand one under the other. This is how 👍 stands under a donation
 * too (`UpNext`).
 *
 * Then the gestures, in the order a Hand goes through them: what the person did, counted in
 * Hands, each on a disc. They have no words on the page until one is pressed: its line then
 * stands under the row, and pressing it again takes the line away.
 *
 * Under 👍 and 👎 stand the facts of the hands the person raised, read from Core: how many, how many
 * thanked, how many went back. An honest refund then does not read as theft. They stand only when
 * there is a 👎 to read them against, and only in someone else's sheet: they are for a reader
 * judging a person, and a person knows their own hands. The lens adds the two sums as Signals
 * holds them.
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
  /** The hands the person raised, as Core keeps them, once there is a 👎 to read them against. */
  facts?: { raised: number; thanked: number; returned: number };
  /**
   * In the viewer's own sheet, what waits to be recorded, oldest first: the hands they raised whose
   * ✋ nobody has recorded, and the thanked hands they passed on whose 🤝 they have not taken.
   */
  waiting?: { raise: bigint[]; shake: bigint[] };
}

const RAISED = getAbiItem({ abi: CORE_ABI, name: "Raised" }) as AbiEvent;
const SHAKEN = getAbiItem({ abi: CORE_ABI, name: "Shaken" }) as AbiEvent;

/**
 * `facts`: someone else's sheet, where the hands are read once there is a 👎 to read them against.
 * `own`: the viewer's own sheet, where the hands are read to find the ✋ that wait to be recorded.
 * Either reads the account's `Raised` from Core once.
 */
export async function readSignals(client: PublicClient, signals: Address, core: Address, account: Address, fromBlock: bigint, facts: boolean, own = false): Promise<SignalsRead> {
  const [counts, counted, downed] = (await Promise.all([
    client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "balanceOfBatch", args: [SIGNAL_ROWS.map(() => account), SIGNAL_ROWS.map((row) => row.id)] }),
    client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "counted", args: [account] }),
    client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "downed", args: [account] }),
  ])) as [bigint[], bigint, bigint];
  // 👎 is found by its id, not by its place in the list, so a row added before it changes nothing here.
  const downs = counts[SIGNAL_ROWS.findIndex((row) => row.id === SIGNAL_DOWN)] ?? 0n;
  const judged = facts && (downs > 0n || downed > 0n);
  if (!judged && !own) return { counts, counted, downed };
  const head = await client.getBlock();
  // Never scan from block 0 on a live chain when deployBlock was not configured.
  if (fromBlock <= 0n && head.number > 10_000n) return { counts, counted, downed };
  const now = Number(head.timestamp);
  const logs = await readLogWindows(client, { fromBlock, toBlock: head.number }, (from, to) => client.getLogs({ address: core, event: RAISED, args: { raiser: account }, fromBlock: from, toBlock: to, strict: true } as never) as unknown as Promise<{ args: { handId: bigint } }[]>);
  const read: SignalsRead = { counts, counted, downed };
  if (judged) {
    const states = await Promise.all(
      logs.map(async (log) => {
        const hand = await readHand(client, core, log.args.handId);
        return hand.stateAt(now);
      }),
    );
    read.facts = { raised: logs.length, thanked: states.filter((state) => state === "thanked").length, returned: states.filter((state) => state === "refunded").length };
  }
  if (own) {
    const raised = logs.map((log) => log.args.handId);
    // Core says a Shake's payee only at the thank, so each `Shaken` that names the account is a thanked Hand it passed on.
    const passes = await readLogWindows(client, { fromBlock, toBlock: head.number }, (from, to) => client.getLogs({ address: core, event: SHAKEN, args: { payee: account }, fromBlock: from, toBlock: to, strict: true } as never) as unknown as Promise<{ args: { handId: bigint } }[]>);
    // One 🤝 an account on a Hand, and none on a Hand of its own (Signals' `NoShaker`).
    const passed = [...new Set(passes.map((log) => log.args.handId))].filter((handId) => !raised.includes(handId));
    const [raises, shakes] = (await Promise.all([
      Promise.all(raised.map((handId) => client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "raiseMinted", args: [handId] }))),
      Promise.all(passed.map((handId) => client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "shakeMinted", args: [handId, account] }))),
    ])) as [boolean[], boolean[]];
    read.waiting = { raise: raised.filter((_, index) => !raises[index]), shake: passed.filter((_, index) => !shakes[index]) };
  }
  return read;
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

/** The same in words: "$0.025 of $1 to the next 👍", or, `short`, beside the Signal's own ring, "$0.025 of $1". */
function NextWords({ sum, hand, testId, short = false }: { sum: bigint; hand: string; testId: string; short?: boolean }) {
  const lang = useLang();
  const { next } = countAfter(sum, 0n);
  return (
    <span data-testid={testId} data-value={`${sum}/${next}`}>
      {t(short ? "common.signals.of" : "common.signals.next", { sum: exactMoney(sum, 6, lang), next: exactMoney(next, 6, lang), hand })}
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
/** The same for 🤝, whose call carries the Hand's whole route. */
export const SHAKE_BATCH = 8;

/** What one press sends: a call for each Signal, and how each is known to have landed. */
interface TakePlan {
  calls: Call[];
  probes: Probe[];
}

/**
 * What waits for the viewer of one gesture, in the line of its pressed disc: how many, and one
 * quiet word that records them, as many as one batch takes. Nothing asks for it: it stands only in
 * the viewer's sheet, under a disc they pressed, and a Signal left there is lost to nobody, since
 * Signals keeps no term for it. It costs the network's fee alone, said under the word. The count
 * in the disc changes when the chain has them. `plan` is undefined while it is still being read.
 */
function Take({ account, hand, waiting, plan, testIds }: { account: Address; hand: string; waiting: number; plan: TakePlan | undefined; testIds: { waiting: string; take: string; taken: string; failed: string } }) {
  const lens = useLens();
  const kept = useKeptSend(undefined, {});
  const phase = kept.tx.state.phase;
  const busy = phase !== "idle" && phase !== "done" && phase !== "failed";
  const [end, setEnd] = useState<{ done: number } | { failed: string | undefined }>();
  const ready = plan !== undefined && plan.calls.length > 0;
  const cost = useCost(ready && !busy ? plan.calls : undefined, account);
  const marks = (n: number) => `${n} ${hand}`;

  async function go() {
    if (busy || !ready) return;
    setEnd(undefined);
    const sent = plan.calls.length;
    const result = await kept.send(plan.calls, { steps: plan.probes.map((probe) => ({ action: "mint" as const, probe })) });
    setEnd(result.ok ? { done: sent } : { failed: result.said });
  }

  const taken =
    end && "done" in end ? (
      <p className="ah-label m-0" role="status" data-testid={testIds.taken}>
        {t("common.person.signals.recorded", { marks: marks(end.done) })}
      </p>
    ) : null;
  if (waiting === 0) return taken;
  return (
    <>
      {taken}
      <div className="ah-take ah-label" data-testid={testIds.waiting} data-value={waiting}>
        <span>{t("common.person.signals.waiting", { marks: marks(waiting) })}</span>
        <QuietButton compact variant="text" disabled={busy || !ready} data-testid={testIds.take} onClick={() => void go()}>
          {busy ? t("common.person.signals.recording") : t("common.person.signals.record")}
        </QuietButton>
        {cost.status === "ok" && !busy ? <CostLine cost={cost.cost} prices={config.prices} gas={cost.gas} {...(cost.usdc ? { usdc: cost.usdc } : {})} /> : null}
        {end && "failed" in end ? (
          <span className="basis-full" role="status" data-testid={testIds.failed}>
            {t("common.person.signals.unrecorded")}
            {lens && end.failed ? ` ${end.failed}` : null}
          </span>
        ) : null}
      </div>
    </>
  );
}

/** The ✋ that wait: each hand's by Signals' `mintRaise`, which anyone may send. */
function TakeRaise({ signals, account, waiting }: { signals: Address; account: Address; waiting: bigint[] }) {
  const batch = useMemo(() => waiting.slice(0, RAISE_BATCH), [waiting.join(",")]);
  const plan = useMemo(() => ({ calls: batch.map((handId) => mintRaiseCall(signals, handId)), probes: batch.map((handId) => raiseMintedProbe(signals, handId)) }), [signals, batch]);
  return <Take account={account} hand="✋" waiting={waiting.length} plan={plan} testIds={{ waiting: TID.shell.personRaiseWaiting, take: TID.shell.personRaiseTake, taken: TID.shell.personRaiseTaken, failed: TID.shell.personRaiseFailed }} />;
}

/**
 * The call that takes one 🤝: the thanked Give and the Hand's whole route, rebuilt from what Core
 * said at the thank (the SDK's `collectRecord` and `routeOf`), and the account's first place in the
 * route. The account sends it itself, so it needs no consent. Undefined where the route no longer
 * names the account.
 */
export async function shakeCallOf(client: PublicClient, signals: Address, core: Address, handId: bigint, account: Address): Promise<Call | undefined> {
  const route = routeOf(await collectRecord(client, core, handId));
  const position = route ? route.shakes.findIndex((shake) => isAddressEqual(shake.payee, account)) : -1;
  return route && position >= 0 ? mintShakeCall(signals, handId, route.give, route.shakes, position) : undefined;
}

/**
 * The 🤝 that wait: one for each thanked Hand the account passed on, taken by the account itself
 * (Signals' `mintShake`). The routes are read only once the line stands, so an unopened sheet
 * reads none; until they are, the word waits.
 */
function TakeShake({ signals, core, account, waiting }: { signals: Address; core: Address; account: Address; waiting: bigint[] }) {
  const key = waiting.slice(0, SHAKE_BATCH).join(",");
  const [plan, setPlan] = useState<{ key: string; plan: TakePlan }>();
  useEffect(() => {
    let live = true;
    const batch = key === "" ? [] : key.split(",").map(BigInt);
    void Promise.all(batch.map((handId) => shakeCallOf(clientOf(config.chain.id), signals, core, handId, account).catch(() => undefined))).then((calls) => {
      if (!live) return;
      const found = batch.flatMap((handId, index) => (calls[index] ? [{ call: calls[index]!, probe: shakeMintedProbe(signals, handId, account) }] : []));
      setPlan({ key, plan: { calls: found.map(({ call }) => call), probes: found.map(({ probe }) => probe) } });
    });
    return () => {
      live = false;
    };
  }, [key, signals, core, account]);
  return <Take account={account} hand="🤝" waiting={waiting.length} plan={plan?.key === key ? plan.plan : undefined} testIds={{ waiting: TID.shell.personShakeWaiting, take: TID.shell.personShakeTake, taken: TID.shell.personShakeTaken, failed: TID.shell.personShakeFailed }} />;
}

/**
 * `mine`: the viewer's own account, in their own sheet. Only there a gesture's disc carries what
 * waits to be recorded, and its line the way to record it.
 */
export function SignalsRow({ read, lens, mine }: { read: SignalsRead | undefined; lens: boolean; mine?: { signals: Address; core: Address; account: Address } | undefined }) {
  const [pressed, setPressed] = useState<bigint>();
  const rows = rowsOf(read);
  const gestures = rows.filter(({ row }) => !comesAtSum(row));
  const picked = gestures.find(({ row }) => row.id === pressed);
  const said = (held: bigint | undefined) => (held === undefined ? "…" : held.toString());
  // What waits for the viewer, by the gesture it is of: ✋ and 🤝.
  const waits = (row: SignalRow) => (!mine ? [] : row.id === SIGNAL_RAISE ? (read?.waiting?.raise ?? []) : row.id === SIGNAL_SHAKE ? (read?.waiting?.shake ?? []) : []);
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
      {read?.facts ? <p className="ah-label m-0">{t("common.person.signals.facts", { raised: read.facts.raised, thanked: read.facts.thanked, returned: read.facts.returned })}</p> : null}
      <div className="ah-signals__row">
        {gestures.map(({ row, count: held }) => {
          const more = waits(row).length;
          return (
            <button
              key={row.key}
              type="button"
              className="ah-signal"
              aria-pressed={picked?.row.id === row.id}
              aria-label={`${t(row.key)}: ${said(held)}${more > 0 ? `. ${t("common.person.signals.waiting", { marks: `${more} ${row.hand}` })}` : ""}`}
              data-signal={row.hand}
              onClick={() => setPressed((now) => (now === row.id ? undefined : row.id))}
            >
              <SignalRing out={row.hand}>
                <Count held={held} />
              </SignalRing>
              {/* What waits to be recorded: a small figure on the disc's edge, in the viewer's own sheet only. */}
              {more > 0 ? (
                <span className="ah-signal__more" aria-hidden="true">
                  +{more}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
      {picked ? (
        <p className="ah-label m-0" role="status">
          <span className="ah-signals__name">{t(picked.row.key)}</span> {picked.row.hand}
        </p>
      ) : null}
      {mine && picked?.row.id === SIGNAL_RAISE ? <TakeRaise signals={mine.signals} account={mine.account} waiting={read?.waiting?.raise ?? []} /> : null}
      {mine && picked?.row.id === SIGNAL_SHAKE ? <TakeShake signals={mine.signals} core={mine.core} account={mine.account} waiting={read?.waiting?.shake ?? []} /> : null}
      {lens && read ? <p className="ah-meta ah-meta--exact m-0 break-all" data-testid={TID.shell.personSignalsExact}>{`counted ${read.counted.toString()}, downed ${read.downed.toString()}`}</p> : null}
    </div>
  );
}
