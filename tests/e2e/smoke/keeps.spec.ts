/**
 * The site keeps itself in the browser. A person visits once. Then the server is gone, and the
 * same address still opens in that browser and thanks with a wallet, the money read from the
 * chain. A parked host in the server's place changes nothing, and once the server is back it is
 * asked first again. On /core the person sees what the device keeps and can stop it there.
 *
 * The site is reached through a front the spec can stop: a plain server on another port that
 * passes every request on to the stand's site, headers and all.
 *
 *   bun infra/stand/stand.ts up --slot 7 --keep      # a stand keeps nothing unless asked to; --count may stand beside it
 *   STAND_SLOT=7 bunx playwright test tests/e2e/smoke/keeps.spec.ts
 */
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { zeroHash, type Address } from "viem";

import { account } from "../lib/accounts";
import { injectWallet } from "../lib/exit-page/provider";
import { balanceOf, rpc, thanks, type Rpc } from "../lib/rpc";
import { readStand, seed, standSlot, tokenOf, type StandInfo } from "../lib/stand";
import { HOLD_PRESS_MS } from "../lib/ways";

test.describe.configure({ mode: "serial" });

interface Run {
  fixtures: { give: { handId: string; giveAddress: string; giver: Address } };
}

const RAISER = account(1);
/** Headers that describe one transfer; the front sends the body it read, whole. */
const TRANSFER = new Set(["content-encoding", "content-length", "transfer-encoding", "connection", "keep-alive"]);

let stand: StandInfo;
let chain: Rpc;
let run: Run;
let context: BrowserContext;
let front: Server;
let port: number;
let site: string;
/** Every path the front was asked for, in order. */
const asked: string[] = [];
/** A pack of the build's files (apps/web/keep/packs.ts). */
const PACK = /^\/assets\/kept~[0-9a-f]{64}\.txt$/;

function listen(handler: Parameters<typeof createServer>[1], at = 0): Promise<Server> {
  const server = createServer(handler);
  return new Promise((done) => server.listen(at, "localhost", () => done(server)));
}

function stop(server: Server): Promise<void> {
  server.closeAllConnections();
  return new Promise((done) => server.close(() => done()));
}

/** The stand's site, passed on. */
const shake: Parameters<typeof createServer>[1] = (request, response) => {
  asked.push(request.url ?? "/");
  fetch(`${stand.site}${request.url}`, { redirect: "manual" }).then(
    async (answer) => {
      const headers: Record<string, string> = {};
      answer.headers.forEach((value, name) => {
        if (!TRANSFER.has(name)) headers[name] = value;
      });
      response.writeHead(answer.status, headers).end(Buffer.from(await answer.arrayBuffer()));
    },
    () => response.writeHead(502).end(),
  );
};

async function open(path: string): Promise<Page> {
  const page = await context.newPage();
  await injectWallet(page, stand.rpc, RAISER.address);
  await page.goto(`${site}${path}`);
  return page;
}

const keptHere = (page: Page) => page.evaluate(async () => (await caches.keys()).filter((name) => name.startsWith("ahand-kept-")));
const workersHere = (page: Page) => page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length);

test.beforeAll(async ({ browser }) => {
  stand = readStand();
  const page = stand.site ? await fetch(`${stand.site}/index.html`).then((answer) => answer.text()) : "";
  test.skip(!page.includes("worker-src 'self'"), `the stand in slot ${standSlot()} keeps nothing: bun infra/stand/stand.ts up --slot ${standSlot()} --keep`);
  chain = rpc(stand.rpc);
  run = seed<Run>(standSlot(), ["give"]);
  front = await listen(shake);
  port = (front.address() as AddressInfo).port;
  site = `http://localhost:${port}`;
  expect(new URL(site).origin).not.toBe(new URL(stand.site!).origin);
  // Every other spec runs with workers blocked (playwright.config.ts): this one is about the worker.
  context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, serviceWorkers: "allow" });
});

test.afterAll(async () => {
  await context?.close();
  if (front?.listening) await stop(front);
});

test("one visit keeps the build the site serves in three requests, and /core names it", async () => {
  asked.length = 0;
  const page = await open("/core");
  const kept = page.getByTestId("core-kept");
  await expect(kept).toHaveAttribute("data-state", "kept", { timeout: 30_000 });
  const served = (await page.getByTestId("core-build-value").textContent())!.trim();
  expect(served).toMatch(/^[0-9a-f]{64}$/);
  await expect(kept).toHaveAttribute("data-value", served);
  await expect(page.getByTestId("core-kept-value")).toHaveText(served);
  expect(await keptHere(page)).toEqual([`ahand-kept-${served}`]);
  // The record names the packs; the keeper asked for it and for each of them once, and for no file by itself.
  const record = (await (await fetch(`${stand.site}/build.json`)).json()) as { files: { path: string; sha256: string }[]; copy: { file: string } };
  const packs = record.files.map((file) => `/${file.path}`).filter((path) => PACK.test(path));
  expect(packs).toHaveLength(2);
  expect(asked.filter((path) => PACK.test(path)).sort()).toEqual(packs.sort());
  for (const alone of ["/exit.html", "/index.html", `/${record.copy.file}`]) expect(asked).not.toContain(alone);
  // Every file but the packs and what is not kept stands in the store under its own path, with the record's hash.
  const stored = await page.evaluate(async (name) => {
    const cache = await caches.open(name);
    return Promise.all((await cache.keys()).map(async (key) => [new URL(key.url).pathname, [...new Uint8Array(await crypto.subtle.digest("SHA-256", await (await cache.match(key))!.arrayBuffer()))].map((byte) => byte.toString(16).padStart(2, "0")).join("")] as const));
  }, `ahand-kept-${served}`);
  const held = new Map(stored);
  const left = record.files.filter((file) => held.get(`/${file.path}`) !== file.sha256).map((file) => `/${file.path}`);
  expect(left.filter((path) => !packs.includes(path) && !path.endsWith(".pdf")).sort()).toEqual([`/${record.copy.file}`, "/sw.js"]);
  await page.close();
});

test("a visit after that asks the server for the page and the worker, and for no file it holds", async () => {
  asked.length = 0;
  const page = await open("/core");
  await expect(page.getByTestId("core-kept")).toHaveAttribute("data-state", "kept");
  // The keeper waits three seconds before it looks whether there is anything to keep.
  await page.waitForTimeout(4_000);
  // /core itself reads the record the server serves at this moment. A stand that counts is also sent its numbers: they are no file.
  expect(asked.filter((path) => path !== "/sw.js" && path !== "/api/count")).toEqual(["/core", "/build.json"]);
  await page.close();
});

test("with the server gone, the same address opens there and thanks", async () => {
  test.setTimeout(120_000);
  const give = run.fixtures.give;
  const usd = tokenOf(stand, "usd").address;
  const before = await balanceOf(chain, usd, give.giver);
  await stop(front);
  await expect(fetch(`${site}/`)).rejects.toThrow();

  const page = await open("/thank");
  await page.getByTestId("thank-input").fill(give.giveAddress);
  await page.getByTestId("thank-open").click();
  await expect(page.getByTestId("thank-predicted")).toBeVisible({ timeout: 25_000 });
  await page.getByTestId("shell-log-in").click();
  await page.locator('[data-testid="kit-connect-option"][data-value="test.anvil"]').click();
  await expect(page.getByTestId("shell-person")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("shell-person")).toBeHidden();
  await expect(page.getByTestId("thank-cost")).toBeVisible({ timeout: 20_000 });
  await page.getByTestId("thank-swipe").click({ delay: HOLD_PRESS_MS });
  await expect(page.getByTestId("thank-done")).toBeVisible({ timeout: 45_000 });
  expect((await thanks(chain, stand.core, BigInt(give.handId))).giveHash).not.toBe(zeroHash);
  expect((await balanceOf(chain, usd, give.giver)) > before).toBe(true);

  // The build's own record comes from the store too: /core still names what this device runs.
  await page.goto(`${site}/core`);
  await expect(page.getByTestId("core-build-hash")).toHaveAttribute("data-state", "served");
  await expect(page.getByTestId("core-kept")).toHaveAttribute("data-state", "kept");
  await page.close();
});

test("a parked host in its place changes nothing, and the server back is asked first again", async () => {
  const parked = await listen((_request, response) => response.writeHead(404, { "content-type": "text/plain" }).end("parked\n"), port);
  const page = await open("/waiting");
  await expect(page.getByTestId("shell-header")).toBeVisible();
  await expect(page.locator('[data-screen="waiting"]')).toBeVisible({ timeout: 20_000 });
  await stop(parked);

  front = await listen(shake, port);
  asked.length = 0;
  await page.goto(`${site}/thank`);
  await expect(page.getByTestId("thank-input")).toBeVisible();
  expect(asked[0]).toBe("/thank");
  await page.close();
});

test("a person stops keeping on this device, and starts it again", async () => {
  const page = await open("/core");
  const kept = page.getByTestId("core-kept");
  await expect(kept).toHaveAttribute("data-state", "kept", { timeout: 30_000 });
  await page.getByTestId("core-kept-switch").click();
  await expect(kept).toHaveAttribute("data-state", "off");
  await expect.poll(() => keptHere(page)).toEqual([]);
  await expect.poll(() => workersHere(page)).toBe(0);

  await page.reload();
  await expect(kept).toHaveAttribute("data-state", "off");
  expect(await workersHere(page)).toBe(0);
  expect(await keptHere(page)).toEqual([]);

  await page.getByTestId("core-kept-switch").click();
  await expect(kept).toHaveAttribute("data-state", "kept", { timeout: 30_000 });
  expect(await workersHere(page)).toBe(1);
  await page.close();
});

test("while a first visit's build is still being kept, the page gets its files and Log in opens", async ({ browser }) => {
  // A front that never answers for a pack: keeping stays unfinished. Safari holds every request of a worker that is still activating, so
  // keeping under the activation left the page without its next files, and "Log in" did nothing.
  const held: ServerResponse[] = [];
  const holding = await listen((request, response) => {
    if (PACK.test(request.url ?? "")) held.push(response);
    else shake(request, response);
  });
  const fresh = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, serviceWorkers: "allow" });
  try {
    const page = await fresh.newPage();
    await injectWallet(page, stand.rpc, RAISER.address);
    await page.goto(`http://localhost:${(holding.address() as AddressInfo).port}/`);
    await expect.poll(() => held.length, { timeout: 30_000 }).toBeGreaterThan(0);
    expect(await page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
    await page.getByTestId("shell-log-in").click();
    await expect(page.getByTestId("kit-connect-option").first()).toBeVisible({ timeout: 15_000 });
  } finally {
    for (const response of held) response.writeHead(503).end();
    await fresh.close();
    await stop(holding);
  }
});
