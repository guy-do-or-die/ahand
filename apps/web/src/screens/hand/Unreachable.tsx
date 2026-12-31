import { useEffect } from "react";

import { t } from "../../i18n";
import { OtherNetwork } from "../../shell/OtherNetwork";
import { TID } from "../../testids";
import { ErrorBand, QuietButton, Title } from "../../ui";
import { retryWhileVisible } from "./held";
import { useFromList } from "./useFromList";

/**
 * The network can't be reached: the place of the Hand card stays as its outline, and a band says
 * what happened. Nothing here is a verdict on the link. With a link held in this tab, the band
 * adds that nothing was sent, and the one line under it says what to keep: the address bar no
 * longer carries the link, so a reload would not open it (one from an open list is taken from there
 * again, and the line is not said). The label is NETWORK in the reader's
 * language; viem's class name is never shown.
 *
 * `retry` reads again without asking for the link: on the button, and (as `auto`, the same
 * unless another is given) every few seconds on its own while the tab is visible, and at once
 * when the tab is looked at again. The page says nothing about trying on its own: when the
 * network answers, the Hand simply appears. In a kept copy one link under the band leads to where
 * another network address is typed (shell/OtherNetwork.tsx).
 */
export function Unreachable({ retry, auto = retry, held, heading }: { retry: () => void; auto?: () => void; held: boolean; heading?: string }) {
  const fromList = useFromList();
  useEffect(() => retryWhileVisible(auto, document), [auto]);
  return (
    <div className="mx-auto flex w-full max-w-[620px] flex-col gap-4" data-testid={TID.hand.unreachable} data-held={held} data-code="NETWORK">
      {heading ? <Title>{heading}</Title> : <h1 className="sr-only">{t("hand.title")}</h1>}
      <div className="ah-card ah-card--lg flex flex-col gap-4 p-6" aria-hidden="true">
        <span className="text-[44px] leading-none opacity-30">✋</span>
        <span className="h-7 w-4/5 rounded-[var(--r-bar)] bg-[var(--ink-a10)]" />
        <span className="h-7 w-3/5 rounded-[var(--r-bar)] bg-[var(--ink-a10)]" />
        <span className="h-4 w-2/5 rounded-[var(--r-bar)] bg-[var(--ink-a10)]" />
      </div>
      <ErrorBand
        what={t(held ? "hand.offline.opening" : "common.time.offline")}
        code={t("hand.code.network")}
        action={
          <QuietButton compact data-testid={TID.hand.retry} onClick={retry}>
            {t("hand.retry")}
          </QuietButton>
        }
      />
      <OtherNetwork />
      {held && !fromList ? <p className="ah-label ah-label--dim m-0">{t("common.tabOnly")}</p> : null}
    </div>
  );
}
