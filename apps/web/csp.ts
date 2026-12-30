/**
 * The Content Security Policy of the built app, written from the app's own
 * configuration so the build can carry it as a `<meta>` tag for hosts that send no headers.
 * The view server (apps/view/src/headers.ts) and the stand's static server send the same policy as a header;
 * `tests/csp.test.ts` and the view server's own test hold the three together.
 *
 *   default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:;
 *   font-src 'self'; connect-src 'self' <rpc urls> <relay urls>; worker-src 'none';
 *   object-src 'none'; base-uri 'none'; form-action 'none';
 *   frame-ancestors https://farcaster.xyz
 *
 * `frame-ancestors` lets Farcaster's web client, and nobody else, open the app in its frame: aHand
 * as a Farcaster mini app (src/miniapp.ts). exit.html and the copy people keep say 'none'.
 *
 * The copy people keep (one file, pack.ts) carries the same policy with `COPY_CONNECT` added to
 * connect-src. pack.ts `copyCsp` then names its one inline script by sha256 and lets it load the
 * fonts it carries inside itself.
 *
 * A configuration with `keep` (the site keeps itself in the browser, keep/worker.ts) says
 * `worker-src 'self'`: the page may register this site's own /sw.js and no other worker. One with
 * `notify` says the same: the page may register the site's own push worker, /push/site/sw.js.
 *
 * In a `<meta>` tag `frame-ancestors` is left out: browsers ignore it there and Chromium reports
 * the ignored directive as a console error. It only works as a header, which the view server sends.
 *
 * A configuration with `privy` (logging in through Privy, wallet/privy.ts) adds Privy's sources and
 * nothing else (`PRIVY_CSP`): its login and wallet frame and WalletConnect's verify frame in
 * frame-src and child-src, Privy's API, the RPC its wallets send through and WalletConnect's relay
 * and wallet list in connect-src, and the wallet list's icons in img-src. No script from anywhere
 * but this site: Privy's code is bundled with the app, and its wallet keys live inside its own
 * frame on auth.privy.io.
 */
import { createHash } from "node:crypto";

/**
 * What logging in through Privy needs beyond the app's own policy, as Privy's "Content Security
 * Policy" page lists it (https://docs.privy.io/security/implementation-guide/content-security-policy,
 * read 2026-11-21), for the ways in this app offers: email, social accounts, a passkey, Farcaster
 * and crypto wallets with WalletConnect: all of the page's "required domains", Coinbase's relay
 * (wss://www.walletlink.org) among them, as Privy's SDK may reach a Coinbase wallet through it.
 * Left out: Cloudflare's script and frame (Privy's bot protection stays off), Telegram, the funding
 * kit and Solana. `img` is the WalletConnect list's own icons, which Privy shows from
 * explorer-api.walletconnect.com.
 * apps/view/src/headers.ts PRIVY_SOURCES holds the same; tests/csp.test.ts holds the two together.
 */
export const PRIVY_CSP = {
  frame: ["https://auth.privy.io", "https://verify.walletconnect.com", "https://verify.walletconnect.org"],
  connect: ["https://auth.privy.io", "https://*.rpc.privy.systems", "wss://relay.walletconnect.com", "wss://relay.walletconnect.org", "wss://www.walletlink.org", "https://explorer-api.walletconnect.com"],
  img: ["https://explorer-api.walletconnect.com"],
} as const;

/**
 * Farcaster's Quick Auth server. Inside its phone app the page asks the client for a token
 * (src/wallet/topup.ts), and the mini app SDK fetches it from here, in the page itself.
 * apps/view/src/headers.ts QUICK_AUTH holds the same.
 */
export const QUICK_AUTH_CSP = "https://auth.farcaster.xyz";

export interface CspSources {
  rpcUrls: readonly string[];
  relays: readonly string[];
  /** The configuration has `privy`: logging in through Privy. */
  privy?: boolean;
  /** The configuration has `sponsor`: inside a Farcaster phone app the page fetches a token of Farcaster's for aHand's own server. */
  sponsor?: boolean;
  /** The configuration has `keep`: the page registers the site's own worker, /sw.js. */
  keep?: boolean;
  /** The configuration has `notify`: the page may register the site's own push worker (src/push-worker.ts). */
  push?: boolean;
  /**
   * The page is the copy people keep and run without the site (pack.ts): it reads the network at
   * an address its reader types, so it may connect to any https address and to this machine.
   * Scripts still come from the copy alone.
   */
  copy?: boolean;
  /** The configuration's `gas.bundler`: user operations go there when gas is paid in USDC. */
  bundler?: string;
  /** The configuration's `names.resolver`: the index asked for the names of accounts on a route. */
  names?: string;
  /** The nodes of the configuration's `lists`: the open lists a public Hand is offered to (src/lists.ts). */
  lists?: readonly string[];
}

/** Who may show the app's pages in a frame: Farcaster's web client, which runs a mini app in one (src/miniapp.ts). Not its subdomains: a page here takes whoever frames it for the client. */
export const FRAME_ANCESTORS = ["https://farcaster.xyz"] as const;

/** What a copy may connect to beyond the build's own addresses: any RPC over https, or one on this machine. */
export const COPY_CONNECT = ["https:", "http://127.0.0.1:*", "http://localhost:*"] as const;

/** The sources a parsed configuration names: its RPC and relay addresses, Privy when it has `privy`, Farcaster's token server when it has `sponsor`, its own worker when it has `keep`, its bundler when it has `gas`, its index of names when it has `names`, the nodes of its open lists when it has `lists`. */
export function cspSourcesOf(parsed: unknown): CspSources {
  const config = (parsed ?? {}) as { chain?: { rpcUrls?: unknown }; relays?: unknown; firstRelays?: unknown; privy?: unknown; sponsor?: unknown; keep?: unknown; notify?: unknown; gas?: { bundler?: unknown } | null; names?: { resolver?: unknown } | null; lists?: unknown };
  const list = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);
  const privy = typeof config.privy === "object" && config.privy !== null;
  const bundler = typeof config.gas?.bundler === "string" ? config.gas.bundler : undefined;
  const names = typeof config.names?.resolver === "string" ? config.names.resolver : undefined;
  const lists = list((Array.isArray(config.lists) ? config.lists : []).map((entry: { node?: unknown } | null) => entry?.node));
  return { rpcUrls: list(config.chain?.rpcUrls), relays: [...new Set([...list(config.relays), ...list(config.firstRelays)])], ...(privy ? { privy: true } : {}), ...(config.sponsor === true ? { sponsor: true } : {}), ...(config.keep === true ? { keep: true } : {}), ...(config.notify === true ? { push: true } : {}), ...(bundler ? { bundler } : {}), ...(names ? { names } : {}), ...(lists.length > 0 ? { lists } : {}) };
}

/** A CSP source for a URL: its origin (scheme, host, port). */
function originOf(url: string): string {
  return new URL(url).origin;
}

export function appCsp(sources: CspSources, delivery: "header" | "meta" = "header"): string {
  const connect = [
    ...new Set(["'self'", ...sources.rpcUrls.map(originOf), ...sources.relays.map(originOf), ...(sources.bundler ? [originOf(sources.bundler)] : []), ...(sources.names ? [originOf(sources.names)] : []), ...(sources.lists ?? []).map(originOf), ...(sources.sponsor ? [QUICK_AUTH_CSP] : []), ...(sources.privy ? PRIVY_CSP.connect : []), ...(sources.copy ? COPY_CONNECT : [])]),
  ];
  const directives = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    `img-src ${["'self'", "data:", ...(sources.privy ? PRIVY_CSP.img : [])].join(" ")}`,
    "font-src 'self'",
    `connect-src ${connect.join(" ")}`,
    ...(sources.privy ? [`frame-src ${PRIVY_CSP.frame.join(" ")}`, `child-src ${PRIVY_CSP.frame.join(" ")}`] : []),
    `worker-src ${sources.keep || (sources.push && !sources.copy) ? "'self'" : "'none'"}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ];
  if (delivery === "header") directives.push(`frame-ancestors ${sources.copy ? "'none'" : FRAME_ANCESTORS.join(" ")}`);
  return directives.join("; ");
}

/** The `<meta>` tag, with the policy escaped for an HTML attribute. */
export function cspMetaTag(sources: CspSources): string {
  const value = appCsp(sources, "meta").replaceAll("&", "&amp;").replaceAll('"', "&quot;");
  return `<meta http-equiv="Content-Security-Policy" content="${value}" />`;
}

/**
 * The headers `vite preview` sends, the same as the view server's base headers (apps/view/src/headers.ts):
 * the CSP, no-referrer, nosniff, COOP same-origin (an opener keeps no handle on our tab) and a
 * Permissions-Policy that turns off what the app never uses. HSTS is the view server's alone: it depends on
 * the site being https.
 */
export function appHeaders(sources: CspSources): Record<string, string> {
  return {
    "Content-Security-Policy": appCsp(sources, "header"),
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  };
}

/** The sha256 sources of the inline scripts of an HTML file, as CSP writes them (the view server and static.ts compute the same). */
export function inlineScriptHashes(html: string): string[] {
  const hashes: string[] = [];
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (/\bsrc\s*=/i.test(match[1]!)) continue;
    const body = match[2]!;
    if (body === "") continue;
    hashes.push(`'sha256-${createHash("sha256").update(body, "utf8").digest("base64")}'`);
  }
  return hashes;
}

/**
 * exit.html's CSP, as the view server's `cspFor(…, { inline, anyRpc: true })` writes it: the app's policy with
 * its inline script named by hash, any https RPC or this machine, and the fonts it carries as data:.
 * Never Privy's sources: exit.html carries no sign-in, only the reader's own wallet. No frame may show it.
 */
export function exitCsp(sources: CspSources, exitHtml: string): string {
  const inline = inlineScriptHashes(exitHtml);
  return appCsp({ rpcUrls: sources.rpcUrls, relays: sources.relays, ...(sources.bundler ? { bundler: sources.bundler } : {}), ...(sources.names ? { names: sources.names } : {}), ...(sources.lists ? { lists: sources.lists } : {}) }, "header")
    .replace("script-src 'self'", ["script-src 'self'", ...inline].join(" "))
    .replace("font-src 'self'", "font-src 'self' data:")
    .replace(/frame-ancestors [^;]*/, "frame-ancestors 'none'")
    .replace(/connect-src ([^;]*)/, (_all, list: string) => `connect-src ${[...new Set([...list.split(" "), "https:", "http://127.0.0.1:*", "http://localhost:*"])].join(" ")}`);
}
