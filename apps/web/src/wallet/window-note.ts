import { useSyncExternalStore } from "react";

import type { Signing } from "./userop";

/**
 * Which of Privy's windows a send has open now, for the lens's own words beside it
 * (`WindowNote`): Privy shows a permit as raw fields and a user operation as hex, which a person
 * cannot read. Like who.ts it imports nothing of the wallet layer, so the frame can show the note
 * without loading that layer; `useSend` writes it as the send goes.
 */
export interface OpenWindow {
  signing: Signing;
  /** USDC units: the permit's value, or the most the operation's gas may take. */
  amount?: bigint;
}

let open: OpenWindow | undefined;
const listeners = new Set<() => void>();

export function setOpenWindow(next: OpenWindow | undefined): void {
  if (open?.signing === next?.signing && open?.amount === next?.amount) return;
  open = next;
  for (const listener of [...listeners]) listener();
}

export function useOpenWindow(): OpenWindow | undefined {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => open,
    () => undefined,
  );
}
