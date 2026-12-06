import { MOD_SHARE_BPS, raiserShakes, type Hand, type SignedGive, type SignedShake } from "@ahand/sdk";
import { isAddressEqual, zeroAddress, type Address } from "viem";

/*
 * The route's people, worked out from a signed route. No React here, so screens' pure modules
 * (screens/hand/held.ts) and their tests use it too; RouteProofs draws what it returns.
 */

/** One hand on the route. Labels are positions and facts, never relationships. */
export interface RouteHand {
  role: "raiser" | "shaker" | "giver";
  /** Shown short and in mono. Leave it out where no address was named: the route says "someone". */
  address?: Address;
  /** A name the caller has proved for the address (an ENS name that resolves both ways). */
  name?: string;
  /**
   * "raiser": this Shake paid its share to, or handed the link to, the raiser's own address (the
   * SDK's `raiserShakes`). Core allows it; the route says so on the hand
   * and on its back.
   */
  flag?: "raiser";
  /**
   * The mod's share of a guarded Hand: the route's first Shake, made by the raise itself, paying the
   * mod's J_id at most MOD_SHARE_BPS. No person passed the link there: the screens do not count it
   * among those who passed it on, and name it the mod's.
   */
  mod?: true;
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
 * The hands of a signed route, as every screen draws them: the raiser, one hand per Shake (named by
 * the payee it wrote, "someone" where it wrote none), and the giver of a Give (named by
 * its payee, or by its signer where the screen speaks about who answered). A Shake whose payee or
 * next key is the raiser's own address carries the "raiser" flag (`raiserShakes`). Shakers a
 * re-signed route left out are put back at their places, crossed out. Given the mod's J_id (`mod`, the
 * configuration's pinned one), a first Shake that pays it its share carries the "mod" mark.
 */
export function routeHandsOf(
  route: { hand: Pick<Hand, "raiser">; signedShakes: readonly SignedShake[]; signedGive?: SignedGive },
  options: { giver?: "payee" | "signer"; leftOut?: readonly LeftOut[]; mod?: Address | undefined } = {},
): RouteHand[] {
  const flagged = new Set(raiserShakes(route.hand.raiser, route.signedShakes).map((shake) => shake.position));
  const { mod } = options;
  const passes: RouteHand[] = route.signedShakes.map(({ shake }, position) => ({
    role: "shaker",
    ...(isAddressEqual(shake.payee, zeroAddress) ? {} : { address: shake.payee }),
    ...(flagged.has(position) ? { flag: "raiser" as const } : {}),
    ...(position === 0 && mod && isAddressEqual(shake.payee, mod) && shake.claimBps - shake.nextClaimBps <= MOD_SHARE_BPS ? { mod: true as const } : {}),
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

