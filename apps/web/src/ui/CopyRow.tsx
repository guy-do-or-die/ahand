import { useEffect, useState } from "react";

import { clsx } from "../lib/clsx";
import { castLink, useInMiniApp } from "../miniapp";
import { TID } from "../testids";
import { ActButton } from "./ActButton";
import { useLens } from "./ambient";
import { QuietButton } from "./QuietButton";
import { useWords } from "./words";

export interface CopyRowProps {
  /** What goes to the clipboard, exactly. A link is handed in from memory by the caller. */
  value: string;
  /** What the row shows; by default the value, cut at the row's edge. */
  display?: string;
  /** The dashed row of the mocks ("take this with you"); a solid frame otherwise. */
  dashed?: boolean;
  onCopied?: () => void;
  className?: string;
  /**
   * Whether the value is a link, which gets the full-width "Copy link" and "Share" buttons with
   * the row under them as the text itself. By default, a value that starts with http(s)://.
   */
  link?: boolean;
  /** What "Share" hands to the system's share sheet; by default the value itself. */
  shareText?: string;
  /**
   * Whether the link's terms are public: inside a Farcaster mini app, "Share" opens the public
   * cast composer, so non-public or answer links hide it rather than offering to cast a secret
   * link in public. Default `true`.
   */
  publicShare?: boolean;
}

export function shareMode(isLink: boolean, inMiniApp: boolean, publicShare: boolean, hasWebShare: boolean): "cast" | "web" | "none" {
  if (!isLink) return "none";
  if (inMiniApp) return publicShare ? "cast" : "none";
  return hasWebShare ? "web" : "none";
}

/**
 * A row that copies its value when pressed. The value is never logged and never leaves the
 * page except through the clipboard (or the system's share sheet, when the person presses
 * Share). Where the clipboard is closed, the row says so and the text can be selected by hand.
 *
 * A link is what a done screen is for: it gets a full-width ink "Copy link", "Share"
 * where the browser can share, and under the lens (or once copying failed) the dashed row under
 * them shows the link itself, to read or to select by hand. Any other value (a command, a code) is the row alone, as before.
 *
 * Inside a Farcaster client (src/miniapp.ts) "Share" opens the client's own composer with the link
 * as the cast's card and the share text as its words: passing a Hand on there is a cast.
 */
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

export function CopyRow({ value, display, dashed = true, onCopied, className, link, shareText, publicShare = true }: CopyRowProps) {
  const words = useWords();
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const isLink = link ?? /^https?:\/\//i.test(value);
  const inMiniApp = useInMiniApp();
  const lens = useLens();
  const mode = shareMode(isLink, inMiniApp, publicShare, typeof navigator !== "undefined" && typeof navigator.share === "function");
  const canShare = mode !== "none";
  const castPrimary = mode === "cast";
  const share = () => {
    if (mode === "none") return;
    const text = shareText ?? value;
    // A cast starts with no words of ours: the card carries the hand, and the words are the person's own.
    if (mode === "cast") void castLink("", value);
    else void navigator.share({ text }).catch(() => undefined);
  };

  useEffect(() => {
    if (state !== "copied") return;
    const timer = setTimeout(() => setState("idle"), 1600);
    return () => clearTimeout(timer);
  }, [state]);

  const copy = async () => {
    if (await writeClipboard(value)) {
      setState("copied");
      onCopied?.();
    } else {
      setState("failed");
    }
  };

  const failed =
    state === "failed" ? (
      <p className="ah-label" role="status">
        {words.copy.failed}
      </p>
    ) : null;

  if (!isLink) {
    return (
      <div className="ah-stack" data-testid={TID.kit.copyRow}>
        <button type="button" onClick={copy} className={clsx("ah-linkrow", dashed && "ah-linkrow--dashed", className)} data-testid={TID.kit.copyButton}>
          <span className="ah-linkrow__value ah-exact">{display ?? value}</span>
          <span className="ah-linkrow__action" aria-live="polite">
            {state === "copied" ? words.copy.copied : words.copy.copy}
          </span>
        </button>
        {failed}
      </div>
    );
  }

  // Inside a Farcaster client passing a public link on is a cast: "Share" comes first and is the ink button.
  const copyWords = <span aria-live="polite">{state === "copied" ? words.copy.copied : words.copy.link}</span>;
  const copyButton = castPrimary ? (
    <QuietButton onClick={copy} className="ah-copyrow__share" data-testid={TID.kit.copyButton} data-state={state}>
      {copyWords}
    </QuietButton>
  ) : (
    <ActButton onClick={copy} data-testid={TID.kit.copyButton} data-state={state}>
      {copyWords}
    </ActButton>
  );
  const shareButton = !canShare ? null : castPrimary ? (
    <ActButton data-testid={TID.kit.shareButton} onClick={share}>
      {words.copy.share}
    </ActButton>
  ) : (
    <QuietButton className="ah-copyrow__share" data-testid={TID.kit.shareButton} onClick={share}>
      {words.copy.share}
    </QuietButton>
  );
  return (
    // The link stands in `data-value` too, so a test reads it whether or not the lens shows it as text.
    <div className="ah-stack ah-copyrow" data-testid={TID.kit.copyRow} data-value={value}>
      {castPrimary ? shareButton : copyButton}
      {castPrimary ? copyButton : shareButton}
      {/* The link itself, to read or select by hand: exact data, so the lens's, and in the calm view
          too once copying has failed and selecting it is the way left. */}
      {lens || state === "failed" ? (
        <div className={clsx("ah-linkrow ah-linkrow--field", dashed && "ah-linkrow--dashed", className)}>
          <span className="ah-linkrow__value ah-exact">{display ?? value}</span>
        </div>
      ) : null}
      {failed}
    </div>
  );
}
