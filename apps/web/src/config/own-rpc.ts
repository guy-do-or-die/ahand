import type { AppConfig } from "./schema";

/**
 * The network address a person typed for their own copy of the app. A copy is the build as people
 * keep it and run it without the site (apps/web/pack.ts): its page carries `<meta name="ahand-copy">`
 * and a policy that lets it connect to any https address, so only there is a typed address read.
 * On the site itself the policy names the build's own addresses and nothing typed could be reached.
 *
 * The address is one line in localStorage under the literal key "ahand-rpc": it is no secret, and
 * it must be read before the first client is made, which IndexedDB cannot do.
 */

export const COPY_META = "ahand-copy";

/** Whether this page is a kept copy, by the mark pack.ts wrote into its index.html. */
export function isCopy(doc: Pick<Document, "querySelector"> | undefined = typeof document === "undefined" ? undefined : document): boolean {
  return doc?.querySelector(`meta[name="${COPY_META}"]`) != null;
}

/** Why a typed address cannot be used, or undefined: https anywhere, plain http only on this machine. */
export function ownRpcProblem(text: string): "empty" | "bad" | undefined {
  const value = text.trim();
  if (value === "") return "empty";
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "bad";
  }
  if (url.username || url.password || url.hash) return "bad";
  if (url.protocol === "https:") return undefined;
  if (url.protocol === "http:" && (url.hostname === "127.0.0.1" || url.hostname === "localhost")) return undefined;
  return "bad";
}

/** The typed address this copy keeps, if it still reads as one. Never on the site itself. */
export function readOwnRpc(): string | undefined {
  if (!isCopy()) return undefined;
  try {
    const kept = localStorage.getItem("ahand-rpc");
    return kept !== null && ownRpcProblem(kept) === undefined ? kept.trim() : undefined;
  } catch {
    return undefined; // storage is closed to this page: the build's own addresses stand
  }
}

/** Keeps a typed address on this device, or forgets it. It takes effect on the next load of the page. */
export function keepOwnRpc(url: string | undefined): void {
  try {
    if (url === undefined) localStorage.removeItem("ahand-rpc");
    else localStorage.setItem("ahand-rpc", url.trim());
  } catch {
    // nothing is kept: the next load reads the build's own addresses
  }
}

/** The configuration with the typed address first and the build's own after it, as fallbacks. */
export function withOwnRpc(config: AppConfig, own: string | undefined): AppConfig {
  if (own === undefined) return config;
  const rest = config.chain.rpcUrls.filter((url) => url.replace(/\/+$/, "") !== own.replace(/\/+$/, ""));
  return { ...config, chain: { ...config.chain, rpcUrls: [own, ...rest] } };
}
