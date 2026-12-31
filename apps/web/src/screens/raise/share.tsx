import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { withInk } from "@ahand/card";

import { useNow } from "../../chain";
import { navigate, pressHere } from "../../router";
import { stampSeed } from "../../store/db";
import { rememberText } from "../../store/memory";
import { t } from "../../i18n";
import { TID } from "../../testids";
import { castingOf, Disclose, ErrorBand, GestureEmoji, LinkOut, Mark, Proof, QuietButton, Row, shortAddress, TxRail, type TxReached, Title, Loading, useLens } from "../../ui";
import { saved, type Up } from "./flow";
import { useRaisedCopies } from "../../store/copies";
import { shortOrLong, useShort } from "../../short-view";
import { Go } from "../../ui/Sectioned";
import { OnExplorer } from "../../shell/OnExplorer";
import { TellMe } from "../../shell/TellMe";
import { useCardInk } from "../../shell/card-ink";
import { handPath } from "../../chain/paths";
import { listingOf, offerToLists, outcomeOf, type Answered } from "../../lists";
import { config, LIST_SHAKERS, type ListShaker } from "../../config";
import { LINK_OPTIONS, knownToken, useNameOf } from "../hand/useHeld";
import { makeShort } from "../../short";
import { listLinkOf } from "./listed";

/**
 * After the raise: "Your hand is up" (the TxRail going on to Final is the lens's); then what was made, as
 * whoever gets the link will see it in a chat; the one thing to do with it (copy the link, or
 * share it where the system can); and the other ways as a short list of quiet rows: show the QR
 * (bare, everything inside, digits), print a card, add a reminder. The ways on (another hand, My
 * hands) are two plain links at the foot. For an account whose confirmations differ, the band and
 * the required "I saved the link", which deletes the locked copy.
 */

export interface ShareProps {
  up: Up;
  /** How far the raise has got; left out for a hand shown again long after, when nothing is followed. */
  reached?: TxReached;
  local: boolean;
  chainId: number;
  txHash?: string;
  blockNumber?: bigint;
  /** No link on the screen (after a reload, or it could not be written): it is written again, with one confirmation for an account that repeats, else from the locked copy. */
  onShow?: () => void;
  showing?: boolean;
  /** Why the link did not come after `onShow`, said over its button (ui/Sectioned.tsx `Go`). */
  why?: ReactNode;
  onAgain: () => void;
  /** The Hand as whoever gets the link will see it in a chat: the message the form showed while it was written. */
  message?: (address: string | undefined) => ReactNode;
}

export function Share({ up, reached, local, chainId, txHash, blockNumber, onShow, showing, why, onAgain, message }: ShareProps) {
  const { raised, locked } = up;
  // The address as it is handed over: with this device's choice of the picture's ground in it.
  const ink = useCardInk();
  const written = useMemo(() => (up.written ? { ...up.written, address: withInk(up.written.address, ink) } : undefined), [up.written, ink]);
  const handId = raised.hand.handId.toString();
  const [ticked, setTicked] = useState(false);
  const [gone, setGone] = useState(false);
  const [dropFailed, setDropFailed] = useState(false);
  // With no link on the screen there is nothing to save yet: the locked copy waits, and the ways on are open.
  const mustSave = locked && written !== undefined && !gone;
  const now = useNow(chainId);
  // The short link of the written address, made once it is on screen (short-view.tsx): open for a public Hand.
  const short = useShort(written?.address ?? "", up.record.mode === "public");
  const lists = useLists(up, written ? shortOrLong(short, written.address) : undefined);
  const listLine = lists?.value === "offering" ? (
    <Loading data-testid={TID.raise.listed} data-value={lists.value}>
      {t(LIST_LINE.offering, { lists: lists.names.join(", ") })}
    </Loading>
  ) : lists ? (
    <p className={`ah-label m-0${lists.value === "listed" ? "" : " ah-label--dim"}`} data-testid={TID.raise.listed} data-value={lists.value} role="status">
      {t(LIST_LINE[lists.value], { lists: lists.names.join(", ") })}{" "}
      {lists.value === "listed" && !mustSave ? (
        <a href="/hands" data-testid={TID.raise.listedOpen} className="underline underline-offset-[3px]">
          {t("raise.share.listed.open")}
        </a>
      ) : null}
    </p>
  ) : null;

  useRaisedCopies();
  // The first time the link is on screen, by the chain's clock: the sweep deletes the locked copy
  // a day later at the latest, ticked or not (sweep.ts).
  const stamped = useRef(false);
  const shownAt = locked && written && now ? now.timestamp : undefined;
  useEffect(() => {
    if (shownAt === undefined || stamped.current) return;
    stamped.current = true;
    void stampSeed(up.record.intent, "shownAt", shownAt).catch(() => undefined);
  }, [shownAt, up.record.intent]);

  // Leaving before "I saved the link" asks first: the locked copy is the only other way back to it.
  useEffect(() => {
    if (!mustSave) return;
    const hold = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", hold);
    return () => window.removeEventListener("beforeunload", hold);
  }, [mustSave]);

  const tick = async (on: boolean) => {
    setTicked(on);
    if (!on) return;
    try {
      await saved(up.record);
      setGone(true);
    } catch {
      setDropFailed(true);
    }
  };

  const lens = useLens();
  const go = (to: string) => {
    if (written) rememberText(written.address, "handover");
    navigate(to);
  };

  return (
    <section className="flex flex-col gap-6" aria-labelledby="raise-up-title">
      <div className="flex flex-col gap-3" data-testid={TID.raise.up} data-hand-id={handId} data-data-hash={raised.hand.dataHash} data-root-key={raised.hand.rootKey}>
        <Title id="raise-up-title">
          <GestureEmoji kind="raise" className="mr-2" />
          {t("raise.up")}
        </Title>
        {/* The heading says the hand is up: how far the raise has got is the lens's. */}
        {reached ? (
          <div data-testid={TID.raise.txRail} data-value={reached} hidden={!lens}>
            {lens ? <TxRail reached={reached} local={local} /> : null}
          </div>
        ) : null}
      </div>

      {locked && written ? (
        <div className="flex flex-col gap-2" data-testid={TID.raise.lockedCopy} data-state={gone ? "gone" : "locked"}>
          {!gone ? <ErrorBand what={t("raise.locked.band")} kept={t("raise.locked.inbox")} /> : null}
        </div>
      ) : null}

      {written ? (
        <div className="flex flex-col gap-5">
          {/* What was made, as whoever gets it will see it, then the one thing to do with it. */}
          {message?.(shortOrLong(short, written.address))}
          {/* The link and the ways to hand it on: the one block every screen with a ready link uses. */}
          <LinkOut address={written.address} qr={written.qr} line={t("raise.share.line")} short={short} casting={castingOf(up.record.mode)} shareText={(address) => `${t("raise.share.line")}\n${address}`} qrNote={<Proof>{t("raise.share.qrNote")}</Proof>} copyTestId={TID.raise.copy} qrTestId={TID.raise.qr} printTestId={TID.raise.print} {...(mustSave ? {} : { onPrint: () => go("/print") })}>
            <Row
              label={t("raise.share.reminder")}
              testId={TID.raise.reminder}
              disabled={mustSave}
              href={`/care${handPath({ chainId, handId })}`}
              onPress={(event) => {
                if (!pressHere(event)) return;
                event.preventDefault();
                go(`/care${handPath({ chainId, handId })}`);
              }}
            />
            {/* Told in this browser once an answer comes, with the page closed (notify.ts). */}
            <TellMe />
          </LinkOut>
          <Proof>
            <p className="ah-label m-0 flex flex-wrap items-center gap-2">
              <span>{t("raise.share.checked", { id: handId })}</span>
              <Mark kind="checked" source={<span className="ah-meta ah-meta--exact">{t("raise.share.lens.size", { bytes: written.linkBytes, shape: written.shape, qrBytes: written.qrBytes })}</span>} />
            </p>
          </Proof>
          {/* Said once it is so. That it is on its way, or that a list did not take it, asks nothing of the raiser: the lens says it. */}
          {lists?.value === "listed" ? listLine : listLine ? <Proof>{listLine}</Proof> : null}
        </div>
      ) : onShow ? (
        <div className="flex flex-col items-start gap-3">
          <p className="ah-label m-0">{t(locked ? "my.link.lockedHere" : "raise.show.why")}</p>
          <Go pinned={false} said={why}>
            <QuietButton className="self-start" data-testid={`${TID.raise.copy}-show`} disabled={showing} onClick={onShow}>
              {t("raise.show")}
            </QuietButton>
          </Go>
        </div>
      ) : null}

      {locked && written ? (
        <div className="flex flex-col gap-2">
          <label className="ah-check">
            <input type="checkbox" data-testid={TID.raise.savedTick} checked={ticked} disabled={gone} onChange={(event) => void tick(event.target.checked)} />
            <span>{t("raise.locked.tick")}</span>
          </label>
          {gone ? (
            <p className="ah-label m-0" data-testid={TID.raise.copyGone} role="status">
              {t("raise.locked.gone")}
            </p>
          ) : (
            <p className="ah-label ah-label--dim m-0">{t("raise.locked.leave")}</p>
          )}
          {dropFailed ? <ErrorBand what={t("common.error.unknown")} /> : null}
        </div>
      ) : null}

      <Disclose label={t("raise.share.evidence")} summary={`HAND ${handId}`}>
        <span className="ah-meta ah-meta--exact">
          {t("raise.share.lens.raised", { id: handId, block: blockNumber !== undefined ? blockNumber.toString() : "—", tx: txHash ? shortAddress(txHash) : "—" })}
        </span>
        {txHash ? <OnExplorer tx={txHash} /> : null}
        <span className="ah-meta ah-meta--exact break-all">raiser {raised.hand.raiser}</span>
        <span className="ah-meta ah-meta--exact break-all">token {raised.hand.token} · reward {raised.reward.toString()}</span>
        <span className="ah-meta ah-meta--exact">expiry {raised.expiry} · payoutGasK {raised.hand.payoutGasK} · minClaimBps {raised.hand.minClaimBps}</span>
        <span className="ah-meta ah-meta--exact break-all">rootKey {raised.hand.rootKey}</span>
        <span className="ah-meta ah-meta--exact break-all">dataHash {raised.hand.dataHash}</span>
        {lists?.value === "listed" ? LIST_SHAKERS.map(({ name, address }) => (
          <span key={address} className="ah-meta ah-meta--exact break-all">
            {t("raise.share.lens.listShaker", { name, address })}
          </span>
        )) : null}
        {lists?.answers.map(({ name, offered }) =>
          offered.ok ? (
            <span key={offered.id} className="ah-meta ah-meta--exact break-all">
              {t("raise.share.lens.listed", { list: name, id: offered.id, author: offered.author })}
            </span>
          ) : (
            <span key={name} className="ah-meta ah-meta--exact break-all">
              {name}: {offered.detail ?? offered.reason}
            </span>
          ),
        )}
        <Mark kind="chain" />
      </Disclose>

      {/* The ways on from here are not this screen's action: plain links, this Hand's own page, where its answers come, first. */}
      <div className="flex flex-wrap gap-x-6 gap-y-2">
        <QuietButton compact variant="text" disabled={mustSave} data-testid={TID.raise.own} onClick={() => navigate(`/my/raised${handPath({ chainId, handId })}`)}>
          {t("raise.share.own")}
        </QuietButton>
        <QuietButton compact variant="text" disabled={mustSave} onClick={onAgain}>
          {t("raise.share.again")}
        </QuietButton>
        <QuietButton compact variant="text" disabled={mustSave} onClick={() => navigate("/my/raised")}>
          {t("common.word.myHands")}
        </QuietButton>
      </div>
    </section>
  );
}

/** The open lists of this build (config `lists`). */
const LISTINGS = (config.lists ?? []).map(listingOf);

const LIST_LINE = { offering: "raise.share.listing", listed: "raise.share.listed", "not-listed": "raise.share.notListed" } as const;

/** Public Hands offered from this tab: a Share drawn again offers none twice. */
const offers = new Map<string, Promise<Answered[]>>();

/**
 * A public Hand in the build's open lists (src/lists.ts), offered once its link is settled: the open
 * short link, or the long address where none could be kept. Nothing when the build names no list or
 * this tab holds no key for one (a Hand shown again, after a reload). A list with a `shaker` gets a
 * link of its own, passed on through it (listed.ts). Whatever the lists answer, the Hand and its
 * link stand.
 */
function useLists(up: Up, link: string | undefined): { value: keyof typeof LIST_LINE; names: string[]; answers: Answered[] } | undefined {
  const secrets = up.listSecrets;
  const wanted = LISTINGS.length > 0 && secrets !== undefined && link !== undefined;
  const key = `${up.record.chainId}/${up.record.core}/${up.raised.hand.handId}`;
  const [state, setState] = useState<{ for: string; answers: Answered[] }>();
  const { reward, expiry, hand } = up.raised;
  const decimals = knownToken(hand.token)?.decimals;
  const by = useNameOf(wanted ? hand.raiser : undefined, true)?.name;
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    let offer = offers.get(key);
    if (!offer) {
      const short = async (address: string) => (await makeShort(address, config.site, config.relays, { open: true, ...(config.firstRelays ? { first: config.firstRelays } : {}) }))?.link;
      const through = async (shaker: ListShaker) => (up.written ? listLinkOf(up.written.address, hand, shaker, { site: config.site, options: LINK_OPTIONS, short }) : undefined);
      offer = offerToLists(LISTINGS, { title: up.record.title, content: up.record.content ?? "", link, ...(by ? { by } : {}), terms: { reward, ...(decimals !== undefined ? { decimals } : {}), expiry } }, secrets, through);
      offers.set(key, offer);
    }
    void offer.then((answers) => live && setState({ for: key, answers }));
    return () => {
      live = false;
    };
  }, [wanted, key]);
  if (!wanted) return undefined;
  if (state?.for !== key) return { value: "offering", names: [...new Set(LISTINGS.map((listing) => listing.name))], answers: [] };
  const { listed, names } = outcomeOf(state.answers);
  return { value: listed ? "listed" : "not-listed", names, answers: state.answers };
}
