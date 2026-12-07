import type { ReactNode } from "react";

import { Tick } from "./Tick";
import { WindowWhy } from "./WindowWhy";

/** One thing an action does on its way, in the person's own words. */
export interface StepItem {
  key: string;
  label: ReactNode;
  /** Why the account's own window asks for this step (ui/WindowWhy.tsx): shown under it while `asking`. */
  why?: ReactNode;
}

/**
 * What an action does, item by item, while it is carried out: the ones done are ticked, the one
 * being done now is marked and bold, the ones to come are quiet. A screen whose action takes more
 * than one thing shows this list in the layer over the page (ui/Busy.tsx) instead of a count
 * ("2 of 2"), so the person reads what is happening and not how many times to wait.
 *
 * `at` is the index of the item being done now; the number of items says all are done. `asking`:
 * the account's own window is open for that item, and its `why` stands under it.
 */
export function StepList({
  items,
  at,
  label,
  asking,
  ...rest
}: { items: readonly StepItem[]; at: number; label?: string; asking?: boolean } & { [attribute: `data-${string}`]: string | number | undefined }) {
  return (
    <ol className="m-0 flex list-none flex-col gap-2 p-0" aria-label={label} {...rest}>
      {items.map((item, i) => (
        <li key={item.key} className="flex items-start gap-3" aria-current={i === at ? "step" : undefined} data-state={i < at ? "done" : i === at ? "now" : "next"}>
          <span
            aria-hidden="true"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[length:var(--fs-body-sm)] font-bold tabular-nums"
            style={{ background: i < at ? "var(--ink)" : i === at ? "var(--amber)" : "var(--sunken)", color: i < at ? "var(--paper)" : i === at ? "var(--on-amber)" : "var(--ink-quiet)" }}
          >
            {/* A step done is the app's own tick (ui/Tick.tsx), drawn at a size that reads as one: a
                text "✓" in the mono face at 10 px read as a dot. The number is the reading face. */}
            {i < at ? <Tick alone width={14} height={11} /> : i + 1}
          </span>
          <span className="flex min-h-7 min-w-0 flex-col justify-center gap-1">
            <span className={i === at ? "font-bold" : "ah-label"}>{item.label}</span>
            {asking && i === at && item.why ? <WindowWhy>{item.why}</WindowWhy> : null}
          </span>
        </li>
      ))}
    </ol>
  );
}
