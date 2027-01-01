import { Fragment, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Address } from "viem";

import { clsx } from "../lib/clsx";
import { TID } from "../testids";
import { Ambient, useLang, useLens, type Lang } from "./ambient";
import { Flip, useTwistWords } from "./Flip";
import { atLeast, count, day, inBothZones, minute, money, moneyExact, percent, span, unitsText } from "./format";
import { GestureEmoji } from "./Gesture";
import { amountsIn, readRaiserWords, type MentionedAmount, type WordsPiece, type WordsReading } from "./judge";
import { Linked } from "./Linked";
import { Addr } from "./Addr";
import { useOpenOne } from "./open-one";
import type { AccountName } from "../names";
import type { RouteHand } from "./route-hands";
import { RouteBack, routeFits, type SignedRoute } from "./RouteProofs";
import { Figure, Source } from "./Source";
import { PersonDisc } from "./PersonDisc";
import { RouteShakers } from "./RouteShakers";
import { useWords } from "./words";

/** The Hand's own words, as the SDK's `readDescription` found them. */
export type HandDescription =
  /** They arrived and matched the hash Core keeps. */
  | { status: "attached"; title: string; content?: string }
  /** Core keeps a hash, and the words did not come with the link. */
  | { status: "lost" }
  /** The Hand states nothing. */
  | { status: "none" };

/**
 * The one conversion from a read description (the SDK's `readDescription` or `readDescriptionOf`,
 * or the words this device kept, as `{ status: "attached", title, content }`) to the card's. Words
 * that matched but carry no title count as not all arrived ("lost"); an empty content is left out.
 */
export function handDescriptionOf(read: { status: "none" | "attached" | "lost"; title?: string; content?: string } | undefined): HandDescription {
  if (!read || read.status === "none") return { status: "none" };
  if (read.status === "attached" && read.title !== undefined) return { status: "attached", title: read.title, ...(read.content ? { content: read.content } : {}) };
  return { status: "lost" };
}

export interface HandCardProps {
  /**
   * The Hand's state by the network's clock: the SDK's `stateAt(now)` with the latest block's
   * time. Undefined while no block has arrived: the card then shows the dates and claims
   * nothing that depends on "now". The card itself never reads a clock.
   */
  state: "open" | "expired" | "thanked" | "refunded" | undefined;
  description: HandDescription;
  /** `hands(id).reward`, in the token's smallest units. Zero is a Hand with no reward. */
  reward: bigint;
  decimals: number;
  /**
   * The Hand's token is one the build lists (`config.tokens`): its amounts are dollars. False for
   * any other token, whatever it calls itself: its amounts are written in units, never with "$".
   * Default true.
   */
  listed?: boolean;
  /** `hands(id).expiry`, in seconds. */
  expiry: number;
  /** `hands(id).closedAt`, in seconds, for a thanked or refunded Hand. */
  closedAt?: number;
  /** A refunded Hand's reward is with its raiser. "reading" while that is being read: the sentence's place then waits. False where it cannot be known, or while the reward waits in Core: the card then says the Hand closed, not that the reward went back. Default true. */
  back?: boolean | "reading";
  /**
   * The claim left at the viewer's place on the route, in basis points. With it the card says
   * "at least $28"; without it (the public view, where there is no place) that row is left out.
   */
  claimBps?: number;
  /**
   * Who reads the card. "shaker" (the default) is anyone who holds or sees the link: the rows say
   * what *you* get if you help or pass it on. "raiser" is the raiser on their own screens: Core
   * refuses their Give, so the rows speak about whoever helps, and `claimBps` (then the Hand's
   * `minClaimBps`) is labelled as the floor they set.
   */
  viewer?: "shaker" | "raiser" | "giver";
  /**
   * The Hand without its rows of terms: who asked, the words, the reward and the date. For a
   * screen where the terms no longer decide anything (thanking an answer).
   */
  short?: boolean;
  /**
   * For the viewer "giver", who has answered: one quiet line under their own beat, for what the
   * screen knows and the card does not (where the money would land, when it is not their account).
   */
  giverNote?: ReactNode;
  /**
   * For the viewer "giver" on a thanked Hand: whether the thanks went to their answer (Core's
   * `thanks(id).giveHash` is their Give's). Undefined while that is not read: the card then claims
   * neither, since a closed Hand says only that someone was thanked.
   */
  thankedYou?: boolean;
  /**
   * `hands(id).raiser`. Absent only on /raise's preview before an account is connected: the row
   * then says the address comes once one is, never a zero address.
   */
  raiser?: Address;
  /** The name of the raiser's account (names.ts), for the line over the words; "Someone" without it. */
  raiserName?: AccountName;
  /** Opens the raiser as a person (the shell's person sheet); the line over the words is then a button. */
  onRaiser?: () => void;
  /**
   * The Hand's number: the reward and the dates then open to their source, `hands(12).reward`,
   * `hands(12).expiry`, `hands(12).closedAt`. A card without it shows a Hand that is not on the
   * chain yet (the raise screen's preview), so its figures name no source and open to nothing.
   */
  handId?: bigint;
  /** The block the figures were read at: the evidence names it, and the lens shows its time. */
  block?: { number: bigint; timestamp: number };
  /** The card speaks the page's language unless told otherwise. */
  lang?: Lang;
  /** Dates are written in the reader's time zone; a fixed one is for tests and prints. */
  timeZone?: string;
  /**
   * The screen says itself, right under the card, that the network is out of reach (the Hand
   * view's line with the block it last read), so the card leaves out its own shorter one.
   */
  offlineSaid?: boolean;
  /**
   * The route this Hand came by. The card is always drawn as the route, a row for each of who asked
   * (the words, the whole reward and the date), who passed it on (one line, however many), who
   * answered, and last the viewer's place on an open Hand (the amount that reaches them, under its
   * condition) or what the Hand came to. Without `route` the card knows no route and draws the
   * raiser and the last row only.
   *
   * The lens adds to these rows and changes none: an address beside each hand (a link to the
   * chain's explorer, ui/Addr.tsx), and, given the `signed` route, a word beside it that turns the
   * row over to that hand's own signed record (ui/Flip.tsx).
   */
  route?: {
    hands: readonly RouteHand[];
    /** What each Shake kept, in the token's smallest units and in the Shakes' order (Core's own sum for each, rounded down). */
    shares?: readonly bigint[];
    onPerson?: (hand: RouteHand) => void;
    /** The signed route behind the hands: under the lens each hand turns over to its part of it. */
    signed?: SignedRoute;
    testId?: string;
  };
  /** "h1" where the card is the page's own heading (the Hand view). */
  heading?: "h1" | "h2";
  /** What follows the state line: the receipt of a thanked Hand, for one. */
  children?: ReactNode;
  className?: string;
}

/**
 * The Hand card: the top of every screen that shows a Hand. In thirty seconds it
 * says who asks for what, the reward and until when, what you get if you help and are
 * thanked, what you keep if you pass it on, and that the reward goes back if nobody is
 * thanked. Under the lens the card is the same card: each figure then opens to its source when
 * it is pressed (the reward and the dates to Core's own fields, the floor to its sum), the raiser's
 * address stands beside the line that says someone asked, and one line says the network's time.
 *
 * The title and details are the raiser's own words, which Core does not check. They stand
 * as a quotation under "Someone raised a hand:", so the form itself says whose words they are;
 * the line that says nobody checked them is drawn whenever the words give a reason for care
 * (hidden characters, or an amount that is not the reward).
 * They are drawn isolated from the card's own text, with hidden characters shown as tokens
 * and look-alikes marked, clamped behind "Read all" so the terms Core backs stay on the first
 * screen, and any amount they mention that differs from the reward is said beside them.
 * The words themselves are never altered: this is display only.
 */
export function HandCard(props: HandCardProps) {
  if (props.lang === undefined) return <Card {...props} />;
  return (
    <Ambient lang={props.lang}>
      <Card {...props} />
    </Ambient>
  );
}

/**
 * The receiver's card as a picture: an open Hand that is on no chain, as the person it reached
 * would see it (the landing's examples). It is this card and no copy of it, so what is changed on
 * the receiver's screen is changed in the picture. A picture has no clock and nothing to press:
 * no date and no row that points at one, the line that counts the Shakes does not open, the words
 * stand whole with no "Read all", the title is not a heading of the page it illustrates, and the
 * lens does not turn it, since there is no chain behind it to show.
 *
 * `shares` is what each Shake kept, in the route's order (zero for a pass that kept nothing). Each
 * must be a whole number of Core's basis points of the reward, as on a real Hand.
 */
export function HandPicture({ title, content, reward, decimals, shares, className }: { title: string; content?: string | undefined; reward: bigint; decimals: number; shares: readonly bigint[]; className?: string }) {
  const kept = shares.reduce((sum, share) => sum + share, 0n);
  return (
    <Card
      picture
      state="open"
      description={{ status: "attached", title, ...(content ? { content } : {}) }}
      reward={reward}
      decimals={decimals}
      expiry={0}
      claimBps={reward > 0n ? Number(((reward - kept) * 10_000n) / reward) : 10_000}
      route={{ hands: [{ role: "raiser" }, ...shares.map((): RouteHand => ({ role: "shaker" }))], shares }}
      {...(className ? { className } : {})}
    />
  );
}

function Card({ state, description, reward, decimals, listed = true, expiry, closedAt, back = true, claimBps, viewer = "shaker", short = false, giverNote, thankedYou, raiser, raiserName, onRaiser, handId, block, timeZone, offlineSaid, route, heading = "h2", children, className, picture = false }: HandCardProps & { picture?: boolean }) {
  const lang = useLang();
  const lens = useLens() && !picture;
  const kit = useWords();
  const words = kit.hand;
  // The words the raiser reads on their own screens (viewer "raiser"); undefined for anyone else.
  const own = viewer === "raiser" ? words.raiser : undefined;
  const titleId = useId();
  const twist = useTwistWords();
  const rewardSource = useOpenOne();
  const expirySource = useOpenOne();
  const closedSource = useOpenOne();
  const floorSource = useOpenOne();
  // A picture's title is the raiser's line in an illustration, not a heading of the page around it.
  const Heading = (picture ? "p" : heading) as typeof heading;
  const attached = description.status === "attached" ? description : undefined;
  // The raiser's words as drawn: read once, for the words and for the note on what they hide.
  const raiserWords = useMemo(
    () => (attached ? { title: readRaiserWords(attached.title), content: attached.content ? readRaiserWords(attached.content) : undefined } : undefined),
    [attached?.title, attached?.content],
  );
  const found = raiserWords ? [...new Set([...raiserWords.title.found, ...(raiserWords.content?.found ?? [])])] : [];
  // Amounts the words mention that are not the reward Core holds.
  const otherAmounts = useMemo(() => (attached ? amountsBesides(attached.title, attached.content, reward, decimals) : []), [attached?.title, attached?.content, reward, decimals]);
  // The words give a reason for care: then the card says they are the raiser's and not checked.
  const wary = found.length > 0 || otherAmounts.length > 0;

  const funded = reward > 0n;
  // "29 Jan" stays on one line: a date cut from its month reads as two facts.
  const until = day(expiry, lang, timeZone).replace(" ", " ");
  const closedOn = closedAt ? day(closedAt, lang, timeZone) : until;
  // Core rounds every Shake's share down and leaves the dust to the giver: the least is the ceiling.
  const floor = claimBps !== undefined ? atLeast(reward, claimBps) : undefined;
  // Only a Hand with a number was read from the chain; a preview has no source to open. In the
  // calm view no figure opens: the amounts and dates are plain words there.
  const figures = handId !== undefined && lens;

  const when = picture ? undefined : state === "open" ? around(words.openUntil) : state === undefined ? around(words.until) : state === "expired" ? around(words.wasOpenUntil) : undefined;
  const closedSentence = state === "thanked" ? around(words.thanked) : state === "refunded" ? around(funded && back ? words.refunded : words.closed) : undefined;
  const amount = money(reward, decimals, lang, { listed });
  // The least a giver gets: every digit below a cent (floorAmount), said as the floor the raiser set on their own screens.
  const floorMoney = floor === undefined ? "" : floorAmount(floor, decimals, lang, listed);
  const floorText = floor === undefined ? "" : own ? own.floor(floorMoney, percent(claimBps ?? 0, lang)) : words.atLeast(floorMoney);
  const ifHelp = own ? own.ifHelp : words.ifHelp;
  // Whoever holds or sees the link: the message says the amount and the screen's own lines say
  // what passing on means, so the card keeps only what neither says.
  const brief = !own;
  // Passes before this place kept a share: the amber amount is then what reaches whoever helps
  // from here, and the whole reward stands at the raiser.
  const reaches = brief && funded && floor !== undefined && floor < reward;

  // What each figure rests on, opened under the figure that was pressed.
  const rewardBlock =
    figures && rewardSource.open ? (
      <Source id={rewardSource.id} from="chain" block={block?.number} name="reward">
        <span className="ah-meta ah-meta--exact">
          hands({handId.toString()}).reward = {reward.toString()}
        </span>
        <span className="ah-meta ah-meta--exact">
          {reward.toString()} / 10^{decimals} = {unitsText(reward, decimals)}
        </span>
      </Source>
    ) : null;
  const floorBlock =
    lens && floor !== undefined && floorSource.open ? (
      <Source id={floorSource.id} from="here" name="floor">
        <span className="ah-meta">{own ? own.floorWhy : words.floorWhy}</span>
        <span className="ah-meta ah-meta--exact">⌈reward × claimBps / 10 000⌉</span>
        <span className="ah-meta ah-meta--exact">
          ⌈{unitsText(reward, decimals)} × {claimBps} / 10 000⌉ = {unitsText(floor, decimals)}
        </span>
      </Source>
    ) : null;

  const flags = (
    <>
      {description.status === "lost" ? <p className="ah-note">{words.lost}</p> : null}
      {found.length > 0 ? (
        <p className="ah-raiser__flag" data-testid={TID.kit.handHiddenChars} data-value={found.join(" ")}>
          {words.hiddenChars}
        </p>
      ) : null}
      {otherAmounts.length > 0 ? <AmountFlag differing={otherAmounts} reward={reward} decimals={decimals} listed={listed} /> : null}
    </>
  );
  // The line over the words says who asked, and under the lens the address stands beside it: the
  // row stands only to say the address comes once an account is connected.
  const foot = raiser ? null : (
    <div className="ah-hand__foot" data-raiser="later">
      <span className="ah-label">{own ? own.askedBy : words.askedBy}</span>
      <span className="ah-label">{words.askedByLater}</span>
    </div>
  );
  // Who asks, by name where the account has one here. A name worked out from the address has its mark beside it.
  const lead = (line: "intro" | "bare"): ReactNode => {
    if (own) return own[line];
    if (!raiserName) return words[line];
    const [before, after] = around(line === "intro" ? words.introOf : words.bareOf);
    return (
      <>
        {before}
        {raiserName.source === "address" ? <PersonDisc address={raiser} size={20} className="ah-route__mark" /> : null}
        {raiserName.name}
        {after}
      </>
    );
  };

  const hands = route?.hands ?? [];
  const shakers = hands.filter((hand) => hand.role === "shaker" && !hand.dropped);
  const giver = hands.find((hand) => hand.role === "giver" && !hand.dropped);
  // The signed route stands behind exactly these hands: under the lens each address turns over to its record.
  const signed = lens && routeFits(hands, route?.signed) ? route?.signed : undefined;
  const kept = reaches ? floorAmount(reward - floor!, decimals, lang, listed) : undefined;
  const shares = route?.shares?.map((share) => (share > 0n ? floorAmount(share, decimals, lang, listed) : undefined));
  // The viewer has a place on the route when they hold a link that can still be passed or answered.
  // Whoever has answered stands at the giver's beat instead: the card says there what would reach them.
  const answered = viewer === "giver";
  const you = !own && !answered && claimBps !== undefined && (state === "open" || state === undefined);
  // Whom it came through: the last Shake's signer, where one signed and has a name, or the open list the raiser put it in. A link with no
  // Shake came straight from the raiser. Anything else says only that it arrived.
  const nearest = shakers[shakers.length - 1];
  const through = nearest?.name && !nearest.ours && (nearest.account || nearest.nameFrom === "list") ? around(kit.route.through) : undefined;
  const nearestName = nearest?.name ? (
    <>
      {nearest.nameFrom === "address" ? <PersonDisc address={nearest.account} size={20} className="ah-route__mark" /> : null}
      {nearest.another ? kit.routeProofs.another(nearest.name) : nearest.name}
    </>
  ) : null;
  const direct = hands.length > 0 && shakers.length === 0;
  const endUnread = state === "refunded" && funded && back === "reading";
  const over = state === "expired" || closedSentence !== undefined;
  // Each fact stands once. The whole reward is said at the raiser unless the viewer's own beat
  // shows that very amount (nothing was kept on the way); the date stands at the raiser, with how
  // far off it is by the chain's clock, and the row about nobody being thanked points back at it.
  const whole = !(you || answered) || reaches;
  const ahead = block && state === "open" && expiry > block.timestamp ? span(block.timestamp, expiry, lang, timeZone) : undefined;
  const far = block && state === "open" && expiry > block.timestamp ? (ahead ? words.inTime(ahead) : words.soon) : undefined;
  // Under the lens: the raiser's address beside the line over the words, and beside it the word
  // that turns the row over to the Hand's terms.
  const raiserAddress =
    lens && raiser ? (
      <>
        <Addr address={raiser} />
        {signed ? <Flip className="ah-route__turn" front={twist.record} backLabel={twist.backOfRaiser} back={() => <RouteBack route={signed} hand={hands[0]!} place={0} />} /> : null}
      </>
    ) : null;
  /** The amount on amber, with what it is: at the viewer's beat or the giver's. */
  const plate = (what: ReactNode, extra?: ReactNode) => (
    <p className="ah-hand__money" data-plate={funded ? (reaches ? "reaches" : "reward") : "none"}>
      {funded ? (
        <span className="ah-hand__sum">
          {figures ? (
            <Figure source={reaches ? floorSource : rewardSource} className="ah-marker">
              {reaches ? floorMoney : amount}
            </Figure>
          ) : (
            <span className="ah-marker">{reaches ? floorMoney : amount}</span>
          )}
        </span>
      ) : null}
      {funded ? " " : null}
      <span className="ah-hand__terms">
        <span className="ah-hand__what">{what}</span>
        {extra}
      </span>
    </p>
  );
  // The amber amount's source opens under it; with the whole reward said at the raiser, the reward's opens there.
  const underPlate = reaches ? floorBlock : whole ? null : rewardBlock;

  return (
    <article className={clsx("ah-hand ah-hand--route", className)} aria-labelledby={titleId} data-state={state ?? "unknown"} data-funded={funded} data-viewer={viewer}>
      <ol className="ah-route" data-testid={route?.testId ?? TID.kit.route} data-value={hands.length} data-flippable={signed ? "true" : undefined}>
        <li className="ah-route__row" data-role="raiser">
          <span className="ah-route__node">
            <GestureEmoji kind="raise" still={state !== undefined && state !== "open"} className="ah-route__gesture" />
          </span>
          <div className="ah-route__body">
            {description.status === "attached" && raiserWords ? (
              <RaiserWords
                title={description.title}
                content={description.content}
                reading={raiserWords}
                titleId={titleId}
                heading={Heading}
                intro={lead("intro")}
                beside={raiserAddress}
                label={wary ? (own ? own.wordsLabel : words.wordsLabel) : undefined}
                onRaiser={onRaiser}
                whole={picture}
              />
            ) : (
              <>
                <Heading id={titleId} className="ah-hand__title ah-route__bare">
                  {lead("bare")}
                </Heading>
                {raiserAddress}
              </>
            )}
            {flags}
            {/* With no date (a picture) and the whole reward said at the reader's own beat, the line has nothing to say. */}
            {whole || when ? (
              <p className="ah-route__quiet ah-route__terms">
                {whole ? (
                  <span data-testid={TID.kit.routeWhole}>
                    {funded ? (
                      figures ? (
                        <>
                          {around(kit.route.reward)[0]}
                          <Figure source={rewardSource}>{amount}</Figure>
                          {around(kit.route.reward)[1]}
                        </>
                      ) : (
                        kit.route.reward(amount)
                      )
                    ) : (
                      words.noReward
                    )}
                  </span>
                ) : null}
                {whole && when ? <span aria-hidden="true"> · </span> : null}
                {when ? (
                  <span className="ah-route__when">
                    {when[0]}
                    {figures ? <Figure source={expirySource}>{until}</Figure> : until}
                    {when[1]}
                    {far ? <span data-testid={TID.kit.routeFar}>, {far}</span> : null}
                  </span>
                ) : null}
              </p>
            ) : null}
            {whole ? rewardBlock : null}
            {figures && when && expirySource.open ? <DateSource id={expirySource.id} field="expiry" handId={handId} seconds={expiry} timeZone={timeZone} block={block?.number} /> : null}
          </div>
        </li>
        {shakers.length > 0 ? <RouteShakers hands={shakers} kept={kept} shares={shares} onPerson={route?.onPerson} fixed={picture} route={signed} /> : null}
        {giver ? (
          <li className="ah-route__row" data-role="giver">
            <span className="ah-route__node">
              <GestureEmoji kind="give" still className="ah-route__gesture" />
            </span>
            <div className="ah-route__body">
              <div className="ah-route__who-line">
                {route?.onPerson && giver.address ? (
                  <button type="button" className="ah-person-link ah-route__answered" data-testid={TID.kit.routePerson} onClick={() => route.onPerson!(giver)}>
                    {kit.route.answered}
                  </button>
                ) : (
                  <p className="ah-route__answered">{answered ? kit.route.yourAnswer : kit.route.answered}</p>
                )}
                {lens && giver.address ? <Addr address={giver.address} /> : null}
                {lens && giver.address && signed ? <Flip className="ah-route__turn" front={twist.record} backLabel={twist.backOfGive} back={() => <RouteBack route={signed} hand={giver} place={shakers.length + 1} />} /> : null}
              </div>
              {/* The giver's own view: what reaches them, on amber, and on what condition. */}
              {answered && claimBps !== undefined && (state !== "thanked" || thankedYou === true) ? plate(funded ? (state === "thanked" ? kit.route.thankedYou : kit.route.ifThanked) : words.noReward) : null}
              {answered && claimBps !== undefined && (state !== "thanked" || thankedYou === true) ? underPlate : null}
              {answered && state === "thanked" && thankedYou === false ? <p className="ah-route__quiet" data-testid={TID.kit.thankedOther}>{kit.route.thankedOther}</p> : null}
              {answered && giverNote ? <p className="ah-route__quiet">{giverNote}</p> : null}
            </div>
          </li>
        ) : null}
        {you ? (
          <li className="ah-route__row" data-role="you">
            <span className="ah-route__node" aria-hidden="true">
              <i className="ah-route__dot" />
            </span>
            <div className="ah-route__body">
              <p className="ah-route__you" data-testid={TID.kit.routeYou} data-through={through ? nearest!.account : direct ? "raiser" : undefined}>
                {through ? (
                  <>
                    {through[0]}
                    {route?.onPerson ? (
                      <button type="button" className="ah-person-link ah-route__through" data-testid={TID.kit.routeThrough} onClick={() => route.onPerson!(nearest!)}>
                        {nearestName}
                      </button>
                    ) : (
                      <span className="ah-route__through" data-testid={TID.kit.routeThrough}>
                        {nearestName}
                      </span>
                    )}
                    {through[1]}
                    {lens ? (
                      <>
                        {" "}
                        <Addr address={(nearest!.account ?? nearest!.address)!} />
                      </>
                    ) : null}
                  </>
                ) : direct ? (
                  kit.route.direct
                ) : (
                  kit.route.you
                )}
              </p>
              {/* What reaches the viewer if they help, on amber; the whole it is part of stands at the raiser. */}
              {plate(
                funded ? (state === "open" ? ifHelp : words.rewardWord) : words.noReward,
                // With no row for those who passed it on, what they kept is said here.
                reaches && shakers.length === 0 ? (
                  <>
                    <span className="sr-only"> · </span>
                    <span className="ah-hand__of" data-testid={TID.kit.handOfWhole}>
                      {words.ofWhole(amount, kept!)}
                    </span>
                  </>
                ) : null,
              )}
              {underPlate}
            </div>
          </li>
        ) : null}
        {over ? (
          <li className="ah-route__row" data-role="end">
            <span className="ah-route__node" aria-hidden="true">
              <i className="ah-route__dot" />
            </span>
            <div className="ah-route__body ah-route__end">
              {state === "expired" ? (
                <>
                  <p className="ah-hand__state">{words.expired}</p>
                  <p className="ah-label">{funded ? (own ? own.refund : words.refund) : words.closeNow}</p>
                </>
              ) : endUnread && closedSentence ? (
                // The sentence's place, as tall as its words make it here, with a bar for a line, as the card's outline has while the link is being checked.
                <p className="ah-hand__state relative" aria-busy="true">
                  <span className="invisible" aria-hidden="true">
                    {closedSentence[0]}
                    {closedOn}
                    {closedSentence[1]}
                  </span>
                  <span className="absolute left-0 top-0 h-7 w-4/5 rounded-[var(--r-bar)] bg-[var(--ink-a10)]" />
                </p>
              ) : closedSentence ? (
                <>
                  <p className="ah-hand__state">
                    {closedSentence[0]}
                    {/* A closed Hand whose closing second did not come along says the day and opens nothing. */}
                    {figures && closedAt ? <Figure source={closedSource}>{closedOn}</Figure> : closedOn}
                    {closedSentence[1]}
                  </p>
                  {figures && closedAt && closedSource.open ? <DateSource id={closedSource.id} field="closedAt" handId={handId} seconds={closedAt} timeZone={timeZone} block={block?.number} /> : null}
                </>
              ) : null}
            </div>
          </li>
        ) : null}
      </ol>
      {state === undefined && !offlineSaid ? <p className="ah-note">{words.noClock}</p> : null}
      {/* What happens if: the lens's, with Core's floor in it. In plain words each is said where it is
          decided (the share on /shake, who decides on /give, the reward back at the date on /raise
          and on a Hand whose time is up), so the calm card is who asked, what, and what reached the reader (docs/phone.md). */}
      {state === "open" && !picture && !short && lens ? (
        <dl className="ah-hand__rows">
          {funded && floor !== undefined && own ? (
            <div className="ah-hand__row">
              <dt>{ifHelp}</dt>
              <dd data-open={lens && floorSource.open}>
                {lens ? <Figure source={floorSource}>{floorText}</Figure> : floorText}
                {floorBlock}
              </dd>
            </div>
          ) : null}
          {/* With a reward, what passing on means is the Shake screen's to say. With none, the card
              has no row about a share: there is none to speak of. */}
          {brief || !funded ? null : (
            <div className="ah-hand__row">
              <dt>{own ? own.ifShake : words.ifShake}</dt>
              <dd>{own ? own.keepShare : words.keepShare}</dd>
            </div>
          )}
          <div className="ah-hand__row">
            <dt>{own ? own.ifNobodyThen : words.ifNobodyThen}</dt>
            <dd>{funded ? (own ? own.goesBack : words.goesBack) : words.closes}</dd>
          </div>
        </dl>
      ) : null}
      {children}
      {picture ? null : foot}
      {lens && block ? (
        <p className="ah-meta ah-hand__clock" data-testid={TID.kit.handClock}>
          {words.networkTime}: {words.block} {count(block.number)}, {minute(block.timestamp, lang, timeZone)}
        </p>
      ) : null}
    </article>
  );
}

/**
 * A sentence written around one value, cut where the value stands, so the card can set a
 * figure there: "open until {20 Dec}" gives ["open until ", ""].
 */
function around(sentence: (value: string) => string): readonly [string, string] {
  const cut = "\u0000";
  const text = sentence(cut);
  const at = text.indexOf(cut);
  return at < 0 ? [text, ""] : [text.slice(0, at), text.slice(at + cut.length)];
}

/**
 * What a date on the card opens to: Core's own field with the second it holds, then that second
 * as a date and time in the reader's zone and in UTC.
 */
function DateSource({ id, field, handId, seconds, timeZone, block }: { id: string; field: "expiry" | "closedAt"; handId: bigint | undefined; seconds: number; timeZone: string | undefined; block: bigint | undefined }) {
  const lang = useLang();
  return (
    <Source id={id} from="chain" block={block} name={field}>
      <span className="ah-meta ah-meta--exact">
        hands({handId?.toString()}).{field} = {seconds}
      </span>
      {inBothZones(seconds, lang, timeZone).map((line) => (
        <span key={line} className="ah-meta ah-meta--exact">
          {line}
        </span>
      ))}
    </Source>
  );
}

// ── The raiser's words ───────────────────────────────────────────────────

/** Whether words run straight on into this next piece: not at the end, nor where it is a line or paragraph separator. */
function goesOn(next: WordsPiece | undefined): boolean {
  return next !== undefined && !(next.kind === "hidden" && (next.name === "LS" || next.name === "PS"));
}

/**
 * The raiser's text, shown and never altered: isolated from the text around it (`<bdi>`, so a
 * direction control inside cannot turn the card's own words), with each invisible or
 * direction-changing character drawn as a small token such as ⟨RLO⟩ in place of the character
 * itself, and look-alike words and digits marked. For any screen that shows a raiser's words.
 *
 * `links`: an address written out in the plain stretches of the text is a link (ui/Linked.tsx).
 * Only there: a stretch ends at every token and every marked word, and an address that runs on
 * into one is cut there, so it is no link. Not for a title, which may stand inside a row that is
 * itself a link.
 */
export function RaiserText({ text, reading, block = false, links = false }: { text: string; reading?: WordsReading; block?: boolean; links?: boolean }) {
  const words = useWords().hand;
  const read = useMemo(() => reading ?? readRaiserWords(text), [reading, text]);
  return (
    <bdi dir="auto" className="ah-raiser__text">
      {read.pieces.map((piece, index) => {
        if (piece.kind === "text") return <Fragment key={index}>{links ? <Linked text={piece.text} goesOn={goesOn(read.pieces[index + 1])} /> : piece.text}</Fragment>;
        if (piece.kind === "hidden") {
          const breaks = block && (piece.name === "LS" || piece.name === "PS");
          return (
            <span key={index}>
              <span
                className={clsx("ah-hidden", piece.direction && "ah-hidden--direction")}
                title={words.hiddenToken(piece.name)}
                data-char={`U+${piece.char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`}
              >
                ⟨{piece.name}⟩
              </span>
              {breaks ? "\n" : null}
            </span>
          );
        }
        return (
          <span key={index} className="ah-odd" data-why={piece.why} title={piece.why === "compat" ? words.compat : words.mixedScript}>
            {piece.text}
          </span>
        );
      })}
    </bdi>
  );
}

/** Title and details: labelled as the raiser's, clamped to a few lines until "Read all". */
function RaiserWords({
  title,
  content,
  reading,
  titleId,
  heading: Heading,
  intro,
  beside,
  label,
  onRaiser,
  whole = false,
}: {
  /** The words stand whole: nothing is clamped and there is no "Read all" (a picture has nothing to press). */
  whole?: boolean;
  title: string;
  content?: string;
  reading: { title: WordsReading; content?: WordsReading | undefined };
  titleId: string;
  heading: "h1" | "h2";
  /** The line over the words: the shaker's, or the raiser's own on their screens. */
  intro: ReactNode;
  /** What the lens sets beside that line: the raiser's address. */
  beside: ReactNode;
  /** Whose words these are, and that nobody checked them; left out where the bubble says enough. */
  label: string | undefined;
  /** Opens the raiser as a person; the line over the words is then a button. */
  onRaiser: (() => void) | undefined;
}) {
  const words = useWords().hand;
  const titleRead = reading.title;
  const contentRead = reading.content;
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const contentRef = useRef<HTMLParagraphElement>(null);
  const wordsId = useId();

  // Whether the clamp hides anything: measured, so "Read all" shows only when there is more.
  useLayoutEffect(() => {
    if (open || whole) return;
    const measure = () => {
      // A clamp hides at least one whole line; a few pixels more are the glyphs' own overhang.
      const cut = [titleRef.current, contentRef.current].some((node) => !!node && node.scrollHeight - node.clientHeight > 8);
      setLong(cut);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    for (const node of [titleRef.current, contentRef.current]) if (node) observer.observe(node);
    void document.fonts?.ready.then(measure);
    return () => observer.disconnect();
  }, [open, whole, title, content]);
  const clamped = !open && !whole;

  return (
    <div className="ah-raiser" id={wordsId} data-open={open ? "true" : "false"}>
      <div className="ah-hand__lead">
        {onRaiser ? (
          <button type="button" className="ah-hand__intro ah-person-link" data-testid={TID.kit.handRaiser} onClick={onRaiser}>
            {intro}
          </button>
        ) : (
          <span className="ah-hand__intro">{intro}</span>
        )}
        {beside}
      </div>
      {/* The raiser's words are a message from a person: in the reader's own device font, under the line that says who asks. */}
      <div className="ah-raiser__words">
        <Heading id={titleId} ref={titleRef} className={clsx("ah-hand__title", clamped && "ah-clamp ah-clamp--title")}>
          <RaiserText text={title} reading={titleRead} />
        </Heading>
        {content && contentRead ? (
          <p ref={contentRef} className={clsx("ah-hand__content", clamped && "ah-clamp ah-clamp--content")}>
            <RaiserText text={content} reading={contentRead} block links />
          </p>
        ) : null}
        {long || open ? (
          <button type="button" className="ah-raiser__more" aria-expanded={open} aria-controls={wordsId} data-testid={TID.kit.handReadAll} onClick={() => setOpen(!open)}>
            {open ? words.readLess : words.readAll}
          </button>
        ) : null}
      </div>
      {label ? (
        <p className="ah-raiser__label" data-testid={TID.kit.handWordsLabel}>
          {label}
        </p>
      ) : null}
    </div>
  );
}

/** The amounts the raiser's words mention that are not the reward Core holds, each once. */
function amountsBesides(title: string, content: string | undefined, reward: bigint, decimals: number): MentionedAmount[] {
  const all: MentionedAmount[] = [...amountsIn(title, decimals), ...(content ? amountsIn(content, decimals) : [])];
  const seen = new Set<bigint>();
  return all.filter((found) => found.amount !== reward && !seen.has(found.amount) && seen.add(found.amount));
}

/** Amounts the words mention that are not the reward Core holds, said beside the words. */
function AmountFlag({ differing, reward, decimals, listed }: { differing: MentionedAmount[]; reward: bigint; decimals: number; listed: boolean }) {
  const lang = useLang();
  const words = useWords().hand;
  // What the words said stays in their own terms (dollars, as written); only the reward Core holds follows the token.
  const shown = differing.slice(0, 3).map((found) => money(found.amount, decimals, lang));
  const list = new Intl.ListFormat(lang === "ru" ? "ru" : "en", { type: "conjunction" }).format(shown);
  return (
    <p className="ah-raiser__flag ah-raiser__flag--amount" data-testid={TID.kit.handAmountFlag} data-value={differing.map((found) => unitsText(found.amount, decimals)).join(" ")}>
      {reward > 0n ? words.amountFlag(list, money(reward, decimals, lang, { listed })) : words.amountFlagNone(list)}
    </p>
  );
}

/**
 * The least a giver gets, as the card says it: cents when it is a cent or more (cut down, so
 * still a floor), every digit below a cent, never "at least under $0.01".
 */
function floorAmount(floor: bigint, decimals: number, lang: Lang, listed = true): string {
  return floor > 0n && floor * 100n < 10n ** BigInt(decimals) ? moneyExact(floor, decimals, lang, listed) : money(floor, decimals, lang, { listed });
}
