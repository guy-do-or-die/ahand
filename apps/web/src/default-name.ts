import { hexToBytes, isAddress, keccak256, stringToBytes, type Address, type Hex } from "viem";

import { KINDS } from "./default-name-words";

/*
 * A name for an account that has none of its own (Farcaster, ENS, a claimed one), worked out from
 * the address alone: no network, no registry, nothing issued. The same account is the same two
 * words on every device and in every language; they are never translated.
 *
 * Such a name tells people apart and is remembered better than "0x70…79C8". It is not a name the
 * person chose, nor a claim about who they are, nor theirs alone: there are 11,539 names, many
 * accounts share each, and an account with any given name can be made in seconds. So:
 *   - nothing is ever decided by it: the account is what is proved, paid and opened;
 *   - it stands only where the account's own signature was checked (on a route, the account that
 *     signed its pass), never on an address somebody else wrote in;
 *   - the account's mark (ui/PersonDisc) stands beside it.
 *
 * It is written in two ways. The label, "mended-oar", is what a registry of names would carry. On
 * screen it is "Mended Oar". A name somebody claimed is shown whole, "mended-oar.ahand.eth", so a
 * name fallen by lot and a name held never look alike.
 */

/** The tag of this way of naming: these lists, read this way. Another way, or another list, is another tag. */
export const NAME_FORMAT = "aHand.name/1";

/** How many names there are. */
export const NAME_COUNT = KINDS.reduce((sum, { first, things }) => sum + first.length * things.length, 0);

const TAG = stringToBytes(NAME_FORMAT);

/**
 * The account's name as a label: two lowercase words and a hyphen. The address is hashed under the
 * tag, so one made to look a certain way (leading zeros) falls like any other, and every name is
 * as likely as the next.
 */
export function nameLabel(account: Address): string {
  // Capitals are a way of writing an address, not part of it.
  if (!isAddress(account, { strict: false })) throw new Error(`not an address: ${account}`);
  const tagged = new Uint8Array(TAG.length + 20);
  tagged.set(TAG);
  tagged.set(hexToBytes(account.toLowerCase() as Hex), TAG.length);
  let place = Number(BigInt(keccak256(tagged)) % BigInt(NAME_COUNT));
  for (const { first, things } of KINDS) {
    if (place < first.length * things.length) return `${first[Math.floor(place / things.length)]}-${things[place % things.length]}`;
    place -= first.length * things.length;
  }
  throw new Error("unreachable: the place is under NAME_COUNT");
}

/** A label as the screens write it: "mended-oar" is "Mended Oar". */
export function nameOnScreen(label: string): string {
  return label.replace(/(^|-)([a-z])/g, (_, hyphen: string, letter: string) => (hyphen ? " " : "") + letter.toUpperCase());
}

export interface DefaultName {
  /** "Mended Oar". */
  name: string;
  /** "mended-oar". */
  label: string;
  /**
   * Somebody earlier on this route, another account, has the same name. The screens then say
   * "another Mended Oar" (`routeProofs.another` in ui/words.data.ts), the mark beside it.
   */
  another: boolean;
}

/**
 * The default names of a route's accounts, by account in lower case. Pass them in the route's
 * order, and only those that are to be shown under a default name. Who comes first keeps the plain
 * name, so a name already seen does not change when the route grows; an account met twice is one
 * person and no "another".
 */
export function routeNames(accounts: readonly Address[]): Map<string, DefaultName> {
  const names = new Map<string, DefaultName>();
  const taken = new Set<string>();
  for (const account of accounts) {
    const key = account.toLowerCase();
    if (names.has(key)) continue;
    const label = nameLabel(account);
    names.set(key, { name: nameOnScreen(label), label, another: taken.has(label) });
    taken.add(label);
  }
  return names;
}
