import { useEffect, useRef, type ReactNode } from "react";

import { clsx } from "../lib/clsx";
import { Emoji } from "./Emoji";
import { useWords } from "./words";

export interface SheetProps {
  /** The line at the top, which is also the dialog's name. */
  label: string;
  /** Leave it out when the sheet's own action already carries the gesture: one per layer. */
  labelEmoji?: string;
  /** Something that stands before the label instead of an emoji (Handy's seat, where its figure sits while its chat is open). */
  labelLead?: ReactNode;
  /** How the top line shows the label when it is more than plain words (a name set apart); `label` stays the dialog's name. */
  labelShown?: ReactNode;
  /** A fixed-height panel on desktop, for content that scrolls inside (a thread). */
  tall?: boolean;
  /** More controls in the top bar, before the close button. */
  actions?: ReactNode;
  /**
   * In a corner beside what it belongs to, not over the page: opened without a scrim and without
   * holding the focus, so the page stays in use (Handy's chat). On a phone it is the same whole
   * screen as any sheet. `large` makes it a sheet's width and the window's height. `away` puts it
   * out of sight without ending it: what is in it stays as it was until it comes back.
   */
  corner?: { side: "left" | "right"; large: boolean; away?: boolean };
  /**
   * Steps aside while another window is over the page (Privy's, an account's own): the dialog is
   * closed, not ended, so what is in it stays as it was. A native modal makes the rest of the page
   * inert, that window included, so standing aside is the only way to let it be used.
   */
  aside?: boolean;
  /** A corner's Escape, when it should do less than close (put the corner away). Else `onClose`. */
  onEscape?: () => void;
  testId?: string;
  onClose: () => void;
  children: ReactNode;
}

/**
 * A layer for one task: a full screen on phones, a 560px modal over a scrim from 768px.
 * It is a native <dialog> opened as a modal, so the browser keeps focus inside it, returns
 * focus to where it was, and closes it on Escape; a click on the scrim closes it too.
 */
export function Sheet({ label, labelEmoji, labelLead, labelShown, tall = false, actions, corner, aside = false, testId, onClose, onEscape, children }: SheetProps) {
  const words = useWords();
  const dialog = useRef<HTMLDialogElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  // Escape reads the latest of these: the sheet opens once and keeps its listener.
  const escape = useRef(onEscape ?? onClose);
  useEffect(() => {
    escape.current = onEscape ?? onClose;
  });

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (!element.open) {
      if (corner) element.show();
      else element.showModal();
    }
    // The browser gives the focus to the first control, the close button, and draws its ring at
    // once. The panel takes it instead: the next Tab reaches the close button as before.
    panel.current?.focus({ preventScroll: true });
    // A sheet in a corner is not modal, so the browser does not close it on Escape: it does, but
    // only while the focus is in it. Escape elsewhere on the page belongs to what has the focus there.
    const onKey = (event: KeyboardEvent) => {
      if (corner && event.key === "Escape" && element.contains(document.activeElement)) escape.current();
    };
    addEventListener("keydown", onKey);
    return () => {
      removeEventListener("keydown", onKey);
      element.close();
    };
  }, []); // opened once; onClose is the same for the sheet's life

  // On a phone a corner is the whole screen, and the screen there is the part of the window the
  // browser shows: an on-screen keyboard covers the window's foot or pans the window up under it.
  // The corner keeps to the part in sight (components.css reads these two), so its top line and its
  // field both stay there while one types and come back to the whole screen when the keyboard goes.
  // At a zoom other than the page's own it is left to the window, as any sheet.
  const cornered = corner !== undefined;
  useEffect(() => {
    const element = dialog.current;
    const view = window.visualViewport;
    if (!cornered || !element || !view) return;
    const fit = () => {
      if (Math.abs(view.scale - 1) < 0.01) {
        element.style.setProperty("--ah-view-top", `${view.offsetTop}px`);
        element.style.setProperty("--ah-view-height", `${view.height}px`);
      } else {
        element.style.removeProperty("--ah-view-top");
        element.style.removeProperty("--ah-view-height");
      }
    };
    fit();
    view.addEventListener("resize", fit);
    view.addEventListener("scroll", fit);
    return () => {
      view.removeEventListener("resize", fit);
      view.removeEventListener("scroll", fit);
    };
  }, [cornered]);

  // On a wide screen the panel stands in the middle of the window, centred again whenever what it
  // holds comes in or changes by itself. A press inside it keeps its top where it stands at that
  // moment: a part the press opens grows the panel downward, so the row pressed stays under the
  // pointer instead of the panel centring itself again around it (components.css reads it). A press
  // that puts other content in place of what was pressed (the next step of a sign-in, a logout)
  // lets it go again, and so does a new size of the window.
  useEffect(() => {
    const element = dialog.current;
    const box = panel.current;
    if (corner || !element || !box || !window.matchMedia) return;
    const wide = window.matchMedia("(min-width: 768px)");
    let pressed: Element | null = null;
    const free = () => {
      element.style.removeProperty("--ah-sheet-top");
      pressed = null;
    };
    const pin = (event: Event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!wide.matches || !target || !box.contains(target)) return;
      const top = box.getBoundingClientRect().top - element.getBoundingClientRect().top + element.scrollTop - (parseFloat(getComputedStyle(element).paddingTop) || 0);
      element.style.setProperty("--ah-sheet-top", `${Math.max(0, Math.round(top))}px`);
      pressed = target.closest("button, a, input, select, textarea, label, summary") ?? target;
    };
    const watch = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(() => pressed && !pressed.isConnected && free());
    watch?.observe(box);
    element.addEventListener("pointerdown", pin, true);
    element.addEventListener("keydown", pin, true);
    window.addEventListener("resize", free);
    return () => {
      watch?.disconnect();
      element.removeEventListener("pointerdown", pin, true);
      element.removeEventListener("keydown", pin, true);
      window.removeEventListener("resize", free);
    };
  }, []);

  // Aside: closed while the other window is up, opened again (and focused) once it is gone.
  useEffect(() => {
    const element = dialog.current;
    if (!element || corner) return;
    if (aside && element.open) element.close();
    else if (!aside && !element.open) {
      element.showModal();
      panel.current?.focus({ preventScroll: true });
    }
  }, [aside]);

  // A corner that comes back takes the focus again, as when it first opened.
  const away = corner?.away === true;
  const wasAway = useRef(away);
  useEffect(() => {
    if (wasAway.current && !away) panel.current?.focus({ preventScroll: true });
    wasAway.current = away;
  }, [away]);

  return (
    <dialog
      ref={dialog}
      className={clsx("ah-sheet", corner && "ah-sheet--corner")}
      data-side={corner?.side}
      data-large={corner?.large}
      data-away={corner?.away || undefined}
      data-testid={testId}
      aria-label={label}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div ref={panel} tabIndex={-1} className={clsx("ah-sheet__panel", tall && "ah-sheet__panel--tall")}>
        <div className="flex items-center justify-between">
          <span className="ah-label flex items-center gap-2">
            {labelEmoji ? <Emoji size={16}>{labelEmoji}</Emoji> : null}
            {labelLead}
            {labelShown ?? label}
          </span>
          <span className="flex items-center gap-0.5">
            {actions}
            <button type="button" onClick={onClose} aria-label={words.close} className="ah-sheet__close">
              {/* Drawn on the same 18-unit grid and stroke as the signs a sheet may put beside it
                  (Handy's larger and window), so the row reads as one: a font's × sits and weighs
                  differently from a drawn sign. */}
              <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
                <path d="M4.5 4.5l9 9M13.5 4.5l-9 9" />
              </svg>
            </button>
          </span>
        </div>
        {children}
      </div>
    </dialog>
  );
}
