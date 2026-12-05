import { AGENT_RECORD, JUDGE_NAME, JUDGE_RECORD, handName } from "@ahand/sdk";
import { createPublicClient, fallback, http, type Hex, type PublicClient } from "viem";
import { sepolia } from "viem/chains";

/**
 * Where the page asks the verifier: the `agent-endpoint[web]` record (ENSIP-26) of the Hand's own
 * name, `h<chain>-<id>.mod.ahand.eth`, which names the Hand's status path; before that name
 * exists, the same record of `mod.ahand.eth`. An address outside the configuration's
 * `guard.endpoints` is not asked.
 *
 * This is about where to ask, not whom to believe: every body must be K's, and K comes from the
 * guard on Base. A wrong endpoint can only fail to answer.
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

/** The verifier's base out of a Hand's status path (`<base>/v1/hands/<chain>/<id>`), or the base itself. */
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

/** The verifier's base for a Hand from ENS, or undefined when no name says one within `endpoints`. */
export async function endpointFromEns(chainId: number, core: string | null, handId: bigint, guard: { ens: { rpcUrls: string[] }; endpoints: string[] }): Promise<string | undefined> {
  const ens = ensClient(guard.ens.rpcUrls);
  for (const name of core ? [handName(chainId, core, handId), JUDGE_NAME] : [JUDGE_NAME]) {
    const record = await ens.getEnsText({ name, key: AGENT_RECORD.web }).catch(() => null);
    const base = record ? baseOf(record) : undefined;
    if (base && allowedEndpoint(base, guard.endpoints)) return base;
  }
  return undefined;
}

/** What `mod.ahand.eth` says of itself: the live demo Hand (`ahand.demo`) and the last start (`ahand.instance`). */
export interface JudgeRecords {
  /** `eip155:<chain>:<core>/<id>`, with the demo's published key R after `#r=` when it carries one. */
  demo?: { chainId: number; core: string; handId: bigint; r?: Hex };
  /** `K=…;N=…;boot=…;sig=…`: a hint of the last restart, never a proof. */
  instance?: { k: string; n: string; boot: number };
}

/** Reads `ahand.demo`: `eip155:84532:0x…/12`, optionally `#r=<64 hex>`. */
export function demoOf(text: string | null | undefined): JudgeRecords["demo"] {
  const match = /^eip155:([0-9]{1,12}):(0x[0-9a-fA-F]{40})\/([0-9]{1,78})(?:#r=(?:0x)?([0-9a-fA-F]{64}))?$/.exec((text ?? "").trim());
  if (!match) return undefined;
  return { chainId: Number(match[1]), core: match[2]!, handId: BigInt(match[3]!), ...(match[4] ? { r: `0x${match[4].toLowerCase()}` as Hex } : {}) };
}

/** Reads `ahand.instance`: `K=<address>;N=<0x hex>;boot=<block>;sig=<0x hex>`. */
export function instanceOf(text: string | null | undefined): JudgeRecords["instance"] {
  const match = /^K=(0x[0-9a-fA-F]{40});N=(0x[0-9a-fA-F]{64});boot=([0-9]{1,15});sig=0x[0-9a-fA-F]{130}$/.exec((text ?? "").trim());
  return match ? { k: match[1]!, n: match[2]!, boot: Number(match[3]) } : undefined;
}

export async function judgeRecords(guard: { ens: { rpcUrls: string[] } }): Promise<JudgeRecords> {
  const ens = ensClient(guard.ens.rpcUrls);
  const [demo, instance] = await Promise.all([
    ens.getEnsText({ name: JUDGE_NAME, key: JUDGE_RECORD.demo }).catch(() => null),
    ens.getEnsText({ name: JUDGE_NAME, key: JUDGE_RECORD.instance }).catch(() => null),
  ]);
  const out: JudgeRecords = {};
  const d = demoOf(demo);
  if (d) out.demo = d;
  const i = instanceOf(instance);
  if (i) out.instance = i;
  return out;
}
