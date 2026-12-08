import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode } from "react";
import { clsx } from "../lib/clsx";

type Common = { variant?: "ink" | "amber"; children: ReactNode };
type AsButton = ButtonHTMLAttributes<HTMLButtonElement> & Common & { href?: undefined };
/** With `href` the action is a link, as a file to download is ("Get the app"), drawn the same. */
type AsLink = AnchorHTMLAttributes<HTMLAnchorElement> & Common & { href: string };

/**
 * A screen's one action when it is not one of the four gestures: copy, print, add, keep open,
 * send back, take out, get the app. The same height, fill and words as the gesture button
 * (ui/SwipeButton.tsx) and no hand: a hand on a button says that pressing it is that gesture, so a
 * button that does something else carries none. The one drawing of that action: nothing else
 * writes `.ah-act` (docs/phone.md).
 */
export function ActButton(props: AsButton | AsLink) {
  if (props.href !== undefined) {
    const { variant = "ink", className, children, ...rest } = props as AsLink;
    return (
      <a className={clsx("ah-act no-underline", variant === "amber" && "ah-act--amber", className)} {...rest}>
        {children}
      </a>
    );
  }
  const { variant = "ink", className, type = "button", children, ...rest } = props as AsButton;
  return (
    <button type={type} className={clsx("ah-act", variant === "amber" && "ah-act--amber", className)} {...rest}>
      {children}
    </button>
  );
}
