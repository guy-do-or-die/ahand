import type { Screen, Speed } from "../../count/src/shape";

/**
 * Three figures of how the page feels, each said once, as the page is first put away, and as a
 * bucket: how long its largest part took to be drawn (LCP), the slowest answer to a press or a key
 * (INP; the very slowest of a visit, where web.dev sets aside one in fifty), how far the page moved
 * under the eye (CLS). A browser that does not measure one says nothing of it.
 */

/** Good up to the first, fair up to the second, poor past it: web.dev's limits, in milliseconds, and for CLS in shares of the screen. */
export const LIMITS = { lcp: [2_500, 4_000], inp: [200, 500], cls: [0.1, 0.25] } as const;
export type Figure = keyof typeof LIMITS;

export function bucketOf(figure: Figure, value: number): Speed {
  const [good, fair] = LIMITS[figure];
  return value <= good ? "good" : value <= fair ? "fair" : "poor";
}

interface Shift {
  startTime: number;
  value: number;
  hadRecentInput: boolean;
}

/** CLS as it is defined: the greatest sum of shifts at most a second apart, in a window of at most five. */
export function shifts() {
  let [sum, first, last] = [0, 0, 0];
  return (shift: Shift): number => {
    if (shift.hadRecentInput) return 0;
    if (sum > 0 && shift.startTime - last < 1_000 && shift.startTime - first < 5_000) sum += shift.value;
    else [sum, first] = [shift.value, shift.startTime];
    last = shift.startTime;
    return sum;
  };
}

/** Watches the three and returns what says them, once: `say` gets the figure, its bucket and the screen it was measured on. */
export function watchSpeed(screen: () => Screen | undefined, say: (figure: Figure, speed: Speed, at: Screen | undefined) => void): () => void {
  const worst = new Map<Figure, { value: number; at?: Screen | undefined }>();
  const keep = (figure: Figure, value: number) => {
    if (value > (worst.get(figure)?.value ?? 0)) worst.set(figure, { value, at: screen() });
  };
  const watch = (type: string, each: (entry: PerformanceEntry) => void, more: object = {}): boolean => {
    if (typeof PerformanceObserver === "undefined" || !PerformanceObserver.supportedEntryTypes?.includes(type)) return false;
    new PerformanceObserver((list) => list.getEntries().forEach(each)).observe({ type, buffered: true, ...more });
    return true;
  };
  // A page opened behind another one is drawn when it is looked at: its LCP would tell of the person, not of the page.
  if (document.visibilityState === "visible") watch("largest-contentful-paint", (entry) => keep("lcp", entry.startTime));
  watch("event", (entry) => (entry as PerformanceEntry & { interactionId?: number }).interactionId && keep("inp", entry.duration), { durationThreshold: 40 });
  const shifted = shifts();
  // A page that never moved is the best there is, so it is said too.
  if (watch("layout-shift", (entry) => keep("cls", shifted(entry as PerformanceEntry & Shift)))) worst.set("cls", { value: 0 });
  let said = false;
  return () => {
    if (said) return;
    said = true;
    for (const [figure, { value, at }] of worst) say(figure, bucketOf(figure, value), at ?? screen());
  };
}
