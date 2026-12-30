import { CORE_ABI, checkReply, normalizeText, replyDownPrice, signReply, SIGNALS_ABI, type ReplyFields } from "@ahand/sdk";
import { useEffect, useState, useSyncExternalStore } from "react";
import { isAddressEqual, parseAbi, type Address, type Hex, type PublicClient } from "viem";

import type { SignalsConfig } from "../../config";
import { all, get, put, type HeldRecord } from "../../store/db";
import { arrivedHeld, isArrived, sentArrived } from "../../store/helped";
import { onCopies } from "../../store/copies";
import { onTabs, tellTabs } from "../../store/tabs";
import type { HeardLine } from "./conversation";

/**
 * The order of a conversation that leaves a giver a lever: the hook goes with the Give, the
 * raiser's reply is signed by the Hand's reply key (@ahand/sdk `signReply`), and the gist leaves the
 * giver's device only after a signed reply that checks. A giver whom the Hand is then closed past
 * keeps that signed reply, and with it the right to put a Down.
 *
 * Pure rules first (tested in signed-reply.test.ts), then the device's record of the gist (`held`),
 * then the hooks the screens read.
 */

/* ───────────────────────────────────────────────────────────── rules ── */

/**
 * The words the Give's dataHash commits to: the hook, then the gist after an empty line. So the
 * salt the giver keeps proves, later and to anyone it is shown to, that the gist was written
 * before the raiser read a word of it.
 */
export function answerWords(hook: string, gist: string): string {
  const h = normalizeText(hook).trim();
  const g = normalizeText(gist).trim();
  return h && g ? `${h}\n\n${g}` : h || g;
}

/** Whether a Down for this reward of a token of `decimals` takes anything: it takes 1 %, and Signals refuses one that weighs less than a millionth of a whole token. */
export const leavesDown = (reward: bigint, decimals: number): boolean => replyDownPrice(reward, decimals) !== undefined;

/** Whether a Hand has a Down at all, and if not, the first reason. */
export type DownChance = "yes" | "network" | "inbox" | "key" | "token" | "reward" | "history";

/**
 * What a giver is told before writing. `reply` is the address the Hand's description names under
 * `reply.a1` (none on a Hand raised before reply keys). `measure` is the token Signals counts in,
 * read from the chain (`readMeasure`): the owner can change it after the build, so the
 * configuration's is never taken for it. `history` is the raiser's own record in Signals: false
 * when it has none. It and the Hand's `reward` are undefined while unknown (not read yet, or not
 * readable), and then neither is a reason. With the measure unknown nothing that rests on it is
 * said, neither the token nor any reason after it. What a Down on a reward weighs goes by the
 * token's `decimals`: with them unknown and no other reason, undefined, and nothing is said.
 */
export function downChanceOf(input: { signals: SignalsConfig | undefined; inbox: Hex | undefined; reply: Address | undefined; measure: Address | undefined; token: Address; reward: bigint | undefined; decimals: number | undefined; history: boolean | undefined }): DownChance | undefined {
  if (!input.signals) return "network";
  if (!input.inbox) return "inbox";
  if (!input.reply) return "key";
  if (!input.measure) return undefined;
  if (!isAddressEqual(input.token, input.measure)) return "token";
  const leaves = input.reward === undefined ? true : input.decimals === undefined ? undefined : leavesDown(input.reward, input.decimals);
  if (leaves === false) return "reward";
  if (input.history === false) return "history";
  return leaves ? "yes" : undefined;
}

/** Where the signed replies stand for the giver: what decides whether the gist is offered. */
export type SignedReplyState = "waiting" | "checking" | "good" | "missing" | "wrong";

/** What a signed reply is checked against: this chain's Signals, this Hand as Core keeps it now, this giver, the key the Hand names. */
export interface SignedReplyPlace {
  signals: Address;
  chainId: number;
  handId: bigint;
  giver: Address;
  /** The address the Hand's description names under `reply.a1`. */
  reply: Address;
  /** The Hand's reward in Core now. */
  reward: bigint;
  /** The decimals of the Hand's token, which what a Down weighs goes by; while unknown no reply holds for one. The gist does not ask them. */
  decimals: number | undefined;
  /** The Hand's dataHash in Core. */
  dataHash: Hex;
}

/**
 * What a signed reply is checked for. "gist": whether the gist may go for it, so it names the Hand's
 * whole reward in Core now: a raiser could name a smaller one, which makes the Down cheaper. "down":
 * whether a Down can be put with it, so it names what Signals takes, a reward whose Down takes
 * something (`leavesDown`) and not above Core's: one added to the Hand after the reply leaves that
 * reply good. On a Hand whose reward leaves no Down the gist goes all the same, as the screen says
 * it does once the raiser replies, and the lens says there is no Down.
 */
export type SignedReplyUse = "gist" | "down";

/**
 * Checks a signed reply as Signals will: the Hand's reply key, this giver, this Hand and its dataHash
 * on this chain's Signals, and the reward it names, by what it is checked for.
 */
export async function signedReplyHolds(signedReply: HeardLine["signedReply"], at: SignedReplyPlace, use: SignedReplyUse): Promise<boolean> {
  if (!signedReply) return false;
  let named: bigint;
  try {
    named = BigInt(signedReply.reward);
  } catch {
    return false;
  }
  if (use === "gist" ? named !== at.reward : at.decimals === undefined || !leavesDown(named, at.decimals) || named > at.reward) return false;
  const fields: ReplyFields = { chainId: at.chainId, signals: at.signals, handId: at.handId, giver: at.giver, reward: named, dataHash: at.dataHash };
  return checkReply(at.reply, fields, signedReply.sig);
}

/**
 * The signature a reply carries, made by the Hand's reply secret the page holds: no wallet is
 * asked. Undefined where there is nothing to sign for: no Signals on this network, a Hand in
 * another token than the one Signals counts in or not settled yet, a giver not known yet. That
 * token is `measure`, read from the chain; where it could not be read the configuration's stands
 * in. A signature says nothing to anybody by itself, and one Signals later refuses costs nobody
 * anything, while one not made would cost the giver the 👎.
 */
export async function signedReplyFor(
  replySecret: Hex,
  at: { signals: SignalsConfig | undefined; measure?: Address | undefined; chainId: number; handId: bigint; giver: Address | undefined; token: Address | undefined; reward: bigint | undefined; dataHash: Hex | undefined; settled: boolean },
): Promise<{ sig: Hex; reward: string } | undefined> {
  if (!at.signals || !at.giver || !at.token || at.reward === undefined || !at.dataHash || !at.settled) return undefined;
  if (!isAddressEqual(at.token, at.measure ?? at.signals.measure)) return undefined;
  const sig = await signReply(replySecret, { chainId: at.chainId, signals: at.signals.address, handId: at.handId, giver: at.giver, reward: at.reward, dataHash: at.dataHash });
  return { sig, reward: at.reward.toString() };
}

/**
 * Whether the raise has settled: the chain's `safe` block already holds this Hand with this
 * dataHash. Before that a reorg could give the number to another Hand, so no reply is signed.
 * False when it cannot be read.
 */
export async function raiseSettled(client: PublicClient, core: Address, handId: bigint, dataHash: Hex): Promise<boolean> {
  try {
    const hand = await client.readContract({ address: core, abi: CORE_ABI, functionName: "hands", args: [handId], blockTag: "safe" });
    const [, , openedAt, , , , , , , kept] = hand as unknown as readonly [Address, number, number, number, Address, number, number, bigint, Address, Hex];
    return openedAt !== 0 && kept.toLowerCase() === dataHash.toLowerCase();
  } catch {
    return false;
  }
}

/**
 * The token Signals counts in now (`measure()`). Its owner can change it (`setMeasure`), and the
 * build's configuration names only the one it was built with, so what is promised about a 👎 goes
 * by this. Undefined when Signals cannot be read.
 */
export async function readMeasure(client: PublicClient, signals: Address): Promise<Address | undefined> {
  try {
    return await client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "measure" });
  } catch {
    return undefined;
  }
}

/** The id of Signals' 🙏: the account asked through a thanked Hand. */
export const SIGNAL_THANK = 4n;
const BALANCE_ABI = parseAbi(["function balanceOf(address account, uint256 id) view returns (uint256)"]);

/**
 * Whether the raiser has a record in Signals: at least one 🙏, a Hand of its own that was thanked.
 * A word against an account with none weighs little, since a fresh address costs nothing.
 * Undefined when Signals cannot be read.
 */
export async function raiserHistory(client: PublicClient, signals: Address, raiser: Address): Promise<boolean | undefined> {
  try {
    const count = await client.readContract({ address: signals, abi: BALANCE_ABI, functionName: "balanceOf", args: [raiser, SIGNAL_THANK] });
    return count > 0n;
  } catch {
    return undefined;
  }
}

/**
 * What a giver carries away from the device to put a Down later: everything Signals will be shown,
 * as a file of its own. No key is in it; the salt proves the giver's own words and is the
 * giver's to show.
 */
export function signedReplyFileOf(input: {
  held: HeldRecord;
  reply: Address;
  dataHash: Hex;
  signals: Address;
  answerSalt?: Hex;
  signedReplies: { sig: Hex; reward: string; at: number; text: string }[];
}): string {
  const { held } = input;
  return `${JSON.stringify(
    {
      note: "The raiser's replies to your aHand answer: each carries the Hand's reply key's signature that it replied to you. Keep this file to put a 👎 if the Hand is closed past you.",
      type: "Reply(uint256 handId,address giver,uint256 reward,bytes32 dataHash)",
      domain: { name: "aHand", version: "signals", chainId: held.hand.chainId, verifyingContract: input.signals },
      hand: { ...held.hand, dataHash: input.dataHash },
      reply: input.reply,
      giver: held.giver,
      giveLink: held.giveLink,
      ...(input.answerSalt ? { answer: { hook: held.hook ?? "", gist: held.gist ?? "", salt: input.answerSalt } } : {}),
      replies: input.signedReplies,
    },
    null,
    2,
  )}\n`;
}

/* ─────────────────────────────────────────────────── the device's record ── */

const records = new Map<string, HeldRecord>();
/** Those the storage refused: this tab is all that has them. */
const unkept = new Set<string>();
/** The writes still going: a record is this tab's before the store has it. */
const writes = new Set<Promise<unknown>>();
/** `id` → which write of this tab was its last, so a read begun before that one does not bring the older record back. */
const written = new Map<string, number>();
let writesBegun = 0;
const listeners = new Set<() => void>();
let loaded: Promise<void> | undefined;
let version = 0;

function notify(): void {
  version++;
  for (const listener of [...listeners]) listener();
}

function load(): Promise<void> {
  const had = [...records.keys()];
  const before = writesBegun;
  loaded ??= Promise.allSettled([...writes])
    .then(async () => {
      const found = await all("held");
      const still = new Set(found.map((record) => record.id));
      const changed = (id: string) => (written.get(id) ?? 0) > before;
      for (const id of had) if (!still.has(id) && !unkept.has(id) && !changed(id)) records.delete(id);
      for (const record of found) if (!changed(record.id)) records.set(record.id, record);
    })
    .catch(() => undefined)
    .then(notify);
  return loaded;
}

// What another device of the person kept is here now, or no longer.
onCopies(() => {
  loaded = undefined;
  void load();
});

// Another tab wrote one: read them all again.
onTabs((word) => {
  if (!word.held) return;
  loaded = undefined;
  void load();
});

/** Writes the record down; false where storage is refused, and then it lives in this tab only. */
export async function keepHeld(record: HeldRecord): Promise<boolean> {
  // An answer from another device of the account: nothing of it is written here in the clear.
  if (isArrived(record.id)) {
    sentArrived(record);
    notify();
    return true;
  }
  records.set(record.id, record);
  written.set(record.id, ++writesBegun);
  // Over what stands there now: a link made meanwhile has marked it (`byLink`).
  const write = get("held", record.id).then((there) => put("held", { ...there, ...record }));
  writes.add(write);
  notify();
  try {
    await write;
    unkept.delete(record.id);
    tellTabs({ held: record.id });
    return true;
  } catch {
    unkept.add(record.id);
    return false;
  } finally {
    writes.delete(write);
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** One record as this tab has it, the store read first; of an answer from another device of the account too. */
export async function heldOf(id: string): Promise<HeldRecord | undefined> {
  await load();
  return records.get(id) ?? arrivedHeld(id);
}

/** Every record this device keeps. */
export async function allHeld(): Promise<HeldRecord[]> {
  await load();
  return [...records.values()];
}

/** The store let go of a record (an answer a link brought): this tab and the others hold it no longer. */
export function letGoHeld(id: string): void {
  records.delete(id.toLowerCase());
  unkept.delete(id.toLowerCase());
  written.set(id.toLowerCase(), ++writesBegun);
  notify();
  tellTabs({ held: id.toLowerCase() });
}

/** Calls `gone` once this tab holds the record no longer. Returns how to stop. */
export function onHeldGone(id: string, gone: () => void): () => void {
  return subscribe(() => {
    if (!records.has(id)) gone();
  });
}

/** The record of one conversation (`id`: the chat key's public half), re-rendering when it changes. */
export function useHeld(id: string | undefined): HeldRecord | undefined {
  useEffect(() => {
    void load();
  }, []);
  useSyncExternalStore(subscribe, () => version);
  return id ? (records.get(id.toLowerCase()) ?? arrivedHeld(id)) : undefined;
}

/**
 * Of the signed replies that hold, the one to use: the greatest reward named, the newest of equal
 * ones. A Down weighs 1 % of the reward its reply names, so a later reply that names less takes
 * nothing away from an earlier one.
 */
export function bestReply(holding: readonly HeardLine[]): HeardLine | undefined {
  return holding.reduce<HeardLine | undefined>((best, line) => (!best || BigInt(line.signedReply!.reward) >= BigInt(best.signedReply!.reward) ? line : best), undefined);
}

/**
 * Where the raiser's signed replies stand for `use`: "waiting" with no reply; "checking" until the
 * checks and the reward have answered, and for a Down the token's decimals; "good" once any signed reply holds (`good` is the one to
 * use, `bestReply`); else "missing" when no reply carried one and "wrong" when one did and none held.
 */
export function useSignedReplyState(
  replies: readonly HeardLine[],
  at: { signals: Address | undefined; chainId: number; handId: bigint; giver: Address | undefined; reply: Address | undefined; reward: bigint | undefined; decimals: number | undefined; dataHash: Hex | undefined },
  use: SignedReplyUse,
): { state: SignedReplyState; good: HeardLine | undefined } {
  const carried = [...replies].filter((line) => line.signedReply).sort((a, b) => a.pos - b.pos || a.id.localeCompare(b.id));
  const key = `${use}:${carried.map((line) => line.id).join(",")}:${at.reward ?? ""}:${at.decimals ?? ""}:${at.giver ?? ""}:${at.reply ?? ""}:${at.dataHash ?? ""}`;
  const [checked, setChecked] = useState<{ key: string; holds: string[] }>();
  useEffect(() => {
    if (carried.length === 0 || !at.signals || !at.giver || !at.reply || at.reward === undefined || !at.dataHash || (use === "down" && at.decimals === undefined)) return;
    let live = true;
    const place: SignedReplyPlace = { signals: at.signals, chainId: at.chainId, handId: at.handId, giver: at.giver, reply: at.reply, reward: at.reward, decimals: at.decimals, dataHash: at.dataHash };
    void Promise.all(carried.map(async (line) => ((await signedReplyHolds(line.signedReply, place, use)) ? line.id : undefined))).then((ids) => {
      if (live) setChecked({ key, holds: ids.filter((id): id is string => id !== undefined) });
    });
    return () => {
      live = false;
    };
  }, [key, at.signals, at.chainId, at.handId]);
  if (replies.length === 0) return { state: "waiting", good: undefined };
  // No Signals here, or a Hand that names no reply key: nothing a reply carries can hold.
  if (carried.length === 0 || !at.signals || !at.reply) return { state: carried.length === 0 ? "missing" : "wrong", good: undefined };
  if (!checked || checked.key !== key) return { state: "checking", good: undefined };
  const good = bestReply(carried.filter((line) => checked.holds.includes(line.id)));
  return good ? { state: "good", good } : { state: "wrong", good: undefined };
}
