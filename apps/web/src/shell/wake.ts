/**
 * The moments a page's network may have changed under it: it is visible again (a phone unlocked,
 * a tab brought back), the browser says it is back online, or the page came back from the
 * back/forward cache. Connections opened before such a moment may be dead without having closed.
 */

const listeners = new Set<() => void>();
let watching = false;

function woke(): void {
  for (const listener of [...listeners]) listener();
}

/** Calls `listener` at each such moment, for as long as the page lives. */
export function onWake(listener: () => void): void {
  listeners.add(listener);
  if (watching || typeof document === "undefined" || typeof window === "undefined") return;
  watching = true;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") woke();
  });
  window.addEventListener("online", woke);
  window.addEventListener("pageshow", (event) => {
    if ((event as PageTransitionEvent).persisted) woke();
  });
}
