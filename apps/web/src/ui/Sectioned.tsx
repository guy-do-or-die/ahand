import { clsx } from "../lib/clsx";
import { GestureWord, type GestureKind } from "./Gesture";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { glideTo } from "./glide";
import { SectionStrip, type StripSection } from "./SectionStrip";

/** From this width the side stands beside the sections (design/sections.css). */
const WIDE = "(min-width: 1100px)";
/** How far the page may move before a section brought in front by hand gives way to the scroll. */
const HELD_FOR = 56;
/** How long a move asked of the strip may take: the section asked for stays in front meanwhile. */
const MOVE_MS = 900;
/** For how many frames in a row the sections must keep their size before the page may be brought to rest. */
const SETTLED_FRAMES = 3;

/** What the frame tells its sections: which one is in front, which one is the last, and whether the form is locked. */
const Front = createContext<{ front: string | undefined; last: string | undefined; locked: boolean }>({ front: undefined, last: undefined, locked: false });

/**
 * The frame of a screen that asks for more than one thing (design/sections.css). It has four
 * places, and a screen fills them without writing any layout of its own:
 *
 * - the strip at the window's top, which names the sections with what each is set to now and
 *   moves to one when it is pressed (ui/SectionStrip.tsx);
 * - the sections (`children`, each a `Section` with an `id`), one under another in a page that
 *   scrolls as any page does. One of them is in front, with a line at its left, and the rest in a light
 *   shade, so a long form is read a piece at a time;
 * - the side (`side`): what stands beside the sections from 1100 px, in view throughout, and
 *   follows them in one column on a narrower screen. It usually holds a `Section` set `beside`
 *   (what the choices add up to) and the screen's one action in `Go`;
 * - the page's own box (`SectionedScreen`), whose side padding the strip and the action reach across.
 *
 * Which section is in front follows the hand: the one whose head the page is scrolled to, or the
 * one just touched, or the one being typed in. Only the line and the shade move. The page comes to rest
 * with a section's head under the strip when it is let go near one (design/sections.css), so a
 * short section is as easy to land on as a long one; while a field is being typed in the page is
 * not brought to rest at all, because a keyboard moves the page and the two would fight. The
 * last section is as tall as the window's room, so it can come up under the strip like the rest.
 * Nor is it brought to rest while the sections are first laid out (`ah-settling`): a browser
 * brings a page to rest on a section's head when sections come or change size, and what the
 * screen found on opening must not move it.
 *
 * `locked`: the screen is carrying its action out (asking the account, sending, waiting for the
 * network). What was pressed is what goes, so nothing in the sections can be changed meanwhile:
 * they stand in one disabled `fieldset`, which every browser honours for every control inside,
 * the field being typed in is left (a phone's keyboard goes with it), and all of them stand in
 * shade. The strip, the side (a `Section` set `beside` too) and the action stay as they are.
 *
 * `bring`: the id of what answers the screen's own action (the receipt, once a thanks has gone
 * through). When it names one, the section that holds it comes in front, with the focus, as a
 * press on the strip brings it; but the page moves only when the answer is not wholly in view, and
 * then only as far as it takes (`block: "nearest"`, as `Go` brings its own): an answer already in
 * sight stays where the eyes are. Only as the answer to a press made on this page: a screen never
 * sets it from what it found on opening or after a reload, so nothing moves a page nobody pressed on.
 *
 * `sections` lists every `Section` that has an `id`, in the order they stand on the screen.
 */
export function Sectioned({
  label,
  testId,
  sections,
  side,
  locked = false,
  bring,
  children,
}: {
  label: string;
  testId?: string;
  sections: StripSection[];
  side?: ReactNode;
  locked?: boolean;
  bring?: string;
  children: ReactNode;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const form = useRef<HTMLFieldSetElement>(null);
  // A field that is disabled under the caret keeps the focus in some browsers: leave it by hand.
  useEffect(() => {
    const active = document.activeElement;
    if (locked && active instanceof HTMLElement && form.current?.contains(active)) active.blur();
  }, [locked]);
  const [front, setFront] = useState(sections[0]?.id);
  const [last, setLast] = useState<string>();
  // The section in front as the scroll last left it: the next reading starts from it.
  const reached = useRef(0);
  // A section brought in front by hand (touched, or asked of the strip) and where the page stood then.
  const held = useRef<{ id: string; y: number; moving: boolean } | undefined>(undefined);
  const release = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // The page's own move to a section asked of the strip, while it is on its way (ui/glide.ts).
  const stopGlide = useRef<(() => void) | undefined>(undefined);
  useEffect(
    () => () => {
      clearTimeout(release.current);
      stopGlide.current?.();
    },
    [],
  );

  // While the sections are first laid out the page is not brought to rest (design/sections.css,
  // `ah-settling`): it stands where it was opened until they have kept their size for a few frames.
  // Set before the first paint, so no frame of the new sections is ever laid out with it.
  useLayoutEffect(() => {
    const box = frame.current;
    const root = document.documentElement;
    root.classList.add("ah-settling");
    let still = 0;
    let pending = 0;
    const watch = typeof ResizeObserver === "undefined" || !box ? undefined : new ResizeObserver(() => (still = 0));
    watch?.observe(box!);
    const count = () => {
      still += 1;
      if (still >= SETTLED_FRAMES) {
        watch?.disconnect();
        root.classList.remove("ah-settling");
      } else pending = requestAnimationFrame(count);
    };
    pending = requestAnimationFrame(count);
    return () => {
      cancelAnimationFrame(pending);
      watch?.disconnect();
      root.classList.remove("ah-settling");
    };
  }, []);

  useEffect(() => {
    const box = frame.current;
    if (!box) return;
    const wide = typeof window.matchMedia === "function" ? window.matchMedia(WIDE) : undefined;
    // What stands beside on a wide screen is in view throughout: it is never in front.
    const named = () => Array.from(box.querySelectorAll<HTMLElement>(".ah-section[id]")).filter((section) => !(wide?.matches && section.closest(".ah-sided__side")));

    // A press that began while a field was typed in and has not ended yet.
    let leaving = false;
    const read = () => {
      const all = named();
      if (all.length === 0) return;
      let next: string | undefined;
      // A field being typed in keeps its section in front: with a keyboard up the page is moved
      // by the browser, and the line must not leave the piece in hand.
      const active = document.activeElement;
      const typing = active instanceof HTMLElement && takesText(active);
      if (typing) next = all.find((section) => section.contains(active))?.id;
      // While a field is typed in the page is not brought to rest (design/sections.css, `ah-typing`),
      // and not until a press that began then has ended: the press takes the focus from the field
      // before it is over, and a page that came to rest in between would move from under the
      // finger, so the press would land beside what it was aimed at.
      document.documentElement.classList.toggle("ah-typing", typing || leaving);
      const bar = box.querySelector(".ah-strip");
      const strip = bar?.getBoundingClientRect();
      // The strip is a part of the page until it has come to the window's top; from then on it
      // lies over what scrolls under it and takes the page's own ground (design/sections.css).
      bar?.toggleAttribute("data-stuck", strip !== undefined && strip.top <= 0);
      const rest = (strip?.bottom ?? 0) + 14;
      const hold = held.current;
      const holding = hold ? all.find((section) => section.id === hold.id) : undefined;
      if (hold?.moving && holding) {
        // A move asked of the strip is on its way: where it arrives is where the hold starts.
        hold.y = window.scrollY;
        if (Math.abs(holding.getBoundingClientRect().top - rest) < 4) hold.moving = false;
      }
      if (!next && hold && holding && (hold.moving || Math.abs(window.scrollY - hold.y) < HELD_FOR)) next = hold.id;
      const tail = all[all.length - 1]!.id;
      setLast((before) => (before === tail ? before : tail));
      if (!next) {
        held.current = undefined;
        // Where a section's head rests: just under the strip. A section comes in front when its
        // head has come into the top quarter of the room under that, and gives way back only when
        // its head has gone below the middle: between the two nothing changes, so the light never
        // flickers between two sections at a boundary.
        const room = window.innerHeight - rest;
        // At the page's own top, where the strip has not yet come to the window's top, the first
        // section is the one in front whatever was in front before.
        let index = strip && strip.top > 1 ? 0 : Math.min(reached.current, all.length - 1);
        while (index < all.length - 1 && all[index + 1]!.getBoundingClientRect().top <= rest + room * 0.25) index += 1;
        while (index > 0 && all[index]!.getBoundingClientRect().top > rest + room * 0.55) index -= 1;
        next = all[index]!.id;
      }
      reached.current = Math.max(0, all.findIndex((section) => section.id === next));
      setFront((before) => (before === next ? before : next));
    };

    let pending = 0;
    const later = () => {
      cancelAnimationFrame(pending);
      pending = requestAnimationFrame(read);
    };
    // Touching a section brings it in front at once; what was touched works as it always does.
    // Once the touch has ended the section also comes up under the strip, whether it was
    // in front or not.
    let coming: string | undefined;
    const sectionOf = (event: Event) => {
      const section = event.target instanceof Element ? event.target.closest<HTMLElement>(".ah-section[id]") : null;
      return section && named().includes(section) ? section : undefined;
    };
    const touched = (event: Event) => {
      leaving = document.documentElement.classList.contains("ah-typing");
      const section = sectionOf(event);
      if (!section) return;
      coming = section.id;
      held.current = { id: section.id, y: window.scrollY, moving: false };
      read();
    };
    const pressed = (event: Event) => {
      const section = sectionOf(event);
      const id = coming;
      coming = undefined;
      if (!section || section.id !== id) return;
      // Not for a field that takes text: there a keyboard moves the page. And only upward: a
      // section whose head is already above its place stays where the touch found it.
      if (event.target instanceof HTMLElement && takesText(event.target)) return;
      const rest = (box.querySelector(".ah-strip")?.getBoundingClientRect().bottom ?? 0) + 14;
      if (section.getBoundingClientRect().top - rest < 24) return;
      moveNow.current(section.id, false);
    };
    const released = () => {
      if (!leaving) return;
      leaving = false;
      later();
    };
    window.addEventListener("scroll", later, { passive: true });
    window.addEventListener("resize", later);
    window.addEventListener("pointerup", released, true);
    window.addEventListener("pointercancel", released, true);
    box.addEventListener("pointerdown", touched, true);
    box.addEventListener("click", pressed);
    box.addEventListener("focusin", later);
    box.addEventListener("focusout", later);
    wide?.addEventListener("change", later);
    const watch = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(later);
    watch?.observe(box);
    read();
    return () => {
      document.documentElement.classList.remove("ah-typing");
      document.documentElement.classList.remove("ah-moving", "ah-unsnapped");
      cancelAnimationFrame(pending);
      window.removeEventListener("scroll", later);
      window.removeEventListener("resize", later);
      window.removeEventListener("pointerup", released, true);
      window.removeEventListener("pointercancel", released, true);
      box.removeEventListener("pointerdown", touched, true);
      box.removeEventListener("click", pressed);
      box.removeEventListener("focusin", later);
      box.removeEventListener("focusout", later);
      wide?.removeEventListener("change", later);
      watch?.disconnect();
    };
  }, []);

  // A section is asked for (by the strip, or by a touch inside it): it is in front from the
  // press, and the page goes to it. The strip also sends the focus there; a touch inside leaves
  // the focus on what was touched. `answer`: the page goes only as far as that part of the
  // section needs to be in view, and nowhere when it is (`bring`).
  const move = useCallback((id: string, focus = true, answer?: HTMLElement) => {
    const element = document.getElementById(id);
    if (!element) return;
    const root = document.documentElement;
    const hold = { id, y: window.scrollY, moving: true };
    held.current = hold;
    clearTimeout(release.current);
    stopGlide.current?.();
    const arrived = () => {
      hold.moving = false;
      hold.y = window.scrollY;
      root.classList.remove("ah-moving");
      unsnapUntilTouched(root);
    };
    setFront(id);
    if (focus) element.focus({ preventScroll: true });
    if (answer) {
      release.current = setTimeout(arrived, MOVE_MS);
      answer.scrollIntoView({ behavior: calm() ? "auto" : "smooth", block: "nearest" });
      return;
    }
    // While the page goes there it is not brought to rest (design/sections.css, `ah-moving`), and
    // it goes in steps of its own (ui/glide.ts): Safari on a phone cut a smooth move off half way.
    root.classList.add("ah-moving");
    stopGlide.current = glideTo(element, arrived, calm());
  }, []);
  const moveNow = useRef(move);
  moveNow.current = move;

  // The answer to the screen's own action, once the sections are free again: brought once.
  const brought = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!bring || locked || brought.current === bring) return;
    const answer = document.getElementById(bring);
    const section = answer?.closest<HTMLElement>(".ah-section[id]");
    if (!answer || !section) return;
    brought.current = bring;
    move(section.id, true, answer);
  }, [bring, locked, move]);

  const ids = useMemo(() => sections.map((section) => section.id), [sections]);
  const shown = front && ids.includes(front) ? front : ids[0];
  const told = useMemo(() => ({ front: shown, last, locked }), [shown, last, locked]);
  return (
    <Front.Provider value={told}>
      <div ref={frame} className="ah-sided">
        <SectionStrip label={label} sections={sections} current={front} onMove={move} {...(testId ? { testId } : {})} />
        <fieldset ref={form} className="ah-lock" disabled={locked}>
          <div className="ah-sections">{children}</div>
        </fieldset>
        {side ? <div className="ah-sided__side">{side}</div> : null}
      </div>
    </Front.Provider>
  );
}

/** A field that brings up a keyboard on a phone. */
function takesText(element: HTMLElement): boolean {
  if (element instanceof HTMLTextAreaElement || element.isContentEditable) return true;
  return element instanceof HTMLInputElement && !["range", "checkbox", "radio", "button", "submit", "file", "color"].includes(element.type);
}

/**
 * After a move asked of the strip the page is not brought to rest again until the reader scrolls
 * it some way, turns a wheel or presses a key (`ah-unsnapped`, design/sections.css). Safari on a phone
 * keeps the place the page last came to rest at and takes the page back there as soon as resting
 * is on again: from the footer a section flashed and the page stood at the footer once more. The
 * reader's own next scroll comes to rest as before.
 */
export function unsnapUntilTouched(root: HTMLElement): void {
  root.classList.add("ah-unsnapped");
  // Not a touch or a press: one that lands on the strip again would bring the page to rest under
  // the finger before it lifts, and the press would land beside what it was aimed at.
  const names = ["wheel", "keydown"] as const;
  const at = window.scrollY;
  // Or once the page has gone some way from where the move left it, by whatever moved it.
  const moved = () => {
    if (Math.abs(window.scrollY - at) > 24) back();
  };
  const back = () => {
    root.classList.remove("ah-unsnapped");
    for (const name of names) window.removeEventListener(name, back, true);
    window.removeEventListener("scroll", moved);
  };
  for (const name of names) window.addEventListener(name, back, { capture: true, passive: true });
  window.addEventListener("scroll", moved, { passive: true });
}

function calm(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * The box of a screen that holds `Sectioned`: the page's width and the padding the strip and the
 * action reach across. `gesture`: the screen is where that gesture is made, and its name stands
 * as a quiet word behind the screen's top (ui/Gesture.tsx, `GestureWord`).
 */
export function SectionedScreen({ name, gesture, children }: { name: string; gesture?: GestureKind; children: ReactNode }) {
  return (
    <section className="ah-sided-page" data-screen={name}>
      {gesture ? <GestureWord kind={gesture} className="ah-gesture-word--page" /> : null}
      {children}
    </section>
  );
}

/**
 * One section: its label as a heading, then its controls. With an `id` it is one of the screen's
 * named sections: the strip moves to it, so it can take the focus and stops below the strip, and
 * it has the line at its left when it is the one in front (`data-front`). The line is as tall as
 * what the section holds and not as the room kept under the last one, so that is a box of its own.
 *
 * `heading` is `h1` for the section that says what the whole screen is for (a screen in sections
 * has no title above them) and `h2` for the rest.
 *
 * `beside`: the section stands in the side. There it is never taller than the window: when its
 * end does not show, its foot fades, and it can be scrolled by the keyboard.
 *
 * Without an `id` it is a part of any screen that is not a form, the one drawing of a part with
 * a heading (docs/phone.md): `rule` parts it from what stands over it with a hairline, `lead` is
 * its one line under the heading, `heading` "h3" for a part inside a sheet that has its own h2.
 * There the heading is a quiet label and not a field's bold one: what stands under it is rows that
 * are pressed, set in ink a size larger, and a bold word of nearly their size read as one more row.
 */
export function Section({
  id,
  label,
  heading: Heading = "h2",
  beside = false,
  rule = false,
  lead,
  testId,
  state,
  className,
  children,
}: {
  id?: string;
  label: ReactNode;
  heading?: "h1" | "h2" | "h3";
  beside?: boolean;
  rule?: boolean;
  lead?: ReactNode;
  testId?: string;
  state?: string;
  className?: string;
  children: ReactNode;
}) {
  const box = useRef<HTMLElement>(null);
  useClipped(box, beside);
  const { front, last, locked } = useContext(Front);
  const body = (
    <>
      <Heading className={Heading === "h3" ? "ah-label m-0" : "ah-field__label m-0"}>{label}</Heading>
      {lead ? <p className="ah-label m-0">{lead}</p> : null}
      {children}
    </>
  );
  return (
    <section
      ref={box}
      id={id}
      tabIndex={id ? -1 : undefined}
      data-front={id && front !== undefined ? (front === id && !(locked && !beside) ? "true" : "false") : undefined}
      data-last={id && last === id ? "" : undefined}
      className={clsx("flex flex-col gap-3", id && "ah-section", rule && "border-t-[length:var(--bw-hair)] border-[var(--ink-a12)] pt-4", className)}
      data-testid={testId}
      data-state={state}
    >
      {id ? <div className="ah-section__body flex flex-col gap-3">{body}</div> : body}
    </section>
  );
}

/**
 * What the screen's action still waits for, over its button in `Go`. Where the screen knows the
 * field it waits for, `to` finds it and the line is a press that brings it into view with the
 * caret in it, at the end of what is typed; the words stay the same. With no `to` it is a line.
 */
export function WaitNote({ id, to, children }: { id: string; to?: (() => HTMLElement | null | undefined) | undefined; children: ReactNode }) {
  if (!to)
    return (
      <p id={id} className="ah-label m-0">
        {children}
      </p>
    );
  return (
    <button
      type="button"
      id={id}
      className="ah-label ah-wait"
      onClick={() => {
        const field = to();
        if (!field) return;
        field.scrollIntoView({ behavior: calm() ? "auto" : "smooth", block: "center" });
        field.focus({ preventScroll: true });
        if (field instanceof HTMLTextAreaElement || (field instanceof HTMLInputElement && field.type === "text")) field.setSelectionRange(field.value.length, field.value.length);
      }}
    >
      {children}
    </button>
  );
}

/**
 * The screen's one action: within reach under the sections on a phone, at the side's foot beside
 * them. `pinned={false}`: the action stands in the page (a screen with no sections, or with more
 * than one action).
 *
 * `said`: why the last press came to nothing (an `ErrorBand`, or the line that it is still being
 * found out). It stands over the button, where the person who pressed is looking, at any width
 * and wherever the page is scrolled to, and nowhere else on the page; the screen drops it on the
 * next press. Pinned, it is in view as the button is. In the page it is brought into view with its
 * button, but only for someone who has pressed: an answer to a send from before a reload never
 * moves the page. The band announces itself (`role="alert"`) and takes no focus: a button that was
 * off while it worked and so lost the focus has it back, so the next press is where the last was.
 */
export function Go({ said, pinned = true, children }: { said?: ReactNode; pinned?: boolean; children?: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const pressed = useRef<HTMLElement | undefined>(undefined);
  const press = (event: { target: EventTarget }) => {
    pressed.current = (event.target instanceof Element && event.target.closest<HTMLElement>("button")) || undefined;
  };
  const says = said !== undefined && said !== null && said !== false;
  useEffect(() => {
    const button = pressed.current;
    if (!says || !button) return;
    pressed.current = undefined;
    if (!pinned) box.current?.scrollIntoView({ block: "nearest" });
    return giveBack(button);
  }, [says, pinned]);
  useRoom(box, pinned);
  return (
    <div ref={box} className={pinned ? "ah-go" : "ah-go-here"} onPointerDownCapture={press} onKeyDownCapture={press}>
      {says ? <div className="ah-go__said">{said}</div> : null}
      {children}
    </div>
  );
}

/**
 * Puts the focus back on a button once it can be pressed again, unless it has gone elsewhere
 * meanwhile. Some buttons go off once more while the cost is read again, so this lasts until the
 * person does something of their own.
 */
function giveBack(button: HTMLElement): () => void {
  const back = () => {
    if (!button.matches(":disabled") && document.activeElement === document.body) button.focus({ preventScroll: true });
  };
  const watch = new MutationObserver(back);
  const stop = () => {
    watch.disconnect();
    removeEventListener("pointerdown", stop, true);
    removeEventListener("keydown", stop, true);
  };
  back();
  watch.observe(button, { attributes: true, attributeFilter: ["disabled"] });
  addEventListener("pointerdown", stop, true);
  addEventListener("keydown", stop, true);
  return stop;
}

/** Keeps the page's foot clear of the pinned action, as tall as it is now: a field brought into view never stops under it (`--go-h`, design/sections.css). */
function useRoom(box: { current: HTMLElement | null }, on: boolean): void {
  useEffect(() => {
    const element = box.current;
    if (!on || !element || typeof ResizeObserver === "undefined") return;
    const root = document.documentElement;
    const watch = new ResizeObserver(() => root.style.setProperty("--go-h", `${element.offsetHeight + 16}px`));
    watch.observe(element);
    return () => {
      watch.disconnect();
      root.style.removeProperty("--go-h");
    };
  }, [box, on]);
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
