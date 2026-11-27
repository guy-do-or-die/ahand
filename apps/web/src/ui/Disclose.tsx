import type { ReactNode } from "react";

import { clsx } from "../lib/clsx";
import { useOpenOne } from "./open-one";
import { useShown } from "./Proof";

export interface DiscloseProps {
  /** The toggle's words, in the human voice with a dotted underline. */
  label: string;
  /** A short fact beside the label, shown while closed and open. */
  summary?: string;
  /** The evidence: exact values in mono, a command. */
  children: ReactNode;
  className?: string;
}

/**
 * A plain sentence first, the evidence behind it. A Disclose is proof, so it stands only under
 * the lens and on a page that is itself the proof (the passport, `ProofPage`); in the calm view
 * the sentence above it is all there is. It is always drawn closed and opens when pressed, one at
 * a time on a page (ui/open-one.ts): the lens shows where the evidence is, it does not unfold it.
 */
export function Disclose({ label, summary, children, className }: DiscloseProps) {
  const shown = useShown();
  const { id, open, toggle } = useOpenOne();
  if (!shown) return null;
  return (
    <div className={clsx("flex flex-col items-start", className)}>
      <button type="button" className="ah-disclose" aria-expanded={open} aria-controls={open ? id : undefined} onClick={toggle}>
        <span className="ah-disclose__toggle">{label}</span>
        {summary ? <span className="ah-disclose__summary">{summary}</span> : null}
        <span aria-hidden="true" className="ah-disclose__caret">
          {open ? "▴" : "▾"}
        </span>
      </button>
      {open ? (
        <div id={id} className="ah-evidence ah-evidence--wide">
          {children}
        </div>
      ) : null}
    </div>
  );
}
