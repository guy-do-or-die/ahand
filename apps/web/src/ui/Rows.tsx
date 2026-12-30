import type { MouseEvent, ReactNode } from "react";

/**
 * A quiet row that leads somewhere or does one thing: what it is on the left, a figure and an
 * arrow on the right (design/talk.css, `.ah-row`). A screen's lesser ways on stand as a short list
 * of these under its one action, never as a row of equal buttons: the eye then finds the action
 * first and the rest reads as a list.
 *
 * With `href` it is a link (and `onPress` may take the press over, to hand something on before the
 * page changes); without, a button.
 */
export function Row({
  label,
  value,
  href,
  onPress,
  disabled = false,
  expanded,
  controls,
  testId,
}: {
  label: ReactNode;
  value?: ReactNode;
  href?: string;
  onPress?: (event: MouseEvent<HTMLElement>) => void;
  disabled?: boolean;
  /** For a row that opens something under itself: whether it is open now. */
  expanded?: boolean;
  /** The id of what it opens, while that stands open. */
  controls?: string;
  testId?: string;
}) {
  const inside = (
    <>
      <span>{label}</span>
      <span className="ah-row__value">
        {value}
        <svg width="8" height="14" viewBox="0 0 8 14" aria-hidden="true" focusable="false">
          <path d="M1 1 L7 7 L1 13" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
    </>
  );
  return href && !disabled ? (
    <a href={href} className="ah-row" data-testid={testId} onClick={onPress}>
      {inside}
    </a>
  ) : (
    <button type="button" className="ah-row" data-testid={testId} disabled={disabled} aria-expanded={expanded} aria-controls={controls} onClick={onPress}>
      {inside}
    </button>
  );
}

/** A short list of rows, named for a screen reader. */
export function Rows({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <nav className={className ? `ah-rows ${className}` : "ah-rows"} aria-label={label}>
      {children}
    </nav>
  );
}
