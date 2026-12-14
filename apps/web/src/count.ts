import { detailsText, EVENTS, readEvent, type CountEvent, type EventName, type Screen } from "../../count/src/shape";
import { browserOf, classOf, ownWords, placesOf } from "./count-crash";
import { watchSpeed } from "./count-speed";

/**
 * Numbers for whoever keeps the site (docs/count.md): which screen was opened, which step was
 * taken, which of the app's own reasons stopped an action, where its code broke, how fast it was.
 * Each is one event of closed lists (apps/count/src/shape.ts) in the body of one POST to this
 * site's own /api/count, and the server adds one to a counter of the day.
 *
 * An event holds nothing of the person, the Hand, the link, an address, an error's message or
 * another event, and nothing is written on the device to count by. It is sent when the page is
 * idle, or as it is put away. Nothing waits for it, nothing is said of it, and one that fails is
 * lost. A server that answers that it counts nothing is sent nothing more until the page is loaded again.
 *
 * Only a build whose configuration says `count` has this: the build marks its page with the
 * commit (vite.shared.ts `buildMark`). The copy people keep and exit.html never have it, and a
 * browser that asks sites not to track (Global Privacy Control, Do Not Track) is not counted.
 */

/** Set by the build from the configuration's `count` (vite.config.ts); false or absent: nothing here runs. */
declare const __AHAND_COUNT__: boolean | undefined;

type Detail<N extends EventName> = (typeof EVENTS)[N] extends readonly [] ? [] : [detail: (typeof EVENTS)[N][number]];

/** What the counter needs from the page: each is the real one in the app, a stand-in in its tests. */
export interface CountPorts {
  /** The build, as the page names it; undefined: nothing is counted. */
  build: string | undefined;
  /** Whether the browser asks not to be tracked. */
  refused: () => boolean;
  /** Sends one event. False when the server answered that it did not count it; a request with no answer is true: that event is lost, the next may not be. */
  post: (body: string) => Promise<boolean>;
  /** Runs `work` once the page has nothing better to do. */
  idle: (work: () => void) => void;
}

export function counter(ports: CountPorts) {
  const waiting: CountEvent[] = [];
  const crashes = new Set<string>();
  let screen: Screen | undefined;
  let over = false;
  let asked = false;

  const on = () => ports.build !== undefined && !over && !ports.refused();

  async function send(event: CountEvent): Promise<void> {
    if (await ports.post(JSON.stringify(event)).catch(() => true)) return;
    over = true;
    waiting.length = 0;
  }

  /** One at a time, each in an idle moment of its own. */
  function later(): void {
    if (asked || waiting.length === 0) return;
    asked = true;
    ports.idle(async () => {
      const event = waiting.shift();
      if (event && on()) await send(event);
      asked = false;
      later();
    });
  }

  function add(name: EventName, detail?: string, place?: string, at = screen): void {
    if (!on()) return;
    const event = readEvent({ name, screen: at, build: ports.build, ...(detail === undefined ? {} : { detail }), ...(place === undefined ? {} : { place }) });
    if (!event) return;
    waiting.push(event);
    later();
  }

  return {
    atScreen(name: string): void {
      if (name === screen) return;
      screen = name as Screen;
      add("seen");
    },
    screen: () => screen,
    tally<N extends EventName>(name: N, ...detail: Detail<N>): void {
      add(name, detail[0]);
    },
    /** A figure of the screen it was measured on, which may be left by now. */
    speed(name: "lcp" | "inp" | "cls", detail: (typeof EVENTS)["lcp"][number], at: Screen | undefined): void {
      add(name, detail, undefined, at);
    },
    /** An error nothing caught: its class and the first place of its stack inside this build. The same one is counted once. */
    crashed(error: unknown, places: readonly string[]): void {
      const [detail, place] = [classOf(error), places[0]];
      const key = `${detail} ${place} ${screen}`;
      if (crashes.has(key)) return;
      crashes.add(key);
      add("crash", detail, place);
    },
    /** The page is being put away: what waits goes now. */
    leaving(): void {
      for (const event of waiting.splice(0)) if (on()) void send(event);
    },
  };
}

/** Whether this build counts at all. Where it does not, the code below is dropped from it. */
const COUNTS: boolean = typeof __AHAND_COUNT__ === "boolean" && __AHAND_COUNT__;

/** The build this page is, as the build wrote it into the page; undefined: nothing is counted. */
const BUILD = COUNTS ? (document.querySelector('meta[name="ahand-build"]')?.getAttribute("content") ?? undefined) : undefined;

/** Global Privacy Control, or Do Not Track as browsers say it. */
export function asksNotToTrack(browser: { globalPrivacyControl?: unknown; doNotTrack?: unknown } = navigator as never): boolean {
  return browser.globalPrivacyControl === true || browser.doNotTrack === "1" || browser.doNotTrack === "yes";
}

/** How long an idle moment is waited for before the event goes anyway, and the pause where the browser names no idle moments. */
const IDLE_MS = 5_000;
const PAUSE_MS = 1_500;

const page = COUNTS
  ? counter({
      build: BUILD,
      refused: asksNotToTrack,
      post: async (body) => {
        const answer = await fetch("/api/count", { method: "POST", headers: { "content-type": "application/json" }, body, credentials: "omit", keepalive: true });
        return answer.ok;
      },
      idle: (work) => {
        if (typeof requestIdleCallback === "function") requestIdleCallback(work, { timeout: IDLE_MS });
        else setTimeout(work, PAUSE_MS);
      },
    })
  : undefined;

/** The person is on this screen now, by the route table's name. */
export function atScreen(name: string): void {
  page?.atScreen(name);
}

/** One step, reason or kind of the closed lists was seen on the screen the person is on. */
export function tally<N extends EventName>(name: N, ...detail: Detail<N>): void {
  page?.tally(name, ...detail);
}

/** An error React caught or could not. */
export function countCrash(error: unknown): void {
  page?.crashed(error, placesOf(error, window.location.origin));
}

/** Whether numbers leave this page: its build counts, and the browser does not ask it not to. */
export function counting(): boolean {
  return BUILD !== undefined && !asksNotToTrack();
}

/** Called once, as the page starts: from here on an error nothing caught is counted, and the page's speed. */
export function startCounting(): void {
  if (!page || !counting()) return;
  // An error with no place in this build is a browser extension's or another site's library: not the app's to count.
  const outside = (error: unknown) => {
    const places = placesOf(error, window.location.origin);
    if (places.length > 0) page.crashed(error, places);
  };
  window.addEventListener("error", (event) => outside(event.error));
  window.addEventListener("unhandledrejection", (event) => outside(event.reason));
  const measured = watchSpeed(page.screen, page.speed);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "hidden") return;
    measured();
    page.leaving();
  });
}

/** The text of a crash a person may send by hand; undefined where no numbers leave either. */
export function detailsOf(error: unknown, words: string): string | undefined {
  if (BUILD === undefined || !counting()) return undefined;
  return detailsText({ error: classOf(error), places: placesOf(error, window.location.origin), build: BUILD, browser: browserOf(navigator.userAgent), words: ownWords(words) });
}

/** Sends that text, at the person's own press. True when the server kept it. */
export async function sendDetails(text: string): Promise<boolean> {
  try {
    return (await fetch("/api/count/details", { method: "POST", headers: { "content-type": "text/plain" }, body: text, credentials: "omit" })).ok;
  } catch {
    return false;
  }
}
