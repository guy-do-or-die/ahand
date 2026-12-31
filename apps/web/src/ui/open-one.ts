import { useCallback, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";

import { calm, drawIn, follow, hold, reveal } from "./reveal";

/**
 * One source stands open at a time. A figure, a mark or a disclosure opens what it rests on when
 * it is pressed, and opening the next one shuts the last, so a page under the lens stays the
 * length of the page without it, plus one block.
 *
 * Sources of the same `group` share the place. A page that folds whole sections (the passport)
 * gives them a group of their own, so a source opened inside a section does not shut the section.
 * A part that shares its place with nothing (a sheet's settings, a Hand's comments) is `local`:
 * it holds its own state.
 *
 * Whatever opens here is drawn in and brought into view by the press that opened it (ui/reveal.ts,
 * design/components.css `[data-unfolding]`): the part is the element with its `id` (or `body`), the
 * head the control that names it in `aria-controls` (or `headRef`). When the one that shuts stood
 * above the head, the page holds the head where it was pressed (the control the press came from,
 * when `toggle` is its `onClick`, or `headRef`). A
 * press that shuts moves nothing, and nothing moves or draws in when a page is drawn: only a press.
 */

const opened = new Map<string, string>();
/** What each open source opened, while it stands: so the next one can tell whether it was above. */
const bodies = new Map<string, HTMLElement>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function tell(): void {
  for (const listener of listeners) listener();
}

export interface OpenOne {
  id: string;
  open: boolean;
  /** Given as the control's `onClick`, the control pressed is the head when `headRef` is left off. */
  toggle: (press?: { currentTarget: EventTarget | null }) => void;
  /** The control that opens it. Left off, the control pressed (or, once open, the one that names the part in `aria-controls`) is it. */
  headRef: (element: HTMLElement | null) => void;
  /** For what it opens. Left off, the element with the part's `id` is it. */
  body: { id: string; ref: (element: HTMLElement | null) => void };
}

/**
 * `drawsItself`: the part has its own unfolding (the landing's habits, which grow their row and slide
 * the lines under them down): it is neither drawn in nor brought into view, and only the head is held.
 */
export function useOpenOne(
  group = "source",
  { local = false, grows = false, drawsItself = false }: { local?: boolean; grows?: boolean; drawsItself?: boolean } = {},
): OpenOne {
  const id = useId();
  const read = useCallback(() => opened.get(group) === id, [group, id]);
  // The app is drawn in the browser only: a static draw (a test) reads the same store.
  const shared = useSyncExternalStore(subscribe, read, read);
  const [own, setOwn] = useState(false);
  const open = local ? own : shared;
  const headRef = useRef<HTMLElement | null>(null);
  const bodyRef = useRef<HTMLElement | null>(null);
  const setHead = useCallback((element: HTMLElement | null) => {
    headRef.current = element;
  }, []);
  const setBody = useCallback((element: HTMLElement | null) => {
    bodyRef.current = element;
  }, []);
  const headOf = () => headRef.current ?? document.querySelector<HTMLElement>(`[aria-controls="${CSS.escape(id)}"]`);
  const bodyOf = () => bodyRef.current ?? document.getElementById(id);
  const pressed = useRef(false);

  const toggle = useCallback((press?: { currentTarget: EventTarget | null }) => {
    const opening = !(local ? own : opened.get(group) === id);
    pressed.current = opening;
    const change = () => {
      if (local) setOwn(opening);
      else {
        if (opening) opened.set(group, id);
        else opened.delete(group);
        tell();
      }
    };
    const other = local ? undefined : opened.get(group);
    const above = other !== undefined && other !== id ? bodies.get(other) : undefined;
    // Only where something stands open on the page is there a head to hold (and a document to look in).
    const shuts = opening && above?.isConnected ? above : undefined;
    const head = shuts ? (headRef.current ?? (press?.currentTarget instanceof HTMLElement ? press.currentTarget : null)) : null;
    if (shuts && head && shuts.compareDocumentPosition(head) & Node.DOCUMENT_POSITION_FOLLOWING) hold(head, change);
    else change();
  }, [group, id, local, own]);

  // Once it stands open after a press, it is drawn in from the first frame and brought into view:
  // after the page has held the head, so in a microtask, still before the frame is drawn.
  const stop = useRef<() => void>(undefined);
  useLayoutEffect(() => {
    const body = open ? bodyOf() : null;
    if (body) bodies.set(id, body);
    else bodies.delete(id);
    if (!body || !pressed.current) return;
    pressed.current = false;
    if (drawsItself) return;
    drawIn(body);
    queueMicrotask(() => {
      const head = headOf();
      if (!head || !body.isConnected) return;
      reveal(head, body, { smooth: !calm() });
      if (grows) stop.current = follow(head, body, !calm());
    });
    return () => {
      stop.current?.();
      stop.current = undefined;
    };
  }, [open, id, grows, drawsItself]);

  useLayoutEffect(
    () => () => {
      bodies.delete(id);
    },
    [id],
  );

  return { id, open, toggle, headRef: setHead, body: { id, ref: setBody } };
}

/** Shuts everything, for a test that starts from a clean page. */
export function shutAll(): void {
  opened.clear();
  tell();
}
