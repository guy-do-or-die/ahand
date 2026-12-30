import { publicKeyOf, type HandRef } from "@ahand/deliver";
import type { Address, Hex } from "viem";

import { useHand, useNow } from "../../chain";
import { config } from "../../config";
import { t, useLang } from "../../i18n";
import { navigate } from "../../router";
import { useMeasure } from "../../shell/funds";
import { TID } from "../../testids";
import { day, QuietButton, Row } from "../../ui";
import { handPath } from "../../chain/paths";
import { useReplies } from "../give/deliver";
import { useHeld, useSignedReplyState } from "../give/signed-reply";
import { useDecimals } from "../hand/useHeld";
import { useTipped } from "../my/tips";
import { useOwnThanked } from "../thank/thanked";
import { takesDown } from "./model";
import { downWindow } from "./window";

/**
 * The ways in to a Down (AHandSignals `downRaiser`, `downGiver`), where each side finds it.
 * A giver finds it on the answer it sent: a line in its row in Given and a line with a quiet
 * button on the answer's page, while the window is open and only with a signed reply that
 * checks. An asker finds it among what else can be done with the Hand, once it thanked someone.
 * The button is quiet and carries no gesture: it leads to the screen where the Down is
 * made, and 👎 stands on that screen's own action only. Nothing here is shown where this
 * network has no Signals.
 */

type Window = { until: number; daysLeft: number };

/** Whether this device's giver may down the Hand's raiser now: the window, or undefined. */
export function useGiverDown(chatKey: Hex | undefined, inbox: Hex | undefined, hand: HandRef): Window | undefined {
  const handId = BigInt(hand.handId);
  const read = useHand(hand.core as Address, handId, hand.chainId);
  const now = useNow(hand.chainId);
  const replies = useReplies(chatKey, inbox, hand);
  const held = useHeld(chatKey ? publicKeyOf(chatKey).toLowerCase() : undefined);
  const coreHand = read.data?.coreHand;
  const state = read.data?.state;
  const signals = config.signals;
  const decimals = useDecimals(coreHand?.token, hand.chainId);
  const measure = useMeasure(signals?.address, hand.chainId);
  const { state: signedReply } = useSignedReplyState(replies, { signals: signals?.address, chainId: hand.chainId, handId, giver: held?.giver, reply: held?.reply, reward: coreHand?.reward, decimals, dataHash: coreHand?.dataHash }, "down");
  const thanked = useOwnThanked(state, hand, held?.giveLink);
  if (!signals || !coreHand || !now || signedReply !== "good" || thanked !== null || !takesDown(coreHand, measure, decimals)) return undefined;
  return downWindow({ state, expiry: coreHand.expiry, closedAt: coreHand.closedAt }, now.timestamp);
}

/** In a row of Given: how long the giver may still put a 👎. Not beside a tip: the way in is then on the answer's page alone. */
export function GiverDownNote({ chatKey, inbox, hand, giveLink }: { chatKey: Hex | undefined; inbox: Hex | undefined; hand: HandRef; giveLink: string | undefined }) {
  const window = useGiverDown(chatKey, inbox, hand);
  const tipped = useTipped(hand, giveLink);
  if (!window || tipped !== false) return null;
  return (
    <span data-testid={TID.down.note} data-value={window.daysLeft}>
      {t("down.note", { n: window.daysLeft })}
    </span>
  );
}

/**
 * On the answer's page, under the conversation: what happened, until when, and the way in. Whoever
 * was tipped is told of the tip, and the date stands on the 👎's own screen. The button stays for
 * them too: anyone can tip any amount, and a tip takes no right away. The sentence waits for the
 * tips to be read, the button does not.
 */
export function GiverDownLine({ chatKey, inbox, hand, entryKey, giveLink }: { chatKey: Hex | undefined; inbox: Hex | undefined; hand: HandRef; entryKey: string; giveLink: string | undefined }) {
  const lang = useLang();
  const window = useGiverDown(chatKey, inbox, hand);
  const tipped = useTipped(hand, giveLink);
  if (!window) return null;
  return (
    <div className="flex flex-col gap-2" data-testid={TID.down.line} data-value={window.daysLeft}>
      {tipped === undefined ? null : <p className="ah-label m-0">{tipped ? t("down.line.tipped") : t("down.line", { date: day(window.until, lang) })}</p>}
      <QuietButton compact variant="text" className="self-start" data-testid={TID.down.go} onClick={() => navigate(`/down/given/${entryKey}`)}>
        {t("down.go")}
      </QuietButton>
    </div>
  );
}

/** Among what else can be done with a thanked Hand: the asker's way in, with the days left. */
export function AskerDownRow({ hand, state, token, reward, expiry, closedAt }: { hand: { chainId: number; handId: bigint }; state: string | undefined; token: Address; reward: bigint; expiry: number; closedAt: number }) {
  const now = useNow(hand.chainId);
  const decimals = useDecimals(token, hand.chainId);
  const measure = useMeasure(config.signals?.address, hand.chainId);
  if (state !== "thanked" || !now || !config.signals || !takesDown({ token, reward }, measure, decimals)) return null;
  const window = downWindow({ state, expiry, closedAt }, now.timestamp);
  if (!window) return null;
  return <Row href={`/down/raised${handPath(hand)}`} label={t("down.asker.row")} value={t("down.note.short", { n: window.daysLeft })} testId={TID.down.askerRow} />;
}
