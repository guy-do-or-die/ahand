import { giveHash, openAddress, readThank, type Give, type MatchedData, type SignalsList, type SignedShake } from "@ahand/sdk";
import { useEffect, useState } from "react";
import { zeroHash, type Address, type Hex } from "viem";

import { clientOf } from "../../chain";
import { describedOf } from "../../store/copies";
import { forHand, handKey } from "../../store/db";
import { unlockedFor, type Unlocked } from "../../store/keys";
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

/** Where the network has not said whose answer was thanked, it is asked again after this long. */
const AGAIN_MS = 3_000;
/** Each pause is twice the last, up to this one. */
const AGAIN_MOST_MS = 60_000;

/** Asks until the network has said; returns how to stop. */
function untilSaid(ask: () => Promise<void>): () => void {
  let live = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const go = (pause: number) =>
    void ask().catch(() => {
      if (live) timer = setTimeout(() => go(Math.min(pause * 2, AGAIN_MOST_MS)), pause);
    });
  go(AGAIN_MS);
  return () => {
    live = false;
    clearTimeout(timer);
  };
}

/** The hash Core keeps of the Give a Hand was thanked for. Throws where the node has none: it stands a block behind the one that said the Hand was thanked. */
async function thankedHash(chainId: number, core: Address, handId: bigint): Promise<string> {
  const stored = await readThank(clientOf(chainId), core, handId);
  if (stored.giveHash === zeroHash) throw new Error("this node does not have the thank yet");
  return stored.giveHash.toLowerCase();
}

/** The hash of the Give a thanked Hand was thanked for, asked of Core until it is known; undefined while unknown, or while nobody was thanked. */
export function useThankedHash(state: string | undefined, core: Address | undefined, handId: bigint, chainId: number): string | undefined {
  const [found, setFound] = useState<string>();
  useEffect(() => {
    setFound(undefined);
    if (state !== "thanked" || !core) return;
    let live = true;
    const stop = untilSaid(async () => {
      const hash = await thankedHash(chainId, core, handId);
      if (live) setFound(hash);
    });
    return () => {
      live = false;
      stop();
    };
  }, [state, core, handId, chainId]);
  return found;
}

/** The thanked answer kept on the raiser's device, the Hand's whole root list from its link, and what else its link carries of the Hand. `give` null: no answer kept here is the one thanked. */
export function useThankedGive(chainId: number, core: Address | undefined, handId: bigint, state: string | undefined, dataHash: Hex | undefined): { give: Give | null | undefined; list: SignalsList | undefined; ofHand?: MatchedData } {
  const [found, setFound] = useState<{ give: Give | null | undefined; list: SignalsList | undefined; ofHand?: MatchedData }>({ give: undefined, list: undefined });
  useEffect(() => {
    if (!core || state !== "thanked" || !dataHash) return;
    let live = true;
    (async () => {
      const stored = await readThank(clientOf(chainId), core, handId);
      const records = await forHand("inbox", handKey(chainId, core, handId));
      const record = records.find((one) => one.id.toLowerCase() === stored.giveHash.toLowerCase());
      if (!record) return live && setFound({ give: null, list: undefined });
      const opened = await openAddress(record.giveLink, GET_HAND, OPTIONS);
      if (live) setFound({ give: opened.signedGive?.give ?? null, list: rootListOf(dataHash, opened.ofHand), ofHand: opened.ofHand });
    })().catch(() => live && setFound({ give: null, list: undefined }));
    return () => {
      live = false;
    };
  }, [core, chainId, handId, state, dataHash]);
  return found;
}

/** How many kept answers of one Hand are opened to find its list: the thanked one first. */
const LIST_TRIES = 3;

/**
 * A Hand's whole root list from the account's own record of its raise (store "hands"), which the
 * account's devices give each other (store/copies.ts): the description made again from the
 * raiser's words and the Hand's keys (`describedOf`), the keys from the record where it carries
 * them, else from the master of the record's turn among those this account's confirmation opened
 * here. Undefined for a record that is sealed or empty here, and where nothing made again is the
 * Hand's dataHash.
 */
export async function raisedListOf(chainId: number, core: Address, handId: bigint, dataHash: Hex, sessionOf: (raiser: string) => Unlocked | undefined = (raiser) => unlockedFor(chainId, core, raiser)): Promise<SignalsList | undefined> {
  for (const record of await forHand("hands", handKey(chainId, core, handId))) {
    if (record.sealed || !record.title || record.n < 0) continue;
    try {
      const described = await describedOf(record, sessionOf(record.raiser), dataHash);
      const list = described && rootListOf(dataHash, { statements: [...(described.publicPart?.statements ?? []), ...(described.linkPart?.statements ?? [])], texts: [] });
      if (list) return list;
    } catch {
      // Words or keys that make no Hand: the answers may still hold its list.
    }
  }
  return undefined;
}

/**
 * A thanked Hand's whole root list, as this device keeps it: from the account's own record of the
 * raise first (`raisedListOf`), which comes to each of the account's devices, then from the give
 * links of the answers kept here for the Hand, the thanked one (`thanked`, its Give's hash) first,
 * each checked against the Hand's dataHash (`rootListOf`). Undefined when none of them holds it, as
 * on a device that has neither the raise's record nor an answer of the Hand.
 */
export async function keptListOf(chainId: number, core: Address, handId: bigint, dataHash: Hex, thanked: Hex): Promise<SignalsList | undefined> {
  const raised = await raisedListOf(chainId, core, handId, dataHash).catch(() => undefined);
  if (raised) return raised;
  const key = handKey(chainId, core, handId);
  const records = await forHand("inbox", key);
  const first = (id: string) => (id.toLowerCase() === thanked.toLowerCase() ? 0 : 1);
  const tried = [...records].sort((a, b) => first(a.id) - first(b.id)).slice(0, LIST_TRIES);
  // Answers that opened and held no list are not opened again on the next look while they are still all this device keeps of the Hand.
  const these = `${dataHash}:${tried.map((record) => record.id).join(",")}`;
  if (tried.length > 0 && LISTLESS.get(key) === these) return undefined;
  let opened = true;
  for (const record of tried) {
    try {
      const list = rootListOf(dataHash, (await openAddress(record.giveLink, GET_HAND, OPTIONS)).ofHand);
      if (list) return list;
    } catch {
      // A link that does not open holds no list: the next one may, and this one is tried again next look.
      opened = false;
    }
  }
  if (opened && tried.length > 0) LISTLESS.set(key, these);
  return undefined;
}

/** By Hand, for the page's life: the answers kept here that all opened and held none of its list. */
const LISTLESS = new Map<string, string>();

/**
 * This device's own answer, when the Hand was thanked for it: its Give, null when it was not (or
 * nobody was thanked), undefined while unknown. A node a block behind the one that said the Hand was
 * thanked has no thank yet: that is no word of another answer, so it is asked again, as is one that
 * did not answer.
 */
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
    const stop = untilSaid(async () => {
      const opened = await openAddress(giveLink, GET_HAND, OPTIONS);
      const give = opened.signedGive?.give;
      const thanked = await thankedHash(hand.chainId, hand.core as Address, BigInt(hand.handId));
      if (live) setOwn(give && thanked === giveHash(opened.hand, give).toLowerCase() ? { give, signedShakes: opened.signedShakes } : null);
    });
    return () => {
      live = false;
      stop();
    };
  }, [state, giveLink, hand.chainId, hand.core, hand.handId]);
  return own;
}
