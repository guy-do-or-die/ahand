import { useEffect, useState } from "react";

import { config } from "./config";
import { t } from "./i18n";
import { makeShort, type Short } from "./short";
import { TID } from "./testids";
import { CopyRow, QuietButton, useLens } from "./ui";

/**
 * The short link where a new address is shown (after a pass, after a raise). The long address is
 * written first, as always; `useShort` then stores it on the relays and gives the short one. Until
 * that is settled (a few hundred milliseconds; `STORE_MS` at most) the row waits, so what is
 * copied never changes under the finger. When two relays did not keep it, the long address is the
 * one shown, with a line saying so. The long one is always one press away.
 */

export type ShortState = { status: "making" } | { status: "made"; short: Short } | { status: "none" };

/** Stores `address` once and gives its short form; `none` when it could not be kept. */
export function useShort(address: string): ShortState {
  const [state, setState] = useState<{ for: string; value: ShortState }>({ for: address, value: { status: "making" } });
  useEffect(() => {
    if (address === "") return;
    let live = true;
    setState({ for: address, value: { status: "making" } });
    makeShort(address, config.site, config.relays).then(
      (short) => live && setState({ for: address, value: short ? { status: "made", short } : { status: "none" } }),
      () => live && setState({ for: address, value: { status: "none" } }),
    );
    return () => {
      live = false;
    };
  }, [address]);
  return state.for === address ? state.value : { status: "making" };
}

/** The address to copy and the one a QR code holds, once settled: the short ones when made. */
export function shownOf(state: ShortState, long: { address: string; qr: string }): { address: string; qr: string } | undefined {
  if (state.status === "making") return undefined;
  return state.status === "made" ? { address: state.short.link, qr: state.short.qr } : long;
}

/** The copy row of a new address, short when it could be made, and the long one on request. */
export function LinkOut({ state, long, shareText }: { state: ShortState; long: string; shareText?: (address: string) => string }) {
  const lens = useLens();
  const [showLong, setShowLong] = useState(false);
  if (state.status === "making") {
    return (
      <p className="ah-meta m-0" role="status" data-testid={TID.short.making}>
        {t("common.short.making")}
      </p>
    );
  }
  const shown = state.status === "made" ? state.short.link : long;
  return (
    <div className="flex flex-col gap-2" data-testid={TID.short.row} data-value={state.status} data-address={shown}>
      <CopyRow value={shown} {...(shareText ? { shareText: shareText(shown) } : {})} />
      {state.status === "made" ? (
        <>
          <p className="ah-label m-0">{t("common.short.hint")}</p>
          <QuietButton compact variant="text" className="self-start" aria-expanded={showLong} data-testid={TID.short.long} onClick={() => setShowLong(!showLong)}>
            {t("common.short.long")}
          </QuietButton>
          {showLong ? (
            <div className="flex flex-col gap-2" data-testid={TID.short.longRow} data-address={long}>
              <CopyRow value={long} {...(shareText ? { shareText: shareText(long) } : {})} />
              <p className="ah-label m-0">{t("common.short.longHint")}</p>
            </div>
          ) : null}
          {lens ? <p className="ah-meta m-0">{t("common.short.lens")}</p> : null}
        </>
      ) : (
        <p className="ah-label m-0" data-testid={TID.short.failed}>
          {t("common.short.failed")}
        </p>
      )}
    </div>
  );
}
