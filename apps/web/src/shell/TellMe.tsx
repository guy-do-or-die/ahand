import { useEffect, useSyncExternalStore } from "react";

import { t } from "../i18n";
import { askPush, pushNow, stopPush, type PushState } from "../notify";
import { TID } from "../testids";
import { QuietButton } from "../ui";
import { GlyphSwitch } from "./GlyphSwitch";

/** Where this browser stands: what it says, or what came of a press (`asking` while one is under way, `stuck` when it would not turn off). */
type Shown = PushState | "asking" | "blocked" | "stuck";

/** Brave, which turns its push service off until the person turns Google's on. */
const brave = () => typeof navigator !== "undefined" && "brave" in navigator;

// One state for the page: a press in the person sheet changes the row on the screen under it at once.
let shown: Shown | undefined;
/** Bumped by each press: a read of the browser begun before it is not shown over what the press brings. */
let presses = 0;
const heard = new Set<() => void>();
function show(next: Shown): void {
  shown = next;
  for (const one of heard) one();
}
function hear(one: () => void): () => void {
  heard.add(one);
  return () => heard.delete(one);
}

/** This browser's state with Web Push from this site, read anew each time a control that asks stands up. */
function usePush(): Shown | undefined {
  const now = useSyncExternalStore(hear, () => shown, () => undefined);
  useEffect(() => {
    if (shown === "asking") return;
    const at = presses;
    const fresh = (next: Shown) => at === presses && show(next);
    pushNow().then(fresh, () => fresh("none"));
  }, []);
  return now;
}

/** On a press: asks the browser (notify.ts `askPush`). Dismissed, it may be asked again; a browser or a server that could not, says so. */
async function ask(): Promise<void> {
  presses++;
  show("asking");
  const came = await askPush().catch(() => "none" as const);
  show(came === "dismissed" ? "off" : came === "none" ? "blocked" : came);
}

/** On a press: this browser stops being told (notify.ts `stopPush`). A subscription that would not end stays on, and says so. */
async function stop(): Promise<void> {
  presses++;
  show("asking");
  const ended = await stopPush().catch(() => false);
  const now = await pushNow().catch(() => "off" as const);
  show(!ended && now === "on" ? "stuck" : now);
}

/** The one line a state needs: why it cannot be on here, or what to do about it. None while it can simply be pressed. */
function lineOf(state: Shown): string | undefined {
  if (state === "denied") return t("common.push.denied");
  if (state === "iphone") return t("common.push.iphone");
  if (state === "blocked") return t(brave() ? "common.push.brave" : "common.push.blocked");
  if (state === "stuck") return t("common.push.stuck");
  return undefined;
}

/**
 * Asking to be told outside the app by Web Push, where a raiser waits for an answer (the raised
 * screen, their open Hand's page): one quiet row while this browser can be asked and is not told
 * yet, and nothing once it is. Where it could not subscribe, the row stays with the one line of why,
 * to be pressed again. The state of it all, and the way to turn it off, is the person sheet's
 * (`Notifications`, under Settings). Nothing where the site tells nobody, the browser has no Web
 * Push or the page is in a Farcaster client, which tells by its own.
 */
export function TellMe() {
  const state = usePush();
  if (state !== "off" && state !== "asking" && state !== "blocked") return null;
  const line = lineOf(state);
  return (
    <div className="flex flex-col gap-1" data-testid={TID.shell.push} data-state={state}>
      {/* An act done at once, a quiet word as the screen's other acts. */}
      <QuietButton variant="text" className="self-start" disabled={state === "asking"} onClick={() => void ask()}>
        {t("common.push.ask")}
      </QuietButton>
      {line ? <p className="ah-label ah-label--dim m-0">{line}</p> : null}
    </div>
  );
}

/**
 * Whether this browser tells the person, a row of the person sheet's Settings with a bell for its
 * switch, filled while it is on, as Sync's and Unlocks' are. On asks the browser, off ends the
 * subscription and takes it out of the watches. It stands where `TellMe` would: notifications
 * belong to the browser, not to a Hand. One line under it only where it cannot be on, or could not
 * turn on or off: blocked in the browser's settings, an iPhone's tab, Brave's push service off, a
 * browser that could not subscribe, or one whose subscription would not end (it stays on).
 */
export function Notifications() {
  const state = usePush();
  if (state === undefined || state === "none") return null;
  const on = state === "on" || state === "stuck";
  // Nothing a press could change: the browser's settings, or an iPhone's tab.
  const fixed = state === "denied" || state === "iphone";
  const line = lineOf(state);
  return (
    <div data-testid={TID.shell.personPush} data-state={state}>
      <div className="ah-person__row">
        <span id="person-push">{t("common.person.settings.push")}</span>
        <GlyphSwitch on={on} labelledBy="person-push" describedBy={line ? "person-push-why" : undefined} disabled={state === "asking" || fixed} testId={TID.shell.personPushChoice} onToggle={() => void (on ? stop() : ask())}>
          <BellGlyph on={on} />
        </GlyphSwitch>
      </div>
      {line ? (
        <p id="person-push-why" className="ah-label ah-label--dim m-0">
          {line}
        </p>
      ) : null}
    </div>
  );
}

/** A bell, in the hand of Sync's and Unlocks' glyphs: filled while this browser tells, so on and off differ by shape. */
function BellGlyph({ on }: { on: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3.8 14.6h12.4l-1.4-1.9V8.4a4.8 4.8 0 0 0-9.6 0v4.3z" fill={on ? "currentColor" : "none"} />
      <path d="M8.2 17.4a2 2 0 0 0 3.6 0" />
    </svg>
  );
}
