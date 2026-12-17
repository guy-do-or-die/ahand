import type { EIP1193Provider } from "viem";

/**
 * A Farcaster client's wallet, asked so that its own words come back when it fails.
 *
 * The client answers a request over its bridge (`ethProviderRequestV2`) with a JSON-RPC response
 * whose error carries `code`, `message` and sometimes `details` (its host code, miniapps
 * packages/miniapp-host/src/helpers/ethereumProvider.ts). The SDK's provider (0.4.0,
 * src/ethereumProvider.ts `toProviderRpcError`) keeps only the code and `details`, and puts
 * "Unknown provider RPC error" where `details` is missing, so a wallet's reason never reaches the
 * page (seen 2026-12-16: -32603 for both a send and a typed signature). Here the same request goes
 * over the same bridge, once, and a failure keeps the client's `message` and `details`.
 *
 * Nothing is asked twice: only a client without the bridge's second version (the SDK's own test,
 * "cannot read property 'apply'", which fails before anything is asked) is handed to the SDK's
 * provider, which then uses the first. Events stay the SDK provider's.
 */

/** One JSON-RPC request as the client's bridge takes it. */
export interface BridgeRequest {
  jsonrpc: "2.0";
  id: number;
  method: string;
  params?: unknown;
}

/** The client's bridge: `miniAppHost.ethProviderRequestV2` of `@farcaster/miniapp-sdk`. */
export type Bridge = (request: BridgeRequest) => Promise<unknown>;

/** An error of the client's wallet, with what it said of itself. */
export class ClientWalletError extends Error {
  override name = "ClientWalletError";
  constructor(
    readonly code: number,
    message: string,
    readonly details?: string,
    readonly data?: unknown,
  ) {
    super(message);
  }
}

/** What the SDK puts in place of a reason; said only when the client gave none. */
export const NO_REASON = "Unknown provider RPC error";

/** "message · details", each only when it says something and is not the other. */
function reasonOf(error: { message?: unknown; details?: unknown }): string {
  const message = typeof error.message === "string" ? error.message.trim() : "";
  const details = typeof error.details === "string" ? error.details.trim() : "";
  if (message && details && message !== details) return `${message} · ${details}`;
  return message || details || NO_REASON;
}

/** The answer to `request`, or the client's error with its own words. */
function answerOf(response: unknown): unknown {
  if (!response || typeof response !== "object") return response;
  const { error, result } = response as { error?: unknown; result?: unknown };
  if (!error || typeof error !== "object") return result;
  const coded = error as { code?: unknown; message?: unknown; details?: unknown; data?: unknown };
  const code = typeof coded.code === "number" ? coded.code : -32603;
  throw new ClientWalletError(code, reasonOf(coded), typeof coded.details === "string" ? coded.details : undefined, coded.data);
}

/** Whether the bridge failed because this client has no second version of it: nothing was asked. */
function noSecondBridge(error: unknown): boolean {
  return error instanceof Error && /cannot read property 'apply'/i.test(error.message);
}

let lastId = 0;

/** `provider` (the SDK's), its requests sent over `bridge` so that a failure keeps the client's words. */
export function keepingClientWords(provider: EIP1193Provider, bridge: Bridge): EIP1193Provider {
  return {
    request: (async (args: { method: string; params?: unknown }) => {
      const request: BridgeRequest = { jsonrpc: "2.0", id: ++lastId, method: args.method, ...(args.params !== undefined ? { params: args.params } : {}) };
      let response: unknown;
      try {
        response = await bridge(request);
      } catch (error) {
        if (noSecondBridge(error)) return provider.request(args as never);
        // As the SDK does: the bridge itself failed, an internal error with its message.
        throw new ClientWalletError(-32603, error instanceof Error && error.message ? error.message : NO_REASON);
      }
      return answerOf(response);
    }) as EIP1193Provider["request"],
    on: ((event: string, listener: never) => provider.on(event as never, listener)) as EIP1193Provider["on"],
    removeListener: ((event: string, listener: never) => provider.removeListener(event as never, listener)) as EIP1193Provider["removeListener"],
  };
}
