import type { ReactNode } from "react";

/**
 * The person sheet's one switch: a glyph that stands for the thing it turns on, filled while on, in
 * the same 44px box as the theme's and the lens's (`.ah-person__glyph`). Named by its row's words
 * (`labelledBy`), and, where the row says more under it, described by that line. Sync, notifications,
 * names and unlocks are each this one control.
 */
export function GlyphSwitch({ on, labelledBy, describedBy, testId, disabled = false, onToggle, children }: { on: boolean; labelledBy: string; describedBy?: string | undefined; testId: string; disabled?: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-labelledby={labelledBy}
      {...(describedBy ? { "aria-describedby": describedBy } : {})}
      disabled={disabled}
      data-testid={testId}
      className="ah-person__glyph inline-flex h-11 min-w-11 cursor-pointer items-center justify-center border-0 bg-transparent p-0 text-[color:var(--ink)] disabled:cursor-default disabled:text-[color:var(--ink-a55)]"
      onClick={onToggle}
    >
      {children}
    </button>
  );
}
