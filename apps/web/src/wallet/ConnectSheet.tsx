import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Address } from "viem";

import type { Login } from "../../../count/src/shape";
import { config as app } from "../config";
import { tally } from "../count";
import { t } from "../i18n";
import { chainName } from "../i18n/common/chain";
import { TID } from "../testids";
import { ErrorBand, Identity, LogIn, QuietButton, Sheet, useWords } from "../ui";
import { clsx } from "../lib/clsx";
import { inMiniApp, inWebClient } from "../miniapp";
import { FARCASTER_ID, PRIVY } from "./config";
import { chooseWay } from "./last-way";
import { privyPhase, unreachableOf, watchPrivyPhase, type PrivyUnreachable } from "./privy";
import { cameBackFromSocial, privyMarked } from "./privy-mark";
import { askMiniAppAgain, connectMiniApp, connectWallet, enterPrivy, foundOptions, logIn, MINIAPP_CONNECT_MS, miniAppAsking, miniAppRefused, optionAddress, privyWays, useWallet, useWalletOptions, type ConnectOutcome, type WalletOption } from "./state";
import { LoginWays, type FoundApp, type LoginActions, type LoginStep } from "./LoginWays";
import { markPasskeyHere, passkeyHere } from "./passkeys";
import type { PrivyWays } from "./privy";
import { useComingBack, whoNow } from "./who";
import { useWalletWords } from "./words";

/**
 * The way in.
 *
 * A build whose configuration has `privy` has one way in: Privy's own window, opened directly by
 * "Log in" or by an action that needs an account, with email, social accounts, a passkey
 * and crypto wallets all in it (wallet/privy.ts). Nothing of the app's own comes before it: while
 * Privy's code loads (the first time on this page) a status line says "Opening log in…", and while
 * Privy's window is open the app shows nothing. If Privy cannot be reached, the app's own sheet
 * comes instead, saying why in one plain sentence (Privy's own message under the lens), with
 * "Try again" and the wallets this browser announced.
 *
 * Without `privy` (the local stand) the app's own sheet is the way in: "Log in" lists the
 * wallets this browser announced (EIP-6963), each with the name and icon it gave itself, or, when
 * none announced, the page's own `window.ethereum` as "The crypto app in this browser" (a phone
 * app's built-in browser): an icon only as a `data:` image shown through <img>, and nothing ever
 * read from its `rdns`; the sheet says that these names are the apps' own. In a local build the
 * dev wallet's test accounts follow, under their own heading.
 *
 * Test ids: the button that opens the way in is `connect-wallet`, each dev account
 * `dev-account-<n>` / `dev-account-not-set-up` (tests/e2e/lib/accounts.ts); each found wallet
 * `kit-connect-option` with its connector id in `data-value`; Privy's status line `privy-status`.
 */

/** This build logs in through Privy. */
const VIA_PRIVY = PRIVY && app.privy !== undefined;

export const CONNECT_TID = TID.wallet.connect;
export const devAccountTid = (who: number | "not-set-up") => `${TID.wallet.devAccount}-${who}`;

function Initial({ name, mark }: { name: string; mark?: string }) {
  return (
    <span
      aria-hidden="true"
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--r-control)] bg-[var(--sunken)] font-extrabold"
    >
      {mark ?? (name.trim()[0] ?? "?").toUpperCase()}
    </span>
  );
}

function Option({ option, address, busy, onPick }: { option: WalletOption; address?: Address; busy: boolean; onPick: () => void }) {
  const words = useWalletWords();
  const dev = option.kind === "dev";
  const title = dev ? (option.devWho === "not-set-up" ? words.dev.unset : words.dev.account(option.devWho as number)) : option.fallback ? words.browser : option.name;
  const testId = dev ? devAccountTid(option.devWho!) : TID.kit.connectOption;
  return (
    <li>
      <button
        type="button"
        data-testid={testId}
        data-value={option.id}
        disabled={busy}
        onClick={onPick}
        className={clsx(
          "flex min-h-[64px] w-full items-center gap-3 rounded-[var(--r-card-sm)] border-[length:var(--bw-state)] border-transparent bg-[var(--sunken)] px-4 py-3 text-left text-[var(--ink)]",
          "hover:bg-[var(--sunken-hi)] focus-visible:border-[var(--ink)] disabled:opacity-50",
        )}
      >
        {option.icon ? <img src={option.icon} alt="" width={36} height={36} className="h-9 w-9 shrink-0 rounded-[var(--r-control)]" /> : <Initial name={title} {...(dev ? { mark: option.devWho === "not-set-up" ? "6" : String(option.devWho) } : {})} />}
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-[length:var(--fs-card-title-sm)] font-bold leading-tight">{title}</span>
          {address ? <Identity address={address} own plain /> : null}
          {dev && option.devRole === "entropy" ? <span className="ah-tag self-start">{words.dev.entropyTag}</span> : null}
          {dev && option.devRole === "unset" ? (
            <>
              <span className="flex flex-wrap gap-1">
                <span className="ah-tag">{words.dev.unsetTag}</span>
                <span className="ah-tag">{words.dev.wrappedTag}</span>
              </span>
              <span className="ah-meta ah-meta--dim">{words.dev.unsetKey}</span>
            </>
          ) : null}
        </span>
      </button>
    </li>
  );
}

export interface ConnectSheetProps {
  onClose: () => void;
  /** Called once an account is connected; the way in closes itself after it. */
  onConnected?: (address: Address) => void;
}

/**
 * The way in, opened: Privy's window directly in a build with `privy`, else the app's own sheet.
 * Inside a Farcaster client (src/miniapp.ts) the client's own account is asked: the person is
 * normally in with it already, let in as the page opened (main.tsx).
 */
export function ConnectSheet(props: ConnectSheetProps) {
  if (inMiniApp()) return <MiniAppIn {...props} />;
  if (!VIA_PRIVY) return <WalletSheet {...props} />;
  // Draft: the app's own first screen by default; `?login=privy` Privy's window as before.
  const asked = typeof location === "undefined" ? null : new URLSearchParams(location.search).get("login");
  if (asked === "privy") return <PrivyLogin {...props} />;
  return <OwnLogin {...props} />;
}

/**
 * Ends the way in once, by the function it returns or, where a client's own account may let the
 * person in by itself (`follows`), as soon as they are in by whichever request. An opener may take
 * the sheet off the page the moment someone is in, so it is told as the sheet goes too: an opener not
 * told would open it again after a log out, and in a phone app that asks for the account at once.
 */
function useEnding({ onClose, onConnected }: ConnectSheetProps, follows: boolean): (address?: Address) => void {
  const wallet = useWallet();
  const ended = useRef(false);
  const latest = useRef({ onClose, onConnected });
  latest.current = { onClose, onConnected };
  const end = (address?: Address) => {
    if (ended.current) return;
    ended.current = true;
    if (address) latest.current.onConnected?.(address);
    latest.current.onClose();
  };
  const address = follows && wallet.status === "connected" ? wallet.address : undefined;
  useEffect(() => {
    if (address) end(address);
  }, [address]);
  useEffect(
    () => () => {
      const now = follows ? whoNow() : undefined;
      if (now) end(now);
    },
    [],
  );
  return end;
}

/** The sheet of a way in inside a client: what became of the client's account, or the answer still awaited. Neither: it was not asked. */
interface ClientSheet {
  problem?: Problem;
  asked?: Promise<ConnectOutcome>;
}

/**
 * The one way in inside a client, whichever controls opened it: a screen's own and the header's can
 * both be pressed while nothing stands over the page yet. They share one request and one sheet, which
 * the first of them draws, and end together.
 */
interface ClientWay {
  openers: readonly object[];
  /** The client was asked. */
  asked?: boolean;
  /** The client answered no, and is being seen to give no account after all. */
  checking?: boolean;
  sheet?: ClientSheet;
}

let clientWay: ClientWay = { openers: [] };
const clientWayWatchers = new Set<() => void>();

function setClientWay(next: ClientWay): void {
  // With nobody left, the next press begins anew.
  clientWay = next.openers.length > 0 ? next : { openers: [] };
  for (const watcher of [...clientWayWatchers]) watcher();
}

const watchClientWay = (watcher: () => void) => {
  clientWayWatchers.add(watcher);
  return () => clientWayWatchers.delete(watcher);
};

let clientRounds = 0;

/** Asks the client's account for the way in that stands now; what it comes to is nothing to a later one. */
function askClient(): void {
  const round = ++clientRounds;
  const still = () => round === clientRounds && clientWay.asked === true;
  const show = (sheet: ClientSheet) => still() && !clientWay.sheet && setClientWay({ ...clientWay, sheet });
  setClientWay({ ...clientWay, asked: true });
  const asked = connectMiniApp(() => still() && setClientWay({ ...clientWay, checking: true }));
  const slow = setTimeout(() => show({ asked }), MINIAPP_CONNECT_MS);
  void asked.then((outcome) => {
    clearTimeout(slow);
    // Once the sheet stands, it says the answer itself.
    if (!outcome.ok) show({ problem: outcome.reason });
  });
}

/**
 * Inside a Farcaster client "Log in" asks the client's own account at once, with no sheet of the
 * app's (the client shows its own window, if any). When it refuses, the app's
 * sheet says so at once, with the client's account to try again. When it has not answered for a while
 * the sheet says it is being waited for: the person may still be choosing a wallet in the client's
 * window, and a client that never answers must not hold "Log in". In a phone app it says instead that
 * the client has not answered, and that closing aHand and opening it again is the way on, while the
 * request and the client's account given without asking can both still let the person in
 * (`connectMiniApp`). However the person gets in, this closes.
 *
 * In a phone app that account is the one way in. Farcaster's web client has no wallet of its own
 * and may have none to give, so there the sheet also offers the email, as the spare way (`OwnLogin`
 * with `client`), and nothing of Privy loads before that sheet. A refusal there is final until the mini app is
 * opened again, so the next "Log in" opens the sheet at once, and only asks whether the client gives
 * an account by now without a window. And someone whose email session may still come back is not
 * asked for the client's account, which would end that session under them: they are waited for, and once
 * that takes long the sheet stands with both ways, the client asked only from its row.
 */
function MiniAppIn(props: ConnectSheetProps) {
  const wallet = useWallet();
  const end = useEnding(props, true);
  const spare = VIA_PRIVY && inWebClient();
  const [me] = useState(() => ({}));
  const way = useSyncExternalStore(watchClientWay, () => clientWay, () => clientWay);
  const [marked] = useState(privyMarked);
  const returning = useComingBack() && spare && marked;
  const here = way.openers.includes(me);
  const first = way.openers[0] === me;
  useEffect(() => {
    setClientWay({ ...clientWay, openers: [...clientWay.openers, me] });
    return () => setClientWay({ ...clientWay, openers: clientWay.openers.filter((one) => one !== me) });
  }, []);
  // Closed where it was drawn: the others it stood for close with it.
  const joined = useRef(false);
  useEffect(() => {
    if (joined.current && !here) end(whoNow());
    joined.current = here;
  }, [here]);
  useEffect(() => {
    if (!first || way.asked || way.sheet || whoNow()) return;
    if (spare && miniAppRefused()) {
      setClientWay({ ...clientWay, sheet: { problem: "refused" } });
      void askMiniAppAgain();
    } else if (returning) return;
    // Their session is not found gone, only slow or out of reach: it may still let them in.
    else if (spare && privyMarked()) setClientWay({ ...clientWay, sheet: {} });
    else askClient();
    // Once, when "Log in" is pressed, or once the session they were coming back with is found gone or slow.
  }, [first, returning]);
  if (wallet.status === "connected" || !first) return null;
  const { sheet } = way;
  if (!sheet) return returning || way.checking ? <PrivyStatus opening /> : null;
  const close = () => setClientWay({ openers: [] });
  if (spare) return <OwnLogin onClose={close} onConnected={end} client={{ name: "Farcaster", asked: sheet.asked, none: sheet.problem !== undefined }} />;
  return <WalletSheet onClose={close} onConnected={end} {...sheet} />;
}

/** An app's own browser (a messenger's, a social network's), where Google refuses to log in: Privy's own test. */
export function inAppBrowser(userAgent: string): boolean {
  const ua = userAgent.toLowerCase();
  const w = globalThis as { ReactNativeWebView?: unknown; webkit?: { messageHandlers?: { ReactNativeWebView?: unknown } } };
  return !!w.ReactNativeWebView || !!w.webkit?.messageHandlers?.ReactNativeWebView || ["fbav", "fban", "instagram", "snapchat", "linkedinapp"].some((app) => ua.includes(app));
}

/**
 * The app's own first screen of logging in (LoginWays.tsx), with Privy's headless hooks behind it.
 * It is drawn whole at once while Privy loads behind it; if Privy cannot be reached, the app's
 * sheet with the browser's wallets comes instead, saying why, and its "Try again" loads Privy
 * once more and brings this screen back. `client`: the screen stands in that client's frame, once its
 * account was asked (`MiniAppIn`, which also closes it however the person gets in): `asked` is the
 * answer still awaited, `none` that the client gave none; neither, and it was not asked, because the
 * person's email session may still come back. The wallet row asks it, which needs
 * nothing of Privy. There this screen stays when Privy is out of reach, and says so under the email,
 * with what was typed in it: the person may be in the client's window just then.
 */
function OwnLogin({ client, ...props }: ConnectSheetProps & { client?: { name: string; asked?: Promise<ConnectOutcome> | undefined; none: boolean } }) {
  const words = useWalletWords();
  const end = useEnding(props, false);
  const kit = useWords();
  const options = useWalletOptions();
  // The sheet is drawn whole at once; Privy's code loads behind it, and a press waits for it.
  const loading = useRef<Promise<PrivyWays> | undefined>(undefined);
  const [attempt, setAttempt] = useState(0);
  const loaded = useRef(-1);
  if (loaded.current !== attempt) {
    loaded.current = attempt;
    loading.current = privyWays();
  }
  const [unavailable, setUnavailable] = useState<Unreachable | undefined>();
  const [at, setAt] = useState<LoginStep["at"]>("start");
  useEffect(() => {
    let live = true;
    loading.current?.catch((error: unknown) => live && setUnavailable(unreachableOf(error) ?? { why: "broken", detail: String(error) }));
    return () => {
      live = false;
    };
  }, [attempt]);
  // Privy's own window over the page (the list of wallets, Farcaster): the sheet stands aside for it.
  const phase = useSyncExternalStore(watchPrivyPhase, privyPhase, privyPhase);
  const retry = () => {
    loaded.current = attempt + 1;
    loading.current = privyWays();
    setUnavailable(undefined);
    setAttempt(attempt + 1);
  };
  if (unavailable && !client) {
    const again = () => {
      setAt("start");
      retry();
    };
    return <WalletSheet onClose={() => end()} onConnected={end} problem="unavailable" unreachable={unavailable} onRetry={again} />;
  }
  const out = unavailable ? { what: words.privy.unavailable[unavailable.why], code: unavailable.detail, ...(unavailable.why === "site" ? {} : { onRetry: retry }) } : undefined;
  const ways = () => loading.current!;
  const found: FoundApp[] = foundOptions(options).map((option) => ({ id: option.id, name: option.fallback ? words.browser : option.name, ...(option.icon ? { icon: option.icon } : {}) }));
  const done = (outcome: ConnectOutcome) => {
    if (!outcome.ok) throw new Error(outcome.reason);
    end(outcome.address);
  };
  /** In with Privy: the account is set up (its wallet found or made), which the screen says while it lasts. */
  const enter = async (kind: Login, onAccount?: () => void) => {
    onAccount?.();
    const outcome = await enterPrivy();
    if (outcome.ok) tally("logged-in", kind);
    done(outcome);
  };
  const actions: LoginActions = {
    sendCode: async (email) => {
      // The email is the way now: an answer still awaited from the client's account is not.
      chooseWay("privy");
      if (unavailable) retry();
      return (await ways()).sendCode(email);
    },
    submitCode: async (code, onAccount) => {
      await (await ways()).submitCode(code);
      await enter("email", onAccount);
    },
    social: async (provider) => (await ways()).social(provider),
    passkey: async (onAccount) => {
      await (await ways()).passkey();
      markPasskeyHere();
      await enter("passkey", onAccount);
    },
    newPasskey: async (onAccount) => {
      await (await ways()).newPasskey();
      markPasskeyHere();
      await enter("passkey", onAccount);
    },
    farcaster: async (onAccount) => {
      await (await ways()).farcaster();
      await enter("farcaster", onAccount);
    },
    app: async (option, onAccount) => {
      if (client) return done(await connectMiniApp());
      // A crypto app this browser announced answers in its own window; any other comes from Privy's list.
      if (option) return done(await connectWallet(option.id));
      await (await ways()).app();
      await enter("wallet", onAccount);
    },
  };
  return (
    <Sheet label={kit.logIn} labelShown={client ? kit.logIn : at === "wallets" ? words.ways.walletsTitle : words.ways.title} aside={phase === "open"} onClose={() => end()}>
      <div data-testid={TID.kit.connectSheet} className="flex flex-col gap-5 pt-4">
        <LoginWays actions={actions} found={found} google={!inAppBrowser(navigator.userAgent)} {...(client ? { client: client.name, none: client.none, out, ...(client.asked ? { asked: () => client.asked!.then(done) } : {}) } : {})} passkeyHere={passkeyHere()} network={chainName(app.chain)} onStep={setAt} onIn={() => end()} />
      </div>
    </Sheet>
  );
}

/**
 * Privy's window, opened on mount. Closed without logging in: `onClose`, nothing more. Privy
 * unreachable: the app's own sheet, saying so, with the browser's wallets. Privy reached but the
 * login did not finish: one line with "Try again", which opens Privy's window again (no sheet of
 * the app's own, and no way in beside Privy's).
 */
function PrivyLogin({ onClose, onConnected }: ConnectSheetProps) {
  const [problem, setProblem] = useState<Exclude<ConnectOutcome, { ok: true }> | undefined>();
  const [attempt, setAttempt] = useState(0);
  const started = useRef(-1);
  const latest = useRef({ onClose, onConnected });
  latest.current = { onClose, onConnected };
  useEffect(() => {
    // Once per attempt: React's development double run of effects keeps the ref.
    if (started.current === attempt) return;
    started.current = attempt;
    void logIn().then((outcome) => {
      if (outcome.ok) {
        latest.current.onConnected?.(outcome.address);
        latest.current.onClose();
      } else if (outcome.reason === "refused") latest.current.onClose();
      else setProblem(outcome);
    });
  }, [attempt]);
  const again = () => {
    setProblem(undefined);
    setAttempt((n) => n + 1);
  };
  if (problem?.reason === "unavailable") return <WalletSheet onClose={onClose} {...(onConnected ? { onConnected } : {})} problem="unavailable" unreachable={problem} onRetry={again} />;
  if (problem) {
    return <PrivyFailed onRetry={again} onClose={onClose} />;
  }
  return <PrivyStatus />;
}

/** Logging in did not finish (Privy answered with an error, or no wallet came): a line, "Try again" and "Close". */
function PrivyFailed({ onRetry, onClose }: { onRetry: () => void; onClose: () => void }) {
  const words = useWalletWords();
  return (
    <div
      role="alert"
      data-testid={TID.wallet.privyStatus}
      data-value="failed"
      className="fixed bottom-6 left-1/2 z-50 flex w-[min(92vw,420px)] -translate-x-1/2 flex-col gap-3 rounded-[var(--r-card-sm)] border-[length:var(--bw-emph)] border-[var(--ink)] bg-[var(--card)] px-4 py-3 text-[var(--ink)]"
    >
      <p className="m-0 text-[length:var(--fs-body-md)] leading-snug">{words.privy.failed}</p>
      <span className="flex flex-wrap gap-3">
        <QuietButton compact onClick={onRetry}>
          {words.privy.retry}
        </QuietButton>
        <QuietButton compact variant="text" onClick={onClose}>
          {words.privy.close}
        </QuietButton>
      </span>
    </div>
  );
}

/** "Opening log in…" while Privy's code loads or the wallet is fetched, or a session is coming back (`opening`): a line, not a sheet. Nothing while Privy's window is open. */
function PrivyStatus({ opening = false }: { opening?: boolean }) {
  const words = useWalletWords();
  const phase = useSyncExternalStore(watchPrivyPhase, privyPhase, privyPhase);
  if (!opening && phase !== "loading") return null;
  return (
    <p
      role="status"
      data-testid={TID.wallet.privyStatus}
      className="ah-label fixed bottom-6 left-1/2 z-50 m-0 -translate-x-1/2 rounded-[var(--r-control)] border-[length:var(--bw-emph)] border-[var(--ink)] bg-[var(--card)] px-4 py-2 text-[var(--ink)]"
    >
      {words.privy.opening}
    </p>
  );
}

type Problem = "refused" | "failed" | "unknown-network" | "unavailable";

/** Why Privy is out of reach, and its own message (shown only under the lens). */
interface Unreachable {
  why: PrivyUnreachable;
  detail: string;
}

/**
 * The app's own sheet: the browser's wallets, and in a local build the dev accounts. Never Privy:
 * it is reached directly. With Privy out of reach (`unreachable`) it says why, offers "Try again"
 * where trying again can help, and leaves out the empty list of wallets, which on a phone only
 * says what the person has not got. `asked`: a Farcaster client's account was asked before the sheet
 * stood, and the sheet waits for that answer. Its row alone can be pressed while it is waited for:
 * a client that lost the request is asked again.
 */
function WalletSheet({ onClose, onConnected, problem: initial, unreachable, onRetry, asked }: ConnectSheetProps & { problem?: Problem; unreachable?: Unreachable; onRetry?: () => void; asked?: Promise<ConnectOutcome> }) {
  const words = useWalletWords();
  const kit = useWords();
  const options = useWalletOptions();
  const wallet = useWallet();
  const [busy, setBusy] = useState<WalletOption | undefined>();
  const [problem, setProblem] = useState<Problem | undefined>(initial);
  const found = foundOptions(options);
  const dev = options.filter((o) => o.kind === "dev");
  // A client's own account was not found in this browser, and its name is the app's word, not its own.
  const clients = found.length > 0 && found.every((o) => o.id === FARCASTER_ID);

  // In a phone app the client's request that has gone unanswered for a while is said to be (`silent`):
  // the sheet comes with one (`asked`), and a press while it is open asks no second time. The while
  // is counted from the press that sent the request, whatever presses follow, until it is answered.
  const phone = inMiniApp() && !inWebClient();
  const [silent, setSilent] = useState(asked !== undefined && phone);
  const quiet = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(quiet.current), []);
  const ended = useRef(false);
  const last = useRef<Promise<ConnectOutcome> | undefined>(undefined);
  async function pick(option: WalletOption, given?: Promise<ConnectOutcome>) {
    const client = phone && option.id === FARCASTER_ID;
    const still = client && !given && miniAppAsking();
    const answer = given ?? connectWallet(option.id);
    last.current = answer;
    setBusy(option);
    setProblem(undefined);
    if (client && !given && !still) {
      setSilent(false);
      clearTimeout(quiet.current);
      quiet.current = setTimeout(() => miniAppAsking() && setSilent(true), MINIAPP_CONNECT_MS);
    }
    const outcome = await answer;
    // Asked again meanwhile: only the last request can say it failed. Once in, the sheet has ended.
    if ((!outcome.ok && last.current !== answer) || ended.current) return;
    clearTimeout(quiet.current);
    setSilent(false);
    setBusy(undefined);
    if (!outcome.ok) {
      setProblem(outcome.reason);
      return;
    }
    ended.current = true;
    onConnected?.(outcome.address);
    onClose();
  }
  useEffect(() => {
    const client = options.find((o) => o.id === FARCASTER_ID);
    if (asked && client) void pick(client, asked);
  }, [asked]);

  return (
    <Sheet label={kit.logIn} onClose={onClose}>
      <div data-testid={TID.kit.connectSheet} className="flex flex-col gap-5 pt-4">
        {problem === "unavailable" && found.length === 0 ? null : (
          <section className="flex flex-col gap-3" {...(clients ? {} : { "aria-labelledby": "connect-found" })}>
            {clients ? null : (
              <span id="connect-found" className="ah-label">
                {words.found}
              </span>
            )}
            {found.length > 0 ? (
              <ul className="m-0 flex list-none flex-col gap-2 p-0">
                {found.map((option) => (
                  <Option key={option.id} option={option} busy={busy !== undefined && option.id !== FARCASTER_ID} onPick={() => void pick(option)} />
                ))}
              </ul>
            ) : (
              <p className="m-0 text-[length:var(--fs-body-md)] leading-snug">{words.none}</p>
            )}
            {found.length > 0 && !clients ? <p className="ah-label ah-label--dim m-0">{words.selfNamed}</p> : null}
          </section>
        )}

        {dev.length > 0 ? (
          <section className="flex flex-col gap-3" aria-labelledby="connect-dev">
            <span id="connect-dev" className="ah-meta">
              {words.dev.heading}
            </span>
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {dev.map((option) => (
                <DevOption key={option.id} option={option} busy={busy !== undefined} onPick={() => void pick(option)} />
              ))}
            </ul>
          </section>
        ) : null}

        {busy && silent && busy.id === FARCASTER_ID ? (
          <p role="status" className="ah-label m-0">
            {words.silent(busy.name)}
          </p>
        ) : busy ? (
          <p role="status" className="ah-label m-0">
            {words.waiting(busy.kind === "dev" ? (busy.devWho === "not-set-up" ? words.dev.unset : words.dev.account(busy.devWho as number)) : busy.fallback ? words.browser : busy.name)}
          </p>
        ) : null}
        {problem === "unavailable" ? (
          <ErrorBand
            what={words.privy.unavailable[unreachable?.why ?? "broken"]}
            {...(unreachable?.detail ? { code: unreachable.detail } : {})}
            {...(onRetry && unreachable?.why !== "site"
              ? {
                  action: (
                    <QuietButton compact onClick={onRetry}>
                      {words.privy.retry}
                    </QuietButton>
                  ),
                }
              : {})}
          />
        ) : problem ? (
          <ErrorBand what={problem === "refused" ? words.refused : problem === "unknown-network" ? t("common.error.unknownNetwork", { network: chainName(app.chain) }) : words.failed} />
        ) : null}
        {wallet.status === "connected" && wallet.address ? (
          <p className="ah-label m-0 flex flex-wrap items-baseline gap-2">
            {words.connected}: <Identity address={wallet.address} own />
          </p>
        ) : null}
      </div>
    </Sheet>
  );
}

/** A dev account's row, with its address read from the dev wallet itself (the factory's, for "not set up yet"). */
function DevOption({ option, busy, onPick }: { option: WalletOption; busy: boolean; onPick: () => void }) {
  const [address, setAddress] = useState<Address | undefined>();
  useEffect(() => {
    let live = true;
    optionAddress(option.id).then(
      (found) => {
        if (live && found) setAddress(found);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [option]);
  return <Option option={option} {...(address ? { address } : {})} busy={busy} onPick={onPick} />;
}

/**
 * The way in, on a screen that needs an account and has none: the kit's one "Log in" control
 * (ui/LogIn.tsx), which here opens the way in itself (Privy's window, or the app's own sheet in a
 * build without Privy).
 *
 * With an account connected it draws nothing. Who is in, logging out and changing the account
 * belong to the header's person sheet (shell/PersonSheet.tsx), which every screen has, so no
 * screen says them a second time.
 */
export function LogInButton({ className, onConnected }: { className?: string; onConnected?: (address: Address) => void }) {
  const wallet = useWallet();
  const [open, setOpen] = useState(false);
  const comingBack = useComingBack();
  if (wallet.status === "connected" && wallet.address) return null;
  // Being let back in without a window (who.ts): there is nothing to press meanwhile.
  if (comingBack && !open) return null;
  return (
    <div className={clsx("flex flex-wrap items-center gap-3", className)}>
      <LogIn testId={CONNECT_TID} disabled={open && (VIA_PRIVY || inMiniApp())} onPress={() => setOpen(true)} />
      {open ? <ConnectSheet onClose={() => setOpen(false)} {...(onConnected ? { onConnected } : {})} /> : null}
    </div>
  );
}

/**
 * On a screen that needs an opened link and has none: after a social login (Google, Apple, X) the
 * page was loaded afresh, which forgets a link, so the person is told to open it once more.
 * The link is normally carried across that reload (link-carry.ts, question 11), so this shows only
 * where that failed: storage refused, the trip took longer than `CARRY_MS`, or the way back landed
 * on another path. Nothing at any other time.
 */
export function LinkAgain({ className }: { className?: string }) {
  const words = useWalletWords();
  const wallet = useWallet();
  if (!VIA_PRIVY || !cameBackFromSocial || !wallet.privy || wallet.status !== "connected") return null;
  return (
    <p className={clsx("ah-note m-0", className)} data-testid={TID.wallet.linkAgain}>
      {words.privy.linkAgain}
    </p>
  );
}
