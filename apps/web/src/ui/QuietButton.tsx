import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";

import { clsx } from "../lib/clsx";

export interface QuietButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  compact?: boolean;
  /** frame = the 1.5px outline; text = an underlined action inside a sentence or a row. */
  variant?: "frame" | "text";
  /**
   * It opens something here, under it (`aria-expanded` says whether it stands open): its words are
   * dotted, as every word that opens in place, and in full ink while open.
   */
  discloses?: boolean;
  /** The button itself, for what brings the part it opens into view (ui/reveal.ts). */
  ref?: Ref<HTMLButtonElement>;
  children: ReactNode;
}

/** The quiet, secondary action: words only, never an emoji. */
export function QuietButton({ compact = false, variant = "frame", discloses = false, children, className, type = "button", ...rest }: QuietButtonProps) {
  return (
    <button type={type} className={clsx("ah-quiet", compact && "ah-quiet--compact", variant === "text" && "ah-quiet--text", discloses && "ah-quiet--discloses", className)} {...rest}>
      {children}
    </button>
  );
}
