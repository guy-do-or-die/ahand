import { clsx } from "../lib/clsx";
import { useEffect, useRef, type ReactNode } from "react";

import { SectionStrip, type StripSection } from "./SectionStrip";

/**
 * The frame of a screen that asks for more than one thing (design/sections.css). It has four
 * places, and a screen fills them without writing any layout of its own:
 *
 * - the strip at the window's top, which names the sections with what each is set to now and
 *   moves to one when it is pressed (ui/SectionStrip.tsx);
 * - the sections (`children`, each a `Section` with an `id`), read a screenful at a step;
 * - the side (`side`): what stands beside the sections from 1100 px, in view throughout, and
 *   follows them in one column on a narrower screen. It usually holds a `Section` set `beside`
 *   (what the choices add up to) and the screen's one action in `Go`;
 * - the page's own box (`SectionedScreen`), whose side padding the strip and the action reach across.
 *
 * `sections` lists every `Section` that has an `id`, in the order they stand on the screen.
 */
export function Sectioned({ label, testId, sections, side, children }: { label: string; testId?: string; sections: StripSection[]; side?: ReactNode; children: ReactNode }) {
  const frame = useRef<HTMLDivElement>(null);
  useFirstTop(frame);
  return (
    <div ref={frame} className="ah-sided ah-sided--paged">
      <SectionStrip label={label} sections={sections} {...(testId ? { testId } : {})} />
      <div className="ah-sections">{children}</div>
      {side ? <div className="ah-sided__side">{side}</div> : null}
    </div>
  );
}

/** The box of a screen that holds `Sectioned`: the page's width and the padding the strip and the action reach across. */
export function SectionedScreen({ name, children }: { name: string; children: ReactNode }) {
  return (
    <section className="ah-sided-page" data-screen={name}>
      {children}
    </section>
  );
}

/**
 * One section: its label as a heading, then its controls. With an `id` it is one of the screen's
 * named sections: the strip moves to it, so it can take the focus and stops below the strip.
 *
 * `heading` is `h1` for the section that says what the whole screen is for (a screen in sections
 * has no title above them) and `h2` for the rest.
 *
 * `beside`: the section stands in the side. There it is never taller than the window: when its
 * end does not show, its foot fades, and it can be scrolled by the keyboard.
 *
 * `hidden`: the section is not asked now (another choice made it moot) but keeps what was put
 * into it. The screen leaves it out of the strip's list while it is hidden.
 */
export function Section({
  id,
  label,
  heading: Heading = "h2",
  beside = false,
  hidden = false,
  className,
  children,
}: {
  id?: string;
  label: ReactNode;
  heading?: "h1" | "h2";
  beside?: boolean;
  hidden?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const box = useRef<HTMLElement>(null);
  useClipped(box, beside);
  return (
    <section ref={box} id={id} tabIndex={id ? -1 : undefined} hidden={hidden} className={clsx("flex flex-col gap-3", id && "ah-section", className)}>
      <Heading className="ah-field__label m-0">{label}</Heading>
      {children}
    </section>
  );
}

/** The screen's one action: within reach under the sections on a phone, at the side's foot beside them. */
export function Go({ children }: { children: ReactNode }) {
  return <div className="ah-go">{children}</div>;
}

/**
 * Tells the frame how far down the page its first section starts (`--first-top`, design/sections.css).
 * At the page's own top the header stands over the strip, so the first section starts lower than
 * the others do when they are in front: it is made that much shorter, and the next section's head
 * shows at the screen's foot there too. The header's height is not the frame's to know (a test
 * network adds a line above it), so it is measured.
 */
function useFirstTop(frame: { current: HTMLElement | null }): void {
  useEffect(() => {
    const element = frame.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    let last = -1;
    const measure = () => {
      const first = element.querySelector<HTMLElement>(".ah-sections > .ah-section:not([hidden])");
      if (!first) return;
      const top = Math.round(first.getBoundingClientRect().top + window.scrollY);
      if (top === last) return;
      last = top;
      element.style.setProperty("--first-top", `${top}px`);
    };
    let pending = 0;
    const later = () => {
      cancelAnimationFrame(pending);
      pending = requestAnimationFrame(measure);
    };
    // The page's own height changes with anything above the frame, and with the window.
    const watch = new ResizeObserver(later);
    watch.observe(document.body);
    measure();
    return () => {
      cancelAnimationFrame(pending);
      watch.disconnect();
    };
  }, [frame]);
}

/** Marks a box that does not show its end (`data-clipped`, design/sections.css) and lets the keyboard scroll it. */
function useClipped(box: { current: HTMLElement | null }, on: boolean): void {
  useEffect(() => {
    const element = box.current;
    if (!on || !element || typeof ResizeObserver === "undefined") return;
    const mark = () => {
      element.toggleAttribute("data-clipped", element.scrollHeight - element.scrollTop - element.clientHeight > 6);
      // A box that scrolls must be reachable by the keyboard to be scrolled by it.
      element.tabIndex = element.scrollHeight - element.clientHeight > 6 ? 0 : -1;
    };
    // Marked on the next frame: the mark changes nothing the observer measures in the same pass.
    let frame = 0;
    const later = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(mark);
    };
    const watch = new ResizeObserver(later);
    watch.observe(element);
    for (const child of element.children) watch.observe(child);
    element.addEventListener("scroll", mark, { passive: true });
    mark();
    return () => {
      cancelAnimationFrame(frame);
      watch.disconnect();
      element.removeEventListener("scroll", mark);
    };
  }, [box, on]);
}
