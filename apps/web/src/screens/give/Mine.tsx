import type { OutboxEntry } from "@ahand/deliver";

import { config } from "../../config";
import { t } from "../../i18n";
import { TID } from "../../testids";
import { CopyRow, LinkOut, Proof, QuietButton, Row, Rows, minute, useLang } from "../../ui";
import { Line, Section, Title } from "../my/parts";
import { relayCount, retryNow, useMyAnswers, useReplies } from "./deliver";
import { deliveryState } from "./flow";
import { AnswerThread } from "./Thread";

/**
 * "Your answers" on /my: every answer this device sent, read from the giver's outbox, which keeps
 * each one's give link, words and chat key. Nothing here is on the chain; the list lives on this
 * device.
 *
 * In the list an answer is one row that opens it, as a Hand is: what was answered, then where it
 * stands (when it was sent, whether it has got through, how many messages came back). Its
 * conversation stands on a page of its own (`/my/answers/<key>`), so several answers are a list,
 * not conversations stacked one under another, and a conversation has an address to come back to.
 */
export function MyAnswers() {
  const { loaded, entries } = useMyAnswers();
  return (
    <div className="flex flex-col gap-8" data-testid={TID.my.answersMine}>
      <Title>{t("my.mine.title")}</Title>
      {entries.length > 0 ? (
        <ul className="ah-hand-rows">
          {entries.map((entry) => (
            <AnswerRow key={entry.key} entry={entry} />
          ))}
        </ul>
      ) : (
        <Line>{loaded ? t("my.mine.empty") : t("common.loading")}</Line>
      )}
    </div>
  );
}

/** Where a Hand opens on this site: the short path for the canonical Core. */
export function handPath(chainId: number, core: string, handId: string): string {
  const canonical = config.cores.canonical;
  return canonical && canonical.toLowerCase() === core.toLowerCase() ? `/${chainId}/${handId}` : `/${chainId}/${core}/${handId}`;
}

function AnswerRow({ entry }: { entry: OutboxEntry }) {
  const lang = useLang();
  const { envelope } = entry;
  const delivery = deliveryState(entry.to, relayCount(), entry);
  // The asker's messages are read from the relays while the list is open: how many came says whether to look in.
  const replies = useReplies(entry.chatKey, entry.to, envelope.hand);
  return (
    <li data-testid={TID.my.answerMine} data-value={envelope.giveLink} data-delivery={delivery} data-acks={`${entry.acks}/${entry.of}`}>
      <a href={`/my/answers/${entry.key}`} className="ah-hand-row">
        <span className="ah-hand-row__title ah-hand-row__title--words">{envelope.text || t("my.mine.noWords")}</span>
        <span className="ah-hand-row__state">
          {replies.length > 0 ? (
            <span data-new="" data-testid={TID.my.answerReplies} data-value={replies.length}>
              {t("my.mine.replies", { n: replies.length })}
            </span>
          ) : null}
          {delivery === "delivered" ? null : <span>{t("my.mine.notYet")}</span>}
          <span>{minute(entry.at, lang)}</span>
        </span>
        <svg className="ah-hand-row__go" width="8" height="14" viewBox="0 0 8 14" aria-hidden="true" focusable="false">
          <path d="M1 1 L7 7 L1 13" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </a>
    </li>
  );
}

/**
 * One answer this device sent, on its own page: the conversation, whose first message is the
 * answer, and under it the way to the Hand it answered. The device keeps the Hand's number and not
 * its words, so the Hand is a row that opens it, not a card.
 *
 * The answer's link is offered as on the screen after answering (give/index.tsx): not while the
 * answer is delivered or on its way, since a helper has nobody to send it to; under the sentence
 * that says where it goes when nothing could be reached; and always under the lens, as proof.
 */
export function AnswerPage({ entryKey }: { entryKey: string }) {
  const lang = useLang();
  const { loaded, entries } = useMyAnswers();
  const entry = entries.find((one) => one.key === entryKey);
  if (!entry) {
    return (
      <div className="flex flex-col gap-4">
        <Title>{t("my.mine.one")}</Title>
        <Line>{loaded ? t("my.mine.notHere") : t("common.loading")}</Line>
        {loaded ? (
          <Rows label={t("my.mine.one")}>
            <Row href="/my/answers" label={t("my.mine.title")} />
          </Rows>
        ) : null}
      </div>
    );
  }
  const { envelope } = entry;
  const hand = envelope.hand;
  const delivery = deliveryState(entry.to, relayCount(), entry);
  const link = <LinkOut address={envelope.giveLink!} line={<Proof>{t("give.answer.label")}</Proof>} />;
  return (
    <div className="flex flex-col gap-6" data-testid={TID.my.answerPage} data-value={envelope.giveLink} data-delivery={delivery} data-acks={`${entry.acks}/${entry.of}`}>
      <div className="flex flex-col gap-2">
        <Title>{t("my.mine.one")}</Title>
        <span className="ah-label ah-label--dim">{t("my.mine.sent", { time: minute(entry.at, lang) })}</span>
        <Proof>
          <span className="ah-meta ah-exact">{t("my.mine.hand", { id: hand.handId })}</span>
        </Proof>
        {envelope.text ? null : <Line dim>{t("my.mine.noWords")}</Line>}
      </div>

      {/* The salt the words were hashed under: the helper's alone, so only they can prove the answer. */}
      {entry.answerSalt ? (
        <Proof>
          <div className="flex flex-col gap-2" data-testid={TID.my.answerSalt} data-value={entry.answerSalt}>
            <span className="ah-label">{t("my.mine.salt")}</span>
            <CopyRow value={entry.answerSalt} link={false} />
          </div>
        </Proof>
      ) : null}

      {/* The answer is the conversation's first message below, and its mark says it is on its way.
          Only an answer that has not got through says so here, with the way to try again. */}
      {delivery === "delivered" ? null : (
        <div className="flex flex-wrap items-center gap-3">
          <Line>{t("my.mine.waiting")}</Line>
          <QuietButton compact variant="text" onClick={() => void retryNow()}>
            {t("give.retry")}
          </QuietButton>
        </div>
      )}
      {delivery === "fallback" ? (
        <div className="flex flex-col gap-3">
          <Line>{t("give.fallback")}</Line>
          {link}
        </div>
      ) : (
        <Proof>{link}</Proof>
      )}

      <AnswerThread
        chatKey={entry.chatKey}
        inbox={entry.to}
        hand={hand}
        testId={TID.my.answerThread}
        {...(delivery === "delivered" ? { answerNote: <Proof>{t("my.mine.delivered", { acks: entry.acks, of: entry.of })}</Proof> } : {})}
      />

      <Rows label={t("my.mine.one")}>
        <Row href={handPath(hand.chainId, hand.core, hand.handId)} label={t("my.openHand")} />
      </Rows>
    </div>
  );
}
