import type { ElsewhereConfig } from "./config/schema";

/**
 * The way to the other site (the configuration's `elsewhere`): the test site for the site on Base,
 * and the other way round. A Hand there is never opened here, so a link to it leads on: the same
 * address at the other site, its `d` and its link byte for byte. The link stays after `#`, which no
 * browser sends to a server, and goes from this tab's memory straight into the address it opens.
 */

/** A chain's number in a Hand's path, when the Hand's own number (or its Core's) follows. */
const chainIn = (chainId: number) => new RegExp(`/${chainId}(?=/(?:0x[0-9a-fA-F]{40}/)?[0-9]+(?:[/?]|$))`);

/**
 * `place` (a path with its query) at the other site, or undefined when there is none for `chainId`.
 * There the chain is the site's own, so its number is left out of the path, as in every address it writes.
 */
export function placeThere(other: ElsewhereConfig | undefined, chainId: number, place: string): string | undefined {
  return other?.chainId === chainId ? `${other.site}${place.replace(chainIn(chainId), "")}` : undefined;
}

/** What stands after the site in an address this app opens: a Hand's path with its query, or "/h/". */
const PLACE = /^https?:\/\/[^/]+(\/(?:h\/|(?:[0-9]+\/)?(?:0x[0-9a-fA-F]{40}\/)?[0-9]+)(?:\?.*)?)$/;

/** A held link at the other site. One that came with no address of a Hand's stands under "/h/", as a bare link does. */
export function linkThere(other: ElsewhereConfig | undefined, chainId: number, link: { before: string; fragment: string }): string | undefined {
  const place = placeThere(other, chainId, PLACE.exec(link.before)?.[1] ?? "/h/");
  return place && `${place}#${link.fragment}`;
}

/**
 * The path here for a Hand's path written at the other site: its chain is put in, and this site's
 * own left out. The other way round of `placeThere`. A number alone there is that site's Hand,
 * unless the address carries a link: the link names its chain itself (`linkChain`), and one written
 * while that site stood on this site's network names this one.
 */
export function pathFromThere(other: ElsewhereConfig, siteChain: number, path: string, linkChain: number = other.chainId): string {
  if (chainIn(siteChain).test(path)) return path.replace(chainIn(siteChain), "");
  return linkChain !== siteChain && /^\/(?:0x[0-9a-fA-F]{40}\/)?[0-9]+$/.test(path) ? `/${linkChain}${path}` : path;
}
