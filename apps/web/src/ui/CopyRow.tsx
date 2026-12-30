import { useEffect, useState } from "react";

import { clsx } from "../lib/clsx";
import { castLink, openMessages, useClientSends, type ClientSends } from "../miniapp";
import { TID } from "../testids";
import { ActButton } from "./ActButton";
import { useLens } from "./ambient";
import { QuietButton } from "./QuietButton";
import { Tick } from "./Tick";
import { useWords } from "./words";

interface CopyRowBase {
  /** What goes to the clipboard, exactly. A link is handed in from memory by the caller. */
  value: string;
  /** What the row shows; by default the value, cut at the row's edge. */
  display?: string;
  /** The dashed row of the mocks ("take this with you"); a solid frame otherwise. */
  dashed?: boolean;
  /**
   * The value as one quiet line with no box and no word: a small glyph beside it says it copies,
   * and turns into a tick once it has. For a value that stands beside something else (an address
   * under its name), where a whole row would outweigh what it stands under.
   */
  compact?: boolean;
  onCopied?: () => void;
  className?: string;
  /**
   * Whether the value is a link, which gets a full-width button and the ways to hand it on, with
   * the row under them as the text itself. By default, a value that starts with http(s)://.
   */
  link?: boolean;
  /** What "Share" (inside a Farcaster client "More…") hands to the system's share sheet; by default the value itself. */
  shareText?: string;
  /**
   * Who may see the link where a Farcaster client can send it (`linkWays`): `first` for a public
   * Hand's, `beside` for an unlisted one's, `never` for a hidden Hand's, for an answer's and for
   * whatever does not say. Outside a client it changes nothing.
   */
  casting?: Casting;
}

/**
 * With `compact`, the glyph that says what is copied: the copy mark by default, or `link`, a chain
 * link standing alone for a link the line does not show (a person's page beside their name). Alone
 * it is named by `label` for a screen reader and a pointer, so it never stands without one, and it
 * turns into a tick once it has copied, as the copy mark does.
 */
export type CopyRowProps = CopyRowBase & ({ glyph: "link"; label: string } | { glyph?: "copy"; label?: never });

export type Casting = "first" | "beside" | "never";

/** How a Hand's link is cast, by who its raiser let see it. */
export function castingOf(mode: "public" | "unlisted" | "hidden"): Casting {
  return mode === "public" ? "first" : mode === "unlisted" ? "beside" : "never";
}

/** One way to hand a link on, named by where the link goes. */
export type LinkWay = "copy" | "share" | "message" | "post" | "more";

/**
 * The ways a link has, the ink button first. Outside a client: "Copy link", and "Share" where the
 * browser has a share sheet. Inside a Farcaster client (`sends`: what it can do) each way says
 * where the link goes: into a message, into a public post, or "More…", the system's share sheet. A
 * public Hand is posted first. An unlisted one is copied first. A hidden Hand's link and an
 * answer's go to neither messages nor a post. A way that cannot work is not among them.
 */
export function linkWays(casting: Casting, sends: ClientSends | undefined, shares: boolean): LinkWay[] {
  if (!sends) return shares ? ["copy", "share"] : ["copy"];
  const open = casting !== "never";
  const all: [LinkWay, boolean][] =
    casting === "first" && sends.post
      ? [["post", true], ["message", sends.message], ["copy", true], ["more", shares]]
      : [["copy", true], ["message", open && sends.message], ["post", open && sends.post], ["more", shares]];
  return all.filter(([, works]) => works).map(([way]) => way);
}

/**
 * Whether the system's share sheet opens from here with this text. A frame its page gives no
 * web-share, as Farcaster's web client's, still has `navigator.share`: `canShare` says no there.
 */
function sharesFromClient(text: string): boolean {
  if (typeof navigator === "undefined" || typeof navigator.share !== "function") return false;
  return typeof navigator.canShare !== "function" || navigator.canShare({ text });
}

/**
 * Puts `text` on the clipboard: the Clipboard API first, then, where it refuses (a page inside
 * another's frame, such as a Farcaster client's, or an app's own browser), the older way of
 * selecting the text in a field the page never shows and asking the browser to copy it. The field
 * is removed at once and focus goes back where it was. True when either way copied.
 */
export async function writeClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // The older way below.
  }
  const before = document.activeElement as HTMLElement | null;
  const field = document.createElement("textarea");
  field.value = text;
  field.setAttribute("readonly", "");
  field.setAttribute("aria-hidden", "true");
  field.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;";
  document.body.appendChild(field);
  try {
    field.select();
    field.setSelectionRange(0, text.length);
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    field.remove();
    before?.focus?.();
  }
}

/**
 * A row that copies its value when pressed. The value is never logged and never leaves the
 * page except through the clipboard, or where the person sends a link by a button that says so.
 * Where the clipboard is closed, the row says so and the text can be selected by hand.
 *
 * A link is what a done screen is for: it gets one full-width ink button and the other ways it has
 * (`linkWays`) under it, and under the lens (or once copying failed) the dashed row under them
 * shows the link itself, to read or to select by hand. Any other value (a command, a code) is the
 * row alone, or, `compact`, one quiet line with a glyph; a link copied by its glyph alone
 * (`glyph="link"`) is that line with no value shown.
 *
 * Inside a Farcaster client (src/miniapp.ts) the other ways are one row of quiet buttons. "Message"
 * copies the link and opens the client's own messages, where the person picks a chat and pastes, as
 * a line under the buttons says: Farcaster has no address for a message to nobody yet. "Post"
 * opens the composer of a public cast with the link as its card and no words of ours. A way that
 * did not open says so.
 */
export function CopyRow({ value, display, dashed = true, compact = false, glyph = "copy", label, onCopied, className, link, shareText, casting = "never" }: CopyRowProps) {
  const words = useWords();
  const [state, setState] = useState<"idle" | "copied" | "failed" | "paste" | "pasteUnopened" | "unopened">("idle");
  // The system's share sheet refused to open from this page: it is not offered again.
  const [refused, setRefused] = useState(false);
  const isLink = link ?? /^https?:\/\//i.test(value);
  const sends = useClientSends();
  const lens = useLens();
  const text = shareText ?? value;

  useEffect(() => {
    if (state !== "copied") return;
    const timer = setTimeout(() => setState("idle"), 1600);
    return () => clearTimeout(timer);
  }, [state]);

  const copy = async (then: "copied" | "paste" = "copied"): Promise<boolean> => {
    const copied = await writeClipboard(value);
    setState(copied ? then : "failed");
    if (copied) onCopied?.();
    return copied;
  };

  const said =
    state === "idle" || state === "copied" ? null : (
      <p className="ah-label" role="status">
        {words.copy[state]}
      </p>
    );

  // A link glyph stands alone for a link: never the full-width button a done screen's link gets.
  const alone = compact && glyph === "link";
  if (compact && (!isLink || alone)) {
    return (
      <div className="ah-stack" data-testid={TID.kit.copyRow}>
        <button
          type="button"
          onClick={() => void copy()}
          className={clsx("ah-copy", alone && "ah-copy--alone", className)}
          data-testid={TID.kit.copyButton}
          data-state={state}
          {...(alone ? { "aria-label": label, title: label } : {})}
        >
          {alone ? null : <span className="ah-copy__value ah-exact">{display ?? value}</span>}
          <span className="ah-copy__glyph" aria-hidden="true">
            {state === "copied" ? (
              <Tick alone width={13} height={10} />
            ) : alone ? (
              // A chain link, drawn as the copy mark is: the same stroke at the size it stands at.
              <svg width="16" height="16" viewBox="0 0 16 16" focusable="false" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                <g transform="rotate(-45 8 8)">
                  <path d="M6.6 5H5.2a3 3 0 0 0 0 6h1.4M9.4 5h1.4a3 3 0 0 1 0 6H9.4M5.6 8h4.8" />
                </g>
              </svg>
            ) : (
              <svg width="13" height="13" viewBox="0 0 14 14" focusable="false">
                <rect x="4.6" y="4.6" width="8.4" height="8.4" rx="2" fill="none" stroke="currentColor" strokeWidth="1.4" />
                <path d="M9.4 2.4V2.6A1.6 1.6 0 0 0 7.8 1H2.6A1.6 1.6 0 0 0 1 2.6V7.8A1.6 1.6 0 0 0 2.6 9.4H2.8" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
              </svg>
            )}
          </span>
          <span className="sr-only" aria-live="polite">
            {state === "copied" ? words.copy.copied : alone ? null : words.copy.copy}
          </span>
        </button>
        {said}
        {/* The value the glyph stood for, to select by hand once copying failed. */}
        {alone && state === "failed" ? <span className="ah-meta ah-meta--exact break-all">{display ?? value}</span> : null}
      </div>
    );
  }

  if (!isLink) {
    return (
      <div className="ah-stack" data-testid={TID.kit.copyRow}>
        <button type="button" onClick={() => void copy()} className={clsx("ah-linkrow", dashed && "ah-linkrow--dashed", className)} data-testid={TID.kit.copyButton}>
          <span className="ah-linkrow__value ah-exact">{display ?? value}</span>
          <span className="ah-linkrow__action" aria-live="polite">
            {state === "copied" ? words.copy.copied : words.copy.copy}
          </span>
        </button>
        {said}
      </div>
    );
  }

  const shares = sends ? !refused && sharesFromClient(text) : typeof navigator !== "undefined" && typeof navigator.share === "function";
  const [first, ...rest] = linkWays(casting, sends, shares);
  const does: Record<LinkWay, () => void> = {
    copy: () => void copy(),
    share: () => void navigator.share({ text }).catch(() => undefined),
    message: async () => {
      if ((await copy("paste")) && !(await openMessages())) setState("pasteUnopened");
    },
    // A cast starts with no words of ours: the card carries the hand, and the words are the person's own.
    post: async () => setState((await castLink("", value)) ? "idle" : "unopened"),
    more: () =>
      void navigator.share({ text }).then(
        () => setState("idle"),
        (error: unknown) => {
          // Closed by the person, or pressed again while it stands: no failure.
          const name = (error as { name?: string } | undefined)?.name;
          if (name === "AbortError" || name === "InvalidStateError") return;
          setRefused(true);
          setState("unopened");
        },
      ),
  };
  const testId: Record<LinkWay, string> = { copy: TID.kit.copyButton, share: TID.kit.shareButton, message: TID.kit.messageButton, post: TID.kit.postButton, more: TID.kit.moreButton };
  const says = (way: LinkWay) =>
    way === "copy" ? <span aria-live="polite">{state === "copied" ? words.copy.copied : first === "copy" ? words.copy.link : words.copy.linkShort}</span> : words.copy[way];
  const pressed = (way: LinkWay) => ({ onClick: does[way], "data-testid": testId[way], ...(way === "copy" ? { "data-state": state } : {}) });
  return (
    // The link stands in `data-value` too, so a test reads it whether or not the lens shows it as text.
    <div className="ah-stack ah-copyrow" data-testid={TID.kit.copyRow} data-value={value}>
      <ActButton {...pressed(first!)}>{says(first!)}</ActButton>
      {rest.length > 0 ? (
        <div className="ah-copyrow__ways">
          {rest.map((way) => (
            <QuietButton key={way} compact={sends !== undefined} {...pressed(way)}>
              {says(way)}
            </QuietButton>
          ))}
        </div>
      ) : null}
      {/* The link itself, to read or select by hand: exact data, so the lens's, and in the calm view
          too once copying has failed and selecting it is the way left. */}
      {lens || state === "failed" ? (
        <div className={clsx("ah-linkrow ah-linkrow--field", dashed && "ah-linkrow--dashed", className)}>
          <span className="ah-linkrow__value ah-exact">{display ?? value}</span>
        </div>
      ) : null}
      {said}
    </div>
  );
}
