import { approveCall, checkQuote, raiseCall, readLimits, type Call } from "@ahand/sdk";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { erc20Abi, keccak256, stringToBytes, type Address } from "viem";

import { config, PREVIEWS, TESTNET } from "../../config";
import { navigate, placeNow, usePlace } from "../../router";
import { cameBack, keepInTab, keptInTab } from "../../tab-kept";
import { clientOf, useChainStatus, useCost, useNow } from "../../chain";
import { t, useLang, type Lang } from "../../i18n";
import { chainName } from "../../i18n/common/chain";
import type { Mode } from "../../store/db";
import { TID } from "../../testids";
import { Busy, ChipRow, CopyRow, CostLine, costMoney, ethText, StepList, TermPick, HandCard, Disclose, ErrorBand, MoneyInput, Proof, QuietButton, SwipeButton, TxRail, count, day, minute, money, percent, useLens, type MoneyReading, type TxReached, useSideSwipe } from "../../ui";
import { Go, Section, Sectioned, SectionedScreen } from "../../ui/Sectioned";
import { ConnectSheet, connectedWallet, ownWindow, useSend, useTypedSigner, useWallet } from "../../wallet";
import { exactMoney } from "./exact";
import { minClaimLine } from "./min-claim";
import { dropKeptRaise, keepRaise, takeKeptRaise, type RaiseForm } from "./kept";
import {
  droppedSeen,
  lastDropped,
  problemOfWeight,
  raise,
  rebuild,
  resumeRaise,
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
import { MODE_WORD, Opens, Poster, Unfurl, Visibility } from "./parts";
import { Share } from "./share";
import { Faucets, OnExplorer } from "../../shell/OnExplorer";
import { handPath, LINK_OPTIONS } from "../../chain/paths";
import { onStand, pinnedRecords, verifyQuote } from "../give/seal";
import {
  AWARD_WINDOW_SECONDS,
  guardedTerms,
  nextAsk,
  MIN_CLAIM_BPS,
  minReward,
  PAYOUT_GAS_K,
  questionOf,
  raiseGuarded,
  sendRule,
  SUGGEST_SETTLE_MS,
  suggestChecks,
  type GuardedContext,
  type GuardedStep,
  type GuardedUp,
} from "./guarded";
import { ModPiece, type ModSaid, type Suggesting } from "./mod-piece";
import { MAX_CHECKS, ruleProblem, type ModForm } from "./rule";
import type { KeptMod } from "../../store/db";
import { sendingOf } from "./send";

/** This build logs in through Privy: the way in is "Log in", not "Connect a wallet". */
const LOG_IN = config.privy !== undefined;

/** The form kept across a social login, taken out of storage once per page load (React may mount the screen twice). */
let kept: Promise<(RaiseForm & { used?: boolean }) | undefined> | undefined;
const keptOnce = (): Promise<(RaiseForm & { used?: boolean }) | undefined> => (kept ??= takeKeptRaise());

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
  | { kind: "pending"; record: RaiseRecord; unknown?: boolean }
  /** `back`: shown again on its history entry (Back from print or a reminder): the transaction is long done, so nothing is followed. */
  | { kind: "up"; up: Up; back?: boolean }
  /** A raise with a mod (guarded.ts): its own steps, then its two links, kept in this tab only. */
  | { kind: "guarding"; step: GuardedStep | "connect" }
  | { kind: "guarded"; up: GuardedUp };

/** The mod this build pins, where it pins one: the Mod piece is offered only then. */
const PINNED = config.guard?.pinned;
/** The Mod piece as it starts: off, no checks yet, no control question, nobody thanked by the mod. No contact flag: the screen has none, the mod's suggestion writes a check for it where the request needs one. */
const MOD_START: ModForm = { checks: [], contact: false, facts: [], autoAward: false };

interface Facts {
  cap: number;
  decimals: number;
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

/** The reward a new form starts with. On a public test network the faucets hand out a few dollars at a time: the smallest chip first. */
const FIRST_REWARD = TESTNET && !config.chain.local ? "5" : "20";

export default function RaiseScreen() {
  const lang = useLang();
  const lens = useLens();
  const now = useNow();
  const wallet = useWallet();
  const tx = useSend();
  const signer = useTypedSigner();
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
  const [days, setDays] = useState<number>(config.defaults.expiryDays || 30);
  const [mode, setMode] = useState<Mode>("unlisted");
  const [minClaimBps, setMinClaimBps] = useState<number>(config.defaults.minClaimBps);
  const [payoutGasK, setPayoutGasK] = useState<number>(config.defaults.payoutGasK || 250);
  // The Mod piece: off by default, and there only where the build pins a mod.
  const [modOn, setModOn] = useState(false);
  const [modForm, setModForm] = useState<ModForm>(MOD_START);
  const [suggesting, setSuggesting] = useState<Suggesting>({ state: "idle" });
  // The checks are the raiser's own once opened with Change or written: the mod is then not asked again by itself.
  const [checksEdited, setChecksEdited] = useState(false);
  const edited = useRef(false);
  edited.current = checksEdited;
  // The request the mod was last asked about, whatever it answered.
  const [suggestedFor, setSuggestedFor] = useState<string | undefined>();
  // The asks the screen made by itself on this raise (guarded.ts `AUTO_ASKS`).
  const [autoAsks, setAutoAsks] = useState(0);
  const [modSaid, setModSaid] = useState<ModSaid | undefined>();
  const [resending, setResending] = useState(false);

  const [phase, setPhase] = useState<Phase>({ kind: "looking" });
  const [problem, setProblem] = useState<Problem | undefined>();
  // A new hand starts from nothing: no words, and every choice back at the one a first visit
  // gets. What was chosen for the last hand was chosen for that hand.
  const startAnew = () => {
    setPoster("");
    setDetails("");
    setRewardKey(FIRST_REWARD);
    setCustom({ status: "empty" });
    setDays(config.defaults.expiryDays || 30);
    setMode("unlisted");
    setMinClaimBps(config.defaults.minClaimBps);
    setPayoutGasK(config.defaults.payoutGasK || 250);
    setModOn(false);
    setModForm(MOD_START);
    setSuggesting({ state: "idle" });
    setChecksEdited(false);
    setSuggestedFor(undefined);
    setAutoAsks(0);
    setModSaid(undefined);
    setLook("chat");
    setProblem(undefined);
  };
  const [connectAsk, setConnectAsk] = useState<{ answer: (address: Address | undefined) => void } | undefined>();
  const [showing, setShowing] = useState(false);
  /** The raise itself has left (its hash is on the device): the TxRail shows from "Sent" on. */
  const [raiseSent, setRaiseSent] = useState(false);
  const busy = useRef(false);

  // Back from a social login (Privy's Google, Apple or X load /raise afresh): the form written
  // before it comes back (kept.ts). Taken once as the screen opens; a form already typed into wins.
  const typed = useRef(false);
  typed.current = poster !== "" || details !== "";
  useEffect(() => {
    if (!LOG_IN) return;
    let open = true;
    void keptOnce().then((form) => {
      if (!open || !form || typed.current || form.used) return;
      form.used = true;
      const kept = splitPoster(form.poster, form.details);
      setPoster(kept.title);
      setDetails(kept.content);
      setRewardKey(form.rewardKey);
      if (form.custom !== undefined && /^[0-9]+$/.test(form.custom)) setCustom({ status: "ok", amount: BigInt(form.custom) });
      setDays(form.days);
      setMode(form.mode);
      setMinClaimBps(form.minClaimBps);
      setPayoutGasK(form.payoutGasK);
      if (PINNED && form.mod) {
        const piece = form.mod;
        setModOn(piece.on);
        setModForm({ checks: piece.checks, contact: false, facts: piece.facts, autoAward: piece.autoAward });
        setChecksEdited(piece.edited);
        // Checks the mod suggested were for the request as kept: not asked again for it.
        if (piece.checks.length > 0) setSuggestedFor(questionOf(kept.title, kept.content));
      }
    });
    return () => {
      open = false;
    };
  }, []);

  const ctx = useMemo<RaiseContext>(
    () => ({
      client: clientOf(config.chain.id),
      chainId: config.chain.id,
      core: CORE,
      token: TOKEN.address,
      maxExpiryPeriod: facts?.cap ?? 0,
      site: config.site,
      options: LINK_OPTIONS,
    }),
    [facts?.cap],
  );

  const { title, content } = splitPoster(poster, details);
  const weighed = useMemo(
    // A hand with a mod is public: its words are weighed as a public hand's.
    () => weigh({ title, content, mode: PINNED && modOn ? "public" : mode }, { site: ctx.site, chainId: ctx.chainId, core: ctx.core, options: ctx.options }),
    [title, content, mode, modOn, ctx],
  );
  const tooLong = problemOfWeight(weighed);
  const decimals = facts?.decimals ?? TOKEN.decimals;
  const reward: bigint | undefined =
    rewardKey === "custom" ? (custom.status === "ok" ? custom.amount : undefined) : BigInt(rewardKey) * 10n ** BigInt(decimals);
  const expiry = now && facts ? expiryFor(now.timestamp, days, facts.cap) : undefined;
  // With the Mod piece on: the rule, and the terms at the guard's floors (the date chosen is when answers stop).
  const mod = PINNED && modOn ? modForm : undefined;
  const terms = mod && now && facts && reward !== undefined ? guardedTerms({ reward, days, minClaimBps, payoutGasK }, now.timestamp, facts.cap) : undefined;
  const ruleSays = mod ? ruleProblem({ question: questionOf(title, content), ...mod }) : undefined;
  const rewardLow = mod !== undefined && reward !== undefined && reward < minReward(decimals);

  /* ── after a reload: a raise still on its way, or up and not yet saved ── */
  const live = useRef(true);
  const looking = useRef(false);
  const lookedWith = useRef<Address | undefined>(undefined);

  /**
   * Follows a raise this device kept until it lands or is dropped: by its stored hash, by its nonce
   * and its own `Raised` log, or by asking the connected account for the batch that carries it.
   * Nothing is sent. One look at a time; `unknown` says the wallet's answer was lost.
   */
  const settle = async (record: RaiseRecord, unknown: boolean, account: Address | undefined = wallet.address) => {
    if (looking.current) return;
    looking.current = true;
    lookedWith.current = account;
    setProblem(undefined);
    setPhase({ kind: "pending", record, unknown });
    try {
      const outcome = await resumeRaise(record, ctx, (intent, options) => tx.resume(intent, options), account);
      looking.current = false;
      if (live.current) finish(outcome);
    } catch {
      looking.current = false;
      if (live.current) finish({ ok: false, problem: { id: "raise.error.lostSight", pending: true } });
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
      if (outcome.problem.id === "raise.error.unknown") void settle(record, true);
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
    navigate("/raise", { replace: true, state: { kept: id, to: `/my/raised${handPath({ chainId: config.chain.id, handId: phase.up.raised.hand.handId })}` } });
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
      // The tab was reloaded: its memory is gone, and the hand is found on its own page.
      navigate(place.state.to, { replace: true });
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
    unfinished(ctx)
      .then(async (record) => {
        if (!live.current) return;
        if (!record) {
          // A raise found dropped (here or on /my) is said once more, until the next raise.
          const dropped = await lastDropped(ctx).catch(() => undefined);
          if (live.current && dropped) setProblem({ id: "raise.error.dropped" });
          return setPhase({ kind: "compose" });
        }
        await settle(record, record.status === "asked");
      })
      .catch(() => live.current && setPhase({ kind: "compose" }));
    return () => {
      live.current = false;
    };
    // Looked for once, when the screen opens.
  }, []);

  // A batch is found through the account that sent it: once one is connected, look again.
  useEffect(() => {
    if (phase.kind !== "pending" || !problem?.connect || !wallet.address || lookedWith.current === wallet.address) return;
    void settle(phase.record, phase.unknown === true, wallet.address);
    // `settle` is a new closure every render; it runs once per account connected while pending.
  }, [wallet.address, phase, problem]);

  /** "Stop waiting": the screen stops following; nothing is sent or cancelled, and the form comes back. */
  const giveUpWaiting = (record: RaiseRecord) => {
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
    if (mod) return swipeGuarded(mod);
    if (busy.current || reward === undefined || !facts || !title || tooLong) return;
    busy.current = true;
    setProblem(undefined);
    setRaiseSent(false);
    void droppedSeen(ctx).catch(() => undefined);
    try {
      // A social login leaves the page and comes back by a fresh load: the form goes with it (kept.ts).
      const carry = LOG_IN && !(wallet.status === "connected" && wallet.address);
      if (carry) {
        void keepRaise({
          poster,
          details,
          rewardKey,
          ...(rewardKey === "custom" && custom.status === "ok" ? { custom: custom.amount.toString() } : {}),
          days,
          mode,
          minClaimBps,
          payoutGasK,
          ...(PINNED ? { mod: keptPiece() } : {}),
        });
      }
      const raiser = await ensureWallet();
      if (carry) void dropKeptRaise();
      if (!raiser) {
        setPhase({ kind: "compose" });
        return;
      }
      setPhase({ kind: "working", step: "keys", of: 1 });
      keysAsked.current = 0;
      setKeysAgain(false);
      const draft: Draft = { title, content, reward, days, mode, minClaimBps, payoutGasK };
      const outcome = await raise(draft, { ...ctx, maxExpiryPeriod: facts.cap }, {
        raiser,
        account: async () => (await connectedWallet())?.account.address,
        signKeys: (typed) => {
          keysAsked.current += 1;
          setKeysAgain(keysAsked.current > 1);
          return signer.sign(typed);
        },
        send: (calls, options) => tx.send(calls, options),
        onStep: (step, of) => setPhase({ kind: "working", step, of }),
        ...(wallet.usdcGas ? { usdcGas: priced.status === "ok" && priced.usdc ? { gasUsdc: priced.usdc.amount } : {} } : {}),
        onSent: () => setRaiseSent(true),
      });
      finish(outcome);
    } finally {
      busy.current = false;
    }
  };

  /* ── a raise with a mod (guarded.ts) ── */
  const guardedCtx = (): GuardedContext | undefined =>
    PINNED
      ? {
          client: clientOf(config.chain.id),
          chainId: config.chain.id,
          core: CORE,
          token: TOKEN.address,
          factory: PINNED.factory,
          endpoint: PINNED.endpoint,
          jId: PINNED.jId,
          site: config.site,
          options: LINK_OPTIONS,
          // The helper's line 3 with the records the build pins: nothing goes to a mod whose quote does not pass.
          quote: (endpoint) => checkQuote({ endpoint, ens: pinnedRecords(config) ?? {}, verify: verifyQuote }),
          stand: onStand(),
        }
      : undefined;

  /** The Mod piece as a kept form carries it across a social login (kept.ts). */
  const keptPiece = (): KeptMod => ({ on: modOn, checks: modForm.checks, edited: checksEdited, facts: modForm.facts, autoAward: modForm.autoAward });

  /**
   * The mod's checks for the request as written, in place of the lines: asked by itself when the
   * piece goes on and once after the request changes (guarded.ts `nextAsk`), by the raiser's own
   * press after that. Only the last ask's answer is taken, and none once the swipe has started.
   */
  const asks = useRef(0);
  const suggest = async (again = false) => {
    const gctx = guardedCtx();
    const question = questionOf(title, content);
    if (!gctx || title === "") return;
    const mine = ++asks.current;
    setSuggestedFor(question);
    setSuggesting({ state: "asking" });
    const got = await suggestChecks(question, gctx);
    if (mine !== asks.current) return;
    if (!got.ok) return setSuggesting({ state: "failed", said: got.problem });
    setSuggesting({ state: "idle" });
    if (edited.current && !again) return;
    setChecksEdited(false);
    setModForm((form) => ({ ...form, checks: got.checks.slice(0, MAX_CHECKS) }));
  };
  const question = questionOf(title, content);
  const askState = { on: !!PINNED && modOn, question, titled: title !== "", edited: checksEdited, failed: suggesting.state === "failed", suggestedFor, autoAsks };
  // Just switched on: asked at once; a change in the request: once the typing settles.
  const switchedOn = useRef(false);
  useEffect(() => {
    const ask = nextAsk({ ...askState, justOn: switchedOn.current });
    switchedOn.current = false;
    if (ask !== "now" && ask !== "settle") return;
    const go = () => {
      setAutoAsks((n) => n + 1);
      void suggest();
    };
    if (ask === "now") return go();
    const timer = setTimeout(go, SUGGEST_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [modOn, question, checksEdited, suggestedFor, askState.failed, autoAsks]);
  // Not yet asked for this request, or asked and not yet answered: the checks on the screen are not the ones to send.
  const nextFromMod = nextAsk({ ...askState, justOn: false });
  const modAsking = mod !== undefined && (suggesting.state === "asking" || nextFromMod === "now" || nextFromMod === "settle");

  const swipeGuarded = async (form: ModForm) => {
    const gctx = guardedCtx();
    if (busy.current || !gctx || !facts || !now || reward === undefined) return;
    busy.current = true;
    // A suggestion still on its way is for the form as it was: the checks sent stay on the screen.
    asks.current++;
    if (suggesting.state === "asking") setSuggesting({ state: "idle" });
    setProblem(undefined);
    setModSaid(undefined);
    try {
      let owner: Address | undefined = wallet.status === "connected" ? wallet.address : undefined;
      if (!owner) {
        setPhase({ kind: "guarding", step: "connect" });
        // A social login leaves the page and comes back by a fresh load: the form goes with it (kept.ts).
        if (LOG_IN) void keepRaise({ poster, details, rewardKey, ...(rewardKey === "custom" && custom.status === "ok" ? { custom: custom.amount.toString() } : {}), days, mode, minClaimBps, payoutGasK, mod: keptPiece() });
        owner = await new Promise<Address | undefined>((answer) => setConnectAsk({ answer }));
        if (LOG_IN) void dropKeptRaise();
      }
      if (!owner) return setPhase({ kind: "compose" });
      const sending = sendingOf({ title, content, reward, days, mode, minClaimBps, payoutGasK }, form, { now: now.timestamp, cap: facts.cap });
      if (sending.path !== "guarded") return setPhase({ kind: "compose" });
      const outcome = await raiseGuarded(sending.form, gctx, {
        owner,
        send: (calls, steps) => tx.send(calls, { steps }),
        onStep: (step) => setPhase({ kind: "guarding", step }),
      });
      if (outcome.ok) setPhase({ kind: "guarded", up: outcome.up });
      else {
        setModSaid(outcome.problem);
        setPhase({ kind: "compose" });
      }
    } finally {
      busy.current = false;
    }
  };

  const showLink = async (up: Up) => {
    setShowing(true);
    setProblem(undefined);
    const raiser = await ensureWallet();
    if (!raiser) {
      setShowing(false);
      setPhase({ kind: "up", up });
      return;
    }
    setPhase({ kind: "up", up });
    const outcome = await rebuild(up, ctx, { raiser, signKeys: (typed) => signer.sign(typed), onStep: () => undefined });
    setShowing(false);
    if (outcome.ok) setPhase({ kind: "up", up: outcome.up });
    else setProblem(outcome.problem);
  };

  /* ── what the swipe would send, tried and priced before anything is sent ── */
  // A raise with a mod is priced by nobody here: its calls go through the person's guard (guarded.ts).
  const priced = usePriced(mod ? undefined : reward, expiry, minClaimBps, payoutGasK, wallet.address);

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
          local={config.chain.local}
          chainId={config.chain.id}
          {...(tx.state.hash ? { txHash: tx.state.hash } : phase.up.record.txHash ? { txHash: phase.up.record.txHash } : {})}
          {...(tx.state.result?.ok ? { blockNumber: tx.state.result.receipt.blockNumber } : {})}
          {...(!phase.up.written && !phase.up.locked ? { onShow: () => void showLink(phase.up), showing } : {})}
          onAgain={() => {
            // A new entry for the new raise: Back from it returns to this hand, not to nothing.
            navigate("/raise");
            tx.reset();
            startAnew();
            setPhase({ kind: "compose" });
          }}
          message={
            <Unfurl
              mode={phase.up.record.mode}
              host={config.site.replace(/^https?:\/\//, "")}
              title={phase.up.record.title}
              content={phase.up.record.content ?? ""}
              reward={phase.up.raised.reward}
              decimals={decimals}
              token={TOKEN}
              expiry={phase.up.raised.expiry}
            />
          }
        />
        {problem ? <Band problem={problem} sentence={sentence(problem)} /> : null}
        {connectAsk ? <Connect ask={connectAsk} onDone={() => setConnectAsk(undefined)} /> : null}
      </Frame>
    );
  }

  /* ── a raise with a mod: the helpers' link and the raiser's page ── */
  if (phase.kind === "guarded") {
    const { up } = phase;
    const resend = async () => {
      setResending(true);
      const taken = await sendRule(up.letter);
      setResending(false);
      setPhase({ kind: "guarded", up: { ...up, ruleTaken: taken } });
    };
    return (
      <Frame>
        <section className="flex flex-col gap-6" data-testid={TID.raise.modUp} data-hand={up.handId.toString()} data-rule={up.ruleTaken ? "taken" : "not-taken"}>
          <h1 className="m-0 text-[length:var(--fs-title-m-sm)] font-extrabold leading-[1.06] tracking-[-0.03em]">{t("raise.up")}</h1>
          {up.ruleTaken ? null : (
            <ErrorBand
              what={t("raise.mod.error.rule")}
              action={
                <QuietButton compact disabled={resending} data-testid={TID.raise.modRuleAgain} onClick={() => void resend()}>
                  {t("raise.mod.rule.again")}
                </QuietButton>
              }
            />
          )}
          <LinkPiece label={t("raise.mod.up.live")} line={t("raise.share.line")} testId={TID.raise.modLive}>
            <CopyRow value={up.live} />
          </LinkPiece>
          <LinkPiece label={t("raise.mod.up.page")} line={t("raise.mod.up.pageLine")} testId={TID.raise.modPage}>
            <CopyRow value={up.raiserPage} link={false} />
          </LinkPiece>
          <Proof>
            <span className="ah-meta ah-meta--exact break-all">{t("raise.mod.up.lens.hand", { id: up.handId.toString(), guard: up.guard, k: up.letter.k })}</span>
          </Proof>
          <QuietButton
            compact
            className="self-start"
            onClick={() => {
              tx.reset();
              startAnew();
              setPhase({ kind: "compose" });
            }}
          >
            {t("raise.share.again")}
          </QuietButton>
        </section>
      </Frame>
    );
  }

  if (phase.kind === "pending") {
    const { record, unknown } = phase;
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
          <h1 className="m-0 text-[length:var(--fs-title-m-sm)] font-extrabold leading-[1.06] tracking-[-0.03em]">{t(unknown ? "raise.pending.unknown" : "raise.pending")}</h1>
          {unknown ? (
            <p className="m-0 text-[length:var(--fs-body-lg)] font-bold leading-snug" role="status" data-testid={TID.raise.unknown}>
              {t("raise.error.unknown")}
            </p>
          ) : null}
          <div data-testid={TID.raise.txRail} data-value={reached} data-offline={unreachable ? "true" : "false"}>
            <TxRail reached={reached} local={config.chain.local} offline={unreachable} unseen={tx.state.unseen === true && tx.state.phase === "watching"} />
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

  const working = phase.kind === "working" || phase.kind === "guarding";
  const noTitle = title === "";
  // What the action still waits for, said over it: one reason at a time.
  const waitingFor = noTitle
    ? t("raise.swipe.needTitle")
    : tooLong
      ? sentence(tooLong)
      : !now
        ? t("raise.swipe.noClock")
        : modAsking
          ? t("raise.mod.suggesting")
          : ruleSays
            ? t(ruleSays.id)
            : rewardLow
              ? t("raise.mod.floor.reward", { amount: money(minReward(decimals), decimals, lang) })
              : undefined;
  // One meter for one limit: a public Hand's address before `#`, as weigh() counts it against MAX_BEFORE_HASH.
  const addressOver = weighed.over === "address";
  const canSwipe = phase.kind === "compose" && !noTitle && !tooLong && reward !== undefined && expiry !== undefined && !failed && (!mod || (!modAsking && !ruleSays && !rewardLow && terms !== undefined));
  const titleOver = weighed.over === "title";
  const detailsOver = weighed.over === "details";
  // With a mod the date chosen is when answers stop: the hand's end follows it by the award window.
  const untilDate = terms ? day(terms.deadline, lang) : expiry !== undefined ? day(expiry, lang) : undefined;
  const shownExpiry = terms ? terms.expiry : expiry;
  const shownMode: Mode = mod ? "public" : mode;
  // With a mod the guard's floors are what the fine-tune shows and sends (guarded.ts `guardedTerms`); off, what was chosen.
  const claimShown = mod ? Math.max(minClaimBps, MIN_CLAIM_BPS) : minClaimBps;
  const roomShown = mod ? Math.max(payoutGasK, PAYOUT_GAS_K) : payoutGasK;
  // The link's preview writes the expiry's day in UTC; where the reader's day is another, the
  // date's own section says which day the preview will show. A hidden Hand's preview has no date.
  const previewDay = PREVIEWS && mode !== "hidden" && expiry !== undefined ? previewDayApart(expiry, lang) : undefined;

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
          <Unfurl mode={shownMode} host={config.site.replace(/^https?:\/\//, "")} title={title} content={content} reward={reward} decimals={decimals} token={TOKEN} expiry={shownExpiry} />
        ) : (
          <div className="ah-example" data-testid={TID.raise.preview} data-raiser={wallet.address ? "connected" : "none"}>
            {/* Before an account is connected the card's "Asked by" row says the address comes then. */}
            {shownExpiry !== undefined && reward !== undefined ? (
              <HandCard
                state={now ? "open" : undefined}
                description={{ status: "attached", title: title || t("raise.who.untitled"), ...(content ? { content } : {}) }}
                reward={reward}
                decimals={decimals}
                expiry={shownExpiry}
                claimBps={10_000}
                heading="h2"
                {...(now ? { block: { number: now.number, timestamp: now.timestamp } } : {})}
                {...(wallet.address ? { raiser: wallet.address } : {})}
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
        <Busy label={t(phase.kind === "guarding" ? "raise.mod.working" : "raise.working")} testId={TID.raise.busy}>
          {phase.kind === "guarding" ? (
            <GuardedSteps step={phase.step} needsConnect={wallet.status !== "connected"} asking={ownWindow(wallet) && (signer.asking || tx.state.phase === "asking")} />
          ) : phase.kind === "working" ? (
          <Steps
            phase={phase}
            needsConnect={wallet.status !== "connected"}
            amount={reward !== undefined && reward > 0n ? exactMoney(reward, decimals, lang) : undefined}
            asking={ownWindow(wallet) && (signer.asking || tx.state.phase === "asking")}
            keysAgain={keysAgain}
          />
          ) : null}
          {raiseSent ? (
            <div data-testid={TID.raise.txRail} data-value={reached} data-offline={unreachable ? "true" : "false"}>
              <TxRail reached={reached} local={config.chain.local} offline={unreachable} unseen={tx.state.unseen === true && tx.state.phase === "watching"} />
            </div>
          ) : unreachable ? (
            <p className="ah-note m-0" data-testid={TID.raise.offline}>
              {t("common.time.offline")}
            </p>
          ) : null}
        </Busy>
      ) : null}
      <section className="ah-sided__state flex flex-col gap-4 empty:hidden">
        {problem ? <Band problem={problem} sentence={sentence(problem)} /> : null}
        {modSaid && modSaid.item === undefined ? (
          <div data-testid={TID.raise.error} data-value={modSaid.id}>
            <ErrorBand what={t(modSaid.id, { network: chainName(config.chain) })} {...(modSaid.code ? { code: modSaid.code } : {})} />
          </div>
        ) : null}
        {problem?.id === "raise.error.short" || problem?.id === "raise.error.shortUsdc" || problem?.id === "common.error.shortEth" ? <Faucets /> : null}
        {failed ? <ErrorBand what={t("raise.error.facts")} /> : null}
        {priced.status === "refused" && !working ? <ErrorBand what={t(`core.${priced.refusal.name}`)} code={priced.refusal.name} /> : null}
      </section>
      <Go>
        {/* What the action still waits for stands with it, in reach wherever the page is scrolled to. */}
        {waitingFor ? (
          <p id="raise-swipe-note" className="ah-label m-0">
            {waitingFor}
          </p>
        ) : null}
        <SwipeButton gesture="raise" variant="amber" data-testid={TID.raise.swipe} disabled={!canSwipe} {...(waitingFor ? { "aria-describedby": "raise-swipe-note" } : {})} onClick={() => void swipe()} className="w-full">
          {reward !== undefined && reward > 0n ? t("raise.swipe.amount", { amount: exactMoney(reward, decimals, lang) }) : t("raise.swipe")}
        </SwipeButton>
      </Go>
      <section className="flex flex-col gap-4">
        {waitingFor || mod ? null : <p className="ah-label m-0">{t("raise.steps.tried")}</p>}
        {priced.status === "ok" ? (
          <div data-testid={TID.raise.cost}>
            <CostLine cost={priced.cost} prices={config.prices} gas={priced.gas} {...(priced.usdc ? { usdc: priced.usdc } : {})} />
          </div>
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
          ...(PINNED ? [{ id: "raise-mod", label: t("raise.mod.label"), value: t(modOn ? "raise.mod.nav.on" : "raise.mod.nav.off") }] : []),
          { id: "raise-reward", label: t("raise.reward.label"), value: reward === undefined ? undefined : reward > 0n ? money(reward, decimals, lang) : t("raise.nav.none") },
          { id: "raise-expiry", label: t("raise.expiry.label"), value: untilDate },
          { id: "raise-who", label: t("raise.who.label"), value: t(MODE_WORD[shownMode]) },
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
          <Poster title={poster} details={details} onTitle={setPoster} onDetails={setDetails} titleMax={POSTER_STOP} detailsMax={MAX_DETAILS} titleOver={titleOver} detailsOver={detailsOver} />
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

        {/* 1a. The mod: one more piece, off by default, there only where the build pins a mod. On, the
            rest of the form is the same, said plainly where a mod's terms differ (FloorLine). */}
        {PINNED ? (
          <Section id="raise-mod" label={t("raise.mod.label")}>
            <ModPiece
              on={modOn}
              onOn={(on) => {
                // A press on the switch already on asks nothing: only the switch going on asks at once.
                if (on && !modOn) switchedOn.current = true;
                setModOn(on);
                setModSaid(undefined);
              }}
              form={modForm}
              onForm={(form) => {
                setModForm(form);
                setModSaid(undefined);
              }}
              onChecks={(checks) => {
                setModForm((form) => ({ ...form, checks }));
                setChecksEdited(true);
                setModSaid(undefined);
              }}
              edited={checksEdited}
              suggesting={suggesting}
              onSuggest={() => void suggest(true)}
              stale={nextFromMod === "offer"}
              said={modSaid ?? (ruleSays && ruleSays.id !== "raise.swipe.needTitle" && ruleSays.item ? ruleSays : undefined)}
            />
          </Section>
        ) : null}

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
          {mod ? (
            <>
              {rewardLow ? <FloorLine what="reward" text={t("raise.mod.floor.reward", { amount: money(minReward(decimals), decimals, lang) })} /> : null}
              <FloorLine what="money" text={t("raise.mod.floor.money")} />
              {minClaimBps < MIN_CLAIM_BPS ? <FloorLine what="claim" text={t("raise.mod.floor.claim", { pct: percent(MIN_CLAIM_BPS, lang) })} /> : null}
            </>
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
          <Opens label={t("raise.fine.label")} summary={`${t("raise.fine.calm", { pct: percent(claimShown, lang) })}${lens ? ` · ${roomShown}` : ""}`} testId={TID.raise.fineTune}>
            <div className="flex flex-col gap-2" data-testid={TID.raise.minClaim} data-value={claimShown}>
              <span className="ah-field__label">{t("raise.fine.minClaim", { pct: percent(claimShown, lang) })}</span>
              <ChipRow
                label={t("raise.fine.minClaim", { pct: percent(claimShown, lang) })}
                testId={`${TID.raise.minClaim}-chip`}
                selectedKey={String(claimShown)}
                onSelect={(key) => setMinClaimBps(Number(key))}
                // With a mod the guard's floor stands: a share under it cannot be chosen, and the floor itself can.
                options={(mod ? [...new Set([...MIN_CLAIMS, MIN_CLAIM_BPS])].sort((a, b) => a - b) : MIN_CLAIMS).map((bps) => ({ key: String(bps), label: percent(bps, lang), ...(mod && bps < MIN_CLAIM_BPS ? { disabled: true } : {}) }))}
              />
              <MinClaimSays reward={reward} minClaimBps={claimShown} decimals={decimals} lang={lang} />
            </div>
            {/* The room for each payout is counted in units of work: the lens's, like Core's names below. */}
            <Proof>
            <div className="flex flex-col gap-2" data-testid={TID.raise.payoutRoom} data-value={roomShown}>
              <span className="ah-field__label">{t("raise.fine.room", { k: String(roomShown) })}</span>
              <ChipRow
                label={t("raise.fine.room", { k: String(roomShown) })}
                testId={`${TID.raise.payoutRoom}-chip`}
                selectedKey={String(roomShown)}
                onSelect={(key) => setPayoutGasK(Number(key))}
                options={ROOMS.map((k) => ({ key: String(k), label: String(k), ...(mod && k < PAYOUT_GAS_K ? { disabled: true } : {}) }))}
              />
              <span className="ah-label">{t("raise.fine.roomWhy", { passes: String(shakesAt(250)), more: String(shakesAt(200)) })}</span>
              {roomShown !== 250 ? <span className="ah-label">{t("raise.fine.roomNow", { k: String(roomShown), passes: String(shakesAt(roomShown)) })}</span> : null}
              {mod && payoutGasK < PAYOUT_GAS_K ? <FloorLine what="room" text={t("raise.mod.floor.room", { k: String(PAYOUT_GAS_K) })} /> : null}
            </div>
            <span className="ah-meta ah-meta--exact">{t("raise.fine.lens.terms", { bps: String(claimShown), k: String(roomShown) })}</span>
            </Proof>
            {/* The mod's own thanks at the deadline: only with a control question, on by default with one (ModPiece). */}
            {mod && mod.facts.length > 0 ? (
              <div className="flex flex-col gap-2">
                <span className="ah-field__label">{t("raise.mod.auto.label")}</span>
                <ChipRow
                  label={t("raise.mod.auto.label")}
                  testId={TID.raise.modAuto}
                  selectedKey={mod.autoAward ? "on" : "off"}
                  onSelect={(key) => setModForm((form) => ({ ...form, autoAward: key === "on" }))}
                  options={[
                    { key: "on", label: t("raise.mod.auto.on") },
                    { key: "off", label: t("raise.mod.auto.off") },
                  ]}
                />
              </div>
            ) : null}
          </Opens>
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
          {terms ? (
            <FloorLine what="expiry" text={t("raise.mod.floor.expiry", { hours: String(AWARD_WINDOW_SECONDS / 3600), when: minute(terms.expiry, lang) })} expiry={terms.expiry} />
          ) : expiry !== undefined && untilDate ? (
            <p className="ah-label m-0" data-expiry={expiry} data-testid={TID.raise.expiryLine}>
              {t(reward !== undefined && reward > 0n ? "raise.expiry.until" : "raise.expiry.untilNone")}
            </p>
          ) : (
            <p className="ah-note m-0">{t("common.time.offline")}</p>
          )}
          {previewDay && !mod ? (
            <p className="ah-label m-0" data-testid={TID.raise.expiryUtc}>
              {t("raise.expiry.utc", { date: previewDay })}
            </p>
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
          <Visibility mode={shownMode} onMode={setMode} {...(mod ? { fixed: true } : {})} />
          {mod ? <FloorLine what="who" text={t("raise.mod.floor.who")} /> : null}
          <p className="ah-label m-0">{t("raise.who.shared")}</p>
          <Disclose label={t("raise.who.halves")}>
            <span className="ah-label">{t("raise.who.halvesBody")}</span>
          </Disclose>
          {mode === "public" && !mod && title && (addressOver || lens) ? (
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

/** A line that says where a raise with a mod differs from the plain one: plain words, one line. */
function FloorLine({ what, text, expiry }: { what: "reward" | "claim" | "room" | "expiry" | "who" | "money"; text: string; expiry?: number }) {
  return (
    <p className="ah-label m-0" data-testid={TID.raise.modFloor} data-value={what} {...(expiry !== undefined ? { "data-expiry": expiry } : {})}>
      {text}
    </p>
  );
}

/** One of the two links after a raise with a mod: its name, the row that copies it, one line under it. */
function LinkPiece({ label, line, testId, children }: { label: string; line: string; testId: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2" data-testid={testId}>
      <h2 className="ah-field__label m-0">{label}</h2>
      {children}
      <p className="ah-label m-0">{line}</p>
    </div>
  );
}

/** A raise with a mod, step by step: the way in, the mod checked, one send through the guard, the checks handed to the mod. */
function GuardedSteps({ step, needsConnect, asking }: { step: GuardedStep | "connect"; needsConnect: boolean; asking: boolean }) {
  const items: { key: GuardedStep | "connect"; label: ReactNode }[] = [
    ...(needsConnect || step === "connect" ? [{ key: "connect" as const, label: t("raise.steps.logIn") }] : []),
    { key: "mod", label: t("give.check.guard") },
    // One send: the guard made where the person has none, the reward set aside, the hand raised.
    { key: "send", label: <StepName say={t("raise.steps.up")} call="create · approve · raise" /> },
    { key: "rule", label: t("raise.mod.steps.rule") },
  ];
  return <StepList items={items} at={items.findIndex((item) => item.key === step)} asking={asking} label={t("raise.steps.label")} data-testid={TID.raise.steps} data-step={step} />;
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
