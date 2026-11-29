import { useEffect, useState } from "react";

import { config } from "./config";
import { makeShort, type Short } from "./short";

/**
 * The short link where a new address is shown (after a Shake, after a raise). The long address is
 * written first, as always; `useShort` then stores it on the relays and gives the short one. Until
 * that is settled (a few hundred milliseconds; `STORE_MS` at most) the link waits, so what is
 * copied never changes under the finger. When two relays did not keep it, the long address is the
 * one shown. The long one is always one press away.
 */

export type ShortState = { status: "making" } | { status: "made"; short: Short } | { status: "none" };

/** Stores `address` once and gives its short form; `none` when it could not be kept. */
export function useShort(address: string): ShortState {
  const [state, setState] = useState<{ for: string; value: ShortState }>({ for: address, value: { status: "making" } });
  useEffect(() => {
    if (address === "") return;
    let live = true;
    setState({ for: address, value: { status: "making" } });
    makeShort(address, config.site, config.relays).then(
      (short) => live && setState({ for: address, value: short ? { status: "made", short } : { status: "none" } }),
      () => live && setState({ for: address, value: { status: "none" } }),
    );
    return () => {
      live = false;
    };
  }, [address]);
  return state.for === address ? state.value : { status: "making" };
}

/** The address to copy and the one a QR code holds, once settled: the short ones when made. */
export function shownOf(state: ShortState, long: { address: string; qr: string }): { address: string; qr: string } | undefined {
  if (state.status === "making") return undefined;
  return state.status === "made" ? { address: state.short.link, qr: state.short.qr } : long;
}
