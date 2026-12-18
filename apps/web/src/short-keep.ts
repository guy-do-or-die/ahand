import type { NostrEvent } from "@ahand/deliver";

import { deviceClock, dropLink, keepLink, linkStamps, takeLink } from "./store/db";

/**
 * How a short link outlives the relays that forget it. A short link points at two encrypted
 * records on public relays, meant to stay 180 days (`BLOB_LIFETIME`); relays promise nothing. One
 * was measured to delete such records two weeks after their own date, every night, another to have
 * lost all older than eleven weeks once (docs/app.md). Each record is a signed event
 * anyone who holds it can give back unchanged (`tendBlobs` of @ahand/deliver), so three hands look
 * after it, all without a word on screen:
 *
 *   as it is made    the link is shown once two relays serve it back, as before; then the page goes
 *                    on until `WANTED_COPIES` do
 *   by its maker     this device keeps the records (locked, store/db.ts `links`) and looks after
 *                    them once a day, when the app is opened, so a link nobody opens is kept too
 *   by its reader    whoever opened the link gives it to the relays that had lost it. A reader's
 *                    device writes down nothing about it
 *
 * The relays learn nothing a reader or a maker does not tell them already: the same record, from
 * someone who has just asked for it or stored it.
 */

/** Relays that should hold a new link, or all when fewer are configured. */
export const WANTED_COPIES = 4;
/** After a link is made or opened, when its copies are looked at, and then again while they are too few (ms). */
export const TEND_PAUSES: readonly number[] = [5_000, 30_000, 120_000];
/** A kept link is looked after at most this often (ms). */
export const TEND_EVERY = 24 * 60 * 60 * 1000;
/** Links looked after on one start of the app: a relay was measured to drop what comes after about ten records in a row. */
export const TEND_AT_ONCE = 3;

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Looks after `events` until enough relays hold them or the pauses run out; gives how many do. */
export async function tendUntilHeld(relays: readonly string[], events: readonly NostrEvent[], pauses: readonly number[] = TEND_PAUSES): Promise<number> {
  const wanted = Math.min(WANTED_COPIES, new Set(relays).size);
  let copies = 0;
  for (const ms of pauses) {
    await pause(ms);
    try {
      const { tendBlobs } = await import("@ahand/deliver");
      const { held, restored } = await tendBlobs(relays, events);
      copies = held.length + restored.length;
    } catch {
      // The code did not load (the network is away): the next pause tries again.
    }
    if (copies >= wanted) break;
  }
  return copies;
}

/** A short link was made here: its records are kept on the device and looked after from now on. */
export async function keepMade(relays: readonly string[], events: readonly NostrEvent[], until: number, pauses?: readonly number[]): Promise<void> {
  // Storage refused: the link is as good as before, and this page still sees to its copies.
  await keepLink(JSON.stringify(events), until).catch(() => undefined);
  await tendUntilHeld(relays, events, pauses);
}

/** Links this tab has seen to as a reader, by the first event's id: once each, and forgotten with the tab. */
const read = new Set<string>();

/** A short link was opened here: once, later, its records go back to the relays that lost them. */
export async function tendRead(relays: readonly string[], events: readonly NostrEvent[], pauses: readonly number[] = TEND_PAUSES.slice(0, 1)): Promise<void> {
  const id = events[0]?.id;
  if (id === undefined || read.has(id)) return;
  read.add(id);
  await tendUntilHeld(relays, events, pauses);
}

/**
 * On a start of the app: the links made on this device that are due, the longest untended first. A
 * device that made none, or saw to them today, loads no delivery code and contacts no relay.
 */
export async function tendKept(relays: readonly string[], now: number = deviceClock()): Promise<number> {
  const stamps = await linkStamps();
  await Promise.all(stamps.filter(({ until }) => until * 1000 <= now).map(({ id }) => dropLink(id)));
  // A clock set back would hold a link for longer than a day: such a link is due.
  const due = stamps.filter(({ until, tended }) => until * 1000 > now && (now - tended >= TEND_EVERY || tended > now)).sort((a, b) => a.tended - b.tended);
  if (due.length === 0 || relays.length === 0) return 0;
  const { tendBlobs } = await import("@ahand/deliver");
  let seen = 0;
  for (const { id } of due.slice(0, TEND_AT_ONCE)) {
    const events = await takeLink(id, now);
    // It no longer opens (the device key was cleared): nothing can be done with it.
    if (events === undefined) await dropLink(id);
    else await tendBlobs(relays, JSON.parse(events) as NostrEvent[]);
    seen += 1;
  }
  return seen;
}
