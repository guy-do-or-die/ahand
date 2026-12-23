import { scrollLog } from "../scroll-debug";

/**
 * Takes the page to an element's head, under the strip (`scroll-padding-top`), and says when it
 * is there. The browser glides itself (`scrollTo` with `behavior: "smooth"`); what is here only
 * watches the way. Moving the page in steps of its own did not work in Safari on a phone: it
 * finishes each step later, by itself, so the page stood elsewhere than it was put one frame on,
 * and a move that took that for another's gave way at the first step. `done` is called once: when
 * the page has arrived, when it has stopped moving for a while (a touch, a wheel, another scroll
 * cut the glide off), or after 1.2 s at most. `instant`: the page goes there at once (a reader who
 * asked for less motion). Returns what stops the watching.
 */
export function glideTo(element: HTMLElement, done: () => void, instant = false): () => void {
  const root = document.documentElement;
  const pad = parseFloat(getComputedStyle(root).scrollPaddingTop) || 0;
  const most = Math.max(0, root.scrollHeight - window.innerHeight);
  const from = window.scrollY;
  const to = Math.round(Math.min(most, Math.max(0, element.getBoundingClientRect().top + from - pad)));
  let over = false;
  let frame = 0;
  const stop = () => {
    if (over) return;
    over = true;
    cancelAnimationFrame(frame);
    scrollLog(`glide stop to${to}`);
    done();
  };
  if (instant || Math.abs(to - from) < 2) {
    window.scrollTo(0, to);
    stop();
    return stop;
  }
  window.scrollTo({ top: to, behavior: "smooth" });
  let begun: number | undefined;
  let still: number | undefined;
  let last = from;
  const watch = (now: number) => {
    begun ??= now;
    const y = window.scrollY;
    if (Math.abs(y - to) < 2) return stop();
    if (Math.abs(y - last) >= 1) still = now;
    still ??= now;
    last = y;
    // Not moving for a quarter of a second once begun, or 1.2 s in all: whatever cut it off has the page.
    if (now - still > 250 || now - begun > 1200) return stop();
    frame = requestAnimationFrame(watch);
  };
  frame = requestAnimationFrame(watch);
  return stop;
}
