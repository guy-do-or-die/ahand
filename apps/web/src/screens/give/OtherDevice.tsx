import { useEffect, useState } from "react";
import type { Address } from "viem";

import { config } from "../../config";
import { t } from "../../i18n";
import { useCopyState, useSyncOn } from "../../store/copies";
import { codeIn, codePart, shareByCode, stopCode, takeCode, type CarriedLink } from "../../store/by-link";
import { useHelpedCopies } from "../../store/helped";
import { forget, openedLink, useOpened } from "../../store/memory";
import { TID } from "../../testids";
import { LinkOut, QuietButton, useLens, Loading } from "../../ui";
import { unlock, unlockRefusedFor, unlockedFor } from "../../store/keys";
import { useTypedSigner, useWallet } from "../../wallet";
import { CopyAsk } from "../my/CopyAsk";
import { UnlockBar, type useComing } from "../my/parts";
import { coreOn, SITE } from "../my/place";

/**
 * The way to go on with these answers on another device. An account's own come there by
 * themselves (store/helped.ts). Where no account's shelf
 * is open, a link made on the press carries those that are here now (store/by-link.ts): it is not
 * made before, since what it opens is given to the relays then, and once the page is left it is
 * nowhere on this device.
 */
export function OtherDevice({ account, some, coming }: { account: Address | undefined; some: boolean; coming: ReturnType<typeof useComing> }) {
  useHelpedCopies();
  const copy = useCopyState();
  const [link, setLink] = useState<CarriedLink | "making" | "failed" | "stopping" | "stopped" | "kept">();
  if (config.relays.length === 0) return null;
  // With an account's shelf open there is nothing to say: it is simply there (the person sheet's Sync says so once).
  if (account && copy === "open") return some && coming === "copies" ? <Loading>{t("common.loading")}</Loading> : some && coming === "unread" ? <p className="ah-label ah-label--dim m-0">{t("my.other.unread")}</p> : null;
  // The link is for a person with no account: it carries nothing an account wrote here.
  if (account) return <CopyAsk offer />;
  if (!some) return null;
  const make = () => {
    setLink("making");
    shareByCode().then(setLink, () => setLink("failed"));
  };
  if (typeof link === "object") {
    const address = `${SITE}/my/given#${codePart(link.code)}`;
    const stop = () => {
      setLink("stopping");
      stopCode(link).then((gone) => setLink(gone ? "stopped" : "kept"), () => setLink("kept"));
    };
    return (
      <div data-testid={TID.my.otherLink} data-value={address}>
        <LinkOut address={address} qr={address} casting="never" line={t("my.other.link")} />
        <QuietButton data-testid={TID.my.otherStop} onClick={stop}>
          {t("my.other.stop")}
        </QuietButton>
      </div>
    );
  }
  return (
    <div className="flex flex-col items-start gap-2">
      <QuietButton data-testid={TID.my.otherMake} disabled={link === "making" || link === "stopping"} onClick={make}>
        {t("my.other.make")}
      </QuietButton>
      {link === "failed" ? <p className="ah-label m-0">{t("my.other.failed")}</p> : null}
      {link === "stopped" || link === "kept" ? (
        <p className="ah-label ah-label--dim m-0" role="status" data-testid={TID.my.otherStopped} data-value={link}>
          {t(link === "stopped" ? "my.other.stopped" : "my.other.stopKept")}
        </p>
      ) : null}
    </div>
  );
}

/**
 * On the screen of an answer just sent, and of a Hand just passed on: an account that confirms on the page, with no window, has
 * its keys opened here, so that it is on the person's other devices without a visit to
 * /my/given. An account with a window of its own is asked nothing: it can do it from there.
 */
export function KeepAnswer() {
  useHelpedCopies(false);
  const wallet = useWallet();
  const lens = useLens();
  const { sign } = useTypedSigner();
  const account = wallet.status === "connected" ? wallet.address : undefined;
  const quiet = wallet.devRole !== undefined || (wallet.email === true && !lens);
  const sync = useSyncOn() === true;
  const core = coreOn(config.chain.id);
  useEffect(() => {
    if (!account || !quiet || !sync || !core || config.relays.length === 0) return;
    if (!unlockedFor(config.chain.id, core, account) && !unlockRefusedFor(config.chain.id, core, account)) void unlock(config.chain.id, core, account, sign).catch(() => undefined);
  }, [account, quiet, sync]);
  return account && quiet ? <CopyAsk /> : null;
}

/**
 * Under a list of the helper's side: what opens the account's shelf, and so brings what its other
 * devices keep. What this device has is read without it, so it stands after the list, and with
 * sync off it does not stand at all.
 */
export function OpenShelf({ account }: { account: Address | undefined }) {
  const sync = useSyncOn();
  return account && sync && config.relays.length > 0 ? <UnlockBar account={account} /> : null;
}

/** The page was opened with another device's link: asked first, since what a stranger's link brings is not the person's own. */
export function CameByLink() {
  const opened = useOpened();
  const code = opened ? codeIn(opened.fragment) : undefined;
  const [stands, setStands] = useState<"taking" | "here" | "nothing" | "failed">();
  useEffect(() => () => void (codeIn(openedLink()?.fragment ?? "") && forget()), []);
  if (stands === "here") return <p className="ah-label ah-label--dim m-0" role="status">{t("my.other.came")}</p>;
  if (!code) return null;
  const take = () => {
    setStands("taking");
    takeCode(code).then(
      (came) => {
        setStands(came);
        if (came === "here") forget();
      },
      () => setStands("failed"),
    );
  };
  return (
    <div className="flex flex-col items-start gap-2">
      <QuietButton data-testid={TID.my.otherTake} disabled={stands === "taking"} onClick={take}>
        {t("my.other.take")}
      </QuietButton>
      <p className="ah-label ah-label--dim m-0">{t(stands === "nothing" ? "my.other.nothing" : stands === "failed" ? "my.other.failed" : "my.other.takeWhy")}</p>
    </div>
  );
}
