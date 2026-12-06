import { handHash, readHand, type Hand, type SignedGive, type SignedShake } from "@ahand/sdk";
import type { Address } from "viem";

import { clsx } from "../lib/clsx";
import type { RouteHand } from "./route-hands";
import { Flip, useTwistWords } from "./Flip";
import { Addr } from "./Addr";
import { count, money, percent } from "./format";
import { GestureEmoji } from "./Gesture";
import { GiveBack } from "./GiveBack";
import { coreAnswer, Exact, Fact, ProofBody, ShakeBack, useProof } from "./ShakeBack";
import { useLang, useLens } from "./ambient";
import { useWords } from "./words";
import { TID } from "../testids";

/**
 * The signed route behind the hands, for the back of each card. When it is given and its
 * length matches the hands (the raiser, one per Shake, and the giver when a Give ends it),
 * every hand turns over.
 */
export interface SignedRoute {
  chainId: number;
  core: Address;
  hand: Hand;
  signedShakes: SignedShake[];
  signedGive?: SignedGive;
  /** The reward now and the token's decimals, for a share written as money. */
  reward?: bigint;
  decimals?: number;
}

export interface RouteProofsProps {
  /** Oldest first: the raiser, then each hand so far. */
  hands: RouteHand[];
  route?: SignedRoute;
  /** A last beat for the viewer, where the route has reached them: "It reached you". */
  you?: boolean;
  /** Opens a hand's person (the shell's person sheet) for a hand whose address is known, where hands do not turn (the calm view). */
  onPerson?: (hand: RouteHand) => void;
  className?: string;
}

const GESTURE = { raiser: "raise", shaker: "shake", giver: "give" } as const;

/** Whether the route stands behind exactly these hands, so each row can turn to its own part. */
export function routeFits(hands: readonly RouteHand[], route: SignedRoute | undefined): route is SignedRoute {
  if (!route) return false;
  const signed = hands.filter((hand) => !hand.dropped);
  const expected = 1 + route.signedShakes.length + (route.signedGive ? 1 : 0);
  if (signed.length !== expected || signed[0]?.role !== "raiser") return false;
  return signed.every((hand, index) => (index === 0 ? hand.role === "raiser" : index <= route.signedShakes.length ? hand.role === "shaker" : hand.role === "giver"));
}

/** Each hand's place on the signed route (the raiser 0, Shake i at i + 1), or undefined for a dropped one. */
function placesOf(hands: readonly RouteHand[]): (number | undefined)[] {
  let place = 0;
  return hands.map((hand) => (hand.dropped ? undefined : place++));
}

/**
 * The route as people, hand by hand: the route every Hand's card is drawn as (design/talk.css,
 * `.ah-route`), one row for each hand, the raiser on top. It is the one way a route is drawn: there
 * is no second, sideways drawing of it.
 *
 * Under the lens each hand is named by its address, a link to the chain's explorer (ui/Addr.tsx),
 * and, given the signed route, a word beside it turns the row over (ui/Flip.tsx): the raiser's back
 * holds the Hand's terms, a Shake's back its Shake, the giver's back its Give, each checked when
 * it turns. The turning and the addresses are proof: in the calm view the hands are named in words
 * ("the asker", "someone", or a proved name) and do not turn; one whose address is known opens its
 * person instead.
 *
 * A shaker that a later, re-signed route left out stands crossed out at its place, with the share
 * it had kept: it never turns and is not counted.
 */
export type { LeftOut, RouteHand } from "./route-hands";

export function RouteProofs({ hands, route, you = false, onPerson, className }: RouteProofsProps) {
  const words = useWords();
  const twist = useTwistWords();
  const lens = useLens();
  // The mod's share (route-hands.ts `mod`) is shown, never counted as a hand.
  const soFar = words.routeProofs.count(hands.filter((hand) => !hand.dropped && !hand.mod).length);
  const flips = lens && routeFits(hands, route);
  const places = placesOf(hands);
  return (
    <ol className={clsx("ah-route ah-route--proofs", className)} aria-label={soFar} data-flippable={flips ? "true" : undefined}>
      {hands.map((hand, index) => {
        const named = hand.name ? (
          <span className="ah-route-proofs__name">{hand.name}</span>
        ) : hand.address && lens ? (
          <Addr address={hand.address} className="ah-route-proofs__name" />
        ) : (
          <span className="ah-route-proofs__name">{hand.role === "raiser" ? words.routeProofs.raiser : hand.mod ? words.routeProofs.mod : words.routeProofs.someone}</span>
        );
        const face = (
          <span className="ah-route-proofs__hand">
            <span className="sr-only">{words.routeProofs[hand.role]}: </span>
            {hand.dropped ? <s className="ah-route-proofs__dropped">{named}</s> : named}
            {hand.dropped ? (
              <>
                {hand.dropped.margin ? <s className="ah-route-proofs__dropped ah-route-proofs__margin">{hand.dropped.margin}</s> : null}
                <span className="sr-only">, {words.routeProofs.dropped}</span>
              </>
            ) : null}
            {hand.flag === "raiser" ? (
              <span className="ah-route-proofs__flag" data-testid={TID.kit.routeFlag}>
                {words.routeProofs.raiserOwn}
              </span>
            ) : null}
          </span>
        );
        const place = places[index];
        return (
          <li key={index} className="ah-route__row" data-role={hand.role} data-dropped={hand.dropped ? "true" : undefined} data-flag={hand.flag}>
            <span className="ah-route__node">
              <GestureEmoji kind={GESTURE[hand.role]} still className="ah-route__gesture" />
            </span>
            <div className="ah-route__body">
              {flips && place !== undefined ? (
                <div className="ah-route__who-line">
                  {face}
                  <Flip className="ah-route__turn" front={twist.record} backLabel={hand.role === "raiser" ? twist.backOfRaiser : hand.role === "giver" ? twist.backOfGive : twist.backOfShake} back={() => <RouteBack route={route} hand={hand} place={place} />} />
                </div>
              ) : onPerson && hand.address && !hand.dropped && !lens ? (
                // In the calm view a hand does not turn; one whose address is known opens its person.
                // Under the lens the address is itself a link, which cannot stand in a button.
                <button type="button" className="ah-person-link ah-route-proofs__person" data-testid={TID.kit.routeProofsPerson} onClick={() => onPerson(hand)}>
                  {face}
                </button>
              ) : (
                face
              )}
            </div>
          </li>
        );
      })}
      {you ? (
        <li className="ah-route__row" data-role="you">
          <span className="ah-route__node" aria-hidden="true">
            <i className="ah-route__dot" />
          </span>
          <div className="ah-route__body">
            <p className="ah-route__you">{words.route.you}</p>
          </div>
        </li>
      ) : null}
    </ol>
  );
}

/**
 * What a hand on the signed route turns over to: the raiser's the Hand's terms, a Shake's its Shake,
 * the giver's its Give. `place` is the hand's place on the signed route (the raiser 0, Shake i at i + 1).
 */
export function RouteBack({ route, hand, place }: { route: SignedRoute; hand: RouteHand; place: number }) {
  const words = useWords();
  return (
    <>
      {hand.flag === "raiser" ? <p className="ah-back__flag">{words.routeProofs.raiserOwnWhy}</p> : null}
      {hand.role === "raiser" ? <TermsBack route={route} /> : hand.role === "giver" ? <GiveBack route={route} /> : <ShakeBack route={route} position={place - 1} />}
    </>
  );
}

/**
 * The raiser's back: the Hand's terms, which every Shake and the Give carry inside what they
 * seal (EIP-712 `Hand`), and Core's `hands(id)` read at a named block to show the same terms.
 */
function TermsBack({ route }: { route: SignedRoute }) {
  const twist = useTwistWords();
  const lang = useLang();
  const { hand } = route;
  const proof = useProof(
    `terms:${route.chainId}:${route.core}:${hand.handId}:${hand.rootKey}`,
    async (client) => {
      let same: boolean | undefined;
      const answer = await coreAnswer(client, "hands(id)", async (pinned) => {
        const read = await readHand(pinned, route.core, hand.handId);
        same =
          read.hand.raiser.toLowerCase() === hand.raiser.toLowerCase() &&
          read.hand.token.toLowerCase() === hand.token.toLowerCase() &&
          read.hand.rootKey.toLowerCase() === hand.rootKey.toLowerCase() &&
          read.hand.payoutGasK === hand.payoutGasK &&
          read.hand.minClaimBps === hand.minClaimBps &&
          read.hand.dataHash.toLowerCase() === hand.dataHash.toLowerCase();
        return undefined;
      });
      const after =
        same === undefined ? undefined : (
          <p className="ah-back__verdict" data-testid={TID.twist.match} data-status={same ? "match" : "differ"}>
            <span aria-hidden="true">{same ? "✓ " : "✗ "}</span>
            {same ? twist.termsMatch : twist.termsDiffer}
          </p>
        );
      return { steps: [], answer, after };
    },
    route.chainId,
  );
  return (
    <div className="ah-back" lang={lang}>
      <p className="ah-back__label">{twist.terms}</p>
      <dl className="ah-back__facts">
        <Fact core label="handId" testId={TID.twist.hand} value={hand.handId.toString()}>
          {count(hand.handId)}
        </Fact>
        <Fact core label="raiser">
          <Exact>{hand.raiser}</Exact>
        </Fact>
        <Fact core label="token">
          <Exact>{hand.token}</Exact>
        </Fact>
        <Fact core label="rootKey">
          <Exact>{hand.rootKey}</Exact>
        </Fact>
        <Fact core label="payoutGasK">{count(hand.payoutGasK)}</Fact>
        <Fact core label="minClaimBps">
          {count(hand.minClaimBps)} · {percent(hand.minClaimBps, lang)}
        </Fact>
        <Fact core label="dataHash">
          <Exact>{hand.dataHash}</Exact>
        </Fact>
        <Fact core label="handHash">
          <Exact>{handHash(hand)}</Exact>
        </Fact>
        <Fact label={twist.rewardNow}>
          {route.reward === undefined || route.decimals === undefined ? "—" : route.reward === 0n ? twist.noReward : money(route.reward, route.decimals, lang, { cents: true })}
        </Fact>
      </dl>
      <ProofBody proof={proof} sentence={() => ""} checks={false} />
    </div>
  );
}
