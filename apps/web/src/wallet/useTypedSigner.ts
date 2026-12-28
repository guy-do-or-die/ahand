import { useCallback, useState } from "react";
import type { TypedDataDefinition } from "viem";

import { config as app } from "../config";
import { clientOf } from "../chain/hooks";
import { signTypedWith, type TypedAnswer } from "./typed";
import { walletSaid } from "./said";
import { connectedWallet, switchToAppChain, withClientNetworks } from "./state";

/**
 * Typed-data confirmations from the connected wallet: always
 * `eth_signTypedData_v4` with the full typed structure, so the wallet shows every field; never a
 * plain-message request. It returns the raw answer as the wallet gave it (an ERC-6492 wrapper
 * included: a Give carries it unchanged) and what kind of account answered.
 *
 * The typed data names the build's chain, and a wallet on another network refuses it (or worse,
 * shows it under the wrong network). So the wallet is first asked to switch, as `useSend` does;
 * a switch that fails is "wrong-network", and nothing is asked to be signed.
 */

export type TypedOutcome = ({ ok: true } & TypedAnswer) | { ok: false; reason: "no-wallet" | "rejected" | "failed" | "wrong-network"; message?: string; /** What the wallet answered, for the lens (wallet/said.ts). */ said?: string };

/** The person said no, wherever in the error it is written. */
export function rejected(error: unknown): boolean {
  let node: unknown = error;
  const seen = new Set<unknown>();
  while (node && typeof node === "object" && !seen.has(node)) {
    seen.add(node);
    if ((node as { code?: unknown }).code === 4001) return true;
    node = (node as { cause?: unknown }).cause;
  }
  return false;
}

export interface UseTypedSigner {
  sign(typedData: TypedDataDefinition): Promise<TypedOutcome>;
  /** True while the wallet is being asked, by any request of this hook still unanswered. */
  asking: boolean;
}

/** "wrong-network", with what a Farcaster client's wallet says of networks when inside one. */
async function wrongNetwork(): Promise<TypedOutcome> {
  const said = await withClientNetworks(undefined);
  return { ok: false, reason: "wrong-network", ...(said ? { said } : {}) };
}

export function useTypedSigner(): UseTypedSigner {
  // Requests still unanswered: one asked again while the first is open is counted, so the first's answer does not end it.
  const [open, setOpen] = useState(0);
  const sign = useCallback(async (typedData: TypedDataDefinition): Promise<TypedOutcome> => {
    let wallet = await connectedWallet();
    if (!wallet) return { ok: false, reason: "no-wallet" };
    setOpen((n) => n + 1);
    try {
      if ((await wallet.getChainId().catch(() => undefined)) !== app.chain.id) {
        if (!(await switchToAppChain())) return await wrongNetwork();
        wallet = (await connectedWallet()) ?? wallet;
        if ((await wallet.getChainId().catch(() => undefined)) !== app.chain.id) return await wrongNetwork();
      }
      return { ok: true, ...(await signTypedWith(wallet, clientOf(app.chain.id), typedData)) };
    } catch (error) {
      // Inside a Farcaster client, a failure that is not a refusal carries what its wallet says of networks.
      const answer = rejected(error) ? walletSaid(error) : await withClientNetworks(walletSaid(error));
      const said = answer ? { said: answer } : {};
      return rejected(error) ? { ok: false, reason: "rejected", ...said } : { ok: false, reason: "failed", message: error instanceof Error ? error.message.split("\n")[0] : String(error), ...said };
    } finally {
      setOpen((n) => n - 1);
    }
  }, []);
  return { sign, asking: open > 0 };
}
