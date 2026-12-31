
import { clsx } from "../lib/clsx";
import { TID } from "../testids";
import { useLens } from "./ambient";
import { Flip, useTwistWords } from "./Flip";
import { Addr } from "./Addr";
import { useOpenOne } from "./open-one";
import { GestureEmoji } from "./Gesture";
import { PersonDisc } from "./PersonDisc";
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
 * who (the name of the account that signed the Shake, or "someone"; where an account signed or the
 * Shake named an address, the word opens that person) and what that Shake kept. The address a Shake
 * names is where its share lands and nothing more, so it never names the row. A very long route lists the Shakes nearest to the viewer and
 * counts the earlier ones.
 *
 * A pass that named the raiser's own address is said without opening anything (the SDK's
 * `raiserShakes`).
 *
 * The lens adds the account that signed, or else the address the Shake named (a link to the chain's explorer),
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
  // The people open under the line on a press, drawn in and brought into view (ui/open-one.ts).
  const people = useOpenOne("route-shakers", { local: true });
  const open = people.open;
  const flagged = hands.some((hand) => hand.flag === "raiser");
  const from = Math.max(0, hands.length - NEAREST);
  // An open list that stands first is no person, so it is named and not counted among them.
  const list = hands[0]?.nameFrom === "list" ? hands[0].name : undefined;
  const after = list ? hands.length - 1 : hands.length;
  // The one pass there is to tell of was made on this device: said to the person as theirs.
  const yours = after === 1 && hands[hands.length - 1]!.ours === true;
  const fold = list ? (yours ? words.route.shakenFromYou(list) : words.route.shakenFrom(list, after)) : yours ? words.route.shakenYou : words.route.shaken(after);
  return (
    <li className="ah-route__row" data-role="shakers">
      <span className="ah-route__node">
        <GestureEmoji kind="shake" still className="ah-route__gesture" />
      </span>
      <div className="ah-route__body">
        {fixed ? (
          <p className="ah-route__fold ah-route__fold--fixed" data-testid={TID.kit.routeFold} data-value={hands.length}>
            {fold}
          </p>
        ) : (
          <button ref={people.headRef} type="button" className="ah-route__fold" aria-expanded={open} aria-controls={open ? people.id : undefined} data-testid={TID.kit.routeFold} data-value={hands.length} onClick={people.toggle}>
            {fold}
          </button>
        )}
        {kept ? (
          <p className="ah-route__quiet" data-testid={TID.kit.routeMargin}>
            {words.route.margin(kept, hands.length, yours)}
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
          <ol {...people.body} className="ah-route__shakes">
            {from > 0 ? <li className="ah-route__earlier">{words.route.earlier(from)}</li> : null}
            {hands.slice(from).map((hand, offset) => {
              const index = from + offset;
              const who = hand.name ? (
                <>
                  {hand.nameFrom === "address" ? <PersonDisc address={hand.account} size={18} className="ah-route__mark" /> : null}
                  {hand.another ? words.routeProofs.another(hand.name) : hand.name}
                </>
              ) : hand.ours ? (
                words.routeProofs.you
              ) : (
                words.routeProofs.someone
              );
              const share = shares?.[index];
              return (
                <li key={index} className="ah-route__shake" data-testid={TID.kit.routeShake} data-index={index}>
                  {onPerson && (hand.account ?? hand.address) ? (
                    <button type="button" className={clsx("ah-person-link ah-route__who", hand.name && "ah-route__who--name")} data-testid={TID.kit.routePerson} onClick={() => onPerson(hand)}>
                      {who}
                    </button>
                  ) : (
                    <span className={clsx("ah-route__who", hand.name && "ah-route__who--name")}>{who}</span>
                  )}
                  {share ? <span className="ah-route__margin">{words.route.share(share)}</span> : null}
                  {lens && (hand.account ?? hand.address) ? <Addr address={(hand.account ?? hand.address)!} /> : null}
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
