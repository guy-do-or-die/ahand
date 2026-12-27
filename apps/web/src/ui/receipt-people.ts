import type { ReceiptRow, SignedShake } from "@ahand/sdk";
import { isAddressEqual, type Address } from "viem";

import type { RouteHand } from "./route-hands";

/** Whom a receipt's "passed it on" rows may name, by the Shake's position; `undefined` in a place: someone, who gave no name. */
export type ReceiptPeople = readonly (Pick<RouteHand, "name" | "another"> | undefined)[];

/**
 * How many of `route`'s Shakes, from the first on, are the ones the Hand was thanked through: each
 * must hand the Hand to the same key, for the same payee and share, as Core's `Shaken` says.
 */
function shared(rows: readonly ReceiptRow[], route: readonly SignedShake[]): number {
  const shaken = rows.filter((row) => row.eventName === "Shaken");
  const parts = route.findIndex(({ shake }, position) => {
    const args = shaken[position]?.log.args;
    if (!args?.nextKey || !args.payee) return true;
    return !isAddressEqual(args.nextKey as Address, shake.nextKey) || !isAddressEqual(args.payee as Address, shake.payee) || Number(args.claimBps) !== shake.claimBps || Number(args.nextClaimBps) !== shake.nextClaimBps;
  });
  return parts < 0 ? route.length : parts;
}

/** Whether `route` is the whole route the Hand was thanked through. */
export function thankedRoute(rows: readonly ReceiptRow[], route: readonly SignedShake[]): boolean {
  return route.length === rows.filter((row) => row.eventName === "Shaken").length && shared(rows, route) === route.length;
}

/**
 * The people of a route the reader holds, for the rows of the receipt that are the very same
 * Shakes. Core records keys and payees and no names, so names come only from the link or answer in
 * the reader's hands, and only as far as it is the route that was thanked: where the two part, the
 * rest of the rows name nobody. `hands` is `useRouteHands` of that route.
 */
export function receiptPeople(rows: readonly ReceiptRow[], route: readonly SignedShake[], hands: readonly RouteHand[]): ReceiptPeople {
  const shakers = hands.filter((hand) => hand.role === "shaker" && !hand.dropped);
  return shakers.slice(0, shared(rows, route)).map((hand) => (hand.name ? { name: hand.name, ...(hand.another ? { another: hand.another } : {}) } : undefined));
}
