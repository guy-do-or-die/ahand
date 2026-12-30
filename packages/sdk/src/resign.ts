import { isAddressEqual, zeroAddress, type Address, type Hex } from "viem";

import { giveHash } from "./hash.js";
import type { Eip712Domain, Hand, SignedGive, SignedShake } from "./types.js";

/**
 * Re-signed Gives: a later Give for the same Hand whose route drops shakers of a route already
 * seen. Judged by Hand and route, never by signer alone, so one-time keys do not defeat it.
 *
 * A route is its keys: the Hand's root key, then each Shake's next key. Keys are fresh at every
 * pass, so a key on two routes is the same link in the same hands. The shaker at position k holds
 * keys[k] and signs Shake k, which pays payees[k] if it kept a share.
 *
 *   re-signed  the route rejoins a key of an earlier route after skipping its shakers (a middle
 *              cut); or the same payee or signer as an earlier Give appears on a route that drops
 *              shakers who kept a share (a tail cut by the same person)
 *   branch     any other route. Two lines from one shaker look so, and so does a cut by a helper with
 *              a new address: no signature tells the two apart, so this is not a word for "fair"
 *   same       the Give already seen
 *   first      nothing seen for this Hand yet
 */

/**
 * A Give as the raiser's device has seen it: by Hand and route, never by signer. A Hand is its
 * chain, its Core and its number: the same number on another chain or Core is another Hand.
 */
export interface SeenGive {
  chainId: number;
  core: Address;
  handId: bigint;
  /** The route's keys from the root key on (`routeKeys`). */
  keys: Address[];
  /** The payee of each Shake, in route order (zero where a Shake kept nothing). */
  payees: Address[];
  signer: Address;
  payee: Address;
  giveHash: Hex;
}

/** A shaker a later route left out. */
export interface DroppedShaker {
  /** The shaker's place on the earlier route: it held `keys[position]` and signed Shake `position`. */
  position: number;
  key: Address;
  /** What that shaker's Shake paid; absent where it kept nothing. */
  payee?: Address;
}

/** What `judgeGive` says of a Give that arrives, beside those seen before it. */
export type GiveVerdict = "first" | "same" | "branch" | "re-signed";

/** The root key, then each Shake's next key. */
export function routeKeys(hand: Hand, signedShakes: readonly SignedShake[]): Address[] {
  return [hand.rootKey, ...signedShakes.map(({ shake }) => shake.nextKey)];
}

/** A Give in the form `judgeGive` compares, from what an opened give link holds (`opened.domain`, `opened.hand`, …). */
export function seenGiveOf(
  domain: Eip712Domain,
  hand: Hand,
  signedShakes: readonly SignedShake[],
  signedGive: SignedGive,
): SeenGive {
  const { give } = signedGive;
  return {
    chainId: domain.chainId,
    core: domain.verifyingContract,
    handId: hand.handId,
    keys: routeKeys(hand, signedShakes),
    payees: signedShakes.map(({ shake }) => (shake.nextClaimBps < shake.claimBps ? shake.payee : zeroAddress)),
    signer: give.signer,
    payee: give.payee,
    giveHash: giveHash(hand, give),
  };
}

function shakerAt(route: SeenGive, position: number): DroppedShaker {
  const payee = route.payees[position];
  const shaker: DroppedShaker = { position, key: route.keys[position] };
  if (payee !== undefined && !isAddressEqual(payee, zeroAddress)) shaker.payee = payee;
  return shaker;
}

/** The earlier route's shakers that a later route skips before rejoining one of its keys. */
function skippedOnRejoin(earlier: SeenGive, later: SeenGive): DroppedShaker[] {
  // A key's first place: a route may come back to a key it already passed, and the loop must not
  // count as shakers left out by those who go on from that key without it.
  const placeOf = new Map<string, number>();
  earlier.keys.forEach((key, position) => {
    if (!placeOf.has(key.toLowerCase())) placeOf.set(key.toLowerCase(), position);
  });
  const skipped: DroppedShaker[] = [];
  let last = -1;
  for (const key of later.keys) {
    const place = placeOf.get(key.toLowerCase());
    if (place === undefined) continue;
    for (let position = last + 1; position < place; ++position) skipped.push(shakerAt(earlier, position));
    last = Math.max(last, place);
  }
  return skipped;
}

/** The earlier route's shakers after the two routes part that kept a share and are not on the later one. */
function droppedPaid(earlier: SeenGive, later: SeenGive): DroppedShaker[] {
  const onLater = new Set(later.keys.map((key) => key.toLowerCase()));
  let common = 0;
  while (common < earlier.keys.length && common < later.keys.length && isAddressEqual(earlier.keys[common], later.keys[common])) ++common;
  const dropped: DroppedShaker[] = [];
  // Shaker common-1 signed on both routes, unless the later route ends at that very key: then its
  // Shake is gone as well. The shakers after it on the earlier route are the ones left out.
  const from = common === later.keys.length ? Math.max(common - 1, 0) : common;
  for (let position = from; position < earlier.payees.length; ++position) {
    const shaker = shakerAt(earlier, position);
    if (shaker.payee !== undefined && (position < common || !onLater.has(shaker.key.toLowerCase()))) dropped.push(shaker);
  }
  return dropped;
}

function sharePerson(earlier: SeenGive, later: SeenGive): boolean {
  const them = [earlier.signer, earlier.payee].filter((address) => !isAddressEqual(address, zeroAddress));
  return [later.signer, later.payee].some((address) => them.some((other) => isAddressEqual(address, other)));
}

/** Judges a Give that arrives against those this device has seen for the same Hand, and names the shakers it left out. */
export function judgeGive(seen: SeenGive[], incoming: SeenGive): { verdict: GiveVerdict; dropped: DroppedShaker[] } {
  const earlier = seen.filter(
    (give) => give.handId === incoming.handId && give.chainId === incoming.chainId && isAddressEqual(give.core, incoming.core),
  );
  if (earlier.length === 0) return { verdict: "first", dropped: [] };
  if (earlier.some((give) => give.giveHash.toLowerCase() === incoming.giveHash.toLowerCase())) return { verdict: "same", dropped: [] };

  const dropped = new Map<string, DroppedShaker>();
  const add = (shakers: DroppedShaker[]) => {
    for (const shaker of shakers) if (!dropped.has(shaker.key.toLowerCase())) dropped.set(shaker.key.toLowerCase(), shaker);
  };
  for (const route of earlier) {
    add(skippedOnRejoin(route, incoming));
    if (sharePerson(route, incoming)) add(droppedPaid(route, incoming));
  }
  if (dropped.size === 0) return { verdict: "branch", dropped: [] };
  return { verdict: "re-signed", dropped: [...dropped.values()].sort((a, b) => a.position - b.position) };
}
