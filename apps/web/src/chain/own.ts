import { createPublicClient, http } from "viem";

/** What a typed network address said when asked which network it is. */
export type OwnRpcAnswer = { kind: "ok" } | { kind: "other"; chainId: number } | { kind: "silent" };

/**
 * Asks a typed network address which network it answers for (`eth_chainId`), once, within five
 * seconds. "other" carries the network it named; "silent" is no usable answer. Asked before the
 * address is kept (config/own-rpc.ts), so a copy never starts reading another network's state.
 */
export async function askOwnRpc(url: string, chainId: number): Promise<OwnRpcAnswer> {
  try {
    const named = await createPublicClient({ transport: http(url.trim(), { timeout: 5_000, retryCount: 0 }) }).getChainId();
    return named === chainId ? { kind: "ok" } : { kind: "other", chainId: named };
  } catch {
    return { kind: "silent" };
  }
}
