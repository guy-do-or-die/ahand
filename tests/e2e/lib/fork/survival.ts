/**
 * The survival drill's network (tests/e2e/fork/survival.ts): what a browser of someone with only
 * the exit file can still reach once aHand's own servers are gone.
 *
 * Cut off, by name, before any request: the build's site and every name under it, any *.vercel.app,
 * the build's own RPC, its relays, its helper's origin. Chromium resolves none of them
 * (`--host-resolver-rules`), so nothing of the page or of a worker can reach them.
 *
 * Reached: the page's own file, and one public RPC of another provider (`alias`) that the person
 * types. On a fork that name is answered by the local anvil, so the page talks to the fork under a
 * real public RPC's name; on the live network the request goes out as it is.
 *
 * Everything else is refused too and listed, ours or not: the drill shows what the exit asked for,
 * and the list is where a hidden dependency shows.
 */
import type { BrowserContext } from "@playwright/test";

export interface Config {
  site: string;
  chain: { rpcUrls: string[] };
  relays?: string[];
  handy?: { origin: string };
}

export interface Asked {
  url: string;
  /** One of aHand's own: the site, a Vercel address, the build's RPC, a relay. */
  ours: boolean;
}

/** The host names that are aHand's own in a build's configuration, plus every *.vercel.app. */
export function oursOf(config: Config): string[] {
  const site = new URL(config.site).hostname;
  const hosts = new Set<string>([site, `*.${site}`, "*.vercel.app"]);
  for (const url of config.chain.rpcUrls) hosts.add(new URL(url).hostname);
  for (const url of config.relays ?? []) hosts.add(new URL(url).hostname);
  if (config.handy) hosts.add(new URL(config.handy.origin).hostname);
  return [...hosts];
}

/** Chromium's rule that resolves none of `hosts`. */
export function resolverRules(hosts: readonly string[]): string {
  return hosts.map((host) => `MAP ${host} ~NOTFOUND`).join(", ");
}

function matches(host: string, pattern: string): boolean {
  return pattern.startsWith("*.") ? host.endsWith(pattern.slice(1)) : host === pattern;
}

/**
 * Refuses every request of `context` but the page's own file and `alias`, and lists them. With
 * `forkRpc`, a request to `alias` is answered by that RPC; without it, it goes out.
 */
export async function cutOff(context: BrowserContext, ours: readonly string[], alias: string, forkRpc?: string): Promise<Asked[]> {
  const asked: Asked[] = [];
  const aliasOrigin = new URL(alias).origin;
  const isOurs = (url: string) => {
    try {
      return ours.some((pattern) => matches(new URL(url).hostname, pattern));
    } catch {
      return false;
    }
  };
  await context.route(
    () => true,
    async (route) => {
      const request = route.request();
      const url = request.url();
      if (url.startsWith("file:") || url.startsWith("data:") || url.startsWith("blob:")) return route.continue();
      if (new URL(url).origin === aliasOrigin) {
        if (!forkRpc) return route.continue();
        if (request.method() === "OPTIONS") {
          return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-methods": "POST, OPTIONS", "access-control-allow-headers": "content-type" } });
        }
        const answer = await fetch(forkRpc, { method: "POST", headers: { "content-type": "application/json" }, body: request.postData() ?? "" });
        return route.fulfill({ status: answer.status, headers: { "content-type": "application/json", "access-control-allow-origin": "*" }, body: await answer.text() });
      }
      asked.push({ url, ours: isOurs(url) });
      return route.abort("blockedbyclient");
    },
  );
  await context.routeWebSocket(
    () => true,
    (socket) => {
      asked.push({ url: socket.url(), ours: isOurs(socket.url()) });
      socket.close({ code: 1011, reason: "cut off by the survival drill" });
    },
  );
  return asked;
}
