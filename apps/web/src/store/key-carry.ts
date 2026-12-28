import type { Hex } from "viem";

import { addSpareKey, deviceClock, dropStoreKeysOf, importStoreKey, setStoreKey, storeKeyOwners } from "./db";

/**
 * An account's store key carried across a reload of this tab, so that a person who is logged in
 * reads what the device keeps for them as soon as the page is back, without waiting for the keys
 * confirmation (about a second). The key itself opens only the device's own store (db.ts
 * "sealing"): it signs nothing, rebuilds no link and no inbox key, and does not open the secrets of the
 * account's copies on the relays; those still wait for the confirmation. A Hand that came from
 * another device, or was raised with keys of its own, has them in that store.
 *
 * An account that went over to other keys, or confirmed in the first form before, has the store
 * keys of its earlier confirmations carried behind the present one, in the same way.
 *
 * How it is carried. The key is split into two shares, each alone a random string:
 *
 *   - one in `window.name`, written while the page is open. It lives with the tab, in memory
 *     (measured in Chromium: it is in none of the profile's files), and survives a reload;
 *   - the other in this tab's `sessionStorage`, written only as the page leaves (`pagehide`),
 *     because a browser may write session storage to disk (measured in Chromium: it does).
 *
 * So a whole key is never in storage, and while the page is open only one share exists outside
 * the page's memory. Both are erased on every load before they are used, when the page comes
 * back from the back-forward cache with its memory intact, and when the account leaves.
 *
 * How narrow it is:
 *
 *   - Only a key derived from the account's confirmation is carried. The key a device keeps for
 *     an account with none to derive is already on the device.
 *   - Used only within `KEY_CARRY_MS` of the page leaving, by this device's clock, and only when
 *     someone is on their way back in (main.tsx: the mark of a kept session). When that ends with
 *     nobody in, or with another account, the key is dropped (`keepStoreKeysOf`).
 *   - Another tab gets neither share; a tab opened from this one may get a copy of the session
 *     storage, never `window.name`. Another site this tab goes to may read `window.name` in
 *     some browsers (measured: Chromium passes it on, WebKit clears it): one share, which opens
 *     nothing. After that the carry is simply lost and the confirmation opens the store as before.
 *   - A `window.name` that something else set is left alone, and then nothing is carried.
 *   - Storage that refuses carries nothing and throws nothing.
 *
 * What stays: between a page leaving and its next load the second share may be on disk; a tab
 * that is closed and never loaded again leaves it there, useless without the first. Whoever has
 * this very tab, alive and logged in, has the account itself, with or without this.
 */

/** How long a carried key stays good: a reload is seconds; a tab restored later waits for the confirmation. */
export const KEY_CARRY_MS = 10 * 60_000;

const NAME_TAG = "ahand-key:";
/** One key, or several one after another. */
const KEYS = /^0x([0-9a-f]{64})+$/;

/** `ownerKey` → the key's bytes, its random slot id, and the share of it that stands in `window.name`. */
const held = new Map<string, { slot: string; key: Hex; pad: Hex }>();
let watching = false;

const xor = (a: Hex, b: Hex): Hex => `0x${Array.from({ length: (a.length - 2) / 2 }, (_, i) => (parseInt(a.slice(2 + 2 * i, 4 + 2 * i), 16) ^ parseInt(b.slice(2 + 2 * i, 4 + 2 * i), 16)).toString(16).padStart(2, "0")).join("")}`;
const randomPad = (length: number): Hex => `0x${Array.from(crypto.getRandomValues(new Uint8Array(length)), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
const randomSlot = (): string => Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");

/** Our own `window.name`, or a free one: never one that something else set. */
function nameIsOurs(): boolean {
  return typeof window !== "undefined" && (window.name === "" || window.name.startsWith(NAME_TAG));
}

function writeName(): void {
  if (!nameIsOurs()) return;
  window.name = held.size === 0 ? "" : NAME_TAG + JSON.stringify(Object.fromEntries([...held.values()].map((one) => [one.slot, one.pad])));
}

function eraseSlot(): void {
  try {
    sessionStorage.removeItem("ahand-key-carry");
  } catch {
    // storage refused: nothing was written either
  }
}

function leaving(): void {
  if (held.size === 0 || !nameIsOurs() || !window.name.startsWith(NAME_TAG)) return;
  try {
    sessionStorage.setItem("ahand-key-carry", JSON.stringify({ at: deviceClock(), shares: Object.fromEntries([...held].map(([by, one]) => [one.slot, { by, share: xor(one.key, one.pad) }])) }));
  } catch {
    // storage refused: the next load waits for the confirmation
  }
}

function watch(): void {
  if (watching || typeof window === "undefined") return;
  watching = true;
  window.addEventListener("pagehide", leaving, true);
  // Back from the back-forward cache: this page's memory is intact, so nothing needs carrying.
  window.addEventListener("pageshow", (event) => {
    if ((event as PageTransitionEvent).persisted) eraseSlot();
  });
}

/** The bytes of the store keys this tab holds for an account, if it holds a derived one. */
export function heldKey(by: string): Hex | undefined {
  return held.get(by)?.key;
}

/** Keeps a derived store key's bytes in this tab, to carry them across a reload. */
export function holdKey(by: string, key: Hex): void {
  if (!KEYS.test(key)) return;
  if (held.get(by)?.key === key) return;
  held.set(by, { slot: randomSlot(), key, pad: randomPad((key.length - 2) / 2) });
  writeName();
  watch();
}

/** Lets go of what is held and carried for one account on one chain and Core. */
export function dropHeldFor(by: string): void {
  if (!held.delete(by)) return;
  writeName();
  eraseSlot();
}

/** Lets go of what is held and carried for a raiser (on every chain and Core), or for everyone. */
export function dropHeld(raiser?: string): void {
  const tail = raiser ? `:${raiser.toLowerCase()}` : undefined;
  for (const by of [...held.keys()]) if (!tail || by.endsWith(tail)) held.delete(by);
  writeName();
  eraseSlot();
}

/**
 * Takes what was carried into this load, erasing both shares at once whether or not they are
 * used: the keys of every account carried, or none when a share is missing, malformed or older
 * than `KEY_CARRY_MS`.
 */
export function takeCarriedKeys(): [string, Hex][] {
  if (typeof window === "undefined") return [];
  // Both places are read and erased before anything is parsed: what is malformed is gone too.
  let name = "";
  let stored: string | null = null;
  try {
    if (window.name.startsWith(NAME_TAG)) {
      name = window.name.slice(NAME_TAG.length);
      window.name = "";
    }
    stored = sessionStorage.getItem("ahand-key-carry");
    sessionStorage.removeItem("ahand-key-carry");
  } catch {
    return [];
  }
  const parsed = (text: string | null): Record<string, unknown> => {
    try {
      const value: unknown = text ? JSON.parse(text) : undefined;
      return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  };
  const pads = parsed(name);
  const carried = parsed(stored);
  const age = typeof carried.at === "number" ? deviceClock() - carried.at : Number.NaN;
  const shares = carried.shares;
  if (!(age >= 0 && age <= KEY_CARRY_MS) || !shares || typeof shares !== "object") return [];
  const out: [string, Hex][] = [];
  for (const [slot, entry] of Object.entries(shares as Record<string, unknown>)) {
    const pad = pads[slot];
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const { by, share } = entry as { by?: unknown; share?: unknown };
    if (typeof by === "string" && by.length > 0 && typeof share === "string" && typeof pad === "string" && KEYS.test(share) && KEYS.test(pad) && share.length === pad.length) {
      out.push([by, xor(share as Hex, pad as Hex)]);
    }
  }
  return out;
}

/** Hands the carried keys to the store and holds them again, so the next reload carries them too. */
export async function openCarried(keys: [string, Hex][]): Promise<void> {
  for (const [by, key] of keys) {
    try {
      const [now, ...before] = await Promise.all(key.slice(2).match(/.{64}/g)!.map((one) => importStoreKey(`0x${one}`)));
      setStoreKey(by, now!);
      for (const one of before) addSpareKey(by, one);
      holdKey(by, key);
    } catch {
      // not a key: the confirmation opens the store
    }
  }
}

/**
 * Keeps only the store keys of the account that is in, and drops every other: called when someone
 * has come back in, or has not. A key carried for one account must not stay in a tab where
 * another account, or nobody, turned out to be in.
 */
export function keepStoreKeysOf(account: string | undefined): void {
  const tail = account ? `:${account.toLowerCase()}` : undefined;
  for (const by of storeKeyOwners()) {
    if (tail && by.endsWith(tail)) continue;
    const raiser = by.slice(by.lastIndexOf(":") + 1);
    dropStoreKeysOf(raiser);
    dropHeld(raiser);
  }
  for (const by of [...held.keys()]) if (!tail || !by.endsWith(tail)) dropHeld(by.slice(by.lastIndexOf(":") + 1));
}
