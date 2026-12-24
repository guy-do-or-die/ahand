import { useSyncExternalStore } from "react";

import { setPref } from "../store/db";

/**
 * The ground of the previews of the links this device hands over: paper, or ink. A chat's theme
 * is not known to the preview service, so whoever sends a link chooses how its picture looks, on
 * /raise beside the picture itself; the choice is kept in `prefs` on this device and written into
 * each address it hands over (`withInk` in @ahand/card: `th=d` before `#`, outside the link).
 */

let ink = false;
const listeners = new Set<() => void>();

/** Starts with the choice this device kept, or paper. Called once at boot. */
export function initCardInk(saved: boolean | undefined): void {
  ink = saved === true;
  for (const listener of listeners) listener();
}

export function cardInk(): boolean {
  return ink;
}

/** The writes of the choice, one after another, so the last one made is the one kept (as shell/lens.ts). */
let saving: Promise<void> = Promise.resolve();

export function setCardInk(next: boolean): void {
  ink = next;
  for (const listener of listeners) listener();
  saving = saving.then(() => setPref("cardInk", next)).catch(() => undefined);
}

function watch(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Whether this device's previews stand on ink, re-rendering the caller when it flips. */
export function useCardInk(): boolean {
  return useSyncExternalStore(watch, cardInk, cardInk);
}
