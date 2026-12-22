/**
 * The kept copy when its network is silent: the build's own network address is cut off, so a Hand
 * opened from its link says the network does not answer. In a copy one plain link stands under
 * that line, "Enter another network address"; it leads to /without-us, where the field stands
 * without the lens while the network stays silent. Another address of the same network typed
 * there opens the Hand. On the site the line has no such link: a typed address could not be
 * reached there. Everything but the page's own file and the typed address is refused and listed,
 * the survival drill's way (tests/e2e/lib/fork/survival.ts).
 *
 *   bun infra/stand/stand.ts up --slot 8        # built, not --dev: the copy is made by the build
 *   STAND_SLOT=8 bunx playwright test tests/e2e/smoke/copy-silent.spec.ts
 *
 * AHAND_SHOTS_DIR=<folder> puts the screenshots there instead of the test's own output folder.
 */
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

import { ACCOUNTS } from "../lib/accounts";
import { lensOn } from "../lib/lens";
import { readStand, seed, standSlot, type StandInfo } from "../lib/stand";

test.describe.configure({ mode: "serial" });

interface Run {
  fixtures: { expired: { handId: string; address: string } };
}

let stand: StandInfo;
let run: Run;
let work: string;
let onDisk: string;
/** The stand's chain under its other name: another address of the same network, as a person's own would be. */
let ownRpc: string;

const at = (page: string, to: string): string => `${page}?at=${encodeURIComponent(to)}`;

test.beforeAll(() => {
  stand = readStand();
  if (stand.mode !== "built") throw new Error(`slot ${standSlot()} is a dev stand: the copy is made by a build (bun infra/stand/stand.ts up --slot ${standSlot()})`);
  ownRpc = stand.rpc.replace("127.0.0.1", "localhost");
  expect(ownRpc).not.toBe(stand.rpc);
  run = seed<Run>(standSlot(), ["expired"]);
  work = mkdtempSync(join(tmpdir(), "ahand-copy-silent-"));
});

test.afterAll(() => {
  if (work) rmSync(work, { recursive: true, force: true });
});

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env.AHAND_SHOTS_DIR ?? test.info().outputPath();
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${name}.png`), fullPage: true });
}

/**
 * Someone with only the copy: the page's own file and `typed` reach out, everything else is
 * refused and listed (the build's own network address first of all; what the index of names was
 * asked, apart).
 */
async function cutOff(browser: Browser): Promise<{ context: BrowserContext; page: Page; refused: string[]; names: string[] }> {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const refused: string[] = [];
  const names: string[] = [];
  const typed = new URL(ownRpc).origin;
  await context.route(
    () => true,
    (route) => {
      const url = route.request().url();
      if (url.startsWith("file:") || url.startsWith("data:") || url.startsWith("blob:") || new URL(url).origin === typed) return route.continue();
      if (new URL(url).pathname.startsWith("/ns/batch/")) names.push(url);
      else refused.push(new URL(url).origin);
      return route.abort("blockedbyclient");
    },
  );
  await context.routeWebSocket(
    () => true,
    (socket) => {
      refused.push(new URL(socket.url()).origin);
      socket.close({ code: 1011, reason: "cut off" });
    },
  );
  return { context, page: await context.newPage(), refused, names };
}

async function openLink(page: Page, link: string): Promise<void> {
  await page.getByTestId("landing-open-ask").click();
  await page.getByTestId("landing-open-input").fill(link);
  await page.getByTestId("landing-open-submit").click();
}

test("the site hands over the copy", async ({ page }) => {
  await page.goto("/without-us");
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("without-us-get").click()]);
  const file = join(work, "ahand.html");
  await download.saveAs(file);
  onDisk = pathToFileURL(file).href;
});

test("with its network silent, the copy links from the failure line to a network address field shown without the lens, and a typed address opens the Hand", async ({ browser }) => {
  test.setTimeout(120_000);
  expect(onDisk, "the first test saved no copy").toBeTruthy();
  const expired = run.fixtures.expired;
  const { context, page, refused, names } = await cutOff(browser);
  const errors: string[] = [];
  // WebKit at times reports a request refused above as an error of the page. Only the refused address passes.
  const ofTheRefused = (text: string) => text.includes("due to access control checks") && text.includes(`/${new URL(stand.rpc).host}/`);
  page.on("pageerror", (error) => {
    if (!ofTheRefused(String(error))) errors.push(String(error));
  });

  await page.goto(onDisk);
  await openLink(page, expired.address);
  await expect(page.getByTestId("hand-unreachable")).toBeVisible({ timeout: 30_000 });
  const link = page.getByTestId("shell-other-network");
  await expect(link).toHaveText("Enter another network address");
  await expect(page.getByTestId("hand-unreachable").getByTestId("shell-other-network")).toHaveCount(1);
  await shot(page, "copy-silent-hand-en");

  // The same line in Russian.
  await page.getByTestId("shell-lang").click();
  await page.getByTestId("shell-lang-ru").click();
  await expect(link).toHaveText("Ввести другой адрес сети");
  await shot(page, "copy-silent-hand-ru");

  await link.click();
  expect(page.url()).toBe(at(onDisk, "/without-us"));
  await expect(page.locator("html")).not.toHaveAttribute("data-lens", "on");
  const field = page.getByTestId("without-us-rpc");
  await expect(field).toBeVisible();
  await expect(field).toHaveAttribute("data-calm", "true");
  await expect(field.locator("label")).toHaveText("Адрес сети");
  await shot(page, "copy-silent-without-us-ru");
  await page.getByTestId("shell-lang").click();
  await page.getByTestId("shell-lang-en").click();
  await expect(field.locator("label")).toHaveText("Network address");
  await shot(page, "copy-silent-without-us-en");

  // The lens only adds: the field is not drawn under it a second time.
  await page.getByTestId("shell-lens").click();
  await expect(page.locator("html")).toHaveAttribute("data-lens", "on");
  await expect(page.getByTestId("without-us-rpc")).toHaveCount(1);
  await page.getByTestId("shell-lens").click();
  await expect(page.locator("html")).not.toHaveAttribute("data-lens", "on");

  await page.getByTestId("without-us-rpc-input").fill(ownRpc);
  await page.getByTestId("without-us-rpc-use").click();
  // The page loads again and the network answers through the typed address: the field goes back under the lens, and keeps it.
  await expect(page.getByTestId("without-us-own")).toBeVisible();
  await expect(field).toHaveCount(0, { timeout: 20_000 });
  await page.getByTestId("shell-lens").click();
  await expect(field).toHaveAttribute("data-value", ownRpc);
  await expect(field).not.toHaveAttribute("data-calm", "true");
  await page.getByTestId("shell-lens").click();

  await page.goto(onDisk);
  await openLink(page, expired.address);
  await expect(page.getByTestId("hand-expired")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("shell-other-network")).toHaveCount(0);
  await shot(page, "copy-silent-hand-opened");

  // Only the build's own network address was refused, and the index of names for this Hand's raiser: the copy asked for nothing else.
  expect([...new Set(refused)]).toEqual([new URL(stand.rpc).origin]);
  const accounts = names.flatMap((url) => decodeURIComponent(url).toLowerCase().match(/0x[0-9a-f]{40}/g) ?? []);
  expect([...new Set(accounts)]).toEqual([ACCOUNTS.find(({ index }) => index === 1)!.address.toLowerCase()]);
  expect(errors).toEqual([]);
  await context.close();
});

test("on the site the same failure line has no such link", async ({ browser }) => {
  test.setTimeout(60_000);
  const context = await browser.newContext({ baseURL: stand.site!, viewport: { width: 390, height: 844 } });
  await context.route((url) => url.origin === new URL(stand.rpc).origin, (route) => route.abort());
  const page = await context.newPage();
  await page.goto("/");
  await openLink(page, run.fixtures.expired.address);
  await expect(page.getByTestId("hand-unreachable")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("shell-other-network")).toHaveCount(0);
  await page.goto("/without-us");
  await expect(page.getByTestId("without-us-rpc")).toHaveCount(0);
  await lensOn(page);
  await expect(page.getByTestId("without-us-copy")).toBeVisible();
  await expect(page.getByTestId("without-us-rpc")).toHaveCount(0);
  await context.close();
});
