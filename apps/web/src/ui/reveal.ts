import { flushSync } from "react-dom";

import { unsnapUntilTouched } from "./Sectioned";

/**
 * Bringing what a press opened into view. Something that opens in place (a row's part, a dotted
 * word's evidence, a card's back) takes its whole height at once and is drawn into it
 * (design/components.css `.ah-unfold`), so the page can be moved by what it will be, in the same
 * frame: the part ends inside the screen, and the head that was pressed stays on it.
 *
 * The page that moves is the one the part scrolls in (`scrollerOf`): the window, or a sheet that
 * scrolls itself on a phone. Its visible band is the part of it the browser shows, less what it
 * declares as covered (`scroll-padding`), less a margin at each edge (`band`). Only a press moves
 * anything: nothing here runs when a page is drawn.
 */

/** Room kept between what opened and the edge of the screen, in CSS pixels. */
export const REVEAL_MARGIN = 12;

/** What a reader does to move the page themselves; after any of these the page is theirs. */
export const READER_INPUTS = ["pointerdown", "wheel", "touchmove", "keydown"] as const;

/** How long a smooth move of the window may take before snapping is let back. */
const GLIDE_MS = 600;

/** Whether the reader asked for less motion: what opens then lands in view at once. */
export function calm(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export interface Band {
  top: number;
  bottom: number;
}

function scrolls(element: Element): boolean {
  const overflow = getComputedStyle(element).overflowY;
  return (overflow === "auto" || overflow === "scroll" || overflow === "overlay") && element.scrollHeight > element.clientHeight;
}

/** The box `element` scrolls in: its nearest ancestor that scrolls now, else the document. */
export function scrollerOf(element: Element): Element {
  for (let at = element.parentElement; at && at !== document.body && at !== document.documentElement; at = at.parentElement) {
    if (scrolls(at)) return at;
  }
  return document.scrollingElement ?? document.documentElement;
}

function isRoot(scroller: Element): boolean {
  return scroller === document.scrollingElement || scroller === document.documentElement || scroller === document.body;
}

/** The part of `scroller` a reader sees, in the window's coordinates, inside its margins. */
export function band(scroller: Element): Band {
  const view = window.visualViewport;
  const viewTop = view ? view.offsetTop : 0;
  const viewBottom = viewTop + (view ? view.height : window.innerHeight);
  const style = getComputedStyle(isRoot(scroller) ? document.documentElement : scroller);
  const padTop = parseFloat(style.scrollPaddingTop) || 0;
  const padBottom = parseFloat(style.scrollPaddingBottom) || 0;
  let top = viewTop;
  let bottom = viewBottom;
  if (!isRoot(scroller)) {
    const box = scroller.getBoundingClientRect();
    top = Math.max(top, box.top);
    bottom = Math.min(bottom, box.bottom);
  }
  return { top: top + padTop + REVEAL_MARGIN, bottom: bottom - padBottom - REVEAL_MARGIN };
}

/**
 * How far to move the page down (or up, below zero) so that what opened ends inside the band,
 * without the head that opened it leaving the band at its top, and no further than the page goes.
 * Zero when it is in view already. A head that stands partly under the band's top (a strip over
 * the page) comes down to it first.
 */
export function plan(headTop: number, bodyBottom: number, within: Band, scrollTop: number, maxScroll: number): number {
  if (headTop < within.top) {
    const up = Math.round(Math.max(headTop - within.top, -scrollTop));
    return up < 0 ? up : 0;
  }
  const need = bodyBottom - within.bottom;
  if (need <= 0) return 0;
  const by = Math.min(need, headTop - within.top, maxScroll - scrollTop);
  return by > 0 ? Math.round(by) : 0;
}

/**
 * While the window glides, the sections of a page with a strip are not brought to rest under it
 * (design/sections.css `ah-moving`), or the snap would fight the move; once it is there, they are
 * not brought to rest again until the reader moves the page (ui/Sectioned.tsx `unsnapUntilTouched`).
 */
/** Whether the window's glide under way is one of these, not a page in sections taking a press to its piece. */
let ownGlide = false;

function gliding(root: HTMLElement): void {
  root.classList.add("ah-moving");
  ownGlide = true;
  const done = () => {
    clearTimeout(timer);
    window.removeEventListener("scrollend", done);
    ownGlide = false;
    root.classList.remove("ah-moving");
    unsnapUntilTouched(root);
  };
  const timer = setTimeout(done, GLIDE_MS);
  window.addEventListener("scrollend", done, { once: true });
}

/** The attribute that draws an opened part in (design/components.css), set for one drawing. */
const UNFOLDING = "data-unfolding";

/** Draws a part that a press has just opened into its place, once (design/components.css). */
export function drawIn(body: HTMLElement): void {
  body.setAttribute(UNFOLDING, "");
  const done = (event: AnimationEvent) => {
    if (event.animationName !== "ah-unfold-words" && event.animationName !== "ah-unfold") return;
    // The words end last; a part with no element of its own inside ends with its drawing.
    if (event.animationName === "ah-unfold" && body.firstElementChild) return;
    body.removeAttribute(UNFOLDING);
    body.removeEventListener("animationend", done);
  };
  body.addEventListener("animationend", done);
}

/** Moves the page so that `body`, opened by a press on `head`, is in view (see `plan`). */
export function reveal(head: Element, body: Element, { smooth }: { smooth: boolean }): void {
  const scroller = scrollerOf(body);
  // A page in sections takes a press inside one to that piece itself (ui/Sectioned.tsx `move`,
  // `ah-moving`): while it goes there, that is the one move, or the two glides would fight and the
  // page stop between them, to jump to the piece at the next press.
  if (isRoot(scroller) && !ownGlide && document.documentElement.classList.contains("ah-moving")) return;
  const by = plan(head.getBoundingClientRect().top, body.getBoundingClientRect().bottom, band(scroller), scroller.scrollTop, scroller.scrollHeight - scroller.clientHeight);
  if (by === 0) return;
  if (isRoot(scroller)) gliding(document.documentElement);
  scroller.scrollBy({ top: by, behavior: smooth ? "smooth" : "auto" });
}

function typingOutside(body: Element): boolean {
  const active = document.activeElement;
  return (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) && !body.contains(active);
}

function isField(element: EventTarget | null): boolean {
  return element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement || (element instanceof HTMLElement && element.isContentEditable);
}

/**
 * Keeps an opened part in view while it grows (a thread that loads, checks that come in), until
 * the reader touches the page or a field inside the part takes the focus: from then on the page is
 * theirs. Nothing moves while a field outside the part has the focus: the reader is typing there.
 * Returns what stops it.
 */
export function follow(head: Element, body: HTMLElement, smooth: boolean): () => void {
  if (typeof ResizeObserver === "undefined") return () => undefined;
  let height = body.offsetHeight;
  const watch = new ResizeObserver(() => {
    if (body.offsetHeight > height && !typingOutside(body)) reveal(head, body, { smooth });
    height = body.offsetHeight;
  });
  watch.observe(body);
  const typing = (event: FocusEvent) => {
    if (isField(event.target)) stop();
  };
  const stop = () => {
    watch.disconnect();
    body.removeEventListener("focusin", typing);
    for (const input of READER_INPUTS) window.removeEventListener(input, stop, { capture: true });
  };
  body.addEventListener("focusin", typing);
  for (const input of READER_INPUTS) window.addEventListener(input, stop, { capture: true, once: true, passive: true });
  return stop;
}

/**
 * Makes `change` (which shuts something open above `head`) at once, and moves the page by what
 * the head moved, so the head stays under the press.
 */
export function hold(head: Element, change: () => void): void {
  const before = head.getBoundingClientRect().top;
  flushSync(change);
  if (!head.isConnected) return;
  const shift = head.getBoundingClientRect().top - before;
  if (Math.abs(shift) < 1) return;
  scrollerOf(head).scrollBy({ top: shift, behavior: "auto" });
}
