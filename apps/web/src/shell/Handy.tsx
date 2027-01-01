import "./handy.css";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type PointerEvent } from "react";

import { config } from "../config";
import { t } from "../i18n";
import { TID } from "../testids";
import { Sheet } from "../ui/Sheet";
import { HandyChat } from "./HandyChat";

/**
 * Handy, the reference agent, on every screen: a figure made of the device's own emoji. Its body
 * is a hand upside down, standing on two fingers: ✌️ with the legs apart, 🤞 with them crossed,
 * ✊ curled up asleep; 👀 on top follow the pointer and blink. It walks by swapping ✌️ and 🤞,
 * crosses its fingers while Handy writes an answer, looks at the chat while it is open, falls
 * asleep when nobody has moved for a while, and peeks from the screen's edge when hidden.
 * None of these hands is one of aHand's gestures (✋ 🤝 🙌 🙏 👍), so no gesture's word is spent.
 *
 * It can be carried anywhere on the screen and hidden; a press opens the chat in a corner, which
 * can be made larger or opened in a tab of its own.
 *
 * The chat is the app's own (HandyChat, in a Sheet in the corner): Handy itself is a server of its
 * own (config.handy.origin) that the site passes /api/handy/ask and /api/handy/rate on to, and it hears nothing until a
 * question is sent. Without it the figure's chat says Handy is not answering, and the app is the
 * same as without it. The chat never opens by itself: Handy waits to be asked. Once per browser, on
 * the first visit, two words stand beside its eyes for a few seconds, so a person learns what looks
 * at them from the edge. They stand where the eyes always are, and it does not step out for them.
 *
 * With reduced motion every move stops and the tone stays: no walking, hopping or eyes travelling;
 * the poses still change (one emoji for another) and the blink is a fade.
 */

const SIZE = 52;
/** Nobody has moved the pointer or pressed a key for this long: Handy curls up. */
const SLEEP_MS = 45_000;
const NAP_MS = 5_000;
/** Its name on the first visit: how long the screen is read before it, and how long it stays. */
const NAME_AFTER_MS = 1_500;
const NAME_MS = 5_000;
/** A run between the figure's places takes about half a second. */
const RUN_MS = 600;
/** The eyes at the edge (handy.css): how big, and how far under the figure's top they stand. */
const PEEK = 30;
const PEEK_DOWN = 8;
/** How much of the figure is on the screen where its run to the edge ends: where the eyes peek. */
const EDGE = 32;
/** Its name's height, and the gap between it and the eyes (handy.css). */
const NAME_HEIGHT = 36;
const NAME_GAP = 4;

type Spot = { x: number; y: number }; // the figure's top-left corner, in pixels
type Saved = { fx: number; fy: number; hidden: boolean }; // the corner as fractions of the screen
type Pose = "stand" | "think" | "sleep";

function readSaved(): Saved | null {
  try {
    const saved = JSON.parse(localStorage.getItem("ahand-handy") ?? "null") as Saved | null;
    return saved && typeof saved.fx === "number" && typeof saved.fy === "number" ? saved : null;
  } catch {
    return null;
  }
}

/** Whether it was kept. A spot of 0, 0 means "where it rests" (home), on any screen. */
function writeSaved(spot: Spot, hidden: boolean): boolean {
  try {
    localStorage.setItem("ahand-handy", JSON.stringify({ fx: spot.x / innerWidth, fy: spot.y / innerHeight, hidden }));
    return true;
  } catch {
    // Private windows may refuse storage: Handy then starts at its edge on every visit.
    return false;
  }
}

/** The person is writing, or a sheet is over the page: no moment for its name. */
function occupied(): boolean {
  return document.activeElement?.matches("input, textarea, select, [contenteditable]") === true || document.querySelector("dialog[open]") !== null;
}

/** The page's width without the place kept for its scrollbar, which would cut the × beside the figure. */
function width(): number {
  return document.documentElement.offsetWidth || innerWidth;
}

/** Keeps the figure whole on the screen, and its × with it. */
function clamp(spot: Spot): Spot {
  return { x: Math.min(Math.max(spot.x, 4), width() - SIZE - 14), y: Math.min(Math.max(spot.y, 4), innerHeight - SIZE - 4) };
}

/**
 * Where Handy rests until someone moves it: at the right edge, a little above the middle, where a
 * screen keeps neither its heading nor its one action (docs/phone.md). Low on the screen it stood
 * on "Me" and "Send my answer"; high, on a section's heading.
 */
function home(): Spot {
  return clamp({ x: width() - SIZE - 16, y: Math.round(innerHeight * 0.4) });
}

/**
 * What its name never covers: the screen's main actions (ui/SwipeButton.tsx and ui/ActButton.tsx
 * draw every one), the question over a Hand's two buttons, since "Me" says nothing without it, and
 * what a Hand gives and for what (ui/HandCard.tsx), since a person new here learns there that help
 * is paid.
 */
const KEPT_CLEAR = `.ah-swipe, .ah-act, [data-testid="${TID.hand.who}"], .ah-hand__money`;

type NamePlace = "beside" | "above" | "below";

/**
 * How far from the right edge its name reaches, with the eyes out whole as under a pointer. The
 * words are as wide as this language and this device's font make them: measured where they stand,
 * or before that on a copy that is gone again before anything is drawn.
 */
function nameReach(): number {
  const eyes = document.querySelector(".ah-handy-peek");
  const standing = eyes?.querySelector<HTMLElement>(".ah-handy-name");
  const words = standing ?? document.createElement("span");
  if (!standing) {
    words.className = "ah-handy-name";
    words.textContent = t("common.handy.name");
    eyes?.append(words);
  }
  const wide = words.offsetWidth;
  if (!standing) words.remove();
  return PEEK + NAME_GAP + wide;
}

/** Whether its name, in that place by the eyes at `top`, would lie on something it never covers. */
function covers(place: NamePlace, top: number): boolean {
  const left = width() - nameReach();
  const middle = top + PEEK / 2;
  const from = place === "beside" ? middle - NAME_HEIGHT / 2 : place === "above" ? top - NAME_HEIGHT : top + PEEK;
  return [...document.querySelectorAll(KEPT_CLEAR)].some((el) => {
    const box = el.getBoundingClientRect();
    // A gesture's hand stands a little out of the top of its button.
    const above = el.matches(".ah-swipe") ? 24 : 4;
    return box.width > 0 && box.right > left && box.bottom > from && box.top - above < from + NAME_HEIGHT;
  });
}

/**
 * Which way 👀 looks as this device draws it: Apple's look left, Google's (Noto) right. Drawn once
 * on a canvas that is never shown, the dark pupils are compared with the middle of the eyes.
 * 1 when they look left, -1 when right; left when the device will not say.
 */
let drawnLook: 1 | -1 | undefined;
function eyesLook(): 1 | -1 {
  if (drawnLook !== undefined) return drawnLook;
  drawnLook = 1;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 40;
    const pen = canvas.getContext("2d", { willReadFrequently: true });
    if (!pen) return drawnLook;
    pen.font = '32px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
    pen.textBaseline = "middle";
    pen.fillText("👀", 2, 20);
    const { data } = pen.getImageData(0, 0, 64, 40);
    let seen = 0, seenX = 0, dark = 0, darkX = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3]! < 128) continue;
      const x = (i / 4) % 64;
      seen += 1;
      seenX += x;
      if (data[i]! + data[i + 1]! + data[i + 2]! < 150) {
        dark += 1;
        darkX += x;
      }
    }
    if (seen > 50 && dark > 10) drawnLook = darkX / dark < seenX / seen ? 1 : -1;
  } catch {
    // No canvas (a test, a locked-down browser): assume the eyes look left.
  }
  return drawnLook;
}

function useStill(): boolean {
  const query = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
  return useSyncExternalStore(
    (on) => {
      query?.addEventListener("change", on);
      return () => query?.removeEventListener("change", on);
    },
    () => query?.matches ?? false,
    () => false,
  );
}

export function Handy({ path }: { path: string }) {
  // Not without Handy, and not on Handy's own page, which is the same chat at full size.
  if (!config.handy || path.split(/[?#]/)[0] === "/handy") return null;
  return <HandyFigure path={path} />;
}

function HandyFigure({ path }: { path: string }) {
  const still = useStill();
  const saved = useMemo(readSaved, []);
  const place = (): Spot => (saved && !(saved.fx === 0 && saved.fy === 0) ? clamp({ x: saved.fx * innerWidth, y: saved.fy * innerHeight }) : home());
  const [spot, setSpot] = useState<Spot>(place);
  // Until someone has brought it out, only its eyes peek from the edge: it waits to be asked and
  // stands over nothing a screen needs. Once brought out or tucked away, that choice is kept.
  const [hidden, setHidden] = useState(saved?.hidden ?? true);
  const [open, setOpen] = useState(false);
  const [large, setLarge] = useState(false);
  const [carried, setCarried] = useState(false);
  const [writing, setWriting] = useState(false);
  const [asleep, setAsleep] = useState(false);
  const grip = useRef<{ dx: number; dy: number; moved: boolean; x: number } | null>(null);
  // Carried by the person this visit: from then on a resize only keeps it on the screen.
  const moved = useRef(false);
  // Whether the last press carried the figure: then its click (if the browser sends one) opens nothing.
  const carriedAway = useRef(false);
  const eyes = useRef<HTMLSpanElement>(null);
  // The screen's path only: never the query or the `#` of a link.
  const from = path.split(/[?#]/)[0] || "/";

  useEffect(() => {
    // The screen may have no size yet at the first draw (a tab opened in the background).
    const keep = () => setSpot((s) => (moved.current ? clamp(s) : place()));
    keep();
    addEventListener("resize", keep);
    return () => removeEventListener("resize", keep);
  }, []); // place reads only the saved spot and the screen, which this effect follows

  // The eyes: they look at the pointer, or at the chat while it is open. They travel at most a few
  // pixels and turn to the side the pointer is on (👀 looks left as drawn). Asleep after a while.
  useEffect(() => {
    let frameId = 0;
    let target: { x: number; y: number } | null = null;
    const look = eyesLook();
    let quiet = 0; // rounds of the nap timer since the pointer or a key last moved
    const lookAt = () => {
      frameId = 0;
      const el = eyes.current;
      if (!el || !target) return;
      const box = el.getBoundingClientRect();
      const dx = target.x - (box.left + box.width / 2);
      const dy = target.y - (box.top + box.height / 2);
      const far = Math.hypot(dx, dy) || 1;
      const reach = Math.min(1, far / 140);
      el.style.setProperty("--ex", `${((dx / far) * 2.5 * reach).toFixed(2)}px`);
      el.style.setProperty("--ey", `${((dy / far) * 2 * reach).toFixed(2)}px`);
      // Turned to the side looked at: mirrored when the drawing looks the other way.
      const wanted = dx > 4 ? -1 : 1;
      el.style.setProperty("--flip", String(wanted * look));
    };
    const aim = (x: number, y: number) => {
      target = { x, y };
      if (!frameId) frameId = requestAnimationFrame(lookAt);
    };
    const onMove = (event: globalThis.PointerEvent) => {
      quiet = 0;
      setAsleep(false);
      if (open && document.querySelector(".ah-sheet--corner")) return;
      aim(event.clientX, event.clientY);
    };
    const onKey = () => {
      quiet = 0;
      setAsleep(false);
    };
    const corner = open ? document.querySelector(".ah-sheet--corner") : null;
    if (corner) {
      const box = corner.getBoundingClientRect();
      aim(box.left + box.width / 2, box.top + box.height / 2);
    }
    addEventListener("pointermove", onMove, { passive: true });
    addEventListener("pointerdown", onMove, { passive: true });
    addEventListener("keydown", onKey);
    // No clock: a round every NAP_MS, counted since the last movement.
    const nap = setInterval(() => {
      quiet += 1;
      if (!open && quiet * NAP_MS >= SLEEP_MS) setAsleep(true);
    }, NAP_MS);
    return () => {
      removeEventListener("pointermove", onMove);
      removeEventListener("pointerdown", onMove);
      removeEventListener("keydown", onKey);
      clearInterval(nap);
      if (frameId) cancelAnimationFrame(frameId);
    };
  }, [open, large, hidden]);

  // While the page's footer is on the screen, the figure and its chat rise above it, so the lens,
  // the theme and the language stay within reach.
  const [lift, setLift] = useState(0);
  // While the chat is open the figure sits before its own name in the chat's top line.
  const seatRef = useRef<HTMLSpanElement>(null);
  const [seat, setSeat] = useState<Spot | null>(null);
  const [travel, setTravel] = useState(false);
  // At the edge: the first and the last place of its run in and out of the screen.
  const [atEdge, setAtEdge] = useState(false);
  // Its name beside the eyes on the first visit, and on which side of them.
  const [name, setName] = useState<NamePlace | null>(null);
  // A page that fits the screen leaves the place kept for a scrollbar empty, and nothing is drawn in it.
  const [strip, setStrip] = useState(false);
  // Opening and closing the chat move the figure to its seat and back: it runs, in the same draw.
  const openChat = (next: boolean | ((was: boolean) => boolean)) => {
    setTravel(true);
    setOpen(next);
  };
  // A conversation outlives its corner being put away (the figure, Escape, the minimize sign) and
  // comes back as it was; only the × ends it, and the next opening starts a new one.
  const [kept, setKept] = useState(false);
  useEffect(() => {
    if (open) setKept(true);
  }, [open]);
  const endChat = () => {
    setKept(false);
    openChat(false);
  };
  useEffect(() => {
    const root = document.documentElement;
    const measure = () => {
      const footer = document.querySelector(`[data-testid="${TID.shell.footer}"]`);
      const top = footer?.getBoundingClientRect().top ?? innerHeight;
      const next = Math.max(0, Math.round(innerHeight - top));
      setLift(next);
      root.style.setProperty("--ah-corner-lift", `${next}px`);
      setStrip(root.offsetWidth < innerWidth && root.clientWidth === innerWidth);
      const chair = seatRef.current?.getBoundingClientRect();
      setSeat(chair ? { x: Math.round(chair.left + chair.width / 2 - SIZE / 2), y: Math.round(chair.top + chair.height / 2 - SIZE / 2) } : null);
    };
    measure();
    // The chat moves when it opens, grows or rises over the footer: find the seat again then.
    const frame = requestAnimationFrame(measure);
    addEventListener("scroll", measure, { passive: true });
    addEventListener("resize", measure);
    // The page grows as its screen arrives, and its footer goes down with it.
    const grown = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    grown?.observe(document.body);
    return () => {
      cancelAnimationFrame(frame);
      removeEventListener("scroll", measure);
      removeEventListener("resize", measure);
      grown?.disconnect();
      root.style.removeProperty("--ah-corner-lift");
    };
  }, [open, large]);

  // Running to the seat and back takes about half a second; the legs paddle on the way.
  useEffect(() => {
    if (!travel) return;
    const done = setTimeout(() => setTravel(false), RUN_MS);
    return () => clearTimeout(done);
  }, [travel]);
  // Where it is drawn: where it was put, but never over the footer.
  const seated = open && seat !== null;
  const shown = seated ? seat : { x: atEdge ? width() - EDGE : spot.x, y: Math.min(spot.y, lift ? innerHeight - lift - SIZE - 8 : Infinity) };
  const eyesTop = useRef(0);
  eyesTop.current = shown.y + PEEK_DOWN;

  // Its name on the first visit, once: kept before it is shown, and not shown where it cannot be kept.
  const named = useRef(saved !== null);
  useEffect(() => {
    if (named.current) return;
    let wait: ReturnType<typeof setTimeout> | undefined;
    const tell = () => {
      if (named.current || document.visibilityState !== "visible") return;
      const at = (["beside", "above", "below"] as const).find((side) => !covers(side, eyesTop.current));
      if (occupied() || at === undefined) {
        wait = setTimeout(tell, NAME_AFTER_MS);
        return;
      }
      named.current = true;
      // Brought out by the person while this waited, or met in another tab: it needs no introduction.
      if (readSaved() !== null || !writeSaved({ x: 0, y: 0 }, true)) return;
      setName(at);
    };
    // A tab opened in the background shows it when it is looked at.
    const seen = () => {
      clearTimeout(wait);
      if (document.visibilityState === "visible") wait = setTimeout(tell, NAME_AFTER_MS);
    };
    seen();
    document.addEventListener("visibilitychange", seen);
    return () => {
      clearTimeout(wait);
      document.removeEventListener("visibilitychange", seen);
    };
  }, [from]);
  useEffect(() => {
    if (name === null) return;
    let stay = setTimeout(leave, NAME_MS);
    // While the pointer or the keyboard is on it, it waits; once the person writes, it goes at once.
    function leave() {
      if (document.querySelector(".ah-handy-peek:hover, .ah-handy-peek:focus-visible")) stay = setTimeout(leave, NAP_MS);
      else setName(null);
    }
    // The page scrolled, or still arriving, brings under it what it never covers: it goes, and the
    // eyes stay. Under the keyboard only the words go.
    const aside = () => {
      if (occupied() || covers(name, eyesTop.current)) setName(null);
    };
    const arriving = setInterval(aside, 500);
    addEventListener("scroll", aside, { passive: true });
    addEventListener("focusin", aside);
    return () => {
      clearTimeout(stay);
      clearInterval(arriving);
      removeEventListener("scroll", aside);
      removeEventListener("focusin", aside);
    };
  }, [name]);
  // Goes to the edge and stays there as its eyes: a run, or at once with reduced motion.
  const tucking = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(tucking.current), []);
  function tuck() {
    clearTimeout(tucking.current);
    const end = () => {
      setHidden(true);
      setAtEdge(false);
    };
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return end();
    setTravel(true);
    setAtEdge(true);
    tucking.current = setTimeout(end, RUN_MS);
  }

  const onPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0 || atEdge) return;
    carriedAway.current = false;
    event.currentTarget.setPointerCapture(event.pointerId);
    // Held where it is drawn (risen above the footer, perhaps), so it does not jump under the pointer.
    grip.current = { dx: event.clientX - shown.x, dy: event.clientY - shown.y, moved: false, x: event.clientX };
  };
  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const g = grip.current;
    // Seated in its chat it stays put: a press there closes the chat.
    if (!g || seated) return;
    g.x = event.clientX;
    const next = { x: event.clientX - g.dx, y: event.clientY - g.dy };
    if (!g.moved && Math.hypot(next.x - shown.x, next.y - shown.y) < 5) return;
    g.moved = true;
    moved.current = true;
    setCarried(true);
    // It follows over the right edge, so it is seen to go; anywhere else it stays whole.
    setSpot({ ...clamp(next), x: Math.min(Math.max(next.x, 4), width() - EDGE) });
  };
  const onPointerUp = () => {
    const g = grip.current;
    grip.current = null;
    setCarried(false);
    if (!g) return;
    // Carried off the right edge: put away, as its × does.
    carriedAway.current = g.moved;
    if (!g.moved) return;
    const away = g.x >= innerWidth - 12;
    const rest = clamp(spot);
    setSpot(rest);
    setHidden(away);
    writeSaved(rest, away);
  };
  // The chat opens on the click, never on the finger's lift: a phone sends its click after the
  // lift, at the same spot, and by then the chat (the whole screen there) would be under the
  // finger and take the click on one of its offered questions. A carry ends in no click's work.
  const onClick = () => {
    if (carriedAway.current) {
      carriedAway.current = false;
      return;
    }
    if (atEdge) return;
    openChat((o) => !o);
  };
  // Its ×: it runs to the edge, which shows where it went.
  function hide() {
    writeSaved(spot, true);
    tuck();
  }
  // The eyes are asked: Handy steps out and its chat opens at once, so help is one press away.
  function show() {
    setName(null);
    if (!moved.current) setSpot(place());
    setHidden(false);
    writeSaved(spot, false);
    openChat(true);
  }

  if (hidden) {
    // Hidden: only the eyes peek from the screen's right edge, at the height it stood, with its name
    // beside them on the first visit: one button, whichever of the two is pressed.
    return (
      <button
        type="button"
        className="ah-handy-peek"
        style={{ top: shown.y + PEEK_DOWN }}
        aria-label={t(name ? "common.handy.name" : "common.handy.show")}
        title={t("common.handy.show")}
        data-testid={TID.shell.handyShow}
        data-strip={strip}
        data-still={still}
        onClick={show}
      >
        {/* Looking into the screen, that is left: mirrored where the drawing looks right. */}
        <span aria-hidden="true" style={eyesLook() === 1 ? undefined : { transform: "scaleX(-1)" }}>
          👀
        </span>
        {name ? (
          <span className="ah-handy-name" data-at={name} data-testid={TID.shell.handyHello}>
            {t("common.handy.name")}
          </span>
        ) : null}
      </button>
    );
  }

  const pose: Pose = writing ? "think" : asleep ? "sleep" : "stand";
  const side = spot.x + SIZE / 2 < innerWidth / 2 ? "left" : "right";
  return (
    <>
      <div className="ah-handy-wrap">
        <button
          type="button"
          className="ah-handy"
          // On its run to the edge it crosses the page: a press there is the page's.
          style={{ left: shown.x, top: shown.y, pointerEvents: atEdge ? "none" : undefined }}
          aria-label={t("common.handy.ask")}
          aria-expanded={open}
          title={t("common.handy.ask")}
          data-testid={TID.shell.handy}
          data-pose={pose}
          data-carried={carried}
          data-open={open}
          data-seated={seated}
          data-travel={travel && !still}
          data-still={still}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onClick={onClick}
        >
          <span className="ah-handy__body" aria-hidden="true">
            <span className="ah-handy__glyph ah-handy__glyph--apart">✌️</span>
            <span className="ah-handy__glyph ah-handy__glyph--crossed">🤞</span>
            <span className="ah-handy__glyph ah-handy__glyph--curled">✊</span>
          </span>
          <span ref={eyes} className="ah-handy__eyes" aria-hidden="true">
            <span className="ah-handy__lids">👀</span>
          </span>
        </button>
        {open || atEdge || travel ? null : (
        <button
          type="button"
          className="ah-handy__hide"
          style={{ left: shown.x + SIZE - 10, top: shown.y - 6 }}
          aria-label={t("common.handy.hide")}
          title={t("common.handy.hide")}
          data-testid={TID.shell.handyHide}
          onClick={hide}
        >
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
            <path d="M2 2l6 6M8 2 2 8" />
          </svg>
        </button>
        )}
      </div>
      {open || kept ? (
        <Sheet
          label={t("common.handy.label")}
          labelLead={<span ref={seatRef} className="ah-handy-seat" aria-hidden="true" />}
          labelShown={
            <span className="ah-handy-title">
              <span className="ah-handy-title__name">{t("common.handy.title")}</span> — {t("common.handy.role")}
            </span>
          }
          corner={{ side, large, away: !open }}
          testId={TID.shell.handyDialog}
          onClose={endChat}
          onEscape={() => openChat(false)}
          actions={
            <>
              {/* Signs everyone reads, each named in words for a pointer and a screen reader. */}
              <button
                type="button"
                className="ah-handy-icon"
                aria-label={t("common.handy.minimize")}
                title={t("common.handy.minimize")}
                onClick={() => openChat(false)}
                data-testid={TID.shell.handyMinimize}
              >
                <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
                  <path d="M4.5 12.5h9" />
                </svg>
              </button>
              <button
                type="button"
                className="ah-handy-icon ah-handy-icon--larger"
                aria-label={t(large ? "common.handy.smaller" : "common.handy.larger")}
                title={t(large ? "common.handy.smaller" : "common.handy.larger")}
                onClick={() => setLarge(!large)}
                data-testid={TID.shell.handyLarger}
              >
                <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                  {large ? <path d="M8 4v4H4M10 14v-4h4M8 8 4.5 4.5M10 10l3.5 3.5" /> : <path d="M10 4h4v4M8 14H4v-4M14 4l-4 4M4 14l4-4" />}
                </svg>
              </button>
              <a
                href="/handy"
                target="_blank"
                rel="noopener noreferrer"
                className="ah-handy-icon"
                aria-label={t("common.handy.window")}
                title={t("common.handy.window")}
                onClick={() => openChat(false)}
                data-testid={TID.shell.handyWindow}
              >
                <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M11 4h3v3M14 4 9 9M14 10.5V13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h2.5" />
                </svg>
              </a>
            </>
          }
        >
          <HandyChat page={from} onBusy={setWriting} />
        </Sheet>
      ) : null}
    </>
  );
}
