import { describe, expect, test } from "bun:test";

import { clientNetworks, NETWORKS_MS, saidWithNetworks, type ClientSdk } from "./client-networks";

const coded = (code: number, message: string) => Object.assign(new Error(message), { code });

/** A promise that never settles: a client that says nothing. */
const never = <T>() => new Promise<T>(() => undefined);

type Silent = "silent";

function client(
  over: { context?: Silent; chains?: string[] | Error | Silent; on?: string | Error | Silent; move?: Error | Silent; wallet?: false } = {},
  asked: string[] = [],
): ClientSdk {
  return {
    context: over.context === "silent" ? never() : Promise.resolve({ client: { clientFid: 9152, platformType: "mobile" } }),
    getChains: () =>
      over.chains === "silent" ? never() : over.chains instanceof Error ? Promise.reject(over.chains) : Promise.resolve(over.chains ?? ["eip155:8453", "eip155:84532"]),
    wallet: {
      getEthereumProvider: async () =>
        over.wallet === false
          ? undefined
          : {
              request: async ({ method }) => {
                asked.push(method);
                if (method === "eth_chainId") {
                  if (over.on === "silent") return never();
                  if (over.on instanceof Error) throw over.on;
                  return over.on ?? "0x14a34";
                }
                if (over.move === "silent") return never();
                if (over.move) throw over.move;
                return null;
              },
            },
    },
  };
}

/** Whether a promise settles before a timer of `ms`, read without the device's clock. */
async function settlesWithin<T>(work: Promise<T>, ms: number): Promise<T | "late"> {
  return Promise.race([work, new Promise<"late">((resolve) => setTimeout(() => resolve("late"), ms))]);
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

  test("a silent client holds the failure back no longer than one short time in all, and what it said by then stands", async () => {
    expect(await settlesWithin(clientNetworks(client({ context: "silent", chains: "silent", move: "silent" }), 84532, 100), 400)).toBe(
      "CLIENT ? · CHAINS silent · ON 84532 · SWITCH silent",
    );
  });

  test("the move is asked only after the wallet said its chain, and not at all once the time is up", async () => {
    const asked: string[] = [];
    expect(await clientNetworks(client({}, asked), 84532, 100)).toBe("CLIENT 9152 mobile · CHAINS 8453 84532 · ON 84532 · SWITCH ok");
    expect(asked).toEqual(["eth_chainId", "wallet_switchEthereumChain"]);

    const late: string[] = [];
    expect(await clientNetworks(client({ on: "silent" }, late), 84532, 100)).toBe("CLIENT 9152 mobile · CHAINS 8453 84532 · ON silent");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(late).toEqual(["eth_chainId"]);
  });

  test("the whole of it has about three seconds, not three for each of its asks", () => {
    expect(NETWORKS_MS).toBeLessThanOrEqual(3_000);
  });

  test("a wallet slow at each ask, each shorter than the time, has the time once for all of them", async () => {
    const within = 250;
    const late = <T>(value: T) => new Promise<T>((resolve) => setTimeout(() => resolve(value), within * 0.8));
    const asked: string[] = [];
    const slow: ClientSdk = {
      ...client(),
      wallet: {
        getEthereumProvider: () =>
          late({
            request: ({ method }: { method: string }) => {
              asked.push(method);
              return late(method === "eth_chainId" ? "0x14a34" : null);
            },
          }),
      },
    };
    expect(await settlesWithin(clientNetworks(slow, 84532, within), within + 80)).toBe("CLIENT 9152 mobile · CHAINS 8453 84532 · ON silent");
    await new Promise((resolve) => setTimeout(resolve, within));
    expect(asked).toEqual(["eth_chainId"]);
  });
});

describe("only the client's own wallet is asked of networks", () => {
  test("a failure of the client's wallet carries what it says of networks", async () => {
    expect(await saidWithNetworks("WALLET -32603", "farcaster", "farcaster", async () => client(), 84532)).toBe(
      "WALLET -32603 · CLIENT 9152 mobile · CHAINS 8453 84532 · ON 84532 · SWITCH ok",
    );
  });

  test("a failure of another wallet in the client (an email one) asks the client's wallet nothing, a move least of all", async () => {
    const asked: string[] = [];
    let reached = false;
    const sdk = async () => {
      reached = true;
      return client({}, asked);
    };
    expect(await saidWithNetworks("WALLET -32603", "privy", "farcaster", sdk, 84532)).toBe("WALLET -32603");
    expect(await saidWithNetworks(undefined, undefined, "farcaster", sdk, 84532)).toBeUndefined();
    expect(reached).toBe(false);
    expect(asked).toEqual([]);
  });
});
