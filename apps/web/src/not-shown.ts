import { pathOfHand, type HandAt } from "./chain/hand-path";
import { config } from "./config";
import type { AppConfig } from "./config/schema";

/**
 * Whether this site shows a Hand (the configuration's `notShown`). The list names Hands by their
 * paths as their addresses write them, so a Hand is looked up by the same spelling: the site's
 * chain and the main contract left out (chain/hand-path.ts). The Hand's number is known from the
 * path of a numbered address and from the first bytes of a link, before the chain is asked about
 * it or the link is opened. A short link carries no number: its long address is fetched from the
 * relays and decrypted first, and is then refused by its own first bytes, before it is opened.
 *
 * No screen draws a listed Hand's words, for anyone. The screens that are about them refuse it:
 * the Hand view, /shake, /give and /print. What moves money keeps it, drawn without its words:
 * /my/raised, /care, /thank, /tip, /down; /waiting and the passport never draw words. /check
 * leaves them out of its reading with no network.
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
