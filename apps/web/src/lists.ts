import type { HandRef } from "@ahand/deliver";
import type { BitsocialWallet } from "@ahand/sdk";
import type { Address, Hex } from "viem";

import { bitsocialListing } from "./bitsocial";
import type { ListConfig, ListKind, ListShaker } from "./config/schema";

/**
 * The open lists a public Hand is offered to (config `lists`), as the screens know them: each is a
 * name and one call. A list holds a copy for its own readers. The Hand lives in Core and in its
 * link, so a list that refuses, does not answer or is taken out of the configuration changes
 * nothing about the Hand.
 *
 * A list is also read: the page of open Hands (screens/hands) shows what stands in it, and a Hand's
 * own page the comments under it. What a list says is checked here before it is shown: a Hand by its
 * address against Core, a comment by its author's signature. So a list can leave something out and
 * can make nothing up.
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
  /** The raiser's name as this site shows it, for the list's other clients to write too. */
  by?: string;
  /** The Hand's terms as Core has them, for a list whose readers see no card; `decimals` only for a token this build lists. */
  terms: { reward: bigint; decimals?: number; expiry: number };
}

/** A Hand as a list names it: nothing of it is believed before its address is checked against Core. */
export interface ListedHand {
  hand: HandRef;
  /** Its link, as a path of this site. */
  link: string;
  /** Its own address with its public words, as a path of this site. */
  address: string;
  comments: number;
  /** The list names it among the thanked ones, not the open ones. */
  thanked?: true;
}

/** A comment whose author's signature was checked. */
export interface Comment {
  id: string;
  /** The author's address in the list. */
  author: string;
  /** The author's public key, for the default name. */
  publicKey: Uint8Array;
  /** The account whose own signature says the author is it, where one does. */
  account?: Address;
  /** The Hand's own inbox key says the author is the raiser. */
  raiser: boolean;
  /** The 👎 whose why it says, as the list names it: its transaction and the place of its `Down`. The reader proves it again (screens/down/why.ts). */
  down?: WhyPlace;
  text: string;
  /** Unix seconds, by the author's clock. */
  at: number;
}

/** Where a 👎 stands on the chain: its transaction and the place of its `Down` among the block's logs. */
export interface WhyPlace {
  tx: Hex;
  log: number;
}

/** What is said of a Hand in a list. */
export interface Thread {
  /** The Hand's entry in the list, which a comment names. */
  entry: string;
  /** Whether it takes comments now. */
  open: boolean;
  /** How many the list counts, as its `ListedHand.comments` does. */
  count: number;
  /** The id of the last one that came to the list. */
  last?: string;
  comments: Comment[];
}

/** What a comment is signed with: a key of its own for each Hand, and the Hand's inbox secret when the raiser writes. */
export interface Voice {
  secret: Hex;
  inboxSecret?: Hex;
  /** The name this site shows its author under, for the list's other clients to write too. */
  name?: string;
  /** The account the author put on the comment, by that account's own signature (`claim`). */
  wallet?: BitsocialWallet;
}

/** What an account signs to put itself on a comment key: a text the list's network fixed, and how its answer is read. */
export interface Claim {
  text: string;
  /** The account's answer as a comment carries it; undefined when this kind of account cannot say it there. */
  read(signature: Hex): BitsocialWallet | undefined;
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
  /** Where else the list is read, for the page of open Hands to lead to. */
  elsewhere: { name: string; at: string; url: string };
  /** Who stands first on the route of a Hand found through it, when the configuration names one. */
  shaker?: ListShaker;
  /** The open Hands in it, the newest first, then the thanked ones it still names. Rejects when the list does not answer. */
  hands(): Promise<ListedHand[]>;
  /** What is said of a Hand, by its inbox key; undefined when the list does not have the Hand. */
  thread(hand: HandRef, inbox: Hex | undefined): Promise<Thread | undefined>;
  /** What `account` signs to say the comments of `secret` are its own. */
  claim(secret: Hex, account: Address): Claim;
  /** Says a comment under the Hand's entry; with `down`, the why of that 👎, which the list proves before it takes it. */
  say(hand: HandRef, entry: string, text: string, voice: Voice, down?: WhyPlace): Promise<Offered>;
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

/** A Hand's name in a list, the same however its Core's address is written. */
export const refKey = ({ chainId, core, handId }: HandRef): string => `${chainId}/${core.toLowerCase()}/${handId}`;

/** The kinds a configuration names, each once: the raise makes one key for each. */
export function kindsOf(lists: readonly ListConfig[] = []): ListKind[] {
  return [...new Set(lists.map((list) => list.kind))];
}

/**
 * Offers the Hand to every list it has a key for, all at once. Never throws: a list that breaks did
 * not answer. `through` makes the link of a list that has a `shaker`; where it gives none or fails,
 * the list gets the raiser's own link.
 */
export async function offerToLists(listings: readonly Listing[], words: HandWords, secrets: ListSecrets, through?: (shaker: ListShaker) => Promise<string | undefined>): Promise<Answered[]> {
  return Promise.all(
    listings.flatMap((listing) => {
      const secret = secrets[listing.kind];
      if (!secret) return [];
      const offered = (async () => {
        const link = listing.shaker && (await through?.(listing.shaker).catch(() => undefined));
        return listing.offer(link ? { ...words, link } : words, secret);
      })().catch((): Offered => ({ ok: false, reason: "unreachable" }));
      return [offered.then((answer) => ({ name: listing.name, offered: answer }))];
    }),
  );
}

/** What one line can say of all of them: the lists that took the Hand, or, when none did, those that did not. */
export function outcomeOf(answers: readonly Answered[]): { listed: boolean; names: string[] } {
  const took = answers.filter((answer) => answer.offered.ok);
  return { listed: took.length > 0, names: [...new Set((took.length > 0 ? took : answers).map((answer) => answer.name))] };
}
