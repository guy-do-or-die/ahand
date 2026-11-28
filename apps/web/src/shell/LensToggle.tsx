import { t } from "../i18n";
import { TID } from "../testids";
import { toggleLens, useLens } from "./lens";

/**
 * The lens switch, beside the theme switch and drawn exactly like it (ui/ThemeToggle.tsx): a bare
 * 16px ink glyph in a 44×44 box, no word, no rim, no fill, no padding, the same colour and cursor.
 * Since 2026-11-21: the lens switch is drawn like the theme switch.
 * The first build had the word "Proof" beside the glyph and an amber fill when pressed.
 *
 * No emoji (those are kept for the gestures). On and off differ by shape, not only by colour, the
 * way the theme glyph turns: off, an outline magnifier; on, the same magnifier with its lens
 * filled. With no word shown, the name carries what it does in both languages (`aria-label`),
 * `aria-pressed` says whether it is on, and the hint (a tooltip, `title`) names the `?` key that
 * flips it too.
 *
 * It stands in the footer of every screen and, with its name beside it, among the person sheet's
 * settings: one glyph for one thing, wherever it is.
 */
export function LensToggle({ testId = TID.shell.lens, className }: { testId?: string; className?: string } = {}) {
  const on = useLens();
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={t("common.lensToggle")}
      title={t("common.lensHint")}
      aria-keyshortcuts="?"
      data-testid={testId}
      className={className}
      onClick={toggleLens}
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        minWidth: 44,
        height: 44,
        padding: 0,
        background: "none",
        border: 0,
        cursor: "pointer",
        color: "var(--ink)",
      }}
    >
      <LensGlyph on={on} />
    </button>
  );
}

/** The lens's own mark: a magnifier, its lens filled when the lens is on. Handy marks a lens answer with it too. */
export function LensGlyph({ on, size = 16 }: { on: boolean; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true">
      <circle cx="8.5" cy="8.5" r="6" fill={on ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.5" />
      <path d="M13 13 L18 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
