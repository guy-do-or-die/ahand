import { openAddress, type Hand, type LinkOptions } from "@ahand/sdk";
import { isAddressEqual } from "viem";

import type { ListShaker } from "../../config/schema";
import { makeShake } from "../hand/held";

/**
 * The link an open list gets for a public Hand when the list has a `shaker`: the raiser's own link
 * passed on once, in this page, by the Hand's root key, naming the list's shaker and keeping
 * nothing. So a Hand found through the list says on its route that it came from there, and the
 * raiser's own link stays direct. The pass is the raiser's word: nobody at the list signs it.
 *
 * `address` is the raiser's long address as it was written. `short` keeps the new one as an open
 * short link, or gives nothing when it could not be kept: then the list gets the long one.
 */
export async function listLinkOf(
  address: string,
  hand: Hand,
  shaker: ListShaker,
  ports: { site: string; options: LinkOptions; short: (address: string) => Promise<string | undefined> },
): Promise<string | undefined> {
  // The raiser is who the route already starts with: a pass to their own address would say nothing and be flagged.
  if (isAddressEqual(hand.raiser, shaker.address)) return undefined;
  const opened = await openAddress(address, async () => hand, ports.options);
  const made = await makeShake(opened, { marginBps: 0, payee: shaker.address }, ports.site, ports.options);
  return (await ports.short(made.address).catch(() => undefined)) ?? made.address;
}
