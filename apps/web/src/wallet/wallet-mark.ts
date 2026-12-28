/**
 * Which browser wallet let the person in last on this browser, answered without loading the wallet
 * layer (main.tsx reads it as the page opens), so a reload lets them back in with no window.
 *
 * The mark is the wallet's connector id in localStorage under the literal key "ahand-wallet": the
 * name the wallet announced itself by (EIP-6963 `rdns`, "io.rabby", "io.metamask"), or "injected"
 * for a page's `window.ethereum` that announced nothing. It names no account and no address: the
 * wallet itself is asked, with no window, which account it still gives this site (`eth_accounts`),
 * and the person comes in with that one or not at all. It is written when someone connects a
 * browser wallet, and taken out when they log out or log in another way (Privy keeps its own mark,
 * privy-mark.ts). Storage that refuses reads as no mark: the person connects again, as before.
 */

/** A connector id as wallets announce it (a reverse domain) or wagmi's own ids: nothing else is read back. */
const SHAPE = /^[a-z0-9][a-z0-9.\-_]{0,99}$/i;

export function walletMarked(): string | undefined {
  try {
    const id = localStorage.getItem("ahand-wallet");
    return id !== null && SHAPE.test(id) ? id : undefined;
  } catch {
    return undefined;
  }
}

/** Marks the wallet with this connector id, or with none takes the mark out. */
export function markWallet(id: string | undefined): void {
  try {
    if (id !== undefined && SHAPE.test(id)) localStorage.setItem("ahand-wallet", id);
    else if (localStorage.getItem("ahand-wallet") !== null) localStorage.removeItem("ahand-wallet");
  } catch {
    // Storage refused: the wallet is simply not let back in after a reload.
  }
}
