import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";

/** How long a press is held to confirm what cannot be undone (docs/phone.md, "Decide, then confirm"). */
export const HOLD_MS = 700;
/** How long "Hold to confirm" stands after a press let go too early. */
const SHORT_MS = 1600;
/** How long a press with no hold at all waits for its second press. */
const ARMED_MS = 5000;

/** What a held button shows: at rest, being held, let go too early, or waiting for a second press. */
export type HoldState = "idle" | "holding" | "short" | "armed";

/**
 * A press held to confirm (ui/ActButton.tsx `hold`). The pointer, Space or Enter is held for
 * HOLD_MS, and `confirm` runs when the time is up; let go earlier, nothing runs and the button says
 * to hold. The press keeps its pointer (`setPointerCapture`): a page still coming to rest under a
 * section's head, or a line that comes over the button, moves the button from under a pointer that
 * never moved, and that is not letting go. Sliding off it is: the pointer is then outside both the
 * button and the place where the button stood when the press began. VoiceOver and TalkBack hold with "double-tap and hold". A click that came with no hold
 * at all (a switch, an assistive tool that only clicks) arms the button instead, and a second click
 * within ARMED_MS confirms. The fill that grows while held is the style sheet's
 * (design/components.css, `.ah-act[data-holding]`), in three still steps with reduced motion.
 */
export function useHold(confirm: () => void, disabled = false) {
  const [state, setState] = useState<HoldState>("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const back = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Whether the press now ending began with a pointer or a key: then its click is not a press of its own.
  const held = useRef(false);
  // Where the button stood when the press began.
  const place = useRef<DOMRect | undefined>(undefined);
  const go = useRef(confirm);
  go.current = confirm;
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      clearTimeout(back.current);
    },
    [],
  );
  useEffect(() => {
    if (!disabled) return;
    clearTimeout(timer.current);
    clearTimeout(back.current);
    setState("idle");
  }, [disabled]);

  const settle = (next: HoldState, ms: number) => {
    clearTimeout(back.current);
    setState(next);
    back.current = setTimeout(() => setState("idle"), ms);
  };
  const start = useCallback(() => {
    if (disabled) return;
    held.current = true;
    clearTimeout(timer.current);
    clearTimeout(back.current);
    setState("holding");
    timer.current = setTimeout(() => {
      timer.current = undefined;
      setState("idle");
      go.current();
    }, HOLD_MS);
  }, [disabled]);
  const stop = useCallback(() => {
    if (timer.current === undefined) return;
    clearTimeout(timer.current);
    timer.current = undefined;
    settle("short", SHORT_MS);
  }, []);

  const handlers = {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      place.current = event.currentTarget.getBoundingClientRect();
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // A pointer that is gone already: the press goes on without it, and leaving the button ends it.
      }
      start();
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      if (timer.current === undefined || !place.current) return;
      if (!within(event, place.current) && !within(event, event.currentTarget.getBoundingClientRect())) stop();
    },
    onPointerUp: stop,
    onPointerCancel: stop,
    onPointerLeave: stop,
    // A long press on a phone would open the system's menu over the button.
    onContextMenu: (event: MouseEvent<HTMLElement>) => event.preventDefault(),
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (event.key !== " " && event.key !== "Enter") return;
      event.preventDefault();
      if (!event.repeat) start();
    },
    onKeyUp: (event: KeyboardEvent<HTMLElement>) => {
      if (event.key !== " " && event.key !== "Enter") return;
      event.preventDefault();
      stop();
      held.current = false;
    },
    onClick: (event: MouseEvent<HTMLElement>) => {
      event.preventDefault();
      if (held.current) {
        held.current = false;
        return;
      }
      if (disabled) return;
      if (state === "armed") {
        clearTimeout(back.current);
        setState("idle");
        go.current();
      } else settle("armed", ARMED_MS);
    },
  };
  return { state, handlers };
}

const within = (point: { clientX: number; clientY: number }, box: DOMRect) =>
  point.clientX >= box.left && point.clientX <= box.right && point.clientY >= box.top && point.clientY <= box.bottom;
