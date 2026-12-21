import type { Hex } from "viem";

import { bitsocialListing } from "./bitsocial";
import type { ListConfig, ListKind } from "./config/schema";

/**
 * The open lists a public Hand is offered to (config `lists`), as the screens know them: each is a
 * name and one call. A list holds a copy for its own readers. The Hand lives in Core and in its
 * link, so a list that refuses, does not answer or is taken out of the configuration changes
 * nothing about the Hand.
 *
 * Another kind of list is another entry in `ListConfig`, its adapter (bitsocial.ts is one) and its
 * case in `listingOf`. The raise flow and the screens stay as they are.
 */

/** What a list is given: the Hand's own words and its link, the same its public address already shows. */
export interface HandWords {
  title: string;
  /** Empty for a Hand without details. */
  content: string;
  link: string;
}

/** What became of one offer: the entry's own id and its author there, or why there is none. */
export type Offered = { ok: true; id: string; author: string } | { ok: false; reason: "refused" | "unreachable"; detail?: string };

/** One list. */
export interface Listing {
  /** Which kind it is; the Hand's key for it is derived under this name (`postSecretOf`). */
  kind: ListKind;
  /** Its name on screen. */
  name: string;
  /** Offers the Hand, signed with the Hand's own key for this kind of list. */
  offer(words: HandWords, secret: Hex): Promise<Offered>;
}

/** The Hand's keys for its lists, one per kind. In memory only. */
export type ListSecrets = Partial<Record<ListKind, Hex>>;

/** One list with what it answered. */
export interface Answered {
  name: string;
  offered: Offered;
}

/** The adapter of a configured list. */
export function listingOf(list: ListConfig): Listing {
  switch (list.kind) {
    case "bitsocial":
      return bitsocialListing(list);
  }
}

/** The kinds a configuration names, each once: the raise makes one key for each. */
export function kindsOf(lists: readonly ListConfig[] = []): ListKind[] {
  return [...new Set(lists.map((list) => list.kind))];
}

/** Offers the Hand to every list it has a key for, all at once. Never throws: a list that breaks did not answer. */
export async function offerToLists(listings: readonly Listing[], words: HandWords, secrets: ListSecrets): Promise<Answered[]> {
  return Promise.all(
    listings.flatMap((listing) => {
      const secret = secrets[listing.kind];
      if (!secret) return [];
      const offered = (async () => listing.offer(words, secret))().catch((): Offered => ({ ok: false, reason: "unreachable" }));
      return [offered.then((answer) => ({ name: listing.name, offered: answer }))];
    }),
  );
}

/** What one line can say of all of them: the lists that took the Hand, or, when none did, those that did not. */
export function outcomeOf(answers: readonly Answered[]): { listed: boolean; names: string[] } {
  const took = answers.filter((answer) => answer.offered.ok);
  return { listed: took.length > 0, names: [...new Set((took.length > 0 ? took : answers).map((answer) => answer.name))] };
}
