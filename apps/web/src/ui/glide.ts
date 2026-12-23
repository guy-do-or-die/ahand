import { scrollLog } from "../scroll-debug";

/**
 * Takes the page to an element's head, under the strip (`scroll-padding-top`), in steps of its
 * own. A press on the strip used to ask the browser for a smooth `scrollIntoView`, and Safari on a
 * phone dropped that move half way: the strip's own row scrolling sideways at the same moment, or
 * the page being brought to rest, cut it off, so the page jerked and stayed. A move made here is
 * plain `scrollTo` calls one frame apart, which nothing else cancels. A touch, a wheel or a key
 * stops it where it is, so the reader takes over at once, and so does any other move of the page. `instant`: the page goes there at once
 * (a reader who asked for less motion). `done` is called once, when it arrived or was stopped.
 * Returns what stops it.
 */
export function glideTo(element: HTMLElement, done: () => void, instant = false): () => void {
  const root = document.documentElement;
  const pad = parseFloat(getComputedStyle(root).scrollPaddingTop) || 0;
  const most = Math.max(0, root.scrollHeight - window.innerHeight);
  const from = window.scrollY;
  const to = Math.round(Math.min(most, Math.max(0, element.getBoundingClientRect().top + from - pad)));
  let over = false;
  let frame = 0;
  const stops = ["wheel", "touchstart", "keydown"] as const;
  const stop = () => {
    if (over) return;
    over = true;
    scrollLog(`glide stop to${to}`);
    cancelAnimationFrame(frame);
    for (const name of stops) window.removeEventListener(name, stop, true);
    done();
  };
  if (instant || Math.abs(to - from) < 2) {
    window.scrollTo(0, to);
    stop();
    return stop;
  }
  for (const name of stops) window.addEventListener(name, stop, { capture: true, passive: true });
  // Longer for a longer way, never past 0.6 s: far enough to be followed, short enough not to wait for.
  const ms = Math.min(600, 240 + Math.abs(to - from) * 0.2);
  let start: number | undefined;
  // Where this move put the page last: if it stands elsewhere now, something else moved it (a tap
  // on the phone's top edge, the page's own code), and the move gives way to that.
  let put = from;
  const step = (now: number) => {
    if (Math.abs(window.scrollY - put) > 2) {
      scrollLog(`glide moved by other, put${Math.round(put)}`);
      return stop();
    }
    start ??= now;
    const part = Math.min(1, (now - start) / ms);
    window.scrollTo(0, from + (to - from) * (1 - (1 - part) ** 3));
    put = window.scrollY;
    if (part < 1) frame = requestAnimationFrame(step);
    else stop();
  };
  frame = requestAnimationFrame(step);
  return stop;
}
