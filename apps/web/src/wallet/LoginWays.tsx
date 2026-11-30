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
  /** A crypto app: one found here, or (no app) Privy's list of every app. Resolves once the person is in. */
  app(found?: FoundApp): Promise<void>;
}

/** What was pressed: the same refusal means something else for each. */
export type LoginAct = "send" | "code" | "social" | "passkey" | "app";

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
          {layout === "list" ? <WayRow mark="@" title={words.email} busy={busy} onPick={() => setStep({ at: "email" })} testId="login-email-row" /> : null}
          {google ? <WayRow mark="G" title="Google" busy={busy} onPick={() => social("google")} testId="login-google" /> : null}
          <WayRow mark="X" title="X" busy={busy} onPick={() => social("twitter")} testId="login-x" />
          <WayRow mark="🔑" title="Passkey" busy={busy} onPick={passkey} testId="login-passkey" />
          {found.map((option) => (
            <WayRow key={option.id} mark={option.name} {...(option.icon ? { icon: option.icon } : {})} title={option.name} busy={busy} onPick={() => app(option)} testId="login-app" value={option.id} />
          ))}
          <WayRow mark="👛" title={words.wallet} busy={busy} onPick={() => app()} testId="login-wallet" />
        </ul>
      )}
      {waiting ? (
        <p role="status" className="ah-label m-0">
          {waiting}
        </p>
      ) : null}
      {say ? <ErrorBand what={say} /> : null}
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

function WayRow({ mark, icon, title, busy, onPick, testId, value }: { mark: string; icon?: string; title: string; busy: boolean; onPick: () => void; testId: string; value?: string }): ReactNode {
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
        {icon ? (
          <img src={icon} alt="" width={32} height={32} className="h-8 w-8 shrink-0 rounded-[var(--r-control)]" />
        ) : (
          <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--r-control)] bg-[var(--paper)] font-extrabold">
            {[...mark][0]}
          </span>
        )}
        <span className="text-[length:var(--fs-card-title-sm)] font-bold leading-tight">{title}</span>
      </button>
    </li>
  );
}
