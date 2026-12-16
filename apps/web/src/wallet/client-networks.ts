import { walletSaid } from "./said";

/** How long the client has for each question. */
const ASK_MS = 3_000;

type Ask = <T>(work: Promise<T>) => Promise<T | "silent">;

const ask: Ask = (work) => Promise.race([work, new Promise<"silent">((resolve) => setTimeout(() => resolve("silent"), ASK_MS))]);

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
 * `chainId` is the build's chain.
 */
export async function clientNetworks(sdk: ClientSdk, chainId: number): Promise<string> {
  const parts: string[] = [];
  const own = String(chainId);

  const context = await ask(sdk.context).catch(() => undefined);
  const client = context && context !== "silent" ? context.client : undefined;
  parts.push(client ? `CLIENT ${client.clientFid ?? "?"}${client.platformType ? ` ${client.platformType}` : ""}` : "CLIENT ?");

  const chains = await ask(sdk.getChains()).catch((error: unknown) => walletSaid(error) ?? "failed");
  if (Array.isArray(chains)) {
    const ids = chains.map(chainOf);
    parts.push(`CHAINS ${ids.join(" ") || "none"}${ids.includes(own) ? "" : ` (no ${own})`}`);
  } else parts.push(`CHAINS ${chains}`);

  const provider = await ask(sdk.wallet.getEthereumProvider()).catch(() => undefined);
  if (!provider || provider === "silent") {
    parts.push("NO WALLET");
    return parts.join(" · ");
  }
  const on = await ask(provider.request({ method: "eth_chainId" })).catch((error: unknown) => walletSaid(error) ?? "failed");
  parts.push(`ON ${typeof on === "string" && on.startsWith("0x") ? Number.parseInt(on, 16) : String(on)}`);

  const moved = await ask(provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: `0x${chainId.toString(16)}` }] })).then(
    (answer) => (answer === "silent" ? "silent" : "ok"),
    (error: unknown) => (walletSaid(error) ?? "failed").replace(/^WALLET ?/, "").replace(/^· /, ""),
  );
  parts.push(`SWITCH ${moved}`);
  return parts.join(" · ");
}
