import type { OutboxEntry } from "@ahand/deliver";
import { useEffect } from "react";
import { isAddressEqual, type Address, type Hex } from "viem";

import { useHand } from "../../chain";
import { config, PAYEE_CONTRACTS } from "../../config";
import { navigate } from "../../router";
import { rememberText } from "../../store/memory";
import { deviceClock, type GivenRecord, handKey } from "../../store/db";
import { t } from "../../i18n";
import { useInMiniApp } from "../../miniapp";
import { TID } from "../../testids";
import { CopyRow, LinkOut, Proof, QuietButton, Row, Rows, minute, money, useLang, useWords, Loading } from "../../ui";
import { handPath } from "../../chain/paths";
import { useWallet } from "../../wallet";
import { useGivenRead } from "../../store/helped";
import { NothingHere, Section, Title, useComing } from "../my/parts";
import { forgetBrought, relayCount, retryNow, useMyAnswers, useReplies } from "./deliver";
import { useHeld } from "./signed-reply";
import { claimAmount, deliveryState } from "./flow";
import { useGiven } from "./given";
import { GiverDownLine, GiverDownNote } from "../down/entry";
import { Donate } from "../thank/Donate";
import { CameByLink, OpenShelf, OtherDevice } from "./OtherDevice";
import { tipPaysPasses } from "../thank/model";
import { useOwnThanked, useOwnThankedRoute, type PlaceOfHand } from "../thank/thanked";
import { AnswerThread } from "./Thread";
import { watchAnswers } from "./watch";
import { TipLines, TipsLine } from "../my/tips";
import { isListed, useDecimals } from "../hand/useHeld";
import { StateLine } from "../my/List";

/**
 * "Your answers" on /my: every answer this device sent, read from the giver's outbox, which keeps
 * each one's give link, words and chat key. Nothing here is on the chain; the list lives on this
 * device.
 *
 * In the list an answer is one row that opens it, as a Hand is: what was answered, then where it
 * stands (when it was sent, whether it has got through, how many messages came back). Its
 * conversation stands on a page of its own (`/my/given/<key>`), so several answers are a list,
 * not conversations stacked one under another, and a conversation has an address to come back to.
 * An answer no outbox entry holds (no inbox, no relay: given.ts) is a row too, with no conversation.
 */
export function MyGiven() {
  const { loaded, entries } = useMyAnswers();
  const given = useGiven();
  const wallet = useWallet();
  const account = wallet.status === "connected" ? wallet.address : undefined;
  // Inside a Farcaster client the giver may be told of what comes to these answers: watched again as the list opens.
  const told = useInMiniApp() && config.notify === true && loaded;
  useEffect(() => {
    if (told) void watchAnswers(entries, Math.floor(deviceClock() / 1000)).catch(() => undefined);
  }, [told]);
  const coming = useComing(account, useGivenRead());
  const rows = [...entries.map((entry) => ({ at: entry.at, key: entry.key, row: <AnswerRow key={entry.key} entry={entry} /> })), ...given.records.map((record) => ({ at: record.at, key: record.id, row: <GivenRow key={record.id} record={record} /> }))].sort(
    (a, b) => b.at - a.at || a.key.localeCompare(b.key),
  );
  return (
    <div className="flex flex-col gap-8" data-testid={TID.my.givenList}>
      <Title>{t("my.mine.title")}</Title>
      <CameByLink />
      {rows.length > 0 ? (
        <ul className="ah-hand-rows">{rows.map(({ row }) => row)}</ul>
      ) : (
        <NothingHere loaded={loaded && given.loaded} coming={coming} account={account}>
          {t("my.mine.empty")}
        </NothingHere>
      )}
      <OpenShelf account={account} />
      <OtherDevice account={account} some={rows.length > 0} coming={coming} />
    </div>
  );
}

/**
 * How the Hand ended for an answer: thanked for it and with how much, thanked for another, or closed
 * with nobody thanked. The words are the ones the Hand's card says on the giver's own beat. Nothing
 * while the Hand is open, or while the network has not said whose answer was thanked.
 */
function AnswerEnding({ hand, giveLink, page = false }: { hand: PlaceOfHand; giveLink: string | undefined; /** On the answer's own page, where the thanks is a sentence. */ page?: boolean }) {
  const lang = useLang();
  const { route } = useWords();
  const read = useHand(hand.core as Address, BigInt(hand.handId), hand.chainId);
  const give = useOwnThanked(read.data?.state, hand, giveLink);
  const coreHand = read.data?.coreHand;
  const decimals = useDecimals(coreHand?.token, hand.chainId);
  if (!coreHand || give === undefined) return null;
  const { state } = read.data!;
  if (!give) {
    return (
      <span className="ah-ending" data-testid={TID.my.ending} data-value={state === "thanked" ? "other" : state}>
        {state === "thanked" ? route.thankedOther : <StateLine state={state} expiry={coreHand.expiry} closedAt={coreHand.closedAt} funded={coreHand.reward > 0n} />}
      </span>
    );
  }
  return (
    <>
      {page ? <span data-testid={TID.my.givenThanked}>{t("thank.fund.thanked")}</span> : <span className="ah-ending">{route.thankedYou}</span>}
      {coreHand.reward > 0n && decimals !== undefined ? (
        <span data-testid={TID.my.ending} data-value="thanked">
          {money(claimAmount(coreHand.reward, give.claimBps), decimals, lang, { listed: isListed(coreHand.token) })}
        </span>
      ) : null}
    </>
  );
}

function AnswerRow({ entry }: { entry: OutboxEntry }) {
  const lang = useLang();
  const { envelope } = entry;
  const delivery = deliveryState(entry.to, relayCount(), entry);
  // The raiser's messages are read from the relays while the list is open: how many came says whether to look in.
  const replies = useReplies(entry.chatKey, entry.to, envelope.hand);
  const brought = useHeld(envelope.replyTo)?.byLink === "brought";
  return (
    <li data-testid={TID.my.givenItem} data-value={envelope.giveLink} data-delivery={delivery} data-acks={`${entry.acks}/${entry.of}`}>
      <a href={`/my/given/${entry.key}`} className="ah-hand-row">
        <span className="ah-hand-row__title ah-hand-row__title--words">{envelope.text || t("my.mine.noWords")}</span>
        <span className="ah-hand-row__state">
          {replies.length > 0 ? (
            <span data-new="" data-testid={TID.my.givenReplies} data-value={replies.length}>
              {t("my.mine.replies", { n: replies.length })}
            </span>
          ) : null}
          {delivery === "delivered" ? null : <span>{t("my.mine.notYet")}</span>}
          {brought ? <span>{t("my.other.byLink")}</span> : null}
          <AnswerEnding hand={envelope.hand} giveLink={envelope.giveLink} />
          {envelope.giveLink ? <TipsLine hand={envelope.hand} place={{ kind: "giver", giveLink: envelope.giveLink }} /> : null}
          <GiverDownNote chatKey={entry.chatKey} inbox={entry.to} hand={envelope.hand} giveLink={envelope.giveLink} />
          <span>{minute(entry.at, lang)}</span>
        </span>
        <svg className="ah-hand-row__go" width="8" height="14" viewBox="0 0 8 14" aria-hidden="true" focusable="false">
          <path d="M1 1 L7 7 L1 13" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </a>
    </li>
  );
}

/** On a Hand's own page (screens/hand): the answers this device sent to it, as the same rows. */
export function AnswersTo({ hand }: { hand: PlaceOfHand }) {
  const isThis = (one: PlaceOfHand) => handKey(one.chainId, one.core, one.handId) === handKey(hand.chainId, hand.core, hand.handId);
  const entries = useMyAnswers().entries.filter((entry) => isThis(entry.envelope.hand));
  const records = useGiven().records.filter((record) => isThis(record.hand));
  if (entries.length + records.length === 0) return null;
  return (
    <Section label={t("my.mine.title")} testId={TID.hand.answered}>
      <ul className="ah-hand-rows">
        {entries.map((entry) => (
          <AnswerRow key={entry.key} entry={entry} />
        ))}
        {records.map((record) => (
          <GivenRow key={record.id} record={record} />
        ))}
      </ul>
    </Section>
  );
}

/** An answer the giver passes on by hand: its words, and when it was written. */
function GivenRow({ record }: { record: GivenRecord }) {
  const lang = useLang();
  return (
    <li data-testid={TID.my.givenItem} data-value={record.giveLink} data-delivery="by-hand">
      <a href={`/my/given/${record.id}`} className="ah-hand-row">
        <span className="ah-hand-row__title ah-hand-row__title--words">{record.words || t("my.mine.noWords")}</span>
        <span className="ah-hand-row__state">
          <span>{t("my.mine.byHand")}</span>
          <AnswerEnding hand={record.hand} giveLink={record.giveLink} />
          <TipsLine hand={record.hand} place={{ kind: "giver", giveLink: record.giveLink }} />
          <span>{minute(record.at, lang)}</span>
        </span>
        <svg className="ah-hand-row__go" width="8" height="14" viewBox="0 0 8 14" aria-hidden="true" focusable="false">
          <path d="M1 1 L7 7 L1 13" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </a>
    </li>
  );
}

/** The salt the words were hashed under: the giver's alone, so only they can prove the answer. */
function SaltLine({ salt }: { salt: Hex }) {
  return (
    <Proof>
      <div className="flex flex-col gap-2" data-testid={TID.my.givenSalt} data-value={salt}>
        <span className="ah-label">{t("my.mine.salt")}</span>
        <CopyRow value={salt} link={false} />
      </div>
    </Proof>
  );
}

/** On an answer a link brought: that it did, since anyone can make such a link, and the way to let go of it here. */
function Brought({ thread }: { thread: string }) {
  if (useHeld(thread)?.byLink !== "brought") return null;
  return (
    <div className="flex flex-col items-start gap-2" data-testid={TID.my.otherBrought}>
      <p className="ah-label m-0">{t("my.other.brought")}</p>
      <QuietButton data-testid={TID.my.otherDrop} onClick={() => void forgetBrought(thread).then(() => navigate("/my/given"))}>
        {t("my.other.drop")}
      </QuietButton>
    </div>
  );
}

/**
 * An answer no outbox entry holds, on its own page: its words, the link to pass on by hand, the
 * salt under the lens, and the way to the Hand. There is no conversation: nothing was delivered.
 */
function GivenPage({ record }: { record: GivenRecord }) {
  const lang = useLang();
  const hand = record.hand;
  return (
    <div className="flex flex-col gap-6" data-testid={TID.my.givenPage} data-value={record.giveLink} data-delivery="by-hand">
      <div className="flex flex-col gap-2">
        <Title>{t("my.mine.one")}</Title>
        <span className="ah-label ah-label--dim">{t("my.mine.written", { time: minute(record.at, lang) })}</span>
        <p className="ah-label m-0 flex flex-wrap gap-x-3 empty:hidden">
          <AnswerEnding hand={hand} giveLink={record.giveLink} page />
        </p>
        <Proof>
          <span className="ah-meta ah-exact">{t("my.mine.hand", { id: hand.handId })}</span>
        </Proof>
        {record.words ? <p className="ah-note m-0 whitespace-pre-wrap">{record.words}</p> : <p className="ah-label ah-label--dim m-0">{t("my.mine.noWords")}</p>}
      </div>
      <TipLines hand={hand} giveLink={record.giveLink} />
      <SaltLine salt={record.answerSalt} />
      <div className="flex flex-col gap-3">
        <p className="ah-label m-0">{t("give.fallback")}</p>
        <LinkOut address={record.giveLink} casting="never" line={<Proof>{t("give.answer.label")}</Proof>} />
      </div>
      <Rows label={t("my.mine.one")}>
        <Row href={handPath(hand)} label={t("my.openHand")} />
        <HelperThanked hand={hand} giveLink={record.giveLink} />
      </Rows>
    </div>
  );
}

/**
 * One answer this device sent, on its own page: the conversation, whose first message is the
 * answer, and under it the way to the Hand it answered. The device keeps the Hand's number and not
 * its words, so the Hand is a row that opens it, not a card.
 *
 * The answer's link is offered as on the screen after answering (give/index.tsx): not while the
 * answer is delivered or on its way, since a giver has nobody to send it to; under the sentence
 * that says where it goes when nothing could be reached; and always under the lens, as proof.
 */
export function MyGivenPage({ entryKey }: { entryKey: string }) {
  const lang = useLang();
  const { loaded, entries } = useMyAnswers();
  const given = useGiven();
  const entry = entries.find((one) => one.key === entryKey);
  const record = entry ? undefined : given.records.find((one) => one.id === entryKey);
  if (record) return <GivenPage record={record} />;
  if (!entry) {
    return (
      <div className="flex flex-col gap-4">
        <Title>{t("my.mine.one")}</Title>
        {loaded && given.loaded ? <p className="ah-label m-0">{t("my.mine.notHere")}</p> : <Loading>{t("common.loading")}</Loading>}
        {loaded && given.loaded ? (
          <Rows label={t("my.mine.one")}>
            <Row href="/my/given" label={t("my.mine.title")} />
          </Rows>
        ) : null}
      </div>
    );
  }
  const { envelope } = entry;
  const hand = envelope.hand;
  const delivery = deliveryState(entry.to, relayCount(), entry);
  const link = <LinkOut address={envelope.giveLink!} casting="never" line={<Proof>{t("give.answer.label")}</Proof>} />;
  return (
    <div className="flex flex-col gap-6" data-testid={TID.my.givenPage} data-value={envelope.giveLink} data-delivery={delivery} data-acks={`${entry.acks}/${entry.of}`}>
      <div className="flex flex-col gap-2">
        <Title>{t("my.mine.one")}</Title>
        <p className="ah-label m-0 flex flex-wrap gap-x-3 empty:hidden">
          <AnswerEnding hand={hand} giveLink={envelope.giveLink} page />
        </p>
        <Proof>
          <span className="ah-meta ah-exact">{t("my.mine.hand", { id: hand.handId })}</span>
        </Proof>
        {/* The answer's own message says its day and time: only one with no words has them said here. */}
        {envelope.text ? null : <p className="ah-label ah-label--dim m-0">{t("my.mine.sent", { time: minute(entry.at, lang) })}</p>}
      </div>

      {entry.answerSalt ? <SaltLine salt={entry.answerSalt} /> : null}

      <Brought thread={envelope.replyTo} />

      {/* The answer is the conversation's first message below, and its mark says it is on its way.
          Only an answer that has not got through says so here, with the way to try again. */}
      {delivery === "delivered" ? null : (
        <div className="flex flex-wrap items-center gap-3">
          <p className="ah-label m-0">{t("my.mine.waiting")}</p>
          <QuietButton compact variant="text" onClick={() => void retryNow()}>
            {t("give.retry")}
          </QuietButton>
        </div>
      )}
      {delivery === "fallback" ? (
        <div className="flex flex-col gap-3">
          <p className="ah-label m-0">{t("give.fallback")}</p>
          {link}
        </div>
      ) : (
        <Proof>{link}</Proof>
      )}

      <AnswerThread
        chatKey={entry.chatKey}
        inbox={entry.to}
        hand={hand}
        testId={TID.my.givenThread}
        {...(delivery === "delivered" ? { answerNote: <Proof>{t("my.mine.delivered", { acks: entry.acks, of: entry.of })}</Proof> } : {})}
      />
      <GiverDownLine chatKey={entry.chatKey} inbox={entry.to} hand={hand} entryKey={entry.key} giveLink={envelope.giveLink} />

      <Rows label={t("my.mine.one")}>
        <Row href={handPath(hand)} label={t("my.openHand")} />
        <HelperThanked hand={hand} giveLink={envelope.giveLink} />
      </Rows>
    </div>
  );
}

/**
 * On the page of an answer this device sent, once the Hand was thanked for that very answer: a tip
 * from the helper's own money to those who passed it on, then what can still be left in Signals
 * (thank/Donate.tsx). The Hand and the thanks are read once for both, so neither stands before the
 * other is known. That it was thanked is said at the page's head (`AnswerEnding`), where neither row
 * stands too: with a one-time key, with its 🙌 recorded already.
 *
 * The tip is one quiet row that hands this answer's own link to /tip, as the raiser's card does
 * (my/Answer.tsx). It stands only where Tip stands over the build's Core and a tip from the helper
 * would pay a pass on the answer's route (model.ts `tipPaysPasses`): a tip pays each pass its kept
 * share and nothing more, and a share for the helper stays with the helper. The helper is the
 * Give's payee, and the account in, if one is, must be that payee: from any other the Give's own
 * share would leave as well. Before the thanks it would put the route on the chain early. Donate
 * comes last, after its own reads, so nothing that already stands moves for it.
 */
function HelperThanked({ hand, giveLink }: { hand: PlaceOfHand; giveLink: string | undefined }) {
  const handId = BigInt(hand.handId);
  const tippable = config.tip !== null && config.cores.canonical !== null && hand.chainId === config.chain.id && isAddressEqual(hand.core as Address, config.cores.canonical);
  const reads = config.signals !== undefined || tippable;
  const read = useHand(reads ? (hand.core as Address) : undefined, handId, hand.chainId);
  const route = useOwnThankedRoute(reads ? read.data?.state : undefined, hand, giveLink);
  const wallet = useWallet();
  const account = wallet.status === "connected" ? wallet.address : undefined;
  if (!route || !read.data) return null;
  const { give, signedShakes } = route;
  const coreHand = read.data.coreHand;
  const tipper = account ?? give.payee;
  const tips =
    tippable &&
    giveLink !== undefined &&
    isAddressEqual(tipper, give.payee) &&
    tipPaysPasses(signedShakes, give, { tipper, tip: config.tip!, core: hand.core as Address, raiser: coreHand.raiser, token: coreHand.token, signals: PAYEE_CONTRACTS.signals });
  const tip = () => {
    rememberText(giveLink!, "handover");
    navigate("/tip");
  };
  return (
    <>
      {tips ? <Row label={t("my.mine.tipPassers")} onPress={tip} testId={TID.my.givenTip} /> : null}
      {config.signals ? <Donate side="giving" chainId={hand.chainId} core={hand.core as Address} handId={handId} hand={coreHand} give={give} /> : null}
    </>
  );
}
