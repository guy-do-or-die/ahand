import { useEffect, useSyncExternalStore } from "react";

import { config } from "../config";
import { deviceClock } from "../store/db";
import { connectedKeptByPrivy } from "./state";
import { topUp, topUpAccount } from "./topup";

/**
 * Whether aHand pays the gas now, asked of the site's sponsor server (docs/sponsor.md) by a screen
 * that would send something it pays for. A server that has no key, has spent its day or does not answer
 * in time says no, and the screen then speaks of the cost as it does anywhere else. Only the server's
 * own answer is kept a while: one that did not come in time is asked again at the next screen or press,
 * since the server's first answer may wait for a silent node.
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
/** This person was turned down a while, by kind: the server says "open" to everybody and no to them. */
const refused: Record<What, ReturnType<typeof setTimeout> | undefined> = { raise: undefined, thank: undefined };
/**
 * The day (UTC) this person had their free raise in this tab: the server pays for one a day, so no
 * screen says "free" for another before the next day. A thanks is counted by its Hand, never by the day.
 */
let raisedOn: string | undefined;
const listeners = new Set<() => void>();

/** The server's day is its own clock's, in UTC; the device's is near enough to say when the next one comes. */
const today = () => new Date(deviceClock()).toISOString().slice(0, 10);
const tell = () => {
  for (const listener of [...listeners]) listener();
};
function openTo(what: What, answer: Open): boolean {
  return answer[what] && refused[what] === undefined && !(what === "raise" && raisedOn === today());
}

function say(answer: Open): void {
  const changed = open.raise !== answer.raise || open.thank !== answer.thank;
  open = answer;
  if (changed) tell();
}

function keep(answer: Promise<{ open: Open; kept: boolean }>): Promise<Open> {
  const told = answer.then(({ open }) => open);
  asked = told;
  clearTimeout(forget);
  forget = setTimeout(() => (asked = undefined), KEPT_MS);
  void answer.then(({ open, kept }) => {
    if (asked !== told) return;
    say(open);
    if (kept) return;
    asked = undefined;
    clearTimeout(forget);
  });
  return told;
}

function sponsorOpen(): Promise<Open> {
  if (asked) return asked;
  const quiet = new AbortController();
  const late = setTimeout(() => quiet.abort(), WAIT_MS);
  return keep(
    fetch("/api/sponsor", { credentials: "omit", cache: "no-store", signal: quiet.signal })
      .then(async (answer) => {
        if (!answer.ok) return { open: CLOSED, kept: false };
        const { raise, thank } = (await answer.json()) as { raise?: unknown; thank?: unknown };
        return { open: { raise: raise === true, thank: thank === true }, kept: typeof raise === "boolean" && typeof thank === "boolean" };
      })
      .catch(() => ({ open: CLOSED, kept: false }))
      .finally(() => clearTimeout(late)),
  );
}

/**
 * The server turned this person down for `what`: no screen says it is free for a while, whatever the
 * server says to everybody. `theirs`: they had the day's raise, and the next one of the day is theirs to pay.
 */
export function notFree(what: What, theirs = false): void {
  clearTimeout(refused[what]);
  refused[what] = setTimeout(() => {
    refused[what] = undefined;
    tell();
  }, KEPT_MS);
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
  return config.sponsor === true && (topUpAccount() || (await connectedKeptByPrivy().catch(() => false))) && openTo(what, await sponsorOpen());
}

/**
 * At the press: whether this send goes at aHand's cost. `told`: the line under the button said it is
 * free. `could`: the send is of a kind aHand pays for. Told free and not free now, it is "not-free",
 * and the screen stops with nothing sent: a person told that it is free is never charged by that press.
 */
export async function freeAtPress(what: What, told: boolean, could: boolean): Promise<boolean | "not-free"> {
  const now = could && (await freeNow(what));
  // Inside a Farcaster phone app aHand puts the ether on the address, and the person sends as anywhere else (topup.ts).
  if (now && topUpAccount()) {
    if (await topUp(what)) {
      freeUsed(what);
      return false;
    }
    if (!told) return false;
    notFree(what, true);
    return "not-free";
  }
  if (!told || now) return now;
  notFree(what);
  return "not-free";
}

/** Whether aHand may pay for this account's Hands with no reward: a wallet Privy keeps, or a Farcaster phone app's own (topup.ts). */
export function freeAccount(wallet: { email?: boolean; status: string }): boolean {
  return wallet.email === true || (wallet.status === "connected" && topUpAccount());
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
  for (const what of ["raise", "thank"] as const) {
    clearTimeout(refused[what]);
    refused[what] = undefined;
  }
  raisedOn = undefined;
  clearTimeout(forget);
}
