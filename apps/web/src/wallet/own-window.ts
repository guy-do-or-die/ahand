import type { WalletState } from "./state";

/**
 * The account asks in a window of its own (a browser extension, a wallet app): a crypto wallet,
 * one logged in through Privy too. Not an account Privy keeps (`email`), which confirms on the page
 * itself. A screen says why each such window opens (ui/WindowWhy.tsx).
 */
export function ownWindow(state: Pick<WalletState, "status" | "email">): boolean {
  return state.status === "connected" && state.email !== true;
}
