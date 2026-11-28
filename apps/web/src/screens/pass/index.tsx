import { marginOf, passesLeft, readDescription, type OpenedAddress } from "@ahand/sdk";
import type { Address } from "viem";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";

import { useChainStatus, useHand, useNow } from "../../chain";
import { config } from "../../config";
import { t, useLang } from "../../i18n";
import { useHoldsLink } from "../../link-carry";
import { navigate } from "../../router";
import { handKey, put } from "../../store/db";
import { remember, useOpened } from "../../store/memory";
import { TID } from "../../testids";
import { Addr, addrsIn, Busy, ChipRow, DealCard, ErrorBand, LinkOut, Mark, PayeePicker, Proof, QuietButton, SwipeButton, money, payeeSummary, percent, railHandsOf, shortAddress, useWords, type Picked } from "../../ui";
import { Go, Section, Sectioned, SectionedScreen } from "../../ui/Sectioned";
import { ConnectSheet, LinkAgain, useWallet } from "../../wallet";
import { useKept } from "../../tab-kept";
import { failureOf, keepMax, makePass, shareOf, KEEP_STEP, type Failure, type Held, type Made } from "../hand/held";
import { Unreachable } from "../hand/Unreachable";
import { LINK_OPTIONS, cardDescription, knownToken, pollNow, useDecimals, useOpening, useReread } from "../hand/useHeld";
import { Unfurl } from "../raise/parts";
import type { Mode } from "../../store/db";

/**
 * Pass it on. The link this tab holds is opened again and passed on in this page:
 * the link key signs the next step, so no account is asked for.
 *
 * Pressing "Pass it on" is the pass: the screen opens on the new link, made at once with nothing
 * kept and nobody named, which is how most passes go, and the way to hand it on. Keeping a share,
 * or naming who gets the thanks, is a setting reached from there ("Keep a share"): it opens the
 * form below and makes another link in place of the first.
 *
 * The form stands in the
 * sections frame (ui/Sectioned.tsx): the share, a slider from 0% (chosen) to what the asker's
 * minimum for the helper leaves; and "Who gets the thanks?" (the kit's PayeePicker): who this pass
 * names on the route, which is where a share kept lands. A pass that keeps nothing may name
 * nobody, and that is how it starts; a share needs someone. Who can see the words is the asker's
 * choice, not a holder's: the new address keeps the shape it came in. The Hand and the one
 * action stand beside the sections. What the screen then says about the new link is read back
 * from the written link itself.
 *
 * A network that can't be reached is not a verdict on the link: the screen keeps it, says so and
 * reads again on its own (the Hand view's Unreachable).
 */
/** The shares offered ready, in basis points: nothing and three small ones, few and short enough to stand in one row on a phone with the chip for any other share. Those above what can be kept here are left out. */
const READY_KEEPS = [0, 100, 300, 500];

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

/** Why this link cannot be passed on, as the key of the sentence that says so; undefined when it can. */
function stopReason(opened: OpenedAddress, state: string | undefined, left: number): string | undefined {
  if (opened.head.kind !== "live") return "pass.answer";
  if (state === "thanked" || state === "refunded") return "pass.closed";
  if (state === "expired") return "pass.timeUp";
  if (state === undefined) return "pass.waiting";
  if (left === 0) return "pass.cannot";
  return undefined;
}

function Pass({ opened, onRetry }: { opened: OpenedAddress; onRetry: () => void }) {
  const read = useHand(opened.head.core, opened.hand.handId);
  const now = useNow();
  const chain = useChainStatus();
  const lang = useLang();
  const wallet = useWallet();
  const payeeWords = useWords().payee;
  const decimals = useDecimals(read.data?.coreHand.token);
  const left = useMemo(() => passesLeft(opened.hand, opened.signedShakes), [opened]);

  const [keep, setKeep] = useState(0);
  // "Your call": the share is set on the slider, not by a ready chip.
  const [own, setOwn] = useState(false);
  const [picked, setPicked] = useState<Picked>();
  const [connecting, setConnecting] = useState(false);
  const [making, setMaking] = useState(false);
  // The link that was made stands on its history entry: Back to this screen finds it, not the form again.
  const [made, setMade] = useKept<Made>("/pass");
  const [failure, setFailure] = useState<Failure>();
  // The form with the share and the name: closed until asked for, since most passes need neither.
  const [tuning, setTuning] = useState(false);
  // The first link is made once, when the screen has read the Hand. The press that brought the
  // reader here was the pass: it keeps nothing and names nobody. Not on a Hand that can no longer
  // be passed on. (`first` is set further down, where the Hand is known to be read.)
  const began = useRef(false);
  const first = useRef<(() => void) | undefined>(undefined);
  const canPass = !!read.data && decimals !== undefined && !stopReason(opened, read.data.state, left);
  useEffect(() => {
    if (!canPass || made || tuning || began.current) return;
    began.current = true;
    first.current?.();
  }, [canPass, made, tuning]);

  if (!read.data || decimals === undefined) {
    const failure = read.error && !read.data ? failureOf(read.error) : undefined;
    let body = <Checking />;
    if (failure && !failure.network) body = <Failed failure={failure} />;
    else if (failure || (!read.data && chain.offline)) body = <Unreachable retry={onRetry} auto={pollNow} held heading={t("pass.title")} />;
    return <Frame>{body}</Frame>;
  }
  const { coreHand: view, state } = read.data;
  const funded = view.reward > 0n;
  /** The address this pass names, once one is chosen. */
  const named = typeof picked === "object" ? picked.payee : undefined;
  const claim = opened.end.claimBps;
  const max = keepMax(claim, opened.hand.minClaimBps);
  const ctx = { core: opened.head.core, raiser: view.raiser, token: view.token };
  const closed = state === "thanked" || state === "refunded";

  const stopId = stopReason(opened, state, left);
  const stop = stopId ? t(stopId) : undefined;

  async function make(terms: { keepBps: number; payee?: Address } = { keepBps: keep, ...(named ? { payee: named } : {}) }) {
    setFailure(undefined);
    setMaking(true);
    try {
      const pass = await makePass(opened, terms, config.site, LINK_OPTIONS);
      // The new link is what this tab now holds: Copy and Share read it from memory's copy here.
      const mark = pass.address.indexOf("#");
      remember({ before: pass.address.slice(0, mark), fragment: pass.address.slice(mark + 1), via: "handover" });
      // The device keeps that it passed this Hand on (My hands, /my/passed): one record for its
      // place on the route, so a second link made here for the same Hand takes the first one's place.
      const position = opened.signedShakes.length;
      const hand = handKey(opened.head.chainId, opened.head.core, opened.hand.handId);
      await put("passed", { id: `${hand}:${position}`, hand, chainId: opened.head.chainId, core: opened.head.core, handId: opened.hand.handId.toString(), position, ...(terms.payee ? { payee: terms.payee } : {}) }).catch(() => undefined);
      setMade(pass);
      setTuning(false);
    } catch (error) {
      setFailure(failureOf(error));
      // What went wrong is said on the form, where the pass can be made by hand.
      setTuning(true);
    } finally {
      setMaking(false);
    }
  }

  first.current = () => void make({ keepBps: 0 });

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

  if (made && !tuning) {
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
          onTune={() => setTuning(true)}
          // The link as a chat will show it: the same picture the screen a Hand goes up on shows.
          message={token ? <Unfurl mode={seenAs(opened)} host={config.site.replace(/^https?:\/\//, "")} title={said.title ?? ""} content={said.content ?? ""} reward={view.reward} decimals={decimals} token={token} expiry={view.expiry} /> : undefined}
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
            <h1 className="m-0 text-[length:var(--fs-title-m)] font-extrabold leading-[1.06] tracking-[-0.03em] md:text-[length:var(--fs-title)]">{t("pass.title")}</h1>
            <p className="ah-note m-0">{stop}</p>
            <p className="ah-label ah-label--dim m-0">{t("common.tabOnly")}</p>
          </div>
        </div>
      </Frame>
    );
  }

  // The first link is on its way: nothing to choose yet.
  if (!tuning) {
    return (
      <Frame>
        <p className="ah-meta m-0" role="status" data-testid={TID.pass.busy}>
          {t("pass.making")}
        </p>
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
      <Section id="pass-hand" label={t("pass.hand.label")} beside>
        {card}
      </Section>
      {failure ? (
        <section data-testid={TID.pass.error} data-value={failure.id}>
          <ErrorBand what={t(failure.id)} code={failure.label ? t(failure.label.id, failure.label.values) : failure.code} />
        </section>
      ) : null}
      <Go>
        <SwipeButton gesture="shake" className="w-full" data-testid={TID.pass.swipe} disabled={making || !ready} aria-busy={making} aria-describedby="pass-swipe-note" onClick={() => void make()}>
          {t("pass.make")}
        </SwipeButton>
      </Go>
      {/* While the link is made the page is covered: the pass kept and the name on it are what was pressed. */}
      {making ? (
        <Busy label={t("pass.working")} testId={TID.pass.busy}>
          <p className="ah-label m-0" role="status">
            {t("pass.making")}
          </p>
        </Busy>
      ) : null}
      <section className="flex flex-col items-start gap-2">
        <p id="pass-swipe-note" className="ah-label m-0">
          {waitingFor ?? t("common.tabOnly")}
        </p>
        {/* The link already made stays as it is until another is made here. */}
        {made ? (
          <QuietButton compact variant="text" data-testid={TID.pass.tuneBack} onClick={() => setTuning(false)}>
            {t("pass.tune.back")}
          </QuietButton>
        ) : null}
      </section>
    </>
  );

  return (
    <SectionedScreen name="pass" gesture="shake">
      <Sectioned
        label={t("pass.nav.label")}
        testId={TID.pass.nav}
        sections={[
          { id: "pass-share", label: t("pass.slider"), value: funded ? percent(keep, lang) : t("pass.nav.none") },
          { id: "pass-land", label: payeeWords.nav, value: payeeSummary(picked, payeeWords) },
          { id: "pass-hand", label: t("pass.nav.hand"), beside: true },
        ]}
        side={side}
        locked={making}
      >
        {/* 1. The share. Its heading is the screen's: a screen in sections has no title above them. */}
        <Section id="pass-share" heading="h1" label={t("pass.share.title")}>
          {funded ? (
            <>
              {/* Ready shares first, as every choice on these screens is offered. Any other share is
                  "Your call", which opens the slider. */}
              <ChipRow
                label={t("pass.share.title")}
                testId={TID.pass.keepChip}
                options={[...READY_KEEPS.filter((bps) => bps <= max).map((bps) => ({ key: String(bps), label: percent(bps, lang) })), ...(max > 0 ? [{ key: "custom", label: t("pass.share.custom"), dashed: true }] : [])]}
                selectedKey={own ? "custom" : String(keep)}
                onSelect={(key) => {
                  setOwn(key === "custom");
                  if (key !== "custom") setKeep(Number(key));
                }}
              />
              {own ? (
                <input
                  id="pass-keep"
                  type="range"
                  className="ah-slider"
                  min={0}
                  max={max}
                  step={KEEP_STEP}
                  value={keep}
                  style={{ "--slider-fill": fill } as CSSProperties}
                  aria-label={t("pass.slider")}
                  aria-valuetext={percent(keep, lang)}
                  aria-describedby="pass-share-max"
                  data-testid={TID.pass.slider}
                  data-max={max}
                  onChange={(event) => setKeep(Number(event.target.value))}
                />
              ) : null}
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

        {/* 2. Who gets the thanks: who this pass names on the route, and where a share kept lands.
            Asked at 0% too, where nobody may be named. The picker's question is the section's heading. */}
        <Section id="pass-land" label={<span id="pass-land-title">{payeeWords.ask}</span>}>
          <div data-testid={TID.pass.land} data-value={named ?? ""} data-none={picked === "none" ? "true" : undefined}>
            <PayeePicker
              purpose="pass"
              allowNone={keep === 0}
              share={keep > 0}
              labelledBy="pass-land-title"
              {...(wallet.address ? { account: wallet.address } : {})}
              onConnect={() => setConnecting(true)}
              ctx={ctx}
              onChange={setPicked}
            />
          </div>
        </Section>
      </Sectioned>

      {connecting ? <ConnectSheet onClose={() => setConnecting(false)} onConnected={() => setConnecting(false)} /> : null}
    </SectionedScreen>
  );
}

/**
 * The new link: the copy row, Share, a QR on request, and what the written link says, read back
 * from its own bytes and marked "checked here".
 */
/**
 * What a chat can read of a link, as the raise screen names it: a bare link shows nothing of the
 * Hand, a described one its title, and its details too when they travel in the open with it.
 */
function seenAs(opened: OpenedAddress): Mode {
  if (opened.seen.shape !== "described") return "dark";
  return opened.publicPart.texts.length > 1 ? "public" : "unlisted";
}

function MadeView({ made, decimals, reward, message, onTune }: { made: Made; decimals: number; reward: bigint; message?: ReactNode; onTune: () => void }) {
  const lang = useLang();
  const { readBack } = made;
  const sharePct = `${percent(readBack.keptBps, lang)}${reward > 0n ? ` (${money(shareOf(reward, readBack.keptBps), decimals, lang)})` : ""}`;
  return (
    <div className="mx-auto flex w-full max-w-[620px] flex-col gap-6">
      <h1 className="m-0 text-[length:var(--fs-title-m)] font-extrabold leading-[1.06] tracking-[-0.03em] md:text-[length:var(--fs-title)]">{t("pass.made")}</h1>
      {/* The link and the ways to hand it on: the one block every screen with a ready link uses. */}
      {/* What was made, as whoever gets it will see it. */}
      {message}
      <LinkOut address={made.address} qr={made.qr} line={t("pass.sendIt")} copyTestId={TID.pass.copy} qrTestId={TID.pass.qr} />
      {/* What the link leaves its maker, read back from the link itself, and the way to change it. */}
      <div className="flex flex-col gap-2" data-testid={TID.pass.readBack} data-payee={readBack.payee ?? ""} data-bps={readBack.keptBps} data-shakes={readBack.shakes}>
        <p className="m-0 text-[length:var(--fs-body-lg)] font-bold leading-snug">
          {readBack.payee && readBack.keptBps === 0 ? (
            // Named with no share: said in words.
            t("pass.readBack.named")
          ) : readBack.payee ? (
            // Whose share it is, in words.
            t("pass.readBack.share", { pct: sharePct })
          ) : (
            t("pass.readBack.none")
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
                <span className="ah-meta ah-meta--exact break-all">{t("pass.lens.read", { shakes: readBack.shakes, shape: made.shape })}</span>
                <span className="ah-meta ah-meta--exact break-all">
                  {addrsIn(t("pass.lens.terms", { payee: readBack.payee ?? "0x0", claim: readBack.keptBps + readBack.nextClaimBps, next: readBack.nextClaimBps }), [readBack.payee])}
                </span>
              </>
            }
          />
        </span>
        <QuietButton compact variant="text" className="self-start" data-testid={TID.pass.tune} onClick={onTune}>
          {/* The word says what the press will do now: with a share already kept it changes it. */}
          {readBack.keptBps > 0 ? t("pass.tune.change") : t("pass.tune")}
        </QuietButton>
      </div>
      {/* One note, about this link: it lives on this page only. */}
      <p className="ah-label ah-label--dim m-0">{t("pass.copyNow")}</p>
    </div>
  );
}
