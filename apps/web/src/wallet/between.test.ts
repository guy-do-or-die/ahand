import { approveCall } from "@ahand/sdk";
import { describe, expect, test } from "bun:test";
import { createPublicClient, custom, HttpRequestError, type Address, type PublicClient } from "viem";
import { foundry } from "viem/chains";

import { sendCalls } from "./send";
import { testChain, testWallet } from "./testchain";

const ACCOUNT = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8" as Address;
const TOKEN = "0x5FbDB2315678afecb367f032d93F642f64180aa3" as Address;
const SPENDER = "0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512" as Address;

/** Two approvals by a wallet with no batches; from the first one sent on, the page's next `lost` requests get no answer. */
async function twoSteps(lost: number, pauses: readonly number[]) {
  const chain = testChain();
  let sent = 0;
  let landed = false;
  let left = lost;
  const { wallet } = testWallet(chain, ACCOUNT, { before: () => void sent++ });
  const client = createPublicClient({
    chain: foundry,
    pollingInterval: 1,
    transport: custom(
      {
        request: async (args: { method: string; params?: unknown }) => {
          if (landed && left > 0) {
            left--;
            throw new HttpRequestError({ url: "http://rpc.test", details: "Failed to fetch" });
          }
          return chain.request(args);
        },
      },
      { retryCount: 0 },
    ),
  }) as PublicClient;
  const result = await sendCalls(
    { client, chainId: 31337, tick: async () => chain.mine(), pauses },
    wallet,
    [approveCall(TOKEN, SPENDER, 1n), approveCall(TOKEN, SPENDER, 2n)],
    { between: () => void (landed = true) },
  );
  return { result, sent };
}

describe("a network lost between two steps", () => {
  test("a short loss does not end the send: the later step is asked once the network is back", async () => {
    const { result, sent } = await twoSteps(3, [0, 0, 0, 0]);
    expect(result).toMatchObject({ ok: true, step: 1 });
    expect(sent).toBe(2);
  });

  test("a long one ends it as offline, with the first step told as sent", async () => {
    const { result, sent } = await twoSteps(1_000, [0, 0]);
    expect(result).toMatchObject({ ok: false, reason: "offline", step: 1 });
    expect(result.ok ? [] : result.sent).toHaveLength(1);
    expect(sent).toBe(1);
  });
});
