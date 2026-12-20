import { useEffect, useRef, useState, type ReactNode } from "react";

import { useNow } from "../../chain";
import { navigate } from "../../router";
import { stampSeed } from "../../store/db";
import { rememberText } from "../../store/memory";
import { t } from "../../i18n";
import { TID } from "../../testids";
import { castingOf, Disclose, ErrorBand, GestureEmoji, LinkOut, Mark, Proof, QuietButton, Row, shortAddress, TxRail, type TxReached, Title } from "../../ui";
import { saved, type Up } from "./flow";
import { shortOrLong, useShort } from "../../short-view";
import { Go } from "../../ui/Sectioned";
import { OnExplorer } from "../../shell/OnExplorer";
import { handPath } from "../../chain/paths";
import { offerHandPost, type Posted } from "../../bitsocial";
import { config } from "../../config";

/**
 * After the raise: "Your hand is up" and the TxRail going on to Final; then what was made, as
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
  /** For an account that repeats, after a reload: rebuild the link with one confirmation. */
  onShow?: () => void;
  showing?: boolean;
  /** Why the link did not come after `onShow`, said over its button (ui/Sectioned.tsx `Go`). */
  why?: ReactNode;
  onAgain: () => void;
  /** The Hand as whoever gets the link will see it in a chat: the message the form showed while it was written. */
  message?: (address: string | undefined) => ReactNode;
}

export function Share({ up, reached, local, chainId, txHash, blockNumber, onShow, showing, why, onAgain, message }: ShareProps) {
  const { raised, written, locked } = up;
  const handId = raised.hand.handId.toString();
  const [ticked, setTicked] = useState(false);
  const [gone, setGone] = useState(false);
  const [dropFailed, setDropFailed] = useState(false);
  const mustSave = locked && !gone;
  const now = useNow(chainId);
  // The short link of the written address, made once it is on screen (short-view.tsx): open for a public Hand.
  const short = useShort(written?.address ?? "", up.record.mode === "public");
  const post = useHandPost(up, written ? shortOrLong(short, written.address) : undefined);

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
        {reached ? (
          <div data-testid={TID.raise.txRail} data-value={reached}>
            <TxRail reached={reached} local={local} />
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
            <Row label={t("raise.share.reminder")} testId={TID.raise.reminder} disabled={mustSave} onPress={() => go(`/care${handPath({ chainId, handId })}`)} />
          </LinkOut>
          <Proof>
            <p className="ah-label m-0 flex flex-wrap items-center gap-2">
              <span>{t("raise.share.checked", { id: handId })}</span>
              <Mark kind="checked" source={<span className="ah-meta ah-meta--exact">{t("raise.share.lens.size", { bytes: written.linkBytes, shape: written.shape, qrBytes: written.qrBytes })}</span>} />
            </p>
          </Proof>
          {post ? (
            <p className={`ah-label m-0${post === "posting" || !post.ok ? " ah-label--dim" : ""}`} data-testid={TID.raise.listed} data-value={post === "posting" ? "posting" : post.ok ? "posted" : post.reason} {...(post !== "posting" && post.ok ? { "data-cid": post.cid, "data-author": post.author } : {})} role="status">
              {t(post === "posting" ? "raise.share.listing" : post.ok ? "raise.share.listed" : "raise.share.notListed")}
            </p>
          ) : null}
          {!locked ? <p className="ah-label ah-label--dim m-0">{t("raise.share.tabOnly")}</p> : null}
        </div>
      ) : onShow ? (
        <div className="flex flex-col items-start gap-3">
          <p className="ah-label m-0">{t("raise.show.why")}</p>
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
        {post && post !== "posting" && post.ok ? <span className="ah-meta ah-meta--exact break-all">{t("raise.share.lens.listed", { cid: post.cid, author: post.author })}</span> : null}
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

/** Public Hands offered to the Bitsocial community from this tab: a Share drawn again offers none twice. */
const offered = new Map<string, Promise<Posted>>();

/**
 * A public Hand's post in the configured Bitsocial community (src/bitsocial.ts), offered once its
 * link is settled: the open short link, or the long address where none could be kept. Nothing when
 * the build names no community or this tab holds no post key (a Hand shown again, after a reload).
 * The post is a copy for readers there: whatever the node answers, the Hand and its link stand.
 */
function useHandPost(up: Up, link: string | undefined): Posted | "posting" | undefined {
  const bitsocial = config.bitsocial;
  const secret = up.postSecret;
  const wanted = bitsocial !== undefined && secret !== undefined && up.record.mode === "public" && link !== undefined;
  const key = `${up.record.chainId}/${up.record.core}/${up.raised.hand.handId}`;
  const [state, setState] = useState<{ for: string; value: Posted | "posting" }>();
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    let offer = offered.get(key);
    if (!offer) {
      offer = offerHandPost(bitsocial, secret, { title: up.record.title, content: up.record.content ?? "", link }).catch((): Posted => ({ ok: false, reason: "unreachable" }));
      offered.set(key, offer);
    }
    setState({ for: key, value: "posting" });
    void offer.then((posted) => live && setState({ for: key, value: posted }));
    return () => {
      live = false;
    };
  }, [wanted, key]);
  return wanted && state?.for === key ? state.value : undefined;
}
