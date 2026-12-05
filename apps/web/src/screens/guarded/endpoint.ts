import { AGENT_RECORD, JUDGE_NAME, handName } from "@ahand/sdk";
import { createPublicClient, fallback, http, type PublicClient } from "viem";
import { sepolia } from "viem/chains";

/**
 * Where the page asks the verifier: the `agent-endpoint[web]` record (ENSIP-26) of the Hand's own
 * name, `h<chain>-<id>.judge.ahand.eth`, which names the Hand's status path; before that name
 * exists, the same record of `judge.ahand.eth`. An address outside the configuration's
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
function ensClient(rpcUrls: readonly string[]): PublicClient {
  client ??= createPublicClient({ chain: sepolia, transport: fallback(rpcUrls.map((url) => http(url, { timeout: 8_000 }))) }) as PublicClient;
  return client;
}

/** The verifier's base for a Hand from ENS, or undefined when no name says one within `endpoints`. */
export async function endpointFromEns(chainId: number, handId: bigint, guard: { ens: { rpcUrls: string[] }; endpoints: string[] }): Promise<string | undefined> {
  const ens = ensClient(guard.ens.rpcUrls);
  for (const name of [handName(chainId, handId), JUDGE_NAME]) {
    const record = await ens.getEnsText({ name, key: AGENT_RECORD.web }).catch(() => null);
    const base = record ? baseOf(record) : undefined;
    if (base && allowedEndpoint(base, guard.endpoints)) return base;
  }
  return undefined;
}
