import { t } from "../../i18n";
import { clsx } from "../../lib/clsx";
import { TID } from "../../testids";
import { useMyAnswers } from "../give/deliver";
import { useMyHands, usePassed } from "./hooks";

/** The three lists of My hands, by what this device did. */
export type MyPlace = "raised" | "passed" | "answers";

/** Each list's address, by the gesture's own word, as its tab is named. */
const PATH: Record<MyPlace, string> = { raised: "/my/raised", passed: "/my/shaken", answers: "/my/given" };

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
  const raised = useMyHands();
  const passed = usePassed();
  const answers = useMyAnswers().entries;
  const holds: Record<MyPlace, boolean> = {
    raised: raised.status === "ok" && raised.value.length > 0,
    passed: passed.status === "ok" && passed.value.length > 0,
    answers: answers.length > 0,
  };
  const shown = (["raised", "passed", "answers"] as const).filter((place) => place === at || holds[place]);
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
