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
  /** A bare link (base64url or digits): opened on "/" as the Hand view. */
  | { kind: "link"; fragment: string }
  /** An address with its link; `before` is rebuilt on this site, `to` is where the router goes. */
  | { kind: "address"; before: string; fragment: string; to: string; host: string; foreign: boolean }
  /** A numbered or described address with no link: the Hand's public view. */
  | { kind: "public"; to: string; host: string; foreign: boolean };

/** A link written alone: base64url, or the decimal digits a QR code carries. */
const BARE = /^[A-Za-z0-9_-]+$/;
/** The Hand's part of a path: /<chain>/<hand> or /<chain>/<core>/<hand>, at its end. */
const HAND_PATH = /\/[0-9]+\/(?:0x[0-9a-fA-F]{40}\/)?[0-9]+$/;
/** A bracket or a quote a sentence opens right before an address. */
const LEADING = /^[(\[«"'“‘]+/u;
/** Punctuation a sentence puts right after an address. */
const TRAILING = /[.,;:!?)\]»"'”’]+$/u;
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

/** Whether a word written alone could be a link: what readPaste opens as a bare link, at a link's length. */
function bareKey(word: string): boolean {
  return BARE.test(word) && word.length >= KEY_LEAST && !HEX.test(word);
}

/**
 * Words with every link's key cut out, for words that leave this device (Handy's questions and
 * notes). A key is found as readPaste finds one: after `#` in an address, with or without its
 * scheme, in any case, and as `%23` when a message app escaped it; after a lone `#`; or written
 * alone, as base64url or digits at a link's length. Hex (an account, a hash) stays. Running it
 * twice changes nothing.
 */
export function cutKeys(text: string): string {
  return text
    .split(/(\s+)/)
    .map((part) => {
      if (part === "" || /^\s+$/.test(part)) return part;
      const word = part.replace(/%23/gi, "#");
      const lead = LEADING.exec(word)?.[0] ?? "";
      const trail = TRAILING.exec(word.slice(lead.length))?.[0] ?? "";
      const core = word.slice(lead.length, word.length - trail.length);
      const mark = core.indexOf("#");
      if (mark >= 0) {
        const before = core.slice(0, mark);
        const after = core.slice(mark + 1);
        // A lone `#` is held to a link's length, so a hashtag stays a hashtag.
        const address = /^https?:\/\//i.test(before) || SCHEMELESS.test(before) || before.endsWith("/");
        // After `#` the key runs to the end of the word, or to where a message app's own
        // parameters go on (`&text=` in a share address).
        const key = /^[A-Za-z0-9_-]+/.exec(after)?.[0] ?? "";
        if (key !== "" && (address || key.length >= KEY_LEAST)) return `${lead}${before}#${KEY_REMOVED}${after.slice(key.length)}${trail}`;
        return part;
      }
      return bareKey(core) ? `${lead}${KEY_REMOVED}${trail}` : part;
    })
    .join("");
}

export function readPaste(text: string, here: string): Paste {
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
  const path = numbered ?? (url.pathname.endsWith("/") ? "/" : undefined);
  if (!path) return { kind: "bad" };
  // Only `d` is the Hand's; any other parameter is someone else's and stays behind. `d` is kept as written.
  const data = url.search.slice(1).split("&").filter((part) => part.startsWith("d="));
  const to = path + (data.length ? `?${data.join("&")}` : "");
  const host = url.host;
  const foreign = url.origin !== site.origin;

  if (fragment === "") return numbered ? { kind: "public", to, host, foreign } : { kind: "bad" };
  if (!BARE.test(fragment)) return { kind: "bad" };
  return { kind: "address", before: `${site.origin}${to}`, fragment, to, host, foreign };
}
