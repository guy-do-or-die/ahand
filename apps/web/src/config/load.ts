import { usdcGasOf } from "@ahand/abi";
import { ENS_CHAIN_ID, MOD_NAME, endpointAllowed } from "@ahand/sdk";

import { chainConfigOf, chainFacts, knownChain, KNOWN_CHAIN_IDS } from "./chains";
import { localChainProblem } from "./local";
import { isTestnet, type Address, type AppConfig, type GuardConfig, type GuardPinned, type Hex } from "./schema";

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

/** A Phala Cloud gateway as a CSP source: every CVM behind it is `<app id>-<port>.dstack-….phala.network`. */
const PHALA_GATEWAY = /^https:\/\/\*\.dstack-[a-z0-9-]+\.phala\.network$/;
/** An exact https origin, no wildcard. */
const HTTPS_ORIGIN = /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+(:[0-9]{1,5})?$/;
/** This machine over http: the stand's stand-in mod. */
const LOCAL_ORIGIN = /^http:\/\/(127\.0\.0\.1|localhost)(:[0-9]{1,5})?$/;

/**
 * `guard`: the mod's name, its records (`ens`, the RPCs the name resolves on, or `pinned`, the
 * records themselves), where it answers, and where its quote's collateral comes from, in order.
 */
function guardOf(value: unknown, local: boolean): GuardConfig {
  const g = object(value, "guard");
  const given = (field: unknown) => field !== undefined && field !== null;
  // The SDK pins the name: a helper seals only to the mod a Hand's description names by it. The
  // configuration says it again so the page and its CSP are written from one file, and may not
  // say otherwise.
  const mod = string(g.mod, "guard.mod");
  if (mod !== MOD_NAME) throw new ConfigError(`guard.mod must be ${MOD_NAME}, the name @ahand/sdk pins`);
  // The mod's records come from one place: its name, or the build.
  if (given(g.ens) && given(g.pinned)) throw new ConfigError("guard must have ens or pinned, not both: the mod's records come from one place");
  if (!given(g.ens) && !given(g.pinned)) throw new ConfigError("guard must have ens (the mod's name is read) or pinned (the build fixes the mod's records)");
  const rpcs = (v: unknown, at: string) => {
    const urls = list(v, at, (item, itemAt) => url(item, itemAt, local ? ["http:", "https:"] : ["https:"]));
    if (urls.length === 0) throw new ConfigError(`${at} must name at least one RPC`);
    return urls;
  };
  const collateral = () => {
    const origins = list(g.pccs, "guard.pccs", (item, at) => new URL(url(item, at, ["https:"])).origin);
    if (origins.length === 0) throw new ConfigError("guard.pccs must name at least one collateral service");
    return origins;
  };
  const endpoints = list(g.endpoints, "guard.endpoints", (item, at) => {
    const source = string(item, at);
    if (PHALA_GATEWAY.test(source) || HTTPS_ORIGIN.test(source) || (local && LOCAL_ORIGIN.test(source))) return source;
    throw new ConfigError(`${at} must be a Phala Cloud gateway (https://*.dstack-….phala.network), an https origin${local ? " or this machine over http" : ""}`);
  });
  if (endpoints.length === 0) throw new ConfigError("guard.endpoints must name where the mod answers");
  const ensOf = (): NonNullable<GuardConfig["ens"]> => {
    // The SDK pins the chain too: the name is read on this one and no other.
    const ens = object(g.ens, "guard.ens");
    const chainId = integer(ens.chainId, "guard.ens.chainId", 1);
    if (chainId !== ENS_CHAIN_ID) throw new ConfigError(`guard.ens.chainId must be ${ENS_CHAIN_ID}, the chain @ahand/sdk reads ${MOD_NAME} on`);
    return { chainId, rpcUrls: rpcs(ens.rpcUrls, "guard.ens.rpcUrls") };
  };
  const pinnedOf = (): GuardPinned => {
    const p = object(g.pinned, "guard.pinned");
    const endpoint = string(p.endpoint, "guard.pinned.endpoint");
    if (!HTTPS_ORIGIN.test(endpoint) && !(local && LOCAL_ORIGIN.test(endpoint))) {
      throw new ConfigError(`guard.pinned.endpoint must be the mod's exact https origin${local ? ", or this machine over http" : ""}: no wildcard, no path`);
    }
    // The matcher the helper's check holds the mod's address to (@ahand/sdk `endpointAllowed`): an
    // endpoint the check would refuse, or the CSP would not let the page reach, stops the build.
    if (!endpointAllowed(endpoint, endpoints)) throw new ConfigError("guard.pinned.endpoint must be one guard.endpoints allows");
    return { factory: address(p.factory, "guard.pinned.factory"), endpoint, jId: address(p.jId, "guard.pinned.jId") };
  };
  return {
    mod,
    ...(given(g.ens) ? { ens: ensOf() } : { pinned: pinnedOf() }),
    ...(g.mainnet === undefined || g.mainnet === null ? {} : { mainnet: { rpcUrls: rpcs(object(g.mainnet, "guard.mainnet").rpcUrls, "guard.mainnet.rpcUrls") } }),
    endpoints,
    pccs: collateral(),
  };
}

/** Checks a parsed configuration field by field and returns it typed. Throws `ConfigError`. */
export function parseConfig(input: unknown): AppConfig {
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
    ...(root.gas === undefined || root.gas === null ? {} : { gas: { bundler: url(object(root.gas, "gas").bundler, "gas.bundler", ["https:"]) } }),
    ...(root.signals === undefined || root.signals === null
      ? {}
      : (() => {
          const g = object(root.signals, "signals");
          return { signals: { address: address(g.address, "signals.address"), measure: address(g.measure, "signals.measure") } };
        })()),
    ...(root.guard === undefined || root.guard === null ? {} : { guard: guardOf(root.guard, chain.local === true) }),
  };

  const localProblem = localChainProblem(config.chain);
  if (localProblem) throw new ConfigError(localProblem);
  if (config.privy && config.chain.local) throw new ConfigError("privy belongs to a public network: Privy's wallets cannot reach a local chain");
  if (config.faucets?.length && !isTestnet(config.chain)) throw new ConfigError("faucets belong to a test network");
  if (config.gas && !config.privy) throw new ConfigError("gas is for the wallets Privy keeps: it needs privy");
  if (config.gas && !usdcGasOf(config.chain.id)) throw new ConfigError(`gas: @ahand/abi has no EntryPoint and paymaster for chain ${config.chain.id}`);
  if (config.chain.rpcUrls.length === 0) throw new ConfigError("chain.rpcUrls must name at least one RPC");
  if (!config.cores.trusted.some((t) => t.chainId === chainId)) throw new ConfigError("cores.trusted must name a Core on chain.id");
  if (config.cores.canonical && !config.cores.trusted.some((t) => t.core.toLowerCase() === config.cores.canonical!.toLowerCase())) {
    throw new ConfigError("cores.canonical must be one of cores.trusted");
  }
  return config;
}
