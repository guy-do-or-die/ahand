import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * The page while its one action is carried out: a layer over all of it, with what is being done
 * in the middle (the steps, the transaction's line). Nothing under it can be pressed, scrolled or
 * changed, so what was pressed is what goes, and the progress stands where the eye is, whichever
 * part of the page the person was looking at when they pressed.
 *
 * It has no way to close it: it goes when the action ends, either way. It is a layer of the page
 * and not a native modal dialog, on purpose: an account's own window (a log-in, a confirmation)
 * may have to open over it, and a native modal makes everything else on the page inert, that
 * window included. The app's own sheets are native dialogs and so stand over this layer by
 * themselves.
 *
 * The form's own lock (ui/Sectioned.tsx `locked`) stays under it for the keyboard; this layer
 * takes the focus when it comes and gives it back when it goes.
 */
export function Busy({ label, testId, children }: { label: string; testId?: string; children: ReactNode }) {
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    card.current?.focus({ preventScroll: true });
    return () => before?.focus?.({ preventScroll: true });
  }, []);
  // Drawn at the document's own level: a screen may place this where a column or a pinned strip
  // makes a layer of its own, and the page's cover must lie over all of them.
  return createPortal(
    <div className="ah-busy" data-testid={testId}>
      <div ref={card} className="ah-busy__card" role="dialog" aria-modal="true" aria-label={label} aria-busy="true" tabIndex={-1}>
        <h2 className="ah-busy__title">{label}</h2>
        {children}
      </div>
    </div>,
    // Inside the app's own box, which says the page's language; it makes no layer of its own.
    document.querySelector("[data-lang]") ?? document.body,
  );
}
