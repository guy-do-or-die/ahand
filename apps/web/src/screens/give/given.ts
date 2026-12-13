import { useEffect, useState, useSyncExternalStore } from "react";
import type { Hex } from "viem";

import { trusts } from "../../chain";
import { all, put, type GivenRecord } from "../../store/db";

/**
 * The giver's own record of an answer that no outbox entry holds (store/db.ts `given`): the Hand
 * named no inbox, the build has no relay, or the outbox could not write it down. The words and the
 * salt they were hashed under stay on this device, as an outbox entry keeps them for an answer that
 * was sent, so the giver can prove the words later. Nothing here is sent.
 */

let loaded: Promise<void> | undefined;
let ready = false;
const records = new Map<string, GivenRecord>();
const listeners = new Set<() => void>();
let version = 0;

function notify(): void {
  version++;
  for (const listener of [...listeners]) listener();
}

function load(): Promise<void> {
  loaded ??= all("given")
    .then((found) => {
      for (const record of found) records.set(record.id, record);
    })
    .catch(() => undefined)
    .then(() => {
      ready = true;
      notify();
    });
  return loaded;
}

/**
 * Writes the record down; resolves with its id, or undefined where storage is refused (some
 * private windows), and then the salt lives only in this tab.
 */
export async function keepGiven(answer: { hand: GivenRecord["hand"]; giveLink: string; words: string; salt: Hex }, now: () => number = Date.now): Promise<string | undefined> {
  const record: GivenRecord = {
    id: crypto.randomUUID(),
    hand: answer.hand,
    giveLink: answer.giveLink,
    ...(answer.words ? { words: answer.words } : {}),
    answerSalt: answer.salt,
    at: Math.floor(now() / 1000),
  };
  try {
    await put("given", record);
  } catch {
    return undefined;
  }
  records.set(record.id, record);
  notify();
  return record.id;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Every such record this device keeps for a Hand this site reads, newest first, re-rendering the caller when one is written. */
export function useGiven(): { loaded: boolean; records: GivenRecord[] } {
  const [, setTick] = useState(0);
  useEffect(() => {
    void load().then(() => setTick((n) => n + 1));
  }, []);
  useSyncExternalStore(subscribe, () => version);
  return { loaded: ready, records: [...records.values()].filter(({ hand }) => trusts(hand.chainId, hand.core)).sort((a, b) => b.at - a.at || a.id.localeCompare(b.id)) };
}
