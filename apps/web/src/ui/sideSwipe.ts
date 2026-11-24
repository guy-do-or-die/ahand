import { useRef, type TouchEvent } from "react";

/** How far a finger must travel sideways to count, and how much more sideways than up or down. */
const FAR = 48;
const STEEP = 1.5;

/**
 * A swipe to the side on a touch screen, for a thing with a next and a previous look (two views
 * of one preview). Spread the result onto the box that is swiped. A move that is more up or down
 * than sideways is the page's own scroll and is left alone. The swipe is a second way to do what
 * a control on the screen already does, never the only one.
 */
export function useSideSwipe(onSwipe: (to: "next" | "previous") => void): { onTouchStart: (event: TouchEvent) => void; onTouchEnd: (event: TouchEvent) => void } {
  const from = useRef<{ x: number; y: number } | undefined>(undefined);
  return {
    onTouchStart(event) {
      const touch = event.touches.length === 1 ? event.touches[0] : undefined;
      from.current = touch ? { x: touch.clientX, y: touch.clientY } : undefined;
    },
    onTouchEnd(event) {
      const start = from.current;
      const touch = event.changedTouches[0];
      from.current = undefined;
      if (!start || !touch) return;
      const across = touch.clientX - start.x;
      const along = touch.clientY - start.y;
      if (Math.abs(across) < FAR || Math.abs(across) < Math.abs(along) * STEEP) return;
      // The finger moves left to bring in what stands to the right.
      onSwipe(across < 0 ? "next" : "previous");
    },
  };
}
