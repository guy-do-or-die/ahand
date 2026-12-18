import { pathOfHand, type HandAt } from "./chain/hand-path";
import { config } from "./config";
import type { AppConfig } from "./config/schema";

/**
 * Whether this site shows a Hand (the configuration's `notShown`). The list names Hands by their
 * paths as their addresses write them, so a Hand is looked up by the same spelling: the site's
 * chain and the main contract left out (chain/hand-path.ts). The Hand's number is known before
 * anything is read: from the path of a numbered address, from the first bytes of a link, and from
 * a short link once it has become its long address. So a listed Hand's words are never read here,
 * and the network is not asked about it.
 *
 * Only the screens that show a Hand's words ask: the Hand view, /shake, /give and /print. What
 * moves money does not: /my/raised, /care, /thank, /tip, /waiting, /down and the passport work
 * for a listed Hand as for any other.
 */
export function notShownBy(by: Pick<AppConfig, "notShown" | "chain" | "cores">, hand: HandAt): boolean {
  const list = by.notShown;
  if (!list || list.length === 0) return false;
  return list.includes(pathOfHand(hand, { siteChain: by.chain.id, canonical: by.cores.canonical }));
}

/** Whether this build's configuration lists the Hand as one the site does not show. */
export function notShown(hand: HandAt): boolean {
  return notShownBy(config, hand);
}

/** The site's own name as the refusal says it: its host, e.g. "ahand.in". */
export const SITE_NAME = new URL(config.site).host;
