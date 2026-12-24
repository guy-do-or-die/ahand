import { HIDDEN_CHARS } from "./judge";

/**
 * Links in a person's words: a Hand's details, a comment, a message. One reading for all three
 * (ui/Linked.tsx draws it). The words are somebody else's, so a link is made only where the reader
 * is shown exactly where a press leads:
 *
 * - only an address written out with `http://` or `https://` is a link. Anything else (`javascript:`,
 *   `data:`, a bare domain, a mail address) stays the text it was;
 * - a link's text is its address and nothing else. No other words can stand over it, because none
 *   are taken: the address is read out of the plain text;
 * - the host that is shown is the host the browser goes to. Written in other letters, in another
 *   notation of numbers or with a default port, it is shown as the browser resolves it (punycode for
 *   letters that are not ASCII), so a look-alike reads as what it is;
 * - words written straight after an address, with no space, stay words: the address ends at their
 *   first stop or bracket, and one whose host itself runs on into them is no link;
 * - an address with a name or a password before the host (`https://ahand.in@other.example`), with a
 *   backslash, or with an invisible or direction-changing character inside it is no link at all:
 *   each of those shows one place and leads to another;
 * - an address of this very site is said to be its own (`own`), so the page can open it in place. Its
 *   link is the path alone, so one whose path a browser would read as another host
 *   (`https://ahand.in//other.example`) is no link: no page of this site stands there.
 *   A file of this site (`/exit.html`, the whitepaper's PDF) is not one of the app's screens, so its
 *   address is a link like any other site's and the browser opens the file.
 *
 * What stays is what no reading can settle: a site that lies once the reader is there. Logging in
 * and confirming are done on this site alone.
 */
export interface WordsLink {
  /** What is shown: the address as written, with its host as the browser resolves it. */
  text: string;
  /** Where a press leads: the path alone for a screen of this site, the whole address for anything else. */
  href: string;
  /** Whether it is a screen of this site. */
  own: boolean;
}

export type WordsPart = string | WordsLink;

/**
 * One character of an address: no space or quote, and no stop, bracket or quote of another script
 * (`。`, `，`, `」`, `؟`): words written without spaces go on after those, and a browser's own copy
 * of an address carries them escaped. Nor the turn of a Markdown link, `](`.
 */
const CHAR = String.raw`(?!\]\()(?=[\x00-\x7f’]|[^…\p{Terminal_Punctuation}\p{Ps}\p{Pe}\p{Pi}\p{Pf}])[^\s<>"'\x60]`;
/**
 * Something that starts like a web address, as far as its characters go. An apostrophe is one of
 * them only past the host and where the address plainly goes on after it (`/Schindler's_List`):
 * in `/notes's` and `/7'yi` it starts the sentence's own ending.
 */
const CANDIDATE = new RegExp(String.raw`https?:\/\/(?:(?![/?#])${CHAR})+(?:[/?#](?:${CHAR}|'(?=_|[\p{L}\p{N}]+[_%/-]))*)?`, "giu");
/**
 * A host the words run straight on from (`a.exampleです`, `a.example—да`): an ASCII letter followed
 * by one of a script without capitals, or a last label that is ASCII and then something else. Read
 * as a host, those words would be shown as punycode and lost to the reader. Look-alikes, which are
 * of scripts with capitals, are not this: they are shown as punycode.
 */
const RUN_ON = /[a-z0-9](?:\p{Lo}|[^\x00-\x7f\p{Script=Latin}\p{M}][^.]*$)/iu;
/** The longest a host can be (253 characters) with a port after it. */
const MAX_HOST = 260;
/** Closing marks a sentence puts after an address, and Markdown's stars: they are the sentence's, not the address's. */
const TRAILING = /[.,;:!?'’*]/u;
const PAIRS: ReadonlyArray<readonly [string, string]> = [
  ["(", ")"],
  ["[", "]"],
  ["{", "}"],
];
/** Characters nobody sees: controls, formats, and the ones a raiser's words are shown with as tokens. */
const UNSEEN = new RegExp(`[\\p{Cc}\\p{Cf}${Object.keys(HIDDEN_CHARS).join("")}]`, "u");

function count(text: string, char: string): number {
  return text.split(char).length - 1;
}

/**
 * The address without what the sentence put after it. The brackets are counted once: a stranger's
 * message can be tens of thousands of them, and the page stands still while this runs.
 */
function trimmed(candidate: string): string {
  // Closing brackets that close none opened inside: only those are the sentence's.
  const loose = new Map(PAIRS.map(([open, close]) => [close, count(candidate, close) - count(candidate, open)]));
  let end = candidate.length;
  for (; end > 0; end -= 1) {
    const last = candidate[end - 1]!;
    if (TRAILING.test(last)) continue;
    const left = loose.get(last) ?? 0;
    if (left <= 0) break;
    loose.set(last, left - 1);
  }
  return candidate.slice(0, end);
}

function linkOf(written: string, here: string): WordsLink | undefined {
  if (UNSEEN.test(written) || written.includes("\\")) return undefined;
  const scheme = written.slice(0, written.indexOf("//") + 2);
  const after = written.slice(scheme.length);
  const end = after.search(/[/?#]/);
  const host = end < 0 ? after : after.slice(0, end);
  const rest = end < 0 ? "" : after.slice(end);
  // Longer than any host may be: words, and reading them as one would hold the page still.
  if (!host || host.length > MAX_HOST) return undefined;
  // A name before the host is how one address is dressed as another.
  if (host.includes("@") || RUN_ON.test(host)) return undefined;
  let url: URL;
  try {
    url = new URL(written);
  } catch {
    return undefined;
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password) return undefined;
  // A host is a name with a dot in it or a dotted number: one bare word or number is not an address a person meant.
  if (!url.hostname.includes(".")) return undefined;
  const shown = host.toLowerCase() === url.host ? host : url.host;
  const ours = url.origin === here;
  if (ours && url.pathname.startsWith("//")) return undefined;
  // The server gives the app at a path whose last part has no dot, and a file at any other (vercel.json).
  const own = ours && !/\.[^/]*$/.test(url.pathname);
  return { text: `${scheme.toLowerCase()}${shown}${rest}`, href: own ? `${url.pathname}${url.search}${url.hash}` : url.href, own };
}

/**
 * The words as they were, cut where an address stands: text and links in their order. `here`: this
 * site's origin. `goesOn`: the text is a piece of longer words that go on right after it, so an
 * address that runs to its end is only the first part of one, and is no link.
 */
export function linksIn(text: string, here: string, goesOn = false): WordsPart[] {
  const parts: WordsPart[] = [];
  let at = 0;
  for (const found of text.matchAll(CANDIDATE)) {
    if (goesOn && found.index! + found[0].length === text.length) break;
    const written = trimmed(found[0]);
    const link = linkOf(written, here);
    if (!link) continue;
    const start = found.index!;
    if (start > at) parts.push(text.slice(at, start));
    parts.push(link);
    at = start + written.length;
  }
  if (at < text.length) parts.push(text.slice(at));
  return parts;
}
