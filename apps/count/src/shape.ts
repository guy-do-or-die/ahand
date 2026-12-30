/**
 * What the app may say to the count server, whole (docs/count.md): the closed lists, and the one
 * check both sides run. The app sends nothing that does not pass it, the server counts nothing that
 * does not. Every word of an event comes from a list here, but for the build and the place of a
 * crash, which are patterns the server also holds to its own build. So an event has no field in
 * which a link, a Hand, an address or anything a person typed could stand.
 *
 * This module imports nothing: the app's page carries it.
 */

/** Where one event is sent, and the one text a person sends by hand from the crash screen. */
export const COUNT_PATH = "/api/count";
export const DETAILS_PATH = "/api/count/details";

/** The screens by the names of the app's route table (apps/web/src/routes.ts), never an address. */
export const SCREENS = ["landing", "hand", "proof", "shake", "give", "raise", "my", "thank", "down", "tip", "waiting", "care", "print", "check", "core", "paper", "without-us", "hands", "handy", "person", "not-found"] as const;
export type Screen = (typeof SCREENS)[number];

/** Why an action was not sent, or was lost: the app's own reasons (apps/web/src/wallet/send.ts `SendResult`). */
export const SEND_FAILURES = ["refused", "failed-check", "rejected", "cannot-send", "reverted", "unknown", "dropped", "wrong-network", "short-gas", "short-eth", "not-free", "offline", "error", "needs-wallet"] as const;
export type SendFailure = (typeof SEND_FAILURES)[number];

/** The kind of a login, never the account. `social`: Google, Apple or X, one word for the three. */
export const LOGINS = ["email", "social", "passkey", "farcaster", "wallet"] as const;
export type Login = (typeof LOGINS)[number];

/** The class of an error: one the language or the browser defines; any other is "other". */
export const ERROR_CLASSES = ["Error", "TypeError", "RangeError", "ReferenceError", "SyntaxError", "URIError", "EvalError", "AggregateError", "DOMException", "other"] as const;
export type ErrorClass = (typeof ERROR_CLASSES)[number];

/** Three buckets, by the limits web.dev names for each figure (apps/web/src/count-speed.ts). */
export const SPEEDS = ["good", "fair", "poor"] as const;
export type Speed = (typeof SPEEDS)[number];

/** Every name an event may have, and the details it must have one of; an empty list is none. */
export const EVENTS = {
  /** A screen was opened. */
  seen: [],
  /** A Hand was read from Core and its card drawn on its own screen. */
  "hand-opened": [],
  /** The first word of a Hand was typed. */
  "raise-begun": [],
  raised: [],
  /** The first word of an answer was typed. */
  "answer-begun": [],
  /** An answer was signed, and goes to the relays or stands as a link to pass on. */
  "answer-sent": [],
  /** Enough relays hold the answer, within a minute. */
  "answer-delivered": [],
  /** A minute passed and they do not. */
  "answer-late": [],
  /** A Shake was signed and its link made. */
  passed: [],
  /** "Thank" was pressed. */
  "thank-begun": [],
  thanked: [],
  /** Money left for an address of the person's: "Take out", or what waited in Core. */
  "taken-out": [],
  "logged-in": LOGINS,
  /** An action did not go, or was lost on its way. */
  "not-sent": SEND_FAILURES,
  crash: ERROR_CLASSES,
  lcp: SPEEDS,
  inp: SPEEDS,
  cls: SPEEDS,
} as const satisfies Record<string, readonly string[]>;
export type EventName = keyof typeof EVENTS;

/** A build: the first twelve characters of its commit. */
export const BUILD = /^[0-9a-f]{12}$/;
/** A place in the build's own code: a script of /assets, its line and column. */
export const PLACE = /^assets\/[A-Za-z0-9_.-]{1,80}\.js:[1-9][0-9]{0,6}:[1-9][0-9]{0,6}$/;

export interface CountEvent {
  name: EventName;
  screen: Screen;
  build: string;
  detail?: string;
  /** Of a crash only: the first place of its stack inside the build. */
  place?: string;
}

const among = (list: readonly string[], value: unknown): value is string => typeof value === "string" && list.includes(value);

/** An event as the lists allow it, or undefined: an unknown word, a missing or an extra field, anything at all beside it. */
export function readEvent(value: unknown): CountEvent | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const { name, screen, build, detail, place, ...more } = value as Record<string, unknown>;
  if (Object.keys(more).length > 0) return undefined;
  if (!among(Object.keys(EVENTS), name) || !among(SCREENS, screen) || typeof build !== "string" || !BUILD.test(build)) return undefined;
  const details: readonly string[] = EVENTS[name as EventName];
  if (details.length > 0 ? !among(details, detail) : detail !== undefined) return undefined;
  if (place !== undefined && (name !== "crash" || typeof place !== "string" || !PLACE.test(place))) return undefined;
  return {
    name: name as EventName,
    screen: screen as Screen,
    build,
    ...(detail === undefined ? {} : { detail: detail as string }),
    ...(place === undefined ? {} : { place }),
  };
}

/* ------------------------------------------------ the details of a crash */

/** The browsers a text may name, with the major version and nothing finer. */
export const BROWSERS = ["Chrome", "Safari", "Firefox", "Edge", "Opera", "Samsung Internet", "Another browser"] as const;
/** At most this many places of the stack, and this many characters of the person's own words. */
export const MAX_PLACES = 10;
export const MAX_WORDS = 500;

export interface Details {
  error: ErrorClass;
  places: readonly string[];
  build: string;
  /** "Chrome 143", or "Another browser". */
  browser: string;
  /** The person's own, optional. */
  words: string;
}

/** Characters that draw nothing or steer a terminal; a line break is not one of them here. */
export const CONTROLS = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/;
const BROWSER = new RegExp(`^(?:${BROWSERS.join("|")})(?: [1-9][0-9]{0,3})?$`);

/** The text that leaves, exactly as the person is shown it: one fact on a line, then their own words. */
export function detailsText({ error, places, build, browser, words }: Details): string {
  return [error, ...places, `build ${build}`, browser, ...(words ? ["", words] : [])].join("\n");
}

/** A text as `detailsText` writes it, or undefined. */
export function readDetails(text: string): Details | undefined {
  const lines = text.split("\n");
  const error = lines.shift();
  if (!among(ERROR_CLASSES, error)) return undefined;
  const places: string[] = [];
  while (lines.length > 0 && PLACE.test(lines[0]!)) places.push(lines.shift()!);
  const build = /^build (.*)$/.exec(lines.shift() ?? "")?.[1] ?? "";
  const browser = lines.shift() ?? "";
  if (places.length > MAX_PLACES || !BUILD.test(build) || !BROWSER.test(browser)) return undefined;
  if (lines.length > 0 && lines.shift() !== "") return undefined;
  const words = lines.join("\n");
  if (CONTROLS.test(words)) return undefined;
  const details: Details = { error: error as ErrorClass, places, build, browser, words };
  return Array.from(words).length <= MAX_WORDS && detailsText(details) === text ? details : undefined;
}
