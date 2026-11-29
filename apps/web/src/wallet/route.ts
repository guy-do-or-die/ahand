import { usdcGasOf, usdcOf } from "@ahand/abi";

import { config as app } from "../config";
import type { AppConfig } from "../config/schema";
import type { UsdcRoute } from "./userop";

/**
 * Where gas in USDC goes on a build: its configuration's bundler and the network's USDC and gas
 * addresses from `@ahand/abi`. Undefined without `gas` in the configuration (the local stand, a
 * build that pays gas in ETH only) or on a network the records have no paymaster for.
 */
export function usdcRouteOf(config: Pick<AppConfig, "chain" | "gas">): UsdcRoute | undefined {
  if (!config.gas) return undefined;
  const usdc = usdcOf(config.chain.id);
  const gas = usdcGasOf(config.chain.id);
  if (!usdc || !gas) return undefined;
  return { chainId: config.chain.id, bundler: config.gas.bundler, usdc, gas };
}

let route: UsdcRoute | undefined | null = null;

/** This build's route, worked out once. */
export function usdcRoute(): UsdcRoute | undefined {
  if (route === null) route = usdcRouteOf(app);
  return route;
}
