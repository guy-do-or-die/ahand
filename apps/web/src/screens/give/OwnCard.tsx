import type { PublicRule } from "@ahand/sdk";
import { useEffect, useState } from "react";
import type { Hex } from "viem";

import { t } from "../../i18n";
import { TID } from "../../testids";
import { QuietButton } from "../../ui";
import { CheckList } from "../guarded/Checks";
import { cardPhrases, verdictText } from "../guarded/phrases";
import { improvable, readHint, type Hint, type HintTarget } from "./own-card";

/** How often the page asks for the card while the mod is still checking, and how many times at most. */
const HINT_PAUSE_MS = 4000;
const HINT_TRIES = 60;

/**
 * The helper's own card, asked for once the mod holds the answer and again while it is checking.
 * Undefined until the mod answers with a body this key opens.
 */
export function useHint(target: HintTarget | undefined, chatKey: Hex | undefined, giveHash: Hex): Hint | undefined {
  const [hint, setHint] = useState<Hint>();
  const endpoint = target?.endpoint;
  useEffect(() => {
    if (!target || !chatKey) return;
    const stop = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = async (tries: number) => {
      const read = await readHint(fetch, target, chatKey, giveHash, stop.signal).catch(() => undefined);
      if (stop.signal.aborted) return;
      if (read) setHint(read);
      if ((!read || read.state === "checking") && tries > 1) timer = setTimeout(() => void ask(tries - 1), HINT_PAUSE_MS);
    };
    void ask(HINT_TRIES);
    return () => {
      stop.abort();
      if (timer) clearTimeout(timer);
    };
    // `target` by its parts: a new object each render names the same mod.
  }, [endpoint, target?.k, target?.chainId, target?.handId, chatKey, giveHash]);
  return hint;
}

/**
 * What the mod found in the helper's own answer: each of the raiser's checks in the raiser's words
 * with its result, the card's line as the raiser reads it, and, while the one revision is still
 * there and something is not met, the button that opens the form again with this answer in it.
 */
export function HintCard({ hint, rule, revised = false, onImprove }: { hint: Hint; rule?: PublicRule | undefined; revised?: boolean; onImprove?: () => void }) {
  const card = hint.card;
  return (
    <div className="flex flex-col gap-2" data-testid={TID.give.guardHint} data-value={hint.state} data-revision={hint.revision}>
      {hint.state === "checking" ? (
        <p className="ah-meta m-0" role="status">
          {t("give.guard.hint.checking")}
        </p>
      ) : (
        <>
          <h2 className="ah-field__label m-0">{t(revised ? "give.guard.hint.titleRevised" : "give.guard.hint.title")}</h2>
          {hint.state === "junk" ? <p className="m-0">{t("give.guard.hint.junk")}</p> : null}
          {card ? <p className="m-0">{[verdictText(card, t), ...cardPhrases(card, t)].join(" · ")}</p> : null}
          {card ? <CheckList checks={card.checks} rule={rule} /> : null}
          {onImprove && improvable(hint) ? (
            <div className="flex flex-col gap-1">
              <QuietButton compact className="self-start" data-testid={TID.give.guardImprove} onClick={onImprove}>
                {t("give.guard.hint.improve")}
              </QuietButton>
              <p className="ah-label m-0">{t("give.guard.hint.once")}</p>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
