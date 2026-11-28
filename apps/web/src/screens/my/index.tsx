import type { ScreenProps } from "../../routes";
import { clsx } from "../../lib/clsx";
import { GestureWord, type GestureKind } from "../../ui";
import { AnswerPage, MyAnswers } from "../give/Mine";
import { ThanksOnWay } from "./Answer";
import HandPage from "./HandPage";
import MyList from "./List";
import { MyPlaces, type MyPlace } from "./Places";
import MyPassed from "./Passed";

/** The gesture each list is of: what was raised, what was passed on, what was given. */
const GESTURE: Record<MyPlace, GestureKind> = { raised: "raise", passed: "shake", answers: "cheer" };

/**
 * My hands, one list on a screen, by what this device did: `/my/raised`, the Hands raised on it, with
 * the thanks it sent that are still on their way; `/my/shaken`, the Hands it passed on;
 * `/my/given`, the answers it sent (the tabs' own words, Raised, Shaken, Given). A row of links at the top leads from one list to another and
 * names only the lists that hold something. `/my/raised/<chain>/<hand>` is one raised Hand with its link
 * again and its answers; `/my/given/<key>` is one answer this device sent, with its
 * conversation. The device's store is every list's one source; no log is read to find a raiser's Hands.
 */
export default function MyScreen({ params }: ScreenProps) {
  const chain = params.chain;
  const hand = params.hand;
  const place: MyPlace = params.list === "shaken" ? "passed" : params.list === "given" ? "answers" : "raised";
  const one = params.answer || (chain && hand);
  return (
    <section className={clsx("relative isolate mx-auto w-full max-w-[720px] px-6 py-10 md:px-10", !one && "ah-worded")} data-screen="my" data-list={one ? undefined : place}>
      {params.answer ? (
        <AnswerPage entryKey={params.answer} />
      ) : chain && hand ? (
        <HandPage chainId={Number(chain)} handId={BigInt(hand)} />
      ) : (
        <div className="flex flex-col gap-8">
          {/* The row first and the word right after it: the word's rules read which of the two stands before it. */}
          <MyPlaces at={place} />
          <GestureWord kind={GESTURE[place]} className="ah-gesture-word--page" />
          {place === "passed" ? (
            <MyPassed />
          ) : place === "answers" ? (
            <MyAnswers />
          ) : (
            <>
              <MyList />
              <ThanksOnWay />
            </>
          )}
        </div>
      )}
    </section>
  );
}
