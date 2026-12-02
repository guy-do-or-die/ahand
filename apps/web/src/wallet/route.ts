
import { config as app, DATA_SUFFIX } from "../config";
import { usdcRouteOf, type UsdcRoute } from "./userop";

let route: UsdcRoute | undefined | null = null;

/** This build's route, worked out once. */
export function usdcRoute(): UsdcRoute | undefined {
  if (route === null) route = usdcRouteOf(app, DATA_SUFFIX);
  return route;
}
