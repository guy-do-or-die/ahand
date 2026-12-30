import { getHandFor, openAddress, openKeyIn, type OpenedAddress } from "@ahand/sdk";
import { useEffect, useState } from "react";
import { isAddressEqual, zeroAddress, type Address } from "viem";

import { CLIENTS } from "../../chain";
import { LINK_OPTIONS } from "../../chain/paths";
import { config } from "../../config";
import { originHere } from "../../here";
import { openOpenShort } from "../../short";
import { forHand, handKey, type OwnPass } from "../../store/db";
import { arrivedShaken } from "../../store/helped";

/**
 * A link the person made, opened by them again: from the person's own post, say. The route in it has
 * their own pass at its end, so an answer from it would put them on the way to themselves. The device
 * keeps the key each of its passes handed the Hand to (an address, no secret), so it knows such a
 * link, and for a public Hand the open short link the person had come by, which hides nothing. "Me"
 * then answers from that one (screens/give/index.tsx). An own link alone could not be answered
 * without the pass: the key before it is not in it.
 */

/** Every pass the person made on a Hand, wherever on a route: on this device, and what is here of their account's other devices. */
export async function ownPasses(hand: { chainId: number; core: string; handId: bigint }): Promise<OwnPass[]> {
  const key = handKey(hand.chainId, hand.core, hand.handId);
  const here = await forHand("shaken", key).catch(() => []);
  return [...here, ...arrivedShaken().filter((record) => record.hand === key)].flatMap((record) => record.made ?? []);
}

type Route = Pick<OpenedAddress, "signedShakes">;

/** This device's pass that made the opened link: the route's last one, if it is ours. */
export function madeHere(opened: Route, passes: readonly OwnPass[]): OwnPass | undefined {
  const last = opened.signedShakes.at(-1)?.shake.nextKey.toLowerCase();
  return last === undefined ? undefined : passes.find((pass) => pass.key === last);
}

/** The addresses the passes named that `opened` has beyond `before`; undefined unless it is the same route and every one of those passes was made here. */
export function passedSince(opened: Route, before: Route, passes: readonly OwnPass[]): Address[] | undefined {
  const start = before.signedShakes.length;
  if (start >= opened.signedShakes.length) return undefined;
  if (!before.signedShakes.every(({ shake }, place) => isAddressEqual(shake.nextKey, opened.signedShakes[place]!.shake.nextKey))) return undefined;
  const since = opened.signedShakes.slice(start);
  const ours = new Set(passes.map((pass) => pass.key));
  if (!since.every(({ shake }) => ours.has(shake.nextKey.toLowerCase()))) return undefined;
  return since.map(({ shake }) => shake.payee).filter((payee) => !isAddressEqual(payee, zeroAddress));
}

/** The link the person had come by before their own passes, and whom those passes named. */
export interface CameBy {
  opened: OpenedAddress;
  named: Address[];
}

/** Whether `account` may answer from the link before the passes: only when they named nobody else, or that person would lose their place on the route. */
export function answersFrom(before: CameBy | undefined, account: Address | undefined): before is CameBy {
  return before !== undefined && before.named.every((address) => account !== undefined && isAddressEqual(address, account));
}

/** Reads the link the person had come by; undefined where the opened one is not their own, or the earlier one is not kept or does not open. */
async function cameBy(opened: OpenedAddress): Promise<CameBy | undefined> {
  const { chainId, core } = opened.head;
  const passes = await ownPasses({ chainId, core, handId: opened.hand.handId });
  const from = madeHere(opened, passes)?.from;
  const openKey = from ? openKeyIn(from) : undefined;
  if (!openKey) return undefined;
  const long = await openOpenShort(openKey, originHere(), config.relays, config.firstRelays ? { first: config.firstRelays } : {});
  const before = await openAddress(`${long.before}#${long.fragment}`, getHandFor(CLIENTS, config.cores.trusted), LINK_OPTIONS);
  const same = before.head.chainId === chainId && isAddressEqual(before.head.core, core) && before.hand.handId === opened.hand.handId;
  const named = same && before.linkKey ? passedSince(opened, before, passes) : undefined;
  return named && { opened: before, named };
}

/** `cameBy` for a screen: "reading" until it is known, then the earlier link or undefined. */
export function useCameBy(opened: OpenedAddress | undefined): CameBy | undefined | "reading" {
  const [read, setRead] = useState<{ of: OpenedAddress; before: CameBy | undefined }>();
  useEffect(() => {
    if (!opened) return;
    let live = true;
    cameBy(opened).then(
      (before) => live && setRead({ of: opened, before }),
      () => live && setRead({ of: opened, before: undefined }),
    );
    return () => {
      live = false;
    };
  }, [opened]);
  if (!opened) return undefined;
  return read?.of === opened ? read.before : "reading";
}
