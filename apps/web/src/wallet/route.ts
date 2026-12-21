import { usdcGasOf } from "@ahand/abi";

import { config as app, DATA_SUFFIX } from "../config";
import { freeRouteOf, type FreeRoute } from "./freeop";
import { usdcRouteOf, type UsdcRoute } from "./userop";

let route: UsdcRoute | undefined | null = null;

/** This build's route, worked out once. */
export function usdcRoute(): UsdcRoute | undefined {
  if (route === null) route = usdcRouteOf(app, DATA_SUFFIX);
  return route;
}

/** Where aHand pays the gas itself on this build (wallet/freeop.ts), or undefined where it does not. */
export function freeRoute(): FreeRoute | undefined {
  return freeRouteOf(app, usdcGasOf(app.chain.id), window.location.origin, DATA_SUFFIX);
}
