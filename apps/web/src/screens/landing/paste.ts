/**
 * What was pasted into the landing's "Open a link" box: an address, a bare link,
 * a QR code's digits, or a message that carries one address. Pure and offline (paste.test.ts); the screen keeps the result in tab
 * memory (store/memory.ts) and goes to the Hand view, which judges the link itself and fails
 * closed. Nothing here decodes the link or writes it anywhere.
 *
 * An address made for another site is opened here, under this site's own origin: the part
 * before `#` is rebuilt from the Hand's path and its `d` alone, so the router shows it and the
 * Hand view reads exactly what the address carried. The other host is kept only to be named in
 * the sentence the screen shows first.
 */

export type Paste =
  | { kind: "empty" }
  /** Not an aHand address or link: nothing is kept. */
  | { kind: "bad" }
  /** A bare link (base64url or digits): opened on "/h/", the Hand view of a bare link. */
  | { kind: "link"; fragment: string }
  /** An address with its link; `before` is rebuilt on this site, `to` is where the router goes. */
  | { kind: "address"; before: string; fragment: string; to: string; host: string; foreign: boolean }
  /** A numbered or described address with no link, the Hand's public view; or an open short link, which needs none. */
  | { kind: "public"; to: string; host: string; foreign: boolean };

/** A link written alone: base64url, or the decimal digits a QR code carries. */
const BARE = /^[A-Za-z0-9_-]+$/;
/**
 * The Hand's part of a path, at its end: its number, after the chain when that is not the site's
 * and after the Core when that is not the canonical one (packages/sdk address.ts).
 */
const HAND_PATH = /\/(?:[0-9]+\/)?(?:0x[0-9a-fA-F]{40}\/)?[0-9]+$/;
/** A short link's path, its last segment: an open key (12 characters of base64url) or a card key (16), never digits only. */
const OPEN_KEY_PATH = /\/(?![0-9]+$)(?:[A-Za-z0-9_-]{12}|[A-Za-z0-9_-]{16})$/;
/** An open short link's path: its open key, 12 characters of base64url, with nothing after `#`. */
const OPEN_SHORT_PATH = /^\/(?![0-9]+$)[A-Za-z0-9_-]{12}$/;
/** A bracket or a quote a sentence opens right before an address. */
const LEADING = /^[(\[«"'“‘]+/u;
/** Punctuation a sentence puts right after an address. */
export const TRAILING = /[.,;:!?)\]»"'”’]+$/u;
/** An address as messengers show it, without its scheme: a host with a dot, then a slash. */
const SCHEMELESS = /^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::[0-9]+)?\//i;

/** What stands where a link's key was cut out of words (cutKeys). */
export const KEY_REMOVED = "[key removed]";
/**
 * The least a link takes written alone: its version byte and a 16-byte seed are 17 bytes, 23
 * characters of base64url, and more as digits. Shorter words are words.
 */
const KEY_LEAST = 22;
/** An account or a hash written as hex: public, never a link. */
const HEX = /^0x[0-9a-f]+$/i;
/** Key backup line marker (packages/sdk keys.ts) and the 32-byte secret hex token on that line. */
const KEY_FILE_TAG = "aHand-key/1";
const KEY_FILE_SECRET = /^0x[0-9a-f]{64}$/i;

/** Whether a word written alone could be a link: what readPaste opens as a bare link, at a link's length. */
function bareKey(word: string): boolean {
  return BARE.test(word) && word.length >= KEY_LEAST && !HEX.test(word);
}

/**
 * Characters a message app or a hand may leave inside a word that nobody sees: format characters
 * (U+200B, U+2060, U+00AD, U+FEFF…) and the rest of Unicode's default ignorables (U+034F, the
 * variation selectors, the Hangul fillers).
 */
export const INVISIBLE = /[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu;
/** `#` escaped once (`%23`) or again and again (`%2523`, `%252523`), as share addresses nest. */
const ESCAPED_MARK = /%(?:25)*23/gi;
/** The first word of what a cut leaves: KEY_REMOVED has a space in it. */
const KEY_REMOVED_HEAD = KEY_REMOVED.split(" ")[0]!;
/** A line break: a link that runs into one may go on at the start of the next line. */
const LINE_BREAK = /[\n\r\u0085\u2028\u2029]/;
/** Space between words, but not U+FEFF: that one is invisible, read as part of the word. U+0085 breaks a line. */
const SPACE = /((?:[^\S\uFEFF]|\u0085)+)/;
/** An address inside a word, after a bracket or a label (`[link](https://…`, `link:ahand.in/…`). */
const ADDRESS_IN = /https?:\/\/|(?:^|[^a-z0-9.-])[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::[0-9]+)?\//i;

/**
 * Words with every link's key cut out, for words that leave this device (Handy's questions and
 * notes). A key is found as readPaste finds one: after `#` in an address, with or without its
 * scheme, in any case, and as `%23` (or `%2523`, escaped again) when a message app escaped it;
 * after a lone `#`; or written alone, as base64url or digits at a link's length. Characters nobody
 * sees (\p{Cf} and the other default ignorables) do not hide a key: a word is read without them,
 * in NFKC. After an address's `#` (also one inside a word, after a bracket) the key is all up to a
 * message app's `&`, whatever stands in it. A key that runs to the end of a
 * line goes on at the start of the next one when a message wraps it, so that word is cut too,
 * whatever its length (a short word right under a key is cut with it). Hex (an account, a hash)
 * stays. Running it twice changes nothing.
 */
/** Line break splitter preserving delimiters so `cutKeys` knows each line's context. */
const LINE_SPLIT = /([\n\r\u0085\u2028\u2029]+)/;

export function cutKeys(text: string): string {
  // A key was cut that ran to the end of its word, and a line break has come since.
  let open = false;
  let broken = false;
  return text
    .split(LINE_SPLIT)
    .map((line, lineIndex) => {
      if (lineIndex % 2 === 1) {
        if (open) broken = true;
        return line;
      }
      const isKeyFileLine = line.normalize("NFKC").replace(INVISIBLE, "").includes(KEY_FILE_TAG);
      return line
        .split(SPACE)
        .map((part, index) => {
          // split with a group puts the space between words at odd places.
          if (index % 2 === 1) {
            if (LINE_BREAK.test(part)) broken = true;
            return part;
          }
          // NFKC reads a full-width `＃` or key as the plain one.
          const word = part.normalize("NFKC").replace(INVISIBLE, "").replace(ESCAPED_MARK, "#");
          // Nothing seen (an empty word, or invisible characters alone) neither ends nor opens a key.
          if (word === "") return part;
          const wrapped = open && broken;
          open = false;
          broken = false;
          const lead = LEADING.exec(word)?.[0] ?? "";
          const trail = TRAILING.exec(word.slice(lead.length))?.[0] ?? "";
          const core = word.slice(lead.length, word.length - trail.length);
          const mark = core.indexOf("#");
          if (mark >= 0) {
            const before = core.slice(0, mark);
            const after = core.slice(mark + 1);
            // A lone `#` is held to a link's length, so a hashtag stays a hashtag.
            const address = ADDRESS_IN.test(before) || before.endsWith("/");
            // What an earlier cut left stays: cutting twice changes nothing.
            if (after.startsWith(KEY_REMOVED_HEAD)) return part;
            // After an address's `#` the key runs to the end of the word, or to where a message app's
            // own parameters go on (`&text=` in a share address): whatever else stands inside it (an
            // escaped character, a second `#`, a quote) does not end it. After a lone `#` it is base64url.
            const key = (address ? /^[^&]+/ : /^[A-Za-z0-9_-]+/).exec(after)?.[0] ?? "";
            if (key !== "" && (address || key.length >= KEY_LEAST)) {
              open = key.length === after.length && trail === "";
              return `${lead}${before}#${KEY_REMOVED}${after.slice(key.length)}${trail}`;
            }
            // An address that ends at its `#`: the key, if any, is on the next line.
            if (address && after === "" && trail === "") open = true;
            return part;
          }
          if (isKeyFileLine && KEY_FILE_SECRET.test(core)) {
            return `${lead}${KEY_REMOVED}${trail}`;
          }
          if (bareKey(core)) {
            open = trail === "";
            return `${lead}${KEY_REMOVED}${trail}`;
          }
          // The line goes on with the key's tail, up to where a message app's own parameters go on.
          // What an earlier cut left is no tail, so cutting twice changes nothing.
          const tail = wrapped && !word.includes(KEY_REMOVED_HEAD) ? (/^[A-Za-z0-9_-]+/.exec(core)?.[0] ?? "") : "";
          if (tail !== "") {
            open = tail.length === core.length && trail === "";
            return `${lead}${KEY_REMOVED}${core.slice(tail.length)}${trail}`;
          }
          return part;
        })
        .join("");
    })
    .join("");
}

/**
 * `pathHere` gives the path here of a path written at another origin (src/elsewhere.ts
 * `pathFromThere`): the other site names its Hand by a number alone, so its chain is put in, and it
 * is never read as this site's Hand of the same number. It is given the link too (empty when there
 * is none), which names its own network. This file imports nothing: Handy's server is built with a
 * copy of it.
 */
export function readPaste(text: string, here: string, pathHere: (origin: string, path: string, fragment: string) => string = (_origin, path) => path): Paste {
  let value = text.trim();
  if (value === "") return { kind: "empty" };
  // A whole message was pasted, a friend's words with the address in them: the address is taken
  // out of it. With no address in the words, or with two, there is nothing to choose and nothing opens.
  if (/\s/.test(value)) {
    const found = value
      .split(/\s+/)
      .map((part) => part.replace(LEADING, ""))
      .filter((part) => /^https?:\/\//i.test(part) || SCHEMELESS.test(part));
    if (found.length !== 1) return { kind: "bad" };
    value = found[0]!;
  }
  // What a sentence leaves behind an address: a full stop, a comma, a bracket or a quote. None of
  // them can end a link, a path or a `d`.
  value = value.replace(LEADING, "").replace(TRAILING, "");
  if (value.startsWith("#")) value = value.slice(1);
  if (BARE.test(value)) return { kind: "link", fragment: value };
  if (SCHEMELESS.test(value)) value = `https://${value}`;
  if (!/^https?:\/\//i.test(value)) return { kind: "bad" };

  const mark = value.indexOf("#");
  const before = mark < 0 ? value : value.slice(0, mark);
  const fragment = mark < 0 ? "" : value.slice(mark + 1);
  let url: URL;
  let site: URL;
  try {
    url = new URL(before);
    site = new URL(here);
  } catch {
    return { kind: "bad" };
  }

  const numbered = HAND_PATH.exec(url.pathname)?.[0];
  const path = numbered ?? OPEN_KEY_PATH.exec(url.pathname)?.[0] ?? (url.pathname.endsWith("/h/") ? "/h/" : undefined);
  if (!path) return { kind: "bad" };
  // Only `d` is the Hand's; any other parameter is someone else's and stays behind. `d` is kept as written.
  const data = url.search.slice(1).split("&").filter((part) => part.startsWith("d="));
  const to = pathHere(url.origin, path, fragment) + (data.length ? `?${data.join("&")}` : "");
  const host = url.host;
  const foreign = url.origin !== site.origin;

  if (fragment === "") return numbered || OPEN_SHORT_PATH.test(to) ? { kind: "public", to, host, foreign } : { kind: "bad" };
  if (!BARE.test(fragment)) return { kind: "bad" };
  return { kind: "address", before: `${site.origin}${to}`, fragment, to, host, foreign };
}
