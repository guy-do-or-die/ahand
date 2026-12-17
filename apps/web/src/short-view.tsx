import { useEffect, useState } from "react";

import { config } from "./config";
import { makeShort } from "./short";
import type { ShortOut } from "./ui";

/**
 * The short link where a new address is shown (after a Shake, after a raise). The long address is
 * written first, as always; `useShort` then stores it on the relays and gives the short one, which
 * the screen hands to its link block (ui/LinkOut.tsx). Until that is settled (a few hundred
 * milliseconds; `STORE_MS` at most) the block waits, so what is copied never changes under the
 * finger. When two relays did not keep it, the long address is the one shown.
 */

/**
 * Stores `address` once and gives its short form; `none` when it could not be kept. `open`: the
 * address hides nothing (a public Hand passed on as it came), so its short link is open, with
 * nothing after `#`.
 */
export function useShort(address: string, open = false): ShortOut {
  const [state, setState] = useState<{ for: string; value: ShortOut }>({ for: address, value: { status: "making" } });
  useEffect(() => {
    if (address === "") return;
    let live = true;
    setState({ for: address, value: { status: "making" } });
    makeShort(address, config.site, config.relays, { open, ...(config.firstRelays ? { first: config.firstRelays } : {}) }).then(
      (short) => live && setState({ for: address, value: short ? { status: "made", address: short.link, qr: short.qr } : { status: "none" } }),
      () => live && setState({ for: address, value: { status: "none" } }),
    );
    return () => {
      live = false;
    };
  }, [address, open]);
  return state.for === address ? state.value : { status: "making" };
}

/** The address the link block hands over: the short one once made, the long one where none could be kept, nothing until that is settled. */
export function shortOrLong(short: ShortOut, address: string): string | undefined {
  return short.status === "made" ? short.address : short.status === "none" ? address : undefined;
}
