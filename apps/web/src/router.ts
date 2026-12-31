import { useSyncExternalStore } from "react";

import { isCopy } from "./config/own-rpc";

/**
 * A pathname router: patterns with `:params`, pushState and popstate, scroll reset. The fragment is
 * never routed: `navigate` refuses a target with `#`, so a link's text cannot enter history here.
 *
 * On the site the app's address is the page's own path and query. The copy people keep is one
 * file that opens from any folder of any address, or from disk, where the page's path is the
 * file's and cannot be changed. There the app's address (its path and its public query, nothing
 * else) rides in one parameter of the page's query, `at`: `ahand.html?at=%2Fthank`. A browser
 * lets a page opened from disk change its query, not its path.
 */

/** The one parameter a copy's page address carries: the app's own path and query. */
const AT = "at";

/** The app's own address out of a copy's page query. Anything that is not a path on this site is the start. */
export function copyAddress(pageSearch: string): { path: string; search: string } {
  const raw = new RegExp(`(?:^\\?|&)${AT}=([^&]*)`).exec(pageSearch)?.[1];
  let at = "/";
  try {
    if (raw !== undefined) at = decodeURIComponent(raw);
  } catch {
    at = "/";
  }
  if (!at.startsWith("/") || at.startsWith("//") || /[#\\]/.test(at)) at = "/";
  const query = at.indexOf("?");
  return query < 0 ? { path: at, search: "" } : { path: at.slice(0, query), search: at.slice(query) };
}

/** The app's own address at a page address: its path and query on the site, what `at` carries in a copy. */
export function addressOf(location: Pick<Location, "pathname" | "search">, copy: boolean = isCopy()): { path: string; search: string } {
  return copy ? copyAddress(location.search) : { path: location.pathname, search: location.search };
}

/** The page address for an app address: itself on the site; in a copy, the page's own path with the app's address in `at`. */
export function hrefFor(to: string, location: Pick<Location, "pathname">, copy: boolean = isCopy()): string {
  return copy ? `${location.pathname}?${AT}=${encodeURIComponent(to)}` : to;
}

export interface Place {
  path: string;
  search: string;
  /**
   * `kept`: the id of what this entry's
   * screen made, in the tab's memory (tab-kept.ts); `to`: where that result is found once the
   * tab's memory is gone; `listed`: this Hand was opened from the page of open Hands
   * (screens/hand/from-list.ts).
   */
  state: { kept?: string; to?: string; listed?: true } | null;
}
export type Params = Record<string, string>;

const listeners = new Set<() => void>();
let place: Place = read();
/** The entry as the page was loaded on it, before anything at start replaced its state. */
const arrived: Place = place;

/** Where this page was loaded, with the state its entry carried then (tab-kept.ts reads `to` from it after a reload). */
export function arrivedAt(): Place {
  return arrived;
}

function read(): Place {
  if (typeof window === "undefined") return { path: "/", search: "", state: null };
  const state = window.history.state as Place["state"];
  return { ...addressOf(window.location), state: state && typeof state === "object" ? state : null };
}

/** Re-reads the address after something else changed it (popstate, link intake). */
export function refresh(): void {
  place = read();
  for (const listener of listeners) listener();
}

if (typeof window !== "undefined") window.addEventListener("popstate", refresh);

/** Goes to a path on this site (with an optional query). Never with a fragment. */
export function navigate(to: string, options: { replace?: boolean; state?: Place["state"] } = {}): void {
  if (to.includes("#")) throw new Error("navigate: a fragment is never routed");
  if (!to.startsWith("/")) throw new Error("navigate: a path on this site starts with /");
  // Going to where the tab already is adds no entry: a link that is followed both by the page's
  // own handler and by `interceptLinks` would otherwise leave two, and Back would seem to do nothing.
  // Judged by the address as it is now, not as this module last read it.
  const now = read();
  if (!options.replace && to === now.path + now.search && JSON.stringify(options.state ?? null) === JSON.stringify(now.state)) return;
  window.history[options.replace ? "replaceState" : "pushState"](options.state ?? null, "", hrefFor(to, window.location));
  if (!options.replace) window.scrollTo(0, 0);
  refresh();
}

/** Matches a pattern like "/:chain/:hand/proof" against a path; each param must pass its rule. */
export function matchPath(pattern: string, path: string, rules: Record<string, RegExp> = {}): Params | undefined {
  const want = pattern.split("/").filter(Boolean);
  const have = path.split("/").filter(Boolean);
  if (want.length !== have.length) return undefined;
  const params: Params = {};
  for (let i = 0; i < want.length; i++) {
    const part = want[i]!;
    let value: string;
    try {
      value = decodeURIComponent(have[i]!);
    } catch {
      return undefined;
    }
    if (part.startsWith(":")) {
      const name = part.slice(1);
      if (rules[name] && !rules[name]!.test(value)) return undefined;
      params[name] = value;
    } else if (part !== value) return undefined;
  }
  return params;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
/** Calls `listener` each time the tab moves, outside React (miniapp.ts keeps a client's back button by it). */
export const watchPlace = subscribe;
const current = () => place;

/** Where the router last read this tab to be, outside React (link-carry.ts keeps the Hand-view mark by it). */
export function placeNow(): Place {
  return place;
}

/** Where this tab is, re-rendering the caller when it moves. */
export function usePlace(): Place {
  return useSyncExternalStore(subscribe, current, current);
}

/** Whether a press on a link is the plain one that moves this tab: the main button and no modifier, which asks for a new tab or window. */
export function pressHere(event: Pick<MouseEvent, "button" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

/** Lets plain same-site `<a href="/…">` links move without a page load (no modifier, no target, no `#`). One with `data-listed` says so on the entry it opens. */
export function interceptLinks(root: HTMLElement): () => void {
  const onClick = (event: MouseEvent) => {
    if (event.defaultPrevented || !pressHere(event)) return;
    const anchor = (event.target as Element | null)?.closest?.("a");
    const href = anchor?.getAttribute("href");
    if (!anchor || !href || !href.startsWith("/") || href.startsWith("//") || href.includes("#")) return;
    if (anchor.target || anchor.hasAttribute("download") || anchor.dataset.reload !== undefined) return;
    event.preventDefault();
    navigate(href, anchor.dataset.listed !== undefined ? { state: { listed: true } } : {});
  };
  root.addEventListener("click", onClick);
  return () => root.removeEventListener("click", onClick);
}
