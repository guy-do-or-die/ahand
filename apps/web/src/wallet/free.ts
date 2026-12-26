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
type What = "raise" | "thank";
type Open = Readonly<Record<What, boolean>>;
const CLOSED: Open = { raise: false, thank: false };
let asked: Promise<Open> | undefined;
let open = CLOSED;
let forget: ReturnType<typeof setTimeout> | undefined;
/** The person had their day's share: the server says "open" to everybody and no to them, so this tab asks no more. */
let hadTheirs = false;
const listeners = new Set<() => void>();

function say(answer: Open): void {
  if (open.raise === answer.raise && open.thank === answer.thank) return;
  open = answer;
  for (const listener of [...listeners]) listener();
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
  if (hadTheirs) return Promise.resolve(CLOSED);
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

/** The server turned this person down: no screen says "free" for a while, whatever the server says to everybody. `theirs`: they had their share of the day. */
export function notFree(theirs = false): void {
  hadTheirs ||= theirs;
  void keep(Promise.resolve(CLOSED));
  say(CLOSED);
}

/** The same, asked at the press: the account may have come in by that very press, after the screen last read it. */
export async function freeNow(what: What): Promise<boolean> {
  return config.sponsor === true && (await connectedKeptByPrivy().catch(() => false)) && (await sponsorOpen())[what];
}

/** `could`: the screen has something aHand could pay for, and an account that can take it. */
export function useFree(could: boolean, what: What): boolean {
  const ask = could && config.sponsor === true;
  const now = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => open[what],
    () => false,
  );
  useEffect(() => {
    if (ask) void sponsorOpen();
  }, [ask]);
  return ask && now;
}
