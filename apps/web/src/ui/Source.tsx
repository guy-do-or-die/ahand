import type { ReactNode } from "react";

import { clsx } from "../lib/clsx";
import { count } from "./format";
import type { OpenOne } from "./open-one";
import { useWords } from "./words";

export interface SourceProps {
  id?: string;
  /** Where the values come from: read from the chain, or worked out in this browser. */
  from: "chain" | "here";
  /** For values read from the chain: the block they were read at. */
  block?: bigint | undefined;
  /** The values themselves, each a mono line (`ah-meta ah-meta--exact`). */
  children: ReactNode;
  /** What the block is about, for a test or a style (`data-source`). */
  name?: string;
  className?: string;
}

/**
 * What a figure rests on, as every screen draws it: a block on tone, one line in words that says
 * where the values come from, then the values in mono. There is no other drawing of a source: no
 * rule down the side, no tag, no capitals.
 */
export function Source({ id, from, block, children, name, className }: SourceProps) {
  const words = useWords().source;
  return (
    <div id={id} className={clsx("ah-evidence ah-evidence--wide", className)} data-source={name} data-from={from}>
      <span className="ah-evidence__from">{from === "chain" ? (block === undefined ? words.chain : words.chainAt(count(block))) : words.here}</span>
      {children}
    </div>
  );
}

/**
 * A figure under the lens: the value itself is the button that opens what it rests on (dots under
 * it say so). `source` is what `useOpenOne()` hands out; the caller draws the `Source` under the
 * figure while it is open.
 */
export function Figure({ source, className, children }: { source: Pick<OpenOne, "id" | "open" | "toggle">; className?: string; children: ReactNode }) {
  return (
    <button type="button" className={clsx("ah-figure", className)} aria-expanded={source.open} aria-controls={source.open ? source.id : undefined} onClick={source.toggle}>
      {children}
    </button>
  );
}
