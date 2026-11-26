import type { ButtonHTMLAttributes, ReactNode } from "react";
import { clsx } from "../lib/clsx";

/**
 * A screen's one action when it is not one of the four gestures: copy, print, add, keep open,
 * send back, take out. The same height, fill and words as the gesture button (ui/SwipeButton.tsx)
 * and no hand: a hand on a button says that pressing it is that gesture, so a button that does
 * something else carries none.
 */
export function ActButton({ variant = "ink", className, type = "button", children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "ink" | "amber"; children: ReactNode }) {
  return (
    <button type={type} className={clsx("ah-act", variant === "amber" && "ah-act--amber", className)} {...rest}>
      {children}
    </button>
  );
}
