import type { HTMLAttributes } from "react";

/**
 * Something is on its way: three dots that light one after another. The one mark of waiting in the
 * app, in a conversation (Chat.tsx), in the header while an account is let back in, on a Signal
 * being recorded and in `Loading`. Drawn in the colour of the words around it; with reduced motion
 * the dots stand still (design/components.css `.ah-dots`).
 */
export function Dots() {
  return (
    <span className="ah-dots" aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  );
}

/**
 * One quiet line where something is being read or worked out: what it is, then the dots in place of
 * the ellipsis. Every screen says it with this, so waiting looks the same everywhere; tests/guards/
 * loading.test.ts holds them to it. An action the person sent is `Busy`, which covers the page.
 *
 * `holds`: what the screen is for is on its way still, so the footer waits below the window
 * (`data-holds`, shell/Shell.tsx). Only for a read that ends, with its content or with a word that it failed:
 * one asked of the chain waits for its first block, so a chain that does not answer (`offline`) ends the hold.
 */
export function Loading({ children, className, holds = false, ...rest }: { children: string; holds?: boolean } & Omit<HTMLAttributes<HTMLParagraphElement>, "children">) {
  return (
    <p role="status" data-holds={holds ? "" : undefined} className={`ah-label ah-label--dim ah-loading m-0${className ? ` ${className}` : ""}`} {...rest}>
      {children.replace(/…$/, "")}
      <Dots />
    </p>
  );
}
