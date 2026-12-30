import { useCallback } from "react";

import { navigate, placeNow, usePlace } from "./router";

/**
 * What a screen made and still holds, kept in this tab's memory under an id a history entry can
 * carry (router.ts, `state.kept`). A result that lives only in a screen's own state is lost the
 * moment the person goes anywhere and comes back with the browser's Back: the entry returns, the
 * screen starts over, and it looks as if nothing had been made. With the id on its entry, the
 * screen finds its result again for as long as the tab lives.
 *
 * Nothing here is stored: a reload empties it, as it empties everything a tab holds. An entry
 * whose result is gone names where the result can be found again (`state.to`), and the screen
 * goes there.
 */
const kept = new Map<string, unknown>();

/** Keeps a value for the life of the tab; resolves with the id to put on the history entry. */
export function keepInTab(value: unknown): string {
  const id = crypto.randomUUID();
  kept.set(id, value);
  return id;
}

/** What was kept under an id, while this tab still holds it. */
export function keptInTab<T>(id: string | undefined): T | undefined {
  return id === undefined ? undefined : (kept.get(id) as T | undefined);
}

/**
 * Whether the page was loaded by coming back to an entry (a reload, Back, Forward) and not by
 * going somewhere anew. A browser keeps an entry's state when the same address is opened again,
 * so the state alone does not say which it was: someone who asks for the screen afresh wants the
 * screen, not the result an older visit left on that entry.
 */
export function cameBack(): boolean {
  const how = (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)?.type;
  return how === "reload" || how === "back_forward";
}

/**
 * A screen's result that stands on its history entry: read from the entry the tab is on, and put
 * on it by `keep`, which replaces the entry in place (the address does not change, nothing
 * scrolls). `to` names where the result is found once the tab's memory is gone, if anywhere.
 *
 * `keep` writes only while the tab is still on the screen's own address. A result that comes in
 * after the person went elsewhere (a send's first try settling seconds later) never takes the
 * entry they are on now, nor brings them back. It returns the id the result stands under. A
 * screen that waits takes the id when it starts (`keep(undefined)`) and gives it back with what
 * comes (`at`): that stands on its own entry, never on another one of the same screen.
 */
export function useKept<T>(path: string, to?: (value: T) => string | undefined): [T | undefined, (value: T | undefined, at?: string) => string | undefined] {
  const place = usePlace();
  const value = keptInTab<T>(place.state?.kept);
  const keep = useCallback((next: T | undefined, at?: string) => keepOn(path, next, next && to?.(next), at), [path]);
  return [value, keep];
}

/**
 * Puts `value` on the entry the tab is on, while that entry is still `path`'s; else does nothing.
 * With `at`, the id an earlier value got, `value` takes that one's place, and only the entry that
 * carries the id is written. Returns the id the value stands under, if any (useKept's `keep`).
 */
export function keepOn(path: string, value: unknown, to?: string, at?: string): string | undefined {
  if (at !== undefined) kept.set(at, value);
  const { path: here, state } = placeNow();
  if (here !== path || (at !== undefined && state?.kept !== at)) return at;
  const id = at ?? keepInTab(value);
  navigate(path, { replace: true, state: { ...(state ?? {}), kept: id, ...(to ? { to } : {}) } });
  return id;
}
