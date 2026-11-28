import "./handy.css";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent, type PointerEvent } from "react";

import { config } from "../config";
import { currentTheme, subscribeTheme } from "../design/theme";
import { t, useLang } from "../i18n";
import { TID } from "../testids";

/**
 * Handy, the reference agent, on every screen: the system ✌️ upside down, a palm walking on two
 * fingers. It can be carried anywhere on the screen and hidden to a sliver at the edge; a press
 * opens the chat in a corner, which can be made larger or opened in a window of its own.
 *
 * Handy is a server of its own (config.handy.origin), not part of the app, and it hears nothing
 * until it is pressed: the app makes no request to it on its own. The chat is Handy's page in a
 * frame (`/embed`); once that page says it is ready, the app tells it, by message, the screen's path,
 * the language and the theme, and nothing else. A link's `#` (a Hand's key) never leaves the device.
 * When Handy does not answer, the corner says so and the app is the same as without it.
 * Nothing opens by itself: Handy waits to be asked.
 */

const SIZE = 52;

type Spot = { x: number; y: number }; // the figure's top-left corner, in pixels
type Saved = { fx: number; fy: number; hidden: boolean }; // the corner as fractions of the screen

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

export function Handy({ path }: { path: string }) {
  const origin = config.handy?.origin;
  if (!origin) return null;
  return <HandyFigure origin={origin} path={path} />;
}

/** How long the corner waits for Handy's page to say it is ready before saying Handy is not answering. */
const WAIT_MS = 8_000;

function HandyFigure({ origin, path }: { origin: string; path: string }) {
  const lang = useLang();
  const theme = useSyncExternalStore(subscribeTheme, currentTheme, currentTheme);
  const saved = useMemo(readSaved, []);
  const place = (): Spot => (saved && !(saved.fx === 0 && saved.fy === 0) ? clamp({ x: saved.fx * innerWidth, y: saved.fy * innerHeight }) : home());
  const [spot, setSpot] = useState<Spot>(place);
  const [hidden, setHidden] = useState(saved?.hidden ?? false);
  const [open, setOpen] = useState(false);
  const [large, setLarge] = useState(false);
  const [carried, setCarried] = useState(false);
  const grip = useRef<{ dx: number; dy: number; moved: boolean } | null>(null);
  // Carried by the person this visit: from then on a resize only keeps it on the screen.
  const moved = useRef(false);

  useEffect(() => {
    // The screen may have no size yet at the first draw (a tab opened in the background).
    const keep = () => setSpot((s) => (moved.current ? clamp(s) : place()));
    keep();
    addEventListener("resize", keep);
    return () => removeEventListener("resize", keep);
  }, []); // place reads only the saved spot and the screen, which this effect follows

  const frame = useRef<HTMLIFrameElement>(null);
  const [heard, setHeard] = useState<"waiting" | "ready" | "silent">("waiting");
  // The screen's path only: never the query or the `#` of a link.
  const from = path.split(/[?#]/)[0] || "/";

  // Handy's page says "ready" when it loads; the app answers with the screen, language and theme.
  useEffect(() => {
    if (!open) return;
    setHeard("waiting");
    const tell = () => frame.current?.contentWindow?.postMessage({ handy: "context", from, lang, theme }, origin);
    const onMessage = (event: globalThis.MessageEvent) => {
      if (event.origin !== origin || event.source !== frame.current?.contentWindow) return;
      if ((event.data as { handy?: unknown } | null)?.handy !== "ready") return;
      setHeard("ready");
      tell();
    };
    addEventListener("message", onMessage);
    const timer = setTimeout(() => setHeard((h) => (h === "ready" ? h : "silent")), WAIT_MS);
    return () => {
      removeEventListener("message", onMessage);
      clearTimeout(timer);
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
    return (
      <button
        type="button"
        className="ah-handy__tab"
        style={{ top: spot.y + 6 }}
        aria-label={t("common.handy.show")}
        title={t("common.handy.show")}
        data-testid={TID.shell.handyShow}
        onClick={show}
      />
    );
  }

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
          data-carried={carried}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onClick={onClick}
        >
          <span className="ah-handy__body" aria-hidden="true">✌️</span>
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
          ×
        </button>
      </div>
      {open ? (
        <div role="dialog" aria-label={t("common.handy.title")} className="ah-handy__dialog" data-side={side} data-large={large} data-testid={TID.shell.handyDialog}>
          <div className="ah-handy__bar">
            <span className="ah-handy__title">{t("common.handy.title")}</span>
            <button type="button" aria-label={t(large ? "common.handy.smaller" : "common.handy.larger")} title={t(large ? "common.handy.smaller" : "common.handy.larger")} onClick={() => setLarge(!large)} data-testid={TID.shell.handyLarger}>
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                {large ? <path d="M6 2v4H2M10 14v-4h4M6 6 2 2M10 10l4 4" /> : <path d="M10 2h4v4M6 14H2v-4M14 2 9 7M2 14l5-5" />}
              </svg>
            </button>
            <a href={`${origin}/`} target="_blank" rel="noopener noreferrer" aria-label={t("common.handy.window")} title={t("common.handy.window")} onClick={() => setOpen(false)} data-testid={TID.shell.handyWindow}>
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M9 2h5v5M14 2 7.5 8.5M12 9.5V13a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h3.5" />
              </svg>
            </a>
            <button type="button" aria-label={t("common.handy.hide")} title={t("common.handy.hide")} onClick={hide}>
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 8h8M8 5l3 3-3 3M14 3v10" />
              </svg>
            </button>
            <button type="button" aria-label={t("common.handy.close")} title={t("common.handy.close")} onClick={() => setOpen(false)} data-testid={TID.shell.handyClose}>
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                <path d="M4 4l8 8M12 4l-8 8" />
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
