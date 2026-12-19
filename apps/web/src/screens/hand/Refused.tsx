import { useEffect, useState } from "react";

import { handPath } from "../../chain/paths";
import { config } from "../../config";
import { t } from "../../i18n";
import { navigate } from "../../router";
import { OpenThere } from "../../shell/OpenThere";
import { forHand, handKey } from "../../store/db";
import { TID } from "../../testids";
import { ActButton, ErrorBand, QuietButton, SwipeButton, useLens } from "../../ui";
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
 * One component for every screen that opens a Hand: the Hand view, and /shake, /give, /print and
 * /thank for a Hand on another network or one the site does not show, which say it in the same
 * words. A Hand the other site reads (src/elsewhere.ts) is opened there by one press. For such a Hand the lens adds
 * its number and that it stays on the network, and the refusal still leads to its money: an answer
 * (a give link) goes on to /thank with "Open the answer", as on the Hand view, and its page under
 * /my/raised, where the reward is sent back and the raiser keeps it, is offered to anyone, as
 * "My hands" on the device it was raised on and by its number elsewhere. Neither page draws its words.
 */
export function Refused({ failure, onRetry }: { failure: Failure; onRetry?: () => void }) {
  const lens = useLens();
  const again = onRetry !== undefined && canRetry(failure);
  const hand = failure.id === NOT_SHOWN ? failure.hand : undefined;
  const page = usePageOf(hand);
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
      <OpenThere address={failure.there} />
      {hand && failure.answer ? (
        <SwipeButton gesture="thank" variant="amber" data-testid={TID.hand.toThank} onClick={() => navigate("/thank")} className="w-full">
          {t("hand.give.toThank")}
        </SwipeButton>
      ) : null}
      {hand && page ? (
        <QuietButton data-testid={TID.hand.notShownMine} data-value={page.mine ? "mine" : "page"} onClick={() => navigate(page.to)} className="self-start">
          {page.mine ? t("common.word.myHands") : t("my.added", { id: hand.handId.toString() })}
        </QuietButton>
      ) : null}
      <QuietButton onClick={() => navigate("/")} className="self-start">
        {t("hand.toStart")}
      </QuietButton>
    </div>
  );
}

/**
 * Where a Hand's page under /my/raised is, and whether this device raised it. A Hand on the main
 * contract has its page there for anyone, with or without a record on this device: the reward is
 * sent back from it, by anyone once the time is up. A Hand on another contract has none, so only
 * the device it was raised on is led to the list itself. Undefined while the device is being asked.
 */
function usePageOf(hand: Failure["hand"]): { to: string; mine: boolean } | undefined {
  const key = hand ? handKey(hand.chainId, hand.core, hand.handId) : undefined;
  const [found, setFound] = useState<{ key: string; page?: { to: string; mine: boolean } }>();
  useEffect(() => {
    if (!hand || !key) return;
    let live = true;
    const main = config.cores.canonical !== null && hand.core.toLowerCase() === config.cores.canonical.toLowerCase();
    const own = `/my/raised${handPath({ chainId: hand.chainId, handId: hand.handId })}`;
    const pageFor = (mine: boolean) => (main ? { to: own, mine } : mine ? { to: "/my/raised", mine } : undefined);
    forHand("hands", key).then(
      (records) => {
        const page = pageFor(records.length > 0);
        if (live) setFound({ key, ...(page ? { page } : {}) });
      },
      () => {
        const page = pageFor(false);
        if (live) setFound({ key, ...(page ? { page } : {}) });
      },
    );
    return () => {
      live = false;
    };
  }, [key]); // `key` carries the Hand
  return found && found.key === key ? found.page : undefined;
}
