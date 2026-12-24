import { readDescriptionOf, readHand, viewOf, type CoreHand } from "@ahand/sdk";
import { useCallback, useEffect, useState } from "react";
import type { Address } from "viem";

import { clientOf, trusts } from "../../chain";
import { LINK_OPTIONS } from "../../chain/paths";
import { config } from "../../config";
import { originHere } from "../../here";
import { t, useLang } from "../../i18n";
import { listingOf, refKey, type ListedHand } from "../../lists";
import { navigate } from "../../router";
import { notShown } from "../../not-shown";
import { NotFound } from "../../shell/NotFound";
import { TID } from "../../testids";
import { ErrorBand, money, Proof, QuietButton, SwipeButton, Title } from "../../ui";
import { isListed, knownToken } from "../hand/useHeld";
import { StateLine } from "../my/List";

/**
 * /hands: the open Hands people put up for everyone, and only those: the page says that most Hands
 * travel by link and are listed nowhere. Read from the configuration's lists
 * (src/lists.ts). A list only names them. The words are taken from each Hand's own address and
 * shown when they give the dataHash Core keeps, and the reward and the time are Core's, so a list
 * can leave a Hand out and can make none up. One that cannot be proved now is not in the page.
 */

const LISTINGS = (config.lists ?? []).map(listingOf);
/** Rows drawn at first and added by "Show more": each is read from Core. */
const PAGE = 20;

interface Row extends ListedHand {
  title: string;
  coreHand: CoreHand;
}

async function proved(listed: ListedHand): Promise<Row | undefined> {
  const { chainId, core, handId } = listed.hand;
  const at = { chainId, core: core as Address, handId: BigInt(handId) };
  if (!trusts(chainId, core) || notShown(at)) return undefined;
  let coreHand: CoreHand | undefined;
  const { seen, hand, publicPart } = await viewOf(
    `${originHere()}${listed.address}`,
    async (named) => {
      // The address must be this very Hand's, not another's whose words would then stand on this row.
      if (named.chainId !== chainId || named.core?.toLowerCase() !== core.toLowerCase() || named.handId !== at.handId) throw new Error("the address names another Hand");
      const read = await readHand(clientOf(chainId), at.core, at.handId);
      coreHand = read.coreHand;
      return read.hand;
    },
    LINK_OPTIONS,
  );
  if (seen.shape !== "described" || !hand || !publicPart || !coreHand || coreHand.closedAt > 0) return undefined;
  const read = readDescriptionOf(hand, publicPart);
  return read.status === "attached" && read.title ? { ...listed, title: read.title, coreHand } : undefined;
}

type Shown = { status: "loading" } | { status: "failed" } | { status: "ok"; rows: Row[]; more: number };

export default function HandsScreen() {
  if (LISTINGS.length === 0) return <NotFound />;
  return <Hands />;
}

function Hands() {
  useLang();
  const [shown, setShown] = useState<Shown>({ status: "loading" });
  const [upTo, setUpTo] = useState(PAGE);
  const [attempt, setAttempt] = useState(0);
  const again = useCallback(() => {
    setShown({ status: "loading" });
    setAttempt((n) => n + 1);
  }, []);
  useEffect(() => {
    let live = true;
    (async (): Promise<Shown> => {
      const answers = await Promise.allSettled(LISTINGS.map((listing) => listing.hands()));
      if (answers.every((answer) => answer.status === "rejected")) return { status: "failed" };
      // A Hand that stands in two lists is one row.
      const all = new Map<string, ListedHand>();
      for (const answer of answers) if (answer.status === "fulfilled") for (const one of answer.value) if (!all.has(refKey(one.hand))) all.set(refKey(one.hand), one);
      const wanted = [...all.values()].slice(0, upTo);
      let unread = 0;
      const rows = await Promise.all(wanted.map((one) => proved(one).catch(() => void unread++)));
      // Nothing could be read of any: that is the network, not an empty list.
      if (wanted.length > 0 && unread === wanted.length) return { status: "failed" };
      return { status: "ok", rows: rows.filter((row): row is Row => row !== undefined), more: Math.max(0, all.size - upTo) };
    })().then((value) => live && setShown(value));
    return () => {
      live = false;
    };
  }, [attempt, upTo]);

  return (
    <section className="mx-auto flex w-full max-w-[620px] flex-col gap-8 px-6 pb-14 pt-8 md:px-10 md:pt-12" data-screen="hands">
      <header className="flex flex-col gap-3">
        <Title>{t("hands.title")}</Title>
        <p className="m-0 text-[length:var(--fs-body-lg)] leading-snug">{t("hands.lead")}</p>
      </header>
      {shown.status === "loading" ? (
        <p className="ah-label m-0" role="status">
          {t("common.loading")}
        </p>
      ) : shown.status === "failed" ? (
        <div className="flex flex-col items-start gap-3" data-testid={TID.hands.failed}>
          <ErrorBand what={t("hands.failed")} />
          <QuietButton onClick={again}>{t("hands.again")}</QuietButton>
        </div>
      ) : shown.rows.length === 0 ? (
        <div className="flex flex-col items-start gap-3" data-testid={TID.hands.empty}>
          <p className="m-0 text-[length:var(--fs-card-title-lg)] font-extrabold tracking-[-0.02em]">{t("hands.empty")}</p>
          <SwipeButton gesture="raise" onClick={() => navigate("/raise")} className="w-full">
            {t("common.word.raise")}
          </SwipeButton>
        </div>
      ) : (
        <div className="flex flex-col items-start gap-4">
          <ul className="ah-hand-rows w-full" data-testid={TID.hands.list}>
            {shown.rows.map((row) => (
              <HandRow key={refKey(row.hand)} row={row} />
            ))}
          </ul>
          {shown.more > 0 ? <QuietButton onClick={() => setUpTo((n) => n + PAGE)}>{t("hands.more")}</QuietButton> : null}
        </div>
      )}
      {/* Whoever reads the list may need something too: the way to raise their own, once, after the list. An empty list offers it itself. */}
      {shown.status === "ok" && shown.rows.length > 0 ? (
        <div className="flex flex-col gap-3 pt-2" data-testid={TID.hands.yours}>
          <p className="m-0 text-[length:var(--fs-card-title)] font-extrabold tracking-[-0.02em]">{t("hands.yours")}</p>
          <SwipeButton gesture="raise" onClick={() => navigate("/raise")} className="w-full">
            {t("common.word.raise")}
          </SwipeButton>
        </div>
      ) : null}
      {LISTINGS.map(({ name, elsewhere }) => (
        <p key={elsewhere.url} className="ah-label ah-label--dim m-0">
          {t("hands.where", { list: name })}{" "}
          <a href={elsewhere.url} target="_blank" rel="noopener noreferrer" className="text-[color:var(--ink-a70)] underline underline-offset-[3px]" data-testid={TID.hands.elsewhere}>
            {t("hands.elsewhere", { reader: elsewhere.name })}
          </a>
          <Proof>
            {" "}
            <span className="ah-meta ah-meta--exact">{elsewhere.at}</span>
          </Proof>
        </p>
      ))}
    </section>
  );
}

/** What is asked, then what it pays, how long is left and whether people talk under it. The whole row opens the Hand. */
function HandRow({ row }: { row: Row }) {
  const lang = useLang();
  const { reward, token, expiry, closedAt } = row.coreHand;
  const decimals = knownToken(token)?.decimals;
  return (
    <li data-testid={TID.hands.item} data-value={refKey(row.hand)}>
      <a href={row.link} className="ah-hand-row">
        <Proof>
          <span className="ah-meta ah-exact">#{row.hand.handId}</span>
        </Proof>
        <span className="ah-hand-row__title">{row.title}</span>
        {/* The reward on the marker, as the Hand's own card carries what reaches the reader: money stands on amber. */}
        {reward > 0n && decimals !== undefined ? (
          <span className="ah-hand-row__reward ah-marker" data-testid={TID.hands.reward}>
            {money(reward, decimals, lang, { listed: isListed(token) })}
          </span>
        ) : null}
        <span className="ah-hand-row__state">
          <StateLine state="open" expiry={expiry} closedAt={closedAt} funded={reward > 0n} />
          {row.comments > 0 ? <span>{t("hands.comments", { n: row.comments })}</span> : null}
        </span>
      </a>
    </li>
  );
}
