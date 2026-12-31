import type { ReactNode } from "react";

import { clsx } from "../lib/clsx";
import { useOpenOne } from "./open-one";
import { useShown } from "./Proof";

export interface DiscloseProps {
  /** The toggle's words, in the human voice with a dotted underline. */
  label: string;
  /** A short fact beside the label, shown while closed and open. */
  summary?: string;
  /** The evidence: exact values in mono, a command. Or, with `controls`, the controls folded away. */
  children: ReactNode;
  className?: string;
  /**
   * Controls folded away rather than evidence (the split's fine-tune on /raise): they stand in the
   * calm view too, under the same toggle, on a panel of their own tone, laid out as a form is.
   */
  controls?: boolean;
  testId?: string;
}

/**
 * The one disclosure: a toggle with a dotted underline and no mark, in full ink while open, and what
 * it opens right under it, drawn in and brought into view by the press (ui/open-one.ts).
 *
 * Evidence (the default): a plain sentence first, the evidence behind it. It is proof, so it stands
 * only under the lens and on a page that is itself the proof (the passport, `ProofPage`); in the
 * calm view the sentence above it is all there is. It is always drawn closed and opens when
 * pressed, one at a time on a page (ui/open-one.ts): the lens shows where the evidence is, it does
 * not unfold it.
 *
 * Controls (`controls`): a setting most people leave as it is, folded under its toggle with what
 * it is set to beside it, in both views.
 */
export function Disclose({ label, summary, children, className, controls = false, testId }: DiscloseProps) {
  const shown = useShown();
  const { id, open, toggle, headRef, body } = useOpenOne();
  if (!shown && !controls) return null;
  return (
    <div className={clsx("flex flex-col", controls ? "items-stretch gap-3" : "items-start", className)}>
      <button ref={headRef} type="button" className={clsx("ah-disclose", controls && "self-start")} aria-expanded={open} aria-controls={open ? id : undefined} onClick={toggle} data-testid={testId}>
        <span className="ah-disclose__toggle">{label}</span>
        {summary ? <span className="ah-disclose__summary">{summary}</span> : null}
      </button>
      {open ? (
        <div {...body} className={clsx(controls ? "ah-panel flex flex-col gap-4" : "ah-evidence ah-evidence--wide")}>
          {children}
        </div>
      ) : null}
    </div>
  );
}
