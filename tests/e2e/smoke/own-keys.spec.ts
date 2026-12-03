/**
 * Keys of an account's own, in a real browser against a real local chain and relay:
 *
 *   STAND_SLOT=1 bunx playwright test tests/e2e/smoke/own-keys.spec.ts
 *
 * The stand is opened by the name `localhost` whatever the run's base address (`byName`):
 * WebAuthn refuses a page opened by an IP address. Chromium only: the virtual authenticator with
 * PRF is DevTools'.
 *
 * Account 5 in the dev wallet confirms with added entropy, so its confirmation gives no master
 * and the device keeps its keys. Here it takes keys of its own:
 *
 * - a passkey of this site made on /my/raised (Chromium's virtual authenticator with PRF: DevTools'
 *   `WebAuthn.addVirtualAuthenticator`, `hasPrf`). A Hand raised after it has no locked copy;
 *   after a reload the passkey, not the account, opens the keys, and "Show the link again"
 *   rebuilds a link that opens the same Hand;
 * - a spare key file is offered right after the passkey, without the lens; the key file, saved
 *   again under the lens (the same key), opens the same keys in another browser context (another
 *   device, with no passkey): "Rebuild a link from another device's code" finds the Hand there;
 * - an authenticator without PRF: the page says a passkey here cannot hold the keys, and the
 *   device keeps them as before.
 */
import { readFile } from "node:fs/promises";

import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

import { pickDevAccount } from "../lib/accounts";
import { allowClipboard } from "../lib/clipboard";
import { compose, copied, craft, swipe } from "../lib/feat-raise/raise";
import { deviceAll } from "../lib/feat-my/store";
import { lensOn } from "../lib/lens";

test.describe.configure({ mode: "serial", timeout: 180_000 });
// The virtual authenticator is Chromium's (DevTools); the WebKit and Firefox test builds have none with PRF.
test.skip(({ browserName }) => browserName !== "chromium", "a virtual passkey with PRF exists in Chromium only");

/**
 * The stand's site by a name. WebAuthn refuses a page opened by an IP address (a relying party is a
 * domain), and a stand is served on 127.0.0.1: the same server is opened as `localhost`, which a
 * browser always resolves to this machine. A site that already has a name is opened as it is.
 */
function byName(site: string): string {
  const url = new URL(site);
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(url.hostname) || url.hostname === "[::1]") url.hostname = "localhost";
  return url.origin;
}

let site: string;
test.beforeAll(({ baseURL }) => {
  site = byName(baseURL!);
});

async function device(browser: Browser, prf: boolean | undefined): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ baseURL: site, viewport: { width: 390, height: 844 }, acceptDownloads: true });
  await allowClipboard(context);
  const page = await context.newPage();
  if (prf !== undefined) {
    const session = await context.newCDPSession(page);
    await session.send("WebAuthn.enable");
    await session.send("WebAuthn.addVirtualAuthenticator", {
      options: { protocol: "ctap2", ctap2Version: "ctap2_1", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true, hasPrf: prf },
    });
  }
  return { context, page };
}

async function raise(page: Page, title: string): Promise<{ handId: string; address: string }> {
  await page.goto("/raise");
  // A hand raised before still on the screen: the person starts another, as they would.
  const another = page.getByRole("button", { name: /Raise another hand/ });
  await expect(page.getByTestId("raise-what").or(another).first()).toBeVisible({ timeout: 20_000 });
  if (await another.isVisible()) await another.click();
  await expect(page.getByTestId("raise-what")).toBeVisible({ timeout: 20_000 });
  await compose(page, { title, reward: "5" });
  await swipe(page, 5);
  const up = page.getByTestId("raise-up");
  await expect(up).toBeVisible({ timeout: 40_000 });
  return { handId: (await up.getAttribute("data-hand-id"))!, address: await copied(page) };
}

async function inAs5(page: Page, path: string): Promise<void> {
  await page.goto(path);
  if (!(await page.getByTestId("shell-person-open").isVisible())) await pickDevAccount(page, 5);
}

let firstContext: BrowserContext;
let first: Page;
let keyed: { handId: string; address: string };
let book: string;
let keyFile: string;
let spare: string;

test("a passkey made on /my/raised opens the keys of account 5's new hands: no locked copy, and after a reload the link is shown again", async ({ browser }) => {
  ({ context: firstContext, page: first } = await device(browser, true));
  // Before the passkey: the device keeps this hand's keys, and says so.
  const before = await raise(first, `Before the passkey ${Date.now() % 100000}`);
  await expect(first.getByTestId("raise-locked-copy")).toBeVisible();
  await first.getByTestId("raise-saved-tick").check();
  // The tick has dropped the locked copy once it can no longer be changed: only then is the page left.
  await expect(first.getByTestId("raise-saved-tick")).toBeDisabled();

  await inAs5(first, "/my/raised");
  await expect(first.getByTestId("my-unlock")).toHaveAttribute("data-value", "unlocked", { timeout: 20_000 });
  await expect(first.getByTestId("my-unlock")).toContainText("answers differently each time");
  await first.getByTestId("my-own-make").click();
  await expect(first.getByTestId("my-own-state")).toHaveAttribute("data-value", "done", { timeout: 20_000 });
  // The spare key file is offered at once, without the lens.
  expect(await first.locator("html").getAttribute("data-lens")).not.toBe("on");
  const [spareDownload] = await Promise.all([first.waitForEvent("download"), first.getByTestId("my-own-spare").click()]);
  spare = await readFile((await spareDownload.path())!, "utf8");
  expect(spare).toMatch(/^aHand-key\/1 31337 0x[0-9a-fA-F]{40} 0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc 0x[0-9a-f]{64} [0-9a-f]{8}$/m);
  const books = await deviceAll<{ raiser: string; book: string; own?: Record<string, { way: string }> }>(first, "books");
  const mine = books.find((record) => record.raiser === "0x9965507d1a55bcc2695c58ba16fb37d819b0a4dc")!;
  expect(Object.values(mine.own ?? {}).map((own) => own.way)).toEqual(["passkey"]);
  book = mine.book;

  // After it: the hand's keys come from the passkey, so there is no locked copy to keep.
  keyed = await raise(first, `After the passkey ${Date.now() % 100000}`);
  await expect(first.getByTestId("raise-locked-copy")).toHaveCount(0);

  // A reload: the passkey opens the keys again, and the link is rebuilt from them.
  await inAs5(first, `/my/raised/31337/${keyed.handId}`);
  await expect(first.getByTestId("my-unlock")).toHaveAttribute("data-value", "unlocked", { timeout: 20_000 });
  await first.getByTestId("my-show-link").click();
  const row = first.getByTestId("my-link-row");
  await expect(row).toHaveAttribute("data-words", "attached", { timeout: 20_000 });
  await expect(first.getByTestId("my-locked-copy")).toHaveCount(0);
  const opened = craft<{ handId: string; description: { status: string; title: string } }>("open", (await row.getAttribute("data-value"))!);
  expect(opened.handId).toBe(keyed.handId);
  expect(opened.description.status).toBe("attached");
  expect(opened.description.title).toContain("After the passkey");

  // The hand raised before the passkey still opens from what the device kept for it.
  await inAs5(first, `/my/raised/31337/${before.handId}`);
  await expect(first.getByText("Before the passkey")).toBeVisible({ timeout: 20_000 });
});

test("the key file saved under the lens opens the same keys on another device, and rebuilds the hand's link there", async ({ browser }) => {
  await lensOn(first);
  await inAs5(first, "/my/raised");
  await expect(first.getByTestId("my-unlock")).toHaveAttribute("data-value", "unlocked", { timeout: 20_000 });
  const [download] = await Promise.all([first.waitForEvent("download"), first.getByTestId("my-file-save").click()]);
  keyFile = await readFile((await download.path())!, "utf8");
  expect(keyFile).toMatch(/^aHand-key\/1 31337 0x[0-9a-fA-F]{40} 0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc 0x[0-9a-f]{64} [0-9a-f]{8}$/m);
  expect(keyFile).toContain("Whoever has this file can open the links and replies");
  // The same key as the spare saved right after the passkey was made.
  const keyLine = (text: string) => text.split("\n").find((line) => line.startsWith("aHand-key/1"));
  expect(keyLine(keyFile)).toBe(keyLine(spare));

  const { context, page } = await device(browser, undefined);
  await lensOn(page);
  await inAs5(page, "/my/raised");
  await page.getByTestId("my-file-open").setInputFiles({ name: "ahand-key.txt", mimeType: "text/plain", buffer: Buffer.from(keyFile) });
  await expect(page.getByTestId("my-file-state")).toHaveAttribute("data-value", "opened", { timeout: 20_000 });
  await page.getByTestId("my-rebuild-input").fill(book);
  await page.getByTestId("my-rebuild-hand").fill(keyed.handId);
  await page.getByTestId("my-rebuild-submit").click();
  const result = page.getByTestId("my-rebuild-result");
  await expect(result).toBeVisible({ timeout: 30_000 });
  expect(craft<{ handId: string }>("open", (await result.getAttribute("data-value"))!).handId).toBe(keyed.handId);
  await context.close();
  await firstContext.close();
});

test("an authenticator without PRF: the page says a passkey here can't hold the keys, and nothing is kept as if it could", async ({ browser }) => {
  const { context, page } = await device(browser, false);
  await raise(page, `Without PRF ${Date.now() % 100000}`);
  await page.getByTestId("raise-saved-tick").check();
  await inAs5(page, "/my/raised");
  await expect(page.getByTestId("my-unlock")).toHaveAttribute("data-value", "unlocked", { timeout: 20_000 });
  await page.getByTestId("my-own-make").click();
  await expect(page.getByTestId("my-own-state")).toHaveAttribute("data-value", "no-prf", { timeout: 20_000 });
  await expect(page.getByTestId("my-own-state")).toContainText("A passkey here can't hold aHand's keys.");
  const books = await deviceAll<{ own?: unknown }>(page, "books");
  expect(books.every((record) => record.own === undefined)).toBe(true);
  await context.close();
});
