import { approveCall, castLine, CORE_ABI, extendCall, fundCall, getHandFor, readLimits, type Call, type CoreHand } from "@ahand/sdk";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { erc20Abi, isAddressEqual, parseEventLogs, type Address, type TransactionReceipt } from "viem";

import { CLIENTS, clientOf, useBlockRead, useChainStatus, useCost, useHand, useNow, type CostRead, type Now } from "../../chain";
import { config } from "../../config";
import { currentLang, t, useLang } from "../../i18n";
import { chainName } from "../../i18n/common/chain";
import type { ScreenProps } from "../../routes";
import { handKey } from "../../store/db";
import { useMyHand } from "../my/hooks";
import { TID } from "../../testids";
import { RaiserText, Carried, CopyRow, CostLine, costMoney, ethText, StepList, TermPick, WindowWhy, HandCard, handDescriptionOf, Disclose, ErrorBand, MoneyInput, Proof, QuietButton, ActButton, TxRail, day, money, type HandDescription, type MoneyReading, type TxReached } from "../../ui";
import { approvalProbe, LogInButton, extendedProbe, fundedProbe, ownWindow, pressedNow, useKeptSend, useWallet, type KeptSend, type SendResult } from "../../wallet";
import { exactMoney } from "../raise/exact";
import { UnlockBar } from "../my/parts";
import { reminderIcs, reminderName, alarmLead } from "./calendar";
import { DAY, capDays, extendBy, extendChoices, inLastMinutes, type ChipKey } from "./extend";
import { daysBetween, fieldDate } from "../raise/link";
import { useCareWords, type CareWords } from "./words";

/**
 * /care/<chain>/<hand>: what the raiser needs after the raise. Add to the reward,
 * keep it open longer, and a reminder file. Every "now" is the network's (useNow); every
 * send is tried first by useSend, so Core's refusals arrive as sentences before anything is sent.
 * Only the account that raised the Hand is offered a send; anyone else reads NotRaiser.
 *
 * Each send is one kept intent (`useKeptSend`): stored on the device before the wallet is asked,
 * followed again after a reload with its button held, and, when the wallet's answer is lost,
 * settled by the account's nonce and the Hand's own `Funded` or `Extended` log, never sent twice.
 * Amounts are named to their last digit when they have digits below a cent.
 */

const CORE: Address = config.cores.canonical ?? config.cores.trusted[0]!.core;
const LINK_OPTIONS = { canonicalCore: config.cores.canonical ?? null };
const getHand = getHandFor(CLIENTS, config.cores.trusted);
const RPC = config.chain.rpcUrls[0] ?? "$RPC";

/** Core's MAX_EXPIRY_PERIOD, read once. */
function useCap(): number | undefined {
  const [cap, setCap] = useState<number>();
  useEffect(() => {
    let live = true;
    readLimits(clientOf(config.chain.id), CORE).then((limits) => live && setCap(limits.maxExpiryPeriod), () => undefined);
    return () => {
      live = false;
    };
  }, []);
  return cap;
}

/** The token's decimals: from the build's list, or read once from the token. */
function useDecimals(token: Address | undefined): number | undefined {
  const known = token ? config.tokens.find((item) => isAddressEqual(item.address, token))?.decimals : undefined;
  const [read, setRead] = useState<{ token?: Address; decimals?: number }>({});
  useEffect(() => {
    if (!token || known !== undefined) return;
    let live = true;
    clientOf(config.chain.id)
      .readContract({ address: token, abi: erc20Abi, functionName: "decimals" })
      .then((decimals) => live && setRead({ token, decimals }), () => undefined);
    return () => {
      live = false;
    };
  }, [token, known]);
  return known ?? (read.token === token ? read.decimals : undefined);
}

/** A send's outcome as one sentence and Core's name for the lens; undefined when there is nothing to say. */
function sentenceOf(result: SendResult): { what: string; code?: string } | undefined {
  if (result.ok) return undefined;
  switch (result.reason) {
    case "stopped":
      return undefined;
    case "dropped":
      return { what: t("common.send.dropped"), code: "DROPPED" };
    case "unknown":
      return { what: t("common.send.unknown"), code: "UNKNOWN" };
    case "wrong-network":
      return { what: t("common.error.wrongNetwork", { network: chainName(config.chain) }) };
    case "refused":
      return { what: t(`core.${result.refusal.name}`), code: result.refusal.name };
    case "reverted":
      return { what: result.refusal ? t(`core.${result.refusal.name}`) : t("common.error.unknown"), code: result.refusal?.name ?? "REVERTED" };
    case "rejected":
      return { what: t("common.error.refused") };
    case "short-gas":
      return { what: t("common.error.shortGas", { extra: costMoney(result.gas, 6, currentLang()) }) };
    case "short-eth":
      return { what: t("common.error.shortEth", { extra: ethText(result.need - result.have, currentLang()) }) };
    case "offline":
      return { what: t("common.error.offline") };
    case "needs-wallet":
      return { what: t("care.who") };
    default:
      return { what: t("common.error.unknown"), code: result.reason.toUpperCase() };
  }
}

export default function CareScreen({ params }: ScreenProps) {
  const chainId = Number(params.chain);
  const handId = BigInt(params.hand ?? "0");
  const known = chainId === config.chain.id;
  const lang = useLang();
  const now = useNow();
  const wallet = useWallet();
  const cap = useCap();
  const read = useHand(known ? CORE : undefined, known ? handId : undefined);
  const view = read.data?.coreHand;
  const state = read.data?.state;
  const decimals = useDecimals(view?.token);
  const connected = wallet.status === "connected" && wallet.address ? wallet.address : undefined;
  const words = useCareWords({ chainId, core: CORE, handId, dataHash: view?.dataHash, connected, getHand, options: LINK_OPTIONS });
  // Whether this device raised the Hand (its own list keeps it), whichever account is in now.
  const kept = useMyHand(handKey(chainId, CORE, handId));
  const raisedHere = kept.status === "ok" && kept.value !== undefined;

  if (!known) {
    return (
      <Frame>
        <Title id={handId} mine={raisedHere} />
        <Band what={t("care.untrusted")} />
      </Frame>
    );
  }
  if (!view || decimals === undefined) {
    return (
      <Frame>
        <Title id={handId} mine={raisedHere} />
        <p className="ah-label m-0">{read.error ? t("common.time.offline") : t("care.loading")}</p>
      </Frame>
    );
  }

  const raiser = connected;
  const description: HandDescription =
    words.from === "link" ? words.description : handDescriptionOf(words.from === "device" && words.check === "attached" ? { status: "attached", title: words.title, ...(words.content !== undefined ? { content: words.content } : {}) } : undefined);
  const isRaiser = raiser !== undefined && isAddressEqual(raiser, view.raiser);
  const closed = state === "missing" ? "core.NotRaised" : state === "thanked" || state === "refunded" ? "core.NotOpen" : state === "expired" ? "core.Expired" : undefined;

  // Whose hand the page says it is: the account's that raised it, or one this device raised (its
  // record), whichever account is in now. To anyone else it is a hand, not "your hand".
  const mine = isRaiser || raisedHere;

  return (
    <Frame>
      <Title id={handId} mine={mine} />
      {words.from === "device" && words.check !== "attached" ? <Kept words={words} connected={connected} /> : null}
      <div data-testid={TID.kit.handCard}>
        <HandCard
          state={state === "missing" ? undefined : state}
          description={description}
          reward={view.reward}
          decimals={decimals}
          expiry={view.expiry}
          closedAt={view.closedAt}
          claimBps={view.minClaimBps}
          {...(mine ? { viewer: "raiser" as const } : {})}
          raiser={view.raiser}
          handId={handId}
          {...(now ? { block: { number: now.number, timestamp: now.timestamp } } : {})}
        />
      </div>
      {words.from === "device" && words.check === "attached" ? (
        <p className="ah-label ah-label--dim m-0" data-testid={TID.care.words} data-value="device">
          {t("care.words.device")}
        </p>
      ) : words.from === "none" && view.dataHash !== `0x${"0".repeat(64)}` ? (
        <p className="ah-label ah-label--dim m-0">{t("care.words")}</p>
      ) : null}

      {closed ? (
        <Band what={t(closed)} code={closed.slice(5)} />
      ) : (
        <>
          {/* The raiser reads nothing about who may do this. Anyone else reads it once: with the
              way in when nobody is in, as the reason when another account is. */}
          {isRaiser ? null : raiser ? (
            <Band what={t("care.who.other")} code="NotRaiser" />
          ) : (
            <div className="flex flex-col gap-3">
              <p className="ah-label m-0">{t("care.who")}</p>
              <LogInButton />
            </div>
          )}
          <Fund view={view} decimals={decimals} raiser={isRaiser ? raiser : undefined} handId={handId} />
          <Extend view={view} now={now} cap={cap} raiser={isRaiser ? raiser : undefined} handId={handId} />
        </>
      )}

      {!closed && now ? <Reminder view={view} now={now} chainId={chainId} handId={handId} lang={lang} /> : null}

      <a href={`/my/raised/${chainId}/${handId}`} className="ah-quiet ah-quiet--compact self-start">
        {t("care.back")}
      </a>
    </Frame>
  );
}

/** The words this device keeps for its own Hand, not yet (or not) found to be the Hand's own. */
function Kept({ words, connected }: { words: Extract<CareWords, { from: "device" }>; connected: Address | undefined }) {
  // The check needs the Hand's inbox key: the raiser's account unlocks it here, with /my's own bar.
  const canUnlock = words.check === "unknown" && (!connected || isAddressEqual(connected, words.raiser));
  return (
    <div className="flex flex-col gap-2" data-testid={TID.care.words} data-value={words.check}>
      {/* Not yet (or not) Core's words: drawn as the Hand card draws an raiser's, isolated and with hidden characters as tokens. */}
      <p className="m-0 text-[length:var(--fs-title-m-sm)] font-extrabold leading-[1.06] tracking-[-0.03em]">
        <RaiserText text={words.title} />
      </p>
      {words.content ? (
        <p className="m-0 text-[length:var(--fs-body-lg)]">
          <RaiserText text={words.content} />
        </p>
      ) : null}
      <p className="ah-label ah-label--dim m-0">{t(words.check === "mismatch" ? "care.words.deviceMismatch" : "care.words.deviceUnchecked")}</p>
      {canUnlock ? <UnlockBar account={connected} /> : null}
    </div>
  );
}

/* ──────────────────────────────────────────────────── add to the reward */

/** Whether a result carried the action itself, not only its permission step (a resumed approve). */
function landedAll(result: SendResult): result is Extract<SendResult, { ok: true }> {
  return result.ok && result.step === result.of - 1;
}

/** The reward after a fund, from the receipt's own `Funded` log. */
function rewardAfter(receipt: TransactionReceipt): bigint | undefined {
  return parseEventLogs({ abi: CORE_ABI, logs: receipt.logs, eventName: "Funded" })[0]?.args.reward;
}

function Fund({ view, decimals, raiser, handId }: { view: CoreHand; decimals: number; raiser: Address | undefined; handId: bigint }) {
  const lang = useLang();
  const [reading, setReading] = useState<MoneyReading>({ status: "empty" });
  const [problem, setProblem] = useState<{ what: string; code?: string }>();
  /** The reward after the fund that landed; cleared when another amount is typed. */
  const [done, setDone] = useState<bigint | undefined>();
  // A new box after each confirmed fund: the amount is chosen again, never sent twice by a second swipe.
  const [round, setRound] = useState(0);
  const amount = reading.status === "ok" && reading.amount > 0n ? reading.amount : undefined;

  const settled = (result: SendResult) => {
    if (landedAll(result)) {
      setDone(rewardAfter(result.receipt) ?? view.reward);
      setReading({ status: "empty" });
      setRound((n) => n + 1);
    } else {
      const sentence = sentenceOf(result);
      if (sentence) setProblem(sentence);
    }
  };
  const kept = useKeptSend(`fund:${handKey(config.chain.id, CORE, handId)}`, { fund: fundedProbe(CORE, handId), approve: approvalProbe(view.token, CORE) }, settled);
  const tx = kept.tx;

  // What the raiser may already let Core take, and holds: read again on every block.
  const funds = useBlockRead(raiser ? `${raiser}:${view.token}` : undefined, async () => {
    const client = clientOf(config.chain.id);
    const [allowance, balance] = await Promise.all([
      client.readContract({ address: view.token, abi: erc20Abi, functionName: "allowance", args: [raiser!, CORE] }),
      client.readContract({ address: view.token, abi: erc20Abi, functionName: "balanceOf", args: [raiser!] }),
    ]);
    return { allowance, balance };
  });
  const needsApprove = amount !== undefined && funds.data !== undefined && funds.data.allowance < amount;
  const calls = useMemo<Call[] | undefined>(() => {
    if (amount === undefined || !funds.data) return undefined;
    const fund = fundCall(CORE, handId, amount);
    return needsApprove ? [approveCall(view.token, CORE, amount), fund] : [fund];
    // `funds.data` is read anew on every block: only whether it arrived, and `needsApprove`, change the calls.
  }, [amount, needsApprove, funds.data === undefined, view.token, handId]);
  const cost = useCost(calls, raiser);
  const busy = kept.holding || (tx.state.phase !== "idle" && tx.state.phase !== "done" && tx.state.phase !== "failed");

  const send = async () => {
    if (!calls || !raiser || busy || amount === undefined) return;
    setProblem(undefined);
    setDone(undefined);
    const fund = { action: "fund" as const, probe: fundedProbe(CORE, handId, amount) };
    const steps = calls.length > 1 ? [{ action: "approve" as const, probe: approvalProbe(view.token, CORE) }, fund] : [fund];
    settled(await kept.send(calls, { steps }));
  };

  // Offered to the raiser only. Without them it stands just to follow a send from before a reload.
  if (!raiser && !kept.resumed) return null;
  return (
    <Section title={t("care.fund.title")} lead={t("care.fund.stays")}>
      <div data-testid={TID.care.fundInput}>
        <MoneyInput
          key={round}
          label={t("care.fund.amount")}
          decimals={decimals}
          onReading={(next) => {
            setReading(next);
            // Another amount typed: the last fund's line goes. (A new, empty box says nothing.)
            if (next.status !== "empty") setDone(undefined);
          }}
          disabled={busy}
          {...(funds.data ? { max: funds.data.balance, hint: t("care.fund.balance", { amount: money(funds.data.balance, decimals, lang) }) } : {})}
        />
      </div>
      {amount !== undefined && funds.data ? <p className="ah-label m-0">{needsApprove ? t("care.fund.twoSteps", { amount: exactMoney(amount, decimals, lang) }) : t("care.fund.oneStep")}</p> : null}
      {raiser || kept.holding || kept.resumed ? (
        <>
          {raiser ? <Priced cost={cost} /> : null}
          <InFlight kept={kept} action="fund" />
          {problem ? <Band what={problem.what} {...(problem.code ? { code: problem.code } : {})} /> : null}
          {raiser ? (
            <ActButton
              variant="amber"
              data-testid={TID.care.fundSwipe}
              disabled={!calls || busy || cost.status === "refused" || done !== undefined}
              onClick={() => void send()}
            >
              {amount !== undefined ? t("care.fund.swipe", { amount: exactMoney(amount, decimals, lang) }) : t("care.fund.swipeEmpty")}
            </ActButton>
          ) : null}
          <p className="ah-label m-0">{t("care.steps.why")}</p>
          <Sent
            kept={kept}
            action="fund"
            label={t("care.fund.working")}
            {...(amount !== undefined
              ? {
                  steps: [
                    { label: t("care.fund.step.aside", { amount: exactMoney(amount, decimals, lang) }), why: t("care.why.aside", { amount: exactMoney(amount, decimals, lang) }) },
                    { label: t("care.fund.step.add"), why: t("care.why.add", { amount: exactMoney(amount, decimals, lang) }) },
                  ],
                  why: t("care.why.add", { amount: exactMoney(amount, decimals, lang) }),
                }
              : {})}
          />
          {done !== undefined ? (
            <p className="m-0 font-semibold" role="status" data-testid={`${TID.care.txRail}-fund-done`} data-reward={done.toString()}>
              {t("care.fund.done", { amount: exactMoney(done, decimals, lang) })} {t("care.fund.stays")}
            </p>
          ) : null}
        </>
      ) : null}
      {calls ? <WithoutUs calls={calls} /> : null}
    </Section>
  );
}

/* ──────────────────────────────────────────────────── keep it open longer */

function Extend({ view, now, cap, raiser, handId }: { view: CoreHand; now: Now | undefined; cap: number | undefined; raiser: Address | undefined; handId: bigint }) {
  const lang = useLang();
  // No chip after a confirmed extension: the next one is chosen again, never sent by a second swipe.
  // A ready term, or so many days after the Hand's end (a day picked in the calendar).
  const [chosen, setChosen] = useState<{ kind: "chip"; key: ChipKey } | { kind: "days"; days: number } | undefined>({ kind: "chip", key: "30" });
  const [problem, setProblem] = useState<{ what: string; code?: string }>();
  const [landed, setLanded] = useState<number>();
  const settled = (result: SendResult) => {
    if (landedAll(result)) {
      const expiry = parseEventLogs({ abi: CORE_ABI, logs: result.receipt.logs, eventName: "Extended" })[0]?.args.expiry;
      setLanded(expiry !== undefined ? Number(expiry) : view.expiry);
      setChosen(undefined);
    } else {
      const sentence = sentenceOf(result);
      if (sentence) setProblem(sentence);
    }
  };
  const kept = useKeptSend(`extend:${handKey(config.chain.id, CORE, handId)}`, { extend: extendedProbe(CORE, handId) }, settled);
  const tx = kept.tx;

  const choices = now && cap !== undefined ? extendChoices(now.timestamp, view.expiry, cap) : undefined;
  const termAt = (at: number, limit: number) =>
    chosen?.kind === "chip" ? extendChoices(at, view.expiry, limit).find((item) => item.key === chosen.key) : chosen ? { key: "days" as const, ...extendBy(at, view.expiry, chosen.days, limit) } : undefined;
  const choice = now && cap !== undefined ? termAt(now.timestamp, cap) : undefined;
  const usable = choice && choice.moves ? choice : undefined;
  // The price moves with every block for the "today" chip; a minute's step is enough for a price.
  const minute = usable ? Math.floor(usable.target / 60) : undefined;
  const calls = useMemo<Call[] | undefined>(() => (usable ? [extendCall(CORE, handId, usable.target)] : undefined), [minute, chosen, handId]);
  const cost = useCost(calls, raiser);
  const busy = kept.holding || (tx.state.phase !== "idle" && tx.state.phase !== "done" && tx.state.phase !== "failed");
  const late = now ? inLastMinutes(now.timestamp, view.expiry) : false;

  const send = async () => {
    if (!raiser || busy || !now || cap === undefined) return;
    // The target is taken again at the moment of pressing, from the latest block.
    const fresh = termAt(now.timestamp, cap);
    if (!fresh?.moves) return;
    setProblem(undefined);
    setLanded(undefined);
    settled(await kept.send([extendCall(CORE, handId, fresh.target)], { steps: [{ action: "extend", probe: extendedProbe(CORE, handId, fresh.target) }] }));
  };

  const label = (key: ChipKey) => (key === "max" ? t("care.extend.max", { n: cap !== undefined ? capDays(cap) : 180 }) : t("care.extend.plus", { n: Number(key) }));
  // The calendar's span: the day after the Hand ends now, to the last day Core allows.
  const span = now && cap !== undefined ? { min: fieldDate(view.expiry + DAY), max: fieldDate(now.timestamp + cap - 600) } : undefined;

  // Offered to the raiser only. Without them it stands just to follow a send from before a reload.
  if (!raiser && !kept.resumed) return null;
  return (
    <Section title={t("care.extend.title")} lead={t("care.extend.later")}>
      {choices ? (
        // The same row a term is chosen in when a Hand is raised: ready terms, then the date, which opens the calendar.
        <TermPick
          label={t("care.extend.chips")}
          chips={choices.map((item) => ({
            key: item.key,
            label: label(item.key),
            dashed: item.key === "max",
            disabled: !item.moves,
            ...(item.moves ? {} : { title: t("care.extend.off") }),
            data: { "data-target": item.target },
          }))}
          selected={chosen?.kind === "chip" && choice?.moves ? chosen.key : undefined}
          onSelect={(key) => setChosen({ kind: "chip", key: key as ChipKey })}
          date={
            span && span.min <= span.max
              ? { value: fieldDate(usable?.target ?? view.expiry), text: day(usable?.target ?? view.expiry, lang), min: span.min, max: span.max, chosen: chosen?.kind === "days" }
              : undefined
          }
          onPick={(date) => {
            if (!span) return;
            // The last day offered is the cap itself; any other is so many days after today's end.
            const days = daysBetween(fieldDate(view.expiry), date);
            setChosen(date === span.max ? { kind: "chip", key: "max" } : days === 30 || days === 90 ? { kind: "chip", key: String(days) as ChipKey } : { kind: "days", days });
          }}
          lang={lang}
          disabled={busy}
          calendarId="care-extend-days"
          testIds={{ chip: TID.care.extendChip, date: TID.care.extendDate, calendar: TID.care.extendCalendar }}
        />
      ) : (
        <p className="ah-note m-0">{t("common.time.offline")}</p>
      )}
      {usable?.capped ? (
        <p className="ah-label m-0">{t("care.extend.capped")}</p>
      ) : !usable && choices && (chosen !== undefined || !choices.some((item) => item.moves)) ? (
        <p className="ah-label m-0">{t("care.extend.off")}</p>
      ) : null}
      {late ? (
        <div data-testid={TID.care.lastMinutes} className="ah-alert" role="status">
          <p className="ah-alert__text m-0">
            {t("care.extend.lastMinutes")}
            <span className="ah-alert__kept">{t("care.extend.lastMinutesWhose")}</span>
          </p>
        </div>
      ) : null}
      {now && cap !== undefined && usable ? (
        <Disclose label={t("care.extend.how")}>
          <span className="ah-meta ah-meta--exact">{t("common.lens.cap")}</span>
          <span className="ah-meta ah-meta--exact">{t("care.extend.lens.now", { block: now.number.toString(), timestamp: String(now.timestamp), cap: String(cap) })}</span>
          <span className="ah-meta ah-meta--exact">
            {usable.key === "max"
              ? t("care.extend.lens.max", { target: String(usable.target) })
              : t("care.extend.lens.formula", { from: String(view.expiry), days: chosen?.kind === "days" ? String(chosen.days) : usable.key, target: String(usable.target) })}
          </span>
        </Disclose>
      ) : null}
      {raiser || kept.holding || kept.resumed ? (
        <>
          {raiser ? <Priced cost={cost} /> : null}
          <InFlight kept={kept} action="extend" />
          {problem ? <Band what={problem.what} {...(problem.code ? { code: problem.code } : {})} /> : null}
          {raiser ? (
            <ActButton data-testid={TID.care.extendSwipe} disabled={!usable || busy || cost.status === "refused"} onClick={() => void send()}>
              {usable ? t("care.extend.swipe", { date: day(usable.target, lang) }) : t("care.extend.swipeEmpty")}
            </ActButton>
          ) : null}
          <Sent kept={kept} action="extend" label={t("care.extend.working")} why={t("care.why.extend")} />
          {landed !== undefined ? (
            <p className="m-0 font-semibold" role="status" data-testid={`${TID.care.txRail}-extend-done`} data-expiry={landed}>
              {t("care.extend.done", { date: day(landed, lang) })}
            </p>
          ) : null}
        </>
      ) : null}
      {calls ? <WithoutUs calls={calls} /> : null}
    </Section>
  );
}

/* ──────────────────────────────────────────────────── reminder */

function Reminder({ view, now, chainId, handId, lang }: { view: CoreHand; now: Now; chainId: number; handId: bigint; lang: string }) {
  const lead = alarmLead(view.openedAt, view.expiry) / DAY;
  const download = () => {
    const url = `${config.site}/care/${chainId}/${handId}`;
    const ics = reminderIcs({
      chainId,
      core: CORE,
      handId,
      openedAt: view.openedAt,
      expiry: view.expiry,
      stamp: now.timestamp,
      url,
      summary: t("care.reminder.summary", { id: handId.toString() }),
      description: t("care.reminder.description", { date: day(view.expiry, lang as "en" | "ru"), url }),
      alarm: t("care.reminder.alarm", { id: handId.toString(), n: lead }),
    });
    const href = URL.createObjectURL(new Blob([ics], { type: "text/calendar;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = href;
    anchor.download = reminderName(handId, view.expiry);
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(href), 1_000);
  };
  return (
    <Section title={t("care.reminder.title")} lead={t("care.reminder.when", { n: lead })}>
      <QuietButton className="self-start" data-testid={TID.care.reminder} onClick={download}>
        {t("care.reminder.button")}
      </QuietButton>
    </Section>
  );
}

/* ──────────────────────────────────────────────────── shared pieces */

function Priced({ cost }: { cost: CostRead }) {
  if (cost.status === "ok") {
    return (
      <div data-testid={TID.kit.costLine}>
        <CostLine cost={cost.cost} prices={config.prices} gas={cost.gas} {...(cost.usdc ? { usdc: cost.usdc } : {})} />
      </div>
    );
  }
  if (cost.status === "refused") {
    return <Band what={t(`core.${cost.refusal.name}`)} code={cost.refusal.name} />;
  }
  if (cost.status === "offline") return <p className="ah-note m-0">{t("common.time.offline")}</p>;
  return null;
}

/**
 * A send pressed here on its way. `steps`: what each of its two asks does, with why the account's
 * own window asks for it; `why`: the same for a send that asks once (ui/WindowWhy.tsx).
 */
function Sent({ kept, action, label, steps, why }: { kept: KeptSend; action: "fund" | "extend"; label: string; steps?: readonly { label: string; why: string }[]; why?: string }) {
  const { offline, stale } = useChainStatus();
  const wallet = useWallet();
  const tx = kept.tx.state;
  const asking = ownWindow(wallet) && tx.phase === "asking";
  if (tx.phase === "idle") return null;
  const reached = (tx.reached ?? "sent") as TxReached;
  // A send that asks twice says both things it does, by name, and which one it is at.
  const listed = steps && tx.of > 1 && !tx.atomic ? steps : undefined;
  return (
    // Over the page while a send pressed here is carried out, in the page once it has ended.
    <Carried busy={pressedNow(kept)} label={label} testId={TID.care.busy}>
      {listed ? (
        <StepList items={listed.map((step, i) => ({ key: String(i), label: step.label, why: step.why }))} at={tx.phase === "done" ? listed.length : tx.step} asking={asking} />
      ) : asking && why ? (
        <WindowWhy>{why}</WindowWhy>
      ) : null}
      {tx.phase === "checking" ? null : (
        <div data-testid={TID.care.txRail} data-action={action} data-value={reached} data-phase={tx.phase}>
          <TxRail reached={reached} local={!config.chain.hasL1} offline={(offline || stale) && tx.phase !== "done" && tx.phase !== "failed"} unseen={tx.unseen === true && tx.phase === "watching"} />
        </div>
      )}
    </Carried>
  );
}

/** A send from before a reload, or one whose answer is not known, being followed: said in words, button held. */
function InFlight({ kept, action }: { kept: KeptSend; action: "fund" | "extend" }) {
  if (kept.unknown) {
    return (
      <p className="ah-note m-0" role="status" data-testid={TID.care.unknown} data-value={action}>
        {t("common.send.unknown")}
      </p>
    );
  }
  const following = kept.resumed && (kept.holding || (kept.tx.state.phase !== "done" && kept.tx.state.phase !== "failed" && kept.tx.state.phase !== "idle"));
  if (!following) return null;
  return (
    <p className="ah-note m-0" role="status" data-testid={TID.care.inFlight} data-value={action}>
      {t("common.send.inFlight")}
    </p>
  );
}

function WithoutUs({ calls }: { calls: Call[] }) {
  return (
    <Proof>
      <div data-testid={TID.kit.withoutUs}>
        <Disclose label={t("common.footer.withoutUs")}>
          <span className="ah-label">{t("care.lens.callsLead")}</span>
          {/* A track that may shrink, so a long line never pushes a phone's page sideways. */}
          <div className="grid w-full grid-cols-[minmax(0,1fr)] gap-2">
            {calls.map((call, index) => (
              <CopyRow key={index} value={castLine(call, { rpc: RPC })} display={castLine(call, { rpc: "$RPC" })} />
            ))}
          </div>
        </Disclose>
      </div>
    </Proof>
  );
}

function Band({ what, code }: { what: string; code?: string }) {
  return (
    <div data-testid={TID.care.error} data-value={code ?? ""}>
      <ErrorBand what={what} {...(code ? { code } : {})} />
    </div>
  );
}

function Section({ title, lead, children }: { title: string; lead: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3 border-t-[length:var(--bw-hair)] border-[var(--ink-a12)] pt-5">
      <h2 className="m-0 text-[length:var(--fs-title-m-sm)] font-extrabold leading-[1.06] tracking-[-0.03em]">{title}</h2>
      <p className="ah-label m-0">{lead}</p>
      {children}
    </section>
  );
}

function Title({ id, mine }: { id: bigint; mine: boolean }) {
  return (
    <div className="flex flex-col gap-2">
      <span className="ah-meta">
        ✋ {t(mine ? "care.kicker.calm" : "care.kicker.other")}
        {/* The lens adds the Hand's number beside the same words. */}
        <Proof>
          {" "}
          <span className="ah-meta--exact">{id.toString()}</span>
        </Proof>
      </span>
      <h1 className="m-0 text-[length:var(--fs-title-m)] font-extrabold leading-[1.06] tracking-[-0.03em] md:text-[length:var(--fs-title)]">{t("care.title")}</h1>
    </div>
  );
}

function Frame({ children }: { children: ReactNode }) {
  return (
    <section className="mx-auto flex w-full max-w-[720px] flex-col gap-6 px-6 py-10 md:px-10" data-screen="care">
      {children}
    </section>
  );
}
