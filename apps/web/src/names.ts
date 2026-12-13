import { useEffect, useState } from "react";
import type { Address } from "viem";

import { config } from "./config";
import { useInMiniApp } from "./miniapp";

/**
 * The names people already have elsewhere, read for an account: Farcaster, ENS, Basenames. The app
 * gives nobody a name of its own here; an account none of the three knows has no name, and the
 * screens go on saying "someone".
 *
 * They are asked of one open index (config `names.resolver`, Web3.bio's `/ns/batch/`), which
 * answers a browser without a key. So a name is what that index says, never a proof: nothing is
 * decided by it, the account beside it is what was proved, and the lens says where it came from.
 * An answer is taken only for the very address asked: the index also knows which accounts belong
 * together, and a name of somebody's other address is not this one's.
 *
 * What the index learns is the reader's network address and the accounts asked about, together. So
 * only accounts that signed their pass themselves are asked, and none for a hidden Hand.
 */

export type NameSource = "farcaster" | "ens" | "basenames";

export interface AccountName {
  /** As it is written on screen: "@mila", "mila.eth". */
  name: string;
  source: NameSource;
}

export type FoundNames = Partial<Record<NameSource, string>>;

/** Which name stands first: inside a Farcaster client the one people there know, elsewhere the chain's. */
export function nameOrder(inFarcaster: boolean): readonly NameSource[] {
  return inFarcaster ? ["farcaster", "ens", "basenames"] : ["ens", "basenames", "farcaster"];
}

/** What each source calls itself. */
export const NAME_SOURCE: Record<NameSource, string> = { farcaster: "Farcaster", ens: "ENS", basenames: "Basenames" };

const SOURCES: readonly NameSource[] = ["farcaster", "ens", "basenames"];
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
export async function nameFits(name: string, source: NameSource): Promise<boolean> {
  if (name.length === 0 || name.length > LONGEST) return false;
  if (source === "farcaster") return /^[a-z0-9][a-z0-9-]{0,15}(\.[a-z0-9-]+)*$/.test(name);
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
    found.set(account, { ...found.get(account), [source]: item.identity });
  }
  return found;
}

/** The first name in `order`, written as the screens write it. */
export function pickName(found: FoundNames | undefined, order: readonly NameSource[]): AccountName | undefined {
  for (const source of order) {
    const name = found?.[source];
    if (name) return { name: source === "farcaster" ? `@${name}` : name, source };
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

/** What this tab has read, kept in its memory only: which accounts a reader looked at is written nowhere. */
const read = new Map<string, FoundNames>();

async function readNames(resolver: string, accounts: readonly string[]): Promise<void> {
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
 * The names of `accounts`, by account in lower case, as they arrive. An index that does not answer
 * leaves them unnamed, and nothing on screen says so. Pass no accounts and nothing is asked.
 */
export function useNames(accounts: readonly Address[]): ReadonlyMap<string, AccountName> {
  const inFarcaster = useInMiniApp();
  const resolver = config.names?.resolver;
  const key = accounts.map((account) => account.toLowerCase()).join(",");
  const [, arrived] = useState(0);
  useEffect(() => {
    if (!resolver || key === "") return;
    let live = true;
    const settle = () => live && arrived((n) => n + 1);
    readNames(resolver, key.split(",")).then(settle, settle);
    return () => {
      live = false;
    };
  }, [resolver, key]);
  const names = new Map<string, AccountName>();
  for (const account of key === "" ? [] : key.split(",")) {
    const name = pickName(read.get(account), nameOrder(inFarcaster));
    if (name) names.set(account, name);
  }
  return names;
}
