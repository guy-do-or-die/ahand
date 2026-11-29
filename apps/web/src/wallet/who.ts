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
