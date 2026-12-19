import { readFileSync, rmSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";

import { defaultClientConditions, type Plugin } from "vite";

import { appHeaders, cspMetaTag, cspSourcesOf, type CspSources } from "./csp.ts";
import { localChainProblem } from "./src/config/local.ts";
import { HANDY_CALLS, handyPath } from "./src/config/schema.ts";
import { withSiteCard } from "../view/src/tags.ts";

/**
 * What both Vite builds share:
 * - AHAND_CONFIG: the app's configuration file, exposed as `virtual:ahand-config`
 *   (default: src/config/config.example.json);
 * - AHAND_OUT_DIR: both builds' output folder (default: dist);
 * - AHAND_VITE_CACHE: Vite's dependency cache (default: node_modules/.vite);
 * - the workspace packages (@ahand/sdk, abi, deliver) read from their TypeScript sources by alias.
 *   Not by the `source` export condition: that condition applies to every package, and
 *   nostr-tools 2.26.1 declares `source` entries (./utils.ts, ./nip44.ts, …) its published
 *   package does not ship, so @ahand/deliver could not load in dev or in the build.
 */

const here = import.meta.dirname;

function fromRoot(path: string): string {
  return isAbsolute(path) ? path : resolve(here, path);
}

export const configFile = fromRoot(process.env.AHAND_CONFIG || "src/config/config.example.json");
export const outDir = fromRoot(process.env.AHAND_OUT_DIR || "dist");
export const cacheDir = fromRoot(process.env.AHAND_VITE_CACHE || "node_modules/.vite");
export const conditions = [...defaultClientConditions];
/**
 * The browsers both builds write their stylesheets for: ones that phones still run. With Vite's
 * default targets the minifier rewrites every width condition as a range (`width>=1000px`), which
 * Safari before 16.4 does not read, and it then drops the whole rule: the layout for a wide
 * screen, and the one-column rules of the raise screen with it.
 */
export const cssTarget = ["safari15.4", "ios15.4", "chrome100", "firefox102"];
export const workspaceAlias = [
  { find: /^@ahand\/card\/Card$/, replacement: resolve(here, "../../packages/card/src/Card.tsx") },
  { find: /^@ahand\/(sdk|abi|deliver|card)$/, replacement: resolve(here, "../../packages/$1/src/index.ts") },
];

/**
 * Whether the configuration names a local chain, read once when Vite loads its config. The main
 * build turns it into the `__AHAND_LOCAL__` define, so a public build drops the local-only
 * screens (dev wallet, gallery redirect) from its output, not only from its routes.
 */
export function isLocalChain(file: string = configFile): boolean {
  const parsed = JSON.parse(readFileSync(file, "utf8")) as { chain?: { id?: unknown; local?: unknown } };
  // A local build ships anvil's public mnemonic: refuse it for any chain but anvil's own.
  const problem = localChainProblem(parsed.chain);
  if (problem) throw new Error(`${file}: ${problem}`);
  return parsed.chain?.local === true;
}

/**
 * Whether the configuration has email through Privy (`privy`). The build defines `__AHAND_PRIVY__`
 * from it: with false, the email connector is dead code and Privy's SDK is never emitted.
 */
export function hasPrivy(file: string = configFile): boolean {
  const parsed = JSON.parse(readFileSync(file, "utf8")) as { privy?: unknown };
  return typeof parsed.privy === "object" && parsed.privy !== null;
}

/**
 * Handy, the reference agent, answers at its own origin; the app asks it at its own site's
 * `/api/handy/<call>`, so the page makes no request to another site. In dev and in `vite preview`
 * each of HANDY_CALLS goes on to `<handy.origin>/api/<call>`, and nothing else of Handy's server
 * does (on Vercel, deploy.ts writes the same rewrites).
 */
export function handyProxy(file: string = configFile): Record<string, { target: string; changeOrigin: true; rewrite: (path: string) => string }> | undefined {
  const parsed = JSON.parse(readFileSync(file, "utf8")) as { handy?: { origin?: unknown } };
  const origin = parsed.handy?.origin;
  if (typeof origin !== "string") return undefined;
  const target = new URL(origin).origin;
  // A key that starts with ^ is a pattern to Vite: the call's path exactly, with or without a query.
  return Object.fromEntries(
    HANDY_CALLS.map((call) => [`^${handyPath(call)}(?:\\?|$)`, { target, changeOrigin: true as const, rewrite: (path: string) => path.replace(/^\/api\/handy/, "/api") }]),
  );
}

/**
 * Whether the configuration says the site keeps itself in the browser (`keep`). The main build
 * marks the page for it, and the worker's build (vite.keep.config.ts) makes /sw.js the keeper;
 * without it /sw.js is the remover.
 */
export function keepsItself(file: string = configFile): boolean {
  return (JSON.parse(readFileSync(file, "utf8")) as { keep?: unknown }).keep === true;
}

/** Whether numbers leave this build's pages (`count`): the main build keeps src/count.ts only then. */
export function countsItself(file: string = configFile): boolean {
  return (JSON.parse(readFileSync(file, "utf8")) as { count?: unknown }).count === true;
}

/**
 * Names the build in its page, for what the page counts (src/count.ts): the first twelve characters of the
 * commit, which whoever builds gives in AHAND_COMMIT. In the page and not in the code, so a
 * commit that changes no code leaves every script its name. Without a commit the page names none and counts nothing.
 */
export function buildMark(): Plugin {
  const commit = /^[0-9a-f]{40}$/.exec(process.env.AHAND_COMMIT ?? "")?.[0].slice(0, 12);
  return {
    name: "ahand-build-mark",
    apply: "build",
    transformIndexHtml(html) {
      return commit && countsItself() ? html.replace(/<meta name="referrer"[^>]*>/, (found) => `${found}\n    <meta name="ahand-build" content="${commit}" />`) : html;
    },
  };
}

const VIRTUAL = "virtual:ahand-config";
const RESOLVED = `\0${VIRTUAL}`;

/**
 * The configuration as `virtual:ahand-config`. `leave` names fields a page never reads and does
 * not carry: exit.html leaves out `notShown` and `elsewhere`, so its inline script, and the hash
 * vercel.json gives it, stay the same whatever they say.
 */
export function ahandConfig({ leave = [] }: { leave?: readonly string[] } = {}): Plugin {
  return {
    name: "ahand-config",
    resolveId(id) {
      return id === VIRTUAL ? RESOLVED : undefined;
    },
    load(id) {
      if (id !== RESOLVED) return undefined;
      this.addWatchFile(configFile);
      // Parsed and re-serialised, so the module is plain data whatever the file's formatting.
      const parsed = JSON.parse(readFileSync(configFile, "utf8")) as Record<string, unknown>;
      for (const field of leave) delete parsed[field];
      return `export default ${JSON.stringify(parsed)};`;
    },
  };
}

/** The RPC and relay addresses of the configuration, its bundler, and Privy when it has `privy`: the only places the built app may connect to. */
export function cspSources(): CspSources {
  return cspSourcesOf(JSON.parse(readFileSync(configFile, "utf8")));
}

/** The headers `vite preview` sends: the same CSP, Referrer-Policy and nosniff as the view server. */
export function previewHeaders(): Record<string, string> {
  return appHeaders(cspSources());
}

/**
 * Writes the site's own preview card into index.html (apps/view/src/tags.ts `withSiteCard`): on a
 * static host every page that is not a Hand's then has a preview, the start page included, and
 * its picture is the view server's (/og/site.png). A Hand's address, a short link's and a bare
 * link's (/h/) go to the view server, which replaces these tags with their own. Build only, and
 * only where a view server draws the picture (`previews` not false).
 */
export function siteCard(): Plugin {
  return {
    name: "ahand-site-card",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler(html, context) {
        const config = JSON.parse(readFileSync(configFile, "utf8")) as { site?: string; previews?: boolean };
        if (config.previews === false || !config.site || !context.filename.endsWith("index.html")) return html;
        return withSiteCard(html, config.site.replace(/\/+$/, ""));
      },
    },
  };
}

/**
 * Leaves the Farcaster manifest (public/.well-known/farcaster.json) out of a build for another
 * address than its own: it carries an account's signature over one domain, so at any other a
 * Farcaster client refuses it, and it would name this site as that one's app.
 */
export function farcasterManifest(): Plugin {
  return {
    name: "ahand-farcaster-manifest",
    apply: "build",
    writeBundle(options) {
      const { site } = JSON.parse(readFileSync(configFile, "utf8")) as { site: string };
      const file = resolve(options.dir!, ".well-known/farcaster.json");
      const { miniapp } = JSON.parse(readFileSync(file, "utf8")) as { miniapp: { homeUrl: string } };
      if (new URL(miniapp.homeUrl).origin !== new URL(site).origin) rmSync(file);
    },
  };
}

/**
 * Writes the app's CSP into every built HTML page of the main build as a `<meta>`
 * tag, right after the referrer tag, for hosts that send no headers. Build only: the dev server
 * needs inline scripts for React's refresh. exit.html (the second build) has none: it is meant to
 * run from any host or from disk against an RPC its reader types, and the view server and static.ts send it
 * a header that names its inline script's hash.
 */
export function cspMeta(): Plugin {
  return {
    name: "ahand-csp-meta",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler(html) {
        const tag = cspMetaTag(cspSources());
        const anchor = /<meta name="referrer"[^>]*>/;
        if (!anchor.test(html)) throw new Error("ahand-csp-meta: the page has no referrer meta tag to place the CSP after");
        return html.replace(anchor, (found) => `${found}\n    ${tag}`);
      },
    },
  };
}
