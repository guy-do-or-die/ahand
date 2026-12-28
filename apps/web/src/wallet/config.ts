import { UserRejectedRequestError, type EIP1193Provider } from "viem";
import { createConfig, injected, type Config, type Connector, type CreateConnectorFn } from "wagmi";

import { config as app } from "../config";
import { pollMsOf, type ChainConfig } from "../config/schema";
import { chainOf, transportOf } from "../chain/clients";
import { inWebClient, miniAppProvider } from "../miniapp";
import { clientMayEnter, wayStands } from "./last-way";
import { privyAllowsOrigin, privyConnector, PrivyUnavailableError } from "./privy";

/**
 * The wagmi configuration: the build's one chain, browser wallets
 * found by EIP-6963 announcements, the page's own `window.ethereum` as a fallback for an app's
 * browser that sets it without announcing (many phone wallets' built-in browsers; ConnectSheet
 * lists it only when nothing announced), logging in through Privy when the configuration has `privy`
 * (wallet/privy.ts; its SDK loads on the first "Log in", or on idle for a returning person), and in
 * local builds the dev wallet. Nothing of wagmi's is persisted:
 * `storage: null`, so wagmi writes no wallet state to this device's storage. After a reload a
 * browser wallet comes back by the app's own mark of its name, with no window (wallet-mark.ts,
 * `restoreWallet` in state.ts), and a Privy session by Privy's (privy-mark.ts); a sent action is
 * followed either way (`useSend.resume` needs only its stored hash and the RPC).
 *
 * Inside a Farcaster client (src/miniapp.ts) the client's own account is a way in
 * (`farcasterConnector`), and in a phone app's webview the only one. In the web client's frame
 * Privy stands beside it, for logging in by email: that client has no wallet of its own, only the
 * browser's extension or a phone. No browser wallets in either: the client's account is the way to
 * them. It pays gas in ETH.
 *
 * Screens never import wagmi: they use `wallet/index.ts`.
 */

/** A wagmi configuration for one chain, with these extra connectors. Pure, for tests and the app. */
export function walletConfigOf(chain: ChainConfig, connectors: CreateConnectorFn[] = [], discover = true): Config {
  const viemChain = chainOf(chain);
  return createConfig({
    chains: [viemChain],
    connectors,
    transports: { [viemChain.id]: transportOf(chain) },
    multiInjectedProviderDiscovery: discover,
    storage: null,
    ssr: false,
    pollingInterval: pollMsOf(chain),
  });
}

/**
 * `window.ethereum` as a connector. No `shimDisconnect`: nothing is kept on this device.
 */
export function browserFallback(): CreateConnectorFn {
  return injected({ shimDisconnect: false });
}

/** The Farcaster client's account's connector id. */
export const FARCASTER_ID = "farcaster";

/**
 * How long the client has to answer what it tells without asking the person (`CLIENT_READS`) while
 * the app asks whether it gives an account, or reconnects with one, before the request counts as
 * failed. A phone app opening again may leave such a request unanswered: with no limit, the page
 * would wait on it for good, and wagmi with it (a reconnect still running holds every later one).
 */
export const CLIENT_READ_MS = 5_000;
/** The requests the client answers without a window of its own: the account it gives, and its network. */
const CLIENT_READS = new Set(["eth_accounts", "eth_chainId"]);

/**
 * The client's provider, with a log out kept to this app: wagmi's disconnect asks a wallet to take
 * its permission back (`wallet_revokePermissions`), and the client's web frame hands that on to the
 * browser's extension, where the permission is farcaster.xyz's own and not aHand's. What the client
 * tells without asking fails after `CLIENT_READ_MS` of silence, but only while `joining` runs (the
 * connector's check for an account and its reconnect). Every other request passes as it is, with no
 * limit: the request for an account may be answered in the client's own window, as late as the
 * person likes, and a send or a signature reads the network as any wallet's, however slow it is.
 */
function keptPermission(provider: EIP1193Provider): EIP1193Provider & { joining: <T>(run: () => Promise<T>) => Promise<T> } {
  let joins = 0;
  const read = (args: { method: string }) =>
    new Promise<unknown>((resolve, reject) => {
      const silent = setTimeout(() => reject(Object.assign(new Error(`the client did not answer ${args.method}`), { code: 4900 })), CLIENT_READ_MS);
      (provider.request(args as never) as Promise<unknown>).then(resolve, reject).finally(() => clearTimeout(silent));
    });
  return {
    request: (async (args: { method: string }) =>
      args.method === "wallet_revokePermissions" ? null : joins > 0 && CLIENT_READS.has(args.method) ? read(args) : provider.request(args as never)) as EIP1193Provider["request"],
    on: ((event: string, listener: never) => provider.on(event as never, listener)) as EIP1193Provider["on"],
    removeListener: ((event: string, listener: never) => provider.removeListener(event as never, listener)) as EIP1193Provider["removeListener"],
    joining: async (run) => {
      joins++;
      try {
        return await run();
      } finally {
        joins--;
      }
    },
  };
}

/**
 * A Farcaster client's own account as a connector: wagmi's `injected()` over the client's provider,
 * let in only while that is the person's way (last-way.ts): an answer that comes after they chose
 * the other one or logged out lets nobody in, and neither does an account the client announces by
 * itself then (wagmi connects on a provider's own events).
 */
export function farcasterConnector(provider: EIP1193Provider): CreateConnectorFn {
  const kept = keptPermission(provider);
  const made = injected({ target: { id: FARCASTER_ID, name: "Farcaster", provider: () => kept as never }, shimDisconnect: false });
  return (wagmi) => {
    const account = made(wagmi);
    return {
      ...account,
      async connect(parameters) {
        const stands = wayStands("client");
        const join = () => account.connect.call(this, parameters);
        const found = await (parameters?.isReconnecting ? kept.joining(join) : join());
        if (!stands()) throw new UserRejectedRequestError(new Error("another way in was chosen, or the person logged out"));
        return found as never;
      },
      isAuthorized() {
        return kept.joining(() => account.isAuthorized.call(this));
      },
      async onConnect(info) {
        if (clientMayEnter()) await account.onConnect?.call(this, info);
      },
    };
  };
}

/**
 * The Farcaster client's account in this configuration, or undefined outside a client. The
 * configuration is made once, and a phone's client may answer after that (miniapp.ts `miniApp`):
 * its account then joins the ways in already there.
 */
export async function farcasterOf(config: Config): Promise<Connector | undefined> {
  const there = () => config.connectors.find((c) => c.id === FARCASTER_ID);
  if (there()) return there();
  const provider = await miniAppProvider();
  if (!provider || there()) return there();
  const late = config._internal.connectors.setup(farcasterConnector(provider));
  config._internal.connectors.setState((all) => [...all, late]);
  return late;
}

/**
 * Set by the build (a `define` in vite.config.ts) from `chain.local`: with false, the dev
 * wallet's import below is dead code and its chunk, with anvil's test mnemonic, is never emitted.
 */
declare const __AHAND_LOCAL__: boolean | undefined;
export const LOCAL: boolean = typeof __AHAND_LOCAL__ === "boolean" ? __AHAND_LOCAL__ : app.chain.local;

/**
 * Set by the build from the configuration's `privy`: with false, the Privy connector's import
 * below is dead code, and Privy's SDK (wallet/privy-host.tsx and everything under it) is never emitted.
 */
declare const __AHAND_PRIVY__: boolean | undefined;
export const PRIVY: boolean = typeof __AHAND_PRIVY__ === "boolean" ? __AHAND_PRIVY__ : app.privy !== undefined;

let made: Promise<Config> | undefined;

/** The app's one wagmi configuration, made on first use. */
export function walletConfig(): Promise<Config> {
  made ??= (async () => {
    const dev = LOCAL ? (await import("./dev")).devConnectors(app) : [];
    const farcaster = await miniAppProvider();
    // The SDK's import stays inside this branch, so a build without Privy drops it and its chunks.
    // On a site address Privy's dashboard does not allow, its window would still open and fail
    // only after the person typed their email: say at once that logging in can't be reached here.
    const privy =
      PRIVY && app.privy && (!farcaster || inWebClient())
        ? [
            privyConnector(app.privy, app.chain, async (settings, chain) => {
              if (!privyAllowsOrigin(settings, location.origin)) throw new PrivyUnavailableError(`Privy does not allow ${location.origin}`, "site");
              return (await import("./privy-host")).mountPrivy(settings, chain);
            }),
          ]
        : [];
    if (farcaster) return walletConfigOf(app.chain, [...dev, ...privy, farcasterConnector(farcaster)], false);
    return walletConfigOf(app.chain, [...dev, ...privy, browserFallback()]);
  })();
  return made;
}
