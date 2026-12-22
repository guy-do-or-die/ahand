import { approveCall } from "@ahand/sdk";
import { describe, expect, test } from "bun:test";
import type { Address } from "viem";

import { walletSaid } from "./said";
import { sendCalls } from "./send";
import { testChain, testWallet } from "./testchain";

const ACCOUNT: Address = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const TOKEN: Address = "0x00000000000000000000000000000000000000aa";
const SPENDER: Address = "0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251";

const coded = (code: number, message: string, cause?: unknown) => Object.assign(new Error(message), { code, ...(cause ? { cause } : {}) });

describe("what the wallet said", () => {
  test("its code and the first line of its message", () => {
    expect(walletSaid(coded(4001, "User rejected the request.\n\nRequest Arguments:\n  from: me"))).toBe("WALLET 4001 · User rejected the request.");
    expect(walletSaid({ code: -32000, message: "Invalid input." })).toBe("WALLET -32000 · Invalid input.");
    expect(walletSaid(coded(4900, ""))).toBe("WALLET 4900");
    expect(walletSaid(new Error("the window was closed"))).toBe("WALLET · the window was closed");
    expect(walletSaid(undefined)).toBeUndefined();
  });

  test("the wallet's own words, under what the library wrapped them in", () => {
    expect(walletSaid(new Error("Transaction failed.", { cause: coded(-32603, "An internal error was received.", coded(-32603, "Internal JSON-RPC error.")) }))).toBe("WALLET -32603 · Internal JSON-RPC error.");
    // An inner error with no code of its own says less than the one that has it.
    expect(walletSaid(coded(4100, "Not authorized.", new Error("at module 12")))).toBe("WALLET 4100 · Not authorized.");
    // viem's own -1 stands for an error without a code: the reason is the one inside it.
    expect(walletSaid(coded(-1, "An unknown RPC error occurred.", new Error("Unable to connect to wallet")))).toBe("WALLET -1 · Unable to connect to wallet");
    expect(walletSaid(coded(-1, "An unknown RPC error occurred.", new Error("")))).toBe("WALLET -1 · An unknown RPC error occurred.");
  });

  test("no address, no call data, no link and no dump", () => {
    const said = walletSaid(coded(-32603, `failed from ${ACCOUNT} data 0xa9059cbb${"00".repeat(200)} at https://rpc.example.org/v1/key?x=1 {"method":"eth_sendTransaction"}`))!;
    expect(said).toBe("WALLET -32603 · failed from 0x… data 0x… at …");
    expect(Array.from(walletSaid(coded(-32603, "word ".repeat(100)))!).length).toBeLessThanOrEqual(140);
    expect(walletSaid(coded(-32603, "Z".repeat(500)))).toBe("WALLET -32603 · …");
  });
});

describe("a send the wallet did not take", () => {
  for (const [code, message, reason] of [
    [4001, "User rejected the request.", "rejected"],
    [4100, "The account is not authorized.", "cannot-send"],
    [4900, "The provider is disconnected.", "unknown"],
    [-32603, "Internal JSON-RPC error.", "unknown"],
  ] as const) {
    test(`${code} reads "${reason}" and keeps the wallet's words`, async () => {
      const chain = testChain();
      const { wallet } = testWallet(chain, ACCOUNT, {
        before: () => {
          throw coded(code, message);
        },
      });
      const result = await sendCalls({ client: chain.client, chainId: 31337, tick: async () => chain.mine() }, wallet, [approveCall(TOKEN, SPENDER, 1n)]);
      expect(result).toMatchObject({ ok: false, reason, said: `WALLET ${code} · ${message}` });
    });
  }
});
