/**
 * The mini app in a Farcaster client, for a show: a persona whose wallet is `{ kind: "farcaster" }`
 * holds a phone with a stand-in client (farcaster-host.ts, Farcaster's own host library) and aHand
 * inside it as a mini app. The client's account is the persona's: an anvil account the stand
 * unlocked, so the app asks no one to log in, as in a client.
 *
 * The client's page is served on the site's own origin by a route (it never reaches the server).
 * The app's pages say who may frame them (frame-ancestors: Farcaster's web client), so for the
 * stand-in client only that one directive is taken off the frame's own document, in this browser.
 *
 * The verbs drive the app through `clientPage`: a Page whose locators, navigation and scripts are
 * the app frame's, and whose keyboard, context and events are the client's page.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import type { Frame, Page } from "@playwright/test";

import { LANG } from "./lang";

const REPO = resolve(import.meta.dirname, "../../..");
const PATH = "/__demo-farcaster";

let script: string | undefined;
/** The client's script, bundled once per run (bun's bundler, from the test process). */
function hostScript(): string {
  if (script) return script;
  const out = join(REPO, "tests/demo/.run/farcaster-host.js");
  mkdirSync(join(REPO, "tests/demo/.run"), { recursive: true });
  const built = spawnSync("bun", ["build", join(REPO, "tests/demo/engine/farcaster-host.ts"), "--target=browser", "--outfile", out], { cwd: REPO, encoding: "utf8" });
  if (built.status !== 0 || !existsSync(out)) throw new Error(`the stand-in Farcaster client did not build: ${built.stderr || built.stdout}`);
  script = readFileSync(out, "utf8");
  return script;
}

const html = () => `<!doctype html><html lang="${LANG}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>aHand</title>
<style>
  html, body { margin: 0; height: 100%; background: #f4f4f2; font-family: system-ui, sans-serif; color: #101014; }
  #main { position: fixed; inset: 0; display: flex; flex-direction: column; }
  .bar { display: flex; align-items: center; gap: 12px; height: 48px; padding: 0 14px; background: #fff; border-bottom: 1px solid #0001; flex: none; }
  .bar .name { font-weight: 700; font-size: 16px; flex: 1; }
  .bar .x, .bar .dots { color: #0008; font-size: 18px; }
  .stage { position: relative; flex: 1; }
  #app { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; background: #fff; }
  #splash { position: absolute; inset: 0; display: grid; place-items: center; font-size: 56px; background: #fff; }
  .feed { padding: 8px 0; }
  .cast { display: flex; gap: 10px; padding: 14px 16px; background: #fff; border-bottom: 1px solid #0001; }
  .avatar { flex: none; width: 40px; height: 40px; border-radius: 50%; display: grid; place-items: center; color: #fff; font-weight: 700; }
  .body { flex: 1; min-width: 0; }
  .who { font-size: 15px; } .time { color: #0008; }
  .body p { margin: 4px 0 10px; font-size: 15px; line-height: 1.4; }
  .card { display: block; padding: 12px; border: 1px solid #0002; border-radius: 12px; text-decoration: none; color: inherit; }
  .card .site { font-size: 13px; font-weight: 700; } .card .title { font-size: 16px; font-weight: 700; margin-top: 2px; } .card .meta { font-size: 13px; color: #0009; margin-top: 2px; }
  .blank .avatar { background: #0001; } .blank i { display: block; height: 12px; margin: 4px 0 10px; border-radius: 6px; background: #0001; } .blank .short { width: 55%; }
  .notice { position: fixed; z-index: 30; top: 10px; left: 10px; right: 10px; display: flex; gap: 12px; align-items: center; padding: 12px 14px; border: 0; border-radius: 18px; background: #fffffff5; box-shadow: 0 8px 30px #0003; font: inherit; color: inherit; text-align: left; animation: come .35s ease-out; }
  .notice .mark { font-size: 26px; } .notice .text { flex: 1; min-width: 0; display: grid; gap: 2px; font-size: 14px; line-height: 1.35; } .notice .top { display: flex; justify-content: space-between; gap: 8px; } .notice .top span { color: #0008; font-size: 13px; }
  @keyframes come { from { transform: translateY(-120%); } }
  .sheet { position: fixed; inset: 0; z-index: 20; display: flex; align-items: flex-end; background: #0006; }
  .ask { flex: 1; display: grid; justify-items: center; gap: 8px; padding: 26px 22px 24px; border-radius: 22px 22px 0 0; background: #fff; font-size: 17px; text-align: center; } .ask .mark { font-size: 40px; } .ask p { margin: 0 0 10px; font-size: 15px; color: #000a; }
  .ask button { width: 100%; padding: 14px; border: 0; border-radius: 14px; background: #101014; color: #fff; font: inherit; font-weight: 700; }
</style></head><body><div id="main"></div><script type="module">${hostScript()}</script></body></html>`;

const served = new WeakSet<object>();
/** Serves the client's page on the site's origin, and lets the app's frame be framed by it. */
export async function serve(page: Page, site: string): Promise<void> {
  const context = page.context();
  if (served.has(context)) return;
  served.add(context);
  // A phone app shows a mini app in a webview, where this is all the app has of the client: in the
  // app's frame alone, and handed over to the client's page, which stands on the same origin.
  await context.addInitScript((path) => {
    if (window.top === window || window.parent !== window.top || !window.top!.location.pathname.startsWith(path) || !new URLSearchParams(window.top!.location.search).has("phone")) return;
    (window as unknown as Record<string, unknown>).ReactNativeWebView = { postMessage: (text: string) => (window.top as unknown as { fromWebview: (text: string) => void }).fromWebview(text) };
  }, PATH);
  // The app's frame reads the stand's chain on 127.0.0.1: Chromium asks for that (Local Network Access).
  await context.grantPermissions(["local-network-access"]).catch(() => undefined);
  const origin = new URL(site).origin;
  await context.route((url) => url.origin === origin && url.pathname === PATH, (route) => route.fulfill({ contentType: "text/html; charset=utf-8", body: html() }));
  await context.route(`${site}/**`, async (route) => {
    const request = route.request();
    const frame = request.frame();
    if (request.resourceType() !== "document" || frame.parentFrame() === null || request.url().includes(PATH)) return route.fallback();
    const response = await route.fetch();
    const headers = { ...response.headers() };
    for (const name of Object.keys(headers)) {
      if (name.toLowerCase() === "content-security-policy") headers[name] = headers[name]!.replace(/frame-ancestors [^;]*;?\s*/g, "");
      if (name.toLowerCase() === "x-frame-options") delete headers[name];
    }
    await route.fulfill({ response, headers });
  });
}

const clientUrl = (site: string, query: Record<string, string>) => `${new URL(PATH, site).href}?${new URLSearchParams(query)}`;

/** The app's frame in the client, once the client has one. */
export async function appFrame(page: Page, site: string): Promise<Frame> {
  const origin = new URL(site).origin;
  for (let i = 0; i < 200; i++) {
    const frame = page.frames().find((f) => f.parentFrame() === page.mainFrame() && f.url().startsWith(origin) && !f.url().includes(PATH));
    if (frame) return frame;
    await page.waitForTimeout(100);
  }
  throw new Error("the Farcaster client shows no app frame");
}

/** Whose client it is: the account it holds, its number there, whether it is the phone app, and the token of its notifications. */
export interface Holder {
  rpc: string;
  account: string;
  fid?: number;
  phone?: boolean;
  token?: string;
}

const holding = (o: Holder): Record<string, string> => ({ rpc: o.rpc, account: o.account, ...(o.fid ? { fid: String(o.fid) } : {}), ...(o.phone ? { phone: "1" } : {}), ...(o.token ? { token: o.token } : {}) });

/** Opens the client with the app at `url` (the launcher), or from a cast's card (`embed`). */
export async function openClient(page: Page, site: string, o: Holder & { url: string; embed?: string }): Promise<void> {
  await serve(page, site);
  await page.goto(clientUrl(site, { view: "app", app: o.url, ...holding(o), ...(o.embed ? { embed: o.embed } : {}) }));
  await clientDrawn(page);
}

/** Waits until the client shows what it opened: the app once it said it is ready, or its own home. */
export async function clientDrawn(page: Page): Promise<void> {
  await page.waitForFunction(() => document.body.dataset.ready === "1", null, { timeout: 45_000 });
}

/** The person closes aHand: the client shows its home. */
export async function closeApp(page: Page): Promise<void> {
  await Promise.all([page.waitForURL(/view=home/), page.evaluate(() => (window as unknown as { clientHome: () => void }).clientHome())]);
  await clientDrawn(page);
}

/** A notification comes up on this client. */
export async function notifyClient(page: Page, note: { title: string; body: string; target: string }): Promise<void> {
  await page.evaluate((shown) => (window as unknown as { clientNotify: (note: typeof shown) => void }).clientNotify(shown), note);
}

/**
 * Reloads the client: in a recording a phone is drawn short of its screen until it navigates after
 * the director takes the stage, and a client's app moves only inside its frame.
 */
export async function settleClient(page: Page): Promise<void> {
  await page.reload();
  await page.waitForFunction(() => document.body.dataset.ready === "1", null, { timeout: 45_000 });
}

export interface CastShown {
  from: string;
  color: string;
  text: string;
  embed: string;
  title: string;
  reward: string;
}

/** Shows the client's feed with one cast; the persona taps its card to open the app from it. */
export async function showCast(page: Page, site: string, cast: CastShown, o: Holder): Promise<void> {
  await serve(page, site);
  const words = LANG === "ru" ? { reward_word: "Награда", open_word: "Лента" } : { reward_word: "Reward", open_word: "Home" };
  await page.goto(clientUrl(site, { view: "feed", cast: JSON.stringify({ ...cast, ...words }), ...holding(o) }));
}

/** The casts the app asked the client to compose, oldest first. */
export async function castsOf(page: Page): Promise<{ text: string; embeds?: string[] }[]> {
  const log = await page.evaluate(() => (window as unknown as { hostLog?: Record<string, unknown>[] }).hostLog ?? []);
  return log.filter((e) => e.composeCast).map((e) => e.composeCast as { text: string; embeds?: string[] });
}

export const HOST = Symbol("farcaster client page");

/**
 * The app inside the client, as a Page for the verbs: locators, navigation and scripts go to the
 * app's frame (found again on each use: the frame changes when the client opens another cast),
 * the rest to the client's page. `[HOST]` is the client's page, for the director's overlay.
 */
export function clientPage(host: Page, site: string): Page {
  const origin = new URL(site).origin;
  const frame = (): Frame => {
    const found = host.frames().find((f) => f.parentFrame() === host.mainFrame() && f.url().startsWith(origin) && !f.url().includes(PATH));
    if (!found) throw new Error("the Farcaster client shows no app frame now");
    return found;
  };
  const toFrame = new Set(["getByTestId", "getByRole", "getByText", "getByLabel", "getByPlaceholder", "locator", "evaluate", "waitForFunction", "waitForSelector", "url", "content", "title", "frameLocator"]);
  return new Proxy(host, {
    get(target, name, receiver) {
      if (name === HOST) return host;
      if (name === "goto") return (url: string, options?: object) => frame().goto(url.startsWith("/") ? new URL(url, site).href : url, options);
      if (name === "reload") return (options?: object) => frame().goto(frame().url(), options);
      if (typeof name === "string" && toFrame.has(name)) {
        const value = (frame() as unknown as Record<string, unknown>)[name];
        return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(frame()) : value;
      }
      const value = Reflect.get(target, name, receiver);
      return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
  }) as Page;
}

/** The client's own page behind a verb's page (the page itself when it is no client). */
export const hostOf = (page: Page): Page => ((page as unknown as Record<symbol, Page>)[HOST] ?? page);
