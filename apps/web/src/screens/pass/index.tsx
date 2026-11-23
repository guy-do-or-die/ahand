import { marginOf, passesLeft, type OpenedAddress } from "@ahand/sdk";
import { useMemo, useState, type CSSProperties, type ReactNode } from "react";

import { useChainStatus, useHand, useNow } from "../../chain";
import { config } from "../../config";
import { t, useLang } from "../../i18n";
import { useHoldsLink } from "../../link-carry";
import { navigate } from "../../router";
import { remember, useOpened } from "../../store/memory";
import { TID } from "../../testids";
import { CopyRow, DealCard, ErrorBand, LandPicker, Mark, Proof, Qr, QuietButton, SwipeButton, money, percent, railHandsOf, shortAddress, useWords, type Landing } from "../../ui";
import { Go, Section, Sectioned, SectionedScreen } from "../../ui/Sectioned";
import { ConnectSheet, LinkAgain, useWallet } from "../../wallet";
import { failureOf, keepMax, makePass, pathOf, shareOf, KEEP_STEP, type Failure, type Held, type Made } from "../hand/held";
import { Unreachable } from "../hand/Unreachable";
import { LINK_OPTIONS, cardDescription, pollNow, useDecimals, useOpening, useReread } from "../hand/useHeld";

/**
 * Pass it on. The link this tab holds is opened again and passed on in this page:
 * the link key signs the next step, so no account is asked for. The screen stands in the
 * sections frame (ui/Sectioned.tsx): the share, a slider from 0% (chosen) to what the asker's
 * minimum for the helper leaves; above 0%, "Where should your share land?" (the kit's LandPicker;
 * the address is all a pass needs), a section that is not there at 0%, where nothing else is
 * asked; and who can see the words: the address keeps the shape it came in, or goes darker on
 * request, never lighter. The Hand and the one action stand beside them. What the screen then
 * says about the new link is read back from the written link itself.
 *
 * A network that can't be reached is not a verdict on the link: the screen keeps it, says so and
 * reads again on its own (the Hand view's Unreachable).
 */
export default function PassScreen() {
  const opened = useOpened();
  useLang();
  // The link this screen passes on is the one held when it opened: after the pass, memory holds
  // the new link, and the screen must not start over on it.
  const [source] = useState<Held | undefined>(() => (opened ? { before: opened.before, fragment: opened.fragment } : undefined));
  const opening = useOpening(source);
  // A login from here through Google, Apple or X carries the link across its reload (link-carry.ts).
  useHoldsLink(!!source);
  const [again, reread] = useReread();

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
        <Unreachable retry={opening.retry} held heading={t("pass.title")} />
      </Frame>
    );
  }
  if (opening.status === "failed") {
    return (
      <Frame>
        <Failed failure={opening.failure} />
      </Frame>
    );
  }
  return <Pass key={again} opened={opening.opened} onRetry={reread} />;
}

/** The box of every state of this screen that asks for nothing: no link, reading, a refusal, the new link. */
function Frame({ children }: { children: ReactNode }) {
  return (
    <section className="mx-auto w-full max-w-[1040px] px-6 pb-14 pt-8 md:px-10 md:pt-12" data-screen="pass">
      {children}
    </section>
  );
}

function Checking() {
  return (
    <p className="ah-meta m-0" role="status">
      {t("common.state.checking")}
    </p>
  );
}

function NoLink() {
  return (
    <div className="mx-auto flex max-w-[620px] flex-col gap-4">
      <h1 className="m-0 text-[length:var(--fs-title-m)] font-extrabold leading-[1.06] tracking-[-0.03em] md:text-[length:var(--fs-title)]">{t("pass.title")}</h1>
      <p className="ah-note m-0">{t("pass.noLink")}</p>
      <LinkAgain />
      <QuietButton onClick={() => navigate("/")} className="self-start">
        {t("pass.toStart")}
      </QuietButton>
    </div>
  );
}

function Failed({ failure }: { failure: Failure }) {
  return (
    <div className="mx-auto flex max-w-[620px] flex-col gap-4" data-testid={TID.pass.error} data-value={failure.id}>
      <h1 className="m-0 text-[length:var(--fs-title-m)] font-extrabold leading-[1.06] tracking-[-0.03em]">{t("pass.title")}</h1>
      <ErrorBand what={t(failure.id)} code={failure.label ? t(failure.label.id, failure.label.values) : failure.code} />
    </div>
  );
}

function Pass({ opened, onRetry }: { opened: OpenedAddress; onRetry: () => void }) {
  const read = useHand(opened.head.core, opened.hand.handId);
  const now = useNow();
  const chain = useChainStatus();
  const lang = useLang();
  const wallet = useWallet();
  const landWords = useWords().land;
  const decimals = useDecimals(read.data?.coreHand.token);
  const left = useMemo(() => passesLeft(opened.hand, opened.signedShakes), [opened]);

  const [keep, setKeep] = useState(0);
  const [landing, setLanding] = useState<Landing>();
  const [landWaiting, setLandWaiting] = useState<"tick">();
  const [connecting, setConnecting] = useState(false);
  const [darker, setDarker] = useState(false);
  const [making, setMaking] = useState(false);
  const [made, setMade] = useState<Made>();
  const [failure, setFailure] = useState<Failure>();

  if (!read.data || decimals === undefined) {
    const failure = read.error && !read.data ? failureOf(read.error) : undefined;
    let body = <Checking />;
    if (failure && !failure.network) body = <Failed failure={failure} />;
    else if (failure || (!read.data && chain.offline)) body = <Unreachable retry={onRetry} auto={pollNow} held heading={t("pass.title")} />;
    return <Frame>{body}</Frame>;
  }
  const { coreHand: view, state } = read.data;
  const funded = view.reward > 0n;
  const claim = opened.end.claimBps;
  const max = keepMax(claim, opened.hand.minClaimBps);
  const ctx = { core: opened.head.core, raiser: view.raiser, token: view.token };
  const shape = darker ? "bare" : opened.seen.shape;
  const closed = state === "thanked" || state === "refunded";

  let stop: string | undefined;
  if (opened.head.kind !== "live") stop = t("pass.answer");
  else if (closed) stop = t("pass.closed");
  else if (state === "expired") stop = t("pass.timeUp");
  else if (state === undefined) stop = t("pass.waiting");
  else if (left === 0) stop = t("pass.cannot");

  async function make() {
    setFailure(undefined);
    setMaking(true);
    try {
      const pass = await makePass(opened, { keepBps: keep, ...(keep > 0 && landing ? { payee: landing.payee } : {}) }, shape, config.site, LINK_OPTIONS);
      // The new link is what this tab now holds: Copy and Share read it from memory's copy here.
      const mark = pass.address.indexOf("#");
      remember({ before: pass.address.slice(0, mark), fragment: pass.address.slice(mark + 1), via: "handover" });
      setMade(pass);
    } catch (error) {
      setFailure(failureOf(error));
    } finally {
      setMaking(false);
    }
  }

  const card = (
    <DealCard
      state={state === "open" || state === "expired" || closed ? state : undefined}
      description={cardDescription(opened)}
      reward={view.reward}
      decimals={decimals}
      expiry={view.expiry}
      {...(closed ? { closedAt: view.closedAt } : {})}
      claimBps={claim}
      spine={{ hands: railHandsOf(opened), shares: opened.signedShakes.map(({ shake }) => marginOf(view.reward, shake.claimBps, shake.nextClaimBps)) }}
      raiser={view.raiser}
      handId={view.handId}
      {...(now ? { block: { number: now.number, timestamp: now.timestamp } } : {})}
    />
  );

  if (made) {
    return (
      <Frame>
        <MadeView made={made} decimals={decimals} reward={view.reward} />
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
            <h1 className="m-0 text-[length:var(--fs-title-m)] font-extrabold leading-[1.06] tracking-[-0.03em] md:text-[length:var(--fs-title)]">{t("pass.title")}</h1>
            <p className="ah-note m-0">{stop}</p>
            <p className="ah-label ah-label--dim m-0">{t("common.tabOnly")}</p>
          </div>
        </div>
      </Frame>
    );
  }

  const asksLand = keep > 0;
  const reshapes = opened.seen.shape !== "bare";
  // Why the swipe is off, said at the swipe: the share has no place to land yet.
  const waitingFor = asksLand && !landing ? t(landWaiting === "tick" ? "pass.pick.tick" : "pass.pick") : undefined;
  const fill = max > 0 ? `${(keep / max) * 100}%` : "0%";

  // What stands beside the sections from 1100 px and follows them on a narrower screen: the Hand
  // being passed on, then the swipe with what went wrong above it and one line under it.
  const side = (
    <>
      <Section id="pass-hand" label={t("pass.hand.label")} beside>
        {card}
      </Section>
      {failure ? (
        <section data-testid={TID.pass.error} data-value={failure.id}>
          <ErrorBand what={t(failure.id)} code={failure.label ? t(failure.label.id, failure.label.values) : failure.code} />
        </section>
      ) : null}
      <Go>
        <SwipeButton gesture="shake" className="w-full" data-testid={TID.pass.swipe} disabled={making || (asksLand && !landing)} aria-busy={making} aria-describedby="pass-swipe-note" onClick={() => void make()}>
          {t("pass.make")}
        </SwipeButton>
      </Go>
      <section>
        <p id="pass-swipe-note" className="ah-label m-0" role={making ? "status" : undefined}>
          {making ? t("pass.making") : (waitingFor ?? t("common.tabOnly"))}
        </p>
      </section>
    </>
  );

  return (
    <SectionedScreen name="pass">
      <Sectioned
        label={t("pass.nav.label")}
        testId={TID.pass.nav}
        sections={[
          { id: "pass-share", label: t("pass.slider"), value: funded ? percent(keep, lang) : t("pass.nav.none") },
          ...(asksLand ? [{ id: "pass-land", label: t("pass.nav.land"), value: landing ? shortAddress(landing.payee) : t("pass.nav.land.none") }] : []),
          ...(reshapes ? [{ id: "pass-see", label: t("pass.see.label"), value: t(darker ? "common.word.dark" : "pass.see.same") }] : []),
          { id: "pass-hand", label: t("pass.nav.hand"), beside: true },
        ]}
        side={side}
      >
        {/* 1. The share. Its heading is the screen's: a screen in sections has no title above them. */}
        <Section id="pass-share" heading="h1" label={funded ? <label htmlFor="pass-keep">{t("pass.share.title")}</label> : t("pass.share.title")}>
          {funded ? (
            <>
              <input
                id="pass-keep"
                type="range"
                className="ah-slider"
                min={0}
                max={max}
                step={KEEP_STEP}
                value={keep}
                disabled={max === 0 || making}
                style={{ "--slider-fill": fill } as CSSProperties}
                aria-valuetext={percent(keep, lang)}
                aria-describedby="pass-share-max"
                data-testid={TID.pass.slider}
                data-max={max}
                onChange={(event) => setKeep(Number(event.target.value))}
              />
              {/* A running sentence, not a table: tabular figures would make "." and "," digit-wide in this face ("$2 . 50"). */}
              <p className="m-0 text-[length:var(--fs-body-lg)] font-bold" data-testid={TID.pass.shareMoney} data-value={keep} aria-live="polite">
                {keep === 0 ? t("pass.shareNone") : t("pass.share", { pct: percent(keep, lang), amount: money(shareOf(view.reward, keep), decimals, lang) })}
              </p>
              <p id="pass-share-max" className="ah-label m-0">
                {t("pass.shareMax", { pct: percent(max, lang) })}
              </p>
            </>
          ) : (
            <p className="ah-note m-0" data-testid={TID.pass.noReward}>
              {t("pass.noReward")}
            </p>
          )}
        </Section>

        {/* 2. Where the share lands: asked only above 0%. The picker's own question is the section's
            heading. It stays in the page while the share is back at 0%, so what was typed (or the
            twelve words already written down) is still there when the share comes back. */}
        <Section id="pass-land" label={<span id="pass-land-title">{landWords.askShare}</span>} hidden={!asksLand}>
          <div data-testid={TID.pass.land} data-value={landing?.payee ?? ""}>
            <LandPicker
              purpose="share"
              labelledBy="pass-land-title"
              {...(wallet.address ? { account: wallet.address } : {})}
              onConnect={() => setConnecting(true)}
              logIn={config.privy !== undefined}
              ctx={ctx}
              onChange={setLanding}
              onWaiting={setLandWaiting}
            />
          </div>
        </Section>

        {/* 3. Who can see the words: the link keeps the shape it came in, or goes darker. */}
        {reshapes ? (
          <Section id="pass-see" label={t("pass.see.label")}>
            <label className="ah-check">
              <input type="checkbox" data-testid={TID.pass.darker} checked={darker} disabled={making} onChange={(event) => setDarker(event.target.checked)} />
              <span>
                {t("pass.darker")}
                <span className="ah-label block">{t("pass.darker.hint")}</span>
              </span>
            </label>
          </Section>
        ) : null}
      </Sectioned>

      {connecting ? <ConnectSheet onClose={() => setConnecting(false)} onConnected={() => setConnecting(false)} /> : null}
    </SectionedScreen>
  );
}

/**
 * The new link: the copy row, Share, a QR on request, and what the written link says, read back
 * from its own bytes and marked "checked here".
 */
function MadeView({ made, decimals, reward }: { made: Made; decimals: number; reward: bigint }) {
  const lang = useLang();
  const [qr, setQr] = useState(false);
  const { readBack } = made;
  const sharePct = `${percent(readBack.keptBps, lang)}${reward > 0n ? ` (${money(shareOf(reward, readBack.keptBps), decimals, lang)})` : ""}`;
  const see = () => {
    const path = pathOf(made.address.slice(0, made.address.indexOf("#")));
    if (made.shape === "bare" || !path) navigate("/", { state: { view: "hand" } });
    else navigate(`${path}${new URL(made.address.slice(0, made.address.indexOf("#"))).search}`);
  };
  return (
    <div className="mx-auto flex w-full max-w-[620px] flex-col gap-6">
      <h1 className="m-0 text-[length:var(--fs-title-m)] font-extrabold leading-[1.06] tracking-[-0.03em] md:text-[length:var(--fs-title)]">{t("pass.made")}</h1>
      <div data-testid={TID.pass.copy}>
        <CopyRow value={made.address} />
      </div>
      <div className="flex flex-wrap gap-3">
        <QuietButton data-testid={TID.pass.qr} aria-expanded={qr} onClick={() => setQr(!qr)}>
          {t("common.word.showQr")}
        </QuietButton>
      </div>
      {qr ? <Qr value={made.qr} /> : null}
      <div className="flex flex-col gap-2" data-testid={TID.pass.readBack} data-payee={readBack.payee ?? ""} data-bps={readBack.keptBps} data-shakes={readBack.shakes}>
        <p className="m-0 text-[length:var(--fs-body-lg)] font-bold leading-snug">
          {readBack.payee ? (
            // The calm view says whose share it is in words; the address it pays is the lens's.
            <Proof calm={t("pass.readBack.calm", { pct: sharePct })}>{t("pass.readBack.share", { payee: shortAddress(readBack.payee), pct: sharePct })}</Proof>
          ) : (
            t("pass.readBack.none")
          )}
        </p>
        <span className="flex flex-wrap items-center gap-2">
          <Mark
            kind="checked"
            source={
              <>
                <span className="ah-meta ah-meta--exact break-all">{t("pass.lens.read", { shakes: readBack.shakes, shape: made.shape })}</span>
                <span className="ah-meta ah-meta--exact break-all">
                  {t("pass.lens.terms", { payee: readBack.payee ?? "0x0", claim: readBack.keptBps + readBack.nextClaimBps, next: readBack.nextClaimBps })}
                </span>
              </>
            }
          />
        </span>
      </div>
      <p className="ah-label m-0">{t("pass.sendIt")}</p>
      <p className="ah-label m-0">{t("pass.oldLink")}</p>
      <QuietButton onClick={see} className="self-start">
        {t("pass.toHand")}
      </QuietButton>
      <p className="ah-label ah-label--dim m-0">{t("common.tabOnly")}</p>
    </div>
  );
}
