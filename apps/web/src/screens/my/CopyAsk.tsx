import { useEffect } from "react";

import { t } from "../../i18n";
import { askSecond, useCopyState } from "../../store/copies";
import { TID } from "../../testids";
import { QuietButton, WindowWhy, useLens } from "../../ui";
import { useWallet } from "../../wallet";
import { ownWindow } from "../../wallet/own-window";

/**
 * The account's second confirmation, the one that opens what its other devices keep
 * (store/copies.ts). An account that confirms on the page is asked by itself; one with a window of
 * its own is asked by a press, here or on "Unlock" (parts.tsx), so no window opens by itself. The
 * line says why while the window is open. `offer`: the button stands also after it was refused. `up`: on the screen a Hand went up on, where the words are about that Hand.
 */
export function CopyAsk({ offer = false, up = false }: { offer?: boolean; up?: boolean }) {
  const copy = useCopyState();
  const wallet = useWallet();
  const lens = useLens();
  const quiet = wallet.devRole !== undefined || (wallet.email === true && !lens);
  useEffect(() => {
    if (copy === "waiting" && quiet) void askSecond();
  }, [copy, quiet]);
  const why = t(up ? "my.copy.keepWhy" : "my.copy.why");
  if (copy === "asking") return ownWindow(wallet) && !quiet ? <WindowWhy>{why}</WindowWhy> : null;
  if (!(copy === "waiting" && !quiet) && !(copy === "refused" && offer)) return null;
  return (
    <div className="flex flex-col items-start gap-2">
      <QuietButton data-testid={TID.my.copyAsk} onClick={() => void askSecond()}>
        {t(up ? "my.copy.keep" : "my.copy.ask")}
      </QuietButton>
      <p className="ah-label ah-label--dim m-0">{why}</p>
    </div>
  );
}
