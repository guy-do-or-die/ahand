import type { LinkOptions } from "@ahand/sdk";
import { config } from "../config";
import { pathOfHand, type HandAt } from "./hand-path";

export { pathOfHand, type HandAt, type SiteOwn } from "./hand-path";

/**
 * How this build reads and writes links and addresses: the Core a link names by leaving its
 * address out, and the site's own chain, which an address leaves out of its path the same way.
 * A link names its chain, so it never opens another chain's Hand. A bare path (`/16`) does not: if
 * the site moves to another network, the same path names that network's Hand.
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
