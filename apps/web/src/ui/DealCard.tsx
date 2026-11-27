import { Fragment, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Address } from "viem";

import { clsx } from "../lib/clsx";
import { TID } from "../testids";
import { Ambient, useLang, useLens, type Lang } from "./ambient";
import { Flip, useTwistWords } from "./Flip";
import { atLeast, count, day, inBothZones, minute, money, moneyExact, percent, span, unitsText } from "./format";
import { GestureEmoji } from "./Gesture";
import { Identity } from "./Identity";
import { amountsIn, readAskerWords, type MentionedAmount, type WordsReading } from "./judge";
import { Addr } from "./Addr";
import { useOpenOne } from "./open-one";
import type { RailHand } from "./rail";
import { RouteBack, routeFits, type RailRoute } from "./RouteProofs";
import { Source } from "./Source";
import { SpinePassers } from "./Spine";
import { useWords } from "./words";

/** The Hand's own words, as the SDK's `readDescription` found them. */
export type DealDescription =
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
export function dealDescriptionOf(read: { status: "none" | "attached" | "lost"; title?: string; content?: string } | undefined): DealDescription {
  if (!read || read.status === "none") return { status: "none" };
  if (read.status === "attached" && read.title !== undefined) return { status: "attached", title: read.title, ...(read.content ? { content: read.content } : {}) };
  return { status: "lost" };
}

export interface DealCardProps {
  /**
   * The Hand's state by the network's clock: the SDK's `stateAt(now)` with the latest block's
   * time. Undefined while no block has arrived: the card then shows the dates and claims
   * nothing that depends on "now". The card itself never reads a clock.
   */
  state: "open" | "expired" | "thanked" | "refunded" | undefined;
  description: DealDescription;
  /** `hands(id).reward`, in the token's smallest units. Zero is a Hand with no reward. */
  reward: bigint;
  decimals: number;
  /** `hands(id).expiry`, in seconds. */
  expiry: number;
  /** `hands(id).closedAt`, in seconds, for a thanked or refunded Hand. */
  closedAt?: number;
  /**
   * The claim left at the viewer's place on the route, in basis points. With it the card says
   * "at least $28"; without it (the public view, where there is no place) that row is left out.
   */
  claimBps?: number;
  /**
   * Who reads the card. "holder" (the default) is anyone who holds or sees the link: the rows say
   * what *you* get if you help or pass it on. "asker" is the raiser on their own screens: Core
   * refuses their Give, so the rows speak about whoever helps, and `claimBps` (then the Hand's
   * `minClaimBps`) is labelled as the floor they set.
   */
  viewer?: "holder" | "asker" | "helper";
  /**
   * The Hand without its rows of terms: who asked, the words, the reward and the date. For a
   * screen where the terms no longer decide anything (thanking an answer).
   */
  short?: boolean;
  /**
   * For the viewer "helper", who has answered: one quiet line under their own beat, for what the
   * screen knows and the card does not (where the money would land, when it is not their account).
   */
  helperNote?: ReactNode;
  /**
   * `hands(id).raiser`. Absent only on /raise's preview before an account is connected: the row
   * then says the address comes once one is, never a zero address.
   */
  raiser?: Address;
  /** Without `raiser`: the account comes by "Log in" (a build that logs in through Privy), not by connecting a wallet. */
  raiserByLogIn?: boolean;
  /** A name proved for the raiser's address (ENS both ways); the card still says "Someone". */
  raiserName?: string;
  /** Opens the asker as a person (the shell's person sheet); the line over the words is then a button. */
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
   * The route this Hand came by. The card is always the route's spine, a row for each of who asked
   * (the words, the whole reward and the date), who passed it on (one line, however many), who
   * answered, and last the viewer's place on an open Hand (the amount that reaches them, under its
   * condition) or what the Hand came to. Without `spine` the card knows no route and draws the
   * asker and the last row only.
   *
   * The lens adds to these rows and changes none: an address beside each hand (a link to the
   * chain's explorer, ui/Addr.tsx), and, given the signed `route`, a word beside it that turns the
   * row over to that hand's own signed record (ui/Flip.tsx).
   */
  spine?: {
    hands: readonly RailHand[];
    /** What each pass kept, in the token's smallest units and in the passes' order (Core's own sum for each, rounded down). */
    shares?: readonly bigint[];
    onPerson?: (hand: RailHand) => void;
    /** The signed route behind the hands: under the lens each hand turns over to its part of it. */
    route?: RailRoute;
    testId?: string;
  };
  /** "h1" where the card is the page's own heading (the Hand view). */
  heading?: "h1" | "h2";
  /** What follows the state line: the receipt of a thanked Hand, for one. */
  children?: ReactNode;
  className?: string;
}

/**
 * The Deal card: the top of every screen that shows a Hand. In thirty seconds it
 * says who asks for what, the reward and until when, what you get if you help and are
 * thanked, what you keep if you pass it on, and that the reward goes back if nobody is
 * thanked. Under the lens the card is the same card: each figure then opens to its source when
 * it is pressed (the reward and the dates to Core's own fields, the floor to its sum), the asker's
 * address stands beside the line that says someone asked, and one line says the network's time.
 *
 * The title and details are the asker's own words, which Core does not check. They stand
 * as a quotation under "Someone raised a hand:", so the form itself says whose words they are;
 * the line that says nobody checked them is drawn whenever the words give a reason for care
 * (hidden characters, or an amount that is not the reward).
 * They are drawn isolated from the card's own text, with hidden characters shown as tokens
 * and look-alikes marked, clamped behind "Read all" so the terms Core backs stay on the first
 * screen, and any amount they mention that differs from the reward is said beside them.
 * The words themselves are never altered: this is display only.
 */
export function DealCard(props: DealCardProps) {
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
 * no date and no row that points at one, the line that counts the passes does not open, the words
 * stand whole with no "Read all", the title is not a heading of the page it illustrates, and the
 * lens does not turn it, since there is no chain behind it to show.
 *
 * `shares` is what each pass kept, in the route's order (zero for a pass that kept nothing). Each
 * must be a whole number of Core's basis points of the reward, as on a real Hand.
 */
export function DealPicture({ title, content, reward, decimals, shares, className }: { title: string; content?: string | undefined; reward: bigint; decimals: number; shares: readonly bigint[]; className?: string }) {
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
      spine={{ hands: [{ role: "asker" }, ...shares.map((): RailHand => ({ role: "passer" }))], shares }}
      {...(className ? { className } : {})}
    />
  );
}

function Card({ state, description, reward, decimals, expiry, closedAt, claimBps, viewer = "holder", short = false, helperNote, raiser, raiserByLogIn, raiserName, onRaiser, handId, block, timeZone, offlineSaid, spine, heading = "h2", children, className, picture = false }: DealCardProps & { picture?: boolean }) {
  const lang = useLang();
  const lens = useLens() && !picture;
  const kit = useWords();
  const words = kit.deal;
  // The words the asker reads on their own screens (viewer "asker"); undefined for anyone else.
  const own = viewer === "asker" ? words.asker : undefined;
  const titleId = useId();
  const twist = useTwistWords();
  const rewardSource = useOpenOne();
  const expirySource = useOpenOne();
  const closedSource = useOpenOne();
  const floorSource = useOpenOne();
  // A picture's title is the asker's line in an illustration, not a heading of the page around it.
  const Heading = (picture ? "p" : heading) as typeof heading;
  const attached = description.status === "attached" ? description : undefined;
  // The asker's words as drawn: read once, for the words and for the note on what they hide.
  const asker = useMemo(
    () => (attached ? { title: readAskerWords(attached.title), content: attached.content ? readAskerWords(attached.content) : undefined } : undefined),
    [attached?.title, attached?.content],
  );
  const found = asker ? [...new Set([...asker.title.found, ...(asker.content?.found ?? [])])] : [];
  // Amounts the words mention that are not the reward Core holds.
  const otherAmounts = useMemo(() => (attached ? amountsBesides(attached.title, attached.content, reward, decimals) : []), [attached?.title, attached?.content, reward, decimals]);
  // The words give a reason for care: then the card says they are the asker's and not checked.
  const wary = found.length > 0 || otherAmounts.length > 0;

  const funded = reward > 0n;
  // "29 Jan" stays on one line: a date cut from its month reads as two facts.
  const until = day(expiry, lang, timeZone).replace(" ", " ");
  const closedOn = closedAt ? day(closedAt, lang, timeZone) : until;
  // Core rounds every pass's share down and leaves the dust to the helper: the least is the ceiling.
  const floor = claimBps !== undefined ? atLeast(reward, claimBps) : undefined;
  // Only a Hand with a number was read from the chain; a preview has no source to open. In the
  // calm view no figure opens: the amounts and dates are plain words there.
  const figures = handId !== undefined && lens;

  const when = picture ? undefined : state === "open" ? around(words.openUntil) : state === undefined ? around(words.until) : state === "expired" ? around(words.wasOpenUntil) : undefined;
  const closedSentence = state === "thanked" ? around(words.thanked) : state === "refunded" ? around(funded ? words.refunded : words.closed) : undefined;
  const amount = money(reward, decimals, lang);
  // The least a helper gets: every digit below a cent (floorAmount), said as the floor the asker set on their own screens.
  const floorMoney = floor === undefined ? "" : floorAmount(floor, decimals, lang);
  const floorText = floor === undefined ? "" : own ? own.floor(floorMoney, percent(claimBps ?? 0, lang)) : words.atLeast(floorMoney);
  const ifHelp = own ? own.ifHelp : words.ifHelp;
  // Whoever holds or sees the link: the message says the amount and the screen's own lines say
  // what passing on means, so the card keeps only what neither says.
  const brief = !own;
  // Passes before this place kept a share: the amber amount is then what reaches whoever helps
  // from here, and the whole reward stands at the asker.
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
        <p className="ah-asker__flag" data-testid={TID.kit.dealHiddenChars} data-value={found.join(" ")}>
          {words.hiddenChars}
        </p>
      ) : null}
      {otherAmounts.length > 0 ? <AmountFlag differing={otherAmounts} reward={reward} decimals={decimals} /> : null}
    </>
  );
  // The line over the words already says someone asked, and under the lens the address stands
  // beside it: the row stands only for a proved name, or to say the address comes once an account
  // is connected.
  const foot =
    raiser && !(raiserName && !own) ? null : (
      <div className="ah-deal__foot" data-raiser={raiser ? "known" : "later"}>
        <span className="ah-label">{own ? own.askedBy : words.askedBy}</span>
        {raiser ? <Identity address={raiser} name={raiserName} /> : <span className="ah-label">{raiserByLogIn ? words.askedByLaterLogIn : words.askedByLater}</span>}
      </div>
    );

  const hands = spine?.hands ?? [];
  const passers = hands.filter((hand) => hand.role === "passer" && !hand.dropped);
  const helper = hands.find((hand) => hand.role === "helper" && !hand.dropped);
  // The signed route stands behind exactly these hands: under the lens each address turns over to its record.
  const route = lens && routeFits(hands, spine?.route) ? spine?.route : undefined;
  const kept = reaches ? floorAmount(reward - floor!, decimals, lang) : undefined;
  const shares = spine?.shares?.map((share) => (share > 0n ? floorAmount(share, decimals, lang) : undefined));
  // The viewer has a place on the route when they hold a link that can still be passed or answered.
  // Whoever has answered stands at the helper's beat instead: the card says there what would reach them.
  const answered = viewer === "helper";
  const you = !own && !answered && claimBps !== undefined && (state === "open" || state === undefined);
  const over = state === "expired" || closedSentence !== undefined;
  // Each fact stands once. The whole reward is said at the asker unless the viewer's own beat
  // shows that very amount (nothing was kept on the way); the date stands at the asker, with how
  // far off it is by the chain's clock, and the row about nobody being thanked points back at it.
  const whole = !(you || answered) || reaches;
  const ahead = block && state === "open" && expiry > block.timestamp ? span(block.timestamp, expiry, lang, timeZone) : undefined;
  const far = block && state === "open" && expiry > block.timestamp ? (ahead ? words.inTime(ahead) : words.soon) : undefined;
  // Under the lens: the asker's address beside the line over the words, and beside it the word
  // that turns the row over to the Hand's terms.
  const askerAddress =
    lens && raiser ? (
      <>
        <Addr address={raiser} />
        {route ? <Flip className="ah-spine__turn" front={twist.record} backLabel={twist.backOfAsker} back={() => <RouteBack route={route} hand={hands[0]!} place={0} />} /> : null}
      </>
    ) : null;
  /** The amount on amber, with what it is: at the viewer's beat or the helper's. */
  const plate = (what: ReactNode, extra?: ReactNode) => (
    <p className={clsx("ah-deal__money", !funded && "ah-deal__money--none")} data-plate={funded ? (reaches ? "reaches" : "reward") : "none"}>
      {funded ? (
        <span className="ah-deal__sum">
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
      <span className="ah-deal__terms">
        <span className="ah-deal__what">{what}</span>
        {extra}
      </span>
    </p>
  );
  // The amber amount's source opens under it; with the whole reward said at the asker, the reward's opens there.
  const underPlate = reaches ? floorBlock : whole ? null : rewardBlock;

  return (
    <article className={clsx("ah-deal ah-deal--spine", className)} aria-labelledby={titleId} data-state={state ?? "unknown"} data-funded={funded} data-viewer={viewer}>
      <ol className="ah-spine" data-testid={spine?.testId ?? TID.kit.spine} data-value={hands.length} data-flippable={route ? "true" : undefined}>
        <li className="ah-spine__row" data-role="asker">
          <span className="ah-spine__node">
            <GestureEmoji kind="raise" still={state !== undefined && state !== "open"} className="ah-spine__gesture" />
          </span>
          <div className="ah-spine__body">
            {description.status === "attached" && asker ? (
              <AskerWords
                title={description.title}
                content={description.content}
                reading={asker}
                titleId={titleId}
                heading={Heading}
                intro={own ? own.intro : words.intro}
                beside={askerAddress}
                label={wary ? (own ? own.wordsLabel : words.wordsLabel) : undefined}
                onRaiser={onRaiser}
                whole={picture}
              />
            ) : (
              <>
                <Heading id={titleId} className="ah-deal__title ah-spine__bare">
                  {own ? own.bare : words.bare}
                </Heading>
                {askerAddress}
              </>
            )}
            {flags}
            {/* With no date (a picture) and the whole reward said at the reader's own beat, the line has nothing to say. */}
            {whole || when ? (
              <p className="ah-spine__quiet ah-spine__terms">
                {whole ? (
                  <span data-testid={TID.kit.spineWhole}>
                    {funded ? (
                      figures ? (
                        <>
                          {around(kit.spine.reward)[0]}
                          <Figure source={rewardSource}>{amount}</Figure>
                          {around(kit.spine.reward)[1]}
                        </>
                      ) : (
                        kit.spine.reward(amount)
                      )
                    ) : (
                      words.noReward
                    )}
                  </span>
                ) : null}
                {whole && when ? <span aria-hidden="true"> · </span> : null}
                {when ? (
                  <span className="ah-spine__when">
                    {when[0]}
                    {figures ? <Figure source={expirySource}>{until}</Figure> : until}
                    {when[1]}
                    {far ? <span data-testid={TID.kit.spineFar}>, {far}</span> : null}
                  </span>
                ) : null}
              </p>
            ) : null}
            {whole ? rewardBlock : null}
            {figures && when && expirySource.open ? <DateSource id={expirySource.id} field="expiry" handId={handId} seconds={expiry} timeZone={timeZone} block={block?.number} /> : null}
          </div>
        </li>
        {passers.length > 0 ? <SpinePassers hands={passers} kept={kept} shares={shares} onPerson={spine?.onPerson} fixed={picture} route={route} /> : null}
        {helper ? (
          <li className="ah-spine__row" data-role="helper">
            <span className="ah-spine__node">
              <GestureEmoji kind="cheer" still className="ah-spine__gesture" />
            </span>
            <div className="ah-spine__body">
              <div className="ah-spine__who-line">
                {spine?.onPerson && helper.address ? (
                  <button type="button" className="ah-person-link ah-spine__answered" data-testid={TID.kit.spinePerson} onClick={() => spine.onPerson!(helper)}>
                    {kit.spine.answered}
                  </button>
                ) : (
                  <p className="ah-spine__answered">{answered ? kit.spine.yourAnswer : kit.spine.answered}</p>
                )}
                {lens && helper.address ? <Addr address={helper.address} /> : null}
                {lens && helper.address && route ? <Flip className="ah-spine__turn" front={twist.record} backLabel={twist.backOfGive} back={() => <RouteBack route={route} hand={helper} place={passers.length + 1} />} /> : null}
              </div>
              {/* The helper's own view: what reaches them, on amber, and on what condition. */}
              {answered && claimBps !== undefined ? plate(funded ? (state === "thanked" ? kit.spine.thankedYou : kit.spine.ifThanked) : words.noReward) : null}
              {answered && claimBps !== undefined ? underPlate : null}
              {answered && helperNote ? <p className="ah-spine__quiet">{helperNote}</p> : null}
            </div>
          </li>
        ) : null}
        {you ? (
          <li className="ah-spine__row" data-role="you">
            <span className="ah-spine__node" aria-hidden="true">
              <i className="ah-spine__dot" />
            </span>
            <div className="ah-spine__body">
              <p className="ah-spine__you">{kit.spine.you}</p>
              {/* What reaches the viewer if they help, on amber; the whole it is part of stands at the asker. */}
              {plate(
                funded ? (state === "open" ? ifHelp : words.rewardWord) : words.noReward,
                // With no row for those who passed it on, what they kept is said here.
                reaches && passers.length === 0 ? (
                  <>
                    <span className="sr-only"> · </span>
                    <span className="ah-deal__of" data-testid={TID.kit.dealOfWhole}>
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
          <li className="ah-spine__row" data-role="end">
            <span className="ah-spine__node" aria-hidden="true">
              <i className="ah-spine__dot" />
            </span>
            <div className="ah-spine__body ah-spine__end">
              {state === "expired" ? (
                <>
                  <p className="ah-deal__state">{words.timeUp}</p>
                  <p className="ah-label">{funded ? (own ? own.sendBack : words.sendBack) : words.closeNow}</p>
                </>
              ) : closedSentence ? (
                <>
                  <p className="ah-deal__state">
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
      {state === "open" && !picture && !short ? (
        <dl className="ah-deal__rows">
          {funded && floor !== undefined && own ? (
            <div className="ah-deal__row">
              <dt>{ifHelp}</dt>
              <dd data-open={lens && floorSource.open}>
                {lens ? <Figure source={floorSource}>{floorText}</Figure> : floorText}
                {floorBlock}
              </dd>
            </div>
          ) : null}
          {/* With a reward, what passing on means is the pass screen's to say. With none, the card
              has no row about a share: there is none to speak of. */}
          {brief || !funded ? null : (
            <div className="ah-deal__row">
              <dt>{own ? own.ifPass : words.ifPass}</dt>
              <dd>{own ? own.keepShare : words.keepShare}</dd>
            </div>
          )}
          <div className="ah-deal__row">
            <dt>{own ? own.ifNobodyThen : words.ifNobodyThen}</dt>
            <dd>{funded ? (own ? own.goesBack : words.goesBack) : words.closes}</dd>
          </div>
        </dl>
      ) : null}
      {children}
      {picture ? null : foot}
      {lens && block ? (
        <p className="ah-meta ah-deal__clock" data-testid={TID.kit.dealClock}>
          {words.networkTime}: {words.block} {count(block.number)}, {minute(block.timestamp, lang, timeZone)}
        </p>
      ) : null}
    </article>
  );
}

/** A figure under the lens: the value itself is the button that opens what it rests on. */
function Figure({ source, className, children }: { source: { id: string; open: boolean; toggle: () => void }; className?: string; children: ReactNode }) {
  return (
    <button type="button" className={clsx("ah-figure", className)} aria-expanded={source.open} aria-controls={source.open ? source.id : undefined} onClick={source.toggle}>
      {children}
    </button>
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

// ── The asker's words ───────────────────────────────────────────────────

/**
 * The asker's text, shown and never altered: isolated from the text around it (`<bdi>`, so a
 * direction control inside cannot turn the card's own words), with each invisible or
 * direction-changing character drawn as a small token such as ⟨RLO⟩ in place of the character
 * itself, and look-alike words and digits marked. For any screen that shows an asker's words.
 */
export function AskerText({ text, reading, block = false }: { text: string; reading?: WordsReading; block?: boolean }) {
  const words = useWords().deal;
  const read = useMemo(() => reading ?? readAskerWords(text), [reading, text]);
  return (
    <bdi dir="auto" className="ah-asker__text">
      {read.pieces.map((piece, index) => {
        if (piece.kind === "text") return <Fragment key={index}>{piece.text}</Fragment>;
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

/** Title and details: labelled as the asker's, clamped to a few lines until "Read all". */
function AskerWords({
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
  /** The line over the words: the holder's, or the asker's own on their screens. */
  intro: string;
  /** What the lens sets beside that line: the asker's address. */
  beside: ReactNode;
  /** Whose words these are, and that nobody checked them; left out where the bubble says enough. */
  label: string | undefined;
  /** Opens the asker as a person; the line over the words is then a button. */
  onRaiser: (() => void) | undefined;
}) {
  const words = useWords().deal;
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
    <div className="ah-asker" id={wordsId} data-open={open ? "true" : "false"}>
      <div className="ah-deal__lead">
        {onRaiser ? (
          <button type="button" className="ah-deal__intro ah-person-link" data-testid={TID.kit.dealRaiser} onClick={onRaiser}>
            {intro}
          </button>
        ) : (
          <span className="ah-deal__intro">{intro}</span>
        )}
        {beside}
      </div>
      {/* The asker's words are a message from a person: in the reader's own device font, under the line that says who asks. */}
      <div className="ah-asker__words">
        <Heading id={titleId} ref={titleRef} className={clsx("ah-deal__title", clamped && "ah-clamp ah-clamp--title")}>
          <AskerText text={title} reading={titleRead} />
        </Heading>
        {content && contentRead ? (
          <p ref={contentRef} className={clsx("ah-deal__content", clamped && "ah-clamp ah-clamp--content")}>
            <AskerText text={content} reading={contentRead} block />
          </p>
        ) : null}
        {long || open ? (
          <button type="button" className="ah-asker__more" aria-expanded={open} aria-controls={wordsId} data-testid={TID.kit.dealReadAll} onClick={() => setOpen(!open)}>
            {open ? words.readLess : words.readAll}
          </button>
        ) : null}
      </div>
      {label ? (
        <p className="ah-asker__label" data-testid={TID.kit.dealWordsLabel}>
          {label}
        </p>
      ) : null}
    </div>
  );
}

/** The amounts the asker's words mention that are not the reward Core holds, each once. */
function amountsBesides(title: string, content: string | undefined, reward: bigint, decimals: number): MentionedAmount[] {
  const all: MentionedAmount[] = [...amountsIn(title, decimals), ...(content ? amountsIn(content, decimals) : [])];
  const seen = new Set<bigint>();
  return all.filter((found) => found.amount !== reward && !seen.has(found.amount) && seen.add(found.amount));
}

/** Amounts the words mention that are not the reward Core holds, said beside the words. */
function AmountFlag({ differing, reward, decimals }: { differing: MentionedAmount[]; reward: bigint; decimals: number }) {
  const lang = useLang();
  const words = useWords().deal;
  const shown = differing.slice(0, 3).map((found) => money(found.amount, decimals, lang));
  const list = new Intl.ListFormat(lang === "ru" ? "ru" : "en", { type: "conjunction" }).format(shown);
  return (
    <p className="ah-asker__flag ah-asker__flag--amount" data-testid={TID.kit.dealAmountFlag} data-value={differing.map((found) => unitsText(found.amount, decimals)).join(" ")}>
      {reward > 0n ? words.amountFlag(list, money(reward, decimals, lang)) : words.amountFlagNone(list)}
    </p>
  );
}

/**
 * The least a helper gets, as the card says it: cents when it is a cent or more (cut down, so
 * still a floor), every digit below a cent, never "at least under $0.01".
 */
function floorAmount(floor: bigint, decimals: number, lang: Lang): string {
  return floor > 0n && floor * 100n < 10n ** BigInt(decimals) ? moneyExact(floor, decimals, lang) : money(floor, decimals, lang);
}
