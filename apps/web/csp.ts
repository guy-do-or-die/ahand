/**
 * The Content Security Policy of the built app, written from the app's own
 * configuration so the build can carry it as a `<meta>` tag for hosts that send no headers.
 * The view server (apps/view/src/headers.ts) and the stand's static server send the same policy as a header;
 * `tests/csp.test.ts` and the view server's own test hold the three together.
 *
 *   default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:;
 *   font-src 'self'; connect-src 'self' <rpc urls> <relay urls>; worker-src 'none';
 *   object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'
 *
 * The copy people keep (one file, pack.ts) carries the same policy with `COPY_CONNECT` added to
 * connect-src. pack.ts `copyCsp` then names its one inline script by sha256 and lets it load the
 * fonts it carries inside itself.
 *
 * A configuration with `keep` (the site keeps itself in the browser, keep/worker.ts) says
 * `worker-src 'self'`: the page may register this site's own /sw.js and no other worker.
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
 *
 * A configuration with `guard` (guarded Hands, Hands with a mod) adds what a helper's check reaches
 * (`guardSourcesOf`): the RPCs the mod's ENS name resolves on when the build reads that name,
 * Ethereum mainnet's when it names them, where the mod answers (a Phala Cloud gateway,
 * `https://*.dstack-….phala.network`) and where its quote's collateral comes from (Phala's PCCS,
 * Intel's PCS when that fails). Never Phala's
 * model gateway (ACI): the mod calls it, the page never does, and no source here covers its host
 * (`ACI_HOSTS`, tests/csp.test.ts).
 */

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

export interface CspSources {
  rpcUrls: readonly string[];
  relays: readonly string[];
  /** The configuration has `privy`: logging in through Privy. */
  privy?: boolean;
  /** The configuration has `keep`: the page registers the site's own worker, /sw.js. */
  keep?: boolean;
  /**
   * The page is the copy people keep and run without the site (pack.ts): it reads the network at
   * an address its reader types, so it may connect to any https address and to this machine.
   * Scripts still come from the copy alone.
   */
  copy?: boolean;
  /** The configuration's `gas.bundler`: user operations go there when gas is paid in USDC. */
  bundler?: string;
  /** The configuration's `guard`, as connect-src sources (`guardSourcesOf`). */
  guard?: readonly string[];
}

/**
 * The hosts of Phala's model gateway (ACI) that its docs have named: today's, and two older ones.
 * The page must reach none of them: only the mod calls the model, with a key the page never
 * holds. tests/csp.test.ts checks every source of the public configuration against them.
 */
export const ACI_HOSTS = ["inference.phala.com", "inference-api.phala.network", "api.redpill.ai", "api.red-pill.ai"] as const;

/**
 * The sources a configuration's `guard` adds to connect-src: its ENS and mainnet RPCs' origins, the
 * mod's endpoints as written, and each collateral service's origin. A guard without `ens` (the build fixes the
 * mod's records, `pinned`) names no ENS RPC, and its pinned endpoint adds nothing: the loader holds
 * it to `endpoints`.
 */
export function guardSourcesOf(guard: { ens?: { rpcUrls: readonly string[] } | null; mainnet?: { rpcUrls: readonly string[] } | null; endpoints: readonly string[]; pccs: readonly string[] }): string[] {
  return [...new Set([...(guard.ens?.rpcUrls ?? []).map(originOf), ...(guard.mainnet?.rpcUrls ?? []).map(originOf), ...guard.endpoints, ...guard.pccs.map(originOf)])];
}

/** What a copy may connect to beyond the build's own addresses: any RPC over https, or one on this machine. */
export const COPY_CONNECT = ["https:", "http://127.0.0.1:*", "http://localhost:*"] as const;

/** The sources a parsed configuration names: its RPC and relay addresses, Privy when it has `privy`, its own worker when it has `keep`, its bundler when it has `gas`, the guarded Hands' sources when it has `guard`. */
export function cspSourcesOf(parsed: unknown): CspSources {
  const config = (parsed ?? {}) as { chain?: { rpcUrls?: unknown }; relays?: unknown; privy?: unknown; keep?: unknown; gas?: { bundler?: unknown } | null; guard?: unknown };
  const list = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);
  const privy = typeof config.privy === "object" && config.privy !== null;
  const bundler = typeof config.gas?.bundler === "string" ? config.gas.bundler : undefined;
  const guard = typeof config.guard === "object" && config.guard !== null ? guardSourcesOf(config.guard as Parameters<typeof guardSourcesOf>[0]) : undefined;
  return { rpcUrls: list(config.chain?.rpcUrls), relays: list(config.relays), ...(privy ? { privy: true } : {}), ...(config.keep === true ? { keep: true } : {}), ...(bundler ? { bundler } : {}), ...(guard ? { guard } : {}) };
}

/** A CSP source for a URL: its origin (scheme, host, port). */
function originOf(url: string): string {
  return new URL(url).origin;
}

export function appCsp(sources: CspSources, delivery: "header" | "meta" = "header"): string {
  const connect = [
    ...new Set(["'self'", ...sources.rpcUrls.map(originOf), ...sources.relays.map(originOf), ...(sources.bundler ? [originOf(sources.bundler)] : []), ...(sources.guard ?? []), ...(sources.privy ? PRIVY_CSP.connect : []), ...(sources.copy ? COPY_CONNECT : [])]),
  ];
  const directives = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    `img-src ${["'self'", "data:", ...(sources.privy ? PRIVY_CSP.img : [])].join(" ")}`,
    "font-src 'self'",
    `connect-src ${connect.join(" ")}`,
    ...(sources.privy ? [`frame-src ${PRIVY_CSP.frame.join(" ")}`, `child-src ${PRIVY_CSP.frame.join(" ")}`] : []),
    `worker-src ${sources.keep ? "'self'" : "'none'"}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ];
  if (delivery === "header") directives.push("frame-ancestors 'none'");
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
