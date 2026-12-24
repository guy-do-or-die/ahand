import { useEffect } from "react";

import { t } from "../../i18n";
import { clsx } from "../../lib/clsx";
import { TID } from "../../testids";
import { useMyAnswers } from "../give/deliver";
import { useWallet } from "../../wallet";
import { useKeptThere, useRaised, useShaken } from "./hooks";

/** The three lists of My hands, by what the person did. */
export type MyPlace = "raised" | "shaken" | "given";

/** Each list's address, by the gesture's own word, as its tab is named. */
const PATH: Record<MyPlace, string> = { raised: "/my/raised", shaken: "/my/shaken", given: "/my/given" };

/**
 * The places the row named the last time all its sources had answered. Every list is a screen of
 * its own, so opening one reads the device's store again; until it answers, the row keeps these
 * names, and a press on a tab never drops the row for a moment (nor lets the list's title rise
 * into its place on a wide screen, where an empty band is not kept).
 */
let named: readonly MyPlace[] = [];

/**
 * From one list of My hands to another: links, since each list is a screen with an address of its
 * own. A list is named only when it holds something (the one in view always), and with one name
 * left there is nowhere to go, so the row is not drawn. It is drawn as the quiet row that says
 * what is shown (design/components.css, `.ah-chip--quiet`): the list in view stands on a tone.
 * The row stands where a screen in sections has its strip (design/components.css, `.ah-wordband`):
 * right under the header, on a line of its own. The lists carry no gesture's word: the row
 * names them in the gestures' own words. With no row that place is kept empty, so every list
 * begins at the same height.
 */
export function MyPlaces({ at }: { at: MyPlace }) {
  const wallet = useWallet();
  const raised = useRaised(wallet.status === "connected" ? wallet.address : undefined);
  const shaken = useShaken();
  const answers = useMyAnswers();
  // A list that holds only Hands of the other site is named too: its rows lead there.
  const there = { raised: useKeptThere("raised"), shaken: useKeptThere("shaken"), given: useKeptThere("given") };
  const holds: Record<MyPlace, boolean> = {
    // Hands other accounts raised here name the list too: it says how many there are.
    raised: there.raised.length > 0 || raised.mine.length + raised.others > 0,
    shaken: there.shaken.length > 0 || (shaken.status === "ok" && shaken.value.length > 0),
    given: there.given.length > 0 || answers.entries.length > 0,
  };
  const found = (["raised", "shaken", "given"] as const).filter((place) => place === at || holds[place]);
  const loading = !raised.loaded || shaken.status === "loading" || !answers.loaded;
  const shown = loading && named.includes(at) && named.length > found.length ? named : found;
  useEffect(() => {
    if (!loading) named = found;
  });
  if (shown.length < 2) return <div aria-hidden="true" className="ah-wordband" />;
  return (
    <nav aria-label={t("common.word.myHands")} className="ah-wordband ah-wordband--row" data-testid={TID.my.places}>
      {shown.map((place) => (
        <a
          key={place}
          href={PATH[place]}
          aria-current={place === at ? "page" : undefined}
          data-value={place}
          className={clsx("ah-chip ah-chip--quiet no-underline", place === at && "ah-chip--selected")}
        >
          {t(`my.places.${place}`)}
        </a>
      ))}
    </nav>
  );
}
