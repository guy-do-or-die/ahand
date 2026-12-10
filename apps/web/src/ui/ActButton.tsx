import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode } from "react";
import { clsx } from "../lib/clsx";
import { useHold } from "./hold";
import { useWords } from "./words";

type Common = { variant?: "ink" | "amber"; children: ReactNode };
/**
 * `hold`: what cannot be undone is confirmed by holding the button (ui/hold.ts, docs/phone.md
 * "Decide, then confirm"): `onClick` runs once the hold is complete, never on a tap.
 */
type AsButton = ButtonHTMLAttributes<HTMLButtonElement> & Common & { href?: undefined; hold?: boolean };
/** With `href` the action is a link, as a file to download is ("Get the app"), drawn the same. */
type AsLink = AnchorHTMLAttributes<HTMLAnchorElement> & Common & { href: string };

/**
 * A screen's one action when it is not one of the four gestures: copy, print, add, keep open,
 * send back, take out, get the app, and every confirmation of a decision (docs/phone.md). The same
 * height, fill and words as the gesture button (ui/SwipeButton.tsx) and no hand: a hand on a button
 * says that pressing it is that gesture, so a button that does something else carries none. The one
 * drawing of that action: nothing else writes `.ah-act`.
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
  const { hold, ...button } = props as AsButton;
  return hold ? <HeldButton {...button} /> : <PlainButton {...button} />;
}

function PlainButton({ variant = "ink", className, type = "button", children, ...rest }: Omit<AsButton, "hold">) {
  return (
    <button type={type} className={clsx("ah-act", variant === "amber" && "ah-act--amber", className)} {...rest}>
      {children}
    </button>
  );
}

function HeldButton({ variant = "ink", className, type = "button", children, onClick, disabled, ...rest }: Omit<AsButton, "hold">) {
  const words = useWords().hold;
  const { state, handlers } = useHold(() => onClick?.(undefined as never), disabled === true);
  const said = state === "short" ? words.short : state === "armed" ? words.armed : undefined;
  return (
    <button
      type={type}
      className={clsx("ah-act", variant === "amber" && "ah-act--amber", className)}
      disabled={disabled}
      data-hold={state}
      data-holding={state === "holding" ? "" : undefined}
      {...rest}
      {...handlers}
    >
      <span className="ah-act__label">{said ?? children}</span>
      {/* Said aloud when the button asks for a hold or a second press. */}
      <span className="sr-only" aria-live="polite">
        {said ?? ""}
      </span>
    </button>
  );
}
