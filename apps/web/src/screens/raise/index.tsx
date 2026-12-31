import { approveCall, raiseCall, readLimits, type Call } from "@ahand/sdk";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { erc20Abi, keccak256, stringToBytes, type Address } from "viem";

import { config, PREVIEWS, TESTNET } from "../../config";
import { kindsOf } from "../../lists";
import { tally } from "../../count";
import { navigate, placeNow, usePlace } from "../../router";
import { cameBack, keepInTab, keptInTab } from "../../tab-kept";
import { clientOf, useChainStatus, useCost, useNow } from "../../chain";
import { t, useLang, type Lang } from "../../i18n";
import { chainName } from "../../i18n/common/chain";
import { latestKeys } from "../../store/copies";
import { answered } from "../../store/answered";
import { all, type Mode } from "../../store/db";
import { TID } from "../../testids";
import { Busy, ChipRow, CostLine, costMoney, ethText, StepList, TermPick, HandCard, Disclose, ErrorBand, MoneyInput, Proof, QuietButton, SwipeButton, stepOf, TxRail, count, day, money, percent, useLens, type MoneyReading, type TxReached, useSideSwipe, Title, ActButton, Loading } from "../../ui";
import { Go, Section, Sectioned, SectionedScreen, WaitNote } from "../../ui/Sectioned";
import { ConnectSheet, connectedWallet, freeAccount, freeAtPress, ownWindow, useFree, useKeysSigner, useSend, useWallet } from "../../wallet";
import { useNameOf } from "../hand/useHeld";
import { exactMoney } from "./exact";
import { minClaimLine } from "./min-claim";
import { dropKeptRaise, keepRaise, onKeptRaise, takeKeptRaise, type RaiseForm } from "./kept";
import {
  droppedSeen,
  lastDropped,
  onItsWay,
  problemOfWeight,
  raise,
  rebuild,
  resumeRaise,
  stoppedWaiting,
  stopWaiting,
  unfinished,
  type Draft,
  type Outcome,
  type Problem,
  type RaiseContext,
  type RaiseRecord,
  type Step,
  type Up,
} from "./flow";
import { daysForDate, expiryFor, fieldDate, MAX_BEFORE_HASH, MAX_DETAILS, MAX_TITLE, shakesAt, previewDayApart, weigh } from "./link";
import { MODE_WORD, Poster, Unfurl, Visibility } from "./parts";
import { Share } from "./share";
import { Faucets, OnExplorer } from "../../shell/OnExplorer";
import { handPath, LINK_OPTIONS } from "../../chain/paths";

/**
 * /raise: one screen from a thought to a link. The compose surface, then the swipe,
 * whose flow lives in flow.ts; then the share step. A raise found pending after a reload is followed
 * by its stored hash, or settled by its nonce and its own `Raised` log, and never sent again; the
 * pending phase always offers "Stop waiting", which only stops the screen from waiting. Every "now"
 * here is the network's (useNow).
 */

const REWARDS = ["5", "20", "50"] as const;
/** The ready terms; any other date, up to Core's cap, is picked in the system's own date field. */
const DAYS: readonly number[] = [7, 30, 90];
const DAY_SECONDS = 86_400;
const MIN_CLAIMS = [5000, 7000, 9000, 10000] as const;
const ROOMS = [200, 250, 300] as const;
const NUDGE_DAYS = 60;
/**
 * The title field's hard stop: a whole title, a line break and a whole details text, so text of
 * several lines can be put into it whole and parted (parts.tsx, Poster). The caps themselves are
 * counted per part (link.ts `weigh`); this only keeps a runaway paste out of the page. A public
 * Hand is held to the address limit besides, shown live.
 */
const POSTER_STOP = MAX_TITLE + 1 + MAX_DETAILS;
/** A stand-in root key and description hash, only to price and try the call before the real ones exist. */
const PREVIEW_ROOT: Address = "0x000000000000000000000000000000000000dEaD";
const PREVIEW_HASH = keccak256(stringToBytes("aHand.raise.preview"));

const CORE: Address = config.cores.canonical ?? config.cores.trusted[0]!.core;
const TOKEN = config.tokens.find((token) => token.kind === "usdc") ?? config.tokens.find((token) => token.kind === "usd") ?? config.tokens[0]!;

type Phase =
  | { kind: "looking" }
  | { kind: "compose" }
  | { kind: "working"; step: Step | "connect"; of: number }
  /** `said`: what the wallet answered when its answer was lost, for the lens. */
  | { kind: "pending"; record: RaiseRecord; unknown?: boolean; said?: string }
  /** `back`: shown again on its history entry (Back from print or a reminder): the transaction is long done, so nothing is followed. */
  | { kind: "up"; up: Up; back?: boolean };

interface Facts {
  cap: number;
  decimals: number;
}

/** A Hand's own page among the raised ones. */
const pageOf = (handId: bigint) => `/my/raised${handPath({ chainId: config.chain.id, handId })}`;

/** Whether this device keeps no Hand for the page `to`, and a raise still on its way that may be it. */
async function unnumbered(to: string): Promise<boolean> {
  const records = (await answered(all("hands"))) ?? [];
  return !records.some((record) => record.handId !== undefined && pageOf(BigInt(record.handId)) === to) && records.some((record) => onItsWay(record) && record.chainId === config.chain.id);
}

/** MAX_EXPIRY_PERIOD from Core and the decimals from the token itself, read once. */
function useFacts(): { facts?: Facts; failed: boolean } {
  const [state, setState] = useState<{ facts?: Facts; failed: boolean }>({ failed: false });
  useEffect(() => {
    let live = true;
    const client = clientOf(config.chain.id);
    Promise.all([readLimits(client, CORE), client.readContract({ address: TOKEN.address, abi: erc20Abi, functionName: "decimals" })]).then(
      ([limits, decimals]) => live && setState({ facts: { cap: limits.maxExpiryPeriod, decimals }, failed: false }),
      () => live && setState({ failed: true }),
    );
    return () => {
      live = false;
    };
  }, []);
  return state;
}

/**
 * The Hand's title and details from what the two parts of the field hold. The title part holds
 * one line (the field parts anything longer as it is typed); a form kept by an older build may
 * still carry lines in it, and they are details too.
 */
function splitPoster(poster: string, details: string): { title: string; content: string } {
  const [first = "", ...rest] = poster.split(/\r?\n/);
  const content = [rest.join("\n").trim(), details.trim()].filter(Boolean).join("\n\n");
  return { title: first.trim(), content };
}

/**
 * The reward a new form starts with: the smallest chip on every public network. On a test network the
 * faucets hand out a few dollars at a time, and on a real one the contract is unaudited. A local stand
 * keeps $20, which its tests count on.
 */
const FIRST_REWARD = config.chain.local ? "20" : "5";

export default function RaiseScreen() {
  const lang = useLang();
  const lens = useLens();
  const now = useNow();
  const wallet = useWallet();
  // A press may log a person in on its way: what the account can do is read when it is needed, not when the button was pressed.
  const walletNow = useRef(wallet);
  walletNow.current = wallet;
  const tx = useSend();
  const signer = useKeysSigner();
  // How many times this press has asked for the keys confirmation: the second is the check.
  const keysAsked = useRef(0);
  const [keysAgain, setKeysAgain] = useState(false);
  const { facts, failed } = useFacts();
  const chain = useChainStatus();
  const unreachable = chain.offline || chain.stale;

  const [poster, setPoster] = useState("");
  const [details, setDetails] = useState("");
  const [rewardKey, setRewardKey] = useState<string>(FIRST_REWARD);
  const [custom, setCustom] = useState<MoneyReading>({ status: "empty" });
  const customBox = useRef<HTMLDivElement>(null);
  // Which of the two looks the preview shows: the message in a chat, or the page it opens.
  const [look, setLook] = useState<"chat" | "page">("chat");
  // A swipe to the side switches the look too: left for the page, right back to the chat.
  const lookSwipe = useSideSwipe((to) => setLook(to === "next" ? "page" : "chat"));
  const [days, setDays] = useState<number>(config.defaults.expiryDays || 7);
  const [mode, setMode] = useState<Mode>("unlisted");
  // The preview names the raiser as the receiver's card will; asked for only where it is looked at, or goes with a public Hand.
  const myName = useNameOf(look === "page" || mode === "public" ? wallet.address : undefined, mode !== "hidden");
  const [minClaimBps, setMinClaimBps] = useState<number>(config.defaults.minClaimBps);
  const [payoutGasK, setPayoutGasK] = useState<number>(config.defaults.payoutGasK || 250);

  const [phase, setPhase] = useState<Phase>({ kind: "looking" });
  const [problem, setProblem] = useState<Problem | undefined>();
  /** No words, and every choice back at the one a first visit gets. */
  const emptied = () => {
    wordsGone.current = false;
    begun.current = false;
    setPoster("");
    setDetails("");
    setRewardKey(FIRST_REWARD);
    setCustom({ status: "empty" });
    setDays(config.defaults.expiryDays || 7);
    setMode("unlisted");
    setMinClaimBps(config.defaults.minClaimBps);
    setPayoutGasK(config.defaults.payoutGasK || 250);
    setLook("chat");
  };
  // A new hand starts from nothing. What was chosen for the last hand was chosen for that hand.
  const startAnew = () => {
    emptied();
    setProblem(undefined);
    // …unless this tab kept a form typed for a new hand while another stood on the screen.
    restore();
  };
  const [connectAsk, setConnectAsk] = useState<{ answer: (address: Address | undefined) => void } | undefined>();
  const [showing, setShowing] = useState(false);
  /** The raise itself has left (its hash is on the device): the TxRail shows from "Sent" on. */
  const [raiseSent, setRaiseSent] = useState(false);
  const busy = useRef(false);

  // The form as it was typed in this tab (kept.ts): back after a reload, a social login (Privy's
  // Google, Apple or X load /raise afresh) or another screen. Taken out as the screen opens, at
  // once, so the second mount React may make finds nothing to take twice. An entry that holds a
  // hand that is up shows that hand: the form is left kept for the next new one (`startAnew`).
  /** This hand's first word was counted (count.ts): typing it again after a reload is no second beginning. */
  const begun = useRef(false);
  /** The account whose words these are has gone while its raise was under way (kept.ts): the raise says what it raises until it ends. */
  const wordsGone = useRef(false);
  /** The form as it stood when the screen stopped waiting for its raise: that raise may still land, so it is not kept again until it is changed. */
  const unkept = useRef<string | undefined>(undefined);
  function restore() {
    const form = takeKeptRaise();
    if (!form) return;
    begun.current = true;
    const kept = splitPoster(form.poster, form.details);
    setPoster(kept.title);
    setDetails(kept.content);
    setRewardKey(form.rewardKey);
    if (form.custom !== undefined) setCustom({ status: "ok", amount: BigInt(form.custom) });
    setDays(form.days);
    setMode(form.mode);
    setMinClaimBps(form.minClaimBps);
    setPayoutGasK(form.payoutGasK);
  }
  useEffect(() => {
    if (keptInTab<Up>(placeNow().state?.kept)) return;
    restore();
    // Taken once, as the screen opens.
  }, []);
  // A log out, or another account in: the words go from the screen as they went from the tab. A raise
  // that has left is not the form's: it goes on, and only what is typed is emptied, once it has ended.
  const phaseNow = useRef(phase.kind);
  phaseNow.current = phase.kind;
  useEffect(
    () =>
      onKeptRaise((what) => {
        const form = phaseNow.current === "looking" || phaseNow.current === "compose";
        if (what === "back") return form && !busy.current ? restore() : undefined;
        if (busy.current) return void (wordsGone.current = true);
        emptied();
        if (form) setProblem(undefined);
      }),
    [],
  );
  // Written while the screen shows the form; emptied, removed. The swipe removes it as it leaves the form.
  const keptCustom = rewardKey === "custom" && custom.status === "ok" ? custom.amount.toString() : undefined;
  const formNow: RaiseForm = { poster, details, rewardKey, ...(keptCustom !== undefined ? { custom: keptCustom } : {}), days, mode, minClaimBps, payoutGasK };
  useEffect(() => {
    if (phase.kind !== "compose") return;
    const form = JSON.stringify(formNow);
    if (unkept.current === form) return;
    unkept.current = undefined;
    keepRaise(formNow);
  }, [phase.kind, poster, details, rewardKey, keptCustom, days, mode, minClaimBps, payoutGasK]);

  const ctx = useMemo<RaiseContext>(
    () => ({
      client: clientOf(config.chain.id),
      chainId: config.chain.id,
      core: CORE,
      token: TOKEN.address,
      maxExpiryPeriod: facts?.cap ?? 0,
      site: config.site,
      options: LINK_OPTIONS,
      lists: kindsOf(config.lists),
    }),
    [facts?.cap],
  );

  const { title, content } = splitPoster(poster, details);
  const weighed = useMemo(
    () => weigh({ title, content, mode }, { site: ctx.site, chainId: ctx.chainId, core: ctx.core, options: ctx.options }),
    [title, content, mode, ctx],
  );
  const tooLong = problemOfWeight(weighed);
  const decimals = facts?.decimals ?? TOKEN.decimals;
  const reward: bigint | undefined =
    rewardKey === "custom" ? (custom.status === "ok" ? custom.amount : undefined) : BigInt(rewardKey) * 10n ** BigInt(decimals);
  const expiry = now && facts ? expiryFor(now.timestamp, days, facts.cap) : undefined;

  /* ── after a reload: a raise still on its way, or up and not yet saved ── */
  const live = useRef(true);
  const looking = useRef(false);
  const lookedWith = useRef<Address | undefined>(undefined);

  /**
   * Follows a raise this device kept until it lands or is dropped: by its stored hash, by its nonce
   * and its own `Raised` log, or by asking the connected account for the batch that carries it.
   * Nothing is sent. One look at a time; `unknown` says the wallet's answer was lost.
   */
  const settle = async (record: RaiseRecord, unknown: boolean, account: Address | undefined = wallet.address, said?: string) => {
    if (looking.current) return;
    looking.current = true;
    lookedWith.current = account;
    setProblem(undefined);
    setPhase({ kind: "pending", record, unknown, ...(said ? { said } : {}) });
    const lost: Outcome = { ok: false, problem: { id: "raise.error.lostSight", pending: true } };
    const outcome = await resumeRaise(record, ctx, (intent, options) => tx.resume(intent, options), account).catch(() => lost);
    looking.current = false;
    // A look that "Stop waiting" cut short has nothing to say: the form stays.
    if (!live.current || (!outcome.ok && outcome.problem.pending && stoppedWaiting(record))) return;
    // The raiser has raised again since: what became of the later raise is what the screen shows.
    // This one is done with, though a device that takes no writes still holds it as on its way.
    if (!outcome.ok && outcome.past) {
      stopWaiting(record);
      return followUnfinished();
    }
    // That raise can land no more, so the form it was let go of with is kept again.
    if (!outcome.ok && (outcome.problem.id === "raise.error.dropped" || outcome.problem.id === "raise.error.reverted")) unkept.current = undefined;
    finish(outcome);
  };

  /** The raise this device left unfinished, followed; with none, the form. */
  const followUnfinished = async (): Promise<void> => {
    try {
      const record = await unfinished(ctx);
      if (!live.current) return;
      if (!record) {
        // A raise found dropped (here or on /my) is said once more, until the next raise.
        const dropped = await lastDropped(ctx).catch(() => undefined);
        if (live.current && dropped) setProblem({ id: "raise.error.dropped" });
        return setPhase({ kind: "compose" });
      }
      await settle(record, record.status === "asked");
    } catch {
      if (live.current) setPhase({ kind: "compose" });
    }
  };

  const finish = (outcome: Outcome) => {
    if (outcome.ok) {
      setPhase({ kind: "up", up: outcome.up });
      setProblem(undefined);
      return;
    }
    setProblem(outcome.problem);
    if (outcome.record && outcome.problem.pending) {
      const record = outcome.record;
      // Still on its way, or not known: hold the swipe and keep checking, never send again.
      setPhase((before) => (before.kind === "pending" && before.record.intent === record.intent ? before : { kind: "pending", record, unknown: outcome.problem.id === "raise.error.unknown" }));
      // Its wallet may never have answered: then nobody knows that it is on its way.
      if (outcome.found) void settle(record, record.status === "asked", walletNow.current.address);
      else if (outcome.problem.id === "raise.error.unknown") void settle(record, true, wallet.address, outcome.problem.code);
      return;
    }
    setPhase((before) => (before.kind === "pending" && outcome.problem.pending ? before : { kind: "compose" }));
  };

  // The hand that is up belongs to its history entry, not only to this screen's state: going to
  // print or to the reminder and coming Back must find it again, not an empty form (tab-kept.ts).
  const place = usePlace();
  const keptId = place.state?.kept;
  const upKey = useRef<string | undefined>(undefined);
  // A hand is put on an entry once, the one it went up on: it never follows the person to another.
  const placed = useRef(new WeakSet<Up>());
  useEffect(() => {
    if (phase.kind !== "up" || phase.up.locked || placed.current.has(phase.up)) return;
    placed.current.add(phase.up);
    const id = keepInTab(phase.up);
    upKey.current = id;
    navigate("/raise", { replace: true, state: { kept: id, to: pageOf(phase.up.raised.hand.handId) } });
    // Runs when a hand goes up, or when the entry it stands on changes.
  }, [phase, keptId]);
  useEffect(() => {
    if (keptId === undefined) {
      // An entry with no hand of its own (a new raise asked for, or Forward past one): the form.
      if (upKey.current !== undefined && phase.kind === "up") {
        upKey.current = undefined;
        tx.reset();
        startAnew();
        setPhase({ kind: "compose" });
      }
      return;
    }
    const up = keptInTab<Up>(keptId);
    if (up) {
      upKey.current = keptId;
      placed.current.add(up);
      if (!(phase.kind === "up" && phase.up === up)) {
        setProblem(undefined);
        setPhase({ kind: "up", up, back: true });
      }
    } else if (place.state?.to && cameBack()) {
      // The tab was reloaded: its memory is gone, and the hand is found on its own page. A device whose
      // store took no writes as it went up does not know the hand's number yet, and that page would
      // call it raised elsewhere: such a raise is followed here, to the same hand.
      const { to } = place.state;
      void unnumbered(to).then((follows) => {
        if (live.current && !follows && placeNow().state?.kept === keptId) navigate(to, { replace: true });
      });
    } else {
      // The screen was asked for anew at an address whose entry an older visit had marked: the form.
      navigate("/raise", { replace: true });
    }
    // Runs when the entry changes (Back, Forward), never on a change of phase.
  }, [keptId]);

  useEffect(() => {
    live.current = true;
    // An entry that holds its hand shows it: nothing unfinished is looked for over it.
    if (keptInTab<Up>(placeNow().state?.kept)) return;
    void followUnfinished();
    return () => {
      live.current = false;
    };
    // Looked for once, when the screen opens.
  }, []);

  // A batch is found through the account that sent it: once one is connected, look again.
  useEffect(() => {
    if (phase.kind !== "pending" || !problem?.connect || !wallet.address || lookedWith.current === wallet.address) return;
    void settle(phase.record, phase.unknown === true, wallet.address, phase.said);
    // `settle` is a new closure every render; it runs once per account connected while pending.
  }, [wallet.address, phase, problem]);

  // Too little money for one reward says nothing about another: the reason goes with the amount it named.
  useEffect(() => setProblem((before) => (before?.id === "raise.error.short" || before?.id === "raise.error.shortUsdc" || before?.id === "raise.error.shortUsdcSome" || before?.id === "common.error.shortGas" ? undefined : before)), [reward]);

  /** "Stop waiting": the screen stops following; nothing is sent or cancelled, and the form comes back. */
  const giveUpWaiting = (record: RaiseRecord) => {
    unkept.current = JSON.stringify(formNow);
    stopWaiting(record);
    tx.reset();
    setProblem(undefined);
    setRaiseSent(false);
    setPhase({ kind: "compose" });
  };

  /* ── the ports flow.ts asks through ── */
  const ensureWallet = async (): Promise<Address | undefined> => {
    if (wallet.status === "connected" && wallet.address) return wallet.address;
    setPhase({ kind: "working", step: "connect", of: 1 });
    return new Promise<Address | undefined>((answer) => setConnectAsk({ answer }));
  };

  const swipe = async () => {
    if (busy.current || reward === undefined || !facts || !title || tooLong) return;
    busy.current = true;
    setProblem(undefined);
    setRaiseSent(false);
    void droppedSeen(ctx).catch(() => undefined);
    try {
      const raiser = await ensureWallet();
      // Another account than the one that typed it came in on the way: these words are not theirs to raise.
      if (!raiser || wordsGone.current) {
        setPhase({ kind: "compose" });
        return;
      }
      setPhase({ kind: "working", step: "keys", of: 1 });
      keysAsked.current = 0;
      setKeysAgain(false);
      const draft: Draft = { title, content, reward, days, mode, minClaimBps, payoutGasK };
      const paid = await freeAtPress("raise", free, reward === 0n);
      if (paid === "not-free") {
        // The line under the button said it is free, and it is not any more: said first, never charged by this press.
        setPhase({ kind: "compose" });
        setProblem({ id: "common.error.notFree" });
        return;
      }
      // The form leaves the tab before the Hand can go up: a raised Hand never comes back to be raised
      // again. A raise that fails brings the form back, and the screen writes it again.
      dropKeptRaise();
      const outcome = await raise(draft, { ...ctx, maxExpiryPeriod: facts.cap }, {
        raiser,
        account: async () => (await connectedWallet())?.account.address,
        signKeys: {
          ...signer.sign,
          text: (text) => {
            keysAsked.current += 1;
            setKeysAgain(keysAsked.current > 1);
            return signer.sign.text(text);
          },
        },
        latestKeys,
        send: (calls, options) => tx.send(calls, { ...options, ...(paid ? { free: "raise" as const } : {}) }),
        free: paid,
        onStep: (step, of) => setPhase({ kind: "working", step, of }),
        ...(walletNow.current.usdcGas ? { usdcGas: priced.status === "ok" && priced.usdc ? { gasUsdc: priced.usdc.amount } : {} } : {}),
        onSent: () => setRaiseSent(true),
      });
      finish(outcome);
    } finally {
      busy.current = false;
      if (wordsGone.current) emptied();
    }
  };

  const showLink = async (up: Up) => {
    setShowing(true);
    setProblem(undefined);
    // The locked copy opens with nobody in.
    const raiser = up.locked ? up.raised.hand.raiser : await ensureWallet();
    if (!raiser) {
      setShowing(false);
      setPhase({ kind: "up", up });
      return;
    }
    setPhase({ kind: "up", up });
    const failed: Outcome = { ok: false, problem: { id: "my.other.failed" } };
    const outcome = await rebuild(up, ctx, { raiser, signKeys: signer.sign, onStep: () => undefined }).catch(() => failed);
    setShowing(false);
    if (outcome.ok && outcome.up.written) setPhase({ kind: "up", up: outcome.up });
    else setProblem((outcome.ok ? failed : outcome).problem);
  };

  /* ── what the swipe would send, tried and priced before anything is sent ── */
  const priced = usePriced(reward, expiry, minClaimBps, payoutGasK, wallet.address);
  const free = useFree(reward === 0n && freeAccount(wallet), "raise");

  const reached: TxReached = (tx.state.reached ?? "sent") as TxReached;
  const sentence = (p: Problem) =>
    t(p.id, {
      network: chainName(config.chain),
      ...(p.values ?? {}),
      ...(p.amount !== undefined ? { amount: money(p.amount, decimals, lang) } : {}),
      ...(p.gas !== undefined ? { extra: costMoney(p.gas, decimals, lang) } : {}),
      ...(p.eth !== undefined ? { extra: ethText(p.eth, lang) } : {}),
    });

  /* ── the share step ── */
  if (phase.kind === "up") {
    return (
      <Frame>
        <Share
          up={phase.up}
          {...(phase.back ? {} : { reached: tx.state.reached ? reached : ("in-block" as const) })}
          local={!config.chain.hasL1}
          chainId={config.chain.id}
          {...(tx.state.hash ? { txHash: tx.state.hash } : phase.up.record.txHash ? { txHash: phase.up.record.txHash } : {})}
          {...(tx.state.result?.ok ? { blockNumber: tx.state.result.receipt.blockNumber } : {})}
          {...(!phase.up.written ? { onShow: () => void showLink(phase.up), showing, ...(problem ? { why: <Band problem={problem} sentence={sentence(problem)} /> } : {}) } : {})}
          onAgain={() => {
            // A new entry for the new raise: Back from it returns to this hand, not to nothing.
            navigate("/raise");
            tx.reset();
            startAnew();
            setPhase({ kind: "compose" });
          }}
          message={(address) => (
            <Unfurl
              mode={phase.up.record.mode}
              address={address}
              host={config.site.replace(/^https?:\/\//, "")}
              title={phase.up.record.title}
              content={phase.up.record.content ?? ""}
              reward={phase.up.raised.reward}
              decimals={decimals}
              token={TOKEN}
              expiry={phase.up.raised.expiry}
            />
          )}
        />
        {problem && phase.up.written ? <Band problem={problem} sentence={sentence(problem)} /> : null}
        {connectAsk ? <Connect ask={connectAsk} onDone={() => setConnectAsk(undefined)} /> : null}
      </Frame>
    );
  }

  if (phase.kind === "pending") {
    const { record, unknown, said } = phase;
    return (
      <Frame>
        <section
          className="flex flex-col gap-4"
          data-testid={TID.raise.pending}
          data-hash={record.txHash}
          data-batch={record.batchId}
          data-status={record.status}
          data-unknown={unknown ? "true" : "false"}
        >
          <Title>{t(unknown ? "raise.pending.unknown" : "raise.pending")}</Title>
          {unknown ? (
            <p className="m-0 text-[length:var(--fs-body-lg)] font-bold leading-snug" role="status" data-testid={TID.raise.unknown}>
              {t("raise.error.unknown")}
              {said ? (
                <Proof>
                  <span className="ah-meta ah-meta--exact block">{said}</span>
                </Proof>
              ) : null}
            </p>
          ) : null}
          <div data-testid={TID.raise.txRail} data-value={reached} data-offline={unreachable ? "true" : "false"}>
            <TxRail reached={reached} local={!config.chain.hasL1} offline={unreachable} unseen={tx.state.unseen === true && tx.state.phase === "watching"} />
          </div>
          {unreachable ? (
            <p className="ah-label m-0" data-testid={TID.raise.offline}>
              {t("raise.pending.offline")}
            </p>
          ) : null}
          <p className="ah-label m-0">{t("raise.pending.note")}</p>
          {record.txHash ? (
            <Proof>
              <span className="ah-meta ah-meta--exact break-all">tx {record.txHash}</span>
              <OnExplorer tx={record.txHash} />
            </Proof>
          ) : record.batchId ? (
            <>
              <p className="ah-label m-0">{t("raise.pending.batch")}</p>
              <Proof>
                <span className="ah-meta ah-meta--exact break-all">batch {record.batchId}</span>
              </Proof>
            </>
          ) : null}
          {problem && problem.id !== "raise.error.unknown" ? (
            <Band
              problem={problem}
              sentence={sentence(problem)}
              {...(problem.connect
                ? {
                    action: (
                      <QuietButton compact data-testid={TID.raise.pendingConnect} onClick={() => setConnectAsk({ answer: () => undefined })}>
                        {t("raise.steps.logIn")}
                      </QuietButton>
                    ),
                  }
                : {})}
            />
          ) : null}
          {/* Leaving the wait (to raise another hand meanwhile) sends nothing and cancels nothing. */}
          <div className="flex flex-col items-start gap-2">
            {problem?.pending ? <p className="ah-label m-0">{t("raise.pending.aside")}</p> : null}
            <QuietButton compact className="self-start" data-testid={TID.raise.stopWaiting} onClick={() => giveUpWaiting(record)}>
              {t("common.send.stopWaiting")}
            </QuietButton>
            <p className="ah-label ah-label--dim m-0">{t("common.send.stopWaitingNote")}</p>
          </div>
        </section>
        {connectAsk ? <Connect ask={connectAsk} onDone={() => setConnectAsk(undefined)} /> : null}
      </Frame>
    );
  }

  const working = phase.kind === "working";
  const noTitle = title === "";
  // What the action still waits for, said over it: one reason at a time.
  const waitingFor = noTitle ? t("raise.swipe.needTitle") : tooLong ? sentence(tooLong) : !now ? t("raise.swipe.noClock") : undefined;
  // One meter for one limit: a public Hand's address before `#`, as weigh() counts it against MAX_BEFORE_HASH.
  const addressOver = weighed.over === "address";
  const canSwipe = phase.kind === "compose" && !noTitle && !tooLong && reward !== undefined && expiry !== undefined && !failed;
  const titleOver = weighed.over === "title";
  const detailsOver = weighed.over === "details";
  const untilDate = expiry !== undefined ? day(expiry, lang) : undefined;
  // The link's preview writes the expiry's day in UTC; where the reader's day is another, the
  // date's own section says which day the preview will show. A hidden Hand's preview has no date.
  const previewDay = PREVIEWS && mode !== "hidden" && expiry !== undefined ? previewDayApart(expiry, lang) : undefined;

  // Why it did not go, or cannot: one reason at a time, over the action (ui/Sectioned.tsx `Go`).
  const why = problem ? (
    <>
      <Band problem={problem} sentence={sentence(problem)} />
      {problem.id === "raise.error.short" || problem.id === "raise.error.noEth" || problem.id === "raise.error.shortUsdc" || problem.id === "raise.error.shortUsdcSome" || problem.id === "common.error.shortGas" || problem.id === "common.error.shortEth" ? <Faucets /> : null}
    </>
  ) : failed ? (
    <ErrorBand what={t("raise.error.facts")} />
  ) : priced.status === "refused" && !working ? (
    <ErrorBand what={t(`core.${priced.refusal.name}`)} code={priced.refusal.name} />
  ) : undefined;

  // What stands beside the sections from 1100 px and follows them on a narrower screen: the
  // example, then the swipe with what it is doing above it and what it will cost under it.
  const side = (
    <>
      {/* 5. Preview */}
      {/* The two things a person meets, in the order they meet them: the link as a message in a
          chat, then the page it opens. One is shown at a time, the chat first, and each follows
          every choice above as it is made. */}
      <Section id="raise-preview" label={t("raise.preview.label")} beside>
        <ChipRow
          quiet
          label={t("raise.preview.label")}
          options={[
            { key: "chat", label: t("raise.preview.chat") },
            { key: "page", label: t("raise.preview.page") },
          ]}
          selectedKey={look}
          onSelect={(key) => setLook(key as "chat" | "page")}
        />
        <div className="flex flex-col gap-3" data-testid={TID.raise.looks} {...lookSwipe}>
        {look === "chat" ? (
          <Unfurl mode={mode} host={config.site.replace(/^https?:\/\//, "")} title={title} content={content} reward={reward} decimals={decimals} token={TOKEN} expiry={expiry} />
        ) : (
          <div className="ah-example" data-testid={TID.raise.preview} data-raiser={wallet.address ? "connected" : "none"}>
            {/* Before an account is connected the card's "Asked by" row says the address comes then. */}
            {expiry !== undefined && reward !== undefined ? (
              <HandCard
                state={now ? "open" : undefined}
                description={{ status: "attached", title: title || t("raise.who.untitled"), ...(content ? { content } : {}) }}
                reward={reward}
                decimals={decimals}
                expiry={expiry}
                claimBps={10_000}
                heading="h2"
                {...(now ? { block: { number: now.number, timestamp: now.timestamp } } : {})}
                {...(wallet.address ? { raiser: wallet.address } : {})}
                {...(myName ? { raiserName: myName } : {})}
              />
            ) : (
              <p className="ah-note m-0">{t("common.time.offline")}</p>
            )}
          </div>
        )}
        </div>
      </Section>

      {/* 6. The swipe: what it is doing, then the one action, then what it will cost. */}
      {/* While the raise is carried out the page is covered and its progress stands in the middle:
          nothing under it can be changed, and the steps are where the eye is. */}
      {working ? (
        <Busy
          at={`${phase.step} ${stepOf(tx.state)}`}
          asking={phase.step === "connect" || (ownWindow(wallet) && (signer.asking || tx.state.phase === "asking"))}
          label={t("raise.working")} testId={TID.raise.busy}>
          <Steps
            phase={phase}
            needsConnect={wallet.status !== "connected"}
            amount={reward !== undefined && reward > 0n ? exactMoney(reward, decimals, lang) : undefined}
            asking={ownWindow(wallet) && (signer.asking || tx.state.phase === "asking")}
            keysAgain={keysAgain}
          />
          {raiseSent ? (
            <div data-testid={TID.raise.txRail} data-value={reached} data-offline={unreachable ? "true" : "false"}>
              <TxRail reached={reached} local={!config.chain.hasL1} offline={unreachable} unseen={tx.state.unseen === true && tx.state.phase === "watching"} />
            </div>
          ) : unreachable ? (
            <p className="ah-note m-0" data-testid={TID.raise.offline}>
              {t("common.time.offline")}
            </p>
          ) : null}
        </Busy>
      ) : null}
      <Go said={why}>
        {/* What the action still waits for stands with it, in reach wherever the page is scrolled to. */}
        {waitingFor ? (
          <WaitNote id="raise-swipe-note" to={noTitle ? () => document.getElementById("raise-what") : undefined}>
            {waitingFor}
          </WaitNote>
        ) : null}
        {/* The confirmation of a decision made on the landing (docs/phone.md "Decide, then confirm"): it says
            what will happen, with no hand, and is held, since the reward put aside does not come back. */}
        <ActButton hold variant="amber" data-testid={TID.raise.swipe} disabled={!canSwipe} {...(waitingFor ? { "aria-describedby": "raise-swipe-note" } : {})} onClick={() => void swipe()}>
          {reward !== undefined && reward > 0n ? t("raise.swipe.amount", { amount: exactMoney(reward, decimals, lang) }) : t("raise.swipe")}
        </ActButton>
      </Go>
      <section className="flex flex-col gap-4">
        {waitingFor ? null : <p className="ah-label m-0">{t("raise.steps.tried")}</p>}
        {priced.status === "ok" ? (
          <div data-testid={TID.raise.cost}>
            <CostLine cost={priced.cost} prices={config.prices} gas={priced.gas} free={free} {...(priced.usdc ? { usdc: priced.usdc } : {})} />
          </div>
        ) : priced.status === "checking" ? (
          // It holds the line the cost will stand on: a page at its end is kept there, so a line that
          // came late, or went while the cost is read again, would carry the button from under a finger.
          <Loading>{t("common.cost.checking")}</Loading>
        ) : null}
      </section>
    </>
  );

  return (
    <SectionedScreen name="raise" gesture="raise">
      {/* The screen in sections (ui/Sectioned.tsx). The strip names them with what each is set to
          now and moves between them; on a phone the one action stays within reach under them, and
          from 1100 px the example and the action stand beside them. */}
      <Sectioned
        label={t("raise.nav.label")}
        testId={TID.raise.nav}
        sections={[
          { id: "raise-ask", label: t("raise.nav.ask") },
          { id: "raise-reward", label: t("raise.reward.label"), value: reward === undefined ? undefined : reward > 0n ? money(reward, decimals, lang) : t("raise.nav.none") },
          { id: "raise-expiry", label: t("raise.expiry.label"), value: untilDate },
          { id: "raise-who", label: t("raise.who.label"), value: t(MODE_WORD[mode]) },
          { id: "raise-preview", label: t("raise.nav.preview"), beside: true },
        ]}
        side={side}
        locked={working}
      >
        {/* 1. What are you looking for? */}
        {/* The question is this section's heading, set as every section's is: the loud thing here is
            what the raiser types. The raised hand stands on the action, not here a second time. */}
        <Section id="raise-ask" heading="h1" label={<label htmlFor="raise-what">{t("raise.what")}</label>}>
          {/* The title and the details under it are typed as one thing (parts.tsx, Poster). */}
          <Poster
            title={poster}
            details={details}
            onTitle={(text) => {
              if (text && !begun.current) tally("raise-begun");
              begun.current ||= text !== "";
              setPoster(text);
            }}
            onDetails={setDetails}
            titleMax={POSTER_STOP}
            detailsMax={MAX_DETAILS}
            titleOver={titleOver}
            detailsOver={detailsOver}
          />
          <p className="ah-label m-0 flex flex-wrap justify-between gap-x-4 gap-y-1">
            <span id="raise-what-hint">{t("raise.what.hint")}</span>
            {/* The calm view counts only near the limit; the lens always counts. */}
            <span id="raise-what-count" className="ah-meta" data-testid={TID.raise.titleCount} data-value={weighed.title} data-over={titleOver} hidden={!lens && weighed.title < MAX_TITLE * 0.8}>
              {t("raise.what.count", { n: weighed.title, max: MAX_TITLE })}
            </span>
          </p>
          {titleOver && tooLong ? <TooLong sentence={sentence(tooLong)} what="title" /> : null}
          <p className="ah-label m-0 flex justify-end" hidden={weighed.details === 0}>
            <span id="raise-details-count" className="ah-meta" data-testid={TID.raise.detailsCount} data-value={weighed.details} data-over={detailsOver} hidden={!lens && weighed.details < MAX_DETAILS * 0.8}>
              {t("raise.details.count", { n: weighed.details, max: MAX_DETAILS })}
            </span>
          </p>
          {detailsOver && tooLong ? <TooLong sentence={sentence(tooLong)} what="details" /> : null}
        </Section>

        {/* 2. Reward */}
        <Section id="raise-reward" label={t("raise.reward.label")}>
          <ChipRow
            label={t("raise.reward.label")}
            testId={TID.raise.rewardChip}
            selectedKey={rewardKey}
            // The field is drawn before the press ends, so the focus is given inside the press
            // itself: a phone opens its keyboard only for a focus the person's own press gave.
            onSelect={(key) => flushSync(() => setRewardKey(key))}
            onPress={(key) => {
              // "Your call" pressed is asking to type an amount; the arrow keys only choose it.
              if (key === "custom") customBox.current?.querySelector("input")?.focus();
            }}
            options={[...REWARDS.map((key) => ({ key, label: money(BigInt(key) * 10n ** BigInt(decimals), decimals, lang) })), { key: "custom", label: t("raise.reward.custom"), dashed: true }]}
          />
          {rewardKey === "custom" ? (
            <div ref={customBox} data-testid={TID.raise.rewardCustom}>
              <MoneyInput label={t("raise.reward.customLabel")} decimals={decimals} {...(custom.status === "ok" ? { initial: custom.amount } : {})} onReading={setCustom} />
            </div>
          ) : null}
          {reward === 0n ? (
            <p className="ah-note m-0" data-testid={TID.raise.noReward}>
              {t("raise.reward.none")}
            </p>
          ) : (
            <p className="ah-label m-0" data-testid={TID.raise.later}>
              {t("raise.reward.later")}
            </p>
          )}
          {/* What holds the money and what its issuer can do is for those who check: under the lens
              here. Where test money comes from is said when it runs short (below) and in the
              reader's own sheet. */}
          <Proof>
            {reward !== 0n && untilDate ? (
              <p className="ah-label m-0" data-testid={TID.raise.lockedLine}>
                {t("raise.reward.locked", { date: untilDate })}
              </p>
            ) : null}
            <p className="ah-label m-0" data-testid={TID.raise.issuerLine}>
              {TOKEN.kind === "usdc" ? (TESTNET ? t("raise.reward.issuerTest", { network: chainName(config.chain) }) : t("raise.reward.issuer")) : t("raise.reward.issuerStand")}
            </p>
          </Proof>
          <Disclose label={TOKEN.symbol}>
            <span className="ah-meta ah-meta--exact break-all">{t("raise.reward.lens.token", { address: TOKEN.address, decimals: String(decimals) })}</span>
          </Disclose>
            {/* How the reward may be split: a setting of the reward, so it stands with it, folded. */}
          <Disclose controls label={t("raise.fine.label")} summary={`${t("raise.fine.calm", { pct: percent(minClaimBps, lang) })}${lens ? ` · ${payoutGasK}` : ""}`} testId={TID.raise.fineTune}>
            <div className="flex flex-col gap-2" data-testid={TID.raise.minClaim} data-value={minClaimBps}>
              <span className="ah-field__label">{t("raise.fine.minClaim", { pct: percent(minClaimBps, lang) })}</span>
              <ChipRow
                label={t("raise.fine.minClaim", { pct: percent(minClaimBps, lang) })}
                testId={`${TID.raise.minClaim}-chip`}
                selectedKey={String(minClaimBps)}
                onSelect={(key) => setMinClaimBps(Number(key))}
                options={MIN_CLAIMS.map((bps) => ({ key: String(bps), label: percent(bps, lang) }))}
              />
              <MinClaimSays reward={reward} minClaimBps={minClaimBps} decimals={decimals} lang={lang} />
            </div>
            {/* The room for each payout is counted in units of work: the lens's, like Core's names below. */}
            <Proof>
            <div className="flex flex-col gap-2" data-testid={TID.raise.payoutRoom} data-value={payoutGasK}>
              <span className="ah-field__label">{t("raise.fine.room", { k: String(payoutGasK) })}</span>
              <ChipRow
                label={t("raise.fine.room", { k: String(payoutGasK) })}
                testId={`${TID.raise.payoutRoom}-chip`}
                selectedKey={String(payoutGasK)}
                onSelect={(key) => setPayoutGasK(Number(key))}
                options={ROOMS.map((k) => ({ key: String(k), label: String(k) }))}
              />
              <span className="ah-label">{t("raise.fine.roomWhy", { passes: String(shakesAt(250)), more: String(shakesAt(200)) })}</span>
              {payoutGasK !== 250 ? <span className="ah-label">{t("raise.fine.roomNow", { k: String(payoutGasK), passes: String(shakesAt(payoutGasK)) })}</span> : null}
            </div>
            <span className="ah-meta ah-meta--exact">{t("raise.fine.lens.terms", { bps: String(minClaimBps), k: String(payoutGasK) })}</span>
            </Proof>
          </Disclose>
        </Section>

        {/* 3. How many days it stays open: a ready number, or any date in the system's own date field.
            The field always shows the date the days come to, so the date is said once, in it. */}
        <Section id="raise-expiry" label={t("raise.expiry.for")}>
          <TermPick
            label={t("raise.expiry.for")}
            chips={DAYS.map((n) => ({ key: String(n), label: count(n) }))}
            selected={DAYS.includes(days) ? String(days) : undefined}
            onSelect={(key) => setDays(Number(key))}
            // The date the days come to, said in the row; it opens the calendar for any other date.
            date={
              now && facts && untilDate
                ? {
                    value: fieldDate(expiry ?? now.timestamp + days * DAY_SECONDS),
                    text: untilDate,
                    min: fieldDate(now.timestamp + DAY_SECONDS),
                    max: fieldDate(now.timestamp + facts.cap - 600),
                    chosen: !DAYS.includes(days),
                  }
                : undefined
            }
            onPick={(date) => {
              if (now && facts) setDays(daysForDate(date, now.timestamp, facts.cap));
            }}
            lang={lang}
            calendarId="raise-expiry-days"
            testIds={{ chip: TID.raise.expiryChip, date: TID.raise.expiryDate, calendar: TID.raise.expiryCalendar }}
          />
          {expiry !== undefined && untilDate ? (
            <p className="ah-label m-0" data-expiry={expiry} data-testid={TID.raise.expiryLine}>
              {/* One line: who may send it back is said on a Hand whose time is up, that the date moves on /care when it nears (docs/phone.md). */}
              {t(reward !== undefined && reward > 0n ? "raise.expiry.until" : "raise.expiry.untilNone")}
            </p>
          ) : (
            <p className="ah-note m-0">{t("common.time.offline")}</p>
          )}
          {previewDay ? (
            <Proof>
              <p className="ah-label m-0" data-testid={TID.raise.expiryUtc}>
                {t("raise.expiry.utc", { date: previewDay })}
              </p>
            </Proof>
          ) : null}
          {days > NUDGE_DAYS ? (
            <p className="ah-label m-0" data-testid={TID.raise.nudge}>
              {t("raise.expiry.nudge")}
            </p>
          ) : null}
          {now && facts && expiry !== undefined ? (
            <Disclose label={t("raise.expiry.how")}>
              <span className="ah-meta ah-meta--exact">{t("common.lens.cap")}</span>
              <span className="ah-meta ah-meta--exact">{t("raise.expiry.lens.now", { block: now.number.toString(), timestamp: String(now.timestamp), cap: String(facts.cap) })}</span>
              <span className="ah-meta ah-meta--exact">{t("raise.expiry.lens.formula", { days: String(days), expiry: String(expiry) })}</span>
            </Disclose>
          ) : null}
        </Section>

        {/* 4. Who can see it */}
        <Section id="raise-who" label={t("raise.who.label")}>
          <Visibility mode={mode} onMode={setMode} />
          <p className="ah-label m-0">{t("raise.who.shared")}</p>
          <Disclose label={t("raise.who.halves")}>
            <span className="ah-label">{t("raise.who.halvesBody")}</span>
          </Disclose>
          {mode === "public" && title && (addressOver || lens) ? (
            <p className={addressOver ? "ah-alert m-0" : "ah-label m-0"} data-testid={TID.raise.size} data-value={weighed.beforeHash} data-over={addressOver ? "true" : "false"}>
              {t("raise.size", { bytes: count(weighed.beforeHash), max: count(MAX_BEFORE_HASH) })}
            </p>
          ) : null}
          {addressOver && tooLong ? <TooLong sentence={sentence(tooLong)} what="address" /> : null}
        </Section>
      </Sectioned>
      {connectAsk ? <Connect ask={connectAsk} onDone={() => setConnectAsk(undefined)} /> : null}
    </SectionedScreen>
  );
}

/** The calls the swipe would send now, as the connected account: tried and priced by useCost. */
/** The line under the helper's minimum: in money once a reward is chosen (min-claim.ts). */
function MinClaimSays({ reward, minClaimBps, decimals, lang }: { reward: bigint | undefined; minClaimBps: number; decimals: number; lang: Lang }) {
  const line = minClaimLine(reward, minClaimBps);
  const say = (amount: bigint) => exactMoney(amount, decimals, lang);
  return (
    <span className="ah-label" data-testid={TID.raise.minClaimLine} data-value={line.id}>
      {line.id === "raise.fine.minClaimWhy"
        ? t(line.id)
        : line.id === "raise.fine.minClaimAll"
          ? t(line.id, { helper: say(line.helper) })
          : t(line.id, { helper: say(line.helper), whole: say(line.helper + line.rest), rest: say(line.rest) })}
    </span>
  );
}

function usePriced(reward: bigint | undefined, expiry: number | undefined, minClaimBps: number, payoutGasK: number, from: Address | undefined) {
  const calls = useMemo<Call[] | undefined>(() => {
    if (reward === undefined || expiry === undefined || !from) return undefined;
    const list: Call[] = [];
    if (reward > 0n) list.push(approveCallOf(reward));
    list.push(raiseCallOf({ reward, expiry, minClaimBps, payoutGasK }));
    return list;
    // The expiry moves with every block; a minute's step is enough for a price.
  }, [reward, expiry === undefined ? undefined : Math.floor(expiry / 60), minClaimBps, payoutGasK, from]);
  return useCost(calls, from);
}

function approveCallOf(reward: bigint): Call {
  return approveCall(TOKEN.address, CORE, reward);
}

function raiseCallOf(terms: { reward: bigint; expiry: number; minClaimBps: number; payoutGasK: number }): Call {
  return raiseCall(CORE, { token: TOKEN.address, rootKey: PREVIEW_ROOT, dataHash: PREVIEW_HASH, ...terms });
}

/** The screen's box while it is not composing (the wait, the share step): one column. */
function Frame({ children }: { children: ReactNode }) {
  return (
    <section className="mx-auto w-full max-w-[720px] px-6 py-10 md:px-10" data-screen="raise">
      {children}
    </section>
  );
}

function Band({ problem, sentence, action }: { problem: Problem; sentence: string; action?: ReactNode }) {
  // The account a raise was sent from is what the person must connect, so it stands in both
  // views; any other code is the lens's (ErrorBand).
  const account = problem.id === "raise.error.otherAccount" ? problem.code : undefined;
  return (
    <div data-testid={TID.raise.error} data-value={problem.id} className="flex flex-col gap-2">
      <ErrorBand
        what={sentence}
        {...(problem.nothingSent ? { kept: t("common.error.nothingSent") } : {})}
        {...(problem.code && !account ? { code: problem.code } : {})}
        {...(action ? { action } : {})}
      />
      {account ? <p className="ah-meta ah-meta--exact m-0 break-all">{account}</p> : null}
    </div>
  );
}

/** Words that do not fit, said where they are typed; the swipe waits until they do. */
function TooLong({ sentence, what }: { sentence: string; what: "title" | "details" | "address" }) {
  return (
    <p className="ah-note m-0" role="status" data-testid={TID.raise.tooLong} data-value={what}>
      {sentence}
    </p>
  );
}

/**
 * What the raise does, step by step, each on its own line and in plain words: the way in when it
 * is needed, the link, the reward put aside when there is one, the hand going up. A step is done,
 * under way or still to come. What a step is called on the chain is proof: under the lens the same
 * lines carry the call's own name after their words.
 */
/** A step in words, the same in both views; the lens adds the call it ends in, in the contract's own name. */
function StepName({ say, call }: { say: string; call: string }) {
  return (
    <>
      {say}
      <Proof>
        {" "}
        <span className="ah-exact">{call}</span>
      </Proof>
    </>
  );
}

/**
 * The raise's steps. `asking`: the account's own window is open for the step now, and the line
 * under it says why (ui/WindowWhy.tsx); `keysAgain`: the keys confirmation is asked the second
 * time, the check that it comes back the same on this device (store/keys.ts).
 */
function Steps({
  phase,
  needsConnect,
  amount,
  asking,
  keysAgain,
}: {
  phase: Extract<Phase, { kind: "working" }>;
  needsConnect: boolean;
  amount: string | undefined;
  asking: boolean;
  keysAgain: boolean;
}) {
  const network = chainName(config.chain);
  const items: { key: Step | "connect"; label: ReactNode; why?: ReactNode }[] = [
    ...(needsConnect || phase.step === "connect" ? [{ key: "connect" as const, label: t("raise.steps.logIn") }] : []),
    { key: "keys", label: t("raise.steps.keys"), why: t(keysAgain ? "raise.why.keysAgain" : "raise.why.keys") },
    // With a reward there is a line for putting it aside: its own confirmation where the account
    // asks for one, and done together with the raise where it does not.
    ...(amount ? [{ key: "allow" as const, label: <StepName say={t("raise.steps.aside", { amount })} call="approve" />, why: t("raise.why.aside", { amount }) }] : []),
    { key: "raise", label: <StepName say={t("raise.steps.up")} call="raise" />, why: amount ? t("raise.why.up", { network, amount }) : t("raise.why.upFree", { network }) },
  ];
  const index = items.findIndex((item) => item.key === phase.step);
  return <StepList items={items} at={index} asking={asking} label={t("raise.steps.label")} data-testid={TID.raise.steps} data-step={phase.step} />;
}

function Connect({ ask, onDone }: { ask: { answer: (address: Address | undefined) => void }; onDone: () => void }) {
  const answered = useRef(false);
  const answer = (address: Address | undefined) => {
    if (answered.current) return;
    answered.current = true;
    onDone();
    ask.answer(address);
  };
  return <ConnectSheet onClose={() => answer(undefined)} onConnected={(address) => answer(address)} />;
}
