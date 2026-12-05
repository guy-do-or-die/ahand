import { AGENT_RECORD, MOD_NAME, MOD_RECORD, handName } from "@ahand/sdk";
import { createPublicClient, fallback, http, type Hex, type PublicClient } from "viem";
import { sepolia } from "viem/chains";

import type { GuardConfig } from "../../config/schema";

/**
 * Where the page asks the mod: in a build that pins the mod's records, `guard.pinned.endpoint`.
 * In one that reads its name, the `agent-endpoint[web]` record (ENSIP-26) of the Hand's own
 * name, `h<chain>-<id>.mod.ahand.eth`, which names the Hand's status path; before that name
 * exists, the same record of `mod.ahand.eth`. An address outside the configuration's
 * `guard.endpoints` is not asked.
 *
 * This is about where to ask, not whom to believe: every body must be K's, and K comes from the
 * guard on the Hand's chain. A wrong endpoint can only fail to answer.
 */

/** Whether `url`'s origin is one a CSP source of `endpoints` names: an exact origin, `https://*.host`, or `http://host:*`. */
export function allowedEndpoint(url: string, endpoints: readonly string[]): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return endpoints.some((source) => {
    const match = /^(https?):\/\/(\*\.)?([^/:*]+)(?::(\*|[0-9]+))?\/?$/.exec(source);
    if (!match) return false;
    const [, scheme, wild, host, port] = match;
    if (parsed.protocol !== `${scheme}:`) return false;
    const hostOk = wild ? parsed.hostname.endsWith(`.${host}`) : parsed.hostname === host;
    const portOk = port === "*" || (port ?? "") === parsed.port;
    return hostOk && portOk;
  });
}

/** The mod's base out of a Hand's status path (`<base>/v1/hands/<chain>/<id>`), or the base itself. */
export function baseOf(record: string): string | undefined {
  try {
    const url = new URL(record.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
    const path = url.pathname.replace(/\/v1\/hands\/[0-9]+\/[0-9]+\/?$/, "").replace(/\/+$/, "");
    return `${url.origin}${path}`;
  } catch {
    return undefined;
  }
}

let client: PublicClient | undefined;
export function ensClient(rpcUrls: readonly string[]): PublicClient {
  client ??= createPublicClient({ chain: sepolia, transport: fallback(rpcUrls.map((url) => http(url, { timeout: 8_000 }))) }) as PublicClient;
  return client;
}

/** Whether this build reads the mod's name (`guard.ens`): without it nothing here asks ENS, and the lens draws no ENS row. */
export function readsNames(guard: Pick<GuardConfig, "ens" | "pinned"> | undefined): boolean {
  return guard?.ens !== undefined;
}

/**
 * Where the page asks the mod before any name is read: a link's `?j=` (on a local chain, or one
 * `guard.endpoints` allows), else the endpoint the build pins (`guard.pinned`). "ens": the Hand's
 * name says it (`endpointFromEns`). null: nothing names one, or the build offers no guarded Hand.
 */
export function endpointGiven(given: string | undefined, guard: Pick<GuardConfig, "ens" | "pinned" | "endpoints"> | undefined, local: boolean): string | null | "ens" {
  if (given && (local || (guard && allowedEndpoint(given, guard.endpoints)))) return given;
  if (guard?.pinned) return guard.pinned.endpoint;
  return readsNames(guard) ? "ens" : null;
}

/** The mod's base for a Hand from ENS, or undefined when no name says one within `endpoints`. */
export async function endpointFromEns(chainId: number, core: string | null, handId: bigint, guard: { ens: { rpcUrls: string[] }; endpoints: string[] }): Promise<string | undefined> {
  const ens = ensClient(guard.ens.rpcUrls);
  for (const name of core ? [handName(chainId, core, handId), MOD_NAME] : [MOD_NAME]) {
    const record = await ens.getEnsText({ name, key: AGENT_RECORD.web }).catch(() => null);
    const base = record ? baseOf(record) : undefined;
    if (base && allowedEndpoint(base, guard.endpoints)) return base;
  }
  return undefined;
}

/** What `mod.ahand.eth` says of itself: the live demo Hand (`ahand.demo`) and the last start (`ahand.instance`). */
export interface ModRecords {
  /** `eip155:<chain>:<core>/<id>`, with the demo's published key R after `#r=` when it carries one. */
  demo?: { chainId: number; core: string; handId: bigint; r?: Hex };
  /** `K=…;N=…;boot=…;sig=…`: a hint of the last restart, never a proof. */
  instance?: { k: string; n: string; boot: number };
}

/** Reads `ahand.demo`: `eip155:84532:0x…/12`, optionally `#r=<64 hex>`. */
export function demoOf(text: string | null | undefined): ModRecords["demo"] {
  const match = /^eip155:([0-9]{1,12}):(0x[0-9a-fA-F]{40})\/([0-9]{1,78})(?:#r=(?:0x)?([0-9a-fA-F]{64}))?$/.exec((text ?? "").trim());
  if (!match) return undefined;
  return { chainId: Number(match[1]), core: match[2]!, handId: BigInt(match[3]!), ...(match[4] ? { r: `0x${match[4].toLowerCase()}` as Hex } : {}) };
}

/** Reads `ahand.instance`: `K=<address>;N=<0x hex>;boot=<block>;sig=<0x hex>`. */
export function instanceOf(text: string | null | undefined): ModRecords["instance"] {
  const match = /^K=(0x[0-9a-fA-F]{40});N=(0x[0-9a-fA-F]{64});boot=([0-9]{1,15});sig=0x[0-9a-fA-F]{130}$/.exec((text ?? "").trim());
  return match ? { k: match[1]!, n: match[2]!, boot: Number(match[3]) } : undefined;
}

export async function modRecords(guard: { ens: { rpcUrls: string[] } }): Promise<ModRecords> {
  const ens = ensClient(guard.ens.rpcUrls);
  const [demo, instance] = await Promise.all([
    ens.getEnsText({ name: MOD_NAME, key: MOD_RECORD.demo }).catch(() => null),
    ens.getEnsText({ name: MOD_NAME, key: MOD_RECORD.instance }).catch(() => null),
  ]);
  const out: ModRecords = {};
  const d = demoOf(demo);
  if (d) out.demo = d;
  const i = instanceOf(instance);
  if (i) out.instance = i;
  return out;
}
