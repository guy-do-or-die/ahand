import type { ReactNode } from "react";

import { clsx } from "../lib/clsx";
import { useOpenOne } from "./open-one";
import { useShown } from "./Proof";
import { useWords } from "./words";

export type MarkKind = "checked" | "chain" | "waiting";

export interface MarkProps {
  /**
   * How a claim is known:
   * checked = checked in this browser; chain = read from an event or a view on chain;
   * waiting = money that waits in the contract for its payee.
   */
  kind: MarkKind;
  /** What the mark opens: its source, in mono. With none, the mark is plain words. */
  source?: ReactNode;
  /**
   * For a mark whose source stands elsewhere, under a sentence it shares with a figure: the
   * caller holds the source (the element with this `id`) and whether it is open, and the mark is
   * one more button that opens and shuts it.
   */
  opens?: { id: string; open: boolean; toggle: () => void };
  className?: string;
}

/**
 * How a claim is known, in two or three quiet words beside it. The words carry it: there is no
 * tag around them and no glyph. A mark with a source is a button, underlined with dots like every
 * figure that opens, and its source opens underneath when it is pressed (one at a time on a page,
 * ui/open-one.ts).
 *
 * "Checked here" and "On chain" say how a claim is known, which is proof: they stand only under
 * the lens. "Waiting" says where money is, so it stays in the calm view too, as plain words
 * that open nothing until the lens is on.
 */
export function Mark({ kind, source, opens, className }: MarkProps) {
  const words = useWords();
  const shown = useShown();
  const own = useOpenOne();
  if (!shown && kind !== "waiting") return null;
  const face = words.marks[kind];
  const caret = (open: boolean) => (
    <span aria-hidden="true" className="ah-mark__caret">
      {open ? "▴" : "▾"}
    </span>
  );

  if (opens && shown) {
    return (
      <button type="button" className={clsx("ah-mark ah-mark--button", `ah-mark--${kind}`, className)} aria-expanded={opens.open} aria-controls={opens.open ? opens.id : undefined} onClick={opens.toggle}>
        <span className="ah-mark__words">{face}</span>
        {caret(opens.open)}
      </button>
    );
  }
  if (!shown || source === undefined || source === null) return <span className={clsx("ah-mark", `ah-mark--${kind}`, className)}>{face}</span>;
  return (
    <span className={clsx("ah-markbox", className)}>
      <button type="button" className={clsx("ah-mark ah-mark--button", `ah-mark--${kind}`)} aria-expanded={own.open} aria-controls={own.open ? own.id : undefined} onClick={own.toggle}>
        <span className="ah-mark__words">{face}</span>
        {caret(own.open)}
      </button>
      {own.open ? (
        <span id={own.id} className="ah-evidence">
          {source}
        </span>
      ) : null}
    </span>
  );
}
