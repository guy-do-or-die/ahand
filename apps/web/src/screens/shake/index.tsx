import { marginOf, shakesLeft, readDescription, type OpenedAddress, type ShakerSigner } from "@ahand/sdk";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { withInk } from "@ahand/card";
import { useCardInk } from "../../shell/card-ink";
import type { Address, TypedDataDefinition } from "viem";

import { useChainStatus, useHand, useNow } from "../../chain";
import { config, PAYEE_CONTRACTS } from "../../config";
import { tally } from "../../count";
import { t, useLang } from "../../i18n";
import { useHoldsLink } from "../../link-carry";
import { useNames } from "../../names";
import { navigate } from "../../router";
import { useOpened } from "../../store/memory";
import { TID } from "../../testids";
import { useInMiniApp } from "../../miniapp";
import { inClient } from "./in-client";
import { Addr, addrsIn, Busy, castingOf, type Casting, ChipRow, HandCard, ErrorBand, LinkOut, Mark, PayeePicker, Proof, QuietButton, SwipeButton, money, payeeSummary, percent, shortAddress, useWords, type Picked, Title, ActButton, WindowWhy, useLens, Loading } from "../../ui";
import { Go, Section, Sectioned, SectionedScreen, WaitNote } from "../../ui/Sectioned";
import { ConnectSheet, LinkAgain, ownWindow, useTypedSigner, useWallet } from "../../wallet";
import { onPersonGone } from "../../wallet/who";
import { shortOrLong, useShort } from "../../short-view";
import { useKept } from "../../tab-kept";
import { failureOf, marginMax, makeShake, shareOf, ShakeNotConfirmed, KEEP_STEP, NOT_SHOWN, type Failure, type Held, type Made } from "../hand/held";
import { KeepAnswer } from "../give/OtherDevice";
import { Refused } from "../hand/Refused";
import { Unreachable } from "../hand/Unreachable";
import { LINK_OPTIONS, cardDescription, isListed, knownToken, pollNow, useDecimals, useOpening, useReread, raiserOf, useRouteHands } from "../hand/useHeld";
import { Unfurl } from "../raise/parts";
import { seenAs } from "./seen";
import { get, handKey, MADE_KEPT, put, type Mode } from "../../store/db";
import { madeHere, ownPasses } from "./own";

/**
 * Pass it on. The link this tab holds is opened again and passed on in this page:
 * the link key signs the next step, so no account is asked for. The screen stands in the
 * sections frame (ui/Sectioned.tsx): whom to send the link to; the share, on a Hand with a reward,
 * a slider from 0% (chosen) to what the raiser's
 * minimum for the giver leaves; "Who is thanked for this pass?" (the kit's PayeePicker): who this Shake
 * names on the route, which is where a share kept lands. A pass that keeps nothing may name
 * nobody. With no account in, that is how it starts; with one it starts on "Me", since only a pass
 * that names somebody can ever bring a 🤝 (AHandSignals `mintShake`) and no address can be put into
 * a signed Shake later. It starts on nobody all the same on a hidden Hand, for a pass made
 * anonymously, and for the Hand's own raiser, who gets no 🤝 on it. A share needs someone. An account that is in
 * is also asked whether the pass goes under its name (names.ts): the account then signs this very
 * Shake, and everyone further down reads the name. On a hidden Hand it starts anonymous. With nobody
 * in, nothing is asked and "someone" passed it on. Who can see the words is the raiser's
 * choice, not a shaker's: the new address keeps the shape it came in. The Hand and the one
 * action stand beside the sections. What the screen then says about the new link is read back
 * from the written link itself.
 *
 * A network that can't be reached is not a verdict on the link: the screen keeps it, says so and
 * reads again on its own (the Hand view's Unreachable).
 */
/** The shares offered ready, in basis points: nothing and three small ones, few and short enough to stand in one row on a phone with the chip for any other share. Those above what can be kept here are left out. */
const READY_KEEPS = [0, 100, 300, 500];

/** What stands on the history entry: the link that was made, and the one it was made from. */
type Kept = Made & { opened: OpenedAddress };

export default function ShakeScreen() {
  const opened = useOpened();
  useLang();
  // The link this screen passes on is the one held when it opened. The new link never takes its
  // place in the tab's memory: it lives on this screen (`made`). The Hand, "Me" and a second pass
  // after Back go on from the link the person arrived by, without their own Shake on the route.
  const [source] = useState<Held | undefined>(() => (opened ? { before: opened.before, fragment: opened.fragment } : undefined));
  const [cameBy] = useState(opened?.short);
  // The link that was made stands on its history entry: Back to this screen finds it, not the form
  // again, and under its own Hand, whatever link this tab opened since.
  const [made, setMade] = useKept<Kept>("/shake");
  const opening = useOpening(made ? undefined : source);
  // A login from here through Google, Apple or X carries the link across its reload (link-carry.ts).
  useHoldsLink(!!source);
  const [again, reread] = useReread();

  if (made) return <Shake key={again} opened={made.opened} made={made} setMade={setMade} onRetry={reread} />;
  if (!source) {
    return (
      <Frame>
        <NoLink />
      </Frame>
    );
  }
  if (!opening || opening.status === "checking") {
    return (
      <Frame>
        <Checking />
      </Frame>
    );
  }
  if (opening.status === "unreachable") {
    return (
      <Frame>
        <Unreachable retry={opening.retry} held heading={t("shake.title")} />
      </Frame>
    );
  }
  if (opening.status === "failed") {
    return (
      <Frame>
        {/* A Hand on the other site, or one the site does not show, is refused here in the Hand view's own words. */}
        {opening.failure.id === NOT_SHOWN || opening.failure.there ? <Refused failure={opening.failure} /> : <Failed failure={opening.failure} />}
      </Frame>
    );
  }
  return <Shake key={again} opened={opening.opened} cameBy={cameBy} made={undefined} setMade={setMade} onRetry={reread} />;
}

/** The box of every state of this screen that asks for nothing: no link, reading, a refusal, the new link. */
function Frame({ children }: { children: ReactNode }) {
  return (
    <section className="mx-auto w-full max-w-[1040px] px-6 pb-14 pt-8 md:px-10 md:pt-12" data-screen="shake">
      {children}
    </section>
  );
}

function Checking() {
  return (
    <Loading holds>{t("common.state.checking")}</Loading>
  );
}

function NoLink() {
  return (
    <div className="mx-auto flex max-w-[620px] flex-col gap-4">
      <Title>{t("shake.title")}</Title>
      <p className="ah-note m-0">{t("shake.noLink")}</p>
      <LinkAgain />
      <QuietButton onClick={() => navigate("/")} className="self-start">
        {t("shake.toStart")}
      </QuietButton>
    </div>
  );
}

function Failed({ failure }: { failure: Failure }) {
  return (
    <div className="mx-auto flex max-w-[620px] flex-col gap-4" data-testid={TID.shake.error} data-value={failure.id}>
      <Title>{t("shake.title")}</Title>
      <ErrorBand what={t(failure.id, failure.values)} code={failure.label ? t(failure.label.id, failure.label.values) : failure.code} />
    </div>
  );
}

interface ShakeProps {
  opened: OpenedAddress;
  /** The open short link it was read from. */
  cameBy?: string | undefined;
  /** The link made on this history entry, and what puts one there (tab-kept.ts). */
  made: Kept | undefined;
  setMade: (made: Kept) => void;
  onRetry: () => void;
}

function Shake({ opened, cameBy, made, setMade, onRetry }: ShakeProps) {
  const inMiniApp = useInMiniApp();
  const read = useHand(opened.head.core, opened.hand.handId);
  const now = useNow();
  const chain = useChainStatus();
  const lang = useLang();
  const wallet = useWallet();
  const payeeWords = useWords().payee;
  const decimals = useDecimals(read.data?.coreHand.token);
  const left = useMemo(() => shakesLeft(opened.hand, opened.signedShakes), [opened]);

  const [keep, setKeep] = useState(0);
  // "Your call": the share is set on the slider, not by a ready chip.
  const [own, setOwn] = useState(false);
  const [picked, setPicked] = useState<Picked>();
  // An address typed for the share goes with its person: the next one's pass must not name it.
  const [picker, setPicker] = useState(0);
  useEffect(() => onPersonGone(() => setPicker((n) => n + 1)), []);
  const people = useRouteHands(opened);
  const raiserName = raiserOf(people);
  // The viewer's own name, as the next reader will see it.
  const hidden = seenAs(opened) === "hidden";
  const me = useMemo(() => (wallet.address ? [wallet.address] : []), [wallet.address]);
  const name = useNames(me, !hidden).get(wallet.address?.toLowerCase() ?? "")?.name;
  const [anonymous, setAnonymous] = useState(hidden);
  const typed = useTypedSigner();
  const [connecting, setConnecting] = useState(false);
  const [making, setMaking] = useState(false);
  const [failure, setFailure] = useState<Failure>();
  // What the account's wallet answered when it gave no confirmation, under the lens beside the problem (wallet/said.ts).
  const [said, setSaid] = useState<string>();
  // A wallet that is slow to confirm the name (a Farcaster client's sometimes waits a minute and
  // fails): after a while the waiting card offers to pass it on anonymously instead, and a press
  // drops the wait (`dropWait`). What the wallet answers afterwards changes nothing.
  const [slowWallet, setSlowWallet] = useState(false);
  const dropWait = useRef<(() => void) | undefined>(undefined);
  // Once dropped, the account's window is no longer what the card waits for, whatever it does later.
  const [dropped, setDropped] = useState(false);
  // Whether this screen is still the one on: a pass whose wallet answers after the person went Back is
  // dropped, never made behind their back (held, recorded and counted for a screen nobody sees).
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const lens = useLens();

  if (!read.data || decimals === undefined) {
    const failure = read.error && !read.data ? failureOf(read.error, { site: config.chain }) : undefined;
    let body = <Checking />;
    if (failure && !failure.network) body = <Failed failure={failure} />;
    else if (failure || (!read.data && chain.offline)) body = <Unreachable retry={onRetry} auto={pollNow} held heading={t("shake.title")} />;
    return <Frame>{body}</Frame>;
  }
  const { coreHand: view, state } = read.data;
  const funded = view.reward > 0n;
  /** The address this Shake names, once one is chosen. */
  const named = typeof picked === "object" ? picked.payee : undefined;
  const claim = opened.end.claimBps;
  const max = marginMax(claim, opened.hand.minClaimBps);
  const meFirst = !hidden && !anonymous && wallet.address?.toLowerCase() !== view.raiser.toLowerCase();
  const ctx = { core: opened.head.core, raiser: view.raiser, token: view.token, ...PAYEE_CONTRACTS };
  const closed = state === "thanked" || state === "refunded";

  let stop: string | undefined;
  if (opened.head.kind !== "live") stop = t("shake.answer");
  else if (closed) stop = t("shake.closed");
  else if (state === "expired") stop = t("shake.expired");
  else if (state === undefined) stop = t("shake.waiting");
  else if (left === 0) stop = t("shake.cannot");

  /** The account in, asked once to confirm the Shake it stands behind. */
  function signerOf(address: Address): ShakerSigner {
    return {
      address,
      async signTypedData(asked) {
        // Only where the wallet is known to hang: any other account's window is the person's to read for as long as they like (ui/Busy.tsx).
        const slow = inMiniApp ? setTimeout(() => setSlowWallet(true), SLOW_WALLET_MS) : undefined;
        const dropped = new Promise<"dropped">((resolve) => {
          dropWait.current = () => resolve("dropped");
        });
        const answer = await Promise.race([typed.sign(asked as unknown as TypedDataDefinition), dropped]).finally(() => {
          if (slow) clearTimeout(slow);
          dropWait.current = undefined;
          setSlowWallet(false);
        });
        if (answer === "dropped") throw new PassedAnonymously();
        if (!answer.ok) {
          setSaid(answer.said ?? answer.message);
          throw new ShakeNotConfirmed(answer.reason === "rejected");
        }
        return answer.signature;
      },
    };
  }

  async function make() {
    setFailure(undefined);
    setSaid(undefined);
    setDropped(false);
    setMaking(true);
    try {
      const terms = { marginBps: keep, ...(named ? { payee: named } : {}) };
      const signer = name && !anonymous && wallet.address ? signerOf(wallet.address) : undefined;
      // The wait for the name's confirmation dropped: the same pass and share with no name on it. A pass
      // that keeps nothing then names nobody either, as "Anonymously" does for the "Me" it chose by itself.
      let payee = named;
      const pass = await makeShake(opened, terms, config.site, LINK_OPTIONS, signer).catch((error: unknown) => {
        if (!(error instanceof PassedAnonymously)) throw error;
        setAnonymous(true);
        if (keep === 0 && typeof picked === "object" && !picked.chosen && named && wallet.address && named.toLowerCase() === wallet.address.toLowerCase()) payee = undefined;
        return makeShake(opened, { marginBps: keep, ...(payee ? { payee } : {}) }, config.site, LINK_OPTIONS);
      });
      if (!live.current) return;
      // The device keeps that it passed this Hand on (My hands, /my/shaken): one record for its
      // place on the route, so a second link made here for the same Hand takes the first one's place.
      const position = opened.signedShakes.length;
      const hand = handKey(opened.head.chainId, opened.head.core, opened.hand.handId);
      // With it the link's key, so the device knows its own link, and for a public Hand the open link
      // the person came by, or had come by when this one is their own already.
      const from = madeHere(opened, await ownPasses({ chainId: opened.head.chainId, core: opened.head.core, handId: opened.hand.handId }))?.from ?? (seenAs(opened) === "public" ? cameBy : undefined);
      const id = `${hand}:${position}`;
      const made = [...((await get("shaken", id).catch(() => undefined))?.made ?? []), { key: pass.key, ...(from ? { from } : {}) }].slice(-MADE_KEPT);
      await put("shaken", { id, hand, chainId: opened.head.chainId, core: opened.head.core, handId: opened.hand.handId.toString(), position, ...(payee ? { payee } : {}), ...(wallet.status === "connected" && wallet.address ? { by: wallet.address.toLowerCase() } : {}), made }).catch(() => undefined);
      setMade({ ...pass, opened });
      tally("passed");
    } catch (error) {
      if (live.current) setFailure(failureOf(error, { site: config.chain }));
    } finally {
      if (live.current) setMaking(false);
    }
  }

  const card = (
    <HandCard
      state={state === "open" || state === "expired" || closed ? state : undefined}
      description={cardDescription(opened)}
      reward={view.reward}
      decimals={decimals}
      listed={isListed(view.token)}
      expiry={view.expiry}
      {...(closed ? { closedAt: view.closedAt } : {})}
      claimBps={claim}
      route={{ hands: people, shares: opened.signedShakes.map(({ shake }) => marginOf(view.reward, shake.claimBps, shake.nextClaimBps)) }}
      raiser={view.raiser}
      {...(raiserName ? { raiserName } : {})}
      handId={view.handId}
      {...(now ? { block: { number: now.number, timestamp: now.timestamp } } : {})}
    />
  );

  if (made) {
    // The Hand's own words and token, for the picture of the link in a chat.
    const read = readDescription(opened);
    const said = read.status === "attached" ? { title: read.title, content: read.content } : {};
    const token = knownToken(view.token);
    return (
      <Frame>
        <MadeView
          made={made}
          decimals={decimals}
          reward={view.reward}
          casting={castingOf(seenAs(opened))}
          open={seenAs(opened) === "public" && made.shape === "described"}
          // The link as a chat will show it: the same picture the screen a Hand goes up on shows.
          message={token ? (address) => <Unfurl mode={seenAs(opened)} address={address} host={config.site.replace(/^https?:\/\//, "")} title={said.title ?? ""} content={said.content ?? ""} reward={view.reward} decimals={decimals} token={token} expiry={view.expiry} /> : undefined}
        />
      </Frame>
    );
  }

  // Nothing can be passed on: say why and stop. No share, no address, no swipe.
  if (stop) {
    return (
      <Frame>
        <div className="grid gap-8 md:grid-cols-[minmax(0,1fr)_420px] md:items-start md:gap-10">
          <div className="order-2 min-w-0 md:order-1">{card}</div>
          <div className="order-1 flex min-w-0 flex-col gap-6 md:order-2">
            <Title>{t("shake.title")}</Title>
            <p className="ah-note m-0">{stop}</p>
            {/* Not inside a Farcaster client, where the cast keeps the link (link-intake.ts). */}
            {inMiniApp ? null : <p className="ah-label ah-label--dim m-0">{t("common.tabOnly")}</p>}
          </div>
        </div>
      </Frame>
    );
  }

  // A pass that keeps nothing may name nobody; a share needs someone to land at (Core refuses one without).
  const ready = picked !== undefined && (keep === 0 || picked !== "none");
  // Why the swipe is off, said at the swipe.
  const waitingFor = ready ? undefined : payeeWords.pick;
  const fill = max > 0 ? `${(keep / max) * 100}%` : "0%";

  // What stands beside the sections from 1100 px and follows them on a narrower screen: the Hand
  // being passed on, then the swipe with what went wrong above it and one line under it.
  const side = (
    <>
      <Section id="shake-hand" label={t("shake.hand.label")} beside>
        {card}
      </Section>
      <Go
        said={
          failure ? (
            <div data-testid={TID.shake.error} data-value={failure.id}>
              <ErrorBand what={t(failure.id, failure.values)} code={failure.label ? t(failure.label.id, failure.label.values) : failure.code} />
              {said && lens ? <p className="ah-label ah-exact m-0" data-testid={TID.shake.said}>{said}</p> : null}
            </div>
          ) : undefined
        }
      >
        {/* What the action still waits for stands with it, in reach wherever the page is scrolled to. */}
        {waitingFor ? (
          <WaitNote id="shake-swipe-note">{waitingFor}</WaitNote>
        ) : null}
        {/* The confirmation of "Someone I know" (docs/phone.md): no hand, and a tap, since the link goes nowhere until shared. */}
        <ActButton data-testid={TID.shake.swipe} disabled={making || !ready} aria-busy={making} aria-describedby="shake-swipe-note" onClick={() => void make()}>
          {t("shake.make")}
        </ActButton>
      </Go>
      {/* While the link is made the page is covered: the Shake kept and the name on it are what was pressed. */}
      {making ? (
        <Busy
          asking={ownWindow(wallet) && typed.asking && !dropped}
          label={t("shake.working")}
          testId={TID.shake.busy}
          {...(slowWallet
            ? {
                offer: {
                  line: t("shake.name.slow"),
                  label: t("shake.name.goAnonymous"),
                  testId: TID.shake.anonymously,
                  onPress: () => {
                    setDropped(true);
                    dropWait.current?.();
                  },
                },
              }
            : {})}
        >
          {ownWindow(wallet) && typed.asking && !dropped ? <WindowWhy>{t("shake.name.window")}</WindowWhy> : null}
        </Busy>
      ) : null}
      {waitingFor ? null : (
        <section>
          <p id="shake-swipe-note" className="ah-label m-0">
            {t("common.tabOnly")}
          </p>
        </section>
      )}
    </>
  );

  return (
    <SectionedScreen name="shake" gesture="shake">
      <Sectioned
        label={t("shake.nav.label")}
        testId={TID.shake.nav}
        sections={[
          { id: "shake-send", label: t("shake.send.nav") },
          ...(funded ? [{ id: "shake-margin", label: t("shake.margin.nav"), value: percent(keep, lang) }] : []),
          { id: "shake-payee", label: payeeWords.nav, value: payeeSummary(picked, payeeWords) },
          ...(name ? [{ id: "shake-name", label: t("shake.name.nav"), value: anonymous ? t("shake.name.none") : name, named: true }] : []),
          { id: "shake-hand", label: t("shake.nav.hand"), beside: true },
        ]}
        side={side}
        locked={making}
      >
        {/* 1. What the link is for, before any of its terms: it answers "Someone I know". Its heading is
            the screen's: a screen in sections has no title above them. */}
        <Section id="shake-send" heading="h1" label={t("shake.send.title")} testId={TID.shake.send}>
          <p className="m-0 text-[length:var(--fs-body-lg)]">{t("shake.send.who")}</p>
        </Section>

        {/* 2. The share, over the action and not after it: a link sent before the share was seen
            would carry none. With no reward there is no share, and no section about one. */}
        {funded ? (
          <Section id="shake-margin" label={t("shake.margin.title")}>
            {/* Ready shares first, as every choice on these screens is offered. Any other share is
                "Your call", which opens the slider. */}
            <ChipRow
              label={t("shake.margin.title")}
              testId={TID.shake.marginChip}
              options={[...READY_KEEPS.filter((bps) => bps <= max).map((bps) => ({ key: String(bps), label: percent(bps, lang) })), ...(max > 0 ? [{ key: "custom", label: t("shake.margin.custom"), dashed: true }] : [])]}
              selectedKey={own ? "custom" : String(keep)}
              onSelect={(key) => {
                setOwn(key === "custom");
                if (key !== "custom") setKeep(Number(key));
              }}
            />
            {own ? (
              <input
                id="shake-keep"
                type="range"
                className="ah-slider"
                min={0}
                max={max}
                step={KEEP_STEP}
                value={keep}
                style={{ "--slider-fill": fill } as CSSProperties}
                aria-label={t("shake.slider")}
                aria-valuetext={percent(keep, lang)}
                aria-describedby="shake-margin-max"
                data-testid={TID.shake.slider}
                data-max={max}
                onChange={(event) => setKeep(Number(event.target.value))}
              />
            ) : null}
            {/* A running sentence, not a table: tabular figures would make "." and "," digit-wide in this face ("$2 . 50"). */}
            <p className="m-0 text-[length:var(--fs-body-lg)] font-bold" data-testid={TID.shake.marginMoney} data-value={keep} aria-live="polite">
              {keep === 0 ? t("shake.marginNone") : t("shake.margin", { pct: percent(keep, lang), amount: money(shareOf(view.reward, keep), decimals, lang) })}
            </p>
            <p id="shake-margin-max" className="ah-label m-0">
              {t("shake.marginMax", { pct: percent(max, lang) })}
            </p>
          </Section>
        ) : null}

        {/* 3. Who is thanked for this pass: who this Shake names on the route, and where a share kept lands.
            Asked at 0% too, where nobody may be named. The picker's question is the section's heading. */}
        <Section id="shake-payee" label={<span id="shake-payee-title">{t("shake.payee.ask")}</span>}>
          <div data-testid={TID.shake.payee} data-value={named ?? ""} data-none={picked === "none" ? "true" : undefined}>
            <PayeePicker
              key={picker}
              purpose="shake"
              allowNone={keep === 0}
              meFirst={meFirst}
              share={keep > 0}
              labelledBy="shake-payee-title"
              {...(wallet.address ? { account: wallet.address } : {})}
              onConnect={() => setConnecting(true)}
              ctx={ctx}
              onChange={setPicked}
            />
          </div>
        </Section>

        {/* 4. Only with an account in: whether those further down the link read its name. */}
        {name ? (
          <Section id="shake-name" label={t("shake.name.title")}>
            <ChipRow
              label={t("shake.name.title")}
              testId={TID.shake.name}
              options={[
                { key: "own", label: name, named: true },
                { key: "none", label: t("shake.name.none") },
              ]}
              selectedKey={anonymous ? "none" : "own"}
              onSelect={(key) => setAnonymous(key === "none")}
            />
            <p className="ah-label m-0" aria-live="polite">
              {t(anonymous ? "shake.name.hidden" : "shake.name.shown")}
            </p>
          </Section>
        ) : null}
      </Sectioned>

      {connecting ? <ConnectSheet onClose={() => setConnecting(false)} onConnected={() => setConnecting(false)} /> : null}
    </SectionedScreen>
  );
}

/** How long the name's confirmation is waited for before the waiting card offers to pass it on anonymously. */
const SLOW_WALLET_MS = 12_000;

/** The person chose to pass it on anonymously while the wallet was still asked for the name. */
class PassedAnonymously extends Error {
  override readonly name = "PassedAnonymously";
}

/** Room left over the heading when the ready link's screen opens at it, CSS pixels. */
const HEADING_ROOM = 16;

/**
 * The new link: what the written link says, read back from its own bytes and marked "checked
 * here", then the code to scan, the copy row and Share, then the link as a chat will show it. A
 * pass is often handed on face to face, a phone held up to another, so the code stands on the page.
 * Made inside a Farcaster client, an open short link's code opens the next person's client on the
 * Hand (config `miniApp`), under the account it is logged in with, and not a browser with nobody in.
 */
function MadeView({ made, decimals, reward, casting, open, message }: { made: Made; decimals: number; reward: bigint; casting: Casting; open: boolean; message?: ((address: string | undefined) => ReactNode) | undefined }) {
  const lang = useLang();
  const { readBack } = made;
  // The address as it is handed over: with this device's choice of the picture's ground in it (shell/card-ink.ts).
  const address = withInk(made.address, useCardInk());
  // The short link of the new address, made once it is on screen (short-view.tsx): open for a public Hand passed on as it came.
  const short = useShort(address, open);
  const inMiniApp = useInMiniApp();
  // The screen opens at its heading, the code and the first of the link's ways in sight: the form
  // under it was scrolled down to its action, and the site's header above it is not what a person
  // holding the phone up needs. Again once the short link settles and the code comes in over the
  // copy row, which a browser that keeps what is in view in place (WebKit) would otherwise scroll
  // down to. Nothing is given back: whatever scrollTo returns is not the effect's to clean up.
  const heading = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const top = heading.current ? heading.current.getBoundingClientRect().top + window.scrollY - HEADING_ROOM : 0;
    window.scrollTo(0, Math.max(0, top));
  }, [short.status]);
  // Made inside a client, an open short link's code opens the next person's client on the Hand.
  const clientQr = short.status === "made" && inMiniApp ? inClient(short.address, config.miniApp, config.site) : undefined;
  const sharePct = `${percent(readBack.marginBps, lang)}${reward > 0n ? ` (${money(shareOf(reward, readBack.marginBps), decimals, lang)})` : ""}`;
  return (
    <div ref={heading} className="mx-auto flex w-full max-w-[620px] flex-col gap-6">
      <Title>{t("shake.made")}</Title>
      <div className="flex flex-col gap-2" data-testid={TID.shake.readBack} data-payee={readBack.payee ?? ""} data-bps={readBack.marginBps} data-shakes={readBack.shakes}>
        <p className="m-0 text-[length:var(--fs-body-lg)] font-bold leading-snug">
          {readBack.payee && readBack.marginBps === 0 ? (
            // Named with no share: said in words.
            t("shake.readBack.named")
          ) : readBack.payee ? (
            // Whose share it is, in words.
            t("shake.readBack.margin", { pct: sharePct })
          ) : (
            t("shake.readBack.none")
          )}
          {/* The address the link names is the lens's, set after the same sentence. */}
          {readBack.payee ? (
            <Proof>
              {" "}
              <Addr address={readBack.payee} inline />
            </Proof>
          ) : null}
        </p>
        <span className="flex flex-wrap items-center gap-2">
          <Mark
            kind="checked"
            source={
              <>
                <span className="ah-meta ah-meta--exact break-all">{t("shake.lens.read", { shakes: readBack.shakes, shape: made.shape })}</span>
                <span className="ah-meta ah-meta--exact break-all">
                  {addrsIn(t("shake.lens.terms", { payee: readBack.payee ?? "0x0", claim: readBack.marginBps + readBack.nextClaimBps, next: readBack.nextClaimBps }), [readBack.payee])}
                </span>
              </>
            }
          />
        </span>
      </div>
      {/* The link and the ways to hand it on: the one block every screen with a ready link uses, its code on the page. */}
      <LinkOut address={address} qr={made.qr} short={short} line={t("shake.sendIt")} casting={casting} copyTestId={TID.shake.copy} qrTestId={TID.shake.qr} codeOnPage {...(clientQr ? { clientQr } : {})} />
      {/* What was made, as whoever gets it will see it. */}
      {message?.(shortOrLong(short, address))}
      {/* One note, about this link: it lives on this page only. */}
      <p className="ah-label ah-label--dim m-0">{t("shake.copyNow")}</p>
      {/* With an account in, its other devices list this Hand too (store/helped.ts). */}
      <KeepAnswer />
    </div>
  );
}
