import { marginOf, publicWhyKeys, shakesLeft, readDescription, readDescriptionOf, viewOf, whyKeysOfHand, type Hand, type OpenedAddress } from "@ahand/sdk";
import { messageIdOf } from "@ahand/sdk/app";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { isAddressEqual, type Address, type Hex } from "viem";

import { useChainStatus, useHand, useNow } from "../../chain";
import { config } from "../../config";
import { placeThere } from "../../elsewhere";
import { tally } from "../../count";
import { originHere } from "../../here";
import { t, useLang } from "../../i18n";
import { useHoldsLink } from "../../link-carry";
import { navigate, usePlace } from "../../router";
import type { ScreenProps } from "../../routes";
import { openOpenShort } from "../../short";
import { arrived } from "../../store/arrived";
import { handIn, noteUnread, onlyByList } from "../../store/by-list";
import { all, handKey } from "../../store/db";
import { addressOf, remember, useOpened } from "../../store/memory";
import { TID } from "../../testids";
import { useInMiniApp } from "../../miniapp";
import { seenAs } from "../shake/seen";
import { notShown, SITE_NAME } from "../../not-shown";
import { CopyRow, HandCard, handDescriptionOf, ErrorBand, OPENED, Proof, QuietButton, Row, Rows, Source, addrsIn, SwipeButton, day, shortAddress, useLens, useOpenOne, type HandDescription, type RouteHand, type SignedRoute, Title, Loading } from "../../ui";
import { LogInButton, LinkAgain, useWallet } from "../../wallet";
import { Closed, rewardStands, useReceipt, useRefund } from "./Closed";
import { Comments } from "./Comments";
import { keepWhyKeys } from "../down/why";
import { arrivalOf, failureOf, notShownFailure, shakerStatements, type Failure, type Held } from "./held";
import { OtherNetwork } from "../../shell/OtherNetwork";
import { showPerson } from "../../shell/person";
import { handPath } from "../../chain/paths";
import { Refund } from "./Refund";
import { Refused } from "./Refused";
import { Unreachable } from "./Unreachable";
import { useListLink, type Found } from "./from-list";
import { useFromList } from "./useFromList";
import { LINK_OPTIONS, cardDescription, getHand, isListed, peekHeld, pollNow, raiserOf, useDecimals, useGiveCheck, useNameOf, useOpening, useReread, useRouteHands, type GiveCheck } from "./useHeld";

/**
 * The Hand view: the screen most people will ever see. It serves every
 * arrival:
 *
 * - a link this tab holds (a bare `/#…`, or a numbered or described address with its link): opened
 *   from memory with `openAddress` and `getHandFor`, which fail closed on any other chain or Core;
 * - a numbered or described address with no link: the public view, with the title only once `viewOf`
 *   matched `d` against the dataHash Core keeps, and no actions;
 * - nothing at all: a plain line back to the start.
 *
 * Open, expiry and reward come from `hands(id)` on every block; the state is `stateAt` at the
 * latest block's time. Before the first block arrives the card shows the dates and claims nothing.
 *
 * A network that can't be reached is never a verdict: the link stays in this tab, the screen
 * says so and reads again on its own (Unreachable.tsx). At phone width the two actions of an
 * open Hand stand in a bar at the bottom of the screen, within thumb reach.
 * While the network can't be reached, or no new block has come for a while, the card claims
 * nothing either: it says which block it was read at, and passing and helping wait.
 * Every Hand leads to its own proof.
 */
export default function HandViewScreen({ params }: ScreenProps) {
  const place = usePlace();
  const opened = useOpened();
  useLang();
  const held: Held | undefined = opened ? { before: opened.before, fragment: opened.fragment } : undefined;
  const at = { path: place.path, search: place.search, params };
  const came = arrivalOf(at, held, peekHeld);
  // A link on screen is carried across a social login's reload (link-carry.ts).
  useHoldsLink(came.kind === "link");
  // What the public view below took from the open list (from-list.ts) is held like any link, unless somebody's came meanwhile.
  const [found, setFound] = useState<Found>();
  useEffect(() => {
    if (found && onlyByList(handIn(found.link))) remember(found.link);
  }, [found]);
  // That view goes on with it: opening the link anew would put the outline over a Hand already on screen.
  const again = found && came.kind === "link" && came.held.before === found.link.before && came.held.fragment === found.link.fragment ? found.opened : undefined;
  const arrival = again ? arrivalOf(at, undefined) : came;

  return (
    <section className="mx-auto w-full max-w-[1040px] px-6 pb-14 pt-8 md:px-10 md:pt-12" data-screen="hand" data-arrival={came.kind}>
      {arrival.kind === "link" ? <LinkView held={arrival.held} /> : null}
      {arrival.kind === "short" ? <OpenShortView openKey={arrival.openKey} path={place.path} listed={place.state?.listed === true} /> : null}
      {arrival.kind === "public" ? <PublicView chainId={arrival.chainId} core={arrival.core} handId={arrival.handId} path={place.path} search={arrival.search} listed={place.state?.listed === true} opened={again} onFound={setFound} /> : null}
      {arrival.kind === "nothing" ? (
        <div className="mx-auto flex max-w-[620px] flex-col gap-4">
          <Title>{t("hand.nothing.title")}</Title>
          <p className="m-0 text-[length:var(--fs-body-md)] leading-snug">{t("hand.nothing.body")}</p>
          <QuietButton onClick={() => navigate("/")} className="self-start">
            {t("hand.toStart")}
          </QuietButton>
        </div>
      ) : null}
    </section>
  );
}

/**
 * An open short link (`/<open key>`): its long address is read from the relays, held in this tab
 * as any link that arrived, and the page moves to that address, which opens as always. A relay
 * that has nothing is said as for any short link that was not found, with "Try again". `listed`: it
 * was pressed on the page of open Hands, which the entry keeps saying (from-list.ts).
 */
function OpenShortView({ openKey, path, listed }: { openKey: Uint8Array; path: string; listed: boolean }) {
  const [failure, setFailure] = useState<Failure | undefined>(undefined);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setFailure(undefined);
    openOpenShort(openKey, originHere(), config.relays, config.firstRelays ? { first: config.firstRelays } : {}).then(
      (long) => {
        if (!live) return;
        remember({ ...long, via: "address", short: path, ...(listed ? { listed } : {}) });
        const url = new URL(long.before);
        // The `d` of a Hand the site does not show is kept out of the address bar, as for any short link (useHeld.ts).
        const head = peekHeld(long.fragment);
        navigate(url.pathname + (head && notShown(head) ? "" : url.search), { replace: true, ...(listed ? { state: { listed } } : {}) });
      },
      (error: unknown) => {
        if (!listed) noteUnread();
        if (live) setFailure(failureOf(error));
      },
    );
    return () => {
      live = false;
    };
  }, [path, attempt]); // `path` carries the open key
  if (failure) return <Refused failure={failure} onRetry={() => setAttempt((n) => n + 1)} />;
  return <Checking />;
}

/** The Hand card's place while the link is being checked: its outline and one mono line. `holds`: as `Loading`'s. */
function Checking({ holds = true }: { holds?: boolean }) {
  return (
    <div className="mx-auto flex w-full max-w-[620px] flex-col gap-4" data-testid={TID.hand.checking} aria-busy="true" data-holds={holds ? "" : undefined}>
      <div className="ah-card ah-card--lg flex flex-col gap-4 p-6" aria-hidden="true">
        <span className="text-[44px] leading-none opacity-30">✋</span>
        <span className="h-7 w-4/5 rounded-[var(--r-bar)] bg-[var(--ink-a10)]" />
        <span className="h-7 w-3/5 rounded-[var(--r-bar)] bg-[var(--ink-a10)]" />
        <span className="h-4 w-2/5 rounded-[var(--r-bar)] bg-[var(--ink-a10)]" />
      </div>
      <Loading>{t("common.state.checking")}</Loading>
    </div>
  );
}

function LinkView({ held }: { held: Held }) {
  const opening = useOpening(held);
  const [again, reread] = useReread();
  if (!opening || opening.status === "checking") return <Checking />;
  if (opening.status === "unreachable") return <Unreachable retry={opening.retry} held />;
  if (opening.status === "failed") return <Refused failure={opening.failure} onRetry={opening.retry} />;
  const { opened } = opening;
  return <HandBody key={again} core={opened.head.core} hand={opened.hand} opened={opened} description={cardDescription(opened)} {...(seenAs(opened) === "public" ? { talk: { inbox: readDescription(opened).inbox } } : {})} onRetry={reread} />;
}

type PublicRead = { status: "checking" } | { status: "unreachable" } | { status: "failed"; failure: Failure } | { status: "ok"; hand: Hand; description: HandDescription; own: boolean; talk?: Talked };

/** A public Hand is talked about in the open lists (Comments.tsx); `inbox` tells its raiser there. Never set for a Hand that hides something. */
type Talked = { inbox: Hex | undefined };

/**
 * A numbered or described address with no link. The Core in the path, or the main contract when none
 * is named, must be one this build trusts. With `d`, the words shown are the ones that matched
 * the dataHash Core keeps; an unlisted Hand's details are not in `d` and are not looked for.
 * `listed`: this tab opened the Hand from the open list and a reload forgot its link, which is
 * asked of the list again while the Hand stands here; `opened` is that link once it came.
 */
function PublicView({ chainId, core, handId, path, search, listed, opened, onFound }: { chainId: number; core?: Address; handId: bigint; path: string; search: string; listed: boolean; opened: OpenedAddress | undefined; onFound: (found: Found) => void }) {
  const [shown, setShown] = useState<{ key: string; value: PublicRead }>();
  const [attempt, setAttempt] = useState(0);
  const [again, reread] = useReread();
  const busy = useRef(false);
  const retry = useCallback(() => {
    if (!busy.current) setAttempt((n) => n + 1);
  }, []);
  const key = `${chainId}:${core ?? ""}:${handId}:${search}`;
  useEffect(() => {
    let live = true;
    busy.current = true;
    (async (): Promise<PublicRead> => {
      const named = core ?? config.cores.canonical ?? undefined;
      if (!named) return { status: "failed", failure: { id: "link.no-canonical-core", code: "NO MAIN CONTRACT", label: { id: "hand.code.noCanonical" } } };
      // A Hand the site does not show: refused by its number, before its words or its terms are read.
      if (notShown({ chainId, core: named, handId })) return { status: "failed", failure: notShownFailure({ chainId, core: named, handId }, SITE_NAME) };
      if (!/(^\?|&)d=/.test(search)) return { status: "ok", hand: await getHand({ chainId, core: named, handId }), description: { status: "none" }, own: false };
      const { seen, hand, publicPart } = await viewOf(`${originHere()}${path}${search}`, (seen) => getHand(seen), LINK_OPTIONS);
      if (!hand) return { status: "failed", failure: { id: "link.malformed", code: "LINK · MALFORMED", label: { id: "hand.code.link.malformed" } } };
      const read = publicPart ? readDescriptionOf(hand, publicPart) : undefined;
      const description: HandDescription = handDescriptionOf(read);
      return { status: "ok", hand, description, own: publicPart !== undefined, ...(publicPart && seenAs({ seen, publicPart }) === "public" ? { talk: { inbox: read?.inbox } } : {}) };
    })()
      .catch((error: unknown): PublicRead => {
        const failure = failureOf(error, { held: false, site: config.chain, there: (to) => placeThere(config.elsewhere, to, path + search) });
        return failure.network ? { status: "unreachable" } : { status: "failed", failure };
      })
      .then((value) => {
        if (!live) return;
        busy.current = false;
        setShown({ key, value });
      });
    return () => {
      live = false;
      busy.current = false;
    };
  }, [key, attempt]); // `key` carries the address
  const value = shown?.key === key ? shown.value : { status: "checking" as const };
  const at = core ?? config.cores.canonical;
  // A list has public Hands alone, and is asked of no other.
  const asking = useListLink(listed && !opened && at && value.status === "ok" && value.talk ? { chainId, core: at, handId: handId.toString() } : undefined, path + search, onFound);
  if (value.status === "checking") return <Checking />;
  if (value.status === "unreachable") return <Unreachable retry={retry} held={false} />;
  if (value.status === "failed") return <Refused failure={value.failure} onRetry={retry} />;
  return <HandBody key={again} core={core ?? config.cores.canonical!} hand={value.hand} description={value.description} own={value.own} asking={asking} {...(opened ? { opened } : {})} {...(value.talk ? { talk: value.talk } : {})} onRetry={reread} />;
}

const AnswersTo = lazy(() => import("../give/Mine").then((module) => ({ default: module.AnswersTo })));

/**
 * Whoever answered this Hand from this device, or from another of the account whose answers this tab has read, and opens its link again finds the answer here, with
 * what came back to it, and not only the way to answer once more. A device that sent this Hand no
 * answer loads no delivery code for it and asks no relay.
 */
function Answered({ hand }: { hand: { chainId: number; core: string; handId: string } }) {
  const [any, setAny] = useState(false);
  const key = handKey(hand.chainId, hand.core, hand.handId);
  useEffect(() => {
    let live = true;
    // One from another device of the account is in this tab's memory alone (store/arrived.ts).
    setAny([...arrived.values()].some(({ entry: { envelope } }) => handKey(envelope.hand.chainId, envelope.hand.core, envelope.hand.handId) === key));
    void Promise.all([all("held"), all("given")]).then(
      ([sent, byHand]) => live && [...sent, ...byHand].some(({ hand: one }) => handKey(one.chainId, one.core, one.handId) === key) && setAny(true),
      () => undefined, // storage refused: nothing is kept here
    );
    return () => {
      live = false;
    };
  }, [key]);
  return any ? (
    <Suspense fallback={null}>
      <AnswersTo hand={hand} />
    </Suspense>
  ) : null;
}

/**
 * The Hand itself: the Hand card, the route, and what can be done from here at the network's
 * time. `opened` is the proven link; without it this is the public view.
 */
function HandBody({ core, hand, opened, description, own = false, asking = false, talk, onRetry }: { core: Address; hand: Hand; opened?: OpenedAddress; description: HandDescription; /** Without a link: the address carried this Hand's own public words. */ own?: boolean; /** Without a link: the open list is being asked for it (from-list.ts). */ asking?: boolean; talk?: Talked; onRetry: () => void }) {
  const inMiniApp = useInMiniApp();
  const fromList = useFromList();
  const read = useHand(core, hand.handId);
  const now = useNow();
  const chain = useChainStatus();
  const narrow = useNarrow();
  const typing = useTyping();
  const lang = useLang();
  const lens = useLens();
  const wallet = useWallet();
  const decimals = useDecimals(read.data?.coreHand.token);
  const left = useMemo(() => (opened ? shakesLeft(opened.hand, opened.signedShakes) : undefined), [opened]);
  const people = useRouteHands(opened);
  // A public view has no route, and its raiser is asked for by name only where the address itself says the Hand is not hidden.
  const alone = useNameOf(opened ? undefined : hand.raiser, own);
  const raiserName = opened ? raiserOf(people) : alone;
  const giveCheck = useGiveCheck(core, opened?.head.kind === "give" ? opened : undefined);
  const there = read.data !== undefined && read.data.state !== "missing";
  const ended = read.data?.state === "thanked" || read.data?.state === "refunded";
  const receipt = useReceipt(core, hand.handId, read.data?.coreHand.closedAt ?? 0, ended);
  const refund = useRefund(config.chain.id, core, read.data?.coreHand, read.data?.state);
  const reward = rewardStands(refund.held, receipt);
  useEffect(() => {
    if (there) tally("hand-opened");
  }, [there]);
  // A link opened here is noted with the keys of its 👎's words, so a person's sheet in this tab reads them too.
  const dataHash = read.data?.coreHand.dataHash;
  useEffect(() => {
    if (!opened || !dataHash) return;
    const at = { chainId: opened.head.chainId, core, handId: BigInt(hand.handId) };
    keepWhyKeys(at, whyKeysOfHand(dataHash, opened.ofHand, at));
  }, [opened, dataHash, core, hand.handId]);

  if (!read.data || decimals === undefined) {
    // The link opened and the Hand's own read did not come: the network's failure keeps the link
    // and is tried again; anything else is said as it is, with "Try again" when that could help.
    const failure = read.error && !read.data ? failureOf(read.error, { held: opened !== undefined, site: config.chain }) : undefined;
    if (failure && !failure.network) return <Refused failure={failure} onRetry={onRetry} />;
    if (failure || (!read.data && chain.offline)) return <Unreachable retry={onRetry} auto={pollNow} held={opened !== undefined} />;
    // The Hand came and its token's decimals did not: nothing says so when they never do.
    return <Checking holds={!read.data} />;
  }
  const { coreHand: view, state } = read.data;
  if (state === "missing") return <Refused failure={{ id: "core.NotRaised", code: "CORE · NotRaised" }} />;

  const funded = view.reward > 0n;
  const until = day(view.expiry, lang);
  const kind = opened?.head.kind;
  const live = kind === "live";
  const isRaiser = wallet.address !== undefined && isAddressEqual(wallet.address, view.raiser);
  const claimBps = live ? opened!.end.claimBps : undefined;
  const block = now ? { number: now.number, timestamp: now.timestamp } : undefined;
  const closed = state === "thanked" || state === "refunded";
  // The network can't be seen: no "open" or "time's up" from an old block. A closed
  // Hand stays closed whatever happens next, so its state is still said.
  const cut = chain.offline || chain.stale;
  const shown = cut && !closed ? undefined : state;
  const readAt = read.atBlock ?? chain.tip?.number;
  const proof = `${handPath({ chainId: opened?.head.chainId ?? config.chain.id, core, handId: view.handId })}/proof`;
  const actions = state === "open" && live;
  // At phone width the two actions stand in a bar at the bottom of the screen. An on-screen
  // keyboard would cover the bar or push it over the field being typed in, so while one is open
  // the buttons stand in the page instead: they are never absent. The same on a screen both
  // narrow and short, where two buttons one over the other would take a third of it and more.
  const bar = actions && narrow && !typing;
  // The card is the route in both views, so no separate list of hands is drawn: under the lens each
  // hand's address stands in its row and turns over to its signed record.
  const person = (hand: RouteHand) => {
    const who = hand.account ?? hand.address;
    if (who) showPerson(who, { role: hand.role === "raiser" ? "raiser" : "onRoute", ...(hand.name ? { name: hand.name, nameFrom: hand.nameFrom! } : {}) });
  };

  const onRaiser = () => showPerson(view.raiser, { role: "raiser", ...(raiserName ? { name: raiserName.name, nameFrom: raiserName.source } : {}) });
  // The keys of the 👎's words: the link's salt, or a public Hand's dataHash (screens/down/why.ts).
  const at = { chainId: opened?.head.chainId ?? config.chain.id, core, handId: view.handId };
  const whys = opened ? whyKeysOfHand(view.dataHash, opened.ofHand, at) : talk ? publicWhyKeys(view.dataHash, at) : undefined;

  const card = (
    <div data-testid={TID.hand.card} data-state={shown ?? "unknown"} data-offline={cut} data-description={description.status} data-reward={view.reward.toString()}>
      <HandCard
        heading="h1"
        state={shown === "open" || shown === "expired" || closed ? shown : undefined}
        description={description}
        reward={view.reward}
        decimals={decimals}
        listed={isListed(read.data?.coreHand.token)}
        expiry={view.expiry}
        {...(closed ? { closedAt: view.closedAt } : {})}
        back={refund.reading ? "reading" : reward === "back"}
        {...(claimBps !== undefined ? { claimBps } : {})}
        raiser={view.raiser}
        {...(raiserName ? { raiserName } : {})}
        onRaiser={onRaiser}
        handId={view.handId}
        offlineSaid={cut && !closed}
        {...(block ? { block } : {})}
        {...(opened ? { route: { hands: people, shares: opened.signedShakes.map(({ shake }) => marginOf(view.reward, shake.claimBps, shake.nextClaimBps)), onPerson: person, signed: routeOf(opened, view.reward, decimals), testId: TID.hand.route } } : {})}
      />
    </div>
  );

  // On a phone the column of actions comes right after the card, before the route and the
  // evidence, so "Someone I know" and "Me" are not pushed below the first screen; from md up
  // it is the sticky right column beside both.
  const body = (
    <div className="grid gap-8 md:grid-cols-[minmax(0,1fr)_380px] md:grid-rows-[auto_1fr] md:items-start md:gap-x-10 md:gap-y-6">
      {/* The message, then the people it came through: who asks and who passed it on are read
          together, before what can be done about it. */}
      <div className="flex min-w-0 flex-col gap-5 md:col-start-1 md:row-start-1">
        {description.status === "lost" ? <div data-testid={TID.hand.lost}>{card}</div> : card}
      </div>

      <aside className="flex min-w-0 flex-col gap-5 md:sticky md:top-6 md:col-start-2 md:row-span-2 md:row-start-1">
        {cut && !closed ? (
          <p className="ah-alert m-0" role="status" data-testid={TID.hand.offline} data-value={readAt?.toString() ?? ""}>
            {t("hand.offline")}
            {/* The block it was last read at is the lens's, added after the same sentence. */}
            <Proof> {t("hand.offline.block", { n: readAt?.toString() ?? "?" })}</Proof>
          </p>
        ) : null}
        {chain.offline && !closed ? <OtherNetwork /> : null}
        <Answered hand={{ chainId: opened?.head.chainId ?? config.chain.id, core, handId: hand.handId.toString() }} />
        {actions ? <Actions left={left ?? 0} until={until} funded={funded} inBar={bar} off={cut} /> : null}
        {state === "open" && asking ? <Loading>{t("common.state.checking")}</Loading> : null}
        {state === "open" && !opened && !asking ? (
          // True of both ways here: the address bar's copy was sent on, or the reader reloaded. A public
          // Hand hides nothing and may stand in the open lists, where its row opens it with its key.
          <div className="flex flex-col gap-2" data-testid={TID.hand.noLink}>
            <p className="ah-note m-0">{t("hand.noLink")}</p>
            <p className="ah-label m-0">{t("hand.noLink.what", { button: t("common.word.shake") })}</p>
            {talk && config.lists?.length ? (
              <a href="/hands" className="ah-label self-start underline underline-offset-[3px]" data-testid={TID.hand.noLinkHands}>
                {t("hand.noLink.hands")}
              </a>
            ) : null}
          </div>
        ) : null}
        {state === "open" && !opened ? <LinkAgain /> : null}
        {!opened && !closed ? (
          <Proof>
            <Rows label={t("hand.proofs")}>
              <Row label={t("hand.proofLink")} href={proof} testId={TID.hand.proofLink} />
            </Rows>
          </Proof>
        ) : null}
        {kind === "addressed" && state === "open" ? <p className="ah-note m-0">{t("hand.addressed")}</p> : null}
        {kind === "give" && !closed ? <GiveArrived raiser={isRaiser} check={giveCheck} /> : null}
        {state === "expired" ? <Refund core={core} handId={view.handId} funded={funded} raiser={view.raiser} /> : null}
        {closed ? <Closed core={core} handId={view.handId} raiser={view.raiser} state={state} decimals={decimals} listed={isListed(view.token)} receipt={receipt} waits={reward === "waits"} sent={opened !== undefined} {...(opened ? { route: { shakes: opened.signedShakes, hands: people } } : {})} /> : null}
        {/* Said while the link can still do something: on a Hand whose time is up or that is closed it opens nothing more.
            Not inside a Farcaster client, where the cast keeps the link and a reload takes it from there (link-intake.ts), nor for one a reload takes from the open list (from-list.ts). */}
        {opened && state === "open" && !inMiniApp && !fromList ? (
          <p className="ah-label ah-label--dim m-0" data-testid={TID.hand.tabOnly}>
            {t("common.tabOnly")}
          </p>
        ) : null}
      </aside>

      {opened || talk ? (
        <div className="flex min-w-0 flex-col gap-6 md:col-start-1 md:row-start-2">
          {talk || whys ? <Comments hand={{ chainId: at.chainId, core, handId: hand.handId.toString() }} inbox={talk?.inbox} asker={{ account: hand.raiser, onPerson: onRaiser }} listed={talk !== undefined} {...(state !== "open" && whys ? { whys } : {})} /> : null}
          {opened ? <Evidence opened={opened} left={left ?? 0} proof={proof} check={state === "open"} /> : null}
        </div>
      ) : null}
    </div>
  );
  return (
    <>
      {body}
      {bar ? <ActionBar left={left ?? 0} off={cut} /> : null}
    </>
  );
}

// Written with max- and min-, never as a range: Safari before 16.4 does not read a range.
const NARROW = "(max-width: 767.98px) and (min-height: 580px), (min-width: 600px) and (max-width: 767.98px)";

/**
 * Whether the screen is narrower than the two-column layout (Tailwind's `md`, 768 px) and has
 * room for the bar of two actions. From 600px of width the two stand side by side in it, a row
 * 108px tall with the question over it, which any height takes (a phone held sideways). Narrower
 * than that they stand one over the other, 192px, which wants 580px of height: on a screen both narrow and short the bar
 * would cover a third of it and more, so there the actions stand in the page.
 *
 * This is about the screen's own size. A keyboard is another matter and has its own check
 * (`useTyping`): on iOS the height a media query sees does not shrink when a keyboard opens.
 */
function useNarrow(): boolean {
  return useSyncExternalStore(
    (listener) => {
      const query = window.matchMedia(NARROW);
      query.addEventListener("change", listener);
      return () => query.removeEventListener("change", listener);
    },
    () => window.matchMedia(NARROW).matches,
    () => false,
  );
}

/** A field that brings up a keyboard when focused. */
function takesText(element: Element | null): boolean {
  if (!(element instanceof HTMLElement)) return false;
  if (element.isContentEditable || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement) return true;
  return element instanceof HTMLInputElement && !["button", "checkbox", "color", "file", "image", "radio", "range", "reset", "submit"].includes(element.type);
}

/** How much of the window an on-screen keyboard takes at least, in CSS pixels. */
const KEYBOARD_MIN = 150;

/**
 * Whether an on-screen keyboard is likely open: a text field has the focus, or the visible part
 * of the window is much shorter than the window (browsers that shrink only the visual viewport).
 * The visible part is counted at the page's own scale, so zooming in is not taken for a keyboard.
 */
function useTyping(): boolean {
  return useSyncExternalStore(
    (listener) => {
      document.addEventListener("focusin", listener);
      document.addEventListener("focusout", listener);
      window.visualViewport?.addEventListener("resize", listener);
      return () => {
        document.removeEventListener("focusin", listener);
        document.removeEventListener("focusout", listener);
        window.visualViewport?.removeEventListener("resize", listener);
      };
    },
    () => takesText(document.activeElement) || (window.visualViewport ? window.innerHeight - window.visualViewport.height * window.visualViewport.scale > KEYBOARD_MIN : false),
    () => false,
  );
}

/**
 * The two actions of an open Hand at phone width (the main action within thumb
 * reach): a bar that stays at the bottom of the screen while the Hand is read, and rests at the
 * end of the Hand when the page is scrolled to its foot, so it never covers the footer. It
 * keeps clear of the home indicator (safe-area inset); both buttons are 56 px tall. The honest
 * line about thanks stays in the page, where the buttons stand on wider screens.
 *
 * While the bar stands, the page keeps its height free when it scrolls something into view, so
 * a focused control is never left under it.
 */
function ActionBar({ left, off }: { left: number; off: boolean }) {
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = document.documentElement;
    const before = root.style.scrollPaddingBottom;
    // The bar and the thick part of the haze over it: a control brought into view stops clear of both.
    // The bar is one row or two as the screen is turned, so the room is kept as tall as the bar is now.
    const keep = () => {
      root.style.scrollPaddingBottom = `${(bar.current?.offsetHeight ?? 0) + 36}px`;
    };
    keep();
    const watch = typeof ResizeObserver === "function" && bar.current ? new ResizeObserver(keep) : undefined;
    if (bar.current) watch?.observe(bar.current);
    return () => {
      watch?.disconnect();
      root.style.scrollPaddingBottom = before;
    };
  }, []);
  return (
    <div
      ref={bar}
      className="ah-bar sticky bottom-0 z-10 -mx-6 px-4 pt-2 pb-[max(12px,env(safe-area-inset-bottom))]"
      data-testid={TID.hand.actionBar}
      role="group"
      aria-labelledby="hand-who"
    >
      <Who />
      {/* The same two buttons a wide screen has: a button is one thing at any width. One over the
          other on a phone held upright, with room between them for the lower hand, which stands
          above its own button. Side by side from 600px, where each has the width for its label
          and its fade (a phone held sideways). */}
      <div className="flex flex-col gap-7 min-[600px]:grid min-[600px]:grid-cols-2 min-[600px]:gap-3">
        <SwipeButton gesture="shake" data-testid={TID.hand.shake} disabled={left === 0 || off} onClick={() => navigate("/shake")} className="w-full">
          {t("common.word.shake")}
        </SwipeButton>
        <SwipeButton gesture="give" variant="amber" data-testid={TID.hand.give} disabled={off} onClick={() => navigate("/give")} className="w-full">
          {t("common.word.give")}
        </SwipeButton>
      </div>
    </div>
  );
}

/**
 * The question the two buttons answer. It stands over them wherever they stand and names their
 * group: "Me" says nothing without it. Helping is in the question, so passing on is help as well.
 */
function Who() {
  return (
    <p id="hand-who" className="m-0 mb-2 text-center text-[length:var(--fs-body-lg)] font-bold leading-6" data-testid={TID.hand.who}>
      {t("hand.who")}
    </p>
  );
}

/**
 * Someone I know, and Me: the two answers to the question over them. With `inBar` the question and
 * the buttons stand in the bottom bar instead (ActionBar), and only the lines stay here. `off`
 * while the network can't be seen: both wait until it can.
 */
function Actions({ left, until, funded, inBar, off }: { left: number; until: string; funded: boolean; inBar: boolean; off: boolean }) {
  // Fetch the two screens these buttons open while the network is still here, so a press just
  // as it drops draws /give's or /shake's own offline band, not a screen that never loaded.
  useEffect(() => {
    void import("../give/index.tsx").catch(() => undefined);
    void import("../shake/index.tsx").catch(() => undefined);
  }, []);
  return (
    <div className="flex flex-col gap-4" {...(inBar ? {} : { role: "group", "aria-labelledby": "hand-who" })}>
      {inBar ? null : (
        <div>
          <Who />
          <SwipeButton gesture="shake" data-testid={TID.hand.shake} disabled={left === 0 || off} onClick={() => navigate("/shake")} className="w-full">
            {t("common.word.shake")}
          </SwipeButton>
        </div>
      )}
      {left === 0 ? (
        <p className="ah-label m-0" data-testid={TID.hand.shakesLeft} data-value={left}>
          {t("hand.shakesNone")}
        </p>
      ) : left < 3 ? (
        <p className="ah-label m-0" data-testid={TID.hand.shakesLeft} data-value={left}>
          {t("hand.shakesLeft", { n: left })}
        </p>
      ) : null}
      {inBar ? null : (
        <div className="pt-8">
          <SwipeButton gesture="give" variant="amber" data-testid={TID.hand.give} disabled={off} onClick={() => navigate("/give")} className="w-full">
            {t("common.word.give")}
          </SwipeButton>
        </div>
      )}
    </div>
  );
}

/** The signed route behind the card's route: under the lens each hand's address turns over to its part of it. */
function routeOf(opened: OpenedAddress, reward: bigint, decimals: number): SignedRoute {
  return {
    chainId: opened.head.chainId,
    core: opened.head.core,
    hand: opened.hand,
    signedShakes: opened.signedShakes,
    ...(opened.signedGive ? { signedGive: opened.signedGive } : {}),
    reward,
    decimals,
  };
}

/**
 * The evidence under the card, which only the lens draws: two quiet rows. The first opens in place
 * to what the link proved here (the description's hash against Core's, how far the route can still
 * go, and shakers' own lists, which are never the raiser's words and stand only here) and ends
 * with the way to /check for the whole link: /check reads the link from this tab's memory, so
 * nothing of it enters the address. The second leads to the Hand's passport.
 */
function Evidence({ opened, left, proof, check }: { opened: OpenedAddress; left: number; proof: string; check: boolean }) {
  const one = useOpenOne();
  const extra = shakerStatements(opened);
  const rows: ReactNode[] = [
    t("hand.lens.link", { kind: opened.head.kind, shakes: opened.signedShakes.length, shape: opened.seen.shape }),
    t("hand.lens.claim", { claim: opened.end.claimBps, min: opened.hand.minClaimBps, key: shortAddress(opened.end.lastKey) }),
    t("hand.lens.data", { id: opened.hand.handId.toString(), hash: opened.hand.dataHash }),
    t("hand.lens.shakes", { n: left, k: opened.hand.payoutGasK }),
    t("hand.lens.terms", { raiser: shortAddress(opened.hand.raiser), token: shortAddress(opened.hand.token), root: shortAddress(opened.hand.rootKey) }),
  ];
  return (
    <Proof>
      <Rows label={t("hand.proofs")}>
        <Row ref={one.headRef} label={t("hand.evidence")} expanded={one.open} {...(one.open ? { controls: one.id } : {})} testId={TID.hand.evidence} onPress={one.toggle} />
        {one.open ? (
          <Source id={one.id} from="here" name="link" className={OPENED}>
            {rows.map((row, index) => (
              <span key={index} className="ah-meta ah-meta--exact">
                {typeof row === "string" ? addrsIn(row, [opened.hand.raiser, opened.hand.token]) : row}
              </span>
            ))}
            {extra.length > 0 ? (
              <div className="flex flex-col gap-1 pt-2" data-testid={TID.hand.statements}>
                <span className="ah-meta">{t("hand.lens.statements")}</span>
                {extra.map((list) => (
                  <span key={String(list.at)} className="ah-meta ah-meta--exact">
                    {list.at === "give" ? t("hand.lens.statementGive") : t("hand.lens.statementAt", { n: list.at + 1 })}: {list.statements.map((s) => `${s.name}=${s.value}`).join(" · ")}
                  </span>
                ))}
              </div>
            ) : null}
            {check ? (
              <a href="/check" className="ah-label inline-flex min-h-[44px] items-center self-start font-bold" data-testid={TID.hand.checkLink}>
                {t("hand.checkLink")}
              </a>
            ) : null}
          </Source>
        ) : null}
        <Row label={t("hand.proofLink")} href={proof} testId={TID.hand.proofLink} />
      </Rows>
    </Proof>
  );
}

/**
 * A give link opened here: a shaker passes it back the way it came; the raiser
 * goes on to thank. The address copied is the one this tab holds, from memory. Core's own
 * `checkGive` is asked first, as the giver's flip asks it: when Core refuses the answer, the
 * front says Core's sentence instead, with nothing to copy and nothing to open.
 */
function GiveArrived({ raiser, check }: { raiser: boolean; check: GiveCheck }) {
  const address = addressOf();
  if (check.status === "refused") {
    return (
      <div className="flex flex-col gap-4 pt-6" data-testid={TID.hand.giveLink} data-value={raiser ? "raiser" : "shaker"} data-check="refused">
        <div data-testid={TID.hand.giveRefused} data-value={check.refusal.name}>
          <ErrorBand what={t(messageIdOf(check.refusal))} code={`CORE · ${check.refusal.name}`} />
        </div>
        {raiser ? null : <LogInButton />}
      </div>
    );
  }
  if (raiser) {
    return (
      <div className="flex flex-col gap-4 pt-6" data-testid={TID.hand.giveLink} data-value="raiser" data-check={check.status}>
        <p className="m-0 text-[length:var(--fs-card-title)] font-extrabold leading-tight tracking-[-0.02em]">{t("hand.give.raiser")}</p>
        <SwipeButton gesture="thank" variant="amber" data-testid={TID.hand.toThank} onClick={() => navigate("/thank")} className="w-full">
          {t("hand.give.toThank")}
        </SwipeButton>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-4" data-testid={TID.hand.giveLink} data-value="shaker" data-check={check.status}>
      <p className="m-0 text-[length:var(--fs-card-title)] font-extrabold leading-tight tracking-[-0.02em]">{t("hand.give.shaker")}</p>
      {address ? (
        <div data-testid={TID.hand.copy}>
          <CopyRow value={address} />
        </div>
      ) : null}
      <p className="ah-label m-0">{t("hand.give.mine")}</p>
      <LogInButton />
    </div>
  );
}
