import "./handy.css";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent, type PointerEvent } from "react";

import { config } from "../config";
import { currentTheme, subscribeTheme } from "../design/theme";
import { t, useLang } from "../i18n";
import { TID } from "../testids";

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
 * Handy is a server of its own (config.handy.origin), not part of the app, and it hears nothing
 * until it is pressed: the app makes no request to it on its own. The chat is Handy's page in a
 * frame (`/embed`); once that page says it is ready, the app tells it, by message, the screen's path,
 * the language and the theme, and nothing else. A link's `#` (a Hand's key) never leaves the device.
 * When Handy does not answer, the corner says so and the app is the same as without it.
 * Nothing opens by itself: Handy waits to be asked.
 *
 * With reduced motion every move stops and the tone stays: no walking, hopping or eyes travelling;
 * the poses still change (one emoji for another) and the blink is a fade.
 */

const SIZE = 52;
/** Nobody has moved the pointer or pressed a key for this long: Handy curls up. */
const SLEEP_MS = 45_000;
const NAP_MS = 5_000;
/** How long the corner waits for Handy's page to say it is ready before saying Handy is not answering. */
const WAIT_MS = 8_000;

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

function writeSaved(spot: Spot, hidden: boolean): void {
  try {
    localStorage.setItem("ahand-handy", JSON.stringify({ fx: spot.x / innerWidth, fy: spot.y / innerHeight, hidden }));
  } catch {
    // Private windows may refuse storage: Handy then starts in its corner on every visit.
  }
}

/** Keeps the figure whole on the screen. */
function clamp(spot: Spot): Spot {
  return { x: Math.min(Math.max(spot.x, 4), innerWidth - SIZE - 4), y: Math.min(Math.max(spot.y, 4), innerHeight - SIZE - 4) };
}

/** Right of the bottom, above where a screen keeps its own buttons. */
function home(): Spot {
  return clamp({ x: innerWidth - SIZE - 16, y: innerHeight - SIZE - 120 });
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
  const origin = config.handy?.origin;
  if (!origin) return null;
  return <HandyFigure origin={origin} path={path} />;
}

function HandyFigure({ origin, path }: { origin: string; path: string }) {
  const lang = useLang();
  const theme = useSyncExternalStore(subscribeTheme, currentTheme, currentTheme);
  const still = useStill();
  const saved = useMemo(readSaved, []);
  const place = (): Spot => (saved && !(saved.fx === 0 && saved.fy === 0) ? clamp({ x: saved.fx * innerWidth, y: saved.fy * innerHeight }) : home());
  const [spot, setSpot] = useState<Spot>(place);
  const [hidden, setHidden] = useState(saved?.hidden ?? false);
  const [open, setOpen] = useState(false);
  const [large, setLarge] = useState(false);
  const [carried, setCarried] = useState(false);
  const [writing, setWriting] = useState(false);
  const [asleep, setAsleep] = useState(false);
  const grip = useRef<{ dx: number; dy: number; moved: boolean } | null>(null);
  // Carried by the person this visit: from then on a resize only keeps it on the screen.
  const moved = useRef(false);
  const eyes = useRef<HTMLSpanElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [heard, setHeard] = useState<"waiting" | "ready" | "silent">("waiting");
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
      if (open && dialog.current) return;
      aim(event.clientX, event.clientY);
    };
    const onKey = () => {
      quiet = 0;
      setAsleep(false);
    };
    if (open && dialog.current) {
      const box = dialog.current.getBoundingClientRect();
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

  // Handy's page says "ready" when it loads; the app answers with the screen, language and theme.
  // While it writes an answer it says "busy", then "idle".
  useEffect(() => {
    if (!open) return;
    setHeard("waiting");
    const tell = () => frame.current?.contentWindow?.postMessage({ handy: "context", from, lang, theme }, origin);
    const onMessage = (event: globalThis.MessageEvent) => {
      if (event.origin !== origin || event.source !== frame.current?.contentWindow) return;
      const what = (event.data as { handy?: unknown } | null)?.handy;
      if (what === "ready") {
        setHeard("ready");
        tell();
      } else if (what === "busy") setWriting(true);
      else if (what === "idle") setWriting(false);
    };
    addEventListener("message", onMessage);
    const timer = setTimeout(() => setHeard((h) => (h === "ready" ? h : "silent")), WAIT_MS);
    return () => {
      removeEventListener("message", onMessage);
      clearTimeout(timer);
      setWriting(false);
    };
  }, [open, origin]); // from, lang and theme are sent again by the effect below, not by reopening the frame

  // The screen, language or theme changed while the chat is open: tell the page again.
  useEffect(() => {
    if (open && heard === "ready") frame.current?.contentWindow?.postMessage({ handy: "context", from, lang, theme }, origin);
  }, [open, heard, from, lang, theme, origin]);

  const onPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    grip.current = { dx: event.clientX - spot.x, dy: event.clientY - spot.y, moved: false };
  };
  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const g = grip.current;
    if (!g) return;
    const next = clamp({ x: event.clientX - g.dx, y: event.clientY - g.dy });
    if (!g.moved && Math.hypot(next.x - spot.x, next.y - spot.y) < 5) return;
    g.moved = true;
    moved.current = true;
    setCarried(true);
    setSpot(next);
  };
  const onPointerUp = () => {
    const g = grip.current;
    grip.current = null;
    setCarried(false);
    if (!g) return;
    if (g.moved) writeSaved(spot, false);
    else setOpen((o) => !o);
  };
  // A press from the keyboard (Enter, Space) arrives as a click with no pointer behind it.
  const onClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (event.detail === 0) setOpen((o) => !o);
  };
  const hide = () => {
    setOpen(false);
    setHidden(true);
    writeSaved(spot, true);
  };
  const show = () => {
    setHidden(false);
    writeSaved(spot, false);
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [open]);

  if (hidden) {
    // Hidden: only the eyes peek from the screen's right edge, at the height it stood.
    return (
      <button
        type="button"
        className="ah-handy-peek"
        style={{ top: spot.y + 8 }}
        aria-label={t("common.handy.show")}
        title={t("common.handy.show")}
        data-testid={TID.shell.handyShow}
        data-still={still}
        onClick={show}
      >
        {/* Looking into the screen, that is left: mirrored where the drawing looks right. */}
        <span aria-hidden="true" style={eyesLook() === 1 ? undefined : { transform: "scaleX(-1)" }}>
          👀
        </span>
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
          style={{ left: spot.x, top: spot.y }}
          aria-label={t("common.handy.ask")}
          aria-expanded={open}
          title={t("common.handy.ask")}
          data-testid={TID.shell.handy}
          data-pose={pose}
          data-carried={carried}
          data-open={open}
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
        <button
          type="button"
          className="ah-handy__hide"
          style={{ left: spot.x + SIZE - 10, top: spot.y - 6 }}
          aria-label={t("common.handy.hide")}
          title={t("common.handy.hide")}
          data-testid={TID.shell.handyHide}
          onClick={hide}
        >
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
            <path d="M2 2l6 6M8 2 2 8" />
          </svg>
        </button>
      </div>
      {open ? (
        <div ref={dialog} role="dialog" aria-label={t("common.handy.title")} className="ah-handy__dialog" data-side={side} data-large={large} data-testid={TID.shell.handyDialog}>
          <div className="ah-handy__bar">
            <span className="ah-handy__title">{t("common.handy.title")}</span>
            <button type="button" aria-label={t(large ? "common.handy.smaller" : "common.handy.larger")} title={t(large ? "common.handy.smaller" : "common.handy.larger")} onClick={() => setLarge(!large)} data-testid={TID.shell.handyLarger}>
              <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                {large ? <path d="M7 3v4H3M11 15v-4h4M7 7 3 3M11 11l4 4" /> : <path d="M11 3h4v4M7 15H3v-4M15 3l-5 5M3 15l5-5" />}
              </svg>
            </button>
            <a href={`${origin}/`} target="_blank" rel="noopener noreferrer" aria-label={t("common.handy.window")} title={t("common.handy.window")} onClick={() => setOpen(false)} data-testid={TID.shell.handyWindow}>
              <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                <path d="M10 3h5v5M15 3 8.5 9.5M13 11v3.5a.5.5 0 0 1-.5.5h-9a.5.5 0 0 1-.5-.5v-9a.5.5 0 0 1 .5-.5H7" />
              </svg>
            </a>
            <button type="button" aria-label={t("common.handy.hide")} title={t("common.handy.hide")} onClick={hide}>
              <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 9h9M9 5.5 12.5 9 9 12.5M15.5 3.5v11" />
              </svg>
            </button>
            <button type="button" aria-label={t("common.handy.close")} title={t("common.handy.close")} onClick={() => setOpen(false)} data-testid={TID.shell.handyClose}>
              <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
                <path d="M4.5 4.5l9 9M13.5 4.5l-9 9" />
              </svg>
            </button>
          </div>
          {heard === "silent" ? <p className="ah-handy__silent">{t("common.handy.silent")}</p> : null}
          <iframe
            ref={frame}
            className="ah-handy__frame"
            hidden={heard === "silent"}
            title={t("common.handy.title")}
            src={`${origin}/embed`}
            referrerPolicy="no-referrer"
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"
          />
        </div>
      ) : null}
    </>
  );
}
