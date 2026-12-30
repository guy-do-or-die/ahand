/**
 * The public sites (docs/public-test-deployment.md): the built app as a static site on Vercel, from
 * one commit twice (`SITES`): the site itself, on the network `PUBLIC_NETWORK` names, and the test
 * site, always on Base Sepolia. Each is a Vercel project of its own with a Root Directory of its
 * own, apps/web and apps/test-site, whose vercel.json this file writes and checks:
 *
 *   bun apps/web/deploy.ts build        what the site's buildCommand runs: builds the app with the
 *                                        site's configuration into its Root Directory's dist, the copy
 *                                        people keep beside it (pack.ts, ahand.html), writes build.json
 *                                        beside it, and fails if its vercel.json is not exactly
 *                                        what this build needs (a stale exit.html hash would block its script)
 *   bun apps/web/deploy.ts build test   the same for the test site
 *   bun apps/web/deploy.ts write        builds both into a scratch folder and writes both vercel.json
 *
 * A network's configuration is apps/web/src/config/base-sepolia.json with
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
 * Vercel Function, api/view.mjs of the Root Directory, before the rule that gives every other app path
 * index.html. That file only re-exports view/handler.mjs beside it, which the build bundles from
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
import { appHeaders, exitCsp, type CspSources } from "./csp.ts";
import { COPY_FILE, copyRecordOf } from "./pack.ts";
import { parseConfig } from "./src/config/load.ts";
import { HANDY_CALLS, handyPath } from "./src/config/schema.ts";
import { PUSH_WORKER } from "./src/push-worker.ts";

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
export const PUBLIC_NETWORK: keyof typeof PUBLIC_NETWORKS = "base";
/** The configuration the public build is made with. */
export const PUBLIC_CONFIG = join(WEB_DIR, "src/config", PUBLIC_NETWORKS[PUBLIC_NETWORK].config);
/** The real deployment of Core on that network, once it is made (contracts/script/deploy.sh). */
export const PUBLIC_DEPLOYMENT = join(REPO_ROOT, "contracts/deployments", PUBLIC_NETWORKS[PUBLIC_NETWORK].deployment);
/** The folder Vercel serves, inside a site's Root Directory. */
export const VERCEL_OUT = "dist";

type Network = keyof typeof PUBLIC_NETWORKS;
export type SiteName = "main" | "test";
interface Site {
  /** The network it is built for. */
  network: Network;
  /** The network whose configuration names its address: base.json the site's, base-sepolia.json the test site's. */
  home: Network;
  /** Vercel's Root Directory of its project, under the repository. */
  root: string;
}
/**
 * The two public sites, each a Vercel project that builds `main`. An address is written once, as
 * `site` of its home configuration: the test site's is apps/web/src/config/base-sepolia.json's.
 * The notify server and the counts are the site's alone: a Farcaster client knows the mini app by
 * the one address its manifest is signed for, and numbers of play are not numbers of use. The paying
 * of gas goes with each network's configuration (`sponsor`), so it can be tried with test ether first,
 * from a key and a store of the test site's own; without them the test site needs nothing in its
 * project's environment.
 */
export const SITES: Record<SiteName, Site> = {
  main: { network: PUBLIC_NETWORK, home: "base", root: "apps/web" },
  test: { network: "base-sepolia", home: "base-sepolia", root: "apps/test-site" },
};

/** A site's Root Directory, and its vercel.json. */
export const rootOf = (name: SiteName) => join(REPO_ROOT, SITES[name].root);
export const vercelFileOf = (name: SiteName) => join(rootOf(name), "vercel.json");
const configFileOf = (network: Network) => join(WEB_DIR, "src/config", PUBLIC_NETWORKS[network].config);
const deploymentFileOf = (network: Network) => join(REPO_ROOT, "contracts/deployments", PUBLIC_NETWORKS[network].deployment);

/** Every path whose last part has no dot: the app's own addresses. Unnamed, so Vercel adds no query. */
export const APP_PATHS = "/((?:[^/]*/)*[^/.]*)";

/**
 * A Hand's address, a short link's `/<card key>` or `/<open key>` and a bare link's `/h/` as the view server reads
 * them (apps/view/src/preview.ts HAND_PATH, SHORT_PATH, BARE_PATH), and their cards (server.ts
 * OG_PATH, generic.png and site.png too). Every other page is index.html as built, which carries
 * the site's own card (vite.shared.ts `siteCard`). Unnamed groups, so Vercel adds nothing to the
 * query: `d` arrives as written.
 *
 * A Hand's address may have a mark a sentence put after it, plain or escaped (`%22`): the view
 * server reads the address without it (preview.ts `withoutMark`), and so does the page
 * (link-intake.ts). Without this a full stop there made the last part a file's name to APP_PATHS,
 * and the host answered with its own 404.
 */
export const HAND_PATHS = "/((?:h/?|(?:[0-9]+/)?(?:0x[0-9a-fA-F]{40}/)?[0-9]+|[A-Za-z0-9_-]{12}|[A-Za-z0-9_-]{16})(?:[.,;:!\\)\\]']|%[0-9A-Fa-f]{2})*)";
export const CARD_PATHS = "/og/(generic|site|(?:[0-9]+/)?(?:0x[0-9a-fA-F]{40}/)?[0-9]+|[A-Za-z0-9_-]{12}|[A-Za-z0-9_-]{16})\\.png";

/**
 * A file under /assets/ that this build does not have: a tab opened before an update asks for the
 * code it knows. A header rule stands on the path, whatever the answer, so Vercel's own 404 there
 * says "keep for a year" as a file does, and a browser that kept it goes without the file once a
 * build that has it is back. The function's Cache-Control stands over the rule's: its 404 is kept
 * by nobody (apps/view/src/function.ts). Vercel serves a file that is there first.
 */
export const ASSET_PATHS = "/assets/(.*)";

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
 * six addresses (/api/notify/ready, sent, thanked, tipped, commented, farcaster) are rewritten to it before the
 * app's own paths; any other /api/notify/… reaches it too and is its own 404. Its one secret, its
 * own key (NOTIFY_KEY), is in the project's environment, never in a file here.
 */
export const NOTIFY_ENTRY = "api/notify.mjs";
export const NOTIFY_URL = "/api/notify";
export const NOTIFY_PATHS = "/api/notify/(.*)";
export const NOTIFY_DIR = "notify";
/**
 * One call reads the relays (up to 2.5 s) and, at the same time, a receipt and its block (6.5 s at
 * worst), then posts to a client (3 s). A thanks or a tip the client had no room for, or that it did not
 * answer, is tried once more after the answer, 32 s on, reading the relays and posting again: about
 * 50 s in all. A try that comes later than 37 s on is not made. A call about a wrap (`sent`) gets no
 * such try and ends with its answer, some 6 s at most.
 */
export const NOTIFY_MAX_SECONDS = 60;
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

/**
 * The sponsor server's Vercel Function (the configuration's `sponsor`): apps/web/api/sponsor.mjs
 * re-exports apps/web/sponsor/handler.mjs, which the build bundles from apps/sponsor
 * (src/function-entry.ts) beside sponsor.json: the chain, its RPCs, Core and Privy's app. Vercel answers
 * /api/sponsor with it as a file of api/. Its account's key (SPONSOR_KEY) and its store's address and
 * token are in the project's environment, never in a file here; without them it pays for nothing.
 */
export const SPONSOR_ENTRY = "api/sponsor.mjs";
export const SPONSOR_URL = "/api/sponsor";
export const SPONSOR_DIR = "sponsor";
/** Its checks end by 12 s (apps/sponsor `CHECKS_MS`), a turn to send comes by 17 s or within 5 s after them (`TURN_BY_MS`), and a silent node is given up on after 5 s and asked last from then on. */
export const SPONSOR_MAX_SECONDS = 30;
export const SPONSOR_SRC = join(REPO_ROOT, "apps/sponsor");

interface PublicConfig {
  chain: { id: number; local?: boolean; rpcUrls: string[] };
  cores: { trusted: { chainId: number; core: string }[]; canonical?: string };
  /** AHandTip beside the canonical Core. */
  tip?: string | null;
  relays: string[];
  /** Relays that keep only the first event sent to one key: a short link's records go there first (infra/short-relay). */
  firstRelays?: string[];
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
  /** The open lists for public Hands: the app's pages name their nodes in their CSP. */
  lists?: { node: string; community: string; name?: string }[] | null;
  /** The notify server as a Vercel Function: a person in a Farcaster client is told of an answer, a reply, a thanks or a tip. */
  notify?: boolean;
  /** Numbers leave the app's pages for the count server, a Vercel Function of this site. */
  count?: boolean;
  /** aHand pays the gas of Hands with no reward, through a Vercel Function of this site. */
  sponsor?: boolean;
  /** The Hands the site does not show, by their paths: the view server draws them the generic card. */
  notShown?: string[] | null;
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

/** Whether this build has the server that pays the gas of Hands with no reward (absent means no). */
export function sponsorOn(config: Pick<PublicConfig, "sponsor">): boolean {
  return config.sponsor === true;
}

/** Whether this build logs in through Privy. */
export function privyOn(config: Pick<PublicConfig, "privy">): boolean {
  return typeof config.privy === "object" && config.privy !== null;
}

/** Whether this build keeps itself in the browser. */
export function keepOn(config: Pick<PublicConfig, "keep">): boolean {
  return config.keep === true;
}

/** Every relay a page may talk to: the delivery relays, then those that keep only the first event sent to one key. */
export function allRelaysOf(config: Pick<PublicConfig, "relays" | "firstRelays">): string[] {
  return [...new Set([...config.relays, ...(config.firstRelays ?? [])])];
}

function sourcesOf(config: PublicConfig): CspSources {
  return { rpcUrls: config.chain.rpcUrls, relays: allRelaysOf(config), ...(privyOn(config) ? { privy: true } : {}), ...(sponsorOn(config) ? { sponsor: true } : {}), ...(keepOn(config) ? { keep: true } : {}), ...(notifyOn(config) ? { push: true } : {}), ...(config.gas?.bundler ? { bundler: config.gas.bundler } : {}), ...(config.names?.resolver ? { names: config.names.resolver } : {}), ...(config.lists?.length ? { lists: config.lists.map((list) => list.node) } : {}) };
}

type Header = { key: string; value: string };

const asList = (headers: Record<string, string>): Header[] => Object.entries(headers).map(([key, value]) => ({ key, value }));

/** Every path the site passes on to Handy, and any other under it. */
export const HANDY_ANSWERS = "/api/handy/(.*)";
/** The headers on what Handy answers: a later rule than the app's own policy, so these stand. */
export const HANDY_HEADERS = { "Content-Security-Policy": "sandbox; default-src 'none'", "Content-Disposition": "attachment" } as const;

/**
 * A site's vercel.json for its configuration and the exit.html its build made. The test site builds
 * `main` and no other branch (a branch's preview is the site's project's), and tells search engines
 * to leave it out: it is the same pages as the site's.
 */
export function vercelJson(config: PublicConfig, exitHtml: string, name: SiteName = "main") {
  if (config.chain.local) throw new Error("the public build's configuration names a local chain");
  const headers = appHeaders(sourcesOf(config));
  const { "Content-Security-Policy": csp, ...rest } = headers;
  return {
    $schema: "https://openapi.vercel.sh/vercel.json",
    framework: null,
    installCommand: `cd ../.. && npx -y bun@${BUN} install --frozen-lockfile`,
    buildCommand: `cd ../.. && npx -y bun@${BUN} apps/web/deploy.ts build${name === "main" ? "" : ` ${name}`}`,
    outputDirectory: VERCEL_OUT,
    ...(name === "test" ? { git: { deploymentEnabled: { "**": false, main: true } } } : {}),
    ...(previewsOn(config) || notifyOn(config) || countOn(config) || sponsorOn(config)
      ? {
          functions: {
            ...(previewsOn(config) ? { [FUNCTION_ENTRY]: { includeFiles: `${FUNCTION_DIR}/**`, maxDuration: FUNCTION_MAX_SECONDS } } : {}),
            ...(notifyOn(config) ? { [NOTIFY_ENTRY]: { includeFiles: `${NOTIFY_DIR}/**`, maxDuration: NOTIFY_MAX_SECONDS } } : {}),
            ...(countOn(config) ? { [COUNT_ENTRY]: { includeFiles: `${COUNT_DIR}/**`, maxDuration: COUNT_MAX_SECONDS } } : {}),
            ...(sponsorOn(config) ? { [SPONSOR_ENTRY]: { includeFiles: `${SPONSOR_DIR}/**`, maxDuration: SPONSOR_MAX_SECONDS } } : {}),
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
            { source: ASSET_PATHS, destination: FUNCTION_URL },
          ]
        : []),
      // Handy, the reference agent, answers at its own origin; the app asks it here, at its own site.
      // Only the calls the app makes: any other page of Handy's server would run with this site's rights.
      ...(config.handy ? HANDY_CALLS.map((call) => ({ source: handyPath(call), destination: `${new URL(config.handy!.origin).origin}/api/${call}` })) : []),
      { source: APP_PATHS, destination: "/index.html" },
    ],
    headers: [
      { source: "/(.*)", headers: asList({ ...rest, ...(name === "test" ? { "X-Robots-Tag": "noindex" } : {}) }) },
      { source: "/((?!(?:exit|ahand)\\.html$).*)", headers: asList({ "Content-Security-Policy": csp! }) },
      { source: "/exit.html", headers: asList({ "Content-Security-Policy": exitCsp(sourcesOf(config), exitHtml) }) },
      // What Handy's deployment answers comes under this site's origin: whatever it sends, a browser
      // that opens it gets a sandbox with nothing allowed and a file to save, never a page of the app.
      // The app reads it with fetch, which neither header touches.
      ...(config.handy ? [{ source: HANDY_ANSWERS, headers: asList(HANDY_HEADERS) }] : []),
      // The copy people keep states its whole policy in its own meta tag (pack.ts), its one script's
      // sha256 among it. The header adds only what a meta tag cannot say, so this file does not
      // move each time the app's code does.
      { source: `/${COPY_FILE}`, headers: asList({ "Content-Security-Policy": "frame-ancestors 'none'" }) },
      { source: ASSET_PATHS, headers: asList({ "Cache-Control": "public, max-age=31536000, immutable" }) },
      { source: "/build.json", headers: asList({ "Cache-Control": "no-cache" }) },
      // The worker is the one file a browser checks on its own to learn that keeping changed or stopped.
      { source: "/sw.js", headers: asList({ "Cache-Control": "no-cache" }) },
      // The push worker, the same: a browser checks it on its own, and a change to it reaches every subscribed browser.
      { source: PUSH_WORKER, headers: asList({ "Cache-Control": "no-cache" }) },
    ],
  };
}

/**
 * The configuration the public build is made with (`PUBLIC_CONFIG`), and once Core's real
 * deployment file exists, its block, commit and dirty flag in `deployment` (so /core names the
 * commit Core was built from). The file must describe the very Core the configuration names, or
 * the build stops. It stops too on anything the app would refuse at its start (`parseConfig`: a
 * mistyped `notShown` entry, for one), so the site that stands keeps standing.
 */
export function publicConfig(configFile = PUBLIC_CONFIG, deploymentFile = PUBLIC_DEPLOYMENT): Record<string, unknown> {
  const config = JSON.parse(readFileSync(configFile, "utf8"));
  parseConfig(config);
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

/** A site's address, as its home configuration writes it. */
export function siteAddress(name: SiteName): string {
  return JSON.parse(readFileSync(configFileOf(SITES[name].home), "utf8")).site;
}

/**
 * The configuration a site is built with: its network's, at its own address. While the two stand on
 * two networks each names the other (`elsewhere`), so a link to the other's Hand leads there. `main` is the network the site is on (tests).
 */
export function siteConfig(name: SiteName, main: Network = SITES.main.network): Record<string, unknown> {
  const networkOf = (site: SiteName) => (site === "main" ? main : SITES[site].network);
  const network = networkOf(name);
  const other: SiteName = name === "main" ? "test" : "main";
  const elsewhere = {
    chainId: JSON.parse(readFileSync(configFileOf(networkOf(other)), "utf8")).chain.id as number,
    site: siteAddress(other),
  };
  return {
    ...publicConfig(configFileOf(network), deploymentFileOf(network)),
    site: siteAddress(name),
    ...(name === "test" ? { notify: false, count: false } : {}),
    ...(networkOf(other) === network ? {} : { elsewhere }),
  };
}

/** Writes a site's configuration into `dir` and returns the file's path. */
export function writeSiteConfig(dir: string, name: SiteName = "main"): string {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "config.json");
  writeFileSync(file, formatJson(siteConfig(name)));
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
 * Why a site may not be built in this Vercel project, or undefined when it may. Which site a project
 * builds is decided by the Root Directory typed into the dashboard alone, so it is held to the
 * project's own address here: Vercel names its production domain to every build
 * (VERCEL_PROJECT_PRODUCTION_URL, the shortest one). The other site's address there means a wrong
 * Root Directory. A project with no domain yet (*.vercel.app), and a build elsewhere, pass.
 */
export function projectProblem(name: SiteName, production: string | undefined = process.env.VERCEL_PROJECT_PRODUCTION_URL): string | undefined {
  const other = (Object.keys(SITES) as SiteName[]).find((each) => each !== name && new URL(siteAddress(each)).host === production);
  return other && `this project serves https://${production}, and its Root Directory ${SITES[name].root} builds another site. Set it to ${SITES[other].root}`;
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
 * and VIEW_SPONSOR when aHand pays the gas of Hands with no reward (the CSP then names Farcaster's token server),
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
    VIEW_RELAYS: allRelaysOf(config).join(","),
    VIEW_SITE: config.site,
    VIEW_TOKENS: viewTokensOf(config.tokens),
    ...(privyOn(config) ? { VIEW_PRIVY: "1" } : {}),
    ...(sponsorOn(config) ? { VIEW_SPONSOR: "1" } : {}),
    ...(keepOn(config) ? { VIEW_KEEP: "1" } : {}),
    ...(notifyOn(config) ? { VIEW_PUSH: "1" } : {}),
    ...(config.gas?.bundler ? { VIEW_BUNDLER: config.gas.bundler } : {}),
    ...(config.names?.resolver ? { VIEW_NAMES: config.names.resolver } : {}),
    ...(config.lists?.length ? { VIEW_LISTS: config.lists.map((list) => list.node).join(",") } : {}),
    ...(config.notShown?.length ? { VIEW_NOT_SHOWN: config.notShown.join(",") } : {}),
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

/** apps/web/api/sponsor.mjs: the sponsor server's function, a thin re-export of the bundle the build makes. */
export const SPONSOR_SOURCE = `// The Vercel Function of the public test deployment: the sponsor server, which pays the gas of raising a Hand
// with no reward and of thanking for one (docs/sponsor.md). Written by \`bun apps/web/deploy.ts write\`;
// ../sponsor/ is made by the build command (apps/web/deploy.ts buildSponsor) before Vercel traces this file.
export { default } from "../${SPONSOR_DIR}/handler.mjs";
`;

/** The files under a Root Directory that `write` makes besides vercel.json, and what they hold: an entry for each function the configuration has. */
export function functionFiles(config: Pick<PublicConfig, "notify" | "count" | "sponsor"> = { notify: true, count: true, sponsor: true }): Record<string, string> {
  return {
    [FUNCTION_ENTRY]: FUNCTION_SOURCE,
    ...(notifyOn(config) ? { [NOTIFY_ENTRY]: NOTIFY_SOURCE } : {}),
    ...(countOn(config) ? { [COUNT_ENTRY]: COUNT_SOURCE } : {}),
    ...(sponsorOn(config) ? { [SPONSOR_ENTRY]: SPONSOR_SOURCE } : {}),
    [join(dirname(FUNCTION_ENTRY), "package.json")]: FUNCTION_PACKAGE,
  };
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

/** The notify server's settings (apps/notify/src/config.ts) from the public configuration: its relays, chain, one RPC, trusted Cores and Tip. */
export function notifySettingsOf(config: PublicConfig): { relays: string[]; chainId: number; rpc: string; cores: string[]; tip?: { address: string; core: string }; lists?: { node: string; community: string; name?: string }[] } {
  const cores = config.cores.trusted.filter((entry) => entry.chainId === config.chain.id).map((entry) => entry.core);
  if (cores.length === 0) throw new Error(`the public configuration trusts no Core on chain ${config.chain.id}`);
  if (config.relays.length === 0) throw new Error("the notify server reads wraps and watches from relays: the public configuration names none");
  return { relays: config.relays, chainId: config.chain.id, rpc: config.chain.rpcUrls[0]!, cores, ...(config.tip && config.cores.canonical ? { tip: { address: config.tip, core: config.cores.canonical } } : {}), ...(config.lists?.length ? { lists: config.lists.map(({ node, community, name }) => ({ node, community, ...(name ? { name } : {}) })) } : {}) };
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

/**
 * The sponsor server's settings (apps/sponsor/src/config.ts) from the public configuration: its chain,
 * RPCs, Core and Privy's app, and the site's domain, for which a Farcaster mini app's Quick Auth tokens are made.
 */
export function sponsorSettingsOf(config: PublicConfig): { chainId: number; rpcUrls: string[]; core: string; privyAppId: string; miniAppDomain: string } {
  if (!config.cores.canonical) throw new Error("the sponsor server pays for calls to one Core: the public configuration names none");
  if (!config.privy) throw new Error("the sponsor server knows people by their Privy login: the public configuration has none");
  return { chainId: config.chain.id, rpcUrls: config.chain.rpcUrls, core: config.cores.canonical, privyAppId: config.privy.appId, miniAppDomain: new URL(config.site).host };
}

/** The sponsor server's folder (apps/web/sponsor on Vercel): apps/sponsor bundled for Node.js by Bun, and sponsor.json. */
export async function buildSponsor(configFile: string, outDir: string): Promise<void> {
  const config = JSON.parse(readFileSync(configFile, "utf8")) as PublicConfig;
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const built = await Bun.build({
    entrypoints: [join(SPONSOR_SRC, "src/function-entry.ts")],
    target: "node",
    format: "esm",
    outdir: outDir,
    naming: { entry: "handler.mjs", chunk: "[name]-[hash].mjs" },
    conditions: ["source"],
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
  });
  if (!built.success) throw new Error(`the sponsor server's function did not bundle: ${built.logs.map(String).join("\n")}`);
  writeFileSync(join(outDir, "sponsor.json"), formatJson(sponsorSettingsOf(config)));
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

/** The same for the sponsor function. */
export async function stageSponsor(configFile: string, webDir: string): Promise<void> {
  await buildSponsor(configFile, join(webDir, SPONSOR_DIR));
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

/** What a site's vercel.json should be for a fresh build of it in `outDir`. */
export function expectedVercelJson(outDir: string, configFile: string, name: SiteName = "main") {
  const config = JSON.parse(readFileSync(configFile, "utf8")) as PublicConfig;
  return vercelJson(config, readFileSync(join(outDir, "exit.html"), "utf8"), name);
}

export function formatJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

async function build(name: SiteName): Promise<number> {
  console.log(`vercel: bun ${Bun.version}`);
  const wrong = bunProblem() ?? projectProblem(name);
  if (wrong) {
    console.error(`vercel: ${wrong}`);
    return 1;
  }
  const { root } = SITES[name];
  const folder = rootOf(name);
  const out = join(folder, VERCEL_OUT);
  rmSync(out, { recursive: true, force: true });
  const scratch = mkdtempSync(join(tmpdir(), "ahand-vercel-"));
  const configFile = writeSiteConfig(scratch, name);
  const config = JSON.parse(readFileSync(configFile, "utf8")) as PublicConfig;
  buildApp(configFile, out);
  const copy = copyRecordOf(out);
  const record = { ...buildRecord(out), copy };
  writeFileSync(join(out, "build.json"), formatJson(record));
  console.log(`vercel: the copy people keep is ${copy.file}, ${copy.bytes} bytes, sha256 ${copy.sha256}`);
  console.log(`vercel: built ${record.files.length} files into ${out}, hash ${record.hash}, commit ${record.commit ?? "unknown"}${record.dirty ? " (dirty)" : ""}`);
  const functionDir = join(folder, FUNCTION_DIR);
  await buildFunction(configFile, out, functionDir);
  console.log(`vercel: the view server's function bundled into ${functionDir} for ${FUNCTION_ENTRY}`);
  if (notifyOn(config)) {
    const notifyDir = join(folder, NOTIFY_DIR);
    await buildNotify(configFile, notifyDir);
    console.log(`vercel: the notify server's function bundled into ${notifyDir} for ${NOTIFY_ENTRY}`);
  }
  if (countOn(config)) {
    const countDir = join(folder, COUNT_DIR);
    await buildCount(out, countDir);
    console.log(`vercel: the count server's function bundled into ${countDir} for ${COUNT_ENTRY}`);
  }
  if (sponsorOn(config)) {
    const sponsorDir = join(folder, SPONSOR_DIR);
    await buildSponsor(configFile, sponsorDir);
    console.log(`vercel: the sponsor server's function bundled into ${sponsorDir} for ${SPONSOR_ENTRY}`);
  }
  const want = { "vercel.json": formatJson(expectedVercelJson(out, configFile, name)), ...functionFiles(config) };
  rmSync(scratch, { recursive: true, force: true });
  const stale = Object.entries(want).filter(([path, text]) => !existsSync(join(folder, path)) || readFileSync(join(folder, path), "utf8") !== text);
  if (stale.length > 0) {
    console.error(`vercel: ${stale.map(([path]) => `${root}/${path}`).join(", ")} is not what this build needs (its headers or its function would not match the pages). Run: bun apps/web/deploy.ts write`);
    return 1;
  }
  return 0;
}

function write(name: SiteName): void {
  const scratch = mkdtempSync(join(tmpdir(), "ahand-vercel-"));
  try {
    const configFile = writeSiteConfig(scratch, name);
    buildApp(configFile, join(scratch, "dist"), join(scratch, "vite"));
    const config = JSON.parse(readFileSync(configFile, "utf8")) as PublicConfig;
    for (const [path, text] of Object.entries({ "vercel.json": formatJson(expectedVercelJson(join(scratch, "dist"), configFile, name)), ...functionFiles(config) })) {
      const file = join(rootOf(name), path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text);
      console.log(`vercel: wrote ${file}`);
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

async function main(argv: string[]): Promise<number> {
  const [command, name = "main", ...rest] = argv;
  if (command === "build" && name in SITES && rest.length === 0) return build(name as SiteName);
  if (command === "write" && argv.length === 1) {
    for (const each of Object.keys(SITES) as SiteName[]) write(each);
    return 0;
  }
  console.error("usage: bun apps/web/deploy.ts build [test] | write");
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
