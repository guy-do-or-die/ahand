import type { MouseEvent, ReactNode, Ref } from "react";

/**
 * The one chevron. `right` (›) leads away from this view: to a screen, or to a layer with its own
 * close; it never turns. `down` (⌄) opens something here, under its row, and turns up while that
 * stands open (design/talk.css). The same stroke and ends in both, so the two read as one mark.
 */
export function Chevron({ dir, className }: { dir: "right" | "down"; className?: string }) {
  return dir === "right" ? (
    <svg className={className ? `ah-chevron ${className}` : "ah-chevron"} width="8" height="14" viewBox="0 0 8 14" aria-hidden="true" focusable="false">
      <path d="M1 1 L7 7 L1 13" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  ) : (
    <svg className={className ? `ah-chevron ah-chevron--down ${className}` : "ah-chevron ah-chevron--down"} width="14" height="8" viewBox="0 0 14 8" aria-hidden="true" focusable="false">
      <path d="M1 1 L7 7 L13 1" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * A quiet row that leads somewhere, opens something or does a thing: what it is on the left, a
 * figure and its mark on the right (design/talk.css, `.ah-row`). A screen's lesser ways on stand as
 * a short list of these under its one action, never as a row of equal buttons: the eye then finds
 * the action first and the rest reads as a list.
 *
 * A row is one of three kinds, and its mark comes from the kind, never picked by hand:
 * - It leads: `href` (a link; `onPress` may take the press over, to hand something on before the
 *   page changes) or `layer` (a button that opens a layer with its own close). Its mark is ›.
 * - It opens: `expanded` (a button that opens something under itself). Its mark is ⌄, turning up
 *   while that stands open.
 * - It acts: `acts` (a button that does its thing at once, as "Log out" does). It has no mark.
 * tests/guards/marks.test.ts holds every screen's rows to one of the three.
 */
export function Row({
  label,
  value,
  href,
  onPress,
  disabled = false,
  expanded,
  controls,
  layer,
  acts,
  ref,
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
  /** For a row that opens a layer (a sheet with its own close) over the page. */
  layer?: true;
  /** For a row that does its thing at once: no mark, nothing opens. */
  acts?: true;
  /** The row's own control, for what brings its part into view (ui/open-one.ts). */
  ref?: Ref<HTMLButtonElement>;
  testId?: string;
}) {
  const leads = href !== undefined || layer === true;
  const mark = leads ? <Chevron dir="right" /> : !acts && expanded !== undefined ? <Chevron dir="down" /> : null;
  const inside = (
    <>
      <span>{label}</span>
      <span className="ah-row__value">
        {value}
        {mark}
      </span>
    </>
  );
  return href && !disabled ? (
    <a href={href} className="ah-row" data-testid={testId} onClick={onPress}>
      {inside}
    </a>
  ) : (
    <button
      ref={ref}
      type="button"
      className="ah-row"
      data-testid={testId}
      disabled={disabled}
      {...(layer ? { "aria-haspopup": "dialog" as const } : acts ? {} : { "aria-expanded": expanded, "aria-controls": controls })}
      onClick={onPress}
    >
      {inside}
    </button>
  );
}

/**
 * The class of what a row with `expanded` opened, while it stands (design/components.css
 * `.ah-opened`): the part, or the block that holds the row and its part. Whatever follows it in
 * the same list stands further off than one row from the next, so the opened part ends by room.
 */
export const OPENED = "ah-opened";

/** A short list of rows, named for a screen reader. */
export function Rows({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <nav className={className ? `ah-rows ${className}` : "ah-rows"} aria-label={label}>
      {children}
    </nav>
  );
}
