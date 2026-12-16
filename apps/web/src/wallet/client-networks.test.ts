import { describe, expect, test } from "bun:test";

import { clientNetworks, type ClientSdk } from "./client-networks";

const coded = (code: number, message: string) => Object.assign(new Error(message), { code });

function client(over: { chains?: string[] | Error; on?: string | Error; move?: Error; wallet?: false } = {}): ClientSdk {
  return {
    context: Promise.resolve({ client: { clientFid: 9152, platformType: "mobile" } }),
    getChains: () => (over.chains instanceof Error ? Promise.reject(over.chains) : Promise.resolve(over.chains ?? ["eip155:8453", "eip155:84532"])),
    wallet: {
      getEthereumProvider: async () =>
        over.wallet === false
          ? undefined
          : {
              request: async ({ method }) => {
                if (method === "eth_chainId") {
                  if (over.on instanceof Error) throw over.on;
                  return over.on ?? "0x14a34";
                }
                if (over.move) throw over.move;
                return null;
              },
            },
    },
  };
}

describe("what a Farcaster client's wallet says of networks", () => {
  test("the client, its chains, the chain its wallet is on and the move to the build's chain", async () => {
    expect(await clientNetworks(client(), 84532)).toBe("CLIENT 9152 mobile · CHAINS 8453 84532 · ON 84532 · SWITCH ok");
  });

  test("a client that does not name the build's chain says so", async () => {
    expect(await clientNetworks(client({ chains: ["eip155:8453", "eip155:10", "solana:mainnet"], move: coded(4902, "Unrecognized chain.") }), 84532)).toBe(
      "CLIENT 9152 mobile · CHAINS 8453 10 solana (no 84532) · ON 84532 · SWITCH 4902 · Unrecognized chain.",
    );
  });

  test("each part that fails says what failed, and the others still stand", async () => {
    expect(await clientNetworks(client({ chains: coded(-32603, "Unknown provider RPC error"), on: coded(-32603, "Unknown provider RPC error") }), 84532)).toBe(
      "CLIENT 9152 mobile · CHAINS WALLET -32603 · Unknown provider RPC error · ON WALLET -32603 · Unknown provider RPC error · SWITCH ok",
    );
    expect(await clientNetworks(client({ wallet: false }), 84532)).toBe("CLIENT 9152 mobile · CHAINS 8453 84532 · NO WALLET");
  });
});
