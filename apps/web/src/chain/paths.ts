import type { LinkOptions } from "@ahand/sdk";
import { config } from "../config";
import { pathOfHand, type HandAt } from "./hand-path";

export { pathOfHand, type HandAt, type SiteOwn } from "./hand-path";

/**
 * How this build reads and writes links and addresses: the Core a link names by leaving its
 * address out, and the site's own chain, which an address leaves out of its path the same way.
 * The site keeps its chain for good, so a path written once never comes to name another chain's Hand.
 */
export const LINK_OPTIONS: LinkOptions = { canonicalCore: config.cores.canonical ?? null, siteChain: config.chain.id };

/** A Hand's path on this site. */
export function handPath(hand: HandAt): string {
  return pathOfHand(hand, { siteChain: config.chain.id, canonical: config.cores.canonical });
}

/** The chain a path names, as the router gives it: the site's own when the path leaves it out. */
export function chainOf(param: string | undefined): number {
  return param === undefined ? config.chain.id : Number(param);
}
