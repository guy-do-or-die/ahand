import { useId, useState } from "react";

import { TID } from "../testids";
import { useLens } from "./ambient";
import { Flip, useTwistWords } from "./Flip";
import { Addr } from "./Addr";
import { GestureEmoji } from "./Gesture";
import type { RailHand } from "./rail";
import { RouteBack, type RailRoute } from "./RouteProofs";
import { useWords } from "./words";

/** How many passes the opened line lists, counted back from the viewer; a longer route says how many came before. */
const NEAREST = 40;

/**
 * Those who passed a hand on, as one row of the receiver's screen (the Hand card drawn as the
 * route's spine: who asked, who passed it on, you). Folded, the row is one line whatever their
 * number: Core accepts a route of hundreds of Shakes, and a count with what they kept together
 * says what a person needs before acting. So the reward at the raiser, less this, is the amount at
 * the viewer's place.
 *
 * Opened, the line goes on down the spine as one small row for each Shake, in the route's order:
 * who (a proved name, or "someone"; where the Shake named an address, the word opens that person)
 * and what that Shake kept. A Shake names where its share lands and nothing more, so a row is never
 * a claim about who held the link. A very long route lists the Shakes nearest to the viewer and
 * counts the earlier ones.
 *
 * A pass that named the raiser's own address is said without opening anything (the SDK's
 * `raiserShakes`).
 *
 * The lens adds the address a Shake named beside its "someone" (a link to the chain's explorer),
 * and, given the signed route, a word that turns the row over to the Shake's own Shake (ui/Flip.tsx).
 */
export function SpineShakers({
  hands,
  kept,
  shares,
  onPerson,
  fixed = false,
  route,
}: {
  /** The signed route these passes are part of, pass i being its Shake i: under the lens each address turns to it. */
  route?: RailRoute | undefined;
  /** In a picture of a card (HandCard.tsx `HandPicture`) the line says how many and does not open. */
  fixed?: boolean;
  hands: readonly RailHand[];
  /** What all of them kept together, written for the page; absent where nothing was kept. */
  kept?: string | undefined;
  /** What each kept, in the same order; absent for a pass that kept nothing. */
  shares?: readonly (string | undefined)[] | undefined;
  onPerson?: ((hand: RailHand) => void) | undefined;
}) {
  const words = useWords();
  const twist = useTwistWords();
  const lens = useLens();
  const [open, setOpen] = useState(false);
  const id = useId();
  const flagged = hands.some((hand) => hand.flag === "raiser");
  const from = Math.max(0, hands.length - NEAREST);
  return (
    <li className="ah-spine__row" data-role="shakers">
      <span className="ah-spine__node">
        <GestureEmoji kind="shake" still className="ah-spine__gesture" />
      </span>
      <div className="ah-spine__body">
        {fixed ? (
          <p className="ah-spine__fold ah-spine__fold--fixed" data-testid={TID.kit.spineFold} data-value={hands.length}>
            {words.spine.shaken(hands.length)}
          </p>
        ) : (
          <button type="button" className="ah-spine__fold" aria-expanded={open} aria-controls={open ? id : undefined} data-testid={TID.kit.spineFold} data-value={hands.length} onClick={() => setOpen(!open)}>
            {words.spine.shaken(hands.length)}
          </button>
        )}
        {kept ? (
          <p className="ah-spine__quiet" data-testid={TID.kit.spineMargin}>
            {words.spine.margin(kept, hands.length)}
          </p>
        ) : null}
        {flagged ? (
          <p className="ah-spine__quiet" data-role="shaker" data-flag="raiser">
            {words.spine.flagged}{" "}
            <span className="ah-rail__flag" data-testid={TID.kit.railFlag}>
              {words.rail.raiserOwn}
            </span>
          </p>
        ) : null}
        {open ? (
          <ol id={id} className="ah-spine__shakes">
            {from > 0 ? <li className="ah-spine__earlier">{words.spine.earlier(from)}</li> : null}
            {hands.slice(from).map((hand, offset) => {
              const index = from + offset;
              const who = hand.name ?? words.rail.someone;
              const share = shares?.[index];
              return (
                <li key={index} className="ah-spine__shake" data-testid={TID.kit.spineShake} data-index={index}>
                  {onPerson && hand.address ? (
                    <button type="button" className="ah-person-link ah-spine__who" data-testid={TID.kit.spinePerson} onClick={() => onPerson(hand)}>
                      {who}
                    </button>
                  ) : (
                    <span className="ah-spine__who">{who}</span>
                  )}
                  {share ? <span className="ah-spine__margin">{words.spine.margin(share, 1)}</span> : null}
                  {lens && hand.address ? <Addr address={hand.address} /> : null}
                  {lens && route ? <Flip className="ah-spine__turn" front={twist.record} backLabel={twist.backOfShake} back={() => <RouteBack route={route} hand={hand} place={index + 1} />} /> : null}
                </li>
              );
            })}
          </ol>
        ) : null}
      </div>
    </li>
  );
}
