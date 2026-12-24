import { useSyncExternalStore } from "react";

import { currentTheme, setTheme, subscribeTheme, type Theme } from "../design/theme";
import { useWords } from "./words";

/**
 * The footer's theme switch. The page follows the device until this is used. It sets the
 * choice on <html>; the shell keeps it on this device (design/theme.ts says why).
 *
 * A half-filled disc, the usual contrast glyph, and not a sun or a moon: emoji are kept for
 * the brand's gestures.
 *
 * The glyph turns over sideways with the theme, as a coin does: its dark half goes to the other
 * side (`.ah-theme-glyph` in design/components.css). Where the device asks for less motion it
 * changes sides at once.
 *
 * It shows the theme on <html>, not one of its own: the person sheet draws the same switch, and
 * each follows whichever was pressed.
 *
 * The same switch chooses light or dark for something else when it is given `onFlip`: then it
 * shows `dark` and leaves the page's theme alone (the picture of a link's preview on /raise).
 */
export function ThemeToggle({ className, dark, onFlip, label, testId }: { className?: string; dark?: boolean; onFlip?: () => void; label?: string; testId?: string }) {
  const words = useWords();
  const pages = useSyncExternalStore(subscribeTheme, currentTheme, currentTheme);
  const theme: Theme = onFlip ? (dark ? "dark" : "light") : pages;

  const flip =
    onFlip ??
    (() => {
      const next: Theme = currentTheme() === "dark" ? "light" : "dark";
      setTheme(next);
    });

  return (
    <button
      type="button"
      onClick={flip}
      aria-label={label ?? words.theme.switch}
      aria-pressed={onFlip ? theme === "dark" : undefined}
      data-testid={testId}
      className={className}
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
      <svg className="ah-theme-glyph" data-dark={theme === "dark" ? "" : undefined} width="16" height="16" viewBox="0 0 20 20" aria-hidden="true">
        <circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path d="M10 2.5 A7.5 7.5 0 0 1 10 17.5 Z" fill="currentColor" />
      </svg>
    </button>
  );
}
