import type { ReactNode } from "react";

import type { ChatLine } from "../../ui";

/**
 * A conversation as one list, the same rule on both sides (the raiser's and the giver's), pure so
 * it is tested without a browser (conversation.test.ts).
 *
 * Whose clock orders what. Each person's own messages stand in the order that person wrote them:
 * the reader's by the reader's clock, the other person's by theirs (a sender's times only ever
 * grow, packages/deliver's outbox). Where the other person's messages stand among the reader's own
 * is decided by the reader's device alone: a message it saw arrive stands at the moment it
 * arrived, whatever its writer's clock says. Only a message this device was not there to see
 * arrive (a relay kept it) stands at its writer's time, and never later than the moment it was
 * first read here. So a stranger's clock that runs ahead or behind cannot put an answer before its
 * question, and a mark never depends on comparing two machines' clocks.
 */

/** One of the reader's own messages: an outbox entry. */
export interface OwnLine {
  id: string;
  text: string;
  /** When it was written (milliseconds, this device's clock). */
  ms: number;
  /** Nothing has taken it yet, or not enough: it is still being delivered. */
  waiting: boolean;
  note?: ReactNode;
}

/** One of the other person's messages, as this device keeps it (store/db.ts `HeardRecord`). */
export interface HeardLine {
  id: string;
  text: string;
  /** Its writer's time, seconds. */
  at: number;
  /** Where it stands here, milliseconds on this device's clock (`placeOf`). */
  pos: number;
  /** On the giver's side, the raiser's signed reply it carried, as it came (store/db.ts `HeardRecord.signedReply`). */
  signedReply?: { sig: `0x${string}`; reward: string };
}

/** What happened that nobody wrote: a tip. Its time is the chain's, seconds. */
export interface EventLine {
  id: string;
  at: number;
  event: "tip";
  words: ReactNode;
}

/**
 * Where a message of the other person stands on this device, decided once, when it is first read
 * here: `now` (this device's clock, ms) if this device saw it arrive, else its writer's time,
 * never later than `now`.
 *
 * A writer's time is whole seconds, and the message stands at the end of its second. A message
 * this device did not see arrive was written while the reader was away from the conversation, so
 * it stands after anything the reader wrote in that same second, never before it.
 */
export function placeOf(message: { at: number; live: boolean }, now: number): number {
  return message.live ? now : Math.min(message.at * 1000 + 999, now);
}

/** An outbox entry's place among the reader's own: its `ms`, or its time for an entry of an older build. */
export function msOf(entry: { at: number; ms?: number }): number {
  return entry.ms ?? entry.at * 1000;
}

/**
 * The conversation in order, with each of the reader's own messages marked: "waiting" while it is
 * being delivered, "seen" once a message of the other person stands after it (they wrote after
 * it, so they have it), "sent" otherwise. `after` (ms) is the conversation's first message: nothing
 * of the other person stands at or before it. What happened (`events`) stands after every line
 * already there at its second, never before the first, and changes no mark.
 */
export function conversation(own: readonly OwnLine[], heard: readonly HeardLine[], after?: number, events: readonly EventLine[] = []): ChatLine[] {
  const floor = after === undefined ? 0 : after + 1;
  const theirs = [...heard].sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  // In their writer's order: none stands before the one written before it.
  const places: number[] = [];
  for (const [index, line] of theirs.entries()) places.push(Math.max(line.pos, floor, index > 0 ? places[index - 1]! : 0));
  const mine = [...own].sort((a, b) => a.ms - b.ms || a.id.localeCompare(b.id));
  const last = places.length > 0 ? places[places.length - 1]! : Number.NEGATIVE_INFINITY;

  const lines: ChatLine[] = [];
  let i = 0;
  let j = 0;
  while (i < theirs.length || j < mine.length) {
    // At the same moment the other person's stands first: the reader wrote having read it or not, never before it came.
    if (j >= mine.length || (i < theirs.length && places[i]! <= mine[j]!.ms)) {
      const line = theirs[i]!;
      lines.push({ id: line.id, mine: false, text: line.text, at: Math.floor(places[i]! / 1000) });
      i++;
    } else {
      const line = mine[j]!;
      const state = line.waiting ? "waiting" : line.ms < last ? "seen" : "sent";
      lines.push({ id: line.id, mine: true, text: line.text, at: Math.floor(line.ms / 1000), state, ...(line.note ? { note: line.note } : {}) });
      j++;
    }
  }
  for (const { id, at, event, words } of events) {
    let place = lines.length;
    while (place > 1 && lines[place - 1]!.at! > at) place--;
    lines.splice(place, 0, { id, mine: false, text: "", at, event, note: words });
  }
  return lines;
}
