import { useState } from "react";

import { MAX_WORDS } from "../../../count/src/shape";
import { detailsOf, sendDetails } from "../count";
import { t } from "../i18n";
import { TID } from "../testids";
import { QuietButton } from "../ui";

/**
 * "Send the details", on the screen that stopped (docs/count.md). The first press shows the very
 * text that would leave: the error's class, its places in this build, the build, the browser's name
 * and major version, then the person's own words as they type them, with every link cut out. Only
 * the second press sends it, word for word. Nothing is drawn in a build that
 * counts nothing, nor for a browser that asks not to be tracked.
 */
export function CrashDetails({ error }: { error: unknown }) {
  const [words, setWords] = useState("");
  const [state, setState] = useState<"closed" | "open" | "sending" | "sent" | "failed">("closed");
  const text = detailsOf(error, words);
  if (text === undefined) return null;
  if (state === "closed") {
    return (
      <QuietButton compact variant="text" data-testid={TID.shell.crashDetails} onClick={() => setState("open")}>
        {t("common.crash.details")}
      </QuietButton>
    );
  }
  if (state === "sent") {
    return (
      <p className="ah-label m-0" role="status" data-testid={TID.shell.crashSaid} data-value="sent">
        {t("common.crash.details.sent")}
      </p>
    );
  }
  const send = async () => {
    setState("sending");
    setState((await sendDetails(text)) ? "sent" : "failed");
  };
  return (
    <div className="flex flex-col gap-3">
      <label className="flex flex-col gap-1.5">
        <span className="ah-label">{t("common.crash.details.words")}</span>
        <textarea className="ah-input" rows={3} maxLength={MAX_WORDS} value={words} onChange={(event) => setWords(event.target.value)} disabled={state === "sending"} data-testid={TID.shell.crashWords} />
      </label>
      <p className="ah-label m-0" id="crash-text">
        {t("common.crash.details.what")}
      </p>
      <pre aria-labelledby="crash-text" className="ah-meta ah-meta--ink ah-meta--exact m-0 whitespace-pre-wrap break-words" data-testid={TID.shell.crashText}>
        {text}
      </pre>
      <QuietButton compact className="self-start" disabled={state === "sending"} data-testid={TID.shell.crashSend} onClick={() => void send()}>
        {t("common.crash.details.send")}
      </QuietButton>
      {state === "failed" ? (
        <p className="ah-label m-0" role="status" data-testid={TID.shell.crashSaid} data-value="failed">
          {t("common.crash.details.failed")}
        </p>
      ) : null}
    </div>
  );
}
