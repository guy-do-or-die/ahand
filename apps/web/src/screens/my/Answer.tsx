import type { HandRef } from "@ahand/deliver";
import { useState } from "react";
import type { Hex } from "viem";

import { useHand } from "../../chain";
import { navigate } from "../../router";
import type { InboxRecord } from "../../store/db";
import { rememberText } from "../../store/memory";
import { TID } from "../../testids";
import { t } from "../../i18n";
import { Chat, ChatBox, Mark, type ChatLine, Proof, QuietButton, RouteProofs, SwipeButton, count, minute, money, percent, railHandsOf, shortAddress, useLang, useLens, type RailHand } from "../../ui";
import { handPath } from "../give/Mine";
import { useThanksOnWay, type AnswerRead, type ThankOnWay } from "./hooks";
import { reply, threadOf, useInboxVersion } from "./inbox";
import { predictSplit } from "./logic";
import { Line, Section } from "./parts";

/**
 * One message that reached this Hand's inbox. An answer only after Core's
 * `checkGive` said yes: then the helper's words (labelled as theirs), the route as people, who
 * would get what, "Thank", and a reply box. Anything Core or the link refused is listed with
 * its plain reason.
 */
export function AnswerCard(props: {
  read: AnswerRead;
  handKey: string;
  ref_: HandRef;
  reward: bigint;
  decimals: number;
  open: boolean;
  /** The Hand's inbox secret, to reply from; none while locked. */
  inboxSecret?: Hex;
}) {
  const { read, reward, decimals, open } = props;
  const lang = useLang();
  const lens = useLens();
  const judged = read.judged;
  const firstSeen = minute(Math.floor(read.record.firstSeen / 1000), lang);

  if (!judged || judged.verdict === "offline") {
    // Not judged yet: still asking Core, or the network did not answer (asked again when it does).
    return (
      <article className="ah-card flex flex-col gap-2 p-4" aria-busy={judged ? undefined : "true"}>
        <Line>{t("my.answers.checking")}</Line>
        {judged ? <Line dim>{t("common.time.offline")}</Line> : null}
      </article>
    );
  }

  if (judged.verdict === "refused") {
    return (
      <article className="ah-card flex flex-col gap-2 border-dashed p-4" data-testid={TID.my.answerRefused} data-value={judged.messageId}>
        <p className="ah-meta m-0">{t("my.refused.title")}</p>
        <p className="m-0 font-semibold">{t(judged.messageId)}</p>
        {read.record.words ? (
          <p className="ah-label ah-label--dim m-0">
            {t("my.answer.words")}: {t("my.answer.quoted", { words: read.record.words })}
          </p>
        ) : null}
        <Proof>
          <p className="ah-meta ah-meta--dim m-0">{t("my.lens.firstSeen", { time: firstSeen })}</p>
        </Proof>
      </article>
    );
  }

  const { opened } = judged;
  const give = opened.signedGive!.give;
  const rows = predictSplit(reward, opened.signedShakes, give);
  const hands: RailHand[] = railHandsOf(opened, { helper: "signer" });
  const helps = rows[rows.length - 1]!.amount;
  const passed = reward - helps;
  const sum = (amount: bigint) => money(amount, decimals, lang);
  const thank = () => {
    rememberText(read.record.giveLink, "handover");
    navigate("/thank");
  };

  return (
    <article className="ah-card flex flex-col gap-4 p-4 md:p-5" data-testid={TID.my.answer} data-value={judged.giveHash}>
      {/* The answer is the conversation's first message: the helper's words, then the thread. */}
      {read.record.words ? null : <Line dim>{t("my.answer.noWords")}</Line>}
      <Thread handKey={props.handKey} ref_={props.ref_} secret={props.inboxSecret} peer={read.record.replyTo as Hex | undefined} first={read.record.words} firstAt={Math.floor(read.record.firstSeen / 1000)} />

      {open ? (
        <div className="flex flex-col gap-3">
          <SwipeButton gesture="bow" variant="amber" className="w-full" data-testid={TID.my.answerThank} onClick={thank}>
            {t("my.answer.thank")}
          </SwipeButton>
          {/* Who gets what, in one quiet sentence under the action: the whole split stands on /thank, where the button leads. */}
          <Line dim>{reward === 0n ? t("my.answer.gets.none") : passed === 0n ? t("my.answer.gets.all", { amount: sum(helps) }) : t("my.answer.gets.split", { helper: sum(helps), passed: sum(passed) })}</Line>
          {judged.needsSetup ? <Line dim>{t("my.answer.setup")}</Line> : null}
        </div>
      ) : (
        <Line>{t("my.answer.closed")}</Line>
      )}

      {/* The route, Core's verdict and the answer's own figures are proof: the lens's. */}
      <Proof>
        <div className="flex flex-col gap-3">
          <RouteProofs hands={hands} route={{ chainId: opened.head.chainId, core: opened.head.core, hand: opened.hand, signedShakes: opened.signedShakes, signedGive: opened.signedGive, reward, decimals }} />
          <dl className="m-0 flex flex-col gap-1">
            {rows.map((row, index) => (
              <div key={index} className="flex items-baseline justify-between gap-3 py-1">
                <dt className="ah-meta min-w-0">
                  {row.role === "helper" ? t("my.answer.helper") : t("my.answer.passer")}
                  {row.payee ? <span className="ah-exact ml-2">{shortAddress(row.payee)}</span> : null}
                </dt>
                <dd className="ah-meta ah-meta--exact m-0 shrink-0">
                  {sum(row.amount)} · {percent(row.bps, lang)}
                </dd>
              </div>
            ))}
          </dl>
          <p className="ah-meta ah-meta--dim m-0">{t("my.lens.split")}</p>
          <div className="flex flex-wrap items-center gap-2">
            <Mark kind="chain" source={<span className="ah-meta ah-meta--exact">{t("my.lens.coreOk", { block: count(judged.block) })}</span>} />
            <span className="ah-meta ah-meta--exact">{t("my.lens.giveHash", { hash: `${judged.giveHash.slice(0, 10)}…${judged.giveHash.slice(-6)}` })}</span>
          </div>
          <p className="ah-meta ah-meta--dim m-0">{t("my.lens.firstSeen", { time: firstSeen })}</p>
        </div>
      </Proof>
    </article>
  );
}

/**
 * The conversation under an answer (ui/Chat.tsx): the helper's words as its first message, the
 * helper's notes read from the relays, and the raiser's own replies. The raiser writes from the
 * Hand's inbox key, so the field stands only once the Hand is unlocked and the answer named where
 * to write.
 */
function Thread({ handKey, ref_, secret, peer, first, firstAt }: { handKey: string; ref_: HandRef; secret: Hex | undefined; peer: Hex | undefined; first: string | undefined; firstAt?: number }) {
  useInboxVersion();
  const [text, setText] = useState("");
  const [state, setState] = useState<{ status: "idle" | "sending" } | { status: "sent"; acks: number; of: number } | { status: "failed" }>({ status: "idle" });
  const thread = threadOf(handKey, peer);
  // The helper's latest message: whatever the raiser wrote before it, the helper has.
  const heard = thread.reduce((latest, line) => (line.mine ? latest : Math.max(latest, line.at)), 0);
  const lines: ChatLine[] = [
    ...(first ? [{ id: "answer", mine: false, text: first, ...(firstAt !== undefined ? { at: firstAt } : {}) }] : []),
    ...thread.map((line, index): ChatLine => ({ id: String(index), mine: line.mine, text: line.text, at: line.at, ...(line.mine ? { state: line.at <= heard ? ("seen" as const) : ("sent" as const) } : {}) })),
  ];
  // Sent once, without the outbox (see `reply` in inbox.ts): no "waiting to be delivered" state here.
  const send = async () => {
    const words = text.trim();
    if (!words || !secret || !peer || state.status === "sending") return;
    setState({ status: "sending" });
    try {
      const sent = await reply(handKey, ref_, secret, peer, words);
      if (sent.acks > 0) {
        setText("");
        setState({ status: "sent", ...sent });
      } else setState({ status: "failed" });
    } catch {
      setState({ status: "failed" });
    }
  };
  return (
    <div className="flex flex-col gap-3">
      {lines.length > 0 ? <Chat lines={lines} label={t("my.reply.thread")} their={t("my.reply.them")} peer="helper" testId={TID.my.thread} /> : null}
      {/* A reply is the asker's own words. Enter sends it. */}
      {secret && peer ? <ChatBox value={text} onChange={setText} onSend={() => void send()} label={t("my.reply.label")} maxLength={2000} busy={state.status === "sending"} inputTestId={TID.my.replyInput} sendTestId={TID.my.replySend} /> : null}
      {/* A reply that went stands in the conversation: that is its sign. How many relays took it is
          the lens's. Only one that no relay took is said in words, with the words kept in the field. */}
      <span className="ah-label ah-label--dim empty:hidden" role="status" data-testid={TID.my.replyState} data-value={state.status}>
        {state.status === "sent" ? <Proof>{t("my.reply.sent", { acks: state.acks, of: state.of })}</Proof> : state.status === "failed" ? t("my.reply.failed") : null}
      </span>
    </div>
  );
}

/**
 * Thanks on their way: every inbox record that keeps a thank's intent, so a thank
 * sent from this device is not forgotten after a reload. Each one reads its Hand: once the Hand is
 * thanked, it says so. Sending, and following the thank to its end, is /thank's.
 */
export function ThanksOnWay() {
  const records = useThanksOnWay();
  if (records.status !== "ok" || records.value.length === 0) return null;
  return (
    <Section title={t("my.onWay.title")}>
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {records.value.map((record) => (
          <OnWay key={record.id} record={record} />
        ))}
      </ul>
    </Section>
  );
}

function OnWay({ record }: { record: InboxRecord & { thank: ThankOnWay } }) {
  const lens = useLens();
  const [chain, core, id] = record.hand.split(":");
  const chainId = Number(chain);
  const handId = id && /^[0-9]+$/.test(id) ? BigInt(id) : undefined;
  const read = useHand(core as Hex | undefined, handId, chainId);
  const thanked = read.data?.state === "thanked";
  const { kind, hash, chainId: on } = record.thank;
  return (
    <li className="flex flex-col gap-2 border-b border-[var(--ink-a10)] pb-3" data-testid={TID.my.thankOnWay} data-value={record.id} data-state={thanked ? "thanked" : "on-way"}>
      <p className="m-0 font-semibold">{thanked ? t("my.onWay.thanked", { id: id ?? "" }) : t("my.onWay.item", { id: id ?? "" })}</p>
      {lens ? <span className="ah-meta ah-meta--exact break-all normal-case">{t("my.lens.onWay", { kind: kind ?? "?", chain: String(on ?? chainId), hash: hash ?? "—" })}</span> : null}
      {core && id ? (
        <a href={handPath(chainId, core, id)} className="ah-quiet ah-quiet--compact self-start">
          {t("my.openHand")}
        </a>
      ) : null}
    </li>
  );
}
