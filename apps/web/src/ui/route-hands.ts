import { raiserShakes, type Hand, type SignedGive, type SignedShake } from "@ahand/sdk";
import { isAddressEqual, zeroAddress, type Address } from "viem";

import type { ListShaker } from "../config/schema";
import type { AccountName, NameSource } from "../names";

/*
 * The route's people, worked out from a signed route. No React here, so screens' pure modules
 * (screens/hand/held.ts) and their tests use it too; RouteProofs draws what it returns.
 */

/** One hand on the route. Labels are positions and facts, never relationships. */
export interface RouteHand {
  role: "raiser" | "shaker" | "giver";
  /** Shown short and in mono. Leave it out where no address was named: the route says "someone". */
  address?: Address;
  /**
   * The account whose own signature covers this Shake (the SDK's `readShaker`): the one the app may
   * say passed the Hand on. Absent where nobody signed, whatever address the Shake names: that one
   * was written in by whoever made the Shake, and could be anyone's. The raiser's is the account
   * Core records as having raised the Hand.
   */
  account?: Address;
  /**
   * A name people know the `account` by (names.ts), as written on screen. Without an account only on
   * the first pass of a Hand from an open list (`nameFrom` "list", `routeHandsOf` `lists`).
   */
  name?: string;
  /** Where `name` is from. */
  nameFrom?: NameSource;
  /** An earlier account on the route goes by the same default name. */
  another?: true;
  /**
   * "raiser": this Shake paid its share to, or handed the link to, the raiser's own address (the
   * SDK's `raiserShakes`). Core allows it; the route says so on the hand
   * and on its back.
   */
  flag?: "raiser";
  /** This device made the pass (screens/shake/own.ts): the row says "you", and nobody is told that it reached them through themselves. */
  ours?: true;
  /**
   * A shaker a later, re-signed route left out: drawn crossed out with the
   * share it had kept, and said to screen readers as left out. It is not part of the signed route,
   * so it never turns over and is not counted among the hands.
   */
  dropped?: { margin?: string };
}

/** A shaker a later route left out, at its place on the earlier route (the SDK's `judgeGive`). */
export interface LeftOut {
  /** It held `keys[position]` of the earlier route and signed its Shake `position`. */
  position: number;
  key: Address;
  payee?: Address;
  /** The margin it had kept, already written for the page ("10%"); absent where it kept nothing. */
  margin?: string;
}

/**
 * `hands` with the accounts that signed their own Shake, by the Shake's place, and the names found
 * for them. The raiser needs no signature here: Core records the account that raised the Hand.
 */
export function withPeople(hands: readonly RouteHand[], accounts: readonly (Address | undefined)[], names: ReadonlyMap<string, AccountName>): RouteHand[] {
  let place = 0;
  return hands.map((hand) => {
    if (hand.role === "giver" || hand.dropped) return hand;
    const account = hand.role === "raiser" ? hand.address : accounts[place++];
    if (!account) return hand;
    const found = names.get(account.toLowerCase());
    // Whoever signed the pass is who made it, whatever address it names.
    const { name: _name, nameFrom: _from, ...bare } = hand;
    return { ...bare, account, ...(found ? { name: found.name, nameFrom: found.source, ...(found.another ? { another: found.another } : {}) } : {}) };
  });
}

/**
 * The hands of a signed route, as every screen draws them: the raiser, one hand per Shake (named by
 * the payee it wrote, "someone" where it wrote none), and the giver of a Give (named by
 * its payee, or by its signer where the screen speaks about who answered). A Shake whose payee or
 * next key is the raiser's own address carries the "raiser" flag (`raiserShakes`). Shakers a
 * re-signed route left out are put back at their places, crossed out.
 *
 * `lists`: who stands first on Hands from the build's open lists. Anyone can write their address
 * into a pass, so it names them on the first pass alone: that one is signed by the Hand's root key,
 * which is the raiser's, so there it is the raiser's own word that the list has the Hand.
 *
 * `ours`: the keys this device's own passes handed the Hand to, lower case.
 */
export function routeHandsOf(
  route: { hand: Pick<Hand, "raiser">; signedShakes: readonly SignedShake[]; signedGive?: SignedGive },
  options: { giver?: "payee" | "signer"; leftOut?: readonly LeftOut[]; lists?: readonly ListShaker[]; ours?: ReadonlySet<string> } = {},
): RouteHand[] {
  const flagged = new Set(raiserShakes(route.hand.raiser, route.signedShakes).map((shake) => shake.position));
  const first = route.signedShakes[0]?.shake.payee;
  const list = first && options.lists?.find(({ address }) => isAddressEqual(address, first));
  const passes: RouteHand[] = route.signedShakes.map(({ shake }, position) => ({
    role: "shaker",
    ...(isAddressEqual(shake.payee, zeroAddress) ? {} : { address: shake.payee }),
    ...(list && position === 0 ? { name: list.name, nameFrom: "list" as const } : {}),
    ...(flagged.has(position) ? { flag: "raiser" as const } : {}),
    ...(options.ours?.has(shake.nextKey.toLowerCase()) ? { ours: true as const } : {}),
  }));
  // Walk the earlier route's places: a left-out shaker stands at its own place, the later route's
  // passes fill the others in order.
  const left = [...(options.leftOut ?? [])].sort((a, b) => a.position - b.position);
  const merged: RouteHand[] = [];
  let next = 0;
  for (let place = 0; next < passes.length || left.some((shaker) => shaker.position >= place); place++) {
    const out = left.find((shaker) => shaker.position === place);
    if (out) merged.push({ role: "shaker", address: out.payee ?? out.key, dropped: out.margin ? { margin: out.margin } : {} });
    else if (next < passes.length) merged.push(passes[next++]!);
  }
  const hands: RouteHand[] = [{ role: "raiser", address: route.hand.raiser }, ...merged];
  if (route.signedGive) hands.push({ role: "giver", address: options.giver === "signer" ? route.signedGive.give.signer : route.signedGive.give.payee });
  return hands;
}

