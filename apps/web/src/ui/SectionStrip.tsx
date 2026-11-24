import { useEffect, useRef } from "react";

export interface StripSection {
  /** The id of the element the strip moves to (it should carry `ah-section` and `tabIndex={-1}`). */
  id: string;
  label: string;
  /** What the section is set to now ("$20", "30 Jan"); a section with nothing to set has none. */
  value?: string | undefined;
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
 */
export function SectionStrip({ label, sections, current, onMove, testId }: { label: string; sections: StripSection[]; current: string | undefined; onMove: (id: string) => void; testId?: string }) {
  const row = useRef<HTMLUListElement>(null);

  // The marked item is kept in sight inside the row when the row itself scrolls sideways.
  useEffect(() => {
    const item = row.current?.querySelector<HTMLElement>('[aria-current="true"]');
    const list = row.current;
    if (!item || !list || list.scrollWidth <= list.clientWidth) return;
    const left = item.offsetLeft - list.offsetLeft;
    if (left < list.scrollLeft + 24 || left + item.offsetWidth > list.scrollLeft + list.clientWidth - 24) {
      list.scrollTo({ left: Math.max(0, left - 24), behavior: calm() ? "auto" : "smooth" });
    }
  }, [current]);

  const move = onMove;

  return (
    <nav className="ah-strip" aria-label={label} data-testid={testId}>
      <ul className="ah-strip__row" ref={row}>
        {sections.map((section) => (
          <li key={section.id} className={section.beside ? "ah-strip__beside" : undefined}>
            <button type="button" className="ah-strip__item" aria-current={current === section.id ? "true" : undefined} data-section={section.id} onClick={() => move(section.id)}>
              <span className="ah-strip__label">{section.label}</span>
              {section.value ? <span className="ah-strip__value">{section.value}</span> : null}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function calm(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
