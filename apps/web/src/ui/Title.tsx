import type { ReactNode } from "react";

import { clsx } from "../lib/clsx";

/**
 * A screen's heading: the one `h1` every screen draws, in one face, weight and leading, that says
 * what is happening now (docs/phone.md). It is 32 px on a phone and grows to 40 px from 768 px
 * (design/components.css, `.ah-title`): the owner's choice, 2026-12-08. A screen in sections has
 * no title above them: its first section's heading is the screen's (ui/Sectioned.tsx).
 */
export function Title({ children, id, className }: { children: ReactNode; id?: string; className?: string }) {
  return (
    <h1 id={id} className={clsx("ah-title", className)}>
      {children}
    </h1>
  );
}
