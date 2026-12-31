import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { getTransformedRoutes } from "@vercel/routing-utils";
import { newChatKey, signWatch, storeBlobs, wrapEnvelope } from "@ahand/deliver";
import { fromBase64Url, refundCall, toText } from "@ahand/sdk";
import { ANVIL_KEYS, startChain, type Chain } from "@ahand/sdk/testing";

import { isolate } from "@ahand/card";
import { viewTokensOf, tokensOf } from "../../view/src/config.ts";
import { viewFunction, type FunctionConfig } from "../../view/src/function.ts";
import { metaOf, pngSize, raiseHand, send, unescape, USD, type RaiseOptions } from "../../view/tests/hands.ts";
import { connectSourcesOf, contentSecurityPolicy, inlineScriptHashes as staticHashes } from "../../../infra/stand/static.ts";
import { appCsp, appHeaders, PRIVY_CSP } from "../csp.ts";
import { readRecord } from "../keep/logic.ts";
import { buildRecord } from "../../../tools/manifest.ts";
import {
  APP_PATHS,
  buildApp,
  BUN,
  bunProblem,
  copyFunction,
  COUNT_DETAILS,
  COUNT_DIR,
  COUNT_ENTRY,
  COUNT_URL,
  SPONSOR_DIR,
  SPONSOR_ENTRY,
  SPONSOR_URL,
  exitProblem,
  expectedVercelJson,
  formatJson,
  FUNCTION_DIR,
  FUNCTION_ENTRY,
  FUNCTION_URL,
  functionFileList,
  functionFiles,
  MIN_BUN,
  NOTIFY_DIR,
  NOTIFY_ENTRY,
  NOTIFY_PATHS,
  NOTIFY_URL,
  PUBLIC_CONFIG,
  publicConfig,
  projectProblem,
  stageCount,
  stageSponsor,
  stageFunction,
  stageNotify,
  PUBLIC_NETWORKS,
  REPO_ROOT,
  siteAddress,
  siteConfig,
  rootOf,
  vercelFileOf,
  vercelJson,
  writeSiteConfig,
} from "../deploy.ts";
import { HANDY_CALLS, handyPath } from "../src/config/schema.ts";
import { handyProxy } from "../vite.shared.ts";
import { LIMITED_AGAIN_MS } from "../../notify/src/notify.ts";
import { vapidOf } from "../../notify/src/push.ts";
import { aHandCoreAbi } from "@ahand/abi";
import { encodeAbiParameters, encodeEventTopics, getAbiItem, type Address, type Hex } from "viem";

/**
 * apps/web/vercel.json, the public test deployment's settings (apps/web/deploy.ts): Vercel reads
 * it before it builds, so its headers are literal. Here a fresh public build is made and the file
 * must be exactly what that build needs: the headers the stand's static server sends for the same
 * configuration, exit.html's own script hash, and routes that Vercel's own route compiler
 * (@vercel/routing-utils) turns into: app paths to index.html, files as they are, a missing file a 404,
 * and a Hand's address and its card to the view server's Vercel Function (apps/web/api/view.mjs).
 *
 * The function itself is called here as Vercel's Node.js runtime calls it, with a web Request:
 * `viewFunction` against a chain of its own (anvil on VERCEL_TEST_PORT, else a free port) with
 * Hands raised through the SDK, and the built bundle traced with Vercel's own tracer (@vercel/nft,
 * as @vercel/node runs it, plus `includeFiles`), copied out alone and loaded by `node` (NODE_BIN).
 */

const scratch = mkdtempSync(join(tmpdir(), "ahand-vercel-test-"));
const dist = join(scratch, "dist");
const configFile = writeSiteConfig(join(scratch, "config"));
const config = JSON.parse(readFileSync(configFile, "utf8"));
const VERCEL_ROOT = rootOf("main");
const vercel = JSON.parse(readFileSync(vercelFileOf("main"), "utf8"));
/** The configuration's bundler: both networks pay gas in USDC. */
const bundlerOf = (): { bundler?: string } => (config.gas ? { bundler: config.gas.bundler } : {});
/** The nodes of the open lists the public configuration names, if it names any. */
const listsOf = () => (config.lists?.length ? { lists: config.lists.map((list: { node: string }) => list.node) } : {});
/** Whether aHand pays the gas of Hands with no reward there: its pages then ask Farcaster's token server. */
const sponsorOf = () => (config.sponsor ? { sponsor: true } : {});
/** The app's headers for the public configuration: its RPCs, relays, bundler if it names one, and Privy (email), which it has. */
const appOf = () => appHeaders({ rpcUrls: config.chain.rpcUrls, relays: config.relays, privy: true, keep: true, ...bundlerOf(), names: config.names.resolver, ...listsOf(), ...sponsorOf() });

beforeAll(() => {
  buildApp(configFile, dist, join(scratch, "vite"));
}, 120_000);

afterAll(() => rmSync(scratch, { recursive: true, force: true }));

type Route = { src?: string; dest?: string; headers?: Record<string, string>; continue?: boolean; check?: boolean; status?: number; handle?: string };

/**
 * One request through Vercel's routes as it applies them: header rules, then the filesystem, then
 * rewrites. A rewrite to the function's URL ends there (`fn`): Vercel then calls the function with
 * the request as it came (path and query unchanged; the rewrite names no parameter to add).
 */
function serve(path: string, settings: unknown = vercel, folder: string = dist): { status: number; file?: string; fn?: true; notify?: true; count?: true; upstream?: string; headers: Record<string, string> } {
  const { routes, error } = getTransformedRoutes(settings as typeof vercel) as { routes: Route[] | null; error: unknown };
  if (error || !routes) throw new Error(`Vercel refuses the routes: ${JSON.stringify(error)}`);
  const isFile = (p: string) => {
    const file = join(folder, decodeURIComponent(p));
    return existsSync(file) && statSync(file).isFile() ? file : undefined;
  };
  const headers: Record<string, string> = {};
  let afterFs = false;
  for (const route of routes) {
    if (route.handle === "filesystem") {
      afterFs = true;
      const file = isFile(path);
      if (file) return { status: 200, file, headers };
      continue;
    }
    if (!route.src || !new RegExp(route.src).test(path)) continue;
    if (route.status) return { status: route.status, headers: { ...headers, ...route.headers } };
    if (route.headers && route.continue) Object.assign(headers, route.headers);
    if (afterFs && route.dest) {
      if (route.dest === FUNCTION_URL) return { status: 200, fn: true, headers };
      if (route.dest === NOTIFY_URL) return { status: 200, notify: true, headers };
      if (route.dest === COUNT_URL) return { status: 200, count: true, headers };
      // A rewrite to another site: Vercel answers with what that site sends, under this site's origin.
      if (/^https?:\/\//.test(route.dest)) return { status: 200, upstream: path.replace(new RegExp(route.src), route.dest), headers };
      const file = isFile(route.dest.split("?")[0]!);
      if (file) return { status: 200, file, headers };
    }
  }
  return { status: 404, headers };
}

/** What a build may write under `@supports (color: color-mix(…))`, without its spaces: the reset's hint colour and nothing else. */
const KNOWN_UNDER_SUPPORTS = ["::placeholder{color:color-mix(inoklab,currentcolor50%,transparent)}"];

/** Every block of `css` whose prelude matches `condition`, as [where it starts, where its body starts, where it ends]. */
function blocks(css: string, condition: RegExp): [number, number, number][] {
  const found: [number, number, number][] = [];
  let at = 0;
  for (;;) {
    const match = condition.exec(css.slice(at));
    if (!match) return found;
    const start = at + match.index;
    const open = css.indexOf("{", start);
    if (open < 0) return found;
    let depth = 0;
    let end = open;
    for (; end < css.length; end++) {
      if (css[end] === "{") depth++;
      else if (css[end] === "}" && --depth === 0) break;
    }
    found.push([start, open + 1, end]);
    at = end + 1;
  }
}

/** `css` without every block whose prelude matches `condition`: the at-rule, its braces and all inside them. */
function outside(css: string, condition: RegExp): string {
  let out = "";
  let at = 0;
  for (const [start, , end] of blocks(css, condition)) {
    out += css.slice(at, start);
    at = end + 1;
  }
  return out + css.slice(at);
}

/** What stands inside each block whose prelude matches `condition`. */
function under(css: string, condition: RegExp): string[] {
  return blocks(css, condition).map(([, body, end]) => css.slice(body, end));
}

describe("the test site (apps/test-site): the same commit on the test network, at its own address", () => {
  const testSite = { dist: join(scratch, "test-dist"), file: writeSiteConfig(join(scratch, "test-config"), "test") };
  const built = JSON.parse(readFileSync(testSite.file, "utf8"));
  const settings = JSON.parse(readFileSync(vercelFileOf("test"), "utf8"));

  beforeAll(() => {
    buildApp(testSite.file, testSite.dist, join(scratch, "test-vite"));
  }, 120_000);

  test("its vercel.json and its functions are exactly what a fresh build of it needs: bun apps/web/deploy.ts write", () => {
    expect(readFileSync(vercelFileOf("test"), "utf8")).toBe(formatJson(expectedVercelJson(testSite.dist, testSite.file, "test")));
    const files = functionFiles(built);
    expect(readdirSync(join(rootOf("test"), "api")).sort()).toEqual(Object.keys(files).map((path) => path.replace("api/", "")).sort());
    for (const [path, text] of Object.entries(files)) expect(readFileSync(join(rootOf("test"), path), "utf8")).toBe(text);
  });

  test("it is on the test network whatever the site itself is on, at an address of its own", () => {
    expect(built.chain.id).toBe(84532);
    expect(built.site).toBe(siteAddress("test"));
    expect(siteAddress("test")).not.toBe(siteAddress("main"));
    expect(settings.buildCommand).toBe(`${vercel.buildCommand} test`);
    const index = readFileSync(join(testSite.dist, "index.html"), "utf8");
    expect(metaOf(index, "og:url")?.startsWith(siteAddress("test"))).toBe(true);
    expect(metaOf(index, "og:image")?.startsWith(`${siteAddress("test")}/og/site.png`)).toBe(true);
  });

  test("it builds main and no branch, and asks search engines to leave every page of it out; the site itself does neither", () => {
    expect(settings.git).toEqual({ deploymentEnabled: { "**": false, main: true } });
    for (const path of ["/", "/12", "/og/12.png", "/exit.html", "/ahand.html"]) expect({ path, robots: serve(path, settings, testSite.dist).headers["X-Robots-Tag"] }).toEqual({ path, robots: "noindex" });
    expect(vercel.git).toBeUndefined();
    expect(serve("/").headers["X-Robots-Tag"]).toBeUndefined();
  });

  test("the Farcaster manifest, signed for one address, is in the site's build and not in the test site's", () => {
    expect(new URL(JSON.parse(readFileSync(join(dist, ".well-known/farcaster.json"), "utf8")).miniapp.homeUrl).origin).toBe(siteAddress("main"));
    expect(existsSync(join(testSite.dist, ".well-known/farcaster.json"))).toBe(false);
  });

  test("it has no function that needs a key or a store: no notifications, no counts, and no paying of gas unless its network's configuration says so", () => {
    expect(Object.keys(settings.functions)).toEqual([FUNCTION_ENTRY, ...(built.sponsor === true ? [SPONSOR_ENTRY] : [])]);
    expect(serve("/api/notify/ready", settings, testSite.dist).notify).toBeUndefined();
    expect(serve("/api/count", settings, testSite.dist).count).toBeUndefined();
    expect(serve("/84532/12", settings, testSite.dist).fn).toBe(true);
  });

  test("it pays for free Hands, in test ether, only where its network's configuration says so", () => {
    const sepolia = JSON.parse(readFileSync(join(REPO_ROOT, "apps/web/src/config/base-sepolia.json"), "utf8")) as { sponsor?: boolean };
    expect(built.sponsor).toBe(sepolia.sponsor);
    expect(existsSync(join(rootOf("test"), SPONSOR_ENTRY))).toBe(sepolia.sponsor === true);
    const exit = readFileSync(join(testSite.dist, "exit.html"), "utf8");
    const on = vercelJson({ ...built, sponsor: true }, exit, "test");
    expect(Object.keys(on.functions ?? {})).toEqual([FUNCTION_ENTRY, SPONSOR_ENTRY]);
    expect(Object.keys(functionFiles({ ...built, sponsor: true }))).toContain(SPONSOR_ENTRY);
  });
});

describe("the two sites name each other once they are on two networks", () => {
  // Base's record is a placeholder until Core is there, and a build for it stops: the settings beside it are what is held here.
  const recorded = JSON.parse(readFileSync(join(REPO_ROOT, "contracts/deployments", PUBLIC_NETWORKS.base.deployment), "utf8")).deployBlock > 0;

  test("on one network neither names the other, and the site's configuration is its network's at the site's address", () => {
    const { elsewhere, ...site } = siteConfig("main", "base-sepolia");
    expect(elsewhere).toBeUndefined();
    expect(site).toEqual({ ...publicConfig(join(REPO_ROOT, "apps/web/src/config/base-sepolia.json"), join(REPO_ROOT, "contracts/deployments/84532.json")), site: siteAddress("main") });
  });

  test("with the site on Base, the test site leads to it for Base's Hands", () => {
    expect(siteConfig("test", "base").elsewhere).toEqual({ chainId: 8453, site: siteAddress("main") });
    expect(siteConfig("test", "base-sepolia").elsewhere).toBeUndefined();
  });

  test.if(recorded)("and the site leads to the test site for the test network's", () => {
    expect(siteConfig("main", "base").elsewhere).toEqual({ chainId: 84532, site: siteAddress("test") });
  });
});

test("an address of the test site's stands once, in its network's configuration; what else names it follows", () => {
  const host = new URL(siteAddress("test")).host;
  const reserved = /^\s+""\|([a-z|]+)\)$/m.exec(readFileSync(join(REPO_ROOT, ".github/workflows/branch-domains.yml"), "utf8"))![1]!.split("|");
  expect(reserved).toContain(host.split(".")[0]!);
  expect(readFileSync(join(REPO_ROOT, "README.md"), "utf8")).toContain(`https://${host}`);
  expect(readFileSync(join(REPO_ROOT, "docs/public-test-deployment.md"), "utf8")).toContain(`https://${host}`);
});

test("a site is not built in the project that serves the other one's address, which a wrong Root Directory would do", () => {
  const [main, play] = [new URL(siteAddress("main")).host, new URL(siteAddress("test")).host];
  expect(projectProblem("main", play)).toContain("Set it to apps/test-site");
  expect(projectProblem("test", main)).toContain("Set it to apps/web");
  for (const production of [undefined, "ahand-test.vercel.app"]) for (const name of ["main", "test"] as const) expect(projectProblem(name, production)).toBeUndefined();
  expect(projectProblem("main", main)).toBeUndefined();
  expect(projectProblem("test", play)).toBeUndefined();
  // The build itself stops on it, before it makes anything.
  const run = spawnSync("bun", ["apps/web/deploy.ts", "build"], { cwd: REPO_ROOT, encoding: "utf8", timeout: 30_000, env: { ...process.env, VERCEL_PROJECT_PRODUCTION_URL: play } });
  expect({ status: run.status, said: run.stderr.trim() }).toEqual({ status: 1, said: `vercel: ${projectProblem("main", play)}` });
});

test("the site is built with the Bun that CI pins, so bun.lock installs frozen on both", () => {
  // Every job of the check workflow sets Bun up through this one action.
  const setup = readFileSync(join(import.meta.dir, "../../../.github/actions/setup/action.yml"), "utf8");
  expect(setup).toContain(`bun-version: ${BUN}`);
  const workflow = readFileSync(join(import.meta.dir, "../../../.github/workflows/check.yml"), "utf8");
  expect(workflow).not.toContain("setup-bun");
});

test("CI runs the very build each site's project runs", () => {
  const workflow = Bun.YAML.parse(readFileSync(join(REPO_ROOT, ".github/workflows/check.yml"), "utf8")) as { jobs: { site: { steps: { run?: string }[] } } };
  const runs = workflow.jobs.site.steps.map((step) => step.run);
  for (const name of ["main", "test"] as const) {
    const { buildCommand } = JSON.parse(readFileSync(vercelFileOf(name), "utf8")) as { buildCommand: string };
    expect(runs).toContain(buildCommand.replace(`cd ../.. && npx -y bun@${BUN}`, "bun"));
  }
});

describe("apps/web/vercel.json (the public test deployment)", () => {
  test("is exactly what a fresh public build needs: bun apps/web/deploy.ts write", () => {
    expect(readFileSync(vercelFileOf("main"), "utf8")).toBe(formatJson(expectedVercelJson(dist, configFile)));
  });

  test("builds the right app where Vercel serves it, with no gallery and no dev wallet", () => {
    expect(vercel.framework).toBeNull();
    expect(vercel.outputDirectory).toBe("dist");
    expect(vercel.installCommand).toBe(`cd ../.. && npx -y bun@${BUN} install --frozen-lockfile`);
    expect(vercel.buildCommand).toBe(`cd ../.. && npx -y bun@${BUN} apps/web/deploy.ts build`);
    expect(config.chain.local).toBe(false);
    expect(existsSync(join(dist, "gallery.html"))).toBe(false);
    const assets = readdirSync(join(dist, "assets"));
    for (const name of assets) {
      if (!name.endsWith(".js")) continue;
      expect(readFileSync(join(dist, "assets", name), "utf8")).not.toContain("test test test test test test test test test test test junk");
    }
  });

  test("an app page carries the headers the stand's static server sends for this configuration", () => {
    const connect = connectSourcesOf(config);
    expect(readFileSync(join(dist, "index.html"), "utf8").match(/<script\b(?![^>]*\bsrc=)[^>]*>[^<]/g)).toBeNull();
    // The stand's server has no Privy: without it, the policy is the stand's word for word.
    expect(appHeaders({ rpcUrls: config.chain.rpcUrls, relays: config.relays, ...bundlerOf(), names: config.names.resolver, ...listsOf(), ...sponsorOf() })["Content-Security-Policy"]).toBe(contentSecurityPolicy(connect, sponsorOf()));
    const app = appOf();
    for (const path of ["/", "/raise", "/84532/12/proof", "/84532/0x62b211df8cee1b1b30e2bc0e265dd22238c78251/12/proof", "/84532/abc", "/84532/12/", "/my/raised", "/my/84532/3", "/shake", "/give", "/thank", "/waiting", "/check", "/core", "/care/84532/1", "/print", "/limits", "/defaults", "/without-us", "/p/0x5B38Da6a701c568545dCfcB03FcB875f56beddC4", "/nowhere/at/all"]) {
      const answer = serve(path);
      expect({ path, status: answer.status, file: answer.file }).toEqual({ path, status: 200, file: join(dist, "index.html") });
      expect(answer.headers).toEqual(app);
    }
  });

  test("exit.html is served as built, with its own script's hash, any https RPC and data: fonts", () => {
    const html = readFileSync(join(dist, "exit.html"), "utf8");
    const answer = serve("/exit.html");
    expect(answer.file).toBe(join(dist, "exit.html"));
    expect(answer.headers["Content-Security-Policy"]).toBe(contentSecurityPolicy(connectSourcesOf(config), { inline: staticHashes(html), anyRpc: true }));
    expect(answer.headers["Referrer-Policy"]).toBe("no-referrer");
  });

  test("the copy people keep is served as built and states its own policy: its one script by hash, any https RPC, data: fonts, no Privy, no worker", () => {
    const html = readFileSync(join(dist, "ahand.html"), "utf8");
    const answer = serve("/ahand.html");
    expect(answer.file).toBe(join(dist, "ahand.html"));
    // The header adds only what a meta tag cannot say, so vercel.json does not move with the app's code.
    expect(answer.headers["Content-Security-Policy"]).toBe("frame-ancestors 'none'");
    expect(answer.headers["Referrer-Policy"]).toBe("no-referrer");
    expect(JSON.stringify(vercelJson(config, readFileSync(join(dist, "exit.html"), "utf8")))).not.toContain(staticHashes(html)[0]!);
    // The policy is the file's own, and with the header it is what the stand's server sends for the same file.
    const meta = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]*)"/)![1]!.replaceAll("&quot;", '"').replaceAll("&amp;", "&");
    expect(`${meta}; frame-ancestors 'none'`).toBe(contentSecurityPolicy(connectSourcesOf(config), { inline: staticHashes(html), anyRpc: true }));
    expect(meta).toContain("worker-src 'none'");
    expect(meta).not.toContain("privy");
    expect(html).toContain('<meta name="ahand-copy" content="1" />');
    expect(html).not.toContain("auth.privy.io");
    // One file: nothing of it is left at an address.
    expect(html).not.toMatch(/<script[^>]*\bsrc=|<link[^>]*rel="(?:stylesheet|modulepreload)"|["'`]\/assets\//);
  });

  test("gas in USDC: every page names the configuration's bundler, and only its origin", () => {
    // Both networks pay gas in USDC, each through its own chain's bundler.
    expect(config.gas).toEqual({ bundler: `https://public.pimlico.io/v2/${config.chain.id}/rpc` });
    for (const path of ["/raise", "/84532/12", "/exit.html"]) expect(serve(path).headers["Content-Security-Policy"]!.includes(" https://public.pimlico.io ")).toBe(config.gas !== undefined);
    expect(appCsp({ rpcUrls: config.chain.rpcUrls, relays: config.relays }, "header")).not.toContain("pimlico");
  });

  test("logging in through Privy: the app's pages name Privy's and WalletConnect's sources and nothing else of them; exit.html and the stand never do", () => {
    // Each network logs in through its own Privy app: Base's allows only the site's addresses and Farcaster's web client.
    expect(config.privy).toEqual(
      config.chain.id === 8453
        ? { appId: "clxza1y1i002l14812i4gmrq3", origins: ["https://ahand.in", "https://www.ahand.in", "https://farcaster.xyz"] }
        : { appId: "clt69jwp204btq1o3q72cupji", origins: ["https://ahand.in", "https://*.ahand.in", ...[3000, 3001, 3300, 3400, 3411, 5173].map((port) => `http://localhost:${port}`)] },
    );
    const page = serve("/raise").headers["Content-Security-Policy"]!;
    const plain = appCsp({ rpcUrls: config.chain.rpcUrls, relays: config.relays, keep: true, ...bundlerOf(), names: config.names.resolver, ...listsOf(), ...sponsorOf() }, "header");
    // Exactly two directives more, img-src and connect-src longer by Privy's sources; every other directive as before.
    expect(page).toBe(
      plain
        .replace("img-src 'self' data:", `img-src 'self' data: ${PRIVY_CSP.img.join(" ")}`)
        .replace(/connect-src ([^;]*)/, (_all, list: string) => `connect-src ${list} ${PRIVY_CSP.connect.join(" ")}; frame-src ${PRIVY_CSP.frame.join(" ")}; child-src ${PRIVY_CSP.frame.join(" ")}`),
    );
    expect(PRIVY_CSP.frame).toEqual(["https://auth.privy.io", "https://verify.walletconnect.com", "https://verify.walletconnect.org"]);
    expect(PRIVY_CSP.connect).toEqual(["https://auth.privy.io", "https://*.rpc.privy.systems", "wss://relay.walletconnect.com", "wss://relay.walletconnect.org", "wss://www.walletlink.org", "https://explorer-api.walletconnect.com"]);
    // No script, style or worker from Privy: its code ships in the app's own files.
    expect(page).toContain("script-src 'self';");
    // The one worker is the site's own (the public build keeps itself in the browser, keep/worker.ts).
    expect(page).toContain("worker-src 'self'");
    expect(page).toContain("img-src 'self' data: https://explorer-api.walletconnect.com;");
    // The built page's meta tag says the same (without frame-ancestors, which only works as a header).
    const meta = readFileSync(join(dist, "index.html"), "utf8").match(/<meta http-equiv="Content-Security-Policy" content="([^"]*)"/)![1]!.replaceAll("&quot;", '"').replaceAll("&amp;", "&");
    expect(meta).toBe(page.replace("; frame-ancestors https://farcaster.xyz", ""));
    // A Hand's address (the view server's function) carries the same policy as any other page.
    expect(serve("/84532/12").headers["Content-Security-Policy"]).toBe(page);
    // exit.html is the reader's own way out: no sign-in, so nothing of Privy, in its policy or its code.
    const exit = serve("/exit.html").headers["Content-Security-Policy"]!;
    expect(exit).not.toContain("privy");
    expect(exit).not.toContain("walletconnect");
    expect(exit).not.toContain("frame-src");
    expect(readFileSync(join(dist, "exit.html"), "utf8")).not.toContain("auth.privy.io");
    // Without privy in the configuration, nothing of Privy anywhere in vercel.json.
    const off = JSON.stringify(vercelJson({ ...config, privy: undefined }, readFileSync(join(dist, "exit.html"), "utf8")));
    expect(off).not.toContain("privy");
  });

  test("Privy's SDK is not on a page's first load: index.html loads none of it, the email connector loads it on first use", () => {
    const index = readFileSync(join(dist, "index.html"), "utf8");
    const loaded = [...index.matchAll(/(?:src|href)="\/assets\/([^"]+\.js)"/g)].map((match) => match[1]!);
    expect(loaded.length).toBeGreaterThan(0);
    for (const name of loaded) expect({ name, privy: readFileSync(join(dist, "assets", name), "utf8").includes("auth.privy.io") }).toEqual({ name, privy: false });
    const host = readdirSync(join(dist, "assets")).filter((name) => /^privy-host-.*\.js$/.test(name));
    expect(host.length).toBe(1);
  });

  test("files stay files; a missing file is a 404, never the index", () => {
    const script = readdirSync(join(dist, "assets")).find((name) => name.endsWith(".js"))!;
    const asset = serve(`/assets/${script}`);
    expect(asset.file).toBe(join(dist, "assets", script));
    expect(asset.headers["Cache-Control"]).toBe("public, max-age=31536000, immutable");
    expect(serve("/ahand-logo-dark.svg").file).toBe(join(dist, "ahand-logo-dark.svg"));
    // Vercel puts the /assets/ rule's year on its own 404 too, so a file missing there is the function's, whose no-store stands over the rule (apps/view/tests/function.test.ts).
    expect(serve("/assets/gone.js").fn).toBe(true);
    expect(serve("/build.json").status).toBe(404); // in this scratch build; Vercel's build writes it (next test)
    expect(serve("/favicon.ico").status).toBe(404);
  });

  test("the worker carries the sha256 of every kept file /build.json names, and of nothing else, so its store answers with those bytes alone", () => {
    const record = readRecord(buildRecord(dist));
    if (!record) throw new Error("the build's record names no index.html and no packs");
    const worker = readFileSync(join(dist, "sw.js"), "utf8");
    const packs = new Set(record.packs.map((pack) => pack.sha256));
    const named = new Set([...worker.matchAll(/[0-9a-f]{64}/g)].map((match) => match[0]).filter((hex) => !packs.has(hex) && !worker.includes(`kept~${hex}`)));
    expect(record.files.length).toBeGreaterThan(100);
    expect([...named].sort()).toEqual([...new Set(record.files.map((file) => file.sha256))].sort());
    for (const file of record.files) expect(worker).toContain(JSON.stringify(file.path));
  });

  test("Core's real deployment file, once there, gives the build its block, commit and dirty flag, and must name the same Core", () => {
    const base = JSON.parse(readFileSync(PUBLIC_CONFIG, "utf8"));
    const deployment = {
      chainId: base.chain.id, core: base.cores.canonical, factory: base.deployment.factory, salt: base.deployment.salt,
      initcodeHash: base.deployment.initcodeHash, runtimeHash: `0x${"ab".repeat(32)}`, deployBlock: 61_400_000, tokens: [],
      forwarder: null, accountFactory: null, commit: "c5f6ae0".padEnd(40, "0"), dirty: false,
      solc: "0.8.39", optimizerRuns: 200, evmVersion: "prague", oz: "5.6.1",
    };
    const file = join(scratch, `${base.chain.id}.json`);
    writeFileSync(file, JSON.stringify(deployment));
    const merged = publicConfig(PUBLIC_CONFIG, file) as { deployment: { deployBlock: number; commit: string; dirty: boolean } };
    expect(merged.deployment).toEqual({ ...base.deployment, deployBlock: 61_400_000, commit: deployment.commit, dirty: false });
    writeFileSync(file, JSON.stringify({ ...deployment, core: "0x0000000000000000000000000000000000000001" }));
    expect(() => publicConfig(PUBLIC_CONFIG, file)).toThrow(/names Core/);
    expect(publicConfig(PUBLIC_CONFIG, join(scratch, "none.json"))).toEqual(base);
  });

  test("a configuration the app would refuse at its start stops the build: a mistyped entry of the Hands it does not show", () => {
    const base = JSON.parse(readFileSync(PUBLIC_CONFIG, "utf8"));
    const file = join(scratch, "listed.json");
    const none = join(scratch, "none.json");
    const listing = (entry: string) => (writeFileSync(file, JSON.stringify({ ...base, notShown: [entry] })), file);
    expect(publicConfig(listing("/12"), none)).toMatchObject({ notShown: ["/12"] });
    for (const wrong of [`/${base.chain.id}/12`, "12", "https://ahand.in/12", "/12?d=AAAA"]) {
      expect(() => publicConfig(listing(wrong), none)).toThrow(/notShown\[0\] must be a Hand's path/);
    }
  });

  test("a Bun older than 1.3.2 stops the build, and so does an exit.html that names a file it does not carry", () => {
    // Bun 1.2.x installs bun.lock hoisted: the build passes, but exit.html keeps url(../node_modules/@fontsource…).
    expect(bunProblem("1.2.23")).toContain(`older than ${MIN_BUN}`);
    expect(bunProblem("1.3.1")).toBeDefined();
    expect(bunProblem("1.3.2")).toBeUndefined();
    expect(bunProblem("1.4.4")).toBeUndefined();
    expect(bunProblem()).toBeUndefined();
    expect(exitProblem(readFileSync(join(dist, "exit.html"), "utf8"))).toBeUndefined();
    expect(readFileSync(join(dist, "exit.html"), "utf8")).toContain("data:font/woff2");
    expect(exitProblem("<style>@font-face{src:url(../node_modules/@fontsource/ibm-plex-mono/files/x.woff2)}</style>")).toMatch(/does not carry/);
    expect(exitProblem("<style>@font-face{src:url('../fonts/x.woff2')}</style>")).toMatch(/does not carry/);
    expect(exitProblem("<script>import('/node_modules/x.js')</script>")).toMatch(/node_modules/);
  });

  test("the built stylesheets are for browsers phones still run: no color-mix() a browser without it would meet, and no width condition written as a range", () => {
    // Every stylesheet the build wrote, and what exit.html and index.html carry inline.
    const sheets: [string, string][] = readdirSync(join(dist, "assets"))
      .filter((name) => name.endsWith(".css"))
      .map((name): [string, string] => [name, readFileSync(join(dist, "assets", name), "utf8")]);
    for (const page of ["exit.html", "index.html"]) {
      const inline = [...readFileSync(join(dist, page), "utf8").matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((found) => found[1]!).join("\n");
      if (inline) sheets.push([page, inline]);
    }
    expect(sheets.length).toBeGreaterThan(1);
    expect(sheets.some(([name]) => name === "exit.html")).toBe(true);
    for (const [name, css] of sheets) {
      // What stands under `@supports (color: color-mix(…))` is read only by a browser that has it,
      // and a browser without it keeps what stands before the block. That is right for one thing
      // only: the reset's hint colour, which components.css sets as a token for everyone. Any
      // other rule under that condition would be a see-through colour with a solid one behind it,
      // which is the very fault this test is for, so the blocks are named, not waved through.
      const SUPPORTS = /@supports\s*\(\s*color\s*:\s*color-mix\(/i;
      const strangers = under(css, SUPPORTS).filter((body) => !KNOWN_UNDER_SUPPORTS.includes(body.replace(/\s+/g, "")));
      expect(strangers.map((body) => `${name}: ${body.slice(0, 160)}`)).toEqual([]);
      const mixes = (outside(css, SUPPORTS).match(/[^{};]{0,60}color-mix\([^;}]{0,80}/gi) ?? []).map((found) => `${name}: ${found.trim()}`);
      expect(mixes).toEqual([]);
      const ranges = (css.match(/@media[^{]*\(\s*(?:width|height)\s*[<>]=?[^{]*/gi) ?? []).map((found) => `${name}: ${found.trim()}`);
      expect(ranges).toEqual([]);
    }
    expect(sheets.some(([, css]) => /@media[^{]*\(min-width:/.test(css))).toBe(true);
    // The helpers themselves: a block under the condition is cut whole, nested braces and all, and its inside is what `under` gives.
    expect(under("a{b:c}@supports (color:color-mix(in lab, red, red)){x{y:z}}@supports (color:color-mix(in lab, red, red)){p{q:r}s{t:u}}", /@supports\s*\(\s*color\s*:\s*color-mix\(/i)).toEqual(["x{y:z}", "p{q:r}s{t:u}"]);
    expect(outside("a{color:red}@supports (color:color-mix(in lab, red, red)){b{color:color-mix(in srgb,red,blue)}c{d:e}}f{g:h}", /@supports\s*\(\s*color\s*:\s*color-mix\(/i)).toBe("a{color:red}f{g:h}");
  });

  test("build.json is a file, never the index, and is asked for fresh", () => {
    const rule = vercel.headers.find((h: { source: string }) => h.source === "/build.json");
    expect(rule.headers).toEqual([{ key: "Cache-Control", value: "no-cache" }]);
  });

  test("the push worker is a file of the build, in its own folder, asked for fresh as sw.js is, and the manifest beside the page", () => {
    expect(serve("/push/site/sw.js").file).toBe(join(dist, "push/site/sw.js"));
    expect(vercel.headers.find((h: { source: string }) => h.source === "/push/site/sw.js").headers).toEqual([{ key: "Cache-Control", value: "no-cache" }]);
    expect(serve("/manifest.webmanifest").file).toBe(join(dist, "manifest.webmanifest"));
    expect(readFileSync(join(dist, "index.html"), "utf8")).toContain('<link rel="manifest" href="/manifest.webmanifest" />');
  });
});

describe("link previews: a Hand's address and its card reach the view server's Vercel Function", () => {
  // A Hand's number alone (the site's chain), after another chain, after a Core; a bare link's /h/; a short link's 16-character card key and 12-character open key.
  const HANDS = ["/12", "/84532/12", "/0x62b211df8cee1b1b30e2bc0e265dd22238c78251/12", "/84532/0x62b211df8cee1b1b30e2bc0e265dd22238c78251/12", "/84532/0x62B211DF8CEE1B1B30E2BC0E265DD22238C78251/12", "/31337/1", "/1/99", "/h", "/h/", "/AAECAwQFBgcICQoL", "/AAECAwQFBgcI"];
  const CARDS = ["/og/generic.png", "/og/site.png", "/og/12.png", "/og/84532/12.png", "/og/84532/0x62b211df8cee1b1b30e2bc0e265dd22238c78251/12.png", "/og/AAECAwQFBgcICQoL.png", "/og/AAECAwQFBgcI.png"];

  test("the function's files are exactly what the generator writes, and the configuration says previews", () => {
    for (const [path, text] of Object.entries(functionFiles(config))) expect(readFileSync(join(VERCEL_ROOT, path), "utf8")).toBe(text);
    expect(readFileSync(join(VERCEL_ROOT, FUNCTION_ENTRY), "utf8")).toContain(`export { default } from "../${FUNCTION_DIR}/handler.mjs";`);
    expect(JSON.parse(readFileSync(join(VERCEL_ROOT, "api/package.json"), "utf8"))).toEqual({ private: true, type: "module", engines: { node: "24.x" } });
    expect(config.previews).toBe(true);
    expect(vercel.functions).toEqual({ [FUNCTION_ENTRY]: { includeFiles: `${FUNCTION_DIR}/**`, maxDuration: 10 }, [NOTIFY_ENTRY]: { includeFiles: `${NOTIFY_DIR}/**`, maxDuration: 60 }, [COUNT_ENTRY]: { includeFiles: `${COUNT_DIR}/**`, maxDuration: 5 }, ...(config.sponsor ? { [SPONSOR_ENTRY]: { includeFiles: `${SPONSOR_DIR}/**`, maxDuration: 30 } } : {}) });
  });

  test("Vercel's route compiler sends Hands' addresses and cards to the function, with the app's headers; everything else stays as before", () => {
    const app = appOf();
    for (const path of [...HANDS, ...CARDS]) {
      const answer = serve(path);
      expect({ path, status: answer.status, fn: answer.fn }).toEqual({ path, status: 200, fn: true });
      expect(answer.headers).toEqual(app);
    }
    // A mark a sentence put after the link, as typed or as a browser escapes it, does not stop it.
    for (const path of HANDS.filter((hand) => hand !== "/h/").flatMap((hand) => [".", ",", "...", "!", ")", ".)", "%22", ".%C2%BB", "%E2%80%9D."].map((mark) => hand + mark))) {
      expect({ path, status: serve(path).status, fn: serve(path).fn }).toEqual({ path, status: 200, fn: true });
    }
    // The build's own files, and files that are not there, are nobody's link.
    for (const path of ["/sw.js", "/exit.html", "/ahand.html"]) expect(serve(path).file).toBe(join(dist, path.slice(1)));
    for (const path of ["/missing.js", "/AAECAwQFBgcI.js", "/12.png"]) expect({ path, status: serve(path).status }).toEqual({ path, status: 404 });
    // Not a Hand's address: the app as built, or a 404 for a file that is not there.
    for (const path of ["/", "/raise", "/84532/12/proof", "/84532/12/", "/84532/0x65ac/12", "/84532/-1", "/og", "/og/84532/12", "/h/x"]) {
      expect({ path, ...serve(path) }).toMatchObject({ path, status: 200, file: join(dist, "index.html") });
    }
    for (const path of ["/og/84532/12.jpg", "/og/whatever.png", "/og/84532/12/proof.png", "/og/generic.png.map"]) expect({ path, status: serve(path).status }).toEqual({ path, status: 404 });
    // A file of the build is never the function's, whatever its name.
    expect(serve("/index.html").file).toBe(join(dist, "index.html"));
  });

  test("a static-only host (previews false) has no function and no rewrite to it", () => {
    const exit = readFileSync(join(dist, "exit.html"), "utf8");
    const off = vercelJson({ ...config, previews: false, handy: null, notify: false, count: false, sponsor: false }, exit);
    expect(off.rewrites).toEqual([{ source: APP_PATHS, destination: "/index.html" }]);
    expect("functions" in off).toBe(false);
    const on = vercelJson({ ...config, previews: undefined, handy: null, notify: undefined, count: undefined }, exit);
    expect(on.rewrites.map((rule) => rule.destination)).toEqual([FUNCTION_URL, FUNCTION_URL, FUNCTION_URL, "/index.html"]);
  });

  test("with Handy, the site passes on only the calls the app makes, /api/handy/ask and /api/handy/rate, to Handy's /api/ask and /api/rate, before the app's own paths", () => {
    const exit = readFileSync(join(dist, "exit.html"), "utf8");
    const rules = vercelJson({ ...config, previews: false, notify: false, count: false, handy: { origin: "https://handy.example/any" } }, exit).rewrites;
    expect(rules).toEqual([
      { source: "/api/handy/ask", destination: "https://handy.example/api/ask" },
      { source: "/api/handy/rate", destination: "https://handy.example/api/rate" },
      { source: APP_PATHS, destination: "/index.html" },
    ]);
  });

  test("what Handy answers is never a page of the app's site: a sandbox with nothing allowed, and a file to save", () => {
    for (const path of [...HANDY_CALLS.map(handyPath), "/api/handy/evil.html", "/api/handy/"]) {
      const headers = serve(path).headers;
      expect({ path, csp: headers["Content-Security-Policy"], disposition: headers["Content-Disposition"] }).toEqual({ path, csp: "sandbox; default-src 'none'", disposition: "attachment" });
    }
    // The app's own pages keep their policy.
    expect(serve("/raise").headers["Content-Security-Policy"]).toContain("script-src 'self'");
    const exit = readFileSync(join(dist, "exit.html"), "utf8");
    const without = vercelJson({ ...config, handy: null }, exit).headers.map((rule) => rule.source);
    expect(without).not.toContain("/api/handy/(.*)");
  });

  test("nothing else of Handy's server is served from the app's site, where a page of it would run with the app's rights", () => {
    const handy = new URL(config.handy.origin).origin;
    const external = (vercel.rewrites as { source: string; destination: string }[]).filter((rule) => /^https?:\/\//.test(rule.destination));
    expect(external).toEqual(HANDY_CALLS.map((call) => ({ source: handyPath(call), destination: `${handy}/api/${call}` })));
    // Through Vercel's own route compiler: each call reaches Handy, and no other path does.
    for (const call of HANDY_CALLS) expect(serve(handyPath(call)).upstream).toBe(`${handy}/api/${call}`);
    for (const path of ["/api/handy/evil.html", "/api/handy/ask/more", "/api/handy/asked", "/api/handy/rate.html", "/api/handy/", "/api/handy", "/api/handy/blob/x.svg", "/api/ask"]) {
      expect({ path, upstream: serve(path).upstream }).toEqual({ path, upstream: undefined });
    }
    // The dev server and `vite preview` pass on the same calls and nothing else.
    const proxy = Object.entries(handyProxy(configFile)!);
    const passed = (path: string) => proxy.filter(([key]) => new RegExp(key).test(path)).map(([, rule]) => `${rule.target}${rule.rewrite(path)}`);
    for (const call of HANDY_CALLS) {
      expect(passed(handyPath(call))).toEqual([`${handy}/api/${call}`]);
      expect(passed(`${handyPath(call)}?x=1`)).toEqual([`${handy}/api/${call}?x=1`]);
    }
    for (const path of ["/api/handy/evil.html", "/api/handy/ask/more", "/api/handy/asked", "/api/handy/", "/api/handy"]) expect({ path, passed: passed(path) }).toEqual({ path, passed: [] });
    // These are the calls the app's code makes: every path to Handy written in it as a string (fetch takes a literal, tests/guards/secrets.test.ts).
    const written = spawnSync("git", ["grep", "-ohE", "[\"'`]/api/handy[^\"'`]*", "--", "src", ":!src/config/schema.ts"], { cwd: join(import.meta.dirname, ".."), encoding: "utf8" }).stdout;
    expect([...new Set(written.trim().split("\n").map((found) => found.slice(1)))].sort()).toEqual(HANDY_CALLS.map(handyPath).sort());
  });
});

describe("the view server's Vercel Function, called with Requests as Vercel's Node.js runtime calls it", () => {
  const SITE = "https://ahand.in";
  const raiser = ANVIL_KEYS[1]!;
  let chain: Chain;
  let handle: (request: Request) => Promise<Response>;
  let index: string;
  const raise = (opts: RaiseOptions) => raiseHand(chain, SITE, raiser, opts);
  const call = async (path: string, init: RequestInit = {}) => {
    const response = await handle(new Request(`${SITE}${path}`, init));
    const bytes = new Uint8Array(await response.arrayBuffer());
    return { response, status: response.status, bytes, text: new TextDecoder().decode(bytes), header: (name: string) => response.headers.get(name) };
  };
  /**
   * The page with the preview tags taken out and the built title put back: must be index.html
   * byte for byte once the site's own card the build wrote into it is taken out the same way.
   */
  const untagged = (page: string) =>
    page.replace(/ {4}<meta (?:property|name)="[^"]*" content="[^"]*" \/>(?:\n {4}<meta (?:property|name)="[^"]*" content="[^"]*" \/>)*\n {2}(?=<\/head>)/, "").replace(/<title>[\s\S]*?<\/title>/, "<title>aHand</title>");
  const GENERIC_TITLE = "Someone raised a hand.";

  beforeAll(async () => {
    chain = await startChain(process.env.VERCEL_TEST_PORT ? { port: Number(process.env.VERCEL_TEST_PORT) } : {});
    index = readFileSync(join(dist, "index.html"), "utf8");
    // The view server reads the test chain through its client; everything else is the public configuration's,
    // so the CSP it writes is the one vercel.json sends for the same path.
    const fn: FunctionConfig = { rpc: config.chain.rpcUrls[0], rpcs: config.chain.rpcUrls, chainId: chain.chainId, trusted: [chain.core], canonical: chain.core, relays: config.relays, privy: true, keep: true, ...bundlerOf(), names: config.names.resolver, ...listsOf(), ...sponsorOf(), tokens: tokensOf(viewTokensOf(chain.tokens)) };
    handle = viewFunction(fn, index, { client: chain.client, previewTtlMs: 0 });
  }, 60_000);

  afterAll(async () => {
    await chain?.stop();
  });

  test("index.html as built carries the site's own card, which the function replaces on a Hand's address", () => {
    expect(metaOf(index, "og:title")).toBe("aHand");
    expect(metaOf(index, "og:description")).toStartWith("Ask for what you need and put a reward on it.");
    expect(metaOf(index, "og:image")).toBe(`${config.site}/og/site.png`);
    expect(index.match(/property="og:title"/g)).toHaveLength(1);
  });

  test("an unlisted Hand's address: index.html as built with the Hand's tags, the static site's headers, no-cache", async () => {
    const title = "Looking for a sublet in Yerevan for June";
    const { before } = await raise({ mode: "unlisted", title, content: "Two rooms, near the metro. Hidden from robots.", reward: 40n * USD });
    expect(before).toMatch(/^\/\d+\?d=[A-Za-z0-9_-]+$/);
    const page = await call(before);
    expect(page.status).toBe(200);
    expect(unescape(metaOf(page.text, "og:title"))).toBe(isolate(title));
    expect(metaOf(page.text, "og:description")).toMatch(/^Reward \$40 · open until \d{1,2}\u00a0[A-Z][a-z]{2}\.$/);
    expect(page.text).not.toContain("Hidden from robots");
    expect(unescape(metaOf(page.text, "og:image"))).toBe(`${SITE}/og${before.replace("?", ".png?")}`);
    expect(unescape(metaOf(page.text, "og:url"))).toBe(`${SITE}${before}`);
    expect(page.text).toContain(`<title>${isolate(title)} · aHand</title>`);
    expect(untagged(page.text)).toBe(untagged(index));
    expect(page.header("content-type")).toBe("text/html; charset=utf-8");
    expect(page.header("cache-control")).toBe("no-cache");
    expect(page.header("vary")).toBe("Accept-Language");
    expect(page.header("content-length")).toBe(String(page.bytes.byteLength));
    expect(page.header("strict-transport-security")).toBeNull();
    for (const [name, value] of Object.entries(serve(before.split("?")[0]!).headers)) expect({ name, value: page.header(name) }).toEqual({ name, value });

    const ru = await call(before, { headers: { "Accept-Language": "ru-RU,ru;q=0.9" } });
    expect(metaOf(ru.text, "og:description")).toStartWith("Награда $40 · рука открыта до ");
    expect(unescape(metaOf(ru.text, "og:image"))).toBe(`${SITE}/og${before.replace("?", ".png?")}&l=ru`);

    const head = await call(before, { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(head.bytes.byteLength).toBe(0);
    expect((await call(before, { method: "POST" })).status).toBe(405);
  });

  test("its card: a 1200×630 PNG kept five minutes, another in dark; the generic card for a wrong d", async () => {
    const { before } = await raise({ mode: "unlisted", title: "A PNG for this hand", reward: 12n * USD });
    const path = `/og${before.replace("?", ".png?")}`;
    const card = await call(path);
    expect(card.status).toBe(200);
    expect(card.header("content-type")).toBe("image/png");
    expect(card.header("cache-control")).toBe("public, max-age=300");
    expect(card.header("vary")).toBe("Accept-Language");
    expect(pngSize(card.bytes)).toEqual({ magic: "89504e470d0a1a0a", width: 1200, height: 630 });
    const dark = await call(`${path}&th=d`);
    expect(pngSize(dark.bytes)).toMatchObject({ width: 1200, height: 630 });
    expect(Buffer.from(dark.bytes).equals(Buffer.from(card.bytes))).toBe(false);
    const generic = await call("/og/generic.png");
    expect(pngSize(generic.bytes)).toMatchObject({ width: 1200, height: 630 });
    const wrong = await call(`/og/999999.png?d=AAAA`);
    expect(Buffer.from(wrong.bytes).equals(Buffer.from(generic.bytes))).toBe(true);
  });

  test("a numbered address shows the terms under the generic title; a public Hand its details", async () => {
    const { before } = await raise({ mode: "unlisted", title: "Not for robots without d", reward: 25n * USD });
    const numbered = await call(before.split("?")[0]!);
    expect(unescape(metaOf(numbered.text, "og:title"))).toBe(GENERIC_TITLE);
    expect(metaOf(numbered.text, "og:description")).toStartWith("Reward $25 · open until ");
    expect(numbered.text).not.toContain("Not for robots");
    expect(numbered.text).toContain("<title>aHand</title>");

    // A full stop after the address: the same card, under the address without it.
    const stopped = await call(`${before.split("?")[0]!}.`);
    expect(stopped.text).toBe(numbered.text);
    expect((await call(`${before}.`)).text).toBe((await call(before)).text);

    const open = await raise({ mode: "public", title: "Who can fix a 1978 Vespa?", content: "It stalls at idle.", reward: 0n });
    const page = await call(open.before);
    expect(unescape(metaOf(page.text, "og:title"))).toBe(isolate("Who can fix a 1978 Vespa?"));
    expect(metaOf(page.text, "og:description")).toEndWith(`. The raiser wrote: “${isolate("It stalls at idle.")}”`);
  });

  test("an unknown Hand, a mismatching d, a hidden Hand, another chain and an untrusted Core: the generic card, 200", async () => {
    const hidden = await raise({ mode: "hidden", title: "Hidden words", reward: 5n * USD });
    expect(hidden.before).toBe("/h/"); // a hidden Hand's address says only that it is a Hand: the function gives the generic card
    const unlisted = await raise({ mode: "unlisted", title: "Tamper with me", reward: 2n * USD });
    const [path, d] = unlisted.before.split("?d=") as [string, string];
    const bytes = fromBase64Url(d);
    bytes[bytes.length - 1] ^= 0x01;
    const hiddenNumbered = `/${hidden.handId}`;
    for (const target of ["/h/", "/999999", `${path}?d=${toText(bytes)}`, `${hiddenNumbered}?d=AAAA`, `${path}?d=a&d=b`, "/84532/1", "/1/1", `/0x1111111111111111111111111111111111111111/1`, `/${unlisted.handId}?d=${"A".repeat(20_000)}`]) {
      const page = await call(target);
      expect({ target: target.slice(0, 80), status: page.status }).toEqual({ target: target.slice(0, 80), status: 200 });
      expect(unescape(metaOf(page.text, "og:title"))).toBe(GENERIC_TITLE);
      expect(metaOf(page.text, "og:description")).toBe("Open to see.");
      expect(unescape(metaOf(page.text, "og:image"))).toBe(`${SITE}/og/generic.png`);
      expect(page.text).not.toContain("Tamper with me");
      expect(page.text).not.toContain("Hidden words");
      expect(untagged(page.text)).toBe(untagged(index));
    }
    // The hidden Hand's own number gives its terms only, never its words.
    const terms = await call(hiddenNumbered);
    expect(metaOf(terms.text, "og:description")).toStartWith("Reward $5 · open until ");
    expect(terms.text).not.toContain("Hidden words");
    // A card for a huge d is the generic card too.
    const huge = await call(`/og/${unlisted.handId}.png?d=${"A".repeat(20_000)}`);
    expect(Buffer.from(huge.bytes).equals(Buffer.from((await call("/og/generic.png")).bytes))).toBe(true);
  });

  test("hostile words are escaped and isolated: no tag, script or direction control gets out", async () => {
    const title = `</title><script>alert(1)</script>"' & <meta property="og:title" content="pwned"> ‮evil`;
    const { before } = await raise({ mode: "public", title, content: `<img src=x onerror=alert(2)> ‮`, reward: USD });
    const page = await call(before);
    expect(page.status).toBe(200);
    expect(page.text).not.toContain("<script>alert");
    expect(page.text).not.toContain("<img src=x");
    expect(page.text).not.toContain('content="pwned"');
    expect(page.text.match(/<script\b/g)?.length ?? 0).toBe(index.match(/<script\b/g)?.length ?? 0);
    expect(page.text.match(/<title>/g)).toHaveLength(1);
    expect(unescape(metaOf(page.text, "og:title"))).toStartWith("⁨</title><script>");
    expect(unescape(metaOf(page.text, "og:title"))).toEndWith("⁩");
    expect(page.header("content-security-policy")).toBe(serve(before.split("?")[0]!).headers["Content-Security-Policy"]!);
    expect(untagged(page.text)).toBe(untagged(index));
    const card = await call(`/og${before.replace("?", ".png?")}`);
    expect(pngSize(card.bytes)).toMatchObject({ width: 1200, height: 630 });
  });

  test("a closed Hand follows the chain: the reward went back", async () => {
    const { handId, before } = await raise({ mode: "unlisted", title: "Short one", reward: 3n * USD, seconds: 3_600 });
    expect(metaOf((await call(before)).text, "og:description")).toStartWith("Reward $3 · open until ");
    await (chain.client.request as (a: { method: string; params: unknown[] }) => Promise<unknown>)({ method: "evm_increaseTime", params: [7_200] });
    await (chain.client.request as (a: { method: string; params: unknown[] }) => Promise<unknown>)({ method: "evm_mine", params: [] });
    await send(chain, ANVIL_KEYS[4]!, refundCall(chain.core, handId));
    expect(metaOf((await call(before)).text, "og:description")).toMatch(/^Reward \$3\. The reward went back on \d{1,2}\u00a0[A-Z][a-z]{2}\.$/);
  });

  test("the page names the host the visitor asked for (X-Forwarded-Host, as Vercel's proxy sets it), https, and nothing that is not a host", async () => {
    const { before } = await raise({ mode: "unlisted", title: "Which host", reward: USD });
    const viaProxy = await handle(new Request(`http://127.0.0.1:3${before}`, { headers: { "X-Forwarded-Host": "preview-branch.ahand.in" } }));
    expect(unescape(metaOf(await viaProxy.text(), "og:url"))).toBe(`https://preview-branch.ahand.in${before}`);
    const local = await handle(new Request(`http://127.0.0.1:3${before}`));
    expect(unescape(metaOf(await local.text(), "og:image"))).toStartWith("http://127.0.0.1:3/og/");
    const hostile = await handle(new Request(`${SITE}${before}`, { headers: { "X-Forwarded-Host": 'evil.example/"><script>' } }));
    const text = await hostile.text();
    expect(unescape(metaOf(text, "og:url"))).toBe(`${SITE}${before}`);
    expect(text).not.toContain("evil.example");
  });

  test("any other path the function is asked for is index.html as built, untouched", async () => {
    for (const path of ["/api/view", "/raise", "/"]) {
      const page = await call(path);
      expect(page.status).toBe(200);
      expect(page.text).toBe(index);
      expect(page.header("content-security-policy")).toBe(appOf()["Content-Security-Policy"]);
    }
  });
});

describe("the notify server's Vercel Function: its addresses, and the function alone under node", () => {
  test("every /api/notify/… address reaches it, with the app's headers, before the app's own paths; nothing else does", () => {
    expect(config.notify).toBe(true);
    expect(vercel.rewrites[0]).toEqual({ source: NOTIFY_PATHS, destination: NOTIFY_URL });
    for (const path of ["/api/notify/ready", "/api/notify/sent", "/api/notify/thanked", "/api/notify/tipped", "/api/notify/farcaster", "/api/notify/other"]) {
      expect({ path, ...serve(path) }).toEqual({ path, status: 200, notify: true, headers: appOf() });
    }
    for (const path of ["/api/notifyx", "/api/notified/sent", "/raise"]) expect({ path, notify: serve(path).notify }).toEqual({ path, notify: undefined });
    const exit = readFileSync(join(dist, "exit.html"), "utf8");
    const off = vercelJson({ ...config, notify: false, count: false, sponsor: false }, exit);
    expect(off.rewrites.some((rule) => rule.destination === NOTIFY_URL)).toBe(false);
    expect(Object.keys(off.functions ?? {})).toEqual([FUNCTION_ENTRY]);
  });

  const repo = join(scratch, "repo-notify");
  /** The function as staged, traced and copied out alone, once for every test here: the folder it was copied to is `lambda(name)`. */
  let staged: Promise<{ traced: string[]; files: string[] }> | undefined;
  const lambda = async (name: string) => {
    staged ??= stageNotify(configFile, join(repo, "apps/web")).then(() => functionFileList(repo, join(repo, "apps/web"), NOTIFY_ENTRY, NOTIFY_DIR));
    return copyFunction(repo, (await staged).files, join(scratch, name));
  };

  test("@vercel/nft and includeFiles carry the bundle and notify.json; node answers the webhook, says its public key and its VAPID key, and says it has none when NOTIFY_KEY is not set", async () => {
    const copied = await lambda("lambda-notify");
    const { traced, files } = await staged!;
    const trusted = config.cores.trusted.filter((entry: { chainId: number }) => entry.chainId === config.chain.id).map((entry: { core: string }) => entry.core);
    expect(JSON.parse(readFileSync(join(repo, "apps/web", NOTIFY_DIR, "notify.json"), "utf8"))).toEqual({ relays: config.relays, chainId: config.chain.id, rpcs: config.chain.rpcUrls, cores: trusted, tip: { address: config.tip, core: config.cores.canonical }, ...(config.lists ? { lists: config.lists.map(({ node, community, name }: { node: string; community: string; name?: string }) => ({ node, community, ...(name ? { name } : {}) })) } : {}) });
    expect(traced).toContain(`apps/web/${NOTIFY_DIR}/handler.mjs`);
    expect(files).toContain(`apps/web/${NOTIFY_DIR}/notify.json`);
    const script = join(scratch, "call-notify.mjs");
    writeFileSync(script, `
      const { default: handler } = await import(process.argv[2]);
      const post = (path, body) => handler.fetch(new Request("https://ahand.in/api/notify/" + path, { method: "POST", body: JSON.stringify(body) }));
      const event = { header: "h", payload: Buffer.from(JSON.stringify({ event: "miniapp_added" })).toString("base64url"), signature: "s" };
      const hook = await post("farcaster", event);
      const ready = await handler.fetch(new Request("https://ahand.in/api/notify/ready"));
      const other = await post("other", {});
      const commented = await post("commented", {});
      const tipped = await post("tipped", {});
      console.log(JSON.stringify({ hook: hook.status, ready: [ready.status, await ready.json()], other: other.status, commented: commented.status, tipped: tipped.status }));
    `);
    const { NOTIFY_KEY: _own, ...env } = process.env;
    const call = (more: Record<string, string>) => {
      const run = spawnSync(process.env.NODE_BIN ?? "node", [script, join(copied, "apps/web", NOTIFY_ENTRY)], { encoding: "utf8", cwd: copied, timeout: 60_000, env: { ...env, ...more } });
      expect(run.stderr).toBe("");
      return JSON.parse(run.stdout.trim().split("\n").pop()!) as unknown;
    };
    expect(call({})).toEqual({ hook: 200, ready: [503, { ok: false, why: "this server has no key" }], other: 404, commented: 503, tipped: 503 });
    const key = newChatKey();
    // Its VAPID key for Web Push, drawn from NOTIFY_KEY under node as under Bun: web-push and node:crypto came along in the bundle.
    expect(call({ NOTIFY_KEY: key.secret.slice(2) })).toEqual({ hook: 200, ready: [200, { ok: true, key: key.pub, push: vapidOf(key.secret).publicKey }], other: 404, commented: 400, tipped: 400 });
  }, 120_000);

  test("node hands the second try to the host's waitUntil, read from the request's context, and the second post goes; with no context it says so and the try runs on in the process", async () => {
    const { startRelay } = (await import(`${import.meta.dir}/../../../infra/relay/relay.ts`)) as { startRelay(options: { port: number; log?: (line: string) => void }): { url: string; stop(): Promise<void> } };
    // A node of the chain that has two thanks, each with the Given a giver's watch waits for.
    const receipts = new Map<string, unknown>();
    const node = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(request) {
        const { id, method, params } = (await request.json()) as { id: number; method: string; params: unknown[] };
        if (method === "eth_getBlockByNumber") return Response.json({ jsonrpc: "2.0", id, result: { number: "0x1", hash: `0x${"01".repeat(32)}`, timestamp: `0x${Math.floor(Date.now() / 1000).toString(16)}`, transactions: [] } });
        return Response.json({ jsonrpc: "2.0", id, result: receipts.get(String(params[0])) ?? null });
      },
    });
    const relay = startRelay({ port: 0, log: () => undefined });
    try {
      const copied = await lambda("lambda-notify-again");
      const settings = join(copied, "apps/web", NOTIFY_DIR, "notify.json");
      const read = JSON.parse(readFileSync(settings, "utf8")) as { chainId: number; cores: Address[] };
      writeFileSync(settings, JSON.stringify({ ...read, relays: [relay.url], rpcs: [`http://127.0.0.1:${node.port}`] }));
      const server = newChatKey();
      const client = "https://api.farcaster.xyz/v1/frame-notifications";
      const core = read.cores[0]!;
      const signer = "0x1111111111111111111111111111111111111111" as Address;
      const logOf = (name: "Thanked" | "Given", args: Record<string, unknown>, tx: string) => {
        const inputs = (getAbiItem({ abi: aHandCoreAbi, name }) as { inputs: readonly { name: string; type: string; indexed?: boolean }[] }).inputs.filter((input) => !input.indexed);
        return { address: core, topics: encodeEventTopics({ abi: aHandCoreAbi, eventName: name, args: args as never }), data: encodeAbiParameters(inputs, inputs.map((input) => args[input.name])), blockNumber: "0x1", logIndex: "0x0", transactionIndex: "0x0", transactionHash: tx, blockHash: `0x${"01".repeat(32)}`, removed: false };
      };
      /** Two givers each watching for the thanks of their own Give, and the transaction of each thanks. */
      const ids: string[] = [];
      const keys: string[] = [];
      for (const [n, token] of ["tok-1", "tok-2"].entries()) {
        const chat = newChatKey();
        const dataHash = `0x${(n + 1).toString(16).padStart(2, "0").repeat(32)}` as Hex;
        const watch = await signWatch(chat.secret, server.pub, { v: 1, role: "giver", to: [{ via: "farcaster", url: client, token, lang: "en", site: "https://ahand.in" }], read: [], thanks: { chainId: read.chainId, core, handId: "12", signer, dataHash } }, { now: Math.floor(Date.now() / 1000) });
        expect((await storeBlobs([relay.url], [watch])).ok).toBe(true);
        const tx = `0x${(0xe0 + n).toString(16).repeat(32)}`;
        const given = { handId: 12n, signer, payee: signer, amount: 5n, claimBps: 7000, routeHash: `0x${"00".repeat(32)}`, dataHash };
        const thanked = { handId: 12n, token: signer, reward: 10n, dataHash: `0x${"00".repeat(32)}` };
        receipts.set(tx, { transactionHash: tx, blockHash: `0x${"01".repeat(32)}`, blockNumber: "0x1", status: "0x1", from: signer, to: core, logs: [logOf("Thanked", thanked, tx), logOf("Given", given, tx)], gasUsed: "0x1", cumulativeGasUsed: "0x1", effectiveGasPrice: "0x1", transactionIndex: "0x0", type: "0x2", logsBloom: `0x${"00".repeat(256)}`, contractAddress: null });
        ids.push(tx);
        keys.push(chat.pub);
      }
      const script = join(scratch, "again-notify.mjs");
      // The client has no room until told otherwise, and the half-minute pause is cut to a moment.
      writeFileSync(script, `
        const [entry, client, ids, keys, pauseMs] = [process.argv[2], process.argv[3], JSON.parse(process.argv[4]), JSON.parse(process.argv[5]), Number(process.argv[6])];
        const timer = globalThis.setTimeout;
        globalThis.setTimeout = (run, ms, ...rest) => timer(run, ms === pauseMs ? 10 : ms, ...rest);
        let room = false;
        const posted = [];
        const node = globalThis.fetch;
        globalThis.fetch = async (url, init) => {
          if (String(url).startsWith("http://127.0.0.1:")) return node(url, init);
          if (String(url) !== client) throw new TypeError("not the client");
          const { tokens } = JSON.parse(init.body);
          posted.push(tokens[0]);
          return Response.json({ result: room ? { successfulTokens: tokens, invalidTokens: [], rateLimitedTokens: [] } : { successfulTokens: [], invalidTokens: [], rateLimitedTokens: tokens } });
        };
        const handed = [];
        const context = Symbol.for("@vercel/request-context");
        globalThis[context] = { get: () => ({ waitUntil: (work) => void handed.push(work) }) };
        const { default: handler } = await import(entry);
        const sent = (n) => handler.fetch(new Request("https://ahand.in/api/notify/thanked", { method: "POST", body: JSON.stringify({ tx: ids[n], to: keys[n] }) }));
        const first = (await sent(0)).status;
        const atAnswer = [handed.length, handed.every((work) => work instanceof Promise), posted.length];
        room = true;
        await Promise.all(handed);
        const withContext = { first, atAnswer, posted: [...posted] };
        delete globalThis[context];
        room = false;
        const second = (await sent(1)).status;
        room = true;
        for (const until = Date.now() + 10_000; posted.length < 4 && Date.now() < until; ) await new Promise((go) => timer(go, 20));
        console.log("RESULT " + JSON.stringify({ withContext, without: { second, handed: handed.length, posted: posted.slice(2) } }));
      `);
      const { NOTIFY_KEY: _own, ...env } = process.env;
      const run = Bun.spawn([process.env.NODE_BIN ?? "node", script, join(copied, "apps/web", NOTIFY_ENTRY), client, JSON.stringify(ids), JSON.stringify(keys), String(LIMITED_AGAIN_MS)], { cwd: copied, env: { ...env, NOTIFY_KEY: server.secret.slice(2) }, stdout: "pipe", stderr: "pipe" });
      const [out, err] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text(), run.exited]);
      expect(err).toBe("");
      const lines = out.trim().split("\n");
      expect(JSON.parse(lines.find((line) => line.startsWith("RESULT "))!.slice(7))).toEqual({
        withContext: { first: 200, atAnswer: [1, true, 1], posted: ["tok-1", "tok-1"] },
        without: { second: 200, handed: 1, posted: ["tok-2", "tok-2"] },
      });
      expect(lines.filter((line) => line.startsWith("notify:"))).toEqual([
        "notify: told at 0 of 1",
        "notify: told at 1 of 1 on a second try",
        "notify: no waitUntil, a second try lasts only as long as the function runs",
        "notify: told at 0 of 1",
        "notify: told at 1 of 1 on a second try",
      ]);
    } finally {
      await relay.stop();
      await node.stop(true);
    }
  }, 120_000);
});

describe("the count server's Vercel Function: its addresses, and the function alone under node", () => {
  const commit = /^[0-9a-f]{12}/.exec(spawnSync("git", ["rev-parse", "HEAD"], { cwd: VERCEL_ROOT, encoding: "utf8" }).stdout)![0];

  test("its second address reaches it before the app's own paths; the first is the file's own, which Vercel answers before any rewrite", () => {
    expect(config.count).toBe(true);
    expect(`/${COUNT_ENTRY}`).toBe(`${COUNT_URL}.mjs`);
    expect(vercel.rewrites.find((rule: { destination: string }) => rule.destination === COUNT_URL)).toEqual({ source: COUNT_DETAILS, destination: COUNT_URL });
    expect(serve(COUNT_DETAILS)).toEqual({ status: 200, count: true, headers: appOf() });
    for (const path of ["/api/counted", "/api/count/other", "/raise"]) expect({ path, count: serve(path).count }).toEqual({ path, count: undefined });
    const off = vercelJson({ ...config, count: false }, readFileSync(join(dist, "exit.html"), "utf8"));
    expect(off.rewrites.some((rule) => rule.destination === COUNT_URL)).toBe(false);
    expect(Object.keys(off.functions ?? {})).toEqual([FUNCTION_ENTRY, NOTIFY_ENTRY, ...(config.sponsor ? [SPONSOR_ENTRY] : [])]);
  });

  test("the app's page names its commit; exit.html and the copy people keep name none and hold no code that counts", () => {
    expect(readFileSync(join(dist, "index.html"), "utf8")).toContain(`<meta name="ahand-build" content="${commit}" />`);
    for (const page of ["exit.html", "ahand.html"]) {
      const text = readFileSync(join(dist, page), "utf8");
      for (const sign of ["ahand-build", COUNT_URL, "raise-begun", "globalPrivacyControl"]) expect({ page, sign, there: text.includes(sign) }).toEqual({ page, sign, there: false });
    }
    const scripts = readdirSync(join(dist, "assets")).filter((name) => name.endsWith(".js"));
    expect(scripts.filter((name) => readFileSync(join(dist, "assets", name), "utf8").includes(COUNT_URL))).toHaveLength(1);
  });

  test("node answers 503 with no store, and with one adds to the counter of the day and to nothing else", async () => {
    const repo = join(scratch, "repo-count");
    await stageCount(dist, join(repo, "apps/web"));
    const { traced, files } = await functionFileList(repo, join(repo, "apps/web"), COUNT_ENTRY, COUNT_DIR);
    expect(traced).toContain(`apps/web/${COUNT_DIR}/handler.mjs`);
    expect(files).toContain(`apps/web/${COUNT_DIR}/count.json`);
    const own = JSON.parse(readFileSync(join(repo, "apps/web", COUNT_DIR, "count.json"), "utf8")) as { build: string; scripts: string[] };
    expect(own.build).toBe(commit);
    const main = /src="\/(assets\/[^"]+\.js)"/.exec(readFileSync(join(dist, "index.html"), "utf8"))![1]!;
    expect(own.scripts).toContain(main);
    const lambda = copyFunction(repo, files, join(scratch, "lambda-count"));
    const script = join(scratch, "call-count.mjs");
    // A stand-in for the store's REST address, in the same process: what it is asked is what is printed.
    writeFileSync(script, `
      import { createServer } from "node:http";
      const asked = [];
      const store = createServer((request, response) => {
        let body = "";
        request.on("data", (part) => (body += part)).on("end", () => {
          asked.push({ token: request.headers.authorization, args: JSON.parse(body).slice(2) });
          response.setHeader("content-type", "application/json").end(JSON.stringify({ result: 1 }));
        });
      });
      await new Promise((ready) => store.listen(0, "127.0.0.1", ready));
      if (process.argv[3] === "store") {
        process.env.UPSTASH_REDIS_REST_URL = "http://127.0.0.1:" + store.address().port;
        process.env.UPSTASH_REDIS_REST_TOKEN = "a-token";
      }
      const { default: handler } = await import(process.argv[2]);
      const post = async (body, path = "") => (await handler.fetch(new Request("https://ahand.in/api/count" + path, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }))).status;
      const event = { name: "crash", screen: "hand", build: ${JSON.stringify(commit)}, detail: "TypeError", place: ${JSON.stringify(`${main}:1:2`)} };
      const text = ["TypeError", "build " + event.build, "Chrome 143"].join("\\n");
      const statuses = [await post(event), await post({ ...event, hand: "12" }), await post(text, "/details")];
      store.closeAllConnections();
      store.close();
      console.log(JSON.stringify({ statuses, asked }));
    `);
    const { UPSTASH_REDIS_REST_URL: _url, UPSTASH_REDIS_REST_TOKEN: _token, ...env } = process.env;
    const call = (...more: string[]) => {
      const run = spawnSync(process.env.NODE_BIN ?? "node", [script, join(lambda, "apps/web", COUNT_ENTRY), ...more], { encoding: "utf8", cwd: lambda, timeout: 60_000, env });
      expect(run.stderr).toBe("");
      // The answer is the one line it prints: the function writes none.
      return JSON.parse(run.stdout) as { statuses: number[]; asked: { token: string; args: unknown[] }[] };
    };
    expect(call()).toEqual({ statuses: [503, 503, 503], asked: [] });
    const { statuses, asked } = call("store");
    expect(statuses).toEqual([204, 400, 204]);
    const day = expect.stringMatching(/^ahand:(?:count|details):20\d\d-\d\d-\d\d$/);
    // The key's end: a midnight, the same for every event of the day.
    for (const { args } of asked) expect((args.at(-1) as number) % 86_400).toBe(0);
    expect(asked).toEqual([
      { token: "Bearer a-token", args: [1, day, `crash|TypeError|${main}:1:2|hand|${commit}`, 5_000, expect.any(Number)] },
      { token: "Bearer a-token", args: [1, day, `TypeError\nbuild ${commit}\nChrome 143`, 50, expect.any(Number)] },
    ]);
  }, 120_000);
});

describe("the sponsor server's Vercel Function, alone under node", () => {
  test("its address is its file's own; with no key it is closed and pays for nothing", async () => {
    // The site has it only where its configuration says so; a file left in api/ would be a function without its folder.
    expect(existsSync(join(VERCEL_ROOT, SPONSOR_ENTRY))).toBe(config.sponsor === true);
    expect(`/${SPONSOR_ENTRY}`).toBe(`${SPONSOR_URL}.mjs`);
    const repo = join(scratch, "repo-sponsor");
    await stageSponsor(configFile, join(repo, "apps/web"));
    const { traced, files } = await functionFileList(repo, join(repo, "apps/web"), SPONSOR_ENTRY, SPONSOR_DIR);
    expect(traced).toContain(`apps/web/${SPONSOR_DIR}/handler.mjs`);
    expect(JSON.parse(readFileSync(join(repo, "apps/web", SPONSOR_DIR, "sponsor.json"), "utf8"))).toEqual({ chainId: config.chain.id, rpcUrls: config.chain.rpcUrls, core: config.cores.canonical, privyAppId: config.privy.appId, miniAppDomain: new URL(config.site).host });
    const lambda = copyFunction(repo, files, join(scratch, "lambda-sponsor"));
    const script = join(scratch, "call-sponsor.mjs");
    writeFileSync(script, `
      const { default: handler } = await import(process.argv[2]);
      const at = "https://ahand.in/api/sponsor";
      const open = await (await handler.fetch(new Request(at))).json();
      const sent = await (await handler.fetch(new Request(at, { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_sendUserOperation", params: [] }) }))).json();
      console.log("answer " + JSON.stringify({ open, sent }));
    `);
    const { SPONSOR_KEY: _key, SPONSOR_REDIS_REST_URL: _url, SPONSOR_REDIS_REST_TOKEN: _token, ...env } = process.env;
    const run = spawnSync(process.env.NODE_BIN ?? "node", [script, join(lambda, "apps/web", SPONSOR_ENTRY)], { encoding: "utf8", cwd: lambda, timeout: 60_000, env });
    expect(run.stderr).toBe("");
    const line = run.stdout.split("\n").find((text) => text.startsWith("answer "))!;
    expect(JSON.parse(line.slice(7))).toEqual({ open: { raise: false, thank: false }, sent: { jsonrpc: "2.0", id: 1, error: { code: -32000, message: "nothing is paid here" } } });
  }, 120_000);
});

describe("the function as Vercel puts it together: the build's folder, traced, alone, under node", () => {
  test("@vercel/nft and includeFiles carry the bundle, index.html, view.json, the fonts and resvg's binary; node draws a card from them", async () => {
    // The Root Directory's layout under a repository of its own: apps/web/api/view.mjs and apps/web/view/.
    const repo = join(scratch, "repo");
    const web = join(repo, "apps/web");
    await stageFunction(configFile, dist, web);
    expect(readFileSync(join(web, FUNCTION_DIR, "index.html"))).toEqual(readFileSync(join(dist, "index.html")));
    // What is the network's own, written out for each the public build can be made for.
    const network = {
      84532: { VIEW_RPC: "https://sepolia.base.org,https://base-sepolia-rpc.publicnode.com,https://base-sepolia.gateway.tenderly.co", VIEW_TOKENS: "0x036CbD53842c5426634e7929541eC2318f3dCF7e:6:USDC:$", VIEW_BUNDLER: "https://public.pimlico.io/v2/84532/rpc", VIEW_LISTS: "https://list-test.ahand.in" },
      8453: { VIEW_RPC: "https://base-rpc.publicnode.com,https://base.gateway.tenderly.co,https://mainnet.base.org", VIEW_TOKENS: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913:6:USDC:$", VIEW_BUNDLER: "https://public.pimlico.io/v2/8453/rpc", VIEW_LISTS: "https://list.ahand.in" },
    }[config.chain.id as 84532 | 8453];
    expect(JSON.parse(readFileSync(join(web, FUNCTION_DIR, "view.json"), "utf8"))).toEqual({
      // The one token the public configuration lists, as a dollar token, its RPCs in order, and its bundler if it has one.
      ...network,
      VIEW_CHAIN: String(config.chain.id),
      VIEW_CORES: config.cores.canonical,
      VIEW_CANONICAL: config.cores.canonical,
      VIEW_RELAYS: config.relays.join(","),
      VIEW_SITE: config.site,
      VIEW_PRIVY: "1",
      ...(config.sponsor ? { VIEW_SPONSOR: "1" } : {}),
      VIEW_KEEP: "1",
      ...(config.notify ? { VIEW_PUSH: "1" } : {}),
      VIEW_NAMES: "https://api.web3.bio",
      ...(config.notShown?.length ? { VIEW_NOT_SHOWN: config.notShown.join(",") } : {}),
    });

    // What @vercel/node does: trace the entry from the repository's root (ts, mixed modules), then add includeFiles.
    const { traced, files: list } = await functionFileList(repo, web);
    const files = new Set(list);
    const binary = `apps/web/${FUNCTION_DIR}/node_modules/@resvg/resvg-js-${process.platform}-${process.arch}-gnu/resvgjs.${process.platform}-${process.arch}-gnu.node`;
    expect(traced).toContain(`apps/web/${FUNCTION_DIR}/handler.mjs`);
    expect(traced.some((file) => /^apps\/web\/view\/og-[a-z0-9]+\.mjs$/.test(file))).toBe(true);
    expect(traced).toContain(`apps/web/${FUNCTION_DIR}/node_modules/@resvg/resvg-js/js-binding.js`);
    for (const file of [binary, `apps/web/${FUNCTION_DIR}/index.html`, `apps/web/${FUNCTION_DIR}/view.json`, `apps/web/${FUNCTION_DIR}/fonts/NotoSans-400.ttf`, `apps/web/${FUNCTION_DIR}/og/ahand-mark-light.svg`]) expect(files.has(file)).toBe(true);

    // Those files alone, nothing else of this machine's: node loads the handler and answers.
    const lambda = copyFunction(repo, list, join(scratch, "lambda"));
    const script = join(scratch, "call.mjs");
    writeFileSync(script, `
      const { default: handler } = await import(process.argv[2]);
      const out = { node: process.version };
      const card = await handler.fetch(new Request("https://ahand.in/og/generic.png"));
      const png = new Uint8Array(await card.arrayBuffer());
      out.card = { status: card.status, type: card.headers.get("content-type"), cache: card.headers.get("cache-control"), width: new DataView(png.buffer).getUint32(16), height: new DataView(png.buffer).getUint32(20), bytes: png.byteLength };
      const page = await handler.fetch(new Request("https://ahand.in/raise"));
      out.page = { status: page.status, text: await page.text(), csp: page.headers.get("content-security-policy") };
      console.log(JSON.stringify(out));
    `);
    const node = process.env.NODE_BIN ?? "node";
    const run = spawnSync(node, [script, join(lambda, "apps/web", FUNCTION_ENTRY)], { encoding: "utf8", cwd: lambda, timeout: 60_000 });
    expect(run.stderr).toBe("");
    const out = JSON.parse(run.stdout);
    expect(out.card).toMatchObject({ status: 200, type: "image/png", cache: "public, max-age=300", width: 1200, height: 630 });
    expect(out.card.bytes).toBeGreaterThan(10_000);
    expect(out.page.status).toBe(200);
    expect(out.page.text).toBe(readFileSync(join(dist, "index.html"), "utf8"));
    expect(out.page.csp).toBe(appOf()["Content-Security-Policy"]);
  }, 120_000);
});

test("no config file of Vercel's own sits beside vercel.json: Vercel reads vercel.ts as configuration and refuses two", () => {
  const { readdirSync } = require("node:fs") as typeof import("node:fs");
  const names = readdirSync(join(import.meta.dir, ".."));
  expect(names.filter((n) => /^vercel\.(ts|mts|cts|js|mjs|cjs)$/.test(n))).toEqual([]);
});
