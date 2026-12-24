import type { ScreenProps } from "../../routes";
import { clsx } from "../../lib/clsx";
import { MyGiven, MyGivenPage } from "../give/Mine";
import { ThanksOnWay } from "./Answer";
import { Elsewhere } from "./Elsewhere";
import HandPage from "./HandPage";
import MyList from "./List";
import { MyPlaces, type MyPlace } from "./Places";
import MyShaken from "./Shaken";

/** The gesture each list is of: what was raised, what was passed on, what was given. */

/**
 * My hands, one list on a screen: `/my/raised`, the raised Hands, with
 * the thanks this device sent that are still on their way; `/my/shaken`, the Hands it passed on;
 * `/my/given`, the answers it sent (the tabs' own words, Raised, Shaken, Given). A row of links at the top leads from one list to another and
 * names only the lists that hold something. `/my/raised/<chain>/<hand>` is one raised Hand with its link
 * again and its answers; `/my/given/<key>` is one answer this device sent, with its
 * conversation. The device's store is every list's source, and for the raised Hands of an account Core
 * too (`useRaised`); no log is read to find a raiser's Hands.
 */
export default function MyScreen({ params }: ScreenProps) {
  const chain = params.chain;
  const hand = params.hand;
  const place: MyPlace = params.list === "shaken" || params.list === "given" ? params.list : "raised";
  const one = params.given || (chain && hand);
  return (
    <section className={clsx("relative isolate mx-auto w-full max-w-[720px] px-6 py-10 md:px-10", !one && "ah-worded")} data-screen="my" data-list={one ? undefined : place}>
      {params.given ? (
        <MyGivenPage entryKey={params.given} />
      ) : chain && hand ? (
        <HandPage chainId={Number(chain)} handId={BigInt(hand)} />
      ) : (
        <div className="flex flex-col gap-8">
          {/* A list carries no gesture's word: the row of places names it in the gestures' own words. */}
          <MyPlaces at={place} />
          {place === "shaken" ? (
            <MyShaken />
          ) : place === "given" ? (
            <MyGiven />
          ) : (
            <>
              <MyList />
              <ThanksOnWay />
            </>
          )}
          <Elsewhere place={place} />
        </div>
      )}
    </section>
  );
}
