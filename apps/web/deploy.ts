/**
 * The public test deployment (docs/public-test-deployment.md): the built app as a static site on
 * Vercel, against Base Sepolia. The repository's Vercel project has its Root Directory at apps/web,
 * so its settings live in apps/web/vercel.json, which this file writes and checks:
 *
 *   bun apps/web/deploy.ts build   what Vercel's buildCommand runs: builds the app with the
 *                                   public configuration into apps/web/dist, the copy people
 *                                   keep beside it (pack.ts, ahand.html), writes build.json
 *                                   beside it, and fails if apps/web/vercel.json is not exactly
 *                                   what this build needs (a stale exit.html hash would block its script)
 *   bun apps/web/deploy.ts write   builds into a scratch folder and writes apps/web/vercel.json
 *
 * The configuration is `PUBLIC_NETWORK`'s: apps/web/src/config/base-sepolia.json with
 * contracts/deployments/84532.json, or base.json with 8453.json. Core's real deployment record's
 * block, commit and dirty flag are taken in (`publicConfig`), so after deploying Core run `write`
 * again: exit.html carries the configuration, and its hash moves. A record that is still a
 * placeholder stops the build: the site never names a Core that is not there.
 *
 * Vercel reads vercel.json before it builds, so its headers are literal. They are the headers
 * infra/stand/static.ts and the view server send for the same configuration (csp.ts `appHeaders`, and for
 * exit.html the CSP with its inline script's hash, any https RPC and data: fonts); `tests/vercel.test.ts`
 * holds the file to them and plays its routes through Vercel's own route compiler.
 *
 * Paths: every app path (no file extension in its last part) serves index.html; a file that exists
 * is served as it is (filesystem first, as Vercel always does); a missing path with an extension
 * is a 404, never the index, as static.ts does.
 *
 * Link previews (the configuration's `previews`, absent or true): a Hand's address
 * (`/<chain>/<hand>`, `/<chain>/<core>/<hand>`) and its card (`/og/….png`) are rewritten to one
 * Vercel Function, apps/web/api/view.mjs, before the rule that gives every other app path
 * index.html. That file only re-exports apps/web/view/handler.mjs, which the build bundles from
 * the view server (apps/view/src/function-entry.ts, `viewFunction`) with Bun, beside the built index.html,
 * the view server's settings (view.json), its fonts and lockup, and resvg's prebuilt binary; `functions`
 * names that folder in `includeFiles`. With `previews` false the site is static only: no rewrite
 * reaches the function. Vercel runs the build command before it traces a function (its frontend
 * builder runs first), so the folder is there when the function is put together.
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

import { parseDeployment } from "@ahand/abi";

import { appTreeState, buildRecord } from "../../tools/manifest.ts";
import { viewTokensOf } from "../view/src/config.ts";
import { appCsp, appHeaders, type CspSources } from "./csp.ts";
import { COPY_FILE, copyRecordOf } from "./pack.ts";
import { HANDY_CALLS, handyPath } from "./src/config/schema.ts";

export const WEB_DIR = import.meta.dirname;
export const REPO_ROOT = resolve(WEB_DIR, "../..");
/** The networks the public build can be made for: the app's configuration and Core's deployment record. */
export const PUBLIC_NETWORKS = {
  "base-sepolia": { config: "base-sepolia.json", deployment: "84532.json" },
  base: { config: "base.json", deployment: "8453.json" },
} as const;
/**
 * The network the site is built for. Moving the site to Base mainnet is this one word, then
 * `bun apps/web/deploy.ts write` for vercel.json, in one commit, once 8453.json records Core.
 */
export const PUBLIC_NETWORK: keyof typeof PUBLIC_NETWORKS = "base-sepolia";
/** The configuration the public build is made with. */
export const PUBLIC_CONFIG = join(WEB_DIR, "src/config", PUBLIC_NETWORKS[PUBLIC_NETWORK].config);
/** The real deployment of Core on that network, once it is made (contracts/script/deploy.sh). */
export const PUBLIC_DEPLOYMENT = join(REPO_ROOT, "contracts/deployments", PUBLIC_NETWORKS[PUBLIC_NETWORK].deployment);
/** Vercel's Root Directory for this project (this app's own folder), and the file and folder inside it. */
export const VERCEL_ROOT = WEB_DIR;
export const VERCEL_JSON = join(VERCEL_ROOT, "vercel.json");
export const VERCEL_OUT = "dist";

/** Every path whose last part has no dot: the app's own addresses. Unnamed, so Vercel adds no query. */
export const APP_PATHS = "/((?:[^/]*/)*[^/.]*)";

/**
 * A Hand's address, a short link's `/<open key>` and a bare link's `/h/` as the view server reads
 * them (apps/view/src/preview.ts HAND_PATH, SHORT_PATH, BARE_PATH), and their cards (server.ts
 * OG_PATH, generic.png and site.png too). Every other page is index.html as built, which carries
 * the site's own card (vite.shared.ts `siteCard`). Unnamed groups, so Vercel adds nothing to the
 * query: `d` arrives as written.
 */
export const HAND_PATHS = "/(h/?|(?:[0-9]+/)?(?:0x[0-9a-fA-F]{40}/)?[0-9]+|[A-Za-z0-9_-]{43})";
export const CARD_PATHS = "/og/(generic|site|(?:[0-9]+/)?(?:0x[0-9a-fA-F]{40}/)?[0-9]+|[A-Za-z0-9_-]{43})\\.png";

/** The Vercel Function (Root Directory relative), the URL it answers on, and the folder the build fills for it. */
export const FUNCTION_ENTRY = "api/view.mjs";
export const FUNCTION_URL = "/api/view";
export const FUNCTION_DIR = "view";
/** How long one answer may take: a cold card is under a second, a chain read gives up after 4 s (preview.ts). */
export const FUNCTION_MAX_SECONDS = 10;
export const VIEW_DIR = join(REPO_ROOT, "apps/view");

/**
 * The notify server's Vercel Function (the configuration's `notify`): apps/web/api/notify.mjs
 * re-exports apps/web/notify/handler.mjs, which the build bundles from apps/notify
 * (src/function-entry.ts) beside notify.json, its settings from the public configuration. Its
 * four addresses (/api/notify/ready, sent, thanked, farcaster) are rewritten to it before the
 * app's own paths; any other /api/notify/… reaches it too and is its own 404. Its one secret, its
 * own key (NOTIFY_KEY), is in the project's environment, never in a file here.
 */
export const NOTIFY_ENTRY = "api/notify.mjs";
export const NOTIFY_URL = "/api/notify";
export const NOTIFY_PATHS = "/api/notify/(.*)";
export const NOTIFY_DIR = "notify";
/** One call reads the relays (up to 2.5 s) and, at the same time, a receipt and its block (6.5 s at worst), then posts to a client (3 s). */
export const NOTIFY_MAX_SECONDS = 10;
export const NOTIFY_SRC = join(REPO_ROOT, "apps/notify");

/**
 * The count server's Vercel Function (the configuration's `count`): apps/web/api/count.mjs re-exports
 * apps/web/count/handler.mjs, which the build bundles from apps/count (src/function-entry.ts)
 * beside count.json: the build's commit and its scripts' names. Vercel answers /api/count with it as a file of
 * api/; the second address, /api/count/details, is rewritten to it. Its store's address and token are in
 * the project's environment, never in a file here.
 */
export const COUNT_ENTRY = "api/count.mjs";
export const COUNT_URL = "/api/count";
export const COUNT_DETAILS = "/api/count/details";
export const COUNT_DIR = "count";
/** One call is one request to the store, given up on after 3 s. */
export const COUNT_MAX_SECONDS = 5;
export const COUNT_SRC = join(REPO_ROOT, "apps/count");

interface PublicConfig {
  chain: { id: number; local?: boolean; rpcUrls: string[] };
  cores: { trusted: { chainId: number; core: string }[]; canonical?: string };
  relays: string[];
  site: string;
  /** The tokens the app lists; the view server writes an amount only in one of them. */
  tokens: { address: string; decimals: number; symbol: string; kind: string }[];
  previews?: boolean;
  /** Email sign-in through Privy: the app's pages name Privy's sources in their CSP, exit.html never. */
  privy?: { appId: string } | null;
  /** The site keeps itself in the browser: the app's pages may register /sw.js, exit.html never. */
  keep?: boolean;
  /** Handy, the reference agent: its origin; the site passes /api/handy/<call> on to its /api/<call>, for HANDY_CALLS only. */
  handy?: { origin: string } | null;
  /** Gas in USDC: the app's pages name the bundler in their CSP. */
  gas?: { bundler: string } | null;
  /** The index asked for names: the app's pages name it in their CSP. */
  names?: { resolver: string } | null;
  /** The notify server as a Vercel Function: a person in a Farcaster client is told of an answer, a reply or a thanks. */
  notify?: boolean;
  /** Numbers leave the app's pages for the count server, a Vercel Function of this site. */
  count?: boolean;
}

/** Whether this build answers a Hand's address with the view server's tags and card (absent means yes). */
export function previewsOn(config: Pick<PublicConfig, "previews">): boolean {
  return config.previews !== false;
}

/** Whether this build runs the notify server (absent means no). */
export function notifyOn(config: Pick<PublicConfig, "notify">): boolean {
  return config.notify === true;
}

/** Whether this build counts (absent means no). */
export function countOn(config: Pick<PublicConfig, "count">): boolean {
  return config.count === true;
}

/** Whether this build logs in through Privy. */
export function privyOn(config: Pick<PublicConfig, "privy">): boolean {
  return typeof config.privy === "object" && config.privy !== null;
}

/** Whether this build keeps itself in the browser. */
export function keepOn(config: Pick<PublicConfig, "keep">): boolean {
  return config.keep === true;
}

function sourcesOf(config: PublicConfig): CspSources {
  return { rpcUrls: config.chain.rpcUrls, relays: config.relays, ...(privyOn(config) ? { privy: true } : {}), ...(keepOn(config) ? { keep: true } : {}), ...(config.gas?.bundler ? { bundler: config.gas.bundler } : {}), ...(config.names?.resolver ? { names: config.names.resolver } : {}) };
}

/** The sha256 sources of the inline scripts of an HTML file, as CSP writes them (the view server and static.ts compute the same). */
export function inlineScriptHashes(html: string): string[] {
  const hashes: string[] = [];
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (/\bsrc\s*=/i.test(match[1]!)) continue;
    const body = match[2]!;
    if (body === "") continue;
    hashes.push(`'sha256-${new Bun.CryptoHasher("sha256").update(body).digest("base64")}'`);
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
  return appCsp({ rpcUrls: sources.rpcUrls, relays: sources.relays, ...(sources.bundler ? { bundler: sources.bundler } : {}), ...(sources.names ? { names: sources.names } : {}) }, "header")
    .replace("script-src 'self'", ["script-src 'self'", ...inline].join(" "))
    .replace("font-src 'self'", "font-src 'self' data:")
    .replace(/frame-ancestors [^;]*/, "frame-ancestors 'none'")
    .replace(/connect-src ([^;]*)/, (_all, list: string) => `connect-src ${[...new Set([...list.split(" "), "https:", "http://127.0.0.1:*", "http://localhost:*"])].join(" ")}`);
}

type Header = { key: string; value: string };

const asList = (headers: Record<string, string>): Header[] => Object.entries(headers).map(([key, value]) => ({ key, value }));

/** apps/web/vercel.json for a configuration and the exit.html its build made. */
export function vercelJson(config: PublicConfig, exitHtml: string) {
  if (config.chain.local) throw new Error("the public build's configuration names a local chain");
  const headers = appHeaders(sourcesOf(config));
  const { "Content-Security-Policy": csp, ...rest } = headers;
  return {
    $schema: "https://openapi.vercel.sh/vercel.json",
    framework: null,
    installCommand: `cd ../.. && npx -y bun@${BUN} install --frozen-lockfile`,
    buildCommand: `cd ../.. && npx -y bun@${BUN} apps/web/deploy.ts build`,
    outputDirectory: VERCEL_OUT,
    ...(previewsOn(config) || notifyOn(config) || countOn(config)
      ? {
          functions: {
            ...(previewsOn(config) ? { [FUNCTION_ENTRY]: { includeFiles: `${FUNCTION_DIR}/**`, maxDuration: FUNCTION_MAX_SECONDS } } : {}),
            ...(notifyOn(config) ? { [NOTIFY_ENTRY]: { includeFiles: `${NOTIFY_DIR}/**`, maxDuration: NOTIFY_MAX_SECONDS } } : {}),
            ...(countOn(config) ? { [COUNT_ENTRY]: { includeFiles: `${COUNT_DIR}/**`, maxDuration: COUNT_MAX_SECONDS } } : {}),
          },
        }
      : {}),
    rewrites: [
      ...(notifyOn(config) ? [{ source: NOTIFY_PATHS, destination: NOTIFY_URL }] : []),
      ...(countOn(config) ? [{ source: COUNT_DETAILS, destination: COUNT_URL }] : []),
      ...(previewsOn(config)
        ? [
            { source: HAND_PATHS, destination: FUNCTION_URL },
            { source: CARD_PATHS, destination: FUNCTION_URL },
          ]
        : []),
      // Handy, the reference agent, answers at its own origin; the app asks it here, at its own site.
      // Only the calls the app makes: any other page of Handy's server would run with this site's rights.
      ...(config.handy ? HANDY_CALLS.map((call) => ({ source: handyPath(call), destination: `${new URL(config.handy!.origin).origin}/api/${call}` })) : []),
      { source: APP_PATHS, destination: "/index.html" },
    ],
    headers: [
      { source: "/(.*)", headers: asList(rest) },
      { source: "/((?!(?:exit|ahand)\\.html$).*)", headers: asList({ "Content-Security-Policy": csp! }) },
      { source: "/exit.html", headers: asList({ "Content-Security-Policy": exitCsp(sourcesOf(config), exitHtml) }) },
      // The copy people keep states its whole policy in its own meta tag (pack.ts), its one script's
      // sha256 among it. The header adds only what a meta tag cannot say, so this file does not
      // move each time the app's code does.
      { source: `/${COPY_FILE}`, headers: asList({ "Content-Security-Policy": "frame-ancestors 'none'" }) },
      { source: "/assets/(.*)", headers: asList({ "Cache-Control": "public, max-age=31536000, immutable" }) },
      { source: "/build.json", headers: asList({ "Cache-Control": "no-cache" }) },
      // The worker is the one file a browser checks on its own to learn that keeping changed or stopped.
      { source: "/sw.js", headers: asList({ "Cache-Control": "no-cache" }) },
    ],
  };
}

/**
 * The configuration the public build is made with (`PUBLIC_CONFIG`), and once Core's real
 * deployment file exists, its block, commit and dirty flag in `deployment` (so /core names the
 * commit Core was built from). The file must describe the very Core the configuration names, or
 * the build stops.
 */
export function publicConfig(configFile = PUBLIC_CONFIG, deploymentFile = PUBLIC_DEPLOYMENT): Record<string, unknown> {
  const config = JSON.parse(readFileSync(configFile, "utf8"));
  if (!existsSync(deploymentFile)) return config;
  const deployment = parseDeployment(JSON.parse(readFileSync(deploymentFile, "utf8")));
  const facts = config.deployment;
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  if (deployment.chainId !== config.chain.id) throw new Error(`${deploymentFile} is for chain ${deployment.chainId}, the configuration for ${config.chain.id}`);
  if (!same(deployment.core, config.cores.canonical)) throw new Error(`${deploymentFile} names Core ${deployment.core}, the configuration ${config.cores.canonical}`);
  for (const key of ["factory", "salt", "initcodeHash"] as const) {
    if (!same(deployment[key], facts[key])) throw new Error(`${deploymentFile} has another ${key} than the configuration: ${deployment[key]}`);
  }
  return {
    ...config,
    deployment: { ...facts, deployBlock: deployment.deployBlock, commit: deployment.commit ?? "", dirty: deployment.dirty ?? false },
  };
}

/** Writes `publicConfig()` into `dir` and returns the file's path. */
export function writePublicConfig(dir: string, configFile = PUBLIC_CONFIG, deploymentFile = PUBLIC_DEPLOYMENT): string {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "config.json");
  writeFileSync(file, formatJson(publicConfig(configFile, deploymentFile)));
  return file;
}

/**
 * The oldest Bun that installs this repository as it is locked: bun.lock carries `configVersion`,
 * which Bun 1.3.2 and later read as the isolated linker. An older Bun ignores it and installs
 * hoisted; the build still passes, but exit.html's fonts no longer resolve and stay as relative
 * node_modules URLs that 404 on the site. Vercel names only "Bun 1" for its build image.
 */
export const MIN_BUN = "1.3.2";

/**
 * The Bun that installs and builds the public site: the one CI pins (.github/actions/setup,
 * setup-bun) and the one bun.lock is written with. Vercel's build image carries its own Bun 1.x
 * (1.3.14 on 2026-11-21), which rewrites a lockfile made by 1.4 (it drops `libc` and adds
 * `hasInstallScript`) and so refuses `--frozen-lockfile`; npx fetches this exact one instead.
 */
export const BUN = "1.4.4";

/** Why this Bun cannot make the public build, or undefined when it can. */
export function bunProblem(version: string = Bun.version): string | undefined {
  if (Bun.semver.order(version, MIN_BUN) >= 0) return undefined;
  return `Bun ${version} is older than ${MIN_BUN}: it installs bun.lock hoisted and exit.html loses its fonts. Run the commands vercel.json names (npx -y bun@${BUN} …)`;
}

/**
 * What is wrong with a built exit.html, or undefined. It is one file that works saved to a disk:
 * every font and image is inlined, so a URL that climbs out of the page (`url(../…)`) or names
 * node_modules is a file the build did not resolve, and the saved page would draw without it.
 */
export function exitProblem(html: string): string | undefined {
  const climbing = html.match(/url\(\s*['"]?\.\.\/[^)]*\)/);
  if (climbing) return `exit.html refers to a file it does not carry: ${climbing[0].slice(0, 120)}`;
  const at = html.indexOf("node_modules");
  if (at >= 0) return `exit.html names node_modules: …${html.slice(Math.max(0, at - 60), at + 60)}…`;
  return undefined;
}

/** Builds the app with `configFile` into `outDir` (index and exit; no gallery: a public build has none). */
export function buildApp(configFile: string, outDir: string, cacheDir?: string): void {
  const run = spawnSync(process.execPath, ["run", "build"], {
    cwd: WEB_DIR,
    // A public build is a production build whoever starts it: under another NODE_ENV (a test
    // runner's) the libraries ship their development code, and the copy people keep would not
    // be the file the host builds.
    env: { ...process.env, NODE_ENV: "production", AHAND_CONFIG: configFile, AHAND_OUT_DIR: outDir, AHAND_COMMIT: appTreeState().commit ?? "", ...(cacheDir ? { AHAND_VITE_CACHE: cacheDir } : {}) },
    stdio: ["ignore", "inherit", "inherit"],
  });
  if (run.status !== 0) throw new Error(`the app's build failed (exit ${run.status})`);
  for (const page of ["index.html", "exit.html", "sw.js", COPY_FILE]) {
    if (!existsSync(join(outDir, page))) throw new Error(`the build made no ${page} in ${outDir}`);
  }
  if (existsSync(join(outDir, "gallery.html"))) throw new Error("a public build must not carry the gallery");
  const exit = exitProblem(readFileSync(join(outDir, "exit.html"), "utf8"));
  if (exit) throw new Error(exit);
}

/**
 * The view server's settings for the function, as the VIEW_* names of apps/view/src/config.ts: the
 * configuration's RPCs in its order (the view server reads the first that answers, and its CSP names
 * all of them, as the page's static header does), the chain, the Cores it trusts on that chain, the canonical Core, the relays, the listed
 * tokens (the view server writes an amount only in one of them, and "$" only in a dollar one), and
 * VIEW_PRIVY when the app signs in by email through Privy (the view server's CSP then names Privy, as the page's meta tag does),
 * and VIEW_KEEP when the site keeps itself in the browser (the view server's CSP then lets the page register /sw.js, as the meta tag does),
 * and VIEW_BUNDLER when it pays gas in USDC (the CSP then names the bundler),
 * and VIEW_NAMES when it asks an index for names.
 */
export function viewEnvOf(config: PublicConfig): Record<string, string> {
  if (config.chain.rpcUrls.length === 0) throw new Error("the public configuration names no RPC");
  const cores = config.cores.trusted.filter((entry) => entry.chainId === config.chain.id).map((entry) => entry.core);
  if (cores.length === 0) throw new Error(`the public configuration trusts no Core on chain ${config.chain.id}`);
  return {
    VIEW_RPC: config.chain.rpcUrls.join(","),
    VIEW_CHAIN: String(config.chain.id),
    VIEW_CORES: cores.join(","),
    VIEW_CANONICAL: config.cores.canonical ?? "",
    VIEW_RELAYS: config.relays.join(","),
    VIEW_SITE: config.site,
    VIEW_TOKENS: viewTokensOf(config.tokens),
    ...(privyOn(config) ? { VIEW_PRIVY: "1" } : {}),
    ...(keepOn(config) ? { VIEW_KEEP: "1" } : {}),
    ...(config.gas?.bundler ? { VIEW_BUNDLER: config.gas.bundler } : {}),
    ...(config.names?.resolver ? { VIEW_NAMES: config.names.resolver } : {}),
  };
}

/** apps/web/api/view.mjs: the function Vercel finds, a thin re-export of the bundle the build makes. */
export const FUNCTION_SOURCE = `// The Vercel Function of the public test deployment: the view server's link previews for a Hand's address
// and its card (docs/public-test-deployment.md). Written by \`bun apps/web/deploy.ts write\`;
// ../view/ is made by the build command (apps/web/deploy.ts buildFunction) before Vercel traces this file.
export { default } from "../${FUNCTION_DIR}/handler.mjs";
`;

/**
 * apps/web/api/package.json: the function's own package, so Vercel's Node.js builder, which installs
 * the nearest package.json, installs nothing (apps/web/package.json is the app's own, whose dependencies the function does not
 * need) and runs it
 * on Node.js 24 as ES modules.
 */
export const FUNCTION_PACKAGE = formatJson({ private: true, type: "module", engines: { node: "24.x" } });

/** apps/web/api/notify.mjs: the notify server's function, a thin re-export of the bundle the build makes. */
export const NOTIFY_SOURCE = `// The Vercel Function of the public test deployment: the notify server, which tells a person in a Farcaster
// client of an answer, a reply or a thanks (docs/notify.md). Written by \`bun apps/web/deploy.ts write\`;
// ../notify/ is made by the build command (apps/web/deploy.ts buildNotify) before Vercel traces this file.
export { default } from "../${NOTIFY_DIR}/handler.mjs";
`;

/** apps/web/api/count.mjs: the count server's function, a thin re-export of the bundle the build makes. */
export const COUNT_SOURCE = `// The Vercel Function of the public test deployment: the count server, which adds one to a counter of the
// day for a screen, a step, an error or a speed (docs/count.md). Written by \`bun apps/web/deploy.ts write\`;
// ../count/ is made by the build command (apps/web/deploy.ts buildCount) before Vercel traces this file.
export { default } from "../${COUNT_DIR}/handler.mjs";
`;

/** The files under the Root Directory that `write` makes besides vercel.json, and what they hold. */
export function functionFiles(): Record<string, string> {
  return { [FUNCTION_ENTRY]: FUNCTION_SOURCE, [NOTIFY_ENTRY]: NOTIFY_SOURCE, [COUNT_ENTRY]: COUNT_SOURCE, [join(dirname(FUNCTION_ENTRY), "package.json")]: FUNCTION_PACKAGE };
}

/**
 * resvg's JavaScript and every prebuilt binary installed beside it (bun.lock installs the ones for
 * this machine: on Vercel's build image linux-x64-gnu), copied as files, for the bundle to require.
 */
function copyResvg(outDir: string): string[] {
  const own = dirname(realpathSync(createRequire(join(VIEW_DIR, "package.json")).resolve("@resvg/resvg-js/package.json")));
  const scope = dirname(own);
  const names = readdirSync(scope).filter((name) => name === basename(own) || name.startsWith(`${basename(own)}-`));
  for (const name of names) cpSync(join(scope, name), join(outDir, "node_modules/@resvg", name), { recursive: true, dereference: true });
  const binaries = names.filter((name) => name.startsWith(`resvg-js-${process.platform}-${process.arch}`));
  if (binaries.length === 0) throw new Error(`no prebuilt resvg for ${process.platform}-${process.arch} next to ${own}`);
  return binaries;
}

/**
 * The function's folder (apps/web/view on Vercel): the view server bundled for Node.js by Bun (one entry,
 * handler.mjs, and chunks; og.tsx and resvg load with the first card), the built index.html as
 * it is, view.json, the view server's fonts and lockup, and resvg. `distDir` is the build the site serves.
 */
export async function buildFunction(configFile: string, distDir: string, outDir: string): Promise<void> {
  const config = JSON.parse(readFileSync(configFile, "utf8")) as PublicConfig;
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const built = await Bun.build({
    entrypoints: [join(VIEW_DIR, "src/function-entry.ts")],
    target: "node",
    format: "esm",
    splitting: true,
    outdir: outDir,
    naming: { entry: "handler.mjs", chunk: "[name]-[hash].mjs" },
    // Workspace packages export their TypeScript under "source"; resvg is native and copied as files.
    conditions: ["source"],
    external: ["@resvg/resvg-js"],
    // nostr-tools (through @ahand/deliver, for a short link's card) names a "source" too, files it does
    // not ship: it is resolved as Node.js would, to its built modules.
    plugins: [
      {
        name: "nostr-tools as built",
        setup(build) {
          build.onResolve({ filter: /^nostr-tools(\/|$)/ }, (args) => ({ path: Bun.resolveSync(args.path, dirname(args.importer)) }));
        },
      },
    ],
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
  });
  if (!built.success) throw new Error(`the view server's function did not bundle: ${built.logs.map(String).join("\n")}`);
  cpSync(join(VIEW_DIR, "src/fonts"), join(outDir, "fonts"), { recursive: true });
  cpSync(join(VIEW_DIR, "src/og"), join(outDir, "og"), { recursive: true });
  cpSync(join(distDir, "index.html"), join(outDir, "index.html"));
  writeFileSync(join(outDir, "view.json"), formatJson(viewEnvOf(config)));
  copyResvg(outDir);
}

/** The notify server's settings (apps/notify/src/config.ts) from the public configuration: its relays, chain, one RPC and trusted Cores. */
export function notifySettingsOf(config: PublicConfig): { relays: string[]; chainId: number; rpc: string; cores: string[] } {
  const cores = config.cores.trusted.filter((entry) => entry.chainId === config.chain.id).map((entry) => entry.core);
  if (cores.length === 0) throw new Error(`the public configuration trusts no Core on chain ${config.chain.id}`);
  if (config.relays.length === 0) throw new Error("the notify server reads wraps and watches from relays: the public configuration names none");
  return { relays: config.relays, chainId: config.chain.id, rpc: config.chain.rpcUrls[0]!, cores };
}

/** The notify server's folder (apps/web/notify on Vercel): apps/notify bundled for Node.js by Bun, and notify.json. */
export async function buildNotify(configFile: string, outDir: string): Promise<void> {
  const config = JSON.parse(readFileSync(configFile, "utf8")) as PublicConfig;
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const built = await Bun.build({
    entrypoints: [join(NOTIFY_SRC, "src/function-entry.ts")],
    target: "node",
    format: "esm",
    outdir: outDir,
    naming: { entry: "handler.mjs", chunk: "[name]-[hash].mjs" },
    conditions: ["source"],
    plugins: [
      {
        name: "nostr-tools as built",
        setup(build) {
          build.onResolve({ filter: /^nostr-tools(\/|$)/ }, (args) => ({ path: Bun.resolveSync(args.path, dirname(args.importer)) }));
        },
      },
    ],
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
  });
  if (!built.success) throw new Error(`the notify server's function did not bundle: ${built.logs.map(String).join("\n")}`);
  writeFileSync(join(outDir, "notify.json"), formatJson(notifySettingsOf(config)));
}

/** What the count server knows of the build in `distDir`: the commit its page names, and its scripts. */
export function countedBuildOf(distDir: string): { build: string; scripts: string[] } {
  const build = /<meta name="ahand-build" content="([0-9a-f]{12})" \/>/.exec(readFileSync(join(distDir, "index.html"), "utf8"))?.[1] ?? "";
  return { build, scripts: readdirSync(join(distDir, "assets")).filter((name) => name.endsWith(".js")).sort().map((name) => `assets/${name}`) };
}

/** The count server's folder (apps/web/count on Vercel): apps/count bundled for Node.js by Bun, and count.json. */
export async function buildCount(distDir: string, outDir: string): Promise<void> {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const built = await Bun.build({ entrypoints: [join(COUNT_SRC, "src/function-entry.ts")], target: "node", format: "esm", outdir: outDir, naming: { entry: "handler.mjs" } });
  if (!built.success) throw new Error(`the count server's function did not bundle: ${built.logs.map(String).join("\n")}`);
  writeFileSync(join(outDir, "count.json"), formatJson(countedBuildOf(distDir)));
}

/** The generated api files, written under `webDir`. */
function writeFunctionFiles(webDir: string): void {
  for (const [path, text] of Object.entries(functionFiles())) {
    mkdirSync(dirname(join(webDir, path)), { recursive: true });
    writeFileSync(join(webDir, path), text);
  }
}

/** The notify function's part of the Root Directory, put together in `webDir`, as `stageFunction` does for the view server's. */
export async function stageNotify(configFile: string, webDir: string): Promise<void> {
  await buildNotify(configFile, join(webDir, NOTIFY_DIR));
  writeFunctionFiles(webDir);
}

/** The same for the count function, of the build in `distDir`. */
export async function stageCount(distDir: string, webDir: string): Promise<void> {
  await buildCount(distDir, join(webDir, COUNT_DIR));
  writeFunctionFiles(webDir);
}

/**
 * The Root Directory's part of the function, put together in `webDir` (a stand-in for apps/web):
 * the generated api files and the build's folder for them. What a Vercel build has before it traces.
 */
export async function stageFunction(configFile: string, distDir: string, webDir: string): Promise<void> {
  await buildFunction(configFile, distDir, join(webDir, FUNCTION_DIR));
  writeFunctionFiles(webDir);
}

function filesUnder(dir: string, base: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...filesUnder(path, base));
    else out.push(path.slice(base.length + 1));
  }
  return out;
}

/**
 * The files Vercel's Node.js builder (@vercel/node) puts into the function, gathered the same way:
 * @vercel/nft traces the entry from the repository's root (`ts`, `mixedModules`, the Root
 * Directory as the process's folder), and `includeFiles` (the build's folder) is added whole.
 * Paths are relative to `repoDir`; `traced` is what the tracer found on its own.
 */
export async function functionFileList(repoDir: string, webDir: string, entry = FUNCTION_ENTRY, dir = FUNCTION_DIR): Promise<{ traced: string[]; files: string[] }> {
  const { nodeFileTrace } = await import("@vercel/nft");
  const { fileList } = await nodeFileTrace([join(webDir, entry)], { base: repoDir, processCwd: webDir, ts: true, mixedModules: true });
  const traced = [...fileList].sort();
  const files = [...new Set([...traced, ...filesUnder(join(webDir, dir), repoDir)])].sort();
  return { traced, files };
}

/** Copies `files` (relative to `repoDir`) into `outDir`, as the function's own file system: nothing else of this machine. */
export function copyFunction(repoDir: string, files: string[], outDir: string): string {
  rmSync(outDir, { recursive: true, force: true });
  for (const file of files) cpSync(join(repoDir, file), join(outDir, file), { dereference: true });
  return outDir;
}

/** What `vercel.json` should be for a fresh public build in `outDir`. */
export function expectedVercelJson(outDir: string, configFile = PUBLIC_CONFIG) {
  const config = JSON.parse(readFileSync(configFile, "utf8")) as PublicConfig;
  return vercelJson(config, readFileSync(join(outDir, "exit.html"), "utf8"));
}

export function formatJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

async function main(argv: string[]): Promise<number> {
  const [command] = argv;
  if (command === "build") {
    console.log(`vercel: bun ${Bun.version}`);
    const old = bunProblem();
    if (old) {
      console.error(`vercel: ${old}`);
      return 1;
    }
    const out = join(VERCEL_ROOT, VERCEL_OUT);
    rmSync(out, { recursive: true, force: true });
    const scratch = mkdtempSync(join(tmpdir(), "ahand-vercel-"));
    const configFile = writePublicConfig(scratch);
    buildApp(configFile, out);
    const copy = copyRecordOf(out);
    const record = { ...buildRecord(out), copy };
    writeFileSync(join(out, "build.json"), formatJson(record));
    console.log(`vercel: the copy people keep is ${copy.file}, ${copy.bytes} bytes, sha256 ${copy.sha256}`);
    console.log(`vercel: built ${record.files.length} files into ${out}, hash ${record.hash}, commit ${record.commit ?? "unknown"}${record.dirty ? " (dirty)" : ""}`);
    const functionDir = join(VERCEL_ROOT, FUNCTION_DIR);
    await buildFunction(configFile, out, functionDir);
    console.log(`vercel: the view server's function bundled into ${functionDir} for ${FUNCTION_ENTRY}`);
    if (notifyOn(JSON.parse(readFileSync(configFile, "utf8")))) {
      const notifyDir = join(VERCEL_ROOT, NOTIFY_DIR);
      await buildNotify(configFile, notifyDir);
      console.log(`vercel: the notify server's function bundled into ${notifyDir} for ${NOTIFY_ENTRY}`);
    }
    if (countOn(JSON.parse(readFileSync(configFile, "utf8")))) {
      const countDir = join(VERCEL_ROOT, COUNT_DIR);
      await buildCount(out, countDir);
      console.log(`vercel: the count server's function bundled into ${countDir} for ${COUNT_ENTRY}`);
    }
    const want = formatJson(expectedVercelJson(out, configFile));
    rmSync(scratch, { recursive: true, force: true });
    const have = existsSync(VERCEL_JSON) ? readFileSync(VERCEL_JSON, "utf8") : "";
    const stale = Object.entries(functionFiles()).filter(([path, text]) => !existsSync(join(VERCEL_ROOT, path)) || readFileSync(join(VERCEL_ROOT, path), "utf8") !== text);
    if (have !== want || stale.length > 0) {
      console.error(`vercel: ${have !== want ? "apps/web/vercel.json" : stale.map(([path]) => `apps/web/${path}`).join(", ")} is not what this build needs (its headers or its function would not match the pages). Run: bun apps/web/deploy.ts write`);
      return 1;
    }
    return 0;
  }
  if (command === "write") {
    const scratch = mkdtempSync(join(tmpdir(), "ahand-vercel-"));
    try {
      const configFile = writePublicConfig(scratch);
      buildApp(configFile, join(scratch, "dist"), join(scratch, "vite"));
      writeFileSync(VERCEL_JSON, formatJson(expectedVercelJson(join(scratch, "dist"), configFile)));
      console.log(`vercel: wrote ${VERCEL_JSON}`);
      for (const [path, text] of Object.entries(functionFiles())) {
        mkdirSync(dirname(join(VERCEL_ROOT, path)), { recursive: true });
        writeFileSync(join(VERCEL_ROOT, path), text);
        console.log(`vercel: wrote ${join(VERCEL_ROOT, path)}`);
      }
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
    return 0;
  }
  console.error("usage: bun apps/web/deploy.ts build | write");
  return 2;
}

if (import.meta.main) {
  try {
    process.exit(await main(process.argv.slice(2)));
  } catch (error) {
    console.error(`vercel: ${(error as Error).message}`);
    process.exit(1);
  }
}
