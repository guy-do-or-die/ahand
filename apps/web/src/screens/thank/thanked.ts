import { giveHash, openAddress, readThank, type Give, type SignalsList, type SignedShake } from "@ahand/sdk";
import { useEffect, useState } from "react";
import type { Address, Hex } from "viem";

import { clientOf } from "../../chain";
import { forHand, handKey } from "../../store/db";
import { rootListOf } from "../down/model";
import { GET_HAND, OPTIONS } from "../my/place";

/**
 * The Give a Hand was thanked for, as each side's device finds it: the raiser among the answers it
 * keeps, the helper in its own answer. Signals takes the Give itself (a Down on the helper, a
 * donation), and Core keeps only its hash.
 */

/** Where a Hand stands, as a record on the device keeps it. */
export interface PlaceOfHand {
  chainId: number;
  core: string;
  handId: string;
}

/** The thanked answer kept on the raiser's device, and the Hand's whole root list from its link. `give` null: no answer kept here is the one thanked. */
export function useThankedGive(chainId: number, core: Address | undefined, handId: bigint, state: string | undefined, dataHash: Hex | undefined): { give: Give | null | undefined; list: SignalsList | undefined } {
  const [found, setFound] = useState<{ give: Give | null | undefined; list: SignalsList | undefined }>({ give: undefined, list: undefined });
  useEffect(() => {
    if (!core || state !== "thanked" || !dataHash) return;
    let live = true;
    (async () => {
      const stored = await readThank(clientOf(chainId), core, handId);
      const records = await forHand("inbox", handKey(chainId, core, handId));
      const record = records.find((one) => one.id.toLowerCase() === stored.giveHash.toLowerCase());
      if (!record) return live && setFound({ give: null, list: undefined });
      const opened = await openAddress(record.giveLink, GET_HAND, OPTIONS);
      if (live) setFound({ give: opened.signedGive?.give ?? null, list: rootListOf(dataHash, opened.ofHand) });
    })().catch(() => live && setFound({ give: null, list: undefined }));
    return () => {
      live = false;
    };
  }, [core, chainId, handId, state, dataHash]);
  return found;
}

/** This device's own answer, when the Hand was thanked for it: its Give, null when it was not (or nobody was thanked), undefined while unknown. */
export function useOwnThanked(state: string | undefined, hand: PlaceOfHand, giveLink: string | undefined): Give | null | undefined {
  const route = useOwnThankedRoute(state, hand, giveLink);
  return route ? route.give : route;
}

/** The same, with the route the answer came by: its signed Shakes, as its own link holds them. */
export function useOwnThankedRoute(state: string | undefined, hand: PlaceOfHand, giveLink: string | undefined): { give: Give; signedShakes: readonly SignedShake[] } | null | undefined {
  const [own, setOwn] = useState<{ give: Give; signedShakes: readonly SignedShake[] } | null>();
  useEffect(() => {
    if (state === "expired" || state === "refunded") return setOwn(null);
    if (state !== "thanked" || !giveLink) return setOwn(undefined);
    let live = true;
    (async () => {
      const opened = await openAddress(giveLink, GET_HAND, OPTIONS);
      const give = opened.signedGive?.give;
      const stored = await readThank(clientOf(hand.chainId), hand.core as Address, BigInt(hand.handId));
      if (live) setOwn(give && stored.giveHash.toLowerCase() === giveHash(opened.hand, give).toLowerCase() ? { give, signedShakes: opened.signedShakes } : null);
    })().catch(() => undefined);
    return () => {
      live = false;
    };
  }, [state, giveLink, hand.chainId, hand.core, hand.handId]);
  return own;
}
