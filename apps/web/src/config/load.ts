import { usdcGasOf } from "@ahand/abi";
import { seenIn } from "@ahand/sdk";

import { chainConfigOf, chainFacts, knownChain, KNOWN_CHAIN_IDS } from "./chains";
import { localChainProblem } from "./local";
import { isTestnet, type Address, type AppConfig, type ElsewhereConfig, type Hex, type ListConfig } from "./schema";

/** A configuration that does not match the schema. The message names the first wrong field. */
export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const HASH = /^0x[0-9a-fA-F]{64}$/;
/** A Privy app id as the dashboard shows it, e.g. "clt69jwp204btq1o3q72cupji". */
const PRIVY_APP_ID = /^[a-z0-9]{16,40}$/;
/** A Hand's path, in its parts: the chain, the contract, the number (packages/sdk address.ts reads which of them stand). */
const HAND_PATH = /^\/(?:[0-9]+\/)?(?:0x[0-9a-fA-F]{40}\/)?[0-9]+$/;
/** An allowed site address as Privy's dashboard lists it: https, a host, and at most a leading "*." wildcard; or a port on this machine (http://localhost:3300). */
const PRIVY_ORIGIN = /^https:\/\/(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+$|^http:\/\/localhost:[0-9]{2,5}$/;

type Json = Record<string, unknown>;


function object(value: unknown, at: string): Json {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new ConfigError(`${at} must be an object`);
  return value as Json;
}
function string(value: unknown, at: string): string {
  if (typeof value !== "string") throw new ConfigError(`${at} must be a string`);
  return value;
}
function number(value: unknown, at: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new ConfigError(`${at} must be a number`);
  return value;
}
function integer(value: unknown, at: string, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  const n = number(value, at);
  if (!Number.isInteger(n) || n < min || n > max) throw new ConfigError(`${at} must be a whole number from ${min} to ${max}`);
  return n;
}
function boolean(value: unknown, at: string): boolean {
  if (typeof value !== "boolean") throw new ConfigError(`${at} must be true or false`);
  return value;
}
function address(value: unknown, at: string): Address {
  const text = string(value, at);
  if (!ADDRESS.test(text)) throw new ConfigError(`${at} must be a 20-byte hex address`);
  return text as Address;
}
function maybeAddress(value: unknown, at: string): Address | null {
  return value === null || value === undefined ? null : address(value, at);
}
function hash(value: unknown, at: string): Hex {
  const text = string(value, at);
  if (!HASH.test(text)) throw new ConfigError(`${at} must be a 32-byte hex value`);
  return text as Hex;
}
function list<T>(value: unknown, at: string, each: (item: unknown, at: string) => T): T[] {
  if (!Array.isArray(value)) throw new ConfigError(`${at} must be a list`);
  return value.map((item, i) => each(item, `${at}[${i}]`));
}
function url(value: unknown, at: string, schemes: string[]): string {
  const text = string(value, at);
  let parsed: URL;
  try {
    parsed = new URL(text);
  } catch {
    throw new ConfigError(`${at} must be a URL`);
  }
  if (!schemes.includes(parsed.protocol)) throw new ConfigError(`${at} must start with ${schemes.join(" or ")}`);
  return text;
}

/**
 * A Hand's path as its address writes it on this site (`/12`, `/84532/12`, `/0x…/12`), read by the
 * SDK's own reader of an address, so a list entry has the one spelling a Hand's address has: the
 * site's chain and the main contract left out, a contract in lower case, the number with no zeros
 * before it. Nothing else may stand in it: no `?d=`, no `#`, no site.
 */
function handPathIn(value: unknown, at: string, config: AppConfig): string {
  const path = string(value, at);
  const wrong = (why: string) => new ConfigError(`${at} must be a Hand's path as its address writes it ("/12", "/84532/12", "/0x…/12"): ${why}`);
  if (!HAND_PATH.test(path)) throw wrong("a path alone: the chain, the contract and the number, each after a slash");
  let shape: string;
  try {
    shape = seenIn(`${config.site}${path}`, { siteChain: config.chain.id, canonicalCore: config.cores.canonical }).shape;
  } catch (error) {
    throw wrong((error as Error).message);
  }
  if (shape !== "numbered") throw wrong("it names no Hand");
  return path;
}

/** The other site (`elsewhere`): a network aHand knows that is not this one, and an origin that is not this site's. */
function elsewhereIn(value: unknown, config: AppConfig): ElsewhereConfig {
  const e = object(value, "elsewhere");
  const chainId = integer(e.chainId, "elsewhere.chainId", 1);
  if (!knownChain(chainId) || chainId === config.chain.id) throw new ConfigError("elsewhere.chainId must be another chain aHand knows");
  const site = new URL(url(e.site, "elsewhere.site", ["https:", ...(config.chain.local ? ["http:"] : [])])).origin;
  if (site === new URL(config.site).origin) throw new ConfigError("elsewhere.site must be another site's address");
  return { chainId, site };
}

/** Checks a parsed configuration field by field and returns it typed, with the other site and the Hands the site does not show. Throws `ConfigError`. */
/** One open list a public Hand is offered to; a kind the app has no adapter for stops the build. */
function listOf(entry: unknown, at: string, local: boolean): ListConfig {
  const list = object(entry, at);
  if (list.kind !== "bitsocial") throw new ConfigError(`${at}.kind must be "bitsocial"`);
  const node = new URL(url(list.node, `${at}.node`, ["https:", ...(local ? ["http:"] : [])])).origin;
  if (typeof list.community !== "string" || !/^12D3KooW[1-9A-HJ-NP-Za-km-z]{44}$/.test(list.community)) throw new ConfigError(`${at}.community must be a community's public key (12D3KooW…)`);
  const read: ListConfig = { kind: "bitsocial", node, community: list.community };
  if (list.name !== undefined && list.name !== null) {
    if (typeof list.name !== "string" || !/^(?:[a-z0-9-]+\.)+(?:bso|eth)$/.test(list.name)) throw new ConfigError(`${at}.name must be a community's name (name.bso)`);
    read.name = list.name;
  }
  if (list.report !== undefined && list.report !== null) {
    if (typeof list.report !== "string" || !/^[a-z0-9._-]+@(?:[a-z0-9-]+\.)+[a-z]{2,}$/.test(list.report)) throw new ConfigError(`${at}.report must be a mail address`);
    read.report = list.report;
  }
  if (list.shaker !== undefined && list.shaker !== null) {
    const shaker = object(list.shaker, `${at}.shaker`);
    const name = string(shaker.name, `${at}.shaker.name`).trim();
    if (!name || name.length > 40 || /[\r\n]/.test(name)) throw new ConfigError(`${at}.shaker.name must be a name of 1 to 40 characters on one line`);
    read.shaker = { address: address(shaker.address, `${at}.shaker.address`), name };
  }
  return read;
}

export function parseConfig(input: unknown): AppConfig {
  const read = parseExitConfig(input);
  const { elsewhere, notShown: listed } = object(input, "config");
  const config: AppConfig = elsewhere === undefined || elsewhere === null ? read : { ...read, elsewhere: elsewhereIn(elsewhere, read) };
  if (listed === undefined || listed === null) return config;
  const paths = list(listed, "notShown", (v, at) => handPathIn(v, at, config));
  if (new Set(paths).size !== paths.length) throw new ConfigError("notShown names one Hand twice");
  return { ...config, notShown: paths };
}

/**
 * The configuration as exit.html reads it: every field but `notShown` and `elsewhere`, which it
 * never asks, so the page carries no reader of them and its script stays the same whatever they say.
 * Throws `ConfigError`.
 */
export function parseExitConfig(input: unknown): AppConfig {
  const root = object(input, "config");
  const chain = object(root.chain, "chain");
  const cores = object(root.cores, "cores");
  const prices = object(root.prices, "prices");
  const defaults = object(root.defaults, "defaults");
  const chainId = integer(chain.id, "chain.id", 1);
  if (!knownChain(chainId)) throw new ConfigError(`chain.id must be one of the chains aHand knows (${KNOWN_CHAIN_IDS.join(", ")})`);

  const config: AppConfig = {
    chain: chainConfigOf({
      id: chainId,
      rpcUrls: list(chain.rpcUrls, "chain.rpcUrls", (v, at) => url(v, at, ["http:", "https:"])),
      ...(chain.pollMs === undefined || chain.pollMs === null ? {} : { pollMs: integer(chain.pollMs, "chain.pollMs", 100) }),
      ...(chain.logWindow === undefined || chain.logWindow === null ? {} : { logWindow: integer(chain.logWindow, "chain.logWindow", 1, 2_000) }),
      local: boolean(chain.local, "chain.local"),
    }),
    cores: {
      trusted: list(cores.trusted, "cores.trusted", (v, at) => {
        const entry = object(v, at);
        return { chainId: integer(entry.chainId, `${at}.chainId`, 1), core: address(entry.core, `${at}.core`) };
      }),
      canonical: maybeAddress(cores.canonical, "cores.canonical"),
    },
    deployment:
      root.deployment === null || root.deployment === undefined
        ? null
        : (() => {
            const d = object(root.deployment, "deployment");
            return {
              factory: address(d.factory, "deployment.factory"),
              salt: hash(d.salt, "deployment.salt"),
              initcodeHash: hash(d.initcodeHash, "deployment.initcodeHash"),
              deployBlock: integer(d.deployBlock, "deployment.deployBlock"),
              commit: string(d.commit, "deployment.commit"),
              dirty: boolean(d.dirty, "deployment.dirty"),
            };
          })(),
    tokens: list(root.tokens, "tokens", (v, at) => {
      const t = object(v, at);
      return {
        address: address(t.address, `${at}.address`),
        symbol: string(t.symbol, `${at}.symbol`),
        decimals: integer(t.decimals, `${at}.decimals`, 0, 36),
        kind: string(t.kind, `${at}.kind`),
        label: string(t.label, `${at}.label`),
      };
    }),
    forwarder: root.forwarder === undefined ? chainFacts(chainId).multicall3 : maybeAddress(root.forwarder, "forwarder"),
    accountFactory: maybeAddress(root.accountFactory, "accountFactory"),
    tip: maybeAddress(root.tip, "tip"),
    relays: list(root.relays, "relays", (v, at) => url(v, at, ["ws:", "wss:"])),
    ...(root.firstRelays === undefined ? {} : { firstRelays: list(root.firstRelays, "firstRelays", (v, at) => url(v, at, ["ws:", "wss:"])) }),
    site: url(root.site, "site", ["http:", "https:"]),
    prices: {
      date: string(prices.date, "prices.date"),
      ethUsd: number(prices.ethUsd, "prices.ethUsd"),
      base: { gwei: number(object(prices.base, "prices.base").gwei, "prices.base.gwei") },
      ethereum: { gwei: number(object(prices.ethereum, "prices.ethereum").gwei, "prices.ethereum.gwei") },
      source: string(prices.source, "prices.source"),
    },
    defaults: {
      minClaimBps: integer(defaults.minClaimBps, "defaults.minClaimBps", 0, 10_000),
      payoutGasK: integer(defaults.payoutGasK, "defaults.payoutGasK", 0, 65_535),
      expiryDays: integer(defaults.expiryDays, "defaults.expiryDays", 1, 180),
    },
    ...(root.faucets === undefined || root.faucets === null
      ? {}
      : {
          faucets: list(root.faucets, "faucets", (v, at) => {
            const f = object(v, at);
            return { asset: string(f.asset, `${at}.asset`), url: url(f.url, `${at}.url`, ["https:"]) };
          }),
        }),
    ...(root.previews === undefined ? {} : { previews: boolean(root.previews, "previews") }),
    ...(root.keep === undefined ? {} : { keep: boolean(root.keep, "keep") }),
    ...(root.notify === undefined ? {} : { notify: boolean(root.notify, "notify") }),
    ...(root.count === undefined ? {} : { count: boolean(root.count, "count") }),
    ...(root.sponsor === undefined ? {} : { sponsor: boolean(root.sponsor, "sponsor") }),
    ...(root.attribution === undefined ? {} : { attribution: boolean(root.attribution, "attribution") }),
    ...(root.privy === undefined || root.privy === null
      ? {}
      : (() => {
          const p = object(root.privy, "privy");
          const appId = string(p.appId, "privy.appId");
          if (!PRIVY_APP_ID.test(appId)) throw new ConfigError("privy.appId must be a Privy app id (letters and digits, as the Privy dashboard shows it)");
          if (p.origins === undefined) return { privy: { appId } };
          if (!Array.isArray(p.origins)) throw new ConfigError("privy.origins must be a list of site addresses");
          const origins = p.origins.map((o, i) => {
            const at = `privy.origins[${i}]`;
            const origin = string(o, at);
            if (!PRIVY_ORIGIN.test(origin)) throw new ConfigError(`${at} must be an https origin, with at most a leading *. before its host, or a localhost port over http, as the Privy dashboard lists it`);
            return origin;
          });
          return { privy: { appId, origins } };
        })()),
    ...(root.handy === undefined || root.handy === null
      ? {}
      : (() => {
          const h = object(root.handy, "handy");
          const origin = new URL(url(h.origin, "handy.origin", ["https:", "http:"])).origin;
          if (origin.startsWith("http:") && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) throw new ConfigError("handy.origin must be https, or http on this machine");
          return { handy: { origin } };
        })()),
    ...(() => {
      if (root.lists === undefined || root.lists === null) return {};
      if (!Array.isArray(root.lists)) throw new ConfigError("lists must be a list");
      const lists = root.lists.map((entry, i) => listOf(entry, `lists[${i}]`, chain.local === true));
      return lists.length > 0 ? { lists } : {};
    })(),
    ...(root.miniApp === undefined || root.miniApp === null
      ? {}
      : (() => {
          const link = url(object(root.miniApp, "miniApp").link, "miniApp.link", ["https:"]);
          if (/[?#]/.test(link) || link.endsWith("/")) throw new ConfigError("miniApp.link must be the mini app's address, with no ? or # in it and no / at its end");
          return { miniApp: { link } };
        })()),
    ...(root.names === undefined || root.names === null ? {} : { names: { resolver: new URL(url(object(root.names, "names").resolver, "names.resolver", ["https:", ...(chain.local === true ? ["http:"] : [])])).origin } }),
    ...(root.gas === undefined || root.gas === null ? {} : { gas: { bundler: url(object(root.gas, "gas").bundler, "gas.bundler", ["https:"]) } }),
    ...(root.signals === undefined || root.signals === null
      ? {}
      : (() => {
          const g = object(root.signals, "signals");
          return { signals: { address: address(g.address, "signals.address"), measure: address(g.measure, "signals.measure"), ...(g.fromBlock === undefined ? {} : { fromBlock: integer(g.fromBlock, "signals.fromBlock") }) } };
        })()),
    ...(root.funds === undefined || root.funds === null
      ? {}
      : {
          funds: list(root.funds, "funds", (v, at) => {
            const f = object(v, at);
            // It stands in a sentence and on a chip: a short name on one line.
            const named = (value: unknown, key: string) => {
              const name = string(value, key).trim();
              if (!name || name.length > 40 || /[\r\n]/.test(name)) throw new ConfigError(`${key} must be a name of 1 to 40 characters on one line`);
              return name;
            };
            // What the fund does: one line a language, short enough to stand under the choice.
            const about = (value: unknown): Record<string, string> => {
              const lines = Object.entries(object(value, `${at}.about`)).map(([lang, line]) => {
                const text = string(line, `${at}.about.${lang}`).trim();
                if (!/^[a-z]{2}$/.test(lang) || !text || text.length > 120 || /[\r\n]/.test(text)) throw new ConfigError(`${at}.about.${lang} must be one line of 1 to 120 characters under a two-letter language`);
                return [lang, text] as const;
              });
              if (lines.length === 0) throw new ConfigError(`${at}.about must hold a line in at least one language`);
              return Object.fromEntries(lines);
            };
            return { address: address(f.address, `${at}.address`), name: named(f.name, `${at}.name`), ...(f.via === undefined ? {} : { via: named(f.via, `${at}.via`) }), ...(f.about === undefined ? {} : { about: about(f.about) }) };
          }),
        }),
  };

  const localProblem = localChainProblem(config.chain);
  if (localProblem) throw new ConfigError(localProblem);
  if (config.privy && config.chain.local) throw new ConfigError("privy belongs to a public network: Privy's wallets cannot reach a local chain");
  if (config.faucets?.length && !isTestnet(config.chain)) throw new ConfigError("faucets belong to a test network");
  // A stand has no Privy and no EntryPoint: there aHand pays for a Farcaster client's own wallet alone (wallet/topup.ts), which needs neither.
  if (config.sponsor && !config.privy && !config.chain.local) throw new ConfigError("sponsor is for the wallets Privy keeps: it needs privy");
  if (config.sponsor && !config.chain.local && !usdcGasOf(config.chain.id)) throw new ConfigError(`sponsor: @ahand/abi has no EntryPoint for chain ${config.chain.id}`);
  if (config.gas && !config.privy) throw new ConfigError("gas is for the wallets Privy keeps: it needs privy");
  if (config.gas && !usdcGasOf(config.chain.id)) throw new ConfigError(`gas: @ahand/abi has no EntryPoint and paymaster for chain ${config.chain.id}`);
  const named = new Set(config.funds?.map((fund) => fund.address.toLowerCase()));
  if (config.funds && named.size !== config.funds.length) throw new ConfigError("funds names one address twice");
  if (config.chain.rpcUrls.length === 0) throw new ConfigError("chain.rpcUrls must name at least one RPC");
  if (!config.cores.trusted.some((t) => t.chainId === chainId)) throw new ConfigError("cores.trusted must name a Core on chain.id");
  if (config.cores.canonical && !config.cores.trusted.some((t) => t.core.toLowerCase() === config.cores.canonical!.toLowerCase())) {
    throw new ConfigError("cores.canonical must be one of cores.trusted");
  }
  return config;
}
