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
 * while the browser can be asked, then one line of how it stands. Nothing where the site tells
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
  if (shown === "off" || shown === "asking") {
    const ask = async () => {
      setShown("asking");
      const came = await askPush().catch(() => "none" as const);
      // Dismissed, it may be asked again; a browser or a server that could not, says so.
      setShown(came === "dismissed" ? "off" : came === "none" ? "blocked" : came);
    };
    return (
      <div data-testid={TID.shell.push} data-state={shown}>
        <Row label={t("common.push.ask")} disabled={shown === "asking"} onPress={() => void ask()} />
      </div>
    );
  }
  const line = shown === "on" ? "common.push.on" : shown === "denied" ? "common.push.denied" : shown === "iphone" ? "common.push.iphone" : brave() ? "common.push.brave" : "common.push.blocked";
  return (
    <p className="ah-label ah-label--dim m-0" data-testid={TID.shell.push} data-state={shown}>
      {t(line)}
    </p>
  );
}
