import { usdText } from "@ahand/sdk";

import { config } from "../config";
import { TID } from "../testids";
import { useLang, useLens } from "../ui/ambient";
import { useOpenWindow } from "./window-note";
import { useWalletWords } from "./words";

/**
 * The lens's words beside Privy's window while a send that goes as a user operation has one open
 * (window-note.ts): what is signed, in amounts a person reads. A line at the top, above Privy's
 * backdrop, so it stands next to the window and not under it. Nothing with the lens off: Privy
 * then shows no window at all.
 */
export function WindowNote() {
  const words = useWalletWords();
  const lens = useLens();
  const open = useOpenWindow();
  const lang = useLang();
  if (!lens || !open) return null;
  const usdc = (units: bigint | undefined) => (units === undefined ? "" : lang === "ru" ? usdText(Number(units) / 1e6).replace(".", ",") : usdText(Number(units) / 1e6));
  const text =
    open.signing === "delegation"
      ? words.window.delegation(config.sponsor === true)
      : open.signing === "permit"
        ? words.window.permit(usdc(open.amount), String(open.amount ?? ""))
        : open.amount === undefined
          ? words.window.free
          : words.window.operation(usdc(open.amount));
  return (
    <p
      role="status"
      data-testid={TID.wallet.windowNote}
      data-value={open.signing}
      style={{ zIndex: 2147483647 }}
      className="ah-label fixed left-1/2 top-3 m-0 w-[min(92vw,460px)] -translate-x-1/2 rounded-[var(--r-control)] bg-[var(--card)] px-4 py-3 text-[var(--ink)] shadow-[0_0_0_1px_var(--ink-a10)]"
    >
      {text}
    </p>
  );
}
