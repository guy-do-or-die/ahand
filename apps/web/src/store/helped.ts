import type { OutboxEntry } from "@ahand/deliver";
import { useEffect } from "react";
import { toHex, type Address, type Hex } from "viem";

import { onWake } from "../shell/wake";
import { followAccount, ringOf, settleShelf, shelfSettled, syncOn, syncShelf as round, tellCopies, useShelfRead, type Copied, type Opening, type Ring, type Shelf, type ShelfRead } from "./copies";
import { cleanAnswer, cleanShaken, type HelpedRecord } from "./clean";
import { all, copiesOf, get, onOwnWrite, onThreadOwner, outboxStore, type HeldRecord, type ShakenRecord } from "./db";

/**
 * The helper's side of what a person's devices keep (copies.ts): the answers they sent and the
 * Hands they passed on. A Hand passed on with nobody in is not known to be the account's, and stays
 * on its device.
 *
 * Where. Under keys taken in turn: the first, the second and so on, made from a secret the raiser's
 * side does not use. Another device asks for those in use and `GAP` more. Neither a key nor its
 * place in the request says which Hand was answered. The same keys are asked for on every visit, so
 * whoever watches a relay can tell a person's visits for one person's. Two devices that take the
 * same turn lose nothing: both copies stand under it. The two sides are read and written on
 * different screens, as the raiser's and the helper's keys are listened for.
 *
 * What lies here. An account's answers and passes that came from another device are kept on this one inside
 * their sealed events alone, and opened into this tab's memory while the account is in: a device
 * that was borrowed for an evening holds no answer in the clear once the account has left. A
 * person with no account carries their answers by a link (by-link.ts), and what a link brought is on
 * no account's shelf.
 */

/* ───────────────────────────────────── what came from another device ── */

/** By the answer's chat key's public half. */
const arrived = new Map<string, HelpedRecord>();
const passed = new Map<string, ShakenRecord>();
/** The Hands passed on from other devices of the account that is in. */
export function arrivedShaken(): ShakenRecord[] {
  return [...passed.values()];
}
const threadOf = (record: HelpedRecord): string => record.entry.envelope.replyTo.toLowerCase();

export function arrivedAnswers(): OutboxEntry[] {
  return [...arrived.values()].map((one) => one.entry);
}
export function arrivedHeld(thread: string): HeldRecord | undefined {
  return arrived.get(thread.toLowerCase())?.held;
}
/** Whether an answer came from another device of the account that is in: nothing of it is written here in the clear. */
export function isArrived(thread: string): boolean {
  return arrived.has(thread.toLowerCase());
}
/** Whether an answer's conversation is on another device of the person: the account that is in signed it, or a link carried it. Any other stays on this device alone. */
export async function isShared(thread: string): Promise<boolean> {
  if (isArrived(thread)) return true;
  const held = await get("held", thread.toLowerCase());
  return held !== undefined && (held.byLink !== undefined || held.giver.toLowerCase() === account?.at.signed.raiser.toLowerCase());
}
/** The gist of such an answer went out from here: known in this tab, and later by the line itself. */
export function sentArrived(record: HeldRecord): boolean {
  const one = arrived.get(record.id.toLowerCase());
  if (!one) return false;
  one.held = record;
  return true;
}

/* ─────────────────────────────────────────────────── what goes there ── */

type Place = { chainId: number; core: Address };

/** The answers of this device that got through, with their chat keys and what was held back: those `giver` signed, or, with none named, those written while nobody was in. None that a link brought: whose it is is not known. */
export async function answers(place: Place, giver: string | undefined): Promise<Copied[]> {
  const held = new Map((await all("held")).map((one) => [one.id.toLowerCase(), one]));
  const box = outboxStore<OutboxEntry>();
  const out: Copied[] = [];
  for (const key of await box.keys()) {
    const entry = await box.get(key);
    // One still on its way is this device's to deliver, and goes once it got through.
    if (entry?.envelope?.kind !== "give" || !entry.chatKey || entry.deliveredAt === undefined) continue;
    const { hand } = entry.envelope;
    if (hand.chainId !== place.chainId || hand.core.toLowerCase() !== place.core.toLowerCase()) continue;
    const thread = entry.envelope.replyTo.toLowerCase();
    const beside = held.get(thread);
    if (beside?.byLink === "brought") continue;
    if (giver ? beside?.giver.toLowerCase() !== giver.toLowerCase() : !beside?.nobodyIn) continue;
    const { wrap: _wrap, nextTryMs: _next, lastTry: _last, error: _error, ...rest } = entry;
    out.push({ id: `given:${thread}`, k: "given", r: { entry: { ...rest, relays: {}, deliveredAt: 0 }, ...(beside ? { held: beside } : {}) } satisfies HelpedRecord });
  }
  return out;
}

/** Whether `who` passed the Hand on: they were in as it was done, or the link names them. */
const passedBy = (r: ShakenRecord, who: string): boolean => (r.by ?? r.payee)?.toLowerCase() === who.toLowerCase();

/** The Hands `who` passed on from this device. */
async function passes(place: Place, who: string): Promise<Copied[]> {
  return (await all("shaken")).filter((r) => r.chainId === place.chainId && r.core.toLowerCase() === place.core.toLowerCase() && passedBy(r, who)).map((r) => ({ id: `shaken:${r.id}`, k: "shaken", r }));
}

/** How many keys beyond the last one in use are asked for: another device may have gone that far ahead. */
export const GAP = 20;
const turn = (n: number) => toHex(n, { size: 20 });

/** A shelf of a person's answers, under keys taken in turn. */
function shelfOver(by: string, secret: Hex, mine: () => Promise<Copied[]>, write: Shelf["write"], reads?: () => boolean): Shelf {
  /** The turn after the last one this device knows to be in use. */
  const next = async (): Promise<number> => {
    const { publicKeyOf } = await import("@ahand/deliver");
    const used = new Set((await copiesOf(by)).map((copy) => copy.event.pubkey));
    let free = 0;
    for (let n = 0; n < free + GAP; n++) for (const keys of (await ringOf(secret, [{ rootKey: turn(n) }])).values()) if (used.has(publicKeyOf(keys.rcpt).slice(-64).toLowerCase())) free = n + 1;
    return free;
  };
  return {
    by,
    ...(reads ? { reads } : {}),
    async ring(): Promise<Ring> {
      return ringOf(secret, Array.from({ length: (await next()) + GAP }, (_, n) => ({ rootKey: turn(n) })));
    },
    mine: async () => {
      const at = turn(await next()).toLowerCase();
      return (await mine()).map((one) => ({ ...one, at }));
    },
    write,
  };
}

/** Rounds until one finds no new turn in use: what another device left further on is asked for next. */
async function syncShelf(shelf: Shelf, live?: () => boolean): Promise<void> {
  for (let before = -1, now = (await shelf.ring()).size; now !== before && (live?.() ?? true); ) {
    before = now;
    await round(shelf, live);
    now = (await shelf.ring()).size;
  }
}

/* ──────────────────────────────────────────────────── an account's own ── */

let account: { shelf: Shelf; at: Opening } | undefined;
/** Set by the first screen of the helper's side that this tab shows: before it nothing of the shelf is touched. */
let wanted = false;
/** Set by a screen that lists the answers: the one of an answer just sent only gives that answer, and asks for no other. */
let listed = false;

function shelfOfAccount(at: Opening, secret: Hex): Shelf {
  const { chainId, core, raiser } = at.signed;
  return shelfOver(
    `given:${at.by}`,
    secret,
    async () => [...(await answers({ chainId, core }, raiser)), ...(await passes({ chainId, core }, raiser))],
    async (one) => {
      if (one.k === "shaken") {
        const r = cleanShaken(one.r);
        if (!r || r.chainId !== chainId || r.core.toLowerCase() !== core.toLowerCase() || !passedBy(r, raiser)) return false;
        passed.set(r.id, r);
        return true;
      }
      const record = one.k === "given" ? cleanAnswer(one.r) : undefined;
      if (!record || record.held?.giver.toLowerCase() !== raiser.toLowerCase() || record.entry.envelope.hand.chainId !== chainId || record.entry.envelope.hand.core.toLowerCase() !== core.toLowerCase()) return false;
      const thread = threadOf(record);
      // This device's own answer, come back: it has it already.
      if ((await all("held")).some((have) => have.id.toLowerCase() === thread)) return true;
      onThreadOwner(thread, at.by);
      if (!arrived.has(thread)) arrived.set(thread, record);
      return true;
    },
    () => listed,
  );
}

/** What other devices put on the shelf before is here in its sealed events: opened into this tab's memory, then the shelf is visited. */
async function openAccount(): Promise<void> {
  const mine = account;
  if (!mine || !wanted) return;
  const { openCopy, publicKeyOf } = await import("@ahand/deliver");
  const kept = await copiesOf(mine.shelf.by).catch(() => []);
  const keys = kept.length > 0 ? new Map([...(await mine.shelf.ring()).values()].map((one) => [publicKeyOf(one.rcpt).slice(-64).toLowerCase(), one])) : new Map();
  for (const copy of kept) {
    const own = keys.get(copy.event.pubkey);
    for (const one of ((own && openCopy(own, copy.event)) ?? []) as Copied[]) if (account === mine && copy.ids.includes(one.id)) await mine.shelf.write(one).catch(() => false);
  }
  if (account !== mine) return;
  tellCopies();
  await visitAccount();
}

async function visitAccount(): Promise<void> {
  const mine = account;
  if (mine && wanted && (await syncOn())) await syncShelf(mine.shelf, () => account === mine);
}

followAccount({
  opened(at, secrets) {
    const mine = (account = { shelf: shelfOfAccount(at, secrets.given), at });
    // A read that could not begin is not going: no screen waits for it.
    void openAccount().catch(() => account === mine && settleShelf(mine.shelf.by, "unread"));
  },
  closed() {
    account = undefined;
    arrived.clear();
    passed.clear();
    tellCopies();
  },
});

/** How far the read of the helper's shelf has come, once it is open. */
export function useGivenRead(): ShelfRead {
  return useShelfRead(() => (!listed ? "idle" : ((account && shelfSettled(account.shelf.by)) ?? "reading")));
}

/** On every screen of the helper's side. `list`: one that shows the answers, and so asks for those of other devices. */
export function useHelpedCopies(list = true): void {
  useEffect(() => {
    const first = !wanted || (list && !listed);
    wanted = true;
    listed ||= list;
    if (first) void openAccount().catch(() => undefined);
  }, []);
}

// An answer got through, or a Hand was passed on.
onOwnWrite((store) => {
  if (store === "hands") return;
  void visitAccount().catch(() => undefined);
});
onWake(() => {
  void visitAccount().catch(() => undefined);
});
