import { useEffect, useState } from "react";

import { handPath } from "../../chain/paths";
import { config } from "../../config";
import { t } from "../../i18n";
import { navigate } from "../../router";
import { forHand, handKey } from "../../store/db";
import { TID } from "../../testids";
import { ActButton, ErrorBand, QuietButton, useLens } from "../../ui";
import { canRetry, NOT_SHOWN, type Failure } from "./held";

/** The label over an error: the app's own words in the reader's language, Core's names as written. */
function codeText(failure: Failure): string {
  return failure.label ? t(failure.label.id, failure.label.values) : failure.code;
}

/**
 * A link or an address that does not open: the plain reason, and nothing opened behind it. When
 * trying again could change the answer (the network's failures), "Try again" opens it once more;
 * the link is still in this tab's memory. The error's own class name is lens-only.
 *
 * One component for every screen that opens a Hand: the Hand view, and /shake, /give and /print
 * for a Hand the site does not show, which say it in the same words. For such a Hand the lens adds
 * its number and that it stays on the network, and on the device it was raised on, "My hands"
 * leads to its own page there, where all that moves its money still is.
 */
export function Refused({ failure, onRetry }: { failure: Failure; onRetry?: () => void }) {
  const lens = useLens();
  const again = onRetry !== undefined && canRetry(failure);
  const hand = failure.id === NOT_SHOWN ? failure.hand : undefined;
  const mine = useRaisedHere(hand);
  return (
    <div className="mx-auto flex w-full max-w-[620px] flex-col gap-5" data-testid={TID.hand.error} data-value={failure.id} data-code={failure.code}>
      <h1 className="sr-only">{t("hand.title")}</h1>
      <ErrorBand what={t(failure.id, failure.values)} code={codeText(failure)} />
      {lens && hand ? <p className="ah-meta m-0">{t("hand.notShown.lens", { n: hand.handId.toString() })}</p> : null}
      {lens && failure.detail ? <p className="ah-meta ah-meta--exact m-0">{failure.detail}</p> : null}
      {again ? (
        <ActButton data-testid={TID.hand.retry} onClick={onRetry}>
          {t("hand.retry")}
        </ActButton>
      ) : null}
      {mine ? (
        <QuietButton data-testid={TID.hand.notShownMine} onClick={() => navigate(mine)} className="self-start">
          {t("common.word.myHands")}
        </QuietButton>
      ) : null}
      <QuietButton onClick={() => navigate("/")} className="self-start">
        {t("hand.toStart")}
      </QuietButton>
    </div>
  );
}

/**
 * Where the raiser's own page of a Hand is, when it was raised on this device: its page under
 * /my/raised, or the list itself for a Hand on another contract, which has no page of its own
 * there. Undefined for anyone else, and while the device is being asked.
 */
function useRaisedHere(hand: Failure["hand"]): string | undefined {
  const key = hand ? handKey(hand.chainId, hand.core, hand.handId) : undefined;
  const [found, setFound] = useState<{ key: string; to?: string }>();
  useEffect(() => {
    if (!hand || !key) return;
    let live = true;
    const main = config.cores.canonical !== null && hand.core.toLowerCase() === config.cores.canonical.toLowerCase();
    const to = main ? `/my/raised${handPath({ chainId: hand.chainId, handId: hand.handId })}` : "/my/raised";
    forHand("hands", key).then(
      (records) => live && setFound({ key, ...(records.length > 0 ? { to } : {}) }),
      () => live && setFound({ key }),
    );
    return () => {
      live = false;
    };
  }, [key]); // `key` carries the Hand
  return found && found.key === key ? found.to : undefined;
}
