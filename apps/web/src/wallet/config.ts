import type { EIP1193Provider } from "viem";
import { createConfig, injected, type Config, type Connector, type CreateConnectorFn } from "wagmi";

import { config as app } from "../config";
import { pollMsOf, type ChainConfig } from "../config/schema";
import { chainOf, transportOf } from "../chain/clients";
import { miniAppProvider } from "../miniapp";
import { privyAllowsOrigin, privyConnector, PrivyUnavailableError } from "./privy";

/**
 * The wagmi configuration: the build's one chain, browser wallets
 * found by EIP-6963 announcements, the page's own `window.ethereum` as a fallback for an app's
 * browser that sets it without announcing (many phone wallets' built-in browsers; ConnectSheet
 * lists it only when nothing announced), logging in through Privy when the configuration has `privy`
 * (wallet/privy.ts; its SDK loads on the first "Log in", or on idle for a returning person), and in
 * local builds the dev wallet. Nothing of wagmi's is persisted:
 * `storage: null`, so no wallet state is written to this device's storage;
 * after a reload the person connects again (a sent action is still followed: `useSend.resume`
 * needs only its stored hash and the RPC).
 *
 * Inside a Farcaster client (src/miniapp.ts) the one way in is the client's own account
 * (`farcasterConnector`): no Privy, whose wallet a client's page cannot make, and no browser
 * wallets, since a client's page has none of its own. It pays gas in ETH.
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

/** A Farcaster client's own account as a connector: wagmi's `injected()` over the client's provider. */
export function farcasterConnector(provider: EIP1193Provider): CreateConnectorFn {
  return injected({ target: { id: FARCASTER_ID, name: "Farcaster", provider: () => provider as never }, shimDisconnect: false });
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
    if (farcaster) return walletConfigOf(app.chain, [...dev, farcasterConnector(farcaster)], false);
    // The SDK's import stays inside this branch, so a build without Privy drops it and its chunks.
    // On a site address Privy's dashboard does not allow, its window would still open and fail
    // only after the person typed their email: say at once that logging in can't be reached here.
    const privy =
      PRIVY && app.privy
        ? [
            privyConnector(app.privy, app.chain, async (settings, chain) => {
              if (!privyAllowsOrigin(settings, location.origin)) throw new PrivyUnavailableError(`Privy does not allow ${location.origin}`, "site");
              return (await import("./privy-host")).mountPrivy(settings, chain);
            }),
          ]
        : [];
    return walletConfigOf(app.chain, [...dev, ...privy, browserFallback()]);
  })();
  return made;
}
