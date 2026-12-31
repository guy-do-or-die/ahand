import { useSyncExternalStore } from "react";
import type { Address } from "viem";

/**
 * Who is connected, for the frame alone (the header's own button). It imports nothing of the
 * wallet layer and starts nothing: the layer itself (state.ts) writes here whenever its
 * connection changes, so a page that never needed an account loads no wallet code because its
 * header shows one. Until the layer has started, nobody is connected as far as the frame knows.
 */
let who: Address | undefined;
const listeners = new Set<() => void>();

/** Called when the account that is in changes, with the one that left (if any) and the one that is in now. */
const leavers = new Set<(left: Address | undefined, now: Address | undefined) => void>();

export function setWho(address: Address | undefined): void {
  if (who === address) return;
  const left = who;
  who = address;
  for (const listener of [...listeners]) listener();
  // Each on its own: one that fails must not keep the others from letting go of the account.
  for (const leaver of [...leavers]) {
    try {
      leaver(left, address);
    } catch {
      // nothing to do for it here: the others still let go
    }
  }
}

/**
 * Tells `listener` whenever the account that is in changes: logged out, session found gone, or
 * another account in its place. Whatever a tab holds for an account alone (its keys, its open
 * inbox, its words in memory) is let go of there, so "Log out" leaves nothing of it behind.
 * Returns how to stop, for a screen that goes.
 */
export function onWhoChange(listener: (left: Address | undefined, now: Address | undefined) => void): () => void {
  leavers.add(listener);
  return () => void leavers.delete(listener);
}

const outs = new Set<(who: Address | undefined) => void>();

/** "Log out" was pressed, in this tab or in another one (state.ts), by the person whose account `address` is. */
export function loggedOut(address: Address | undefined): void {
  for (const listener of [...outs]) {
    try {
      listener(address);
    } catch {
      // nothing to do for it here: the others still let go
    }
  }
}

/**
 * Tells `listener` when somebody logged out, and only then: an account also leaves by itself (a
 * wallet that locked, a session that ran out) and may be back in a moment, so what is to be waited
 * with for that account is let go of here and not in `onWhoChange`. Returns how to stop.
 */
export function onLogOut(listener: (address: Address | undefined) => void): () => void {
  outs.add(listener);
  return () => void outs.delete(listener);
}

/**
 * Tells `listener` when what is typed on a screen is not to be left for the next person: somebody
 * logged out, or another account came in than the last one since the screen opened. One that only
 * fell away and is back finds its words, and those typed before anyone was in are the next
 * account's to come. Returns how to stop.
 */
export function onPersonGone(listener: () => void): () => void {
  let last = who?.toLowerCase();
  const outs = onLogOut((address) => {
    // Another account's log out in another tab is not this one's.
    if (last && address && last !== address.toLowerCase()) return;
    last = undefined;
    listener();
  });
  const changes = onWhoChange((_left, now) => {
    if (!now) return;
    const before = last;
    last = now.toLowerCase();
    if (before && before !== last) listener();
  });
  return () => (outs(), changes());
}

/** The account that is in now, for code outside a component. */
export function whoNow(): Address | undefined {
  return who;
}

let byClient = false;

/** Whether the account that is in is a Farcaster client's own (state.ts), set before `setWho`. */
export function setByClient(yes: boolean): void {
  byClient = yes;
}

/** Whether the account that is in is a Farcaster client's own: inside one it may also be a person's who logged in by email. */
export function whoByClient(): boolean {
  return byClient;
}

let usdcPayer: Address | undefined;
const payerListeners = new Set<() => void>();

/** The connected account when it pays gas in USDC (state.ts `usdcGas`), else undefined. */
export function setUsdcPayer(address: Address | undefined): void {
  if (usdcPayer === address) return;
  usdcPayer = address;
  for (const listener of [...payerListeners]) listener();
}

/** The account that pays gas in USDC now, if any: the screens price an action in USDC for it. */
export function useUsdcPayer(): Address | undefined {
  return useSyncExternalStore(
    (listener) => {
      payerListeners.add(listener);
      return () => payerListeners.delete(listener);
    },
    () => usdcPayer,
    () => undefined,
  );
}

export function useWho(): Address | undefined {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => who,
    () => undefined,
  );
}

/**
 * Whether someone is on their way back in: this browser holds the mark of a Privy session
 * (privy-mark.ts) or of a browser wallet (wallet-mark.ts) and the app is letting them in without a window, which takes a moment after the
 * page loads. Until that ends nobody is connected, yet the page must not tell a person who is
 * logged in to log in: the frame draws no "Log in", and a screen that waits for the account says
 * it is opening. main.tsx sets it around the restore; false again whether it let them in or not.
 */
let comingBack = false;

export function setComingBack(on: boolean): void {
  if (comingBack === on) return;
  comingBack = on;
  for (const listener of [...listeners]) listener();
}

export function useComingBack(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => comingBack,
    () => false,
  );
}
