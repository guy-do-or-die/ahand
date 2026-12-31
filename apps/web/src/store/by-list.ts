import type { HandRef } from "@ahand/deliver";
import { fromText, peekLink, seenShort } from "@ahand/sdk";

import { LINK_OPTIONS } from "../chain/paths";
import { handKey } from "./db";
import type { OpenedLink } from "./memory";

/**
 * Of which Hands every link this tab has opened came from the configuration's open lists: in the
 * tab's own `sessionStorage`, the Hand's name (chain, Core, number, as its address has them) with
 * "list" or "sent", and nothing of any link.
 *
 * A reload forgets an opened link (memory.ts). One that came from an open list is public already,
 * so the Hand view may take it from the list again (screens/hand/from-list.ts). A link somebody
 * sent carries them on its route, and the list's in its place would cut them out of their share. So
 * the first link of a Hand from anywhere else says "sent" of it, for good, whether the list's came
 * before it or after. A link that does not say which Hand it is for may be for any, so after one no
 * list is asked at all. A tab whose storage refuses asks none.
 */

type Way = "list" | "sent";
/** Stands for every Hand: a link was opened here that names none. */
const ANY = "*";

const nameOf = (hand: HandRef): string => handKey(hand.chainId, hand.core, hand.handId);

/** The Hand a link names, from its first bytes; undefined for one that names none. */
export function handIn(link: Pick<OpenedLink, "fragment">): HandRef | undefined {
  try {
    const { chainId, core, handId } = peekLink(fromText(link.fragment), LINK_OPTIONS);
    return { chainId, core, handId: handId.toString() };
  } catch {
    return undefined;
  }
}

function ways(): Record<string, Way> {
  return JSON.parse(sessionStorage.getItem("ahand-by-list") ?? "{}") as Record<string, Way>;
}

function note(name: string, way: Way): void {
  try {
    const before = ways();
    if (before[name] === "sent" || before[name] === way) return;
    // Taken away first: a storage that is full refuses the new words and not this.
    if (way === "sent") sessionStorage.removeItem("ahand-by-list");
    sessionStorage.setItem("ahand-by-list", JSON.stringify({ ...before, [name]: way }));
  } catch {
    // Storage refused: it holds no "list", and no list is asked.
  }
}

/** Said of every link as it is opened (memory.ts `remember`), before it is held. A short link is left until it gives its long one, which says the Hand. */
export function noteLink(link: OpenedLink): void {
  try {
    if (seenShort(link.before, link.fragment)) return;
  } catch {
    // A short link's key at an address no short link stands at: it names no Hand.
  }
  const hand = handIn(link);
  if (hand) note(nameOf(hand), link.listed ? "list" : "sent");
  else noteUnread();
}

/** A link somebody sent whose Hand is not known: a short one no relay gave, or a broken one. */
export function noteUnread(): void {
  note(ANY, "sent");
}

/** Whether links from an open list are all this tab has opened of this Hand. */
export function onlyByList(hand: HandRef | undefined): boolean {
  try {
    const all = ways();
    return hand !== undefined && all[ANY] === undefined && all[nameOf(hand)] === "list";
  } catch {
    return false;
  }
}
