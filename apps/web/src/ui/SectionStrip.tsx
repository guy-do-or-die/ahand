import { clsx } from "../lib/clsx";
import { useCallback, useEffect, useRef, useState } from "react";

export interface StripSection {
  /** The id of the element the strip moves to (it should carry `ah-section` and `tabIndex={-1}`). */
  id: string;
  label: string;
  /** What the section is set to now ("$20", "30 Jan"); a section with nothing to set has none. */
  value?: string | undefined;
  /** The value is a name, not a figure: its dots and digits keep their own width. */
  named?: boolean;
  /**
   * The section stands beside the others on a wide screen, in view throughout: the strip then has
   * nowhere to move to and leaves its item out there (design/sections.css, `.ah-strip__beside`).
   */
  beside?: boolean;
}

/**
 * A long screen's sections as one row that stays at the window's top: each names a section and
 * what it is set to now, so the whole of what the screen will do is read from any place on it, and
 * pressing one moves there. The section in front is marked.
 *
 * Which section is in front is the frame's to say (ui/Sectioned.tsx): the strip shows it and asks
 * for another. Nothing is written to the address or to history: on this site the part of the
 * address after `#` can carry a link's secret (link-intake.ts), so the strip's items are buttons.
 *
 * `pinned`: the strip stands over the window's top edge instead of in the page, for a screen whose
 * subject has gone up out of view while the reader is further down (`usePinned`): one item names
 * it, and pressing it brings it back. The conversation under a Hand is read this way, as a
 * messenger keeps a pinned message over its chat (docs/phone.md).
 */
export function SectionStrip({ label, sections, current, onMove, testId, pinned = false }: { label: string; sections: StripSection[]; current: string | undefined; onMove: (id: string) => void; testId?: string; pinned?: boolean }) {
  const row = useRef<HTMLUListElement>(null);

  // The marked item is kept in sight inside the row when the row itself scrolls sideways. At once,
  // never smoothly, and only once a move of the page asked of the strip has arrived (`ah-moving`,
  // ui/Sectioned.tsx): Safari on a phone stopped the page's own scroll when the row began to glide.
  useEffect(() => {
    const keep = () => {
      const item = row.current?.querySelector<HTMLElement>('[aria-current="true"]');
      const list = row.current;
      if (!item || !list || list.scrollWidth <= list.clientWidth) return;
      const left = item.offsetLeft - list.offsetLeft;
      if (left < list.scrollLeft + 24 || left + item.offsetWidth > list.scrollLeft + list.clientWidth - 24) list.scrollLeft = Math.max(0, left - 24);
    };
    const moving = () => document.documentElement.classList.contains("ah-moving");
    if (!moving()) return keep();
    const wait = setInterval(() => {
      if (moving()) return;
      clearInterval(wait);
      keep();
    }, 100);
    return () => clearInterval(wait);
  }, [current]);

  const move = onMove;

  return (
    <nav className={pinned ? "ah-strip ah-strip--pinned" : "ah-strip"} aria-label={label} data-testid={testId}>
      <ul className="ah-strip__row" ref={row}>
        {sections.map((section) => (
          <li key={section.id} className={section.beside ? "ah-strip__beside" : undefined}>
            <button type="button" className="ah-strip__item" aria-current={current === section.id ? "true" : undefined} data-section={section.id} onClick={() => move(section.id)}>
              <span className="ah-strip__label">{section.label}</span>
              {section.value ? <span className={clsx("ah-strip__value", section.named && "ah-named")}>{section.value}</span> : null}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/**
 * Whether what `ref` is set on has mostly gone up out of the window, the reader further down the
 * page: more than half of it is above the window's top. That is the moment a screen pins its
 * subject's strip (`SectionStrip` `pinned`): before it, what is left in view still says what the
 * page is about. `back` brings it into view again.
 */
export function usePinned(): { ref: (element: HTMLElement | null) => void; pinned: boolean; back: () => void } {
  const [element, setElement] = useState<HTMLElement | null>(null);
  const [pinned, setPinned] = useState(false);
  useEffect(() => {
    if (!element) return;
    let frame = 0;
    const read = () => {
      frame = 0;
      const box = element.getBoundingClientRect();
      setPinned(box.height > 0 && box.top + box.height / 2 < 0);
    };
    const later = () => {
      if (!frame) frame = requestAnimationFrame(read);
    };
    read();
    window.addEventListener("scroll", later, { passive: true });
    window.addEventListener("resize", later);
    return () => {
      window.removeEventListener("scroll", later);
      window.removeEventListener("resize", later);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [element]);
  const back = useCallback(() => element?.scrollIntoView({ behavior: calm() ? "auto" : "smooth", block: "start" }), [element]);
  return { ref: setElement, pinned, back };
}

function calm(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
