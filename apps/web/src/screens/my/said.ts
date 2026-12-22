import type { HandRef } from "@ahand/deliver";
import { useEffect, useState, useSyncExternalStore } from "react";

import { config } from "../../config";
import { listingOf, refKey } from "../../lists";
import { loadPrefs, setPref, type HandRecord } from "../../store/db";

/**
 * New comments under this device's own public Hands, for the list of raised Hands. The open lists
 * are asked for their whole board, the same page /hands reads, so none learns which Hand is whose.
 * A list counts the comments under each Hand and this device keeps how many of them the raiser has
 * seen on the Hand's page. A device that never opened that page has seen none.
 */
const LISTINGS = (config.lists ?? []).map(listingOf);
/** The board is asked for again this often while the list of raised Hands is on screen. */
const EVERY_MS = 30_000;

let kept: Record<string, number> | undefined;
let loading: Promise<void> | undefined;
let version = 0;
const listeners = new Set<() => void>();

function emit(): void {
  version++;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** What was seen, read once per tab. Storage refused (a private window): this tab keeps its own. */
function load(): Promise<void> {
  loading ??= loadPrefs()
    .then(
      (prefs) => prefs.said,
      () => undefined,
    )
    .then((found) => {
      kept = { ...found, ...kept };
      emit();
    });
  return loading;
}

/** The raiser sees `count` comments under the Hand now. True when that is more than before. */
export async function sawSaid(hand: HandRef, count: number): Promise<boolean> {
  await load();
  const before = kept![refKey(hand)] ?? 0;
  if (before === count) return false;
  kept = { ...kept, [refKey(hand)]: count };
  emit();
  await setPref("said", kept).catch(() => undefined);
  return count > before;
}

/** Whether a Hand of this device may stand in an open list. */
const mayBeListed = (record: HandRecord) => record.mode === "public" && record.handId !== undefined && record.chainId === config.chain.id;

/** How many comments the lists count under each Hand. Nothing is asked unless one of these Hands is public. */
export function useSaid(records: readonly HandRecord[]): ReadonlyMap<string, number> | undefined {
  const [said, setSaid] = useState<ReadonlyMap<string, number>>();
  const asks = LISTINGS.length > 0 && records.some(mayBeListed);
  useEffect(() => {
    if (!asks) return;
    let live = true;
    const ask = async () => {
      if (document.visibilityState !== "visible") return;
      const boards = await Promise.allSettled(LISTINGS.map((listing) => listing.hands()));
      // A list that does not answer now leaves what was read before.
      if (!live || boards.every((board) => board.status === "rejected")) return;
      const all = new Map<string, number>();
      // A Hand's page shows the first list that has it, so its count is that list's.
      for (const board of boards) if (board.status === "fulfilled") for (const one of board.value) if (!all.has(refKey(one.hand))) all.set(refKey(one.hand), one.comments);
      setSaid(all);
    };
    void ask();
    const timer = setInterval(() => void ask(), EVERY_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [asks]);
  return said;
}

/** How many of a Hand's comments the raiser has not seen on this device. */
export function useNewSaid(hand: HandRef | undefined, count: number | undefined): number {
  useSyncExternalStore(subscribe, () => version);
  useEffect(() => {
    if (count) void load();
  }, [count]);
  return hand && count && kept ? Math.max(0, count - (kept[refKey(hand)] ?? 0)) : 0;
}
