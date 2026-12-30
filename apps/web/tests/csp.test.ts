import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { cspFor, PRIVY_SOURCES, QUICK_AUTH } from "../../view/src/headers.ts";
import { appCsp, appHeaders, cspMetaTag, cspSourcesOf, PRIVY_CSP, QUICK_AUTH_CSP } from "../csp.ts";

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
    // Relays that keep only the first record are relays to connect to as well; none named changes nothing.
    expect(cspSourcesOf({ chain: { rpcUrls: sources.rpcUrls }, relays: sources.relays, firstRelays: ["wss://first.example"], keep: true }).relays).toEqual([...sources.relays, "wss://first.example"]);
    expect(cspSourcesOf({ chain: { rpcUrls: sources.rpcUrls }, relays: sources.relays, firstRelays: [], keep: true })).toEqual(keep);
    expect(cspSourcesOf({ chain: { rpcUrls: sources.rpcUrls }, relays: sources.relays, keep: "yes" })).toEqual(sources);
  });

  test("a site that tells by Web Push may register its own push worker: the same one directive, in the app and the view server, never in the copy people keep", () => {
    const push = { ...sources, push: true };
    expect(appCsp(push)).toBe(appCsp(sources).replace("worker-src 'none'", "worker-src 'self'"));
    expect(appCsp({ ...push, copy: true })).toContain("worker-src 'none'");
    expect(cspFor({ rpc: sources.rpcUrls[0]!, relays: [...sources.relays], push: true })).toBe(appCsp(push, "header"));
    expect(cspFor({ rpc: sources.rpcUrls[0]!, relays: [], push: true }, { anyRpc: true })).toContain("worker-src 'none'");
    expect(cspSourcesOf({ chain: { rpcUrls: sources.rpcUrls }, relays: sources.relays, notify: true })).toEqual(push);
    expect(cspSourcesOf({ chain: { rpcUrls: sources.rpcUrls }, relays: sources.relays, notify: false })).toEqual(sources);
  });

  test("an index of names is one more address to connect to, the same in the app and the view server", () => {
    const names = "https://names.example";
    expect(appCsp({ ...sources, names })).toBe(appCsp(sources).replace("ws://127.0.0.1:18557;", `ws://127.0.0.1:18557 ${names};`));
    expect(cspFor({ rpc: sources.rpcUrls[0]!, relays: [...sources.relays], names })).toBe(appCsp({ ...sources, names }, "header"));
    expect(cspSourcesOf({ chain: { rpcUrls: sources.rpcUrls }, relays: sources.relays, names: { resolver: names } })).toEqual({ ...sources, names });
  });

  test("a site that pays the gas of Hands with no reward lets its pages ask Farcaster's token server, the same in the app and the view server, never on exit.html", () => {
    const sponsor = { ...sources, sponsor: true };
    expect(QUICK_AUTH).toBe(QUICK_AUTH_CSP);
    expect(appCsp(sponsor)).toBe(appCsp(sources).replace("ws://127.0.0.1:18557;", `ws://127.0.0.1:18557 ${QUICK_AUTH_CSP};`));
    expect(cspMetaTag(sponsor)).toContain(QUICK_AUTH_CSP);
    expect(cspFor({ rpc: sources.rpcUrls[0]!, relays: [...sources.relays], sponsor: true })).toBe(appCsp(sponsor, "header"));
    expect(cspFor({ rpc: sources.rpcUrls[0]!, relays: [], sponsor: true }, { anyRpc: true })).not.toContain(QUICK_AUTH);
    expect(cspSourcesOf({ chain: { rpcUrls: sources.rpcUrls }, relays: sources.relays, sponsor: true })).toEqual(sponsor);
    // The site's own configuration pays, so the address the SDK fetches the token from is in its policy.
    const base = JSON.parse(readFileSync(resolve(import.meta.dirname, "../src/config/base.json"), "utf8"));
    expect(base.sponsor).toBe(true);
    expect(appCsp(cspSourcesOf(base))).toContain(` ${QUICK_AUTH_CSP}`);
  });

  test("the header form is the app's policy, word for word", () => {
    expect(appCsp(sources)).toBe(
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; " +
        "connect-src 'self' http://127.0.0.1:18555 ws://127.0.0.1:18557; worker-src 'none'; object-src 'none'; " +
        "base-uri 'none'; form-action 'none'; frame-ancestors https://farcaster.xyz",
    );
  });

  test("the view server sends exactly the header the app's meta tag repeats", () => {
    const view = cspFor({ rpc: sources.rpcUrls[0]!, relays: [...sources.relays] });
    expect(view).toBe(appCsp(sources, "header"));
    expect(appCsp(sources, "meta")).toBe(view.replace("; frame-ancestors https://farcaster.xyz", ""));
  });

  test("with Privy, the app and the view server add the same: Privy's frame, API and RPC, WalletConnect's verify frame, relay and wallet list, nothing else", () => {
    expect(PRIVY_SOURCES).toEqual(PRIVY_CSP);
    const privy = { ...sources, privy: true };
    expect(appCsp(privy)).toBe(
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://explorer-api.walletconnect.com; font-src 'self'; " +
        "connect-src 'self' http://127.0.0.1:18555 ws://127.0.0.1:18557 https://auth.privy.io https://*.rpc.privy.systems wss://relay.walletconnect.com wss://relay.walletconnect.org wss://www.walletlink.org https://explorer-api.walletconnect.com; " +
        "frame-src https://auth.privy.io https://verify.walletconnect.com https://verify.walletconnect.org; child-src https://auth.privy.io https://verify.walletconnect.com https://verify.walletconnect.org; " +
        "worker-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors https://farcaster.xyz",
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

  test("the nodes of the open lists are more addresses to connect to, once each, the same in the app and the view server", () => {
    const lists = ["https://node.example", "https://other.example"];
    expect(appCsp({ ...sources, lists: [...lists, lists[0]!] })).toBe(appCsp(sources).replace("ws://127.0.0.1:18557;", `ws://127.0.0.1:18557 ${lists.join(" ")};`));
    expect(cspFor({ rpc: sources.rpcUrls[0]!, relays: [...sources.relays], lists })).toBe(appCsp({ ...sources, lists }, "header"));
    expect(cspSourcesOf({ chain: { rpcUrls: sources.rpcUrls }, relays: sources.relays, lists: lists.map((node) => ({ kind: "bitsocial", node, community: "12D3KooW" })) })).toEqual({ ...sources, lists });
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
    expect(headers["Content-Security-Policy"]).toContain("frame-ancestors https://farcaster.xyz");
  });

  test("both HTML entries of the main build carry the referrer tag the CSP meta is placed after", () => {
    for (const page of ["index.html", "gallery.html"]) {
      expect(readFileSync(resolve(import.meta.dirname, "..", page), "utf8")).toContain('<meta name="referrer" content="no-referrer" />');
    }
  });
});
