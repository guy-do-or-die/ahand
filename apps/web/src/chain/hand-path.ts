import type { Address } from "viem";

/** A Hand as a path names it. */
export interface HandAt {
  chainId: number;
  core?: Address | string;
  handId: bigint | string;
}

/** What a path leaves out because it is the site's own: its chain, and the Core a link names by leaving its address out. */
export interface SiteOwn {
  siteChain: number;
  canonical?: Address | string | null;
}

/**
 * A Hand's path, in the one spelling an address uses (packages/sdk address.ts): its number alone
 * on the site's chain and the canonical Core, the chain first when it is another, the Core before
 * the number when it is not the canonical one. `"/12"`, `"/42220/12"`, `"/0x…/12"`.
 */
export function pathOfHand({ chainId, core, handId }: HandAt, own: SiteOwn): string {
  const chain = chainId === own.siteChain ? "" : `/${chainId}`;
  const named = core && !(own.canonical && core.toLowerCase() === own.canonical.toLowerCase()) ? `/${core.toLowerCase()}` : "";
  return `${chain}${named}/${handId.toString()}`;
}
