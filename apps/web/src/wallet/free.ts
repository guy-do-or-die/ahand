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
let asked: Promise<boolean> | undefined;
let open = false;
let forget: ReturnType<typeof setTimeout> | undefined;
/** The person had their day's share: the server says "open" to everybody and no to them, so this tab asks no more. */
let hadTheirs = false;
const listeners = new Set<() => void>();

function say(answer: boolean): void {
  if (open === answer) return;
  open = answer;
  for (const listener of [...listeners]) listener();
}

function keep(answer: Promise<boolean>): Promise<boolean> {
  asked = answer;
  clearTimeout(forget);
  forget = setTimeout(() => (asked = undefined), KEPT_MS);
  void answer.then((now) => {
    if (asked === answer) say(now);
  });
  return answer;
}

function sponsorOpen(): Promise<boolean> {
  if (hadTheirs) return Promise.resolve(false);
  if (asked) return asked;
  const quiet = new AbortController();
  const late = setTimeout(() => quiet.abort(), WAIT_MS);
  return keep(
    fetch("/api/sponsor", { credentials: "omit", cache: "no-store", signal: quiet.signal })
      .then(async (answer) => answer.ok && ((await answer.json()) as { open?: unknown }).open === true)
      .catch(() => false)
      .finally(() => clearTimeout(late)),
  );
}

/** The server turned this person down: no screen says "free" for a while, whatever the server says to everybody. `theirs`: they had their share of the day. */
export function notFree(theirs = false): void {
  hadTheirs ||= theirs;
  void keep(Promise.resolve(false));
  say(false);
}

/** The same, asked at the press: the account may have come in by that very press, after the screen last read it. */
export async function freeNow(): Promise<boolean> {
  return config.sponsor === true && (await connectedKeptByPrivy().catch(() => false)) && sponsorOpen();
}

/** `could`: the screen has something aHand could pay for, and an account that can take it. */
export function useFree(could: boolean): boolean {
  const ask = could && config.sponsor === true;
  const now = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => open,
    () => false,
  );
  useEffect(() => {
    if (ask) void sponsorOpen();
  }, [ask]);
  return ask && now;
}
