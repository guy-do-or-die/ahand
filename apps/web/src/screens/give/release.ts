import { publicKeyOf, type OutboxEntry } from "@ahand/deliver";
import { chainNow, readHand, type HandState } from "@ahand/sdk";
import type { Address, Hex } from "viem";

import { clientOf, trusts } from "../../chain";
import { config } from "../../config";
import { deviceClock, type HeldRecord } from "../../store/db";
import { listenFor, openGivenLines, outboxNow, sendToInbox } from "./deliver";
import type { HeardLine } from "./conversation";
import { heardOf, loadHeard, onHeard } from "./heard";
import { arrivedAnswers } from "../../store/helped";
import { allHeld, heldOf, keepHeld, onHeldGone, signedReplyHolds } from "./signed-reply";

/**
 * The details a giver held back leave here, on any screen: the giver said when writing that they go
 * once the raiser replies, so where the giver stands then is no reason to wait. While this device
 * holds some and the Hand is open, every page of the site listens on those Gives' chat keys, keeps
 * each reply that comes, and sends the details for the first signed one that checks. On a Hand that
 * ended they stay until the answer's own page is opened (Thread.tsx), the record says so (`over`),
 * and no other page asks the network of it again.
 *
 * They go once whatever happens: one tab at a time sends (a Web Lock where the browser has them), and
 * a note already in the outbox, written by a page that closed before it said so here or sent from
 * another device of the person, is found first. Two devices that see one reply at once send one
 * message (`afterReply`).
 */

/** At most this many of the latest answers are waited on at once, as many as are watched for notifications (watch.ts). */
const HELD_MOST = 20;
/** The network did not say how the Hand stands: asked again after these pauses. */
const AGAIN_MS = [3_000, 15_000, 60_000];

const inTurn = new Map<string, Promise<unknown>>();

/** Runs `work` alone among this site's tabs; among this tab's callers only, where the browser has no locks. */
function alone<T>(id: string, work: () => Promise<T>): Promise<T> {
  const locks = globalThis.navigator?.locks;
  if (locks) return locks.request(`ahand.held/${id}`, work) as Promise<T>;
  const next = (inTurn.get(id) ?? Promise.resolve()).catch(() => undefined).then(work);
  inTurn.set(id, next);
  return next;
}

const giveOf = (entries: readonly OutboxEntry[], id: string) => entries.find((entry) => entry.envelope.kind === "give" && entry.chatKey && publicKeyOf(entry.chatKey).toLowerCase() === id);

/** The Hand as Core keeps it now. Throws where the network does not say. */
async function standing(record: HeldRecord): Promise<{ state: HandState; reward: bigint; dataHash: Hex }> {
  const client = clientOf(record.hand.chainId);
  const [{ coreHand, stateAt }, { timestamp }] = await Promise.all([readHand(client, record.hand.core as Address, BigInt(record.hand.handId)), chainNow(client)]);
  const state = stateAt(timestamp);
  if (state === "missing") throw new Error("this node does not hold the Hand");
  return { state, reward: coreHand.reward, dataHash: coreHand.dataHash };
}

/** Whether a signed reply this device keeps holds for the details, on a Hand still open. Throws where the network does not say. */
async function mayGo(record: HeldRecord): Promise<boolean> {
  const signals = config.signals;
  if (!signals || !record.reply) return false;
  await loadHeard(record.id);
  const carried = heardOf(record.id).filter((line) => line.signedReply);
  if (carried.length === 0) return false;
  const { state, reward, dataHash } = await standing(record);
  if (state !== "open") return false;
  const place = { signals: signals.address, chainId: record.hand.chainId, handId: BigInt(record.hand.handId), giver: record.giver, reply: record.reply, reward, decimals: undefined, dataHash };
  for (const line of carried) if (await signedReplyHolds(line.signedReply, place, "gist")) return true;
  return false;
}

/**
 * The time of details that go for a signed reply: taken from the first one, so what two devices of
 * one person send for it is one message with one id, and the raiser reads it once.
 */
export function afterReply(lines: readonly HeardLine[]): number | undefined {
  const first = lines.filter((line) => line.signedReply).reduce((least, line) => Math.min(least, line.at), Infinity);
  return Number.isFinite(first) ? first + 1 : undefined;
}

/**
 * Sends the details of one answer, once: for a signed reply that checks, or with `asked` at the
 * word of the answer's own page, which says their time (`at`) when it is for such a reply. True
 * once they are in the outbox, by this call or an earlier one.
 */
export function release(id: string, asked = false, at?: number): Promise<boolean> {
  return alone(id, async () => {
    const record = await heldOf(id);
    if (!record?.gist) return false;
    if (record.sent !== undefined) return true;
    // An answer from another device of the account is in this tab's memory alone, and a line written there names no key.
    const entries = [...(await outboxNow()), ...arrivedAnswers()];
    const give = giveOf(entries, id);
    if (!give?.chatKey) return false;
    const goneIn = (some: readonly OutboxEntry[]) => some.some((entry) => entry.envelope.kind === "note" && entry.envelope.replyTo.toLowerCase() === id && entry.envelope.text === record.gist);
    let gone = goneIn(entries);
    if (!gone && !asked && !(await mayGo(record))) return false;
    // By themselves they go only where the person has not sent them from another device by hand: such
    // a message has another time and another id, and its line may not have been read here yet.
    if (!gone && !(asked && at === undefined)) {
      await openGivenLines(give.chatKey);
      gone = goneIn(await outboxNow());
    }
    if (!gone) {
      const time = asked ? at : afterReply(heardOf(id));
      await sendToInbox(give.to, { v: 1, kind: "note", hand: give.envelope.hand, text: record.gist }, give.chatKey, time === undefined ? {} : { at: time });
    }
    await keepHeld({ ...((await heldOf(id)) ?? record), sent: Math.floor(deviceClock() / 1000) });
    return true;
  });
}

/** The answers whose reply is waited for in this tab. */
const waited = new Set<string>();

function wait({ id }: HeldRecord, give: OutboxEntry): void {
  waited.add(id);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let seen = "";
  const go = (tries = 0) => {
    clearTimeout(timer);
    release(id).then(
      (sent) => sent && stop(),
      () => {
        const ms = AGAIN_MS[tries];
        if (ms !== undefined && waited.has(id)) timer = setTimeout(() => go(tries + 1), ms);
      },
    );
  };
  const look = () => {
    const signed = heardOf(id)
      .filter((line) => line.signedReply)
      .map((line) => line.id)
      .join();
    if (signed === seen) return;
    seen = signed;
    go();
  };
  const unhear = listenFor(give.chatKey!, give.to, give.envelope.hand, { unseen: true });
  const unwatch = onHeard(look);
  const stop = () => {
    clearTimeout(timer);
    waited.delete(id);
    unhear();
    unwatch();
    unhold();
  };
  // An answer a link brought may be let go of: nothing of it is listened for, or written here, any more.
  const unhold = onHeldGone(id, stop);
  void loadHeard(id).then(look);
}

/**
 * Waits, on whatever page is open, for the replies to every answer whose details this device still
 * holds. Called as the app starts when there are any (main.tsx), and as an answer goes with details.
 */
export async function tendHeld(): Promise<void> {
  if (!config.signals || config.relays.length === 0) return;
  const waiting = (await allHeld()).filter((record) => record.gist && record.reply && record.sent === undefined && !record.over && !waited.has(record.id) && trusts(record.hand.chainId, record.hand.core));
  if (waiting.length === 0) return;
  const entries = await outboxNow();
  for (const record of waiting.sort((a, b) => b.at - a.at)) {
    if (waited.size >= HELD_MOST) break;
    const give = giveOf(entries, record.id);
    if (!give) continue;
    // A network that does not say is no reason to stop waiting.
    const { state } = await standing(record).catch(() => ({ state: "open" as const }));
    if (waited.has(record.id)) continue;
    if (state === "open") wait(record, give);
    else await keepHeld({ ...((await heldOf(record.id)) ?? record), over: true });
  }
}
