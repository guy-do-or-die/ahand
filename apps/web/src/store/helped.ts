import type { OutboxEntry } from "@ahand/deliver";
import { useEffect } from "react";
import { toHex, type Address, type Hex } from "viem";

import { onWake } from "../shell/wake";
import { areLatest, closeLines, followAccount, FRESH_MS, openOlder, readShelf, ringOf, settleShelf, shelfSettled, stillOurs, syncOn, syncShelf, tellCopies, useShelfRead, type Copied, type Opening, type Ring, type Shelf, type ShelfRead } from "./copies";
import { arrived } from "./arrived";
import { cleanAnswer, cleanShaken, type HelpedRecord } from "./clean";
import { provenKeys } from "./keys";
import { all, copiesOf, get, heardIn, onOwnWrite, MADE_KEPT, onThreadOwner, outboxStore, remove, type HeldRecord, type ShakenRecord } from "./db";

/**
 * The helper's side of what a person's devices keep (copies.ts): the answers they sent and the
 * Hands they passed on. A Hand passed on with nobody in is not known to be the account's, and its
 * record stays on its device. The 🤝 of a pass does not wait on these records: once the Hand is
 * thanked, the route Core keeps names the Shake's payee, and the payee's own sheet finds it there
 * on any device (shell/signals.tsx `readWaiting`).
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

const passed = new Map<string, ShakenRecord>();
/** The Hands passed on from other devices of the account that is in. */
export function arrivedShaken(): ShakenRecord[] {
  return [...passed.values()];
}
/**
 * A pass's name on the shelf: its place on the route and the last link made there. A record is added
 * and never changed, so each further link made at the same place is a record of its own, and a
 * device joins what it reads of one place (`joined`).
 */
const passName = (r: ShakenRecord): string => `shaken:${r.id}${r.made?.length ? `:${r.made.at(-1)!.key}` : ""}`;
const withoutMade = ({ made: _made, ...rest }: ShakenRecord): ShakenRecord => rest;
const joined = (r: ShakenRecord, had: ShakenRecord | undefined): ShakenRecord => {
  const made = [...new Map([...(had?.made ?? []), ...(r.made ?? [])].map((one) => [one.key, one])).values()].slice(-MADE_KEPT);
  return { ...withoutMade(r), ...(made.length > 0 ? { made } : {}) };
};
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

/** Lets go of an answer a link brought: its words, its key and its conversation leave this device. Any other answer stays. */
export async function dropBrought(thread: string): Promise<string[]> {
  const id = thread.toLowerCase();
  if ((await get("held", id))?.byLink !== "brought") return [];
  // Its conversation is no longer read here: a round still going would write its lines again.
  await closeLines(id);
  const box = outboxStore<OutboxEntry>();
  const gone: string[] = [];
  for (const key of await box.keys()) {
    if ((await box.get(key))?.envelope?.replyTo?.toLowerCase() !== id) continue;
    await box.delete(key);
    gone.push(key);
  }
  for (const line of await heardIn(id)) await remove("heard", line.id);
  await remove("held", id);
  return gone;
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
  return (await all("shaken")).filter((r) => r.chainId === place.chainId && r.core.toLowerCase() === place.core.toLowerCase() && passedBy(r, who)).map((r) => ({ id: passName(r), k: "shaken", r }));
}

/** How many keys beyond the last one in use are asked for: another device may have gone that far ahead. */
export const GAP = 20;
const turn = (n: number) => toHex(n, { size: 20 });

/** A shelf of a person's answers, under keys taken in turn. */
function shelfOver(by: string, secret: Hex, { mine, write, idOf, reads }: Pick<Shelf, "mine" | "write" | "idOf" | "reads">): Shelf {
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
    grows: true,
    ...(reads ? { reads } : {}),
    async ring(): Promise<Ring> {
      return ringOf(secret, Array.from({ length: (await next()) + GAP }, (_, n) => ({ rootKey: turn(n) })));
    },
    mine: async () => {
      const at = turn(await next()).toLowerCase();
      return (await mine()).map((one) => ({ ...one, at }));
    },
    write,
    idOf,
  };
}

/* ──────────────────────────────────────────────────── an account's own ── */

let account: { shelf: Shelf; at: Opening } | undefined;
/** Set by the first screen of the helper's side that this tab shows: before it no relay is asked for the shelf, and of what is here only the passes are opened. */
let wanted = false;
/** Set by a screen that lists the answers: the one of an answer just sent only gives that answer, and asks for no other. */
let listed = false;

function shelfOfAccount(at: Opening): Shelf {
  const { chainId, core, raiser } = at.signed;
  const pass = (one: Copied) => {
    const r = one.k === "shaken" ? cleanShaken(one.r) : undefined;
    return r && r.chainId === chainId && r.core.toLowerCase() === core.toLowerCase() && passedBy(r, raiser) ? r : undefined;
  };
  const answer = (one: Copied) => {
    const record = one.k === "given" ? cleanAnswer(one.r) : undefined;
    const hand = record?.entry.envelope.hand;
    return record && hand && record.held?.giver.toLowerCase() === raiser.toLowerCase() && hand.chainId === chainId && hand.core.toLowerCase() === core.toLowerCase() ? record : undefined;
  };
  const idOf = (one: Copied) => {
    const [shaken, given] = [pass(one), answer(one)];
    return shaken ? passName(shaken) : given && `given:${threadOf(given)}`;
  };
  // Whoever had the account's keys can write an answer under any name, and none that the account signed.
  const signed = async (record: HelpedRecord): Promise<boolean> => (await import("./by-link")).isGiven(record);
  const same = (one: unknown, other: unknown) => JSON.stringify(one) === JSON.stringify(other);
  // Nor is what stands beside the signed words the account's word: of two such the one by which less is lost is taken, one that names the raiser's reply key and does not say that the details went. They go once all the same (screens/give/release.ts).
  const worth = ({ held }: HelpedRecord): number => (held?.reply ? 2 : 0) + (held?.sent === undefined ? 1 : 0);
  const better = async (a: HelpedRecord, b: HelpedRecord): Promise<boolean> => !same(a, b) && (await signed(a)) && (worth(a) > worth(b) || !(await signed(b)));
  /** Whether every link `r` says was made is among these. */
  const within = (r: ShakenRecord, ...others: (ShakenRecord | undefined)[]): boolean => (r.made ?? []).every((one) => others.some((other) => other?.made?.some((had) => same(one, had))));
  const before = async (one: Copied, other: Copied): Promise<boolean> => {
    const [r, had] = [pass(one), pass(other)];
    if (r && had) return within(had, r) && !within(r, had);
    const [a, b] = [answer(one), answer(other)];
    return a !== undefined && b !== undefined && (await better(a, b));
  };
  const keeps = async (one: Copied, stand: readonly Copied[]): Promise<boolean> => {
    const r = pass(one);
    if (r) {
      const [shown, own] = [passed.get(r.id), await get("shaken", r.id)];
      return (own !== undefined || (shown !== undefined && same(withoutMade(r), withoutMade(shown)))) && within(r, ...stand.map(pass));
    }
    const record = answer(one);
    if (!record) return false;
    const own = await get("held", threadOf(record));
    if (own && own.byLink !== "brought") return true;
    for (const other of stand.map(answer)) if (other && (same(other, record) || ((await signed(other)) && !(await better(record, other))))) return true;
    return false;
  };
  const older = at.older.map(({ name, secrets }) => shelfOver(`given:${name}`, secrets.given, { mine: async () => [], write: async () => false, idOf }));
  const shelf = shelfOver(`given:${at.name}`, at.secrets.given, {
    idOf,
    reads: () => listed,
    async mine() {
      const own = [...(await answers({ chainId, core }, raiser)), ...(await passes({ chainId, core }, raiser))];
      const ids = new Set(own.map((one) => one.id));
      // What came from other devices under earlier keys is on this one in its sealed events alone: it goes over with the rest, as it was shown here.
      const as = (one: Copied): Copied => {
        const { id, k, r } = one;
        if (account?.at !== at) return { id, k, r };
        if (k === "given") return { id, k, r: arrived.get(id.slice("given:".length)) ?? r };
        const record = pass(one);
        const shown = record && passed.get(record.id);
        // Its own links stay with it: its name says the last of them.
        return { id, k, r: shown ? { ...withoutMade(shown), ...(record.made ? { made: record.made } : {}) } : r };
      };
      return [...own, ...(await openOlder({ older, idOf, before })).filter((one) => !ids.has(one.id)).map(as)];
    },
    async write(one) {
      if (one.k === "shaken") {
        const r = pass(one);
        if (!r) return false;
        if (account?.at !== at) throw new Error("the account left");
        passed.set(r.id, joined(r, passed.get(r.id)));
        return true;
      }
      const record = answer(one);
      if (!record) return false;
      const thread = threadOf(record);
      const here = await get("held", thread);
      // The account left while this came: nothing of it stays in the tab.
      if (account?.at !== at) throw new Error("the account left");
      // This device's own answer, come back: it has it already.
      if (here && here.byLink !== "brought") return true;
      // The account's own takes the place of what a link brought under the same key: anyone can make a link.
      if (here) await dropBrought(thread);
      if (account?.at !== at) throw new Error("the account left");
      onThreadOwner(thread, at.by);
      const shown = arrived.get(thread);
      if (!shown || (shown !== record && (await better(record, shown)))) {
        if (account?.at !== at) throw new Error("the account left");
        arrived.set(thread, record);
      }
      return true;
    },
  });
  return { ...shelf, older, before, keeps, proved: () => void provenKeys(at.by), may: (fresh) => areLatest(at, "given", () => void visitAccount(), fresh ? FRESH_MS : undefined) };
}

type Account = NonNullable<typeof account>;

/** What other devices put on the shelf before is here in its sealed events: `which` of it is opened into this tab's memory. No relay is asked. */
async function openKept(mine: Account, which: (one: Copied) => boolean = () => true): Promise<void> {
  const { openCopy, publicKeyOf } = await import("@ahand/deliver");
  const kept = await copiesOf(mine.shelf.by).catch(() => []);
  const keys = kept.length > 0 ? new Map([...(await mine.shelf.ring()).values()].map((one) => [publicKeyOf(one.rcpt).slice(-64).toLowerCase(), one])) : new Map();
  for (const copy of kept) {
    const own = keys.get(copy.event.pubkey);
    for (const one of ((own && openCopy(own, copy.event)) ?? []) as Copied[]) if (account === mine && which(one) && copy.ids.includes(one.id)) await mine.shelf.write(one).catch(() => false);
  }
  for (const one of await openOlder(mine.shelf).catch(() => [])) if (account === mine && which(one)) await mine.shelf.write(one).catch(() => false);
}

async function openAccount(): Promise<void> {
  const mine = account;
  if (!mine || !wanted) return;
  await openKept(mine);
  if (account !== mine) return;
  tellCopies();
  await visitAccount();
}

async function visitAccount(): Promise<void> {
  const mine = account;
  if (mine && wanted && (await syncOn()) && (await areLatest(mine.at, "given", () => void visitAccount()))) await syncShelf(mine.shelf, () => account === mine && stillOurs());
}

followAccount({
  opened(at) {
    arrived.clear();
    passed.clear();
    const mine = (account = { shelf: shelfOfAccount(at), at });
    // A read that could not begin is not going: no screen waits for it.
    void openAccount().catch(() => account === mine && settleShelf(mine.shelf.by, "unread"));
    // The passes are opened on every screen: a link says whether it is the person's own wherever it is opened (screens/shake/own.ts).
    if (!wanted) void openKept(mine, (one) => one.k === "shaken").then(() => account === mine && passed.size > 0 && tellCopies(), () => undefined);
  },
  async readAll() {
    [wanted, listed] = [true, true];
    const mine = account;
    return mine ? readShelf(mine.shelf, () => account === mine) : "unread";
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

/** What this device has for the account's other devices goes to them: called as an answer gets through. */
export function giveAnswers(): void {
  void visitAccount().catch(() => undefined);
}
// What is kept of an answer was written, or a Hand was passed on.
onOwnWrite((store) => store !== "hands" && giveAnswers());
onWake(() => {
  void visitAccount().catch(() => undefined);
});
