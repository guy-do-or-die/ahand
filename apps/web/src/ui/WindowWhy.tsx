import type { ReactNode } from "react";

import { TID } from "../testids";

/**
 * Why the account's own window has just opened, in one line under what is being done: what the
 * thing it asks for does, and what it does not take. A screen shows it only while that window is
 * open and only for an account with a window of its own (wallet/state.ts `ownWindow`): an account
 * Privy keeps confirms on the page itself, where the steps already say what is happening.
 *
 * The number of windows stays as it is: each asks for one thing, and this line says which.
 */
export function WindowWhy({ children }: { children: ReactNode }) {
  return (
    <p className="ah-meta m-0" role="status" data-testid={TID.kit.windowWhy}>
      {children}
    </p>
  );
}
