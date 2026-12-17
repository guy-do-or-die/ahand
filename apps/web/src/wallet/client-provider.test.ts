import { describe, expect, test } from "bun:test";
import type { EIP1193Provider } from "viem";

import { ClientWalletError, keepingClientWords, NO_REASON, type Bridge, type BridgeRequest } from "./client-provider";
import { walletSaid } from "./said";

/** The SDK's provider as a stand-in: it answers "sdk" and counts what it was asked. */
function sdkProvider(asked: string[] = []): EIP1193Provider {
  return {
    request: (async ({ method }: { method: string }) => {
      asked.push(method);
      return "sdk";
    }) as EIP1193Provider["request"],
    on: (() => undefined) as never,
    removeListener: (() => undefined) as never,
  };
}

/** A bridge that answers each request with `answer(request)`, and keeps what it was sent. */
function bridgeOf(answer: (request: BridgeRequest) => unknown, sent: BridgeRequest[] = []): Bridge {
  return async (request) => {
    sent.push(request);
    return answer(request);
  };
}

const failing = (error: Record<string, unknown>) => (request: BridgeRequest) => ({ jsonrpc: "2.0", id: request.id, error });

describe("keepingClientWords", () => {
  test("a result comes back as it was, the request sent once as JSON-RPC", async () => {
    const sent: BridgeRequest[] = [];
    const provider = keepingClientWords(sdkProvider(), bridgeOf((r) => ({ jsonrpc: "2.0", id: r.id, result: "0x14a34" }), sent));
    expect(await provider.request({ method: "eth_chainId" })).toBe("0x14a34");
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ jsonrpc: "2.0", method: "eth_chainId" });
    expect(sent[0]!.params).toBeUndefined();
  });

  test("the params go as given", async () => {
    const sent: BridgeRequest[] = [];
    const provider = keepingClientWords(sdkProvider(), bridgeOf((r) => ({ jsonrpc: "2.0", id: r.id, result: "0xsig" }), sent));
    const params = ["0x0000000000000000000000000000000000000001", "{}"];
    await provider.request({ method: "eth_signTypedData_v4", params } as never);
    expect(sent[0]!.params).toEqual(params);
  });

  test("a failure keeps the client's message where the SDK would say Unknown provider RPC error", async () => {
    const provider = keepingClientWords(sdkProvider(), bridgeOf(failing({ code: -32603, message: "chain 84532 is not supported" })));
    const error = await provider.request({ method: "eth_sendTransaction", params: [{}] } as never).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ClientWalletError);
    expect((error as ClientWalletError).code).toBe(-32603);
    expect((error as Error).message).toBe("chain 84532 is not supported");
    expect(walletSaid(error)).toBe("WALLET -32603 · chain 84532 is not supported");
  });

  test("details stand beside the message, and alone when there is no message", async () => {
    const both = keepingClientWords(sdkProvider(), bridgeOf(failing({ code: -32603, message: "Internal error", details: "simulation failed" })));
    expect(walletSaid(await both.request({ method: "eth_sendTransaction" } as never).catch((e: unknown) => e))).toBe("WALLET -32603 · Internal error · simulation failed");
    const alone = keepingClientWords(sdkProvider(), bridgeOf(failing({ code: 3, details: "execution reverted" })));
    expect(walletSaid(await alone.request({ method: "eth_sendTransaction" } as never).catch((e: unknown) => e))).toBe("WALLET 3 · execution reverted");
  });

  test("an error with no words says what the SDK says, and keeps its code", async () => {
    const provider = keepingClientWords(sdkProvider(), bridgeOf(failing({ code: -32603 })));
    const error = await provider.request({ method: "eth_sendTransaction" } as never).catch((e: unknown) => e);
    expect((error as Error).message).toBe(NO_REASON);
    expect(walletSaid(error)).toBe(`WALLET -32603 · ${NO_REASON}`);
  });

  test("a refusal keeps 4001, so it still reads as the person's no", async () => {
    const provider = keepingClientWords(sdkProvider(), bridgeOf(failing({ code: 4001, message: "User rejected the request." })));
    const error = await provider.request({ method: "eth_sendTransaction" } as never).catch((e: unknown) => e);
    expect((error as { code: number }).code).toBe(4001);
  });

  test("a client without the bridge's second version is asked through the SDK's provider, once", async () => {
    const asked: string[] = [];
    const sent: BridgeRequest[] = [];
    const provider = keepingClientWords(
      sdkProvider(asked),
      bridgeOf(() => {
        throw new TypeError("Cannot read property 'apply' of undefined");
      }, sent),
    );
    expect(await provider.request({ method: "eth_accounts" } as never)).toBe("sdk" as never);
    expect(sent).toHaveLength(1);
    expect(asked).toEqual(["eth_accounts"]);
  });

  test("a bridge that fails otherwise is an internal error with its message, and nothing is asked again", async () => {
    const asked: string[] = [];
    const provider = keepingClientWords(
      sdkProvider(asked),
      bridgeOf(() => {
        throw new Error("the webview went away");
      }),
    );
    const error = await provider.request({ method: "eth_sendTransaction" } as never).catch((e: unknown) => e);
    expect((error as ClientWalletError).code).toBe(-32603);
    expect((error as Error).message).toBe("the webview went away");
    expect(asked).toEqual([]);
  });

  test("each request has an id of its own", async () => {
    const sent: BridgeRequest[] = [];
    const provider = keepingClientWords(sdkProvider(), bridgeOf((r) => ({ jsonrpc: "2.0", id: r.id, result: null }), sent));
    await provider.request({ method: "eth_chainId" });
    await provider.request({ method: "eth_chainId" });
    expect(sent[0]!.id).not.toBe(sent[1]!.id);
  });
});
