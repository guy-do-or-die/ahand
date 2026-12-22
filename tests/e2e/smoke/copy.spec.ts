/**
 * The copy people keep, with no site: the one file the /without-us screen hands over is saved and
 * its sha256 is the one the site named. Opened from disk it draws, moves and reads the chain, and
 * with a wallet that can see a file it sends back an expired Hand opened from its old link. Put
 * in a folder of a bare file server on another port (no rule for unknown paths, no headers), with
 * the build's own network address cut off and another typed under the lens, it thanks a pasted
 * answer and delivers waiting money. Each result is read from the chain. The site is asked for
 * nothing after the download.
 *
 *   bun infra/stand/stand.ts up --slot 7        # built, not --dev: the copy is made by the build
 *   STAND_SLOT=7 bunx playwright test tests/e2e/smoke/copy.spec.ts
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { zeroHash, type Address, type Hex } from "viem";

import { account } from "../lib/accounts";
import { injectWallet, rpcCall } from "../lib/exit-page/provider";
import { lensOn } from "../lib/lens";
import { balanceOf, hands, pending, rpc, thanks, type Rpc } from "../lib/rpc";
import { readStand, seed, standSlot, tokenOf, type StandInfo } from "../lib/stand";
import { HOLD_PRESS_MS } from "../lib/ways";

test.describe.configure({ mode: "serial" });

interface Fixture {
  handId: string;
  address: string;
  reward: string;
  giveAddress?: string;
  giver?: Address;
}
interface Run {
  accounts: Record<string, Address>;
  fixtures: {
    expired: Fixture;
    give: Fixture;
    blocked: Fixture & { pending: { token: Address; payee: Address; amount: string }; unblock: { to: Address; data: Hex } };
  };
}

const RAISER = account(1);
/** A folder with a space in its name, some way down: the copy needs neither the root of an address nor a tidy path. */
const FOLDER = "kept files/2026";

let stand: StandInfo;
let chain: Rpc;
let run: Run;
let work: string;
let file: string;
let server: Server;
/** The copy's page address on the bare server, and on disk. */
let served: string;
let onDisk: string;
/** The stand's chain under its other name: another address for the same network, as a person's own would be. */
let ownRpc: string;

test.beforeAll(() => {
  stand = readStand();
  if (stand.mode !== "built") throw new Error(`slot ${standSlot()} is a dev stand: the copy is made by a build (bun infra/stand/stand.ts up --slot ${standSlot()})`);
  chain = rpc(stand.rpc);
  ownRpc = stand.rpc.replace("127.0.0.1", "localhost");
  expect(ownRpc).not.toBe(stand.rpc);
  run = seed<Run>(standSlot(), ["expired", "give", "blocked"]);
  work = mkdtempSync(join(tmpdir(), "ahand-copy-"));
});

test.afterAll(() => {
  server?.close();
  if (work) rmSync(work, { recursive: true, force: true });
});

/** A file server and nothing more: a file that exists, or 404. No headers of its own, no page for unknown paths. */
function serve(dir: string): Promise<Server> {
  const made = createServer((request, response) => {
    const path = decodeURIComponent(new URL(request.url ?? "/", "http://x").pathname);
    const found = join(dir, path);
    if (path.includes("..") || !existsSync(found) || statSync(found).isDirectory()) return void response.writeHead(404).end("not found\n");
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(readFileSync(found));
  });
  return new Promise((done) => made.listen(0, "localhost", () => done(made)));
}

/** The copy's page address for an address of the app: the page stays the file, the app's address rides in `at`. */
const at = (page: string, to: string): string => `${page}?at=${encodeURIComponent(to)}`;

/** Someone with a wallet of their own, on the served copy, with the build's network address cut off for the page. */
async function person(browser: Browser): Promise<{ context: BrowserContext; page: Page; asked: string[] }> {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await context.route((url) => url.origin === new URL(stand.rpc).origin, (route) => route.abort());
  const page = await context.newPage();
  const asked: string[] = [];
  page.on("request", (request) => {
    if (!request.url().startsWith("data:")) asked.push(new URL(request.url()).origin);
  });
  await injectWallet(page, stand.rpc, RAISER.address);
  await page.goto(at(served, "/without-us"));
  await expect(page.getByTestId("without-us-own")).toHaveText("This is your own copy. It works without the site.");
  await expect(page.getByTestId("without-us-get")).toHaveCount(0);
  await expect(page.getByTestId("without-us-as-file")).toHaveCount(0);
  await lensOn(page);
  await page.getByTestId("without-us-rpc-input").fill(ownRpc);
  await page.getByTestId("without-us-rpc-use").click();
  await expect(page.getByTestId("without-us-rpc")).toHaveAttribute("data-value", ownRpc, { timeout: 15_000 });
  return { context, page, asked };
}

/** Connects the outside wallet from the header and closes the person's sheet it opens. */
async function connect(page: Page): Promise<void> {
  await page.getByTestId("shell-log-in").click();
  await page.locator('[data-testid="kit-connect-option"][data-value="test.anvil"]').click();
  await expect(page.getByTestId("shell-person-open").first()).toHaveAttribute("data-value", RAISER.address);
  await expect(page.getByTestId("shell-person")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("shell-person")).toBeHidden();
}

test("the one file the site hands over has the sha256 the site named, and holds all of itself", async ({ page }) => {
  await page.goto("/without-us");
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("without-us-get").click()]);
  expect(download.suggestedFilename()).toBe("ahand.html");
  mkdirSync(join(work, FOLDER), { recursive: true });
  file = join(work, FOLDER, "ahand.html");
  await download.saveAs(file);

  await lensOn(page);
  const named = await page.getByTestId("without-us-copy").getAttribute("data-hash");
  expect(named).toMatch(/^[0-9a-f]{64}$/);
  const bytes = readFileSync(file);
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(named!);
  await expect(page.getByTestId("without-us-copy")).toContainText("sha256sum ahand.html");

  const html = bytes.toString("utf8");
  expect(html).toContain('<meta name="ahand-copy" content="1" />');
  expect(html).toMatch(/script-src 'self' 'sha256-[A-Za-z0-9+/=]+';/);
  expect(html).toMatch(/connect-src [^;]* https: http:\/\/127\.0\.0\.1:\* http:\/\/localhost:\*;/);
  // Nothing of it is at an address: no script, style or picture to fetch.
  expect(html).not.toMatch(/<script[^>]*\bsrc=|<link[^>]*rel="(?:stylesheet|modulepreload)"|["'`]\/assets\/|["'`]\/ahand-/);

  server = await serve(work);
  served = `http://localhost:${(server.address() as AddressInfo).port}/${FOLDER.split("/").map(encodeURIComponent).join("/")}/ahand.html`;
  onDisk = pathToFileURL(file).href;
  expect(new URL(served).origin).not.toBe(new URL(stand.site!).origin);
});

test("opened from disk it draws, moves, survives a reload and reads the chain, and says a crypto app cannot see a file", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.goto(onDisk);
  await expect(page.getByTestId("landing-open-ask")).toBeVisible();

  // The footer shows the link under the lens.
  await page.getByTestId("shell-lens").click();
  await page.getByTestId("shell-footer-without-us").click();
  await page.getByTestId("shell-lens").click();
  expect(page.url()).toBe(at(onDisk, "/without-us"));
  await expect(page.getByTestId("without-us-own")).toBeVisible();
  await expect(page.getByTestId("without-us-as-file")).toHaveText("Opened as a file, it shows everything. A crypto app in the browser can't see a file: open it at an address.");
  await expect(page.getByTestId("without-us-serve")).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("without-us-as-file")).toBeVisible();
  // The lens by its own switch (the giver for it starts from a page with an address).
  await page.getByTestId("shell-lens").click();
  await expect(page.locator("html")).toHaveAttribute("data-lens", "on");
  await expect(page.getByTestId("without-us-serve")).toContainText("python3 -m http.server 8080 --bind 127.0.0.1");

  // The contract's own figures, read from the chain by a page with no address of its own.
  await page.goto(at(onDisk, "/core"));
  await expect(page.getByTestId("core-cap")).toHaveAttribute("data-value", "15552000", { timeout: 20_000 });
  await expect(page.getByTestId("core-build-hash")).toHaveAttribute("data-state", "copy");
  await page.goBack();
  await expect(page.getByTestId("without-us-own")).toBeVisible();
  expect(errors).toEqual([]);
  await context.close();
});

test("from disk, with a wallet that can see a file, it sends back an expired Hand opened from its old link", async ({ browser }) => {
  test.setTimeout(120_000);
  const expired = run.fixtures.expired;
  const usd = tokenOf(stand, "usd").address;
  const before = await balanceOf(chain, usd, RAISER.address);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await injectWallet(page, stand.rpc, RAISER.address);
  await page.goto(onDisk);
  await page.getByTestId("landing-open-ask").click();
  await page.getByTestId("landing-open-input").fill(expired.address);
  await page.getByTestId("landing-open-submit").click();
  // A file has no address of its own: it stands in for the site it was built from, so the site's link opens as its own.
  await expect(page.getByTestId("hand-expired")).toBeVisible({ timeout: 20_000 });
  expect(page.url().startsWith(`${onDisk}?at=`)).toBe(true);
  await connect(page);
  await page.getByTestId("hand-refund").click({ delay: HOLD_PRESS_MS });
  await expect(page.getByTestId("hand-closed")).toHaveAttribute("data-value", "refunded", { timeout: 30_000 });
  expect((await hands(chain, stand.core, BigInt(expired.handId))).closedAt).toBeGreaterThan(0);
  expect((await balanceOf(chain, usd, RAISER.address)) - before).toBe(BigInt(expired.reward));
  await context.close();
});

test("an address that answers for no network, or is not one, changes nothing", async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(at(served, "/without-us"));
  await lensOn(page);
  const said = page.getByTestId("without-us-rpc-said");
  await page.getByTestId("without-us-rpc-input").fill("http://rpc.example");
  await page.getByTestId("without-us-rpc-use").click();
  await expect(said).toHaveAttribute("data-value", "bad");
  // The copy's own file server answers, but not as a network would.
  await page.getByTestId("without-us-rpc-input").fill(served);
  await page.getByTestId("without-us-rpc-use").click();
  await expect(said).toHaveAttribute("data-value", "silent", { timeout: 15_000 });
  await expect(page.getByTestId("without-us-rpc")).toHaveAttribute("data-value", "");
  await expect(page.getByTestId("without-us-rpc-reset")).toHaveCount(0);
  await context.close();
});

test("in a folder of a bare server, the copy thanks a pasted answer whose address names the site", async ({ browser }) => {
  test.setTimeout(120_000);
  expect(served, "the first test served no copy").toBeTruthy();
  const give = run.fixtures.give;
  const usd = tokenOf(stand, "usd").address;
  const before = await balanceOf(chain, usd, give.giver!);
  const { context, page, asked } = await person(browser);
  await page.goto(at(served, "/thank"));
  await page.getByTestId("thank-input").fill(give.giveAddress!);
  await page.getByTestId("thank-open").click();
  await expect(page.getByTestId("thank-predicted")).toBeVisible({ timeout: 25_000 });
  await connect(page);
  await expect(page.getByTestId("thank-cost")).toBeVisible({ timeout: 20_000 });
  await page.getByTestId("thank-swipe").click({ delay: HOLD_PRESS_MS });
  await expect(page.getByTestId("thank-done")).toBeVisible({ timeout: 45_000 });
  expect((await thanks(chain, stand.core, BigInt(give.handId))).giveHash).not.toBe(zeroHash);
  expect((await balanceOf(chain, usd, give.giver!)) > before).toBe(true);
  // Only the copy's own page and the typed network address were asked for, and the build's own
  // address, cut off: /without-us asks it whether the network answers before another is typed.
  const origins = new Set(asked);
  expect(origins.has(new URL(served).origin) && origins.has(new URL(ownRpc).origin)).toBe(true);
  expect([...origins].filter((origin) => ![served, ownRpc, stand.rpc].some((url) => new URL(url).origin === origin))).toEqual([]);
  await context.close();
});

test("the copy delivers waiting money, and goes back to the build's own addresses when asked", async ({ browser }) => {
  test.setTimeout(120_000);
  const { token, payee } = run.fixtures.blocked.pending;
  const unblock = run.fixtures.blocked.unblock;
  const hash = (await rpcCall(stand.rpc, "eth_sendTransaction", [{ from: run.accounts.anyone, to: unblock.to, data: unblock.data }])) as Hex;
  await chain.client.waitForTransactionReceipt({ hash });
  const waiting = await pending(chain, stand.core, token, payee);
  expect(waiting > 0n).toBe(true);
  const before = await balanceOf(chain, token, payee);
  const { context, page } = await person(browser);
  await page.goto(at(served, `/waiting?for=${payee}`));
  const withdrawToPayee = page.getByTestId("waiting-withdraw-to-payee").first();
  await expect(withdrawToPayee).toBeVisible({ timeout: 25_000 });
  await connect(page);
  await withdrawToPayee.click({ delay: HOLD_PRESS_MS });
  await expect(page.getByTestId("waiting-withdrawn").first()).toBeVisible({ timeout: 45_000 });
  expect(await pending(chain, stand.core, token, payee)).toBe(0n);
  expect((await balanceOf(chain, token, payee)) - before).toBe(waiting);

  await page.goto(at(served, "/without-us"));
  await page.getByTestId("without-us-rpc-reset").click();
  await expect(page.getByTestId("without-us-rpc")).toHaveAttribute("data-value", "");
  await expect(page.getByTestId("without-us-rpc-reset")).toHaveCount(0);
  await context.close();
});
