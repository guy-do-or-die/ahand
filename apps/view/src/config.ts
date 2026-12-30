import { resolve } from "node:path";

import { seenIn } from "@ahand/sdk";
import { getAddress, isAddress, type Address } from "viem";
import { DOLLAR_KINDS } from "@ahand/card";

export { DOLLAR_KINDS } from "@ahand/card";

/**
 * The view server's configuration, from the environment:
 *
 *   VIEW_PORT       the port to listen on, 1 to 65535 (default 8080)
 *   VIEW_DIST       the built app's folder (index.html, exit.html, build.json, assets/)
 *   VIEW_RPC        the JSON-RPC addresses of the chain the view server reads, comma-separated:
 *                   the first that answers serves (viem `fallback`), and the CSP names them all
 *   VIEW_CHAIN      that chain's id
 *   VIEW_CORES      the Cores the view server trusts on that chain, comma-separated
 *   VIEW_CANONICAL  the Core an address names by leaving its address out (may be empty)
 *   VIEW_SITE       the site's own origin, for absolute og:url and og:image
 *
 * One more, optional: VIEW_RELAYS, the relay URLs the app talks to, comma-separated. They go
 * into the CSP's connect-src beside VIEW_RPC; without them the app's delivery would be blocked
 * by the view server's own header.
 *
 * And VIEW_PRIVY, "1" when the app's configuration logs in through Privy: the CSP then
 * names Privy's and WalletConnect's sources (headers.ts PRIVY_SOURCES), as the app's own meta tag does.
 *
 * And VIEW_SPONSOR, "1" when the app's configuration says aHand pays the gas of Hands with no reward:
 * the CSP then names Farcaster's token server (headers.ts QUICK_AUTH), which its phone app's page asks.
 *
 * And VIEW_KEEP, "1" when the app's configuration says the site keeps itself in the browser: the
 * CSP then lets the app's pages register the site's own worker, as their meta tag does.
 * And VIEW_BUNDLER, the bundler the app sends user operations to when it pays gas in USDC (the
 * configuration's `gas.bundler`): the CSP then names it beside VIEW_RPC. VIEW_NAMES, the index the
 * app asks for names (the configuration's `names.resolver`), stands in the CSP the same way, and so
 * do VIEW_LISTS, the nodes of the open lists a public Hand is offered to, comma-separated (the
 * configuration's `lists`).
 *
 * And VIEW_TOKENS, the tokens the app's configuration lists, comma-separated, each
 * `<address>:<decimals>:<symbol>`, with `:$` after a dollar token (`viewTokensOf` writes it from the
 * app's token list). A reward is written as an amount only in a listed token, and in dollars only
 * in a listed dollar token. The view server never reads `symbol()` or `decimals()` from a token: a
 * token anyone can deploy names itself whatever it likes ("USDC") and could revert to send the
 * server to a URL of its choosing (CCIP-Read).
 *
 * And VIEW_NOT_SHOWN, the Hands the site does not show (the app configuration's `notShown`),
 * comma-separated, each by its path as its address writes it (`/12`, `/84532/12`, `/0x…/12`): such a
 * Hand gets the generic card, by its number, by `d` and by its short link, and its chain is not read.
 *
 * Nothing here is a secret: the view server holds no key.
 */
/** A token the app's configuration lists: what the view server may say about an amount in it. */
export interface ListedToken {
  address: Address;
  decimals: number;
  /** As the configuration writes it: 1 to 12 of A-Z a-z 0-9 . - */
  symbol: string;
  /** A dollar token: its amounts are written "$40". */
  dollar: boolean;
}

const SYMBOL = /^[A-Za-z0-9.-]{1,12}$/;

/** VIEW_TOKENS for the app's token list. */
export function viewTokensOf(tokens: readonly { address: string; decimals: number; symbol: string; kind: string }[]): string {
  return tokens.map((t) => `${t.address}:${t.decimals}:${t.symbol}${DOLLAR_KINDS.includes(t.kind) ? ":$" : ""}`).join(",");
}

/** Reads VIEW_TOKENS; throws a plain sentence for the first entry that is wrong. */
export function tokensOf(value: string | undefined): ListedToken[] {
  return list(value).map((entry) => {
    const [at, decimalsText, symbol, mark, ...rest] = entry.split(":");
    const decimals = Number(decimalsText);
    if (rest.length > 0 || (mark !== undefined && mark !== "$")) throw new Error(`VIEW_TOKENS: ${entry} is not <address>:<decimals>:<symbol>[:$]`);
    if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36) throw new Error(`VIEW_TOKENS: ${entry} has no decimals from 0 to 36`);
    if (!symbol || !SYMBOL.test(symbol)) throw new Error(`VIEW_TOKENS: ${entry} has no symbol of 1 to 12 letters, digits, dots or hyphens`);
    return { address: address(at ?? "", "VIEW_TOKENS"), decimals, symbol, dollar: mark === "$" };
  });
}

export interface ViewConfig {
  port: number;
  dist: string;
  /** The first RPC the view server reads. */
  rpc: string;
  /** Every RPC in order, when VIEW_RPC names more than one: read the first that answers, all in the CSP. */
  rpcs?: string[];
  chainId: number;
  trusted: Address[];
  canonical?: Address;
  site: string;
  relays: string[];
  /** The app logs in through Privy: the CSP names Privy's sources. */
  privy?: boolean;
  /** aHand pays the gas of Hands with no reward (VIEW_SPONSOR): the CSP names Farcaster's token server. */
  sponsor?: boolean;
  /** The app keeps itself in the browser (VIEW_KEEP): the CSP lets its pages register the site's own worker. */
  keep?: boolean;
  /** The app is told by Web Push (VIEW_PUSH): the CSP lets its pages register the site's own push worker. */
  push?: boolean;
  /** The app pays gas in USDC through this bundler (VIEW_BUNDLER): the CSP names it. */
  bundler?: string;
  /** The index the app asks for the names of accounts on a route (VIEW_NAMES): the CSP names it. */
  names?: string;
  /** The nodes of the open lists a public Hand is offered to (VIEW_LISTS): the CSP names them. */
  lists?: string[];
  /** The tokens the app lists (VIEW_TOKENS); an amount in any other token is not written. */
  tokens: ListedToken[];
  /** The Hands the site does not show (VIEW_NOT_SHOWN), each as `notShownKey` writes it: the generic card, and no read of the chain. */
  notShown?: string[];
}

/** One Hand, as VIEW_NOT_SHOWN's entries are kept: its chain, its Core in lower case, its number. */
export function notShownKey(chainId: number, core: string, handId: bigint): string {
  return `${chainId}:${core.toLowerCase()}:${handId}`;
}

/**
 * Reads VIEW_NOT_SHOWN with the SDK's own reader of an address, so each entry has the one spelling
 * a Hand's address has; throws a plain sentence for the first entry that is wrong.
 */
export function notShownOf(value: string | undefined, site: string, chainId: number, canonical: Address | undefined): string[] {
  const keys = list(value).map((path) => {
    const wrong = (why: string) => new Error(`VIEW_NOT_SHOWN: ${path} is not a Hand's path as its address writes it (${why})`);
    if (!/^\/(?:[0-9]+\/)?(?:0x[0-9a-fA-F]{40}\/)?[0-9]+$/.test(path)) throw wrong("the chain, the contract and the number, each after a slash");
    let seen: ReturnType<typeof seenIn>;
    try {
      seen = seenIn(`${site}${path}`, { siteChain: chainId, canonicalCore: canonical ?? null });
    } catch (error) {
      throw wrong((error as Error).message);
    }
    if (seen.shape !== "numbered") throw wrong("it names no Hand");
    return notShownKey(seen.chainId!, seen.core!, seen.handId!);
  });
  if (new Set(keys).size !== keys.length) throw new Error("VIEW_NOT_SHOWN names one Hand twice");
  return keys;
}

function list(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part !== "");
}

function address(value: string, name: string): Address {
  if (!isAddress(value, { strict: false })) throw new Error(`${name}: ${value} is not an address`);
  return getAddress(value);
}

function origin(value: string, name: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${name}: ${value} is not a web address`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error(`${name}: only http and https`);
  return url.origin;
}

/** Reads and checks the environment; throws a plain sentence for the first thing wrong. */
export function configFromEnv(env: Record<string, string | undefined> = process.env): ViewConfig {
  const need = (name: string) => {
    const value = env[name]?.trim();
    if (!value) throw new Error(`${name} is not set`);
    return value;
  };
  const portText = env.VIEW_PORT?.trim() || "8080";
  const port = Number(portText);
  if (!/^[0-9]+$/.test(portText) || port < 1 || port > 65_535) throw new Error(`VIEW_PORT: ${portText} is not a port from 1 to 65535`);
  const chainId = Number(need("VIEW_CHAIN"));
  if (!Number.isSafeInteger(chainId) || chainId <= 0) throw new Error(`VIEW_CHAIN: ${env.VIEW_CHAIN} is not a chain id`);
  const rpcs = list(need("VIEW_RPC"));
  for (const one of rpcs) origin(one, "VIEW_RPC");
  const rpc = rpcs[0]!;
  const trusted = list(env.VIEW_CORES).map((core) => address(core, "VIEW_CORES"));
  if (trusted.length === 0) throw new Error("VIEW_CORES names no Core");
  const canonicalText = env.VIEW_CANONICAL?.trim();
  const canonical = canonicalText ? address(canonicalText, "VIEW_CANONICAL") : undefined;
  if (canonical && !trusted.includes(canonical)) throw new Error("VIEW_CANONICAL is not among VIEW_CORES");
  const privy = env.VIEW_PRIVY?.trim() ?? "";
  if (privy !== "" && privy !== "0" && privy !== "1") throw new Error(`VIEW_PRIVY: ${env.VIEW_PRIVY} is not 0 or 1`);
  const sponsor = env.VIEW_SPONSOR?.trim() ?? "";
  if (sponsor !== "" && sponsor !== "0" && sponsor !== "1") throw new Error(`VIEW_SPONSOR: ${env.VIEW_SPONSOR} is not 0 or 1`);
  const keep = env.VIEW_KEEP?.trim() ?? "";
  if (keep !== "" && keep !== "0" && keep !== "1") throw new Error(`VIEW_KEEP: ${env.VIEW_KEEP} is not 0 or 1`);
  const push = env.VIEW_PUSH?.trim() ?? "";
  if (push !== "" && push !== "0" && push !== "1") throw new Error(`VIEW_PUSH: ${env.VIEW_PUSH} is not 0 or 1`);
  const bundler = env.VIEW_BUNDLER?.trim() || undefined;
  if (bundler !== undefined) {
    let url: URL | undefined;
    try {
      url = new URL(bundler);
    } catch {
      url = undefined;
    }
    if (url?.protocol !== "https:") throw new Error(`VIEW_BUNDLER: ${bundler} is not an https address`);
  }
  const namesText = env.VIEW_NAMES?.trim();
  const names = namesText ? origin(namesText, "VIEW_NAMES") : undefined;
  const lists = list(env.VIEW_LISTS).map((node) => origin(node, "VIEW_LISTS"));
  const relays = list(env.VIEW_RELAYS);
  for (const relay of relays) {
    let url: URL;
    try {
      url = new URL(relay);
    } catch {
      throw new Error(`VIEW_RELAYS: ${relay} is not a WebSocket address`);
    }
    if (url.protocol !== "ws:" && url.protocol !== "wss:") throw new Error(`VIEW_RELAYS: ${relay} is not a WebSocket address`);
  }
  const site = origin(need("VIEW_SITE"), "VIEW_SITE");
  const notShown = notShownOf(env.VIEW_NOT_SHOWN, site, chainId, canonical);
  return {
    port,
    dist: resolve(need("VIEW_DIST")),
    rpc,
    ...(rpcs.length > 1 ? { rpcs } : {}),
    chainId,
    trusted,
    canonical,
    site,
    relays,
    tokens: tokensOf(env.VIEW_TOKENS),
    ...(privy === "1" ? { privy: true } : {}),
    ...(sponsor === "1" ? { sponsor: true } : {}),
    ...(keep === "1" ? { keep: true } : {}),
    ...(push === "1" ? { push: true } : {}),
    ...(bundler ? { bundler } : {}),
    ...(names ? { names } : {}),
    ...(lists.length > 0 ? { lists } : {}),
    ...(notShown.length > 0 ? { notShown } : {}),
  };
}
