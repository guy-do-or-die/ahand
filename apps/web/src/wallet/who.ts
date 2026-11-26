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

export function setWho(address: Address | undefined): void {
  if (who === address) return;
  who = address;
  for (const listener of [...listeners]) listener();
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
 * Whether someone is on their way back in: this browser holds the mark of a session
 * (privy-mark.ts) and the app is letting them in without a window, which takes a moment after the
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
