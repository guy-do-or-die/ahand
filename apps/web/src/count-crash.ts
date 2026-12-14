import { BROWSERS, CONTROLS, ERROR_CLASSES, MAX_PLACES, MAX_WORDS, PLACE, type ErrorClass } from "../../count/src/shape";
import { cutKeys, INVISIBLE } from "./screens/landing/paste";

/**
 * What may be said of an error: its class, from a closed list, and the places of its stack inside
 * this build. Never its message: it can carry a link's text.
 */

export function classOf(error: unknown): ErrorClass {
  if (typeof DOMException !== "undefined" && error instanceof DOMException) return "DOMException";
  const name = error instanceof Error ? error.name : undefined;
  return ERROR_CLASSES.find((known) => known === name) ?? "other";
}

/** One line of a stack: Chromium's "at name (address)" or "at async address", Safari's and Firefox's "name@address". */
const LINE = /^(?:\s*at (?:async |.*\()?|[^@]*@)(https?:\/\/[^\s()]+?)\)?$/;

/** The places of an error's stack in the scripts this site serves from /assets, as "assets/….js:line:column". */
export function placesOf(error: unknown, origin: string): string[] {
  const stack = error instanceof Error && typeof error.stack === "string" ? error.stack : "";
  const places: string[] = [];
  for (const line of stack.split("\n")) {
    const address = LINE.exec(line)?.[1];
    if (!address?.startsWith(`${origin}/`)) continue;
    const place = address.slice(origin.length + 1);
    if (PLACE.test(place)) places.push(place);
  }
  return places.slice(0, MAX_PLACES);
}

/** The browser by its name and major version, from what it says of itself; nothing finer. */
export function browserOf(userAgent: string): string {
  const marks: [(typeof BROWSERS)[number], RegExp][] = [
    ["Edge", /Edg(?:e|A|iOS)?\/(\d+)/],
    ["Opera", /OPR\/(\d+)/],
    ["Samsung Internet", /SamsungBrowser\/(\d+)/],
    ["Firefox", /(?:Firefox|FxiOS)\/(\d+)/],
    ["Chrome", /(?:Chrome|CriOS)\/(\d+)/],
    ["Safari", /Version\/(\d+).*Safari\//],
  ];
  for (const [name, mark] of marks) {
    const major = Number(mark.exec(userAgent)?.[1]);
    if (major > 0 && major < 10_000) return `${name} ${major}`;
  }
  return "Another browser";
}

/**
 * What is left of an address once its key was cut out (cutKeys): with its scheme or without, a Hand's own
 * path with its words, an account or a hash, whole or short (0x71C7…976F), a word with "@" (e-mail, a handle) and an account's name in ".eth".
 */
const ADDRESSES = /(?:\S*(?::\/\/|[?&]d=)|\bd=|(?:[a-z0-9-]*(?:\.[a-z0-9-]+)+|\blocalhost)(?::\d+)?\/)[^\s#]*(?:#\[key removed\])?\S*|0x[0-9a-f]{8,}|0x[0-9a-f]{2,}\.{2,}[0-9a-f]{2,}|\S*@\S*|\S+\.eth\b/gi;

/** A word between spaces: what cutKeys left is one word, and U+FEFF is inside one, for nobody sees it. */
const WORD = /(?:\[key removed\]|[\S\uFEFF])+/g;

/** The marks an address is told by, "&", "/", ":", "=", "?" and "@", escaped once or again and again, as share addresses nest. */
const ESCAPED_MARKS = /%(?:25)*(2[6f]|3[adf]|40)/gi;

/**
 * A word with its addresses cut out, read as cutKeys reads one: in NFKC, where "…" is three dots, without
 * what nobody sees, and with escaped marks as plain ones. A word with no address stays as typed.
 */
function cutAddresses(word: string): string {
  const seen = word.normalize("NFKC").replace(INVISIBLE, "").replace(ESCAPED_MARKS, (_, code: string) => String.fromCharCode(parseInt(code, 16)));
  const cut = seen.replace(ADDRESSES, "…");
  return cut === seen ? word : cut;
}

/** A person's own words as they may leave: no link, no account, no control character, and not too long. */
export function ownWords(text: string): string {
  const plain = cutKeys(text.trim()).replace(WORD, cutAddresses).replace(new RegExp(CONTROLS, "g"), " ");
  return Array.from(plain).slice(0, MAX_WORDS).join("").trim();
}
