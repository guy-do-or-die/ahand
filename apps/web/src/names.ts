import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { Address } from "viem";

import { config } from "./config";
import { routeNames } from "./default-name";
import { useInMiniApp } from "./miniapp";
import { setPref, type OwnName, type Prefs } from "./store/db";

/**
 * The names people already have elsewhere, read for an account: Farcaster, ENS, Basenames. An
 * account none of the three knows goes by its default name, worked out here from the address
 * (default-name.ts), once the three have answered or failed to: a name is never swapped under the
 * reader's eyes.
 *
 * They are asked of one open index (config `names.resolver`, Web3.bio's `/ns/batch/`), which
 * answers a browser without a key. So a name is what that index says, never a proof: nothing is
 * decided by it, the account beside it is what was proved, and the lens says where it came from.
 * An answer is taken only for the very address asked: the index also knows which accounts belong
 * together, and a name of somebody's other address is not this one's.
 *
 * What the index learns is the reader's network address and the accounts asked about, together. So
 * only accounts that showed themselves are asked: the raiser, whose account Core records, whoever
 * signed their own pass and whoever put their account on a public comment. None for a hidden Hand.
 * And none at all on a device whose person turned "Names from other services" off (`setNamesAsked`).
 */

/** Where a name was read. */
export type ReadSource = "farcaster" | "ens" | "basenames";
/** "address": nobody gave the name, it is worked out from the address. "list": an open list's shaker, named by this build's configuration. */
export type NameSource = ReadSource | "address" | "list";

export interface AccountName {
  /** As it is written on screen: "@mila", "mila.eth". */
  name: string;
  source: NameSource;
  /** Another account earlier on the same route has this very default name. */
  another?: true;
  /** With a name from Farcaster: the account's number there, as the same answer gave it, to open its profile by. */
  fid?: number;
}

export type FoundNames = Partial<Record<ReadSource, string>> & { farcasterFid?: number };

/** Which name stands first: inside a Farcaster client the one people there know, elsewhere the chain's. */
export function nameOrder(inFarcaster: boolean): readonly ReadSource[] {
  return inFarcaster ? ["farcaster", "ens", "basenames"] : ["ens", "basenames", "farcaster"];
}

/** What each source calls itself. */
export const NAME_SOURCE: Record<ReadSource, string> = { farcaster: "Farcaster", ens: "ENS", basenames: "Basenames" };

const SOURCES: readonly ReadSource[] = ["farcaster", "ens", "basenames"];
/** The index takes thirty ids a request; every account is asked for under each source. */
const ACCOUNTS_PER_REQUEST = Math.floor(30 / SOURCES.length);
/** How long a name may take. Past it the screen stays as it is: a name is never waited for. */
export const NAMES_MS = 6_000;
const LONGEST = 64;

/**
 * Whether a name may stand on screen as it came. Plain lower-case names pass by their letters; any
 * other script passes only in ENS's own normal form, which refuses invisible characters and
 * letters of one script standing in for another's.
 */
export async function nameFits(name: string, source: ReadSource): Promise<boolean> {
  if (name.length === 0 || name.length > LONGEST) return false;
  if (source === "farcaster") return farcasterNameFits(name);
  if (source === "basenames" && !name.endsWith(".base.eth")) return false;
  if (/^[a-z0-9_-]+(\.[a-z0-9_-]+)+$/.test(name)) return true;
  if (!name.includes(".") || /^[\x00-\x7f]*$/.test(name)) return false;
  try {
    const { normalize } = await import("viem/ens");
    return normalize(name) === name;
  } catch {
    return false;
  }
}

/**
 * Screens that ask no index while they are on (a hidden Hand's): one count of them, so a layer over
 * them (the person sheet) asks none either, whatever is pressed there. The count changes in a
 * screen's effects, after the screen that follows it has already been drawn once, so whatever reads
 * it while drawing is told again when it changes (`useIndexQuiet`).
 */
let quietScreens = 0;
const quietListeners = new Set<() => void>();
function tellQuiet(): void {
  for (const listener of quietListeners) listener();
}

/** While `on`, the page under it asks the index nothing (`useIndexQuiet`). */
export function useQuietIndex(on: boolean): void {
  useEffect(() => {
    if (!on) return;
    quietScreens++;
    tellQuiet();
    return () => {
      quietScreens--;
      tellQuiet();
    };
  }, [on]);
}

/** Whether a screen now on asks the index nothing: a layer over it then asks none either. */
export function indexQuietHere(): boolean {
  return quietScreens > 0;
}

/** `indexQuietHere`, drawing the caller again when it changes: a screen that went away a moment after the next one came no longer keeps it quiet. */
export function useIndexQuiet(): boolean {
  return useSyncExternalStore(watchQuiet, indexQuietHere, indexQuietHere);
}

function watchQuiet(listener: () => void): () => void {
  quietListeners.add(listener);
  return () => quietListeners.delete(listener);
}

/** Whether a Farcaster name may stand on screen as it came: the same check as `nameFits`, at once. */
export function farcasterNameFits(name: string): boolean {
  return name.length > 0 && name.length <= LONGEST && /^[a-z0-9][a-z0-9-]{0,15}(\.[a-z0-9-]+)*$/.test(name);
}

/** The names in an index's answer, by account (lower case), for the accounts asked and no other. */
export async function namesIn(answer: unknown, accounts: readonly string[]): Promise<Map<string, FoundNames>> {
  const found = new Map<string, FoundNames>();
  if (!Array.isArray(answer)) return found;
  for (const item of answer as { platform?: unknown; identity?: unknown; address?: unknown; aliases?: unknown }[]) {
    const source = SOURCES.find((each) => each === item?.platform);
    if (!source || typeof item.identity !== "string" || !Array.isArray(item.aliases)) continue;
    const account = accounts.map((each) => each.toLowerCase()).find((each) => (item.aliases as unknown[]).some((alias) => typeof alias === "string" && alias.toLowerCase() === `${source},${each}`));
    if (!account) continue;
    // A Farcaster account has many addresses; a name on a chain leads to one, and it must be this.
    if (source !== "farcaster" && (typeof item.address !== "string" || item.address.toLowerCase() !== account)) continue;
    if (!(await nameFits(item.identity, source))) continue;
    // The index writes a Farcaster account's number among its aliases, as "farcaster,#5650".
    const fid = source === "farcaster" ? (item.aliases as unknown[]).map((alias) => (typeof alias === "string" ? /^farcaster,#(\d{1,12})$/.exec(alias)?.[1] : undefined)).find((each) => each !== undefined) : undefined;
    // A Farcaster name and its number are kept together: a later name never keeps an earlier one's number.
    const next: FoundNames = { ...found.get(account), [source]: item.identity };
    if (source === "farcaster") {
      if (fid) next.farcasterFid = Number(fid);
      else delete next.farcasterFid;
    }
    found.set(account, next);
  }
  return found;
}

/** The first name in `order`, written as the screens write it. */
export function pickName(found: FoundNames | undefined, order: readonly ReadSource[]): AccountName | undefined {
  for (const source of order) {
    const name = found?.[source];
    if (name) return { name: source === "farcaster" ? `@${name}` : name, source, ...(source === "farcaster" && found?.farcasterFid ? { fid: found.farcasterFid } : {}) };
  }
  return undefined;
}

/** Asks the index once for up to ten accounts; throws when it does not answer. */
export async function askNames(resolver: string, accounts: readonly string[], fetcher: typeof fetch = fetch): Promise<Map<string, FoundNames>> {
  const ids = accounts.flatMap((account) => SOURCES.map((source) => `${source},${account.toLowerCase()}`));
  const late = new AbortController();
  const timer = setTimeout(() => late.abort(), NAMES_MS);
  try {
    const response = await fetcher(`${resolver}/ns/batch/${encodeURIComponent(JSON.stringify(ids))}`, { credentials: "omit", referrerPolicy: "no-referrer", signal: late.signal });
    if (!response.ok) throw new Error(`names: ${response.status}`);
    return await namesIn(await response.json(), accounts);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Whether this device asks the index at all: on unless the person turned "Names from other
 * services" off in the person sheet's settings, kept in `prefs` (`namesOff`). Off, nothing is asked
 * anywhere and every account goes by its default name, as when the index fails.
 *
 * One name is written down: the viewer's own, the one record `ownName`. It is kept when the person
 * opened their account's own page (/p/<address>) and it asked the index for it (`keepOwnName`), so their
 * own sheet can stand under it later without asking anything. A later answer replaces it, an answer
 * with no name takes it out, and turning the names off forgets it. It is the person's own account,
 * which this device knows anyway: the accounts a reader looked at are still written nowhere.
 */
let namesOff = false;
let ownName: OwnName | undefined;
const choiceListeners = new Set<() => void>();
const tellChoice = () => {
  for (const listener of [...choiceListeners]) listener();
};

/**
 * A kept own name, if it is one this build would show: anything else in storage is dropped. The
 * check is `nameFits`'s at once: an ENS name outside plain lower-case letters, which only the
 * normal form could pass, is dropped too, and stands again once the account's own page reads it.
 */
function ownNameFits(kept: unknown): kept is OwnName {
  if (typeof kept !== "object" || kept === null) return false;
  const { address, name, source } = kept as Record<string, unknown>;
  if (typeof address !== "string" || !/^0x[0-9a-f]{40}$/.test(address) || typeof name !== "string" || !SOURCES.some((each) => each === source)) return false;
  if (source === "farcaster") return name.startsWith("@") && farcasterNameFits(name.slice(1));
  if (name.length === 0 || name.length > LONGEST || (source === "basenames" && !name.endsWith(".base.eth"))) return false;
  return /^[a-z0-9_-]+(\.[a-z0-9_-]+)+$/.test(name);
}

/** Set once the person turned names on or off in this visit: what storage says late does not undo it. */
let chosen = false;
/** Resolves once this device's stored choice is known: until then no index is asked. */
let choiceKnown: Promise<void> = Promise.resolve();

/**
 * Starts with what this device kept: whether names are asked, and the viewer's own. Called at boot
 * with what storage gave in time, and with `later`, storage's own answer, where it may come late (a
 * blocked upgrade, a slow profile). Until that answer no index is asked, so a choice to ask none holds
 * from the first screen. It only ever turns names off: it never brings back what the person turned on,
 * nor a kept name that would change a title already drawn.
 */
export function initNames(saved: Pick<Prefs, "namesOff" | "ownName">, later?: Promise<Pick<Prefs, "namesOff">>): void {
  chosen = false;
  namesOff = saved.namesOff === true;
  ownName = !namesOff && config.names && ownNameFits(saved.ownName) ? saved.ownName : undefined;
  choiceKnown = later
    ? later.then(
        (late) => {
          if (chosen || namesOff || late.namesOff !== true) return;
          namesOff = true;
          ownName = undefined;
          tellChoice();
        },
        () => undefined,
      )
    : Promise.resolve();
  tellChoice();
}

/** Whether this device asks the index for names. */
export function namesAsked(): boolean {
  return !namesOff;
}

/** The writes of the choice and of the own name, one after another, so the last one made is the one kept (as shell/lens.ts). */
let saving: Promise<void> = Promise.resolve();
const save = <K extends keyof Prefs>(key: K, value: Prefs[K]) => {
  saving = saving.then(() => setPref(key, value)).catch(() => undefined);
};

/** Resolves once every write made so far is done (for tests). */
export function namesSaved(): Promise<void> {
  return saving;
}

/** The person's choice. Off: nothing is asked from now on, and the own name kept is forgotten. */
export function setNamesAsked(on: boolean): void {
  chosen = true;
  namesOff = !on;
  save("namesOff", on ? undefined : true);
  if (!on && ownName) {
    ownName = undefined;
    save("ownName", undefined);
  }
  tellChoice();
}

/** Whether names are asked on this device, re-rendering the caller when it flips. */
export function useNamesAsked(): boolean {
  return useSyncExternalStore(watchChoice, namesAsked, namesAsked);
}

function watchChoice(listener: () => void): () => void {
  choiceListeners.add(listener);
  return () => choiceListeners.delete(listener);
}

/**
 * What the index said of the viewer's own account, once its own page asked it: a name from
 * it is kept in place of any earlier one, and an answer with no name takes the kept one out. Nothing
 * is kept while names are off, nor when the index did not answer. One name is kept, in the order that
 * view used: one read inside a Farcaster client ("@mila") stands in a plain browser too, where that
 * view would put an ENS name first, until the page opened there reads it anew.
 */
export function keepOwnName(address: Address, inFarcaster: boolean): void {
  if (namesOff) return;
  const account = address.toLowerCase();
  if (!read.has(account)) return;
  // In the order that view stood under, so the own sheet says what it said.
  const found = pickName(read.get(account), nameOrder(inFarcaster));
  const next: OwnName | undefined = found ? { address: account, name: found.name, source: found.source as ReadSource } : undefined;
  const same = next ? ownName?.address === next.address && ownName.name === next.name && ownName.source === next.source : ownName?.address !== account;
  if (same) return;
  ownName = next;
  save("ownName", next);
  tellChoice();
}

/** Log out: the kept own name goes with the account, as its kept unlocks do (store/keys.ts). */
export function forgetOwnName(): void {
  if (!ownName) return;
  ownName = undefined;
  save("ownName", undefined);
  tellChoice();
}

/** The name kept for the viewer's own account, if it is this one; nothing is asked for it. */
export function ownNameKept(address: Address | undefined): AccountName | undefined {
  return ownName && address && ownName.address === address.toLowerCase() ? { name: ownName.name, source: ownName.source } : undefined;
}

/** `ownNameKept`, re-rendering the caller when it changes. */
export function useOwnNameKept(address: Address | undefined): AccountName | undefined {
  useSyncExternalStore(watchChoice, () => ownName, () => ownName);
  return ownNameKept(address);
}

/** What this tab has read, kept in its memory only: which accounts a reader looked at is written nowhere. */
const read = new Map<string, FoundNames>();

async function readNames(resolver: string, accounts: readonly string[]): Promise<void> {
  // Not before this device's own choice is known, and never once it says no.
  if (!chosen) await choiceKnown;
  if (namesOff) return;
  const missing = [...new Set(accounts.map((account) => account.toLowerCase()))].filter((account) => !read.has(account));
  const parts = Array.from({ length: Math.ceil(missing.length / ACCOUNTS_PER_REQUEST) }, (_, index) => missing.slice(index * ACCOUNTS_PER_REQUEST, (index + 1) * ACCOUNTS_PER_REQUEST));
  await Promise.all(
    parts.map(async (part) => {
      const found = await askNames(resolver, part);
      for (const account of part) read.set(account, found.get(account) ?? {});
    }),
  );
}

/**
 * Every account's name, by account in lower case: the one it was `found` under, or its default name.
 * `accounts` stand in the route's order, so of two alike the later is "another". Only those the
 * index is done with are given here: a name is never swapped under the reader's eyes.
 */
export function namesOf(accounts: readonly Address[], found: ReadonlyMap<string, AccountName>): Map<string, AccountName> {
  const names = new Map(found);
  for (const [account, { name, another }] of routeNames(accounts.filter((each) => !found.has(each.toLowerCase())))) names.set(account, { name, source: "address", ...(another ? { another } : {}) });
  return names;
}

const NOBODY: ReadonlySet<string> = new Set();

/**
 * The names of `accounts`, in the route's order, by account in lower case. With `ask` false (a
 * hidden Hand), or with names off on this device, the index is not asked and every account goes by
 * its default name; so does one the index does not know, or that it did not answer for.
 */
export function useNames(accounts: readonly Address[], ask: boolean): ReadonlyMap<string, AccountName> {
  const inFarcaster = useInMiniApp();
  const asked = useNamesAsked();
  const resolver = ask && asked ? config.names?.resolver : undefined;
  const key = accounts.map((account) => account.toLowerCase()).join(",");
  // Whom the index has answered or failed for. It only grows: when one more account is met, the names already on screen stay.
  const [settled, setSettled] = useState<ReadonlySet<string>>(NOBODY);
  useEffect(() => {
    if (!resolver || key === "") return;
    let live = true;
    const all = key.split(",");
    const settle = () => live && setSettled((before) => new Set([...before, ...all]));
    readNames(resolver, all).then(settle, settle);
    return () => {
      live = false;
    };
  }, [resolver, key]);
  return useMemo(() => {
    const all = (key === "" ? [] : key.split(",")) as Address[];
    const found = new Map<string, AccountName>();
    if (resolver) {
      for (const account of all) {
        const name = pickName(read.get(account), nameOrder(inFarcaster));
        if (name) found.set(account, name);
      }
    }
    return namesOf(resolver ? all.filter((account) => settled.has(account) || read.has(account)) : all, found);
  }, [key, resolver, settled, inFarcaster]);
}
