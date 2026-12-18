import { walletSaid } from "./said";

/**
 * How long the client has for all it is asked, together. What it answered by then stands, what it
 * did not says "silent", and nothing more is asked after it: the failure it goes with waits on it.
 */
export const NETWORKS_MS = 3_000;

/** "eip155:8453" → "8453"; any other namespace by its own name. */
function chainOf(caip: string): string {
  const [space, id] = caip.split(":");
  return space === "eip155" && id ? id : (space ?? caip);
}

/** What `clientNetworks` asks of the client: the SDK's own parts, so tests give a client of their own. */
export interface ClientSdk {
  context: Promise<{ client?: { clientFid?: number; platformType?: string } } | undefined>;
  getChains(): Promise<string[]>;
  wallet: { getEthereumProvider(): Promise<{ request(args: { method: string; params?: unknown }): Promise<unknown> } | undefined | null> };
}

/**
 * What a Farcaster client says of its wallet's networks, for the lens beside a request its wallet
 * failed: the client (`clientFid`, platform), the chains it names as its own (`getChains`), the
 * chain its wallet says it is on (`eth_chainId`) and its answer to a move to the build's chain
 * (`wallet_switchEthereumChain`). A wallet that refuses with no reason of its own (seen
 * 2026-12-16: -32603 for both a send and a typed signature, while it said it was on the build's
 * chain) shows here whether it still counts that chain as its own.
 * "CLIENT 9152 mobile · CHAINS 8453 10 solana (no 84532) · ON 84532 · SWITCH ok".
 * `chainId` is the build's chain. The client, its chains and its wallet are asked side by side, all
 * within `withinMs`; the move is asked only once the wallet has said its chain, and not at all
 * when the time ran out first.
 */
export async function clientNetworks(sdk: ClientSdk, chainId: number, withinMs = NETWORKS_MS): Promise<string> {
  const own = String(chainId);
  let over = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<"silent">((resolve) => {
    timer = setTimeout(() => {
      over = true;
      resolve("silent");
    }, withinMs);
  });
  const ask = <T>(work: () => Promise<T>): Promise<T | "silent"> => Promise.race([Promise.resolve().then(work), deadline]);

  const client = ask(() => sdk.context).then(
    (context) => {
      const client = context && context !== "silent" ? context.client : undefined;
      return client ? `CLIENT ${client.clientFid ?? "?"}${client.platformType ? ` ${client.platformType}` : ""}` : "CLIENT ?";
    },
    () => "CLIENT ?",
  );

  const chains = ask(() => sdk.getChains()).then(
    (chains) => {
      if (!Array.isArray(chains)) return `CHAINS ${chains}`;
      const ids = chains.map(chainOf);
      return `CHAINS ${ids.join(" ") || "none"}${ids.includes(own) ? "" : ` (no ${own})`}`;
    },
    (error: unknown) => `CHAINS ${walletSaid(error) ?? "failed"}`,
  );

  const wallet = (async (): Promise<string[]> => {
    const provider = await ask(() => sdk.wallet.getEthereumProvider()).catch(() => undefined);
    if (!provider || provider === "silent") return ["NO WALLET"];
    const on = await ask(() => provider.request({ method: "eth_chainId" })).catch((error: unknown) => walletSaid(error) ?? "failed");
    const onPart = `ON ${typeof on === "string" && on.startsWith("0x") ? Number.parseInt(on, 16) : String(on)}`;
    if (over) return [onPart];
    const moved = await ask(() => provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: `0x${chainId.toString(16)}` }] })).then(
      (answer) => (answer === "silent" ? "silent" : "ok"),
      (error: unknown) => (walletSaid(error) ?? "failed").replace(/^WALLET ?/, "").replace(/^· /, ""),
    );
    return [onPart, `SWITCH ${moved}`];
  })();

  try {
    const [who, named, said] = await Promise.all([client, chains, wallet]);
    return [who, named, ...said].join(" · ");
  } finally {
    clearTimeout(timer);
  }
}

/**
 * `said` with `clientNetworks` after it, only when the wallet that failed (`failed`, its connector's
 * id) is the client's own (`clients`): any other, such as an email wallet Privy keeps in Farcaster's
 * web client, is none of the client's wallet's business, and that wallet is asked nothing, a move
 * to another chain least of all. `sdk` is called only then.
 */
export async function saidWithNetworks(
  said: string | undefined,
  failed: string | undefined,
  clients: string,
  sdk: () => Promise<ClientSdk | undefined>,
  chainId: number,
): Promise<string | undefined> {
  if (failed === undefined || failed !== clients) return said;
  const client = await sdk().catch(() => undefined);
  const networks = client ? await clientNetworks(client, chainId).catch(() => undefined) : undefined;
  if (!networks) return said;
  return said ? `${said} · ${networks}` : networks;
}
