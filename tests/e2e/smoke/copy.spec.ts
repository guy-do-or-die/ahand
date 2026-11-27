/**
 * The copy people keep, with no site: the archive the /without-us screen hands over is saved,
 * unpacked and served by a bare file server on another port; the folder's hash is the one the
 * site named. The build's own network address is then cut off for the page, the copy is told
 * another under the lens, and with a wallet from outside the app it thanks a pasted answer, sends
 * back an expired Hand opened from its old link, and delivers waiting money. Each result is read
 * from the chain. The site is asked for nothing after the download.
 *
 *   bun infra/stand/stand.ts up --slot 7        # built, not --dev: the copy is packed from real files
 *   STAND_SLOT=7 bunx playwright test tests/e2e/smoke/copy.spec.ts
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, extname, join } from "node:path";

import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { zeroHash, type Address, type Hex } from "viem";

import { readZip } from "../../../apps/web/pack";
import { hashDir } from "../../../tools/manifest";
import { account } from "../lib/accounts";
import { injectWallet, rpcCall } from "../lib/exit-page/provider";
import { lensOn } from "../lib/lens";
import { balanceOf, hands, pending, rpc, thanks, type Rpc } from "../lib/rpc";
import { readStand, seed, standSlot, tokenOf, type StandInfo } from "../lib/stand";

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
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json", ".woff2": "font/woff2" };

let stand: StandInfo;
let chain: Rpc;
let run: Run;
let folder: string;
let work: string;
let server: Server;
let copy: string;
/** The stand's chain under its other name: another address for the same network, as a person's own would be. */
let ownRpc: string;

test.beforeAll(() => {
  stand = readStand();
  if (stand.mode !== "built") throw new Error(`slot ${standSlot()} is a dev stand: the copy is packed from a build (bun infra/stand/stand.ts up --slot ${standSlot()})`);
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

/** A file server with no headers of its own; a path with no extension gets index.html, as any static host can be told to. */
function serve(dir: string): Promise<Server> {
  const made = createServer((request, response) => {
    const path = decodeURIComponent(new URL(request.url ?? "/", "http://x").pathname);
    let file = join(dir, path);
    if (path.includes("..")) return void response.writeHead(400).end();
    if (!existsSync(file) || statSync(file).isDirectory()) {
      if (extname(path) !== "") return void response.writeHead(404).end("not found\n");
      file = join(dir, "index.html");
    }
    response.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
  });
  return new Promise((done) => made.listen(0, "localhost", () => done(made)));
}

/** Someone with a wallet of their own, on the copy, with the build's network address cut off for the page. */
async function person(browser: Browser): Promise<{ context: BrowserContext; page: Page; asked: string[] }> {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await context.route((url) => url.origin === new URL(stand.rpc).origin, (route) => route.abort());
  const page = await context.newPage();
  const asked: string[] = [];
  page.on("request", (request) => asked.push(new URL(request.url()).origin));
  await injectWallet(page, stand.rpc, RAISER.address);
  await page.goto(`${copy}/without-us`);
  await expect(page.getByTestId("without-us-own")).toHaveText("This is your own copy. It works without the site.");
  await expect(page.getByTestId("without-us-get")).toHaveCount(0);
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

test("the archive unpacks to the folder whose hash the site named, and its page is marked a copy", async ({ page }) => {
  await page.goto("/without-us");
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("without-us-get").click()]);
  expect(download.suggestedFilename()).toBe("ahand-app.zip");
  const saved = join(work, "ahand-app.zip");
  await download.saveAs(saved);

  for (const entry of readZip(readFileSync(saved))) {
    mkdirSync(dirname(join(work, entry.path)), { recursive: true });
    writeFileSync(join(work, entry.path), entry.bytes);
  }
  folder = join(work, "ahand-app");
  await lensOn(page);
  const named = await page.getByTestId("without-us-copy").getAttribute("data-hash");
  expect(named).toMatch(/^[0-9a-f]{64}$/);
  expect(hashDir(folder).hash).toBe(named!);
  expect((JSON.parse(readFileSync(join(folder, "build.json"), "utf8")) as { hash: string }).hash).toBe(named!);

  const index = readFileSync(join(folder, "index.html"), "utf8");
  expect(index).toContain('<meta name="ahand-copy" content="1" />');
  expect(index).toMatch(/connect-src [^;]* https: http:\/\/127\.0\.0\.1:\* http:\/\/localhost:\*;/);
  expect(index).toContain("script-src 'self';");

  server = await serve(folder);
  copy = `http://localhost:${(server.address() as AddressInfo).port}`;
  expect(new URL(copy).origin).not.toBe(new URL(stand.site!).origin);
});

test("an address that answers for no network, or is not one, changes nothing", async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(`${copy}/without-us`);
  await lensOn(page);
  const said = page.getByTestId("without-us-rpc-said");
  await page.getByTestId("without-us-rpc-input").fill("http://rpc.example");
  await page.getByTestId("without-us-rpc-use").click();
  await expect(said).toHaveAttribute("data-value", "bad");
  // The copy's own file server answers, but not as a network would.
  await page.getByTestId("without-us-rpc-input").fill(`${copy}/build.json`);
  await page.getByTestId("without-us-rpc-use").click();
  await expect(said).toHaveAttribute("data-value", "silent", { timeout: 15_000 });
  await expect(page.getByTestId("without-us-rpc")).toHaveAttribute("data-value", "");
  await expect(page.getByTestId("without-us-rpc-reset")).toHaveCount(0);
  await context.close();
});

test("the copy thanks a pasted answer whose address names the site", async ({ browser }) => {
  test.setTimeout(120_000);
  expect(copy, "the first test served no copy").toBeTruthy();
  const give = run.fixtures.give;
  const usd = tokenOf(stand, "usd").address;
  const before = await balanceOf(chain, usd, give.giver!);
  const { context, page, asked } = await person(browser);
  await page.goto(`${copy}/thank`);
  await page.getByTestId("thank-input").fill(give.giveAddress!);
  await page.getByTestId("thank-open").click();
  await expect(page.getByTestId("thank-predicted")).toBeVisible({ timeout: 25_000 });
  await connect(page);
  await expect(page.getByTestId("thank-cost")).toBeVisible({ timeout: 20_000 });
  await page.getByTestId("thank-swipe").click();
  await expect(page.getByTestId("thank-done")).toBeVisible({ timeout: 45_000 });
  expect((await thanks(chain, stand.core, BigInt(give.handId))).giveHash).not.toBe(zeroHash);
  expect((await balanceOf(chain, usd, give.giver!)) > before).toBe(true);
  // Only the copy's own files and the typed network address were asked for.
  expect([...new Set(asked)].sort()).toEqual([copy, new URL(ownRpc).origin].sort());
  await context.close();
});

test("the copy sends back an expired Hand opened from its old link", async ({ browser }) => {
  test.setTimeout(120_000);
  const expired = run.fixtures.expired;
  const usd = tokenOf(stand, "usd").address;
  const before = await balanceOf(chain, usd, RAISER.address);
  const { context, page } = await person(browser);
  await page.goto(`${copy}/`);
  await page.getByTestId("landing-open-ask").click();
  await page.getByTestId("landing-open-input").fill(expired.address);
  await page.getByTestId("landing-open-submit").click();
  // A link made for the site is named as such, and opens here on one more press.
  await page.getByRole("button", { name: "Open it here" }).click();
  await expect(page.getByTestId("hand-times-up")).toBeVisible({ timeout: 20_000 });
  await connect(page);
  await page.getByTestId("hand-send-back").click();
  await expect(page.getByTestId("hand-closed")).toHaveAttribute("data-value", "refunded", { timeout: 30_000 });
  expect((await hands(chain, stand.core, BigInt(expired.handId))).closedAt).toBeGreaterThan(0);
  expect((await balanceOf(chain, usd, RAISER.address)) - before).toBe(BigInt(expired.reward));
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
  await page.goto(`${copy}/waiting?for=${payee}`);
  const deliver = page.getByTestId("waiting-deliver").first();
  await expect(deliver).toBeVisible({ timeout: 25_000 });
  await connect(page);
  await deliver.click();
  await expect(page.getByTestId("waiting-withdrawn").first()).toBeVisible({ timeout: 45_000 });
  expect(await pending(chain, stand.core, token, payee)).toBe(0n);
  expect((await balanceOf(chain, token, payee)) - before).toBe(waiting);

  await page.goto(`${copy}/without-us`);
  await page.getByTestId("without-us-rpc-reset").click();
  await expect(page.getByTestId("without-us-rpc")).toHaveAttribute("data-value", "");
  await expect(page.getByTestId("without-us-rpc-reset")).toHaveCount(0);
  await context.close();
});
