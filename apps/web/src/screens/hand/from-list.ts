import type { HandRef } from "@ahand/deliver";
import { openKeyIn, type OpenedAddress } from "@ahand/sdk";
import { useEffect, useState } from "react";

import { trusts } from "../../chain";
import { LINK_OPTIONS } from "../../chain/paths";
import { config } from "../../config";
import { originHere } from "../../here";
import { listingOf, refKey, type Listing } from "../../lists";
import { openOpenShort } from "../../short";
import { onlyByList } from "../../store/by-list";
import type { OpenedLink } from "../../store/memory";
import { openHeld } from "./held";
import { getHand } from "./useHeld";

/**
 * A Hand opened from the open list, after a reload. Nobody sent this reader a link, so there is no
 * message to open it from again; the list still has it, and it is taken from there as the list's
 * row takes it. Only where the history entry says it was opened from the list (router.ts
 * `state.listed`) and every link of this Hand the tab opened came from one (store/by-list.ts): a
 * link somebody sent is never replaced.
 */

/** How long the Hand's page, drawn already, waits for the list and the link before it says it has none. */
const AGAIN_MS = 8_000;

/** The list's link and what it opened to, so that the page that asked draws it at once. */
export interface Found {
  link: OpenedLink;
  opened: OpenedAddress;
}

/**
 * The lists' link of a Hand, opened and proved against Core as any link is; undefined when no list
 * has it or its link opens another address than `own`, the page's own path and query. Throws where
 * a list, a relay or the network does not answer.
 */
export async function linkFromLists(hand: HandRef, own: string, listings: readonly Pick<Listing, "hands">[] = (config.lists ?? []).map(listingOf)): Promise<Found | undefined> {
  const answers = await Promise.allSettled(listings.map((listing) => listing.hands()));
  // The row /hands draws: the first list that names the Hand.
  const listed = answers.flatMap((answer) => (answer.status === "fulfilled" ? answer.value : [])).find((one) => refKey(one.hand) === refKey(hand));
  const openKey = listed && openKeyIn(listed.link);
  if (!openKey) return undefined;
  const long = await openOpenShort(openKey, originHere(), config.relays, config.firstRelays ? { first: config.firstRelays } : {});
  const url = new URL(long.before);
  if (url.pathname + url.search !== own) return undefined;
  const opened = await openHeld(long, getHand, LINK_OPTIONS, trusts);
  return opened.head.kind === "live" ? { link: { ...long, via: "address", short: listed.link, listed: true }, opened } : undefined;
}

/**
 * Asks the lists for the link of `hand`, whose page stands at `own`, once and beside the page;
 * undefined asks nothing. True while they are asked. `onFound` gets the link, never after
 * `AGAIN_MS`: by then the page has said that it has none.
 */
export function useListLink(hand: HandRef | undefined, own: string, onFound: (found: Found) => void): boolean {
  const key = hand && onlyByList(hand) ? `${refKey(hand)} ${own}` : undefined;
  const [settled, setSettled] = useState<string>();
  useEffect(() => {
    if (!hand || !key) return;
    let live = true;
    const settle = (found?: Found) => {
      if (!live) return;
      live = false;
      clearTimeout(timer);
      // Found: still asked for until the page holds it, so that nothing is said of no link in between.
      if (found) onFound(found);
      else setSettled(key);
    };
    const timer = setTimeout(() => settle(), AGAIN_MS);
    linkFromLists(hand, own).then(settle, () => settle());
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [key]); // `key` carries the Hand and its address
  return key !== undefined && settled !== key;
}
