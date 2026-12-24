import "./handy.css";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { config } from "../config";
import { t } from "../i18n";
import { cutKeys } from "../screens/landing/paste";
import { deviceClock } from "../store/db";
import { TID } from "../testids";
import { Chat, ChatBox, type ChatLine } from "../ui/Chat";
import { readAnswer } from "./handy-answer";
import { screenOf, startersFor } from "./handy-starters";
import { useLens } from "./lens";
import { LensGlyph } from "./LensToggle";

/**
 * A conversation with Handy, the reference agent, drawn with the app's own chat: the person's
 * questions on the right, Handy's answers on the left. Handy answers in two layers, as the app has:
 * calm words by default, and under the lens the exact facts beneath them, marked with the lens. It
 * picks the lens itself when a question is technical, and always when the app's lens is on.
 *
 * Handy is asked at this site's /api/handy/ask and /api/handy/rate (passed on to Handy's own server), with the kind of
 * screen (never its address), whether the lens is on, a random id for this conversation, and the questions so far: no
 * address, account or device. A link's `#` part (a Hand's key) is cut out before anything is sent.
 * The answer arrives in bursts and is let out at an even pace, faster when much is waiting; with
 * reduced motion it shows as it comes.
 */

interface Line {
  id: string;
  mine: boolean;
  /** The question, or the answer as it arrives, first line and all (handy-answer.ts reads it). */
  raw: string;
  /** How much of an answer is shown so far. */
  shown: number;
  done: boolean;
  failed?: boolean;
  rated?: "helped" | "not" | "asking";
  /** When it was written, in seconds by this device's clock: a question when sent, an answer when it is whole. */
  at?: number;
}

/** Now by this device's clock, in seconds: the times a conversation with Handy shows, as any messenger's. */
const now = () => Math.floor(deviceClock() / 1000);



/** How long Handy may be silent, before its first word or between two, before it counts as not answering. */
const QUIET_MS = 90_000;

/**
 * Marks which edges of the conversation have messages hidden past them, so that edge fades into
 * the card as a clipped section of the app does (design/sections.css), never cut hard.
 */
function clipped(box: HTMLElement): void {
  const above = box.scrollTop > 1;
  const below = box.scrollHeight - box.scrollTop - box.clientHeight > 1;
  if (above) box.dataset.above = "";
  else delete box.dataset.above;
  if (below) box.dataset.below = "";
  else delete box.dataset.below;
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

export function HandyChat({ page, onBusy, testId = TID.shell.handyChat }: { page: string; onBusy?: (busy: boolean) => void; testId?: string }) {
  const lens = useLens();
  const still = useStill();
  const session = useMemo(() => crypto.randomUUID(), []);
  const [lines, setLines] = useState<Line[]>([]);
  // Handy's greeting is written when the chat opens.
  const [opened] = useState(now);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [missing, setMissing] = useState("");
  const scroller = useRef<HTMLDivElement>(null);
  // Handy is told the kind of screen only ("hand", "raise"), never its address: an address can
  // name a hand or a private list, and a question must not tie the asker to either.
  const screen = screenOf(page);
  const starters = startersFor(screen, lens);

  useEffect(() => onBusy?.(busy), [busy, onBusy]);

  // Let an answer out at an even pace: about 60 characters a second, catching up within a second
  // and a half when much is waiting.
  const typing = lines.some((line) => !line.mine && line.shown < line.raw.length);
  // A tab out of sight draws no frames: there the answer is shown whole, as with reduced motion.
  const hidden = useSyncExternalStore(
    (on) => {
      document.addEventListener("visibilitychange", on);
      return () => document.removeEventListener("visibilitychange", on);
    },
    () => document.visibilityState === "hidden",
    () => false,
  );
  const instant = still || hidden;
  useEffect(() => {
    if (typing && instant) setLines((all) => all.map((line) => (line.mine || line.shown >= line.raw.length ? line : { ...line, shown: line.raw.length })));
  }, [typing, instant, lines]);
  useEffect(() => {
    if (!typing || instant) return;
    let frame = 0;
    let last = 0;
    const step = (now: number) => {
      const dt = last ? Math.min(now - last, 64) : 16;
      last = now;
      setLines((all) => {
        let moved = false;
        const next = all.map((line) => {
          if (line.mine || line.shown >= line.raw.length) return line;
          moved = true;
          const waiting = line.raw.length - line.shown;
          const rate = Math.max(60, waiting / 1.5);
          return { ...line, shown: Math.min(line.raw.length, line.shown + Math.max(1, Math.round((rate * dt) / 1000))) };
        });
        // Nothing new to show (the next burst has not come): the same list, so nothing redraws.
        return moved ? next : all;
      });
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [typing, instant]);

  // Keep the newest words in view while they arrive, unless the reader has scrolled up to read.
  // Whether the reader stays at the foot is read where they left the scroll, not after the words
  // grew: a burst of an answer may be taller than any allowance. A question just sent always goes
  // to the foot, with the line where the answer is being written.
  const atFoot = useRef(true);
  const lastTop = useRef(0);
  useLayoutEffect(() => {
    const box = scroller.current;
    if (!box) return;
    if (atFoot.current) box.scrollTop = box.scrollHeight;
    clipped(box);
  }, [lines]);
  // The column changes height on its own too: a phone's keyboard comes and goes, a note opens under
  // an answer. One that stood at the foot stays there.
  useEffect(() => {
    const box = scroller.current;
    if (!box || typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(() => {
      if (atFoot.current) box.scrollTop = box.scrollHeight;
      clipped(box);
    });
    observer.observe(box);
    if (box.firstElementChild) observer.observe(box.firstElementChild);
    return () => observer.disconnect();
  }, []);

  async function ask(text: string) {
    const question = cutKeys(text.trim());
    if (!question || busy) return;
    const id = crypto.randomUUID();
    const before = lines.filter((line) => !line.failed);
    const messages = [...before.map((line) => ({ role: line.mine ? "user" : "assistant", content: line.raw })), { role: "user", content: question }];
    atFoot.current = true;
    setLines([...lines, { id: `${id}-q`, mine: true, raw: question, shown: question.length, done: true, at: now() }, { id, mine: false, raw: "", shown: 0, done: false }]);
    setValue("");
    setBusy(true);
    const update = (change: (line: Line) => Line) => setLines((all) => all.map((line) => (line.id === id ? change(line) : line)));
    try {
      // A server that goes quiet is given up on: no word for a minute and a half (a free model reads
      // the whole corpus before its first one, 5 to 30 seconds) ends the answer as unavailable.
      const quiet = new AbortController();
      let silence = setTimeout(() => quiet.abort(), QUIET_MS);
      const heard = () => {
        clearTimeout(silence);
        silence = setTimeout(() => quiet.abort(), QUIET_MS);
      };
      // The network this page works on, so that Handy knows real dollars from test ones: the page says
      // it, since an address can be served from either network and a kept page can be an older build.
      const network = config.chain.id;
      const response = await fetch("/api/handy/ask", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ session, page: screen, network, lens, messages }), signal: quiet.signal }).finally(heard);
      if (!response.ok || !response.body) throw new Error(String(response.status));
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let words = "";
      for (;;) {
        const { value: chunk, done } = await reader.read().finally(heard);
        if (done) {
          clearTimeout(silence);
          break;
        }
        const piece = decoder.decode(chunk, { stream: true });
        words += piece;
        update((line) => ({ ...line, raw: line.raw + piece }));
      }
      if (!readAnswer(words).words) throw new Error("an answer without a word");
      update((line) => ({ ...line, done: true, at: now() }));
    } catch {
      update((line) => ({ ...line, raw: `CALM\n${t("common.handy.unavailable")}`, shown: Number.MAX_SAFE_INTEGER, done: true, failed: true, at: now() }));
    } finally {
      setBusy(false);
    }
  }

  function rate(id: string, index: number, rating: "helped" | "not", note?: string) {
    void fetch("/api/handy/rate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ session, turn: index, rating, ...(note ? { note: cutKeys(note).slice(0, 500) } : {}) }) }).catch(() => undefined);
    setLines((all) => all.map((line) => (line.id === id ? { ...line, rated: rating === "not" && note === undefined ? "asking" : rating } : line)));
  }

  const chat: ChatLine[] = lines.map((line, index) => {
    if (line.mine) return { id: line.id, mine: true, text: line.raw, ...(line.at !== undefined ? { at: line.at } : {}) };
    const answer = readAnswer(line.raw.slice(0, line.shown));
    const complete = line.done && line.shown >= line.raw.length;
    const note =
      answer.exact.length || (complete && !line.failed) ? (
        <>
          {answer.exact.length ? (
            <span className="ah-handy-exact" data-testid={TID.shell.handyExact}>
              <span className="ah-handy-exact__mark" title={t("common.handy.exact")}>
                <LensGlyph on size={13} />
                <span className="sr-only">{t("common.handy.exact")}</span>
              </span>
              <span className="ah-handy-exact__lines">
                {answer.exact.map((fact, i) => (
                  <span key={i} className="ah-meta ah-meta--exact">
                    {fact}
                  </span>
                ))}
              </span>
            </span>
          ) : null}
          {complete && !line.failed ? (
            <span className="ah-handy-rate">
              {line.rated === undefined ? (
                <>
                  <button type="button" onClick={() => rate(line.id, index, "helped")} data-testid={TID.shell.handyHelped}>
                    {t("common.handy.helped")}
                  </button>
                  <button type="button" onClick={() => rate(line.id, index, "not")}>
                    {t("common.handy.not")}
                  </button>
                </>
              ) : line.rated === "asking" ? (
                <form
                  className="ah-handy-rate__ask"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (missing.trim()) rate(line.id, index, "not", missing.trim());
                    else setLines((all) => all.map((l) => (l.id === line.id ? { ...l, rated: "not" } : l)));
                    setMissing("");
                  }}
                >
                  <input className="ah-input" autoFocus maxLength={500} value={missing} onChange={(event) => setMissing(event.target.value)} placeholder={t("common.handy.missing")} aria-label={t("common.handy.missing")} />
                </form>
              ) : (
                <span>{t("common.handy.thanks")}</span>
              )}
            </span>
          ) : null}
        </>
      ) : undefined;
    // Until the first words arrive, the messenger's three dots.
    const writing = !answer.words && !complete;
    return { id: line.id, mine: false, text: answer.words, ...(complete && line.at !== undefined ? { at: line.at } : {}), ...(writing ? { writing: true } : {}), ...(note ? { note } : {}) };
  });

  return (
    <div className="ah-handy-chat" data-testid={testId} data-busy={busy}>
      <div ref={scroller} className="ah-handy-chat__scroll" onScroll={(event) => {
          const box = event.currentTarget;
          // Only a move up leaves the foot: the words growing under a scroll the page made is not one.
          const near = box.scrollHeight - box.scrollTop - box.clientHeight < 24;
          atFoot.current = near || (atFoot.current && box.scrollTop >= lastTop.current);
          lastTop.current = box.scrollTop;
          clipped(box);
        }}>
        {/* Handy speaks first; the conversation stands at the field's side, as in a messenger. */}
        <div className="ah-handy-chat__flow">
          <Chat links={false} lines={[{ id: "hello", mine: false, text: t("common.handy.hello"), at: opened }, ...chat]} label={t("common.handy.conversation")} their={t("common.handy.title")} peer="handy" />
          {lines.length === 0 ? (
            <>
              {/* What one might ask here, in one's own voice: faint replies on the asker's side, sent by a press. */}
              <div className="ah-handy-chat__starters">
                {starters.map((key) => (
                  <button key={key} type="button" className="ah-handy-ghost" onClick={() => void ask(t(key))} data-testid={TID.shell.handyStarter}>
                    {t(key)}
                  </button>
                ))}
              </div>
              <p className="ah-label m-0">{t("common.handy.note")}</p>
            </>
          ) : null}
        </div>
      </div>
      <ChatBox value={value} onChange={setValue} onSend={() => void ask(value)} label={t("common.handy.placeholder")} maxLength={2000} busy={busy} />
    </div>
  );
}
