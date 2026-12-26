import { useEffect, useSyncExternalStore } from "react";

import { config } from "../config";
import { connectedKeptByPrivy } from "./state";

/**
 * Whether aHand pays the gas now, asked of the site's sponsor server (docs/sponsor.md) by a screen
 * that would send something it pays for. A server that has no key, has spent its day or does not answer
 * in time says no, and the screen then speaks of the cost as it does anywhere else.
 */
const KEPT_MS = 60_000;
const WAIT_MS = 3_000;
/** What aHand pays for: a day keeps some room for thanks alone, and the server may be closed to new Hands first. */
export type What = "raise" | "thank";
type Open = Readonly<Record<What, boolean>>;
const CLOSED: Open = { raise: false, thank: false };
/** What the server says to everybody, kept a while. */
let asked: Promise<Open> | undefined;
let open = CLOSED;
let forget: ReturnType<typeof setTimeout> | undefined;
/** Until when this person was turned down, by kind: the server says "open" to everybody and no to them. */
const refused: Record<What, number> = { raise: 0, thank: 0 };
/**
 * The day (UTC) this person had their free raise in this tab: the server pays for one a day, so no
 * screen says "free" for another before the next day. A thanks is counted by its Hand, never by the day.
 */
let raisedOn: string | undefined;
const listeners = new Set<() => void>();

const today = () => new Date().toISOString().slice(0, 10);
const tell = () => {
  for (const listener of [...listeners]) listener();
};
function openTo(what: What, answer: Open): boolean {
  return answer[what] && Date.now() >= refused[what] && !(what === "raise" && raisedOn === today());
}

function say(answer: Open): void {
  const changed = open.raise !== answer.raise || open.thank !== answer.thank;
  open = answer;
  if (changed) tell();
}

function keep(answer: Promise<Open>): Promise<Open> {
  asked = answer;
  clearTimeout(forget);
  forget = setTimeout(() => (asked = undefined), KEPT_MS);
  void answer.then((now) => {
    if (asked === answer) say(now);
  });
  return answer;
}

function sponsorOpen(): Promise<Open> {
  if (asked) return asked;
  const quiet = new AbortController();
  const late = setTimeout(() => quiet.abort(), WAIT_MS);
  return keep(
    fetch("/api/sponsor", { credentials: "omit", cache: "no-store", signal: quiet.signal })
      .then(async (answer) => {
        if (!answer.ok) return CLOSED;
        const { raise, thank } = (await answer.json()) as { raise?: unknown; thank?: unknown };
        return { raise: raise === true, thank: thank === true };
      })
      .catch(() => CLOSED)
      .finally(() => clearTimeout(late)),
  );
}

/**
 * The server turned this person down for `what`: no screen says it is free for a while, whatever the
 * server says to everybody. `theirs`: they had the day's raise, and the next one of the day is theirs to pay.
 */
export function notFree(what: What, theirs = false): void {
  refused[what] = Date.now() + KEPT_MS;
  if (theirs && what === "raise") raisedOn = today();
  tell();
}

/** aHand paid for it: after a raise, the day's one is had. */
export function freeUsed(what: What): void {
  if (what !== "raise") return;
  raisedOn = today();
  tell();
}

/** The same, asked at the press: the account may have come in by that very press, after the screen last read it. */
export async function freeNow(what: What): Promise<boolean> {
  return config.sponsor === true && (await connectedKeptByPrivy().catch(() => false)) && openTo(what, await sponsorOpen());
}

/** `could`: the screen has something aHand could pay for, and an account that can take it. */
export function useFree(could: boolean, what: What): boolean {
  const ask = could && config.sponsor === true;
  const now = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => openTo(what, open),
    () => false,
  );
  useEffect(() => {
    if (ask) void sponsorOpen();
  }, [ask]);
  return ask && now;
}

/** For tests: forgets what the server said and whom it turned down. */
export function forgetFree(): void {
  asked = undefined;
  open = CLOSED;
  refused.raise = refused.thank = 0;
  raisedOn = undefined;
  clearTimeout(forget);
}
