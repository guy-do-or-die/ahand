import { attributionSuffix } from "@ahand/sdk";
import raw from "virtual:ahand-config";

import { parseConfig } from "./load";
import { readOwnRpc, withOwnRpc } from "./own-rpc";
import { isTestnet } from "./schema";

export type * from "./schema";
export { isTestnet } from "./schema";
export { ConfigError, parseConfig } from "./load";

/** The configuration exactly as this build carries it, read from AHAND_CONFIG at build time and checked once at start. */
export const BUILT = parseConfig(raw);

/**
 * The configuration the app runs on: the build's, and in a kept copy the network address its
 * person typed stands first (own-rpc.ts). The contract, the network and the tokens are the build's alone.
 */
export const config = withOwnRpc(BUILT, readOwnRpc());

/**
 * aHand's contracts besides Core that this build names, Tip and Signals: Core can pay them, and
 * neither sends on what it is paid, so the SDK's `payeeProblem` refuses them as payees.
 */
export const PAYEE_CONTRACTS = { tip: config.tip ?? undefined, signals: config.signals?.address };

/**
 * The mod's J_id as this build pins it (`guard.pinned.jId`): a guarded Hand's first pass pays it its
 * share, which the route's screens say as the mod's (ui/route-hands.ts `mod`). Undefined in a build
 * that pins no mod.
 */
export const MOD_JID = config.guard?.pinned?.jId;

/** This build's chain is a test network (local, or a public one such as Base Sepolia): its money is test money. */
export const TESTNET = isTestnet(config.chain);

/**
 * A server in front of the site (the view server, or the view server's Vercel Function on the public test deployment)
 * writes a Hand's address's link-preview tags. False on a static-only host: a chat's preview of
 * any link shows only the site's name.
 */
export const PREVIEWS = config.previews ?? true;

/**
 * What viem appends to every transaction this app sends, and asks a batch for through EIP-5792's
 * `dataSuffix` capability: aHand's Builder Code (ERC-8021). Undefined when the configuration says
 * `"attribution": false`.
 */
export const DATA_SUFFIX = config.attribution === false ? undefined : attributionSuffix();

/** The explorer's page for a transaction or an address on this build's chain, or undefined when the configuration names no explorer. */
export function explorerUrl(kind: "tx" | "address", value: string): string | undefined {
  return config.chain.explorer ? `${config.chain.explorer}/${kind}/${value}` : undefined;
}
