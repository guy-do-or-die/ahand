import { useCallback, useId, useSyncExternalStore } from "react";

/**
 * One source stands open at a time. A figure, a mark or a disclosure opens what it rests on when
 * it is pressed, and opening the next one shuts the last, so a page under the lens stays the
 * length of the page without it, plus one block.
 *
 * Sources of the same `group` share the place. A page that folds whole sections (the passport)
 * gives them a group of their own, so a source opened inside a section does not shut the section.
 */

const opened = new Map<string, string>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useOpenOne(group = "source"): { id: string; open: boolean; toggle: () => void } {
  const id = useId();
  const read = useCallback(() => opened.get(group) === id, [group, id]);
  // The app is drawn in the browser only: a static draw (a test) reads the same store.
  const open = useSyncExternalStore(subscribe, read, read);
  const toggle = useCallback(() => {
    if (opened.get(group) === id) opened.delete(group);
    else opened.set(group, id);
    for (const listener of listeners) listener();
  }, [group, id]);
  return { id, open, toggle };
}

/** Shuts everything, for a test that starts from a clean page. */
export function shutAll(): void {
  opened.clear();
  for (const listener of listeners) listener();
}
