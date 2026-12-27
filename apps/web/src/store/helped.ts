import type { OutboxEntry } from "@ahand/deliver";
import { copySecretOfCode, newCopyCode } from "@ahand/sdk";
import { useEffect } from "react";
import { toHex, type Address, type Hex } from "viem";

import { config } from "../config";
import { coreOn } from "../screens/my/place";
import { onWake } from "../shell/wake";
import { followAccount, ringOf, settleShelf, shelfSettled, syncOn, syncShelf as round, tellCopies, useShelfRead, type Copied, type Opening, type Ring, type Shelf, type ShelfRead } from "./copies";
import { all, copiesOf, dropCopies, loadPrefs, onOwnWrite, onThreadOwner, outboxStore, putIfAbsent, setPref, type HeldRecord, type ShakenRecord } from "./db";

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
 * person with no account carries a link with 16 bytes to the other device once: the bytes stand
 * where an account's secret does, and what comes lies there as the person's own answers do. Such a
 * link only brings: a device that opened it gives nothing of its own to it, so a link slipped to
 * somebody never collects their answers.
 */

interface HelpedRecord {
  entry: OutboxEntry;
  held?: HeldRecord;
}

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
/** The gist of such an answer went out from here: known in this tab, and later by the line itself. */
export function sentArrived(record: HeldRecord): boolean {
  const one = arrived.get(record.id.toLowerCase());
  if (!one) return false;
  one.held = record;
  return true;
}

/* ─────────────────────────────────────────────────── what goes there ── */

type Place = { chainId: number; core: Address };

/** The answers of this device that got through, with their chat keys and what was held back: those `giver` signed, or, with none named, those written while nobody was in. */
async function answers(place: Place, giver: string | undefined): Promise<Copied[]> {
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
        const r = one.r as ShakenRecord;
        if (typeof r?.id !== "string" || typeof r.handId !== "string" || !/^\d+$/.test(r.handId) || !Number.isInteger(r.position) || r.chainId !== chainId || r.core?.toLowerCase() !== core.toLowerCase() || !passedBy(r, raiser)) return false;
        passed.set(r.id, r);
        return true;
      }
      const record = one.r as HelpedRecord;
      if (one.k !== "given" || !record?.entry?.chatKey || record.held?.giver.toLowerCase() !== raiser.toLowerCase()) return false;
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
    void openAccount().catch(() => account === mine && settleShelf(mine.shelf.by));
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
  return useShelfRead(() => (!listed ? "idle" : account && shelfSettled(account.shelf.by) ? "read" : "reading"));
}

/** On every screen of the helper's side. `list`: one that shows the answers, and so asks for those of other devices. */
export function useHelpedCopies(list = true): void {
  useEffect(() => {
    const first = !wanted || (list && !listed);
    wanted = true;
    listed ||= list;
    if (first) void openAccount().catch(() => undefined);
    if (list) void syncCodes().catch(() => undefined);
  }, []);
}

/* ─────────────────────────────────────── a link from device to device ── */

const CODE = /^d\.([A-Za-z0-9_-]{22})$/;
const b64 = (hex: Hex) => btoa(String.fromCharCode(...hex.slice(2).match(/../g)!.map((pair) => parseInt(pair, 16)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** What stands after `#` in the address that opens these answers on another device. */
export const codePart = (code: Hex): string => `d.${b64(code)}`;

/** The code in what stood after `#`, if it is one. */
export function codeIn(fragment: string): Hex | undefined {
  const found = CODE.exec(fragment)?.[1];
  if (!found) return undefined;
  const bytes = atob(found.replace(/-/g, "+").replace(/_/g, "/"));
  return bytes.length === 16 ? `0x${Array.from(bytes, (char) => char.charCodeAt(0).toString(16).padStart(2, "0")).join("")}` : undefined;
}

const shelves = new Map<Hex, Shelf>();

/** `from`: the link was made on another device, and this one only reads what it brings. */
async function shelfOfCode(code: Hex, from: boolean): Promise<Shelf> {
  let shelf = shelves.get(code);
  if (!shelf) {
    const secret = await copySecretOfCode(code);
    const place = { chainId: config.chain.id, core: coreOn(config.chain.id)! };
    const { publicKeyOf } = await import("@ahand/deliver");
    shelf = shelfOver(
      `code:${publicKeyOf(secret)}`,
      secret,
      async () => (from ? [] : answers(place, undefined)),
      async (one) => {
        const record = one.r as HelpedRecord;
        if (one.k !== "given" || !record?.entry?.chatKey) return false;
        const box = outboxStore<OutboxEntry>();
        const thread = threadOf(record);
        for (const key of await box.keys()) if ((await box.get(key))?.envelope?.replyTo?.toLowerCase() === thread) return true;
        await box.set(record.entry.key, record.entry);
        if (record.held) await putIfAbsent("held", record.held);
        return true;
      },
      () => from,
    );
    shelves.set(code, shelf);
  }
  return shelf;
}

/** Reads what links brought to this browser, and gives what is new to the one it made. */
async function syncCodes(): Promise<void> {
  const prefs = await loadPrefs().catch(() => undefined);
  for (const code of prefs?.copyCodesHere ?? []) await syncShelf(await shelfOfCode(code, true));
  if (prefs?.copyCode) await syncShelf(await shelfOfCode(prefs.copyCode, false));
}

/** This browser's link for another device, made now if there is none, with everything here sent under it. */
export async function shareByCode(): Promise<Hex> {
  const prefs = await loadPrefs();
  const code = prefs.copyCode ?? newCopyCode();
  if (!prefs.copyCode) await setPref("copyCode", code);
  await syncShelf(await shelfOfCode(code, false));
  return code;
}

/** The link made here carries nothing more. What it already brought stays where it was opened. */
export async function stopCode(): Promise<void> {
  const code = (await loadPrefs()).copyCode;
  await setPref("copyCode", undefined);
  const shelf = code && shelves.get(code);
  if (!shelf) return;
  shelves.delete(code);
  await dropCopies((await copiesOf(shelf.by)).map((copy) => copy.id));
}

/** The person said that the link this browser was opened with is from a device of their own. False: it brought nothing yet. */
export async function takeCode(code: Hex): Promise<boolean> {
  const prefs = await loadPrefs();
  if (prefs.copyCode === code) return true; // this very browser made it
  const here = prefs.copyCodesHere ?? [];
  if (!here.includes(code)) await setPref("copyCodesHere", [...here, code]);
  const shelf = await shelfOfCode(code, true);
  await syncShelf(shelf);
  tellCopies();
  return (await copiesOf(shelf.by)).length > 0;
}

// An answer got through, or a Hand was passed on.
onOwnWrite((store) => {
  if (store === "hands") return;
  void visitAccount().catch(() => undefined);
  if (store !== "held") return;
  void loadPrefs().then(async ({ copyCode }) => (copyCode ? syncShelf(await shelfOfCode(copyCode, false)) : undefined)).catch(() => undefined);
});
onWake(() => {
  void visitAccount().catch(() => undefined);
  if (wanted) void syncCodes().catch(() => undefined);
});
