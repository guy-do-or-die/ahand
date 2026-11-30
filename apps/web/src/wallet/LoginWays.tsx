import { useId, useRef, useState, type FormEvent, type ReactNode } from "react";

import { clsx } from "../lib/clsx";
import { ActButton, ErrorBand, QuietButton } from "../ui";
import { useWalletWords, type WalletWords } from "./words";

/**
 * The app's own first screen of logging in: every way in, in the app's words, font and language.
 * Privy still does the work behind each one (its headless hooks, privy-host.tsx), but nothing of
 * Privy's is drawn here: the email and its code are typed on this screen, Google and X leave the
 * page from a press here, a passkey is the device's own prompt. A crypto app found in this
 * browser is pressed here and answers in its own window; the "Wallet" row opens Privy's list of
 * every app, which Privy translates.
 *
 * Pure: what each press does is `actions`, so the gallery can show every step without Privy.
 *
 * Two layouts, for the owner to choose between:
 *   - "email-first": the email field stands first, the other ways under it;
 *   - "list": every way is one row of the same weight, and the email's field opens from its row.
 */

export type LoginLayout = "email-first" | "list";

/** A crypto app this browser announced (EIP-6963), with the name and icon it gave itself. */
export interface FoundApp {
  id: string;
  name: string;
  icon?: string;
}

export type SocialWay = "google" | "twitter";

/** Where logging in stands on this screen. */
export type LoginStep =
  | { at: "start" }
  | { at: "email" }
  | { at: "code"; email: string }
  | { at: "away"; to: SocialWay }
  | { at: "passkey" }
  | { at: "app"; name?: string };

export type LoginProblem = "emailBad" | "sendFailed" | "codeWrong" | "codeSpent" | "passkeyNone" | "refused" | "failed";

export interface LoginActions {
  /** Sends a code to this email; resolves once it is sent. */
  sendCode(email: string): Promise<void>;
  /** Logs in with the code from the email; resolves once the person is in. */
  submitCode(code: string): Promise<void>;
  /** Leaves the page for Google or X; resolves only if the page stays (it normally does not). */
  social(way: SocialWay): Promise<void>;
  /** The device's passkey prompt; resolves once the person is in. */
  passkey(): Promise<void>;
  /** A new account with a new passkey on this device; resolves once the person is in. */
  newPasskey(): Promise<void>;
  /** A crypto app: one found here, or (no app) Privy's list of every app. Resolves once the person is in. */
  app(found?: FoundApp): Promise<void>;
}

/** What was pressed: the same refusal means something else for each. */
export type LoginAct = "send" | "code" | "social" | "passkey" | "newPasskey" | "app";

/** What a failed action says: the refusals the screen knows by name, anything else "failed". */
export function problemOf(error: unknown, act: LoginAct): LoginProblem {
  const text = error instanceof Error ? `${error.name} ${error.message} ${String((error as { privyErrorCode?: unknown }).privyErrorCode ?? "")}` : String(error);
  // The device's passkey prompt closed, or held no passkey for this site: the browser says the same for both.
  if (act === "passkey") return "passkeyNone";
  if (act === "code") return /max|attempts|too many/i.test(text) ? "codeSpent" : "codeWrong";
  if (act === "send") return "sendFailed";
  return /user ?rejected|cancel|closed|exited/i.test(text) ? "refused" : "failed";
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface LoginWaysProps {
  layout: LoginLayout;
  actions: LoginActions;
  /** Crypto apps this browser announced. */
  found: readonly FoundApp[];
  /** Google refuses to log in inside an app's own browser (a messenger's), so it is not offered there. */
  google: boolean;
  /** Called once the person is in. */
  onIn: () => void;
  /** Where to start: the gallery shows each step. */
  initial?: LoginStep;
  initialProblem?: LoginProblem;
}

export function LoginWays({ layout, actions, found, google, onIn, initial, initialProblem }: LoginWaysProps) {
  const words = useWalletWords().ways;
  const all = useWalletWords();
  const [step, setStep] = useState<LoginStep>(initial ?? { at: "start" });
  const [problem, setProblem] = useState<LoginProblem | undefined>(initialProblem);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | undefined>();

  async function run(kind: LoginAct, next: LoginStep, act: () => Promise<void>, back: LoginStep = step): Promise<boolean> {
    setBusy(true);
    setProblem(undefined);
    setNote(undefined);
    setStep(next);
    try {
      await act();
      return true;
    } catch (error) {
      setProblem(problemOf(error, kind));
      setStep(back);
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
    await run("send", { at: "code", email }, () => actions.sendCode(email), step);
  };

  const social = (way: SocialWay) => void run("social", { at: "away", to: way }, () => actions.social(way));
  const passkey = () => void run("passkey", { at: "passkey" }, () => actions.passkey()).then((ok) => ok && onIn());
  const newPasskey = () => void run("newPasskey", { at: "passkey" }, () => actions.newPasskey()).then((ok) => ok && onIn());
  const app = (option?: FoundApp) => void run("app", option ? { at: "app", name: option.name } : { at: "app" }, () => actions.app(option)).then((ok) => ok && onIn());

  const say = problem ? sayProblem(problem, all) : undefined;

  if (step.at === "code") {
    return (
      <CodeStep
        email={step.email}
        busy={busy}
        problem={say}
        note={note}
        onCode={(code) => void run("code", step, () => actions.submitCode(code), step).then((ok) => ok && onIn())}
        onResend={() =>
          void run("send", step, () => actions.sendCode(step.email), step).then((ok) => {
            if (ok) setNote(words.resent);
          })
        }
        onOtherEmail={() => {
          setProblem(undefined);
          setStep(layout === "list" ? { at: "email" } : { at: "start" });
        }}
      />
    );
  }

  const waiting = step.at === "away" ? words.away(step.to === "google" ? "Google" : "X") : step.at === "passkey" ? words.passkeyWait : step.at === "app" && step.name ? all.waiting(step.name) : undefined;
  const emailOpen = layout === "email-first" || step.at === "email";

  return (
    <div className="flex flex-col gap-5" data-testid="login-ways" data-layout={layout} data-step={step.at}>
      {emailOpen ? (
        <EmailField busy={busy} onSend={(email) => void sendCode(email)} {...(layout === "list" ? { onBack: () => setStep({ at: "start" }) } : {})} />
      ) : null}
      {layout === "email-first" ? <span className="ah-label">{words.or}</span> : null}
      {layout === "list" && step.at === "email" ? null : (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {layout === "list" ? <WayRow mark={<EmailMark />} title={words.email} busy={busy} onPick={() => setStep({ at: "email" })} testId="login-email-row" /> : null}
          {google ? <WayRow mark={<GoogleMark />} title="Google" busy={busy} onPick={() => social("google")} testId="login-google" /> : null}
          <WayRow mark={<XMark />} title="X" busy={busy} onPick={() => social("twitter")} testId="login-x" />
          <WayRow mark={<PasskeyMark />} title="Passkey" busy={busy} onPick={passkey} testId="login-passkey" />
          {found.map((option) => (
            <WayRow
              key={option.id}
              mark={option.icon ? <img src={option.icon} alt="" width={32} height={32} className="h-8 w-8 rounded-[var(--r-control)]" /> : [...option.name][0]}
              title={option.name}
              busy={busy}
              onPick={() => app(option)}
              testId="login-app"
              value={option.id}
            />
          ))}
          <WayRow mark={<WalletConnectMark />} title={words.wallet} busy={busy} onPick={() => app()} testId="login-wallet" />
        </ul>
      )}
      {waiting ? (
        <p role="status" className="ah-label m-0">
          {waiting}
        </p>
      ) : null}
      {say ? <ErrorBand what={say} /> : null}
      {/* No passkey here yet: the same press makes one, and with it a new account. */}
      {problem === "passkeyNone" ? (
        <ActButton disabled={busy} onClick={newPasskey} data-testid="login-new-passkey">
          {words.newPasskey}
        </ActButton>
      ) : null}
      <p className="ah-label ah-label--dim m-0">{words.via}</p>
    </div>
  );
}

function sayProblem(problem: LoginProblem, all: WalletWords): string {
  if (problem === "refused") return all.refused;
  if (problem === "failed") return all.failed;
  return all.ways[problem];
}

function EmailField({ busy, onSend, onBack }: { busy: boolean; onSend: (email: string) => void; onBack?: () => void }) {
  const words = useWalletWords().ways;
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSend((input.current?.value ?? "").trim());
  };
  return (
    <form className="flex flex-col gap-3" onSubmit={submit} noValidate>
      <label htmlFor={id} className="ah-label">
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
      <ActButton type="submit" disabled={busy} data-testid="login-get-code">
        {words.getCode}
      </ActButton>
      <p className="ah-label ah-label--dim m-0">{words.noPassword}</p>
      {onBack ? (
        <QuietButton compact variant="text" className="self-start" onClick={onBack}>
          {words.otherWay}
        </QuietButton>
      ) : null}
    </form>
  );
}

function CodeStep({
  email,
  busy,
  problem,
  note,
  onCode,
  onResend,
  onOtherEmail,
}: {
  email: string;
  busy: boolean;
  problem?: string | undefined;
  note?: string | undefined;
  onCode: (code: string) => void;
  onResend: () => void;
  onOtherEmail: () => void;
}) {
  const words = useWalletWords().ways;
  const id = useId();
  const [code, setCode] = useState("");
  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (code.length === 6) onCode(code);
  };
  return (
    <form className="flex flex-col gap-4" onSubmit={submit} data-testid="login-ways" data-step="code">
      <h3 className="m-0 text-[length:var(--fs-card-title-sm)] font-bold leading-tight">{words.codeTitle}</h3>
      <p className="m-0 text-[length:var(--fs-body-md)] leading-snug">{words.sentTo(email)}</p>
      <label htmlFor={id} className="sr-only">
        {words.code}
      </label>
      <input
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
      <ActButton type="submit" disabled={busy || code.length !== 6} data-testid="login-enter">
        {words.enter}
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

/**
 * One way in: the way's own mark (its brand's logo, a found app's own icon, or its initial when it
 * gave none), then its name. No emoji here: the app's emoji are its own terms.
 */
function WayRow({ mark, title, busy, onPick, testId, value }: { mark: ReactNode; title: string; busy: boolean; onPick: () => void; testId: string; value?: string }): ReactNode {
  return (
    <li>
      <button
        type="button"
        data-testid={testId}
        data-value={value}
        disabled={busy}
        onClick={onPick}
        className={clsx(
          "flex min-h-[56px] w-full items-center gap-3 rounded-[var(--r-card-sm)] border-[length:var(--bw-state)] border-transparent bg-[var(--sunken)] px-4 py-2 text-left text-[var(--ink)]",
          "hover:bg-[var(--sunken-hi)] focus-visible:border-[var(--ink)] disabled:opacity-50",
        )}
      >
        <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-[var(--r-control)] bg-[var(--paper)] font-extrabold">
          {mark}
        </span>
        <span className="text-[length:var(--fs-card-title-sm)] font-bold leading-tight">{title}</span>
      </button>
    </li>
  );
}

const MARK = "h-5 w-5";

/** Google's "G", in its four colours, as Google's own sign-in button draws it. */
function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" className={MARK}>
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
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
 * WalletConnect's mark, in its own blue, on the row that opens every crypto app: the list it opens
 * reaches an app on another device through WalletConnect (simple-icons, CC0).
 */
function WalletConnectMark() {
  return (
    <svg viewBox="0 0 24 24" className={MARK} fill="#3B99FC">
      <path d="M4.913 7.519c3.915-3.831 10.26-3.831 14.174 0l.471.461a.483.483 0 0 1 0 .694l-1.611 1.577a.252.252 0 0 1-.354 0l-.649-.634c-2.73-2.673-7.157-2.673-9.887 0l-.694.68a.255.255 0 0 1-.355 0L4.397 8.719a.482.482 0 0 1 0-.693l.516-.507Zm17.506 3.263 1.434 1.404a.483.483 0 0 1 0 .694l-6.466 6.331a.508.508 0 0 1-.709 0l-4.588-4.493a.126.126 0 0 0-.178 0l-4.589 4.493a.508.508 0 0 1-.709 0L.147 12.88a.483.483 0 0 1 0-.694l1.434-1.404a.508.508 0 0 1 .709 0l4.589 4.493c.05.048.129.048.178 0l4.589-4.493a.508.508 0 0 1 .709 0l4.589 4.493c.05.048.128.048.178 0l4.589-4.493a.507.507 0 0 1 .708 0Z" />
    </svg>
  );
}

/** An envelope, for the email's row in the list layout. */
function EmailMark() {
  return (
    <svg viewBox="0 0 24 24" className={MARK} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3.5 6.5 8.5 7 8.5-7" />
    </svg>
  );
}
