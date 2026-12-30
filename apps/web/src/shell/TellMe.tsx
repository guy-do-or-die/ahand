import { useEffect, useState } from "react";

import { t } from "../i18n";
import { askPush, pushNow, type PushState } from "../notify";
import { TID } from "../testids";
import { Row } from "../ui";

/** Where the control stands: what the browser says, or what came of asking it. */
type Shown = PushState | "asking" | "blocked";

/** Brave, which turns its push service off until the person turns Google's on. */
const brave = () => typeof navigator !== "undefined" && "brave" in navigator;

/**
 * The one control that asks to be told outside the app by Web Push (notify.ts `askPush`): a quiet row
 * while the browser can be asked, then one line of how it stands. Where the browser could not, the
 * row stays above that line, to be pressed again. Nothing where the site tells
 * nobody, the browser has no Web Push or the page is in a Farcaster client, which tells by its own.
 */
export function TellMe() {
  const [shown, setShown] = useState<Shown | undefined>(undefined);
  useEffect(() => {
    let live = true;
    pushNow().then(
      (state) => live && setShown(state),
      () => live && setShown("none"),
    );
    return () => {
      live = false;
    };
  }, []);
  if (shown === undefined || shown === "none") return null;
  const ask = async () => {
    setShown("asking");
    const came = await askPush().catch(() => "none" as const);
    // Dismissed, it may be asked again; a browser or a server that could not, says so.
    setShown(came === "dismissed" ? "off" : came === "none" ? "blocked" : came);
  };
  const line = shown === "on" ? "common.push.on" : shown === "denied" ? "common.push.denied" : shown === "iphone" ? "common.push.iphone" : shown === "blocked" ? (brave() ? "common.push.brave" : "common.push.blocked") : undefined;
  // A browser that could not may be asked again: its push service may answer in a moment, or a setting was turned on.
  const row = shown === "off" || shown === "asking" || shown === "blocked";
  return (
    <div className="flex flex-col gap-1" data-testid={TID.shell.push} data-state={shown}>
      {row ? <Row label={t("common.push.ask")} disabled={shown === "asking"} onPress={() => void ask()} /> : null}
      {line ? <p className="ah-label ah-label--dim m-0">{t(line)}</p> : null}
    </div>
  );
}
