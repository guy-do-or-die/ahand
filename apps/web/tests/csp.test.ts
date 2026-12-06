import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { configFromEnv } from "../../view/src/config.ts";
import { cspFor, PRIVY_SOURCES } from "../../view/src/headers.ts";
import { ACI_HOSTS, appCsp, appHeaders, cspMetaTag, cspSourcesOf, guardSourcesOf, PRIVY_CSP } from "../csp.ts";
import { viewEnvOf } from "../deploy.ts";

const sources = { rpcUrls: ["http://127.0.0.1:18555/"], relays: ["ws://127.0.0.1:18557"] };

describe("the app's CSP", () => {
  test("a site that keeps itself in the browser may register its own worker and no other: the one directive that changes", () => {
    const keep = { ...sources, keep: true };
    expect(appCsp(keep)).toBe(appCsp(sources).replace("worker-src 'none'", "worker-src 'self'"));
    expect(appCsp({ ...sources, keep: false })).toBe(appCsp(sources));
    expect(cspMetaTag(keep)).toContain("worker-src 'self'");
    // The view server says the same in its header, and never on a page that takes any RPC (exit.html).
    expect(cspFor({ rpc: sources.rpcUrls[0]!, relays: [...sources.relays], keep: true })).toBe(appCsp(keep, "header"));
    expect(cspFor({ rpc: sources.rpcUrls[0]!, relays: [], keep: true }, { anyRpc: true })).toContain("worker-src 'none'");
    expect(cspSourcesOf({ chain: { rpcUrls: sources.rpcUrls }, relays: sources.relays, keep: true })).toEqual(keep);
    expect(cspSourcesOf({ chain: { rpcUrls: sources.rpcUrls }, relays: sources.relays, keep: "yes" })).toEqual(sources);
  });

  test("the header form is the app's policy, word for word", () => {
    expect(appCsp(sources)).toBe(
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; " +
        "connect-src 'self' http://127.0.0.1:18555 ws://127.0.0.1:18557; worker-src 'none'; object-src 'none'; " +
        "base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    );
  });

  test("the view server sends exactly the header the app's meta tag repeats", () => {
    const view = cspFor({ rpc: sources.rpcUrls[0]!, relays: [...sources.relays] });
    expect(view).toBe(appCsp(sources, "header"));
    expect(appCsp(sources, "meta")).toBe(view.replace("; frame-ancestors 'none'", ""));
  });

  test("with Privy, the app and the view server add the same: Privy's frame, API and RPC, WalletConnect's verify frame, relay and wallet list, nothing else", () => {
    expect(PRIVY_SOURCES).toEqual(PRIVY_CSP);
    const privy = { ...sources, privy: true };
    expect(appCsp(privy)).toBe(
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://explorer-api.walletconnect.com; font-src 'self'; " +
        "connect-src 'self' http://127.0.0.1:18555 ws://127.0.0.1:18557 https://auth.privy.io https://*.rpc.privy.systems wss://relay.walletconnect.com wss://relay.walletconnect.org wss://www.walletlink.org https://explorer-api.walletconnect.com; " +
        "frame-src https://auth.privy.io https://verify.walletconnect.com https://verify.walletconnect.org; child-src https://auth.privy.io https://verify.walletconnect.com https://verify.walletconnect.org; " +
        "worker-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    );
    expect(cspFor({ rpc: sources.rpcUrls[0]!, relays: [...sources.relays], privy: true })).toBe(appCsp(privy, "header"));
    // A page with inline code (exit.html) never gets Privy, even when the app has it.
    const exit = cspFor({ rpc: sources.rpcUrls[0]!, relays: [], privy: true }, { anyRpc: true });
    expect(exit).not.toContain("privy");
    expect(exit).not.toContain("walletconnect");
    expect(appCsp({ ...sources, privy: false })).toBe(appCsp(sources));
    // Nothing Privy's page lists for parts this app leaves out: Coinbase's relay, Cloudflare, Telegram.
    expect(appCsp(privy)).not.toMatch(/cloudflare|telegram|blob:/);
    expect(appCsp(privy)).toContain("script-src 'self';");
  });

  test("the meta form leaves out frame-ancestors, which only works as a header", () => {
    expect(appCsp(sources, "meta")).not.toContain("frame-ancestors");
    expect(cspMetaTag(sources)).toStartWith('<meta http-equiv="Content-Security-Policy" content="default-src');
  });

  test("connect-src names origins only, once each", () => {
    const csp = appCsp({ rpcUrls: ["https://rpc.example/v1/path?q=1", "https://rpc.example/other"], relays: [] });
    expect(csp).toContain("connect-src 'self' https://rpc.example;");
  });

  test("vite preview sends the CSP, Referrer-Policy no-referrer, nosniff, COOP and Permissions-Policy, as the view server does", () => {
    const headers = appHeaders(sources);
    expect(headers["Referrer-Policy"]).toBe("no-referrer");
    expect(headers["X-Content-Type-Options"]).toBe("nosniff");
    expect(headers["Cross-Origin-Opener-Policy"]).toBe("same-origin");
    expect(headers["Permissions-Policy"]).toBe("camera=(), microphone=(), geolocation=()");
    expect(headers["Content-Security-Policy"]).toContain("frame-ancestors 'none'");
  });

  test("both HTML entries of the main build carry the referrer tag the CSP meta is placed after", () => {
    for (const page of ["index.html", "gallery.html"]) {
      expect(readFileSync(resolve(import.meta.dirname, "..", page), "utf8")).toContain('<meta name="referrer" content="no-referrer" />');
    }
  });
});

/** Whether a CSP host-source (`https://*.example.com`, `https://a.example.com:8443`) lets a page reach `url`, as CSP Level 3 matches them. */
function sourceAllows(source: string, url: string): boolean {
  if (source === "https:") return url.startsWith("https:");
  const at = new URL(url);
  const match = /^(https?|wss?):\/\/(\*\.)?([^/:]+)(?::([0-9]+))?$/.exec(source);
  if (!match) return false;
  const [, scheme, wild, host, port] = match;
  if (`${scheme}:` !== at.protocol) return false;
  if ((port ?? "") !== at.port) return false;
  return wild ? at.hostname.endsWith(`.${host}`) : at.hostname === host;
}

describe("guarded Hands in the CSP", () => {
  const read = (name: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, `../src/config/${name}`), "utf8"));
  const base = read("base-sepolia.json");
  /** A guard that reads the mod's name: ethereum-sepolia.json's, put on the public configuration, which has none. */
  const guard = read("ethereum-sepolia.json").guard;
  const config = { ...base, guard };
  const gateway = (guard.endpoints[0] as string).replace("https://*.", "");
  /** The same guard with the mod's records fixed by the build instead: a CVM behind the first gateway. Test values, no real mod's. */
  const { ens: _ens, ...unnamed } = guard;
  const pinned = { ...unnamed, pinned: { factory: "0x6f00000000000000000000000000000000000001", endpoint: `https://0123456789abcdef0123456789abcdef01234567-8090.${gateway}`, jId: "0x1d00000000000000000000000000000000000001" } };
  const fixed = { ...base, guard: pinned };
  const connectOf = (csp: string) => csp.split("; ").find((d) => d.startsWith("connect-src "))!.split(" ").slice(1);

  test("the public configuration pins its mod: its pages name the mod's gateway, Phala's PCCS and the mainnet RPC, and no Sepolia RPC for names", () => {
    expect(base.guard.ens).toBeUndefined();
    for (const delivery of ["header", "meta"] as const) {
      const connect = connectOf(appCsp(cspSourcesOf(base), delivery));
      expect(connect).toContain("https://*.dstack-pha1-prod5.phala.network");
      expect(connect).toContain("https://pccs.phala.network");
      expect(connect).toContain("https://api.trustedservices.intel.com");
      expect(connect).toContain("https://ethereum-rpc.publicnode.com");
      expect(connect.join(" ")).not.toMatch(/ethereum-sepolia|tenderly/);
    }
    expect(viewEnvOf(base).VIEW_GUARD).toBeDefined();
    expect(cspFor(configFromEnv({ ...viewEnvOf(base), VIEW_DIST: "/nowhere" }))).toBe(appCsp(cspSourcesOf(base), "header"));
  });

  test("a guard that reads the mod's name adds its two Sepolia RPCs, the mainnet RPC, the mod's Phala gateways and Phala's PCCS, by origin", () => {
    expect(guardSourcesOf(config.guard)).toEqual([
      "https://ethereum-sepolia-rpc.publicnode.com",
      "https://sepolia.gateway.tenderly.co",
      "https://ethereum-rpc.publicnode.com",
      ...config.guard.endpoints,
      "https://pccs.phala.network",
      "https://api.trustedservices.intel.com",
    ]);
    const connect = connectOf(appCsp(cspSourcesOf(config)));
    for (const source of guardSourcesOf(config.guard)) expect(connect).toContain(source);
    // A CVM behind a listed gateway is reached; a gateway's wildcard covers its CVMs only.
    expect(connect.some((source) => sourceAllows(source, `https://0123456789abcdef0123456789abcdef01234567-8090.${gateway}/v1/info`))).toBe(true);
    expect(connect.some((source) => sourceAllows(source, "https://trust.phala.network/"))).toBe(false);
    // Without guard nothing of it is there.
    expect(appCsp(cspSourcesOf({ ...config, guard: undefined }))).not.toMatch(/phala|publicnode|tenderly/);
  });

  test("a guard whose records the build fixes (pinned, no ens) names no Sepolia RPC, and nothing for the pinned endpoint beyond its gateway", () => {
    expect(guardSourcesOf(pinned)).toEqual(["https://ethereum-rpc.publicnode.com", ...pinned.endpoints, "https://pccs.phala.network", "https://api.trustedservices.intel.com"]);
    const connect = connectOf(appCsp(cspSourcesOf(fixed)));
    for (const source of guardSourcesOf(pinned)) expect(connect).toContain(source);
    for (const rpc of guard.ens.rpcUrls as string[]) expect(connect.some((source) => sourceAllows(source, rpc))).toBe(false);
    // The pinned endpoint is one `endpoints` allows (the loader's rule), so the gateway's source already reaches it.
    expect(connect).not.toContain(pinned.pinned.endpoint);
    expect(connect.some((source) => sourceAllows(source, `${pinned.pinned.endpoint}/v1/info`))).toBe(true);
    // Exactly the named guard's policy without its two Sepolia RPCs.
    expect(connect).toEqual(connectOf(appCsp(cspSourcesOf(config))).filter((source) => !(guard.ens.rpcUrls as string[]).includes(source)));
    // The mainnet RPC is the rule's that names a person by an ENS name: without it only the mod and the PCCS are left.
    expect(guardSourcesOf({ ...pinned, mainnet: undefined })).toEqual([...pinned.endpoints, "https://pccs.phala.network", "https://api.trustedservices.intel.com"]);
  });

  test("never Phala's model gateway (ACI): no source of any page lets it be reached from the browser", () => {
    const pages = [config, fixed].flatMap((site) => [appCsp(cspSourcesOf(site), "header"), appCsp(cspSourcesOf(site), "meta")]);
    for (const csp of pages) {
      for (const host of ACI_HOSTS) {
        expect(connectOf(csp).filter((source) => sourceAllows(source, `https://${host}/v1/chat/completions`))).toEqual([]);
      }
    }
  });

  test("the view server, given VIEW_GUARD as deploy.ts writes it, sends the same policy as the app's own", () => {
    for (const site of [config, fixed]) {
      const env: Record<string, string> = { ...viewEnvOf(site), VIEW_DIST: "/nowhere" };
      expect(env.VIEW_GUARD).toBe(guardSourcesOf(site.guard).join(","));
      const view = configFromEnv(env);
      expect(cspFor(view)).toBe(appCsp(cspSourcesOf(site), "header"));
      expect(() => configFromEnv({ ...env, VIEW_GUARD: "https://*.phala.network/x" })).toThrow(/VIEW_GUARD/);
      expect(() => configFromEnv({ ...env, VIEW_GUARD: "http://mod.example" })).toThrow(/VIEW_GUARD/);
    }
  });
});
