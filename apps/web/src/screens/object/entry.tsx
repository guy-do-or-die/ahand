import { publicKeyOf, type HandRef } from "@ahand/deliver";
import { giveHash, openAddress, readThank } from "@ahand/sdk";
import { useEffect, useState } from "react";
import type { Address, Hex } from "viem";

import { clientOf, useHand, useNow } from "../../chain";
import { config } from "../../config";
import { t, useLang } from "../../i18n";
import { navigate } from "../../router";
import { TID } from "../../testids";
import { day, QuietButton, Row } from "../../ui";
import { handPath } from "../../chain/paths";
import { useReplies } from "../give/deliver";
import { useHeld, useReceiptState } from "../give/receipt";
import { GET_HAND, OPTIONS } from "../my/place";
import { objectionWindow } from "./window";

/**
 * The ways in to an objection (AHandSignals `downRaiser`, `downGiver`), where each side finds it.
 * A helper finds it on the answer it sent: a line in its row in Given and a line with a quiet
 * button on the answer's page, while the window is open and only with a reply's receipt that
 * checks. An asker finds it among what else can be done with the Hand, once it thanked someone.
 * The button is quiet and carries no gesture: it leads to the screen where the objection is
 * made, and 👎 stands on that screen's own action only. Nothing here is shown where this
 * network has no Signals.
 */

type Window = { until: number; daysLeft: number };

/** Whether this device's helper may object against the Hand's raiser now: the window, or undefined. */
export function useHelperObjection(chatKey: Hex | undefined, inbox: Hex | undefined, hand: HandRef): Window | undefined {
  const handId = BigInt(hand.handId);
  const read = useHand(hand.core as Address, handId, hand.chainId);
  const now = useNow(hand.chainId);
  const replies = useReplies(chatKey, inbox, hand);
  const held = useHeld(chatKey ? publicKeyOf(chatKey).toLowerCase() : undefined);
  const coreHand = read.data?.coreHand;
  const state = read.data?.state;
  const signals = config.signals;
  const { state: receipt } = useReceiptState(replies, { signals: signals?.address, chainId: hand.chainId, handId, helper: held?.helper, reply: held?.reply, reward: coreHand?.reward, dataHash: coreHand?.dataHash });
  const mine = useThankedMine(state, hand, held?.giveLink);
  if (!signals || !coreHand || !now || receipt !== "good" || mine !== false) return undefined;
  return objectionWindow({ state, expiry: coreHand.expiry, closedAt: coreHand.closedAt }, now.timestamp);
}

/** Whether the Hand was thanked for this very answer: true, false, or undefined while unknown. An ended Hand nobody thanked is false. */
function useThankedMine(state: string | undefined, hand: HandRef, giveLink: string | undefined): boolean | undefined {
  const [mine, setMine] = useState<boolean>();
  useEffect(() => {
    if (state === "expired" || state === "refunded") return setMine(false);
    if (state !== "thanked" || !giveLink) return setMine(undefined);
    let live = true;
    (async () => {
      const opened = await openAddress(giveLink, GET_HAND, OPTIONS);
      const own = opened.signedGive ? giveHash(opened.hand, opened.signedGive.give) : undefined;
      const stored = await readThank(clientOf(hand.chainId), hand.core as Address, BigInt(hand.handId));
      if (live) setMine(own !== undefined && stored.giveHash.toLowerCase() === own.toLowerCase());
    })().catch(() => undefined);
    return () => {
      live = false;
    };
  }, [state, giveLink, hand.chainId, hand.core, hand.handId]);
  return mine;
}

/** In a row of Given: how long the helper may still object. */
export function HelperObjectionNote({ chatKey, inbox, hand }: { chatKey: Hex | undefined; inbox: Hex | undefined; hand: HandRef }) {
  const window = useHelperObjection(chatKey, inbox, hand);
  if (!window) return null;
  return (
    <span data-testid={TID.object.note} data-value={window.daysLeft}>
      {t("object.note", { n: window.daysLeft })}
    </span>
  );
}

/** On the answer's page, under the conversation: what happened, until when, and the way in. */
export function HelperObjectionLine({ chatKey, inbox, hand, entryKey }: { chatKey: Hex | undefined; inbox: Hex | undefined; hand: HandRef; entryKey: string }) {
  const lang = useLang();
  const window = useHelperObjection(chatKey, inbox, hand);
  if (!window) return null;
  return (
    <div className="flex flex-col gap-2" data-testid={TID.object.line} data-value={window.daysLeft}>
      <p className="ah-label m-0">{t("object.line", { date: day(window.until, lang) })}</p>
      <QuietButton compact variant="text" className="self-start" data-testid={TID.object.go} onClick={() => navigate(`/object/given/${entryKey}`)}>
        {t("object.go")}
      </QuietButton>
    </div>
  );
}

/** Among what else can be done with a thanked Hand: the asker's way in, with the days left. */
export function AskerObjectionRow({ hand, state, expiry, closedAt }: { hand: { chainId: number; handId: bigint }; state: string | undefined; expiry: number; closedAt: number }) {
  const now = useNow(hand.chainId);
  if (!config.signals || state !== "thanked" || !now) return null;
  const window = objectionWindow({ state, expiry, closedAt }, now.timestamp);
  if (!window) return null;
  return <Row href={`/object/raised${handPath(hand)}`} label={t("object.asker.row")} value={t("object.note.short", { n: window.daysLeft })} testId={TID.object.askerRow} />;
}
