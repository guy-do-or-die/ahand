import { useEffect } from "react";

import { t } from "../../i18n";
import { askMoved, useCopyState } from "../../store/copies";
import { TID } from "../../testids";
import { QuietButton, WindowWhy, useLens } from "../../ui";
import { useWallet } from "../../wallet";
import { ownWindow } from "../../wallet/own-window";
import { ChangeKeys } from "./ChangeKeys";

/**
 * Stands only where the account's keys were changed on another device (store/turn.ts): this one goes
 * over to them with one confirmation. An account that confirms on the page is asked by itself; one
 * with a window of its own is asked by a press, so no window opens by itself. Where somebody hides
 * whether they were changed, the person is offered to change them here.
 */
export function CopyAsk() {
  const copy = useCopyState();
  const wallet = useWallet();
  const lens = useLens();
  const quiet = wallet.devRole !== undefined || (wallet.email === true && !lens);
  useEffect(() => {
    if (copy === "waiting" && quiet) void askMoved();
  }, [copy, quiet]);
  if (copy === "jammed") return <ChangeKeys jammed />;
  if (copy === "asking") return ownWindow(wallet) && !quiet ? <WindowWhy>{t("my.copy.why")}</WindowWhy> : null;
  if (!(copy === "waiting" && !quiet) && copy !== "refused") return null;
  return (
    <div className="flex flex-col items-start gap-2">
      <QuietButton data-testid={TID.my.copyAsk} onClick={() => void askMoved()}>
        {t("my.copy.ask")}
      </QuietButton>
      <p className="ah-label ah-label--dim m-0">{t("my.copy.why")}</p>
    </div>
  );
}
