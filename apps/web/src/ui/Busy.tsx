import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { useWords } from "./words";

/** How long the page stays covered before the person is offered to uncover it, in milliseconds. */
export const BUSY_PATIENCE_MS = 20_000;

/**
 * The page while its one action is carried out: a layer over all of it, with what is being done
 * in the middle (the steps, the transaction's line). Nothing under it can be pressed, scrolled or
 * changed, so what was pressed is what goes, and the progress stands where the eye is, whichever
 * part of the page the person was looking at when they pressed.
 *
 * It goes when the action ends, either way. An action that takes long must not hold the person:
 * after a while the layer says so and offers to uncover the page. What is being done then stands
 * in the page where the screen put this component, and the action goes on as before.
 *
 * It is a layer of the page and not a native modal dialog, on purpose: an account's own window (a
 * log-in, a confirmation) may have to open over it, and a native modal makes everything else on
 * the page inert, that window included. The app's own sheets are native dialogs and so stand over
 * this layer by themselves.
 *
 * The form's own lock (ui/Sectioned.tsx `locked`) stays under it for the keyboard; this layer
 * takes the focus when it comes and gives it back when it goes.
 */
export function Busy({ label, testId, children }: { label: string; testId?: string; children: ReactNode }) {
  const words = useWords().busy;
  const card = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  const [uncovered, setUncovered] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLong(true), BUSY_PATIENCE_MS);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (uncovered) return;
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    card.current?.focus({ preventScroll: true });
    return () => before?.focus?.({ preventScroll: true });
  }, [uncovered]);

  // Uncovered: the same words, in the page.
  if (uncovered) {
    return (
      <div className="flex flex-col gap-4" data-testid={testId} data-covered="false" role="status">
        {children}
      </div>
    );
  }
  // Drawn at the document's own level: a screen may place this where a column or a pinned strip
  // makes a layer of its own, and the page's cover must lie over all of them.
  return createPortal(
    <div className="ah-busy" data-testid={testId} data-covered="true">
      <div ref={card} className="ah-busy__card" role="dialog" aria-modal="true" aria-label={label} aria-busy="true" tabIndex={-1}>
        <h2 className="ah-busy__title">{label}</h2>
        {children}
        {long ? (
          <div className="flex flex-col items-start gap-1">
            <p className="ah-label m-0">{words.long}</p>
            <button type="button" className="ah-person-link" onClick={() => setUncovered(true)}>
              {words.uncover}
            </button>
          </div>
        ) : null}
      </div>
    </div>,
    // Inside the app's own box, which says the page's language; it makes no layer of its own.
    document.querySelector("[data-lang]") ?? document.body,
  );
}

/**
 * What an action shows of itself (its steps, its line): over the page while the action pressed
 * here is under way (`busy`), and in the page, where the screen put it, once it has gone through or when
 * it is only followed (a send from before a reload). One piece of markup for both, so what the
 * layer showed is what stays on the page afterwards.
 */
export function Carried({ busy, label, testId, children }: { busy: boolean; label: string; testId?: string; children: ReactNode }) {
  return busy ? (
    <Busy label={label} {...(testId ? { testId } : {})}>
      {children}
    </Busy>
  ) : (
    <>{children}</>
  );
}

/** Whether a send is being carried out now: asked for, on its way or watched, and not yet ended. */
export function underWay(phase: string): boolean {
  return phase !== "idle" && phase !== "done" && phase !== "failed";
}
