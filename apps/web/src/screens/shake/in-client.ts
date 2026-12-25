/**
 * The address that opens a short link in the site's Farcaster mini app (config `miniApp`): the mini
 * app's own address with the link's path after it. Only an open short link has all of itself in its
 * path: one with a part after "#" is left as it is, for Farcaster passes no fragment on, and one
 * with "?" too, which no open short link has.
 * Undefined where the site has no mini app or the link is not the site's.
 */
export function inClient(short: string, miniApp: { link: string } | undefined, site: string): string | undefined {
  if (!miniApp) return undefined;
  let link: URL;
  try {
    link = new URL(short);
  } catch {
    return undefined;
  }
  if (link.hash !== "" || link.search !== "" || link.origin !== new URL(site).origin || link.pathname === "/") return undefined;
  return `${miniApp.link}${link.pathname}`;
}
