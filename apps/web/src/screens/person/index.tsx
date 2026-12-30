import { getAddress, isAddressEqual } from "viem";

import { t, useLang } from "../../i18n";
import type { ScreenProps } from "../../routes";
import { Other } from "../../shell/PersonSheet";
import { TID } from "../../testids";
import { useWallet } from "../../wallet";

/**
 * /p/<address>: anyone's account as a page, to send as a link. It draws the person sheet's own
 * block for anyone else (shell/PersonSheet.tsx `Other`), so a person is shown one way wherever they
 * are shown: the mark, a proved name or the worked-out one, the address with its code, their
 * Signals, and the glyph that copies the page's own link; the name is plain words here, for this
 * is its page. The index is asked for this one account. One's own address is how others see it,
 * under those words, and what the index says of it is kept for the viewer's own sheet (names.ts
 * `keepOwnName`).
 *
 * Nothing on it comes from this device: no hands are listed, for a hand's number beside a person
 * would tie them together, and Core holds no titles to list. No name is in the path, since nothing
 * finds an address by a name.
 */
export default function PersonScreen({ params }: ScreenProps) {
  useLang();
  const wallet = useWallet();
  // The route's rule holds it to 40 hex digits; a checksum written wrong is still the same account.
  const address = getAddress(params.account!.toLowerCase());
  const mine = wallet.status === "connected" && wallet.address !== undefined && isAddressEqual(wallet.address, address);
  return (
    <section className="mx-auto flex w-full max-w-[560px] flex-col px-6 py-10 md:px-10" data-screen="person">
      <h1 className="ah-label m-0">{t(mine ? "person.title.mine" : "person.title")}</h1>
      {/* Its own id, not the sheet's: a sheet opened over the page is told apart from it. */}
      <div className="ah-person" data-testid={TID.person.block} data-mine={mine}>
        <Other key={address} address={address} page keep={mine} />
      </div>
    </section>
  );
}
