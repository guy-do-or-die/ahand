import type { NotifyRole, OutboxEntry, ThanksWatch } from "@ahand/deliver";
import { openAddress, readHand } from "@ahand/sdk";
import type { Address, Hex } from "viem";

import { clientOf } from "../../chain";
import { watchKey } from "../../notify";
import { GET_HAND, OPTIONS } from "../my/place";

/**
 * The giver's answers watched again (src/notify.ts), as the raiser's Hands are whenever their keys
 * are known: the one watch asked as an answer went may have had no details to go to (the person
 * added the app later, or switched notifications on again) or may not have got through.
 */

/** An answer older than this is not watched again: no Hand lasts longer (Core's MAX_EXPIRY_PERIOD, 180 days). */
export const ANSWER_SECONDS = 180 * 24 * 3600;
/** At most this many of the latest answers, each a request of its own. */
export const ANSWERS_MOST = 20;

/** The Give an answer's link holds, while its Hand can still thank for it; undefined once the Hand is closed or where the network does not say. */
async function thanksFor(entry: OutboxEntry): Promise<ThanksWatch | undefined> {
  const { hand, giveLink } = entry.envelope;
  const { coreHand } = await readHand(clientOf(hand.chainId), hand.core as Address, BigInt(hand.handId));
  if (coreHand.closedAt !== 0) return undefined;
  const { signedGive } = await openAddress(giveLink!, GET_HAND, OPTIONS);
  return signedGive && { chainId: hand.chainId, core: hand.core, handId: hand.handId, signer: signedGive.give.signer, dataHash: signedGive.give.dataHash };
}

export interface WatchPorts {
  watch: (role: NotifyRole, secret: Hex, options: { thanks?: ThanksWatch }) => Promise<void>;
  thanksFor: (entry: OutboxEntry) => Promise<ThanksWatch | undefined>;
}

/** Asks again to be told of the raiser's replies to these answers, and of the thanks for each that can still come. Never asks the client to add the app. */
export async function watchAnswers(entries: readonly OutboxEntry[], nowSeconds: number, ports: WatchPorts = { watch: watchKey, thanksFor }): Promise<void> {
  const own = entries.filter((entry) => entry.chatKey && entry.envelope.giveLink && nowSeconds - entry.at < ANSWER_SECONDS);
  for (const entry of own.sort((a, b) => b.at - a.at).slice(0, ANSWERS_MOST)) {
    const thanks = await ports.thanksFor(entry).catch(() => undefined);
    await ports.watch("giver", entry.chatKey!, thanks ? { thanks } : {});
  }
}
