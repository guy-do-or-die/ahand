import { useId, useState } from "react";

import { TID } from "../testids";
import { useLens } from "./ambient";
import { Flip, useTwistWords } from "./Flip";
import { Addr } from "./Addr";
import { GestureEmoji } from "./Gesture";
import type { RouteHand } from "./route-hands";
import { RouteBack, type SignedRoute } from "./RouteProofs";
import { useWords } from "./words";

/** How many passes the opened line lists, counted back from the viewer; a longer route says how many came before. */
const NEAREST = 40;

/**
 * Those who passed a hand on, as one row of the receiver's screen (the Hand card drawn as the
 * route: who asked, who passed it on, you). Folded, the row is one line whatever their
 * number: Core accepts a route of hundreds of Shakes, and a count with what they kept together
 * says what a person needs before acting. So the reward at the raiser, less this, is the amount at
 * the viewer's place.
 *
 * Opened, the line goes on down the route as one small row for each Shake, in the route's order:
 * who (a proved name, or "someone"; where the Shake named an address, the word opens that person)
 * and what that Shake kept. A Shake names where its share lands and nothing more, so a row is never
 * a claim about who held the link. A very long route lists the Shakes nearest to the viewer and
 * counts the earlier ones.
 *
 * A pass that named the raiser's own address is said without opening anything (the SDK's
 * `raiserShakes`). The mod's share of a guarded Hand (route-hands.ts `mod`) is not one of them: the
 * card says it under the reward, and the opened line names it the mod's.
 *
 * The lens adds the address a Shake named beside its "someone" (a link to the chain's explorer),
 * and, given the signed route, a word that turns the row over to the Shake's own Shake (ui/Flip.tsx).
 */
export function RouteShakers({
  hands,
  kept,
  shares,
  onPerson,
  fixed = false,
  route,
}: {
  /** The signed route these passes are part of, pass i being its Shake i: under the lens each address turns to it. */
  route?: SignedRoute | undefined;
  /** In a picture of a card (HandCard.tsx `HandPicture`) the line says how many and does not open. */
  fixed?: boolean;
  hands: readonly RouteHand[];
  /** What all of them kept together, written for the page; absent where nothing was kept. */
  kept?: string | undefined;
  /** What each kept, in the same order; absent for a pass that kept nothing. */
  shares?: readonly (string | undefined)[] | undefined;
  onPerson?: ((hand: RouteHand) => void) | undefined;
}) {
  const words = useWords();
  const twist = useTwistWords();
  const lens = useLens();
  const [open, setOpen] = useState(false);
  const id = useId();
  const flagged = hands.some((hand) => hand.flag === "raiser");
  // The mod's share (route-hands.ts `mod`) is listed when the line opens, never counted as a person who passed it on.
  const people = hands.filter((hand) => !hand.mod).length;
  const from = Math.max(0, hands.length - NEAREST);
  return (
    <li className="ah-route__row" data-role="shakers">
      <span className="ah-route__node">
        <GestureEmoji kind="shake" still className="ah-route__gesture" />
      </span>
      <div className="ah-route__body">
        {fixed ? (
          <p className="ah-route__fold ah-route__fold--fixed" data-testid={TID.kit.routeFold} data-value={people}>
            {words.route.shaken(people)}
          </p>
        ) : (
          <button type="button" className="ah-route__fold" aria-expanded={open} aria-controls={open ? id : undefined} data-testid={TID.kit.routeFold} data-value={people} onClick={() => setOpen(!open)}>
            {words.route.shaken(people)}
          </button>
        )}
        {kept ? (
          <p className="ah-route__quiet" data-testid={TID.kit.routeMargin}>
            {words.route.margin(kept, people)}
          </p>
        ) : null}
        {flagged ? (
          <p className="ah-route__quiet" data-role="shaker" data-flag="raiser">
            {words.route.flagged}{" "}
            <span className="ah-route__flag" data-testid={TID.kit.routeFlag}>
              {words.routeProofs.raiserOwn}
            </span>
          </p>
        ) : null}
        {open ? (
          <ol id={id} className="ah-route__shakes">
            {from > 0 ? <li className="ah-route__earlier">{words.route.earlier(from)}</li> : null}
            {hands.slice(from).map((hand, offset) => {
              const index = from + offset;
              const who = hand.name ?? (hand.mod ? words.routeProofs.mod : words.routeProofs.someone);
              const share = shares?.[index];
              return (
                <li key={index} className="ah-route__shake" data-testid={TID.kit.routeShake} data-index={index}>
                  {onPerson && hand.address ? (
                    <button type="button" className="ah-person-link ah-route__who" data-testid={TID.kit.routePerson} onClick={() => onPerson(hand)}>
                      {who}
                    </button>
                  ) : (
                    <span className="ah-route__who">{who}</span>
                  )}
                  {share ? <span className="ah-route__margin">{words.route.margin(share, 1)}</span> : null}
                  {lens && hand.address ? <Addr address={hand.address} /> : null}
                  {lens && route ? <Flip className="ah-route__turn" front={twist.record} backLabel={twist.backOfShake} back={() => <RouteBack route={route} hand={hand} place={index + 1} />} /> : null}
                </li>
              );
            })}
          </ol>
        ) : null}
      </div>
    </li>
  );
}
