import { useEffect, useRef, useState } from "react";

/**
 * Counts through `length` things in turn, one every `ms`, for as long as `running`. A page nobody
 * sees keeps its place. After any change, by itself or through the setter, the new one stands
 * its whole time. `onTurn` is told of a change that came by itself, never of one set from outside.
 *
 * It draws no lot and reads no clock: the order is the set's own.
 */
export function useTurns(length: number, ms: number, running: boolean, onTurn?: () => void): [number, (at: number) => void] {
  const [at, setAt] = useState(0);
  const told = useRef(onTurn);
  told.current = onTurn;
  useEffect(() => {
    if (!running || length < 2) return;
    const timer = setInterval(() => {
      // A page nobody sees keeps its place.
      if (document.hidden) return;
      setAt((now) => (now + 1) % length);
      told.current?.();
    }, ms);
    return () => clearInterval(timer);
    // `at`: after any change the new one stands its whole time.
  }, [running, at, length, ms]);
  return [at, setAt];
}

/**
 * A value a beat late: for `ms` after `value` changes the old one is still shown and `leaving`
 * is true, so whatever shows it can fade out before the new one fades in. Where the device asks
 * for less motion there is no beat: the new value is shown at once.
 */
export function useLate<T>(value: T, ms: number): [shown: T, leaving: boolean] {
  const [shown, setShown] = useState(value);
  useEffect(() => {
    if (Object.is(shown, value)) return;
    if (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setShown(value);
      return;
    }
    const timer = setTimeout(() => setShown(value), ms);
    return () => clearTimeout(timer);
  }, [value, shown, ms]);
  return [shown, !Object.is(shown, value)];
}
