import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";

import { BRAND_HEX } from "../design/tokens";
import { clsx } from "../lib/clsx";
import { ActButton, ErrorBand, QuietButton } from "../ui";
import { privyUnavailable } from "./privy";
import { useWalletWords, type WalletWords } from "./words";

/**
 * The app's own first screen of logging in: every way in, in the app's words, font and language.
 * Privy still does the work behind each one (its headless hooks, privy-host.tsx), but nothing of
 * Privy's is drawn here: the email and its code are typed on this screen, the social accounts
 * leave the page from a press here, a passkey is the device's own prompt. A crypto app found in
 * this browser is pressed here and answers in its own window; "Another wallet" opens Privy's list
 * of every app (and WalletConnect's code for one on a phone), which Privy translates.
 *
 * What it shows, top to bottom: the email (the way most people have), one line of social
 * accounts by their logos, the passkey, and one row for wallets, which carries the icons of those
 * this browser has and opens them as a list of their own. Every logo is its maker's own.
 *
 * In Farcaster's web client (`client`) it stands only once the client's own account was asked for
 * and gave none, or has not answered for long, or where the person's email session is slow to come
 * back and the client was not asked. Its first line says which of the first two, then come the spare way, the
 * email, and one wallet row, which asks the client again. Nothing else, since the rest cannot work in
 * that client's frame: it may not leave for a social account's page (and those pages refuse to stand
 * in a frame), and the browser gives a passkey only to a frame that was allowed one.
 *
 * Pure: what each press does is `actions`, so the gallery can show every step without Privy.
 */

/** A crypto app this browser announced (EIP-6963), with the name and icon it gave itself. */
export interface FoundApp {
  id: string;
  name: string;
  icon?: string;
}

export type SocialWay = "google" | "twitter" | "discord" | "github";

/** Where logging in stands on this screen. */
export type LoginStep =
  | { at: "start" }
  | { at: "code"; email: string }
  | { at: "away"; to: SocialWay }
  | { at: "passkey" }
  | { at: "farcaster" }
  | { at: "wallets" }
  | { at: "app"; name?: string };

export type LoginProblem = "emailBad" | "sendFailed" | "codeWrong" | "codeSpent" | "noNewAccounts" | "tooSoon" | "passkeyClosed" | "noNetwork" | "refused" | "failed";

/**
 * Called by an action once the person is in with Privy and the app sets up their account (the
 * wallet Privy keeps is found or made): the slow part, which the screen says out loud.
 */
export type OnAccount = () => void;

export interface LoginActions {
  /** Sends a code to this email; resolves once it is sent. */
  sendCode(email: string): Promise<void>;
  /** Logs in with the code from the email; resolves once the person is in. */
  submitCode(code: string, onAccount?: OnAccount): Promise<void>;
  /** Leaves the page for Google, X, Discord or GitHub; resolves only if the page stays (it normally does not). */
  social(way: SocialWay): Promise<void>;
  /** The device's passkey prompt; resolves once the person is in. */
  passkey(onAccount?: OnAccount): Promise<void>;
  /** A new account with a new passkey on this device; resolves once the person is in. */
  newPasskey(onAccount?: OnAccount): Promise<void>;
  /** Farcaster: its QR code or its app; resolves once the person is in. */
  farcaster(onAccount?: OnAccount): Promise<void>;
  /** A crypto app: one found here, or (no app) Privy's list of every app, or in a client's frame the client's account. Resolves once the person is in. */
  app(found?: FoundApp, onAccount?: OnAccount): Promise<void>;
}

/** What was pressed: the same refusal means something else for each. */
export type LoginAct = "send" | "code" | "social" | "passkey" | "newPasskey" | "farcaster" | "app";

/**
 * What a failed action says: the refusals the screen knows by name, anything else "failed".
 * `entered`: the person was in by then (`onAccount`), so it was setting up the account that failed
 * and not the code or the passkey. Undefined when Privy is out of reach, which is said on its own (`LoginOut`).
 */
export function problemOf(error: unknown, act: LoginAct, entered = false): LoginProblem | undefined {
  if (privyUnavailable(error)) return undefined;
  const text = error instanceof Error ? `${error.name} ${error.message} ${String((error as { privyErrorCode?: unknown }).privyErrorCode ?? "")}` : String(error);
  if (entered) return "failed";
  // Privy takes no new accounts (a development app at its user limit, or sign-ups suspended): only a
  // new person is refused, whichever way they came, and no new code or other try lets them in.
  const code = privyCodeOf(error);
  if (code === "max_accounts_reached" || code === "signup_disabled" || /user limit|max_accounts_reached|signup_disabled/i.test(text)) return "noNewAccounts";
  // Privy's limit on requests (codes by email: five in five minutes): only waiting helps, and a new code is one more request.
  if (code === "too_many_requests" || /too_many_requests/i.test(text)) return "tooSoon";
  // The device's passkey prompt closed, whether it held no passkey for this site or the person
  // changed their mind: the browser says the same for both, so the screen claims neither.
  if (act === "passkey") return "passkeyClosed";
  if (act === "code") return /attempts|too many/i.test(text) ? "codeSpent" : "codeWrong";
  if (act === "send") return "sendFailed";
  // A crypto app that does not know the app's network (connectWallet's "unknown-network").
  if (/unknown-network/i.test(text)) return "noNetwork";
  return /user ?rejected|refused|cancel|closed|exited/i.test(text) ? "refused" : "failed";
}

/** Privy's own code for a refusal (`privyErrorCode`), on the error or one it wraps. */
function privyCodeOf(error: unknown): string | undefined {
  let node: unknown = error;
  const seen = new Set<unknown>();
  while (node && typeof node === "object" && !seen.has(node)) {
    seen.add(node);
    const code = (node as { privyErrorCode?: unknown }).privyErrorCode;
    if (typeof code === "string") return code;
    node = (node as { cause?: unknown }).cause;
  }
  return undefined;
}

/** Each social way by the name it gives itself. */
const SOCIAL_NAME: Record<SocialWay, string> = { google: "Google", twitter: "X", discord: "Discord", github: "GitHub" };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Privy is out of reach while this screen stays (a client's frame): why, in one sentence, and trying again where that can help. */
export interface LoginOut {
  what: string;
  /** Privy's own message, under the lens. */
  code?: string;
  onRetry?: () => void;
}

export interface LoginWaysProps {
  actions: LoginActions;
  /** Crypto apps this browser announced. */
  found: readonly FoundApp[];
  /** Google refuses to log in inside an app's own browser (a messenger's), so it is not offered there. */
  google: boolean;
  /** The name of the client whose frame this is (Farcaster's web one): only what works there is shown. */
  client?: string;
  /** The client's account, asked before this screen stood and still awaited. */
  asked?: () => Promise<void>;
  /** The client was asked before this screen stood and gave no account. */
  none?: boolean;
  /** Said under the email, the one way here that needs Privy; never while the client's account is being waited for. */
  out?: LoginOut | undefined;
  /** Called once the person is in. */
  onIn: () => void;
  /** Where to start: the gallery shows each step. */
  initial?: LoginStep;
  initialProblem?: LoginProblem;
  /** The gallery shows the account being set up. */
  initialAccount?: boolean;
  /** A passkey for aHand was made or used on this device (passkeys.ts): a closed prompt then offers nothing. */
  passkeyHere?: boolean;
  /** The network's name, for a crypto app that does not know it. */
  network: string;
  /** Told what the screen shows, so the sheet's top line can say what this step is. */
  onStep?: (at: LoginStep["at"]) => void;
}

export function LoginWays({ actions, found, google, client, asked, none = false, out, onIn, initial, initialProblem, initialAccount = false, network, onStep, passkeyHere = false }: LoginWaysProps) {
  const words = useWalletWords().ways;
  const all = useWalletWords();
  const [step, setStep] = useState<LoginStep>(initial ?? { at: "start" });
  const [problem, setProblem] = useState<LoginProblem | undefined>(initialProblem);
  const [busy, setBusy] = useState(initialAccount);
  const [account, setAccount] = useState(initialAccount);
  const [note, setNote] = useState<string | undefined>();
  /** What the client's account came to: still awaited, or none given. Nothing where it was not asked, or once another way is gone by. */
  const [answer, setAnswer] = useState<"awaited" | "none" | undefined>(asked ? "awaited" : none ? "none" : undefined);
  /** Another way was pressed: an answer still awaited is no longer waited for, and one already given stands. */
  const waitNoMore = () => setAnswer((now) => (now === "awaited" ? undefined : now));
  /** Counts the presses: only the last one can say that it failed. */
  const presses = useRef(0);
  /** The person is in by what was pressed last, and what follows is their account. */
  const entered = useRef(false);
  const onAccount = () => {
    entered.current = true;
    setAccount(true);
  };
  // What the screen shows, which is what the top line names: the wallets' list stays up while one
  // of them, or Privy's list, is being opened from it.
  const view: LoginStep["at"] = step.at === "app" && found.length > 0 ? "wallets" : step.at;
  useEffect(() => onStep?.(view), [view]);
  // Back to this page from a social account's own (the browser's Back keeps the page as it was):
  // nothing is opening any more.
  useEffect(() => {
    const back = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      setStep({ at: "start" });
      setBusy(false);
      setProblem(undefined);
    };
    addEventListener("pageshow", back);
    return () => removeEventListener("pageshow", back);
  }, []);

  /** `next` shows while `act` lasts, `back` when it failed, `then` once it is done (`next` by default). */
  async function run(kind: LoginAct, next: LoginStep, act: () => Promise<void>, back: LoginStep = step, then: LoginStep = next): Promise<boolean> {
    const press = ++presses.current;
    entered.current = false;
    setBusy(true);
    waitNoMore();
    setAccount(false);
    setProblem(undefined);
    setNote(undefined);
    setStep(next);
    try {
      await act();
      if (then !== next) {
        // What was asked of the client meanwhile may still let them in, but says nothing on the next screen.
        presses.current++;
        waitNoMore();
        setProblem(undefined);
        setStep(then);
      }
      return true;
    } catch (error) {
      const said = problemOf(error, kind, entered.current);
      // A window or prompt closed with nothing done (Privy's, the device's passkey prompt) is a
      // way back, not a failure: nothing is said, except the passkey's quiet offer to make one.
      if (said !== "refused" && press === presses.current) setProblem(said);
      setStep(back);
      setAccount(false);
      return false;
    } finally {
      setBusy(false);
    }
  }

  const sendCode = async (email: string) => {
    if (!EMAIL.test(email)) {
      setProblem("emailBad");
      return;
    }
    // "Sent" is said once it is: until then the email stays where it was typed.
    await run("send", step, () => actions.sendCode(email), step, { at: "code", email });
  };

  const social = (way: SocialWay) => void run("social", { at: "away", to: way }, () => actions.social(way), { at: "start" });
  const passkey = () => void run("passkey", { at: "passkey" }, () => actions.passkey(onAccount), { at: "start" }).then((ok) => ok && onIn());
  const newPasskey = () => void run("newPasskey", { at: "passkey" }, () => actions.newPasskey(onAccount), { at: "start" }).then((ok) => ok && onIn());
  const farcaster = () => void run("farcaster", { at: "farcaster" }, () => actions.farcaster(onAccount), { at: "start" }).then((ok) => ok && onIn());
  const app = (option?: FoundApp) =>
    void run("app", option ? { at: "app", name: option.name } : { at: "app" }, () => actions.app(option, onAccount), found.length > 0 ? { at: "wallets" } : { at: "start" }).then((ok) => ok && onIn());

  /**
   * The client's account: the person answers in the client's own window, for as long as they like,
   * and it may never answer at all. So the screen only says it is waiting and holds nothing: the
   * email can be typed and the row pressed again. Nor does a code being sent hold the row.
   */
  const ask = async (account = () => actions.app()) => {
    const press = ++presses.current;
    setAnswer("awaited");
    setProblem(undefined);
    try {
      await account();
      onIn();
    } catch {
      if (press === presses.current) setAnswer("none");
    }
  };
  useEffect(() => {
    if (asked) void ask(asked);
    // The answer awaited as the screen opens, once.
  }, []);

  const say = problem && problem !== "passkeyClosed" ? sayProblem(problem, all, network) : undefined;

  if (step.at === "code") {
    return (
      <CodeStep
        email={step.email}
        arrived={presses.current > 0}
        busy={busy}
        account={account}
        problem={say}
        note={note}
        onCode={(code) => void run("code", step, () => actions.submitCode(code, onAccount), step).then((ok) => ok && onIn())}
        onResend={() =>
          void run("send", step, () => actions.sendCode(step.email), step).then((ok) => {
            if (ok) setNote(words.resent);
          })
        }
        onOtherEmail={() => {
          setProblem(undefined);
          setStep({ at: "start" });
        }}
      />
    );
  }

  const waiting = account
    ? words.account
    : step.at === "away"
      ? words.away(SOCIAL_NAME[step.to])
      : step.at === "farcaster"
        ? words.away("Farcaster")
        : step.at === "passkey"
          ? words.passkeyWait
          : step.at === "app"
            ? step.name
              ? all.waiting(step.name)
              : words.walletsWait
            : undefined;

  if (view === "wallets") {
    return (
      <div className="flex flex-col gap-5" data-testid="login-ways" data-step={step.at}>
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {found.map((option) => (
            <WayRow key={option.id} mark={<AppIcon app={option} />} bare={!!option.icon} title={option.name} busy={busy} onPick={() => app(option)} testId="login-app" value={option.id} />
          ))}
          <WayRow mark={<WalletConnectMark />} title={words.otherWallet} busy={busy} onPick={() => app()} testId="login-other-wallet" />
        </ul>
        <Status waiting={waiting} say={say} />
        <QuietButton compact variant="text" className="self-start" disabled={busy} onClick={() => setStep({ at: "start" })}>
          {words.otherWay}
        </QuietButton>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5" data-testid="login-ways" data-step={step.at}>
      {client && answer ? (
        <p role="status" className="m-0 text-[length:var(--fs-body-md)] leading-snug" data-testid="login-client">
          {answer === "awaited" ? all.waiting(client) : words.noAccount(client)}
        </p>
      ) : null}
      <EmailField busy={busy} sending={busy && step.at === "start"} onSend={(email) => void sendCode(email)} />
      {out && !busy && answer !== "awaited" ? (
        <ErrorBand
          what={out.what}
          {...(out.code ? { code: out.code } : {})}
          {...(out.onRetry
            ? {
                action: (
                  <QuietButton compact onClick={out.onRetry}>
                    {all.privy.retry}
                  </QuietButton>
                ),
              }
            : {})}
        />
      ) : null}
      {/* The email apart from the other ways, quietly: two hairlines and a small word between them. */}
      <div className="flex items-center gap-3 py-1" aria-hidden="true">
        <span className="h-0 flex-1 border-t-[length:var(--bw-hair)] border-[var(--ink-a12)]" />
        <span className="ah-label ah-label--dim">{words.or}</span>
        <span className="h-0 flex-1 border-t-[length:var(--bw-hair)] border-[var(--ink-a12)]" />
      </div>
      {client ? null : (
        <div className="flex gap-2" role="group" aria-label={words.socials}>
          {google ? <SocialTile name="Google" mark={<GoogleMark />} busy={busy} onPick={() => social("google")} testId="login-google" /> : null}
          <SocialTile name="X" mark={<XMark />} busy={busy} onPick={() => social("twitter")} testId="login-x" />
          <SocialTile name="Farcaster" mark={<FarcasterMark />} busy={busy} onPick={farcaster} testId="login-farcaster" />
          <SocialTile name="Discord" mark={<DiscordMark />} busy={busy} onPick={() => social("discord")} testId="login-discord" />
          <SocialTile name="GitHub" mark={<GitHubMark />} busy={busy} onPick={() => social("github")} testId="login-github" />
        </div>
      )}
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {/* The passkey prompt closed with nobody in, on a device that never had a passkey for aHand:
            the row splits in two of the same kind, trying again and making one, so making one is
            a way among the others and not an error or a link hanging under it. */}
        {client ? null : problem === "passkeyClosed" && !passkeyHere ? (
          <li className="flex gap-2">
            <WayButton mark={<PasskeyMark />} title="Passkey" busy={busy} onPick={passkey} testId="login-passkey" />
            <WayButton mark={<PlusMark />} title={words.newPasskeyShort} label={words.newPasskey} busy={busy} onPick={newPasskey} testId="login-new-passkey" />
          </li>
        ) : (
          <WayRow mark={<PasskeyMark />} title="Passkey" busy={busy} onPick={passkey} testId="login-passkey" />
        )}
        <WayRow
          mark={<WalletMark />}
          title={words.wallet}
          busy={busy && !client}
          onPick={() => (client ? void ask() : found.length > 0 ? setStep({ at: "wallets" }) : app())}
          testId="login-wallet"
          trail={!client && found.length > 0 ? <AppStack apps={found} /> : undefined}
        />
      </ul>
      <Status waiting={waiting} say={say} />
    </div>
  );
}

function Status({ waiting, say }: { waiting: string | undefined; say: string | undefined }) {
  return (
    <>
      {waiting ? (
        <p role="status" className="ah-label m-0" data-testid="login-status">
          {waiting}
        </p>
      ) : null}
      {say ? <ErrorBand what={say} /> : null}
    </>
  );
}

function sayProblem(problem: Exclude<LoginProblem, "passkeyClosed">, all: WalletWords, network: string): string {
  if (problem === "noNetwork") return all.ways.noNetwork(network);
  if (problem === "refused") return all.refused;
  if (problem === "failed") return all.failed;
  return all.ways[problem];
}

/** `sending`: it is the email that is busy, and not another way the person is in. */
function EmailField({ busy, sending, onSend }: { busy: boolean; sending: boolean; onSend: (email: string) => void }) {
  const words = useWalletWords().ways;
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSend((input.current?.value ?? "").trim());
  };
  return (
    <form className="flex flex-col gap-3" onSubmit={submit} noValidate>
      {/* The sheet's top line says what this is and the field shows an address: its name is for a screen reader. */}
      <label htmlFor={id} className="sr-only">
        {words.email}
      </label>
      <input
        ref={input}
        id={id}
        type="email"
        name="email"
        className="ah-input"
        inputMode="email"
        autoComplete="email"
        autoCapitalize="none"
        spellCheck={false}
        placeholder="name@example.com"
        data-testid="login-email"
        disabled={busy}
      />
      <ActButton type="submit" disabled={busy} aria-busy={sending || undefined} data-testid="login-get-code">
        {sending ? words.sending : words.getCode}
      </ActButton>
    </form>
  );
}

function CodeStep({
  email,
  arrived,
  busy,
  account,
  problem,
  note,
  onCode,
  onResend,
  onOtherEmail,
}: {
  email: string;
  /** The person came here by a press, so the field may take the focus (a gallery's case never does). */
  arrived: boolean;
  busy: boolean;
  account: boolean;
  problem?: string | undefined;
  note?: string | undefined;
  onCode: (code: string) => void;
  onResend: () => void;
  onOtherEmail: () => void;
}) {
  const words = useWalletWords().ways;
  const id = useId();
  const [code, setCode] = useState("");
  // The field is where the code goes, typed or pasted: as the step opens, and again after a code that did not fit.
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (arrived && !busy) input.current?.focus({ preventScroll: true });
  }, [arrived, busy]);
  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (code.length === 6) onCode(code);
  };
  // While the code is checked and the account set up, the button says which: the press was heard.
  const pressed = busy && code.length === 6;
  return (
    <form className="flex flex-col gap-4" onSubmit={submit} data-testid="login-ways" data-step="code">
      <h3 className="m-0 text-[length:var(--fs-card-title-sm)] font-bold leading-tight">{words.codeTitle}</h3>
      <p className="m-0 text-[length:var(--fs-body-md)] leading-snug [overflow-wrap:anywhere]">{words.sentTo(email)}</p>
      <label htmlFor={id} className="sr-only">
        {words.code}
      </label>
      <input
        ref={input}
        id={id}
        className="ah-input ah-input--exact text-center tracking-[0.3em]"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]*"
        maxLength={6}
        placeholder="000000"
        value={code}
        disabled={busy}
        data-testid="login-code"
        onChange={(event) => {
          const digits = event.target.value.replace(/\D/g, "").slice(0, 6);
          setCode(digits);
          if (digits.length === 6 && !busy) onCode(digits);
        }}
      />
      <ActButton type="submit" disabled={busy || code.length !== 6} aria-busy={pressed || account || undefined} data-testid="login-enter">
        {account ? words.account : pressed ? words.checking : words.enter}
      </ActButton>
      {problem ? <ErrorBand what={problem} /> : note ? <p role="status" className="ah-label m-0">{note}</p> : null}
      <span className="flex flex-wrap gap-4">
        <QuietButton compact variant="text" disabled={busy} onClick={onResend} data-testid="login-resend">
          {words.resend}
        </QuietButton>
        <QuietButton compact variant="text" disabled={busy} onClick={onOtherEmail}>
          {words.otherEmail}
        </QuietButton>
      </span>
    </form>
  );
}

const ROW = "bg-[var(--sunken)] text-[var(--ink)] rounded-[var(--r-card-sm)] border-[length:var(--bw-state)] border-transparent hover:bg-[var(--sunken-hi)] focus-visible:border-[var(--ink)] disabled:opacity-50";
const TILE = "flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-[var(--r-control)] bg-[var(--paper)] font-extrabold";

/**
 * One way in: the way's own mark (its maker's logo, a found app's own icon), then its name, and at
 * the end what it holds (the icons of the wallets behind it). No emoji: the app's emoji are its own terms.
 */
function WayRow(props: { mark: ReactNode; bare?: boolean; title: string; busy: boolean; onPick: () => void; testId: string; value?: string; trail?: ReactNode | undefined }): ReactNode {
  return (
    <li>
      <WayButton {...props} />
    </li>
  );
}

/** The row's button alone, for two ways side by side in one row. */
function WayButton({ mark, bare = false, title, label, busy, onPick, testId, value, trail }: { mark: ReactNode; bare?: boolean; title: string; label?: string; busy: boolean; onPick: () => void; testId: string; value?: string; trail?: ReactNode | undefined }): ReactNode {
  return (
    <button type="button" aria-label={label} data-testid={testId} data-value={value} disabled={busy} onClick={onPick} className={clsx("flex min-h-[56px] w-full min-w-0 flex-1 items-center gap-3 px-4 py-2 text-left", ROW)}>
      {/* An app's own icon stands bare, in its own shape: a backing under it would fringe its edge. */}
      <span aria-hidden="true" className={bare ? "flex h-8 w-8 shrink-0 items-center justify-center" : TILE}>
        {mark}
      </span>
      <span className="text-[length:var(--fs-card-title-sm)] font-bold leading-tight">{title}</span>
      {trail ? <span className="ml-auto">{trail}</span> : null}
    </button>
  );
}

/** A social account by its logo alone, all of them on one line: the logos are known, their names are said to a screen reader. */
function SocialTile({ name, mark, busy, onPick, testId }: { name: string; mark: ReactNode; busy: boolean; onPick: () => void; testId: string }) {
  return (
    <button type="button" aria-label={name} title={name} data-testid={testId} disabled={busy} onClick={onPick} className={clsx("flex min-h-[56px] flex-1 items-center justify-center", ROW)}>
      <span aria-hidden="true" className={TILE}>
        {mark}
      </span>
    </button>
  );
}

/** A found app's own icon, or its initial when it gave none. */
function AppIcon({ app }: { app: FoundApp }) {
  return app.icon ? <img src={app.icon} alt="" width={32} height={32} className="h-8 w-8 rounded-[22%]" /> : <>{[...app.name][0]}</>;
}

/**
 * The icons of the wallets this browser has, at the end of the wallet row: up to three, then how
 * many more. Side by side, each in its own colours with the corners an app icon has on a phone:
 * no clipping into circles, no ring and no backing under it, which would fringe its edge.
 */
function AppStack({ apps }: { apps: readonly FoundApp[] }) {
  const shown = apps.slice(0, 3);
  const more = apps.length - shown.length;
  return (
    <span aria-hidden="true" className="flex items-center gap-1">
      {shown.map((app) =>
        app.icon ? (
          <img key={app.id} src={app.icon} alt="" width={24} height={24} className="h-6 w-6 rounded-[22%]" />
        ) : (
          <span key={app.id} className="flex h-6 w-6 items-center justify-center rounded-[var(--r-control)] bg-[var(--paper)] text-[length:var(--fs-body-xs)] font-extrabold">
            {[...app.name][0]}
          </span>
        ),
      )}
      {more > 0 ? <span className="ml-1 text-[length:var(--fs-body-xs)] text-[var(--ink-quiet)]">+{more}</span> : null}
    </span>
  );
}

/** A plus, drawn in the theme's ink: a way that makes something new. */
function PlusMark() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

/** A wallet, drawn in the theme's ink: the row stands for every wallet, so it carries no one maker's logo. */
function WalletMark() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
      <path d="M4 7.5A2.5 2.5 0 0 1 6.5 5H18v3" />
      <rect x="4" y="8" width="16" height="11" rx="2" />
      <path d="M16 13.5h1.5" strokeLinecap="round" />
    </svg>
  );
}

const MARK = "h-5 w-5";

/** Google's "G", in its four colours, as Google's own sign-in button draws it. */
function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" className={MARK}>
      <path fill={BRAND_HEX.googleRed} d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill={BRAND_HEX.googleBlue} d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill={BRAND_HEX.googleYellow} d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill={BRAND_HEX.googleGreen} d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

/** X's mark, in the ink of the theme (simple-icons, CC0). */
function XMark() {
  return (
    <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="currentColor">
      <path d="M14.234 10.162 22.977 0h-2.072l-7.591 8.824L7.251 0H.258l9.168 13.343L.258 24H2.33l8.016-9.318L16.749 24h6.993zm-2.837 3.299-.929-1.329L3.076 1.56h3.182l5.965 8.532.929 1.329 7.754 11.09h-3.182z" />
    </svg>
  );
}

/** The passkey symbol, a person and a key, as operating systems show it (Material Symbols "passkey", Apache-2.0). */
function PasskeyMark() {
  return (
    <svg viewBox="0 -960 960 960" className="h-6 w-6" fill="currentColor">
      <path d="M180-160q-24.75 0-42.37-17.63Q120-195.25 120-220v-34q0-38 19-65t49-41q67-30 128.5-45T440-420q21 0 42 1.5t42 5.5q8 2 12 7.19t4 12.81q0 50 23 93.5t64 71.5q6.07 3.97 9.53 9.91Q640-212.14 640-205v15q0 12.75-8.62 21.37Q622.75-160 610-160H180Zm260-340q-63 0-106.5-43.5T290-650q0-63 43.5-106.5T440-800q63 0 106.5 43.5T590-650q0 63-43.5 106.5T440-500Zm328.5 115.5Q780-396 780-413t-11.5-28.5Q757-453 740-453t-28.5 11.5Q700-430 700-413t11.5 28.5Q723-373 740-373t28.5-11.5ZM749-24l-44.76-44.76Q702-71 700-79v-179.86Q656-272 628-308.5T600-393q0-58 41-99t99-41q58 0 99 41t41 99q0 45-25.5 80T790-263l39 39q5 4.64 5 10.82 0 6.18-5 11.18l-38 38q-5 4.64-5 10.82 0 6.18 5 11.18l38 38q5 4.64 5 10.82Q834-87 829-82l-58 58q-4.64 5-10.82 5Q754-19 749-24Z" />
    </svg>
  );
}

/**
 * WalletConnect's mark, in its own blue on the row that opens every crypto app: the list it opens
 * reaches an app on another device through WalletConnect (simple-icons, CC0).
 */
function WalletConnectMark() {
  return (
    <svg viewBox="0 0 24 24" className={MARK} fill={BRAND_HEX.walletConnect}>
      <path d="M4.913 7.519c3.915-3.831 10.26-3.831 14.174 0l.471.461a.483.483 0 0 1 0 .694l-1.611 1.577a.252.252 0 0 1-.354 0l-.649-.634c-2.73-2.673-7.157-2.673-9.887 0l-.694.68a.255.255 0 0 1-.355 0L4.397 8.719a.482.482 0 0 1 0-.693l.516-.507Zm17.506 3.263 1.434 1.404a.483.483 0 0 1 0 .694l-6.466 6.331a.508.508 0 0 1-.709 0l-4.588-4.493a.126.126 0 0 0-.178 0l-4.589 4.493a.508.508 0 0 1-.709 0L.147 12.88a.483.483 0 0 1 0-.694l1.434-1.404a.508.508 0 0 1 .709 0l4.589 4.493c.05.048.129.048.178 0l4.589-4.493a.508.508 0 0 1 .709 0l4.589 4.493c.05.048.128.048.178 0l4.589-4.493a.507.507 0 0 1 .708 0Z" />
    </svg>
  );
}

/** Farcaster's mark, in its own purple (simple-icons, CC0). */
function FarcasterMark() {
  return (
    <svg viewBox="0 0 24 24" className={MARK} fill={BRAND_HEX.farcaster}>
      <path d="M18.24.24H5.76C2.5789.24 0 2.8188 0 6v12c0 3.1811 2.5789 5.76 5.76 5.76h12.48c3.1812 0 5.76-2.5789 5.76-5.76V6C24 2.8188 21.4212.24 18.24.24m.8155 17.1662v.504c.2868-.0256.5458.1905.5439.479v.5688h-5.1437v-.5688c-.0019-.2885.2576-.5047.5443-.479v-.504c0-.22.1525-.402.358-.458l-.0095-4.3645c-.1589-1.7366-1.6402-3.0979-3.4435-3.0979-1.8038 0-3.2846 1.3613-3.4435 3.0979l-.0096 4.3578c.2276.0424.5318.2083.5395.4648v.504c.2863-.0256.5457.1905.5438.479v.5688H4.3915v-.5688c-.0019-.2885.2575-.5047.5438-.479v-.504c0-.2529.2011-.4548.4536-.4724v-7.895h-.4905L4.2898 7.008l2.6405-.0005V5.0419h9.9495v1.9656h2.8219l-.6091 2.0314h-.4901v7.8949c.2519.0177.453.2195.453.4724" />
    </svg>
  );
}

/** Discord's mark, in its own blurple (simple-icons, CC0). */
function DiscordMark() {
  return (
    <svg viewBox="0 0 24 24" className={MARK} fill={BRAND_HEX.discord}>
      <path d="M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z" />
    </svg>
  );
}

/** GitHub's mark, in the ink of the theme (simple-icons, CC0). */
function GitHubMark() {
  return (
    <svg viewBox="0 0 24 24" className={MARK} fill="currentColor">
      <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
    </svg>
  );
}

