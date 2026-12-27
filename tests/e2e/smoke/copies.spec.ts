/**
 * One person on two devices of their own: a device is a browser context, and the two share nothing
 * but the account. What the first keeps of a raised Hand reaches the second sealed, through the
 * stand's relay (apps/web/src/store/copies.ts, helped.ts). With sync off on a device nothing of
 * its own leaves it.
 */
import { expect, test, type Browser, type Page } from "@playwright/test";
import { pickDevAccount } from "../lib/accounts";
import { allowClipboard } from "../lib/clipboard";
import { deviceAll } from "../lib/feat-my/store";
import { HOLD_PRESS_MS } from "../lib/ways";
import { compose, copied, craft, dumpDb, swipe } from "../lib/feat-raise/raise";

test.describe.configure({ timeout: 75_000 });

async function device(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await allowClipboard(context);
  return context.newPage();
}

async function raised(page: Page, who: number, title: string): Promise<{ handId: string; address: string }> {
  await page.goto("/raise");
  await compose(page, { title, details: "The details stay in the link.", reward: "5", mode: "hidden" });
  await swipe(page, who);
  const up = page.getByTestId("raise-up");
  await expect(up).toBeVisible({ timeout: 40_000 });
  return { handId: (await up.getAttribute("data-hand-id"))!, address: await copied(page) };
}

test("a hidden hand raised on one device opens on another with its words and its link, and a stranger's list has nothing of it", async ({ browser }) => {
  const title = `Two devices ${Date.now() % 1_000_000}`;
  const a = await device(browser);
  const { handId, address } = await raised(a, 1, title);
  await expect.poll(async () => (await deviceAll(a, "copies")).length, { timeout: 20_000 }).toBeGreaterThan(0);
  const kept = JSON.stringify(await deviceAll(a, "copies"));
  expect(kept).not.toContain(title);

  const b = await device(browser);
  await b.goto("/my/raised");
  await pickDevAccount(b, 1);
  const row = b.getByTestId("my-item").filter({ hasText: title });
  await expect(row).toHaveCount(1, { timeout: 30_000 });
  await row.getByRole("link").first().click();
  await expect(b.getByTestId("hand-card")).toContainText(title, { timeout: 20_000 });
  await b.getByTestId("my-show-link").click();
  const link = b.getByTestId("my-link-row");
  await expect(link).toHaveAttribute("data-words", "attached", { timeout: 20_000 });
  const again = craft<{ handId: string; description: { status: string; title: string } }>("open", (await link.getAttribute("data-value"))!);
  expect(again).toMatchObject({ handId, description: { status: "attached", title } });
  expect(craft<{ handId: string }>("open", address).handId).toBe(handId);

  const c = await device(browser);
  await c.goto("/my/raised");
  await pickDevAccount(c, 2);
  await c.waitForTimeout(4000);
  await expect(c.getByTestId("my-item").filter({ hasText: title })).toHaveCount(0);
  for (const page of [a, b, c]) await page.context().close();
});

/** Opens a page of the account's, logging in where the load left nobody in. */
async function into(page: Page, path: string, who: number): Promise<void> {
  await page.goto(path);
  await page.getByTestId("shell-person-open").or(page.getByTestId("shell-log-in")).first().waitFor({ timeout: 30_000 });
  if (!(await page.getByTestId("shell-person-open").isVisible())) await pickDevAccount(page, who);
}

/** A page of the app's reached with the opened link still in the tab. */
async function onward(page: Page, address: string, path: string): Promise<void> {
  await page.goto(address);
  await expect(page.getByTestId("hand-card")).toHaveAttribute("data-state", "open", { timeout: 20_000 });
  await page.evaluate((to) => {
    window.history.pushState(null, "", to);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, path);
}

test("what a person answered and passed on stands on their other device, the conversation goes on from there, and nothing of it is left there once the account is out", async ({ browser }) => {
  const at = Date.now() % 1_000_000;
  const words = `I mend cameras, since ${at}`;
  const r = await device(browser);
  const { handId, address } = await raised(r, 2, `Who mends cameras ${at}`);

  const b = await device(browser);
  await onward(b, address, "/give");
  await b.getByTestId("give-words").fill(words);
  await b.getByTestId("give-gist").fill("Bring it on Monday.");
  await b.getByRole("radio", { name: "Me", exact: true }).click();
  await pickDevAccount(b, 4);
  await b.getByTestId("give-swipe").click({ delay: HOLD_PRESS_MS });
  await expect(b.getByTestId("give-delivered")).toHaveAttribute("data-value", /^[1-9]/, { timeout: 30_000 });
  await onward(b, address, "/shake");
  await expect(b.getByTestId("shake-swipe")).toBeVisible({ timeout: 20_000 });
  if (!(await b.getByTestId("shell-person-open").isVisible())) await pickDevAccount(b, 4);
  // A hidden Hand is passed on by nobody, and still it is in the list of the account that did it.
  await b.getByTestId("shake-swipe").click();
  await expect(b.getByTestId("shake-read-back")).toHaveAttribute("data-payee", "", { timeout: 20_000 });
  // Both are on their way from the screens they were done on.
  await expect.poll(async () => (await deviceAll<{ ids?: string[] }>(b, "copies")).flatMap((one) => one.ids ?? []).map((id) => id.split(":")[0]).sort(), { timeout: 20_000 }).toEqual(["given", "shaken"]);

  const a = await device(browser);
  // The relay is slow: until it has answered the list says that something is on its way, never that there is nothing.
  let slow = 4000;
  await a.routeWebSocket(/:\d+\/?$/, (ws) => {
    const relay = ws.connectToServer();
    relay.onMessage((message) => void setTimeout(() => ws.send(message), slow));
  });
  await into(a, "/my/given", 4);
  await expect(a.locator(".ah-loading")).toHaveCount(1, { timeout: 20_000 });
  await expect(a.getByText("Loading", { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(a.getByText("No answers sent yet.")).toHaveCount(0);
  if (process.env.SHOTS) await a.screenshot({ path: `${process.env.SHOTS}/loading.png` });
  await expect(a.getByTestId("my-given-item").filter({ hasText: words })).toHaveCount(1, { timeout: 40_000 });
  await expect(a.locator(".ah-loading")).toHaveCount(0, { timeout: 20_000 });
  slow = 0;
  await into(a, "/my/shaken", 4);
  await expect(a.getByTestId("my-shaken-item").filter({ hasText: `Hand ${handId}` })).toHaveCount(1, { timeout: 30_000 });
  await into(a, "/my/given", 4);
  const item = a.getByTestId("my-given-item").filter({ hasText: words });
  await expect(item).toHaveCount(1, { timeout: 30_000 });
  await item.locator("a").first().click();
  await a.getByTestId("give-reply-input").fill("Is Monday good?");
  await a.getByTestId("give-reply-send").click();
  await into(r, `/my/raised/${handId}`, 2);
  await expect(r.getByTestId("my-thread")).toContainText("Is Monday good?", { timeout: 30_000 });

  await a.getByTestId("shell-person-open").click();
  await a.getByTestId("shell-person-log-out").click();
  await a.waitForTimeout(1200);
  const left = await dumpDb(a);
  expect(left).not.toContain(words);
  expect(left).not.toContain("Is Monday good?");
  expect(await deviceAll(a, "shaken")).toEqual([]);
  for (const page of [r, a, b]) await page.context().close();
});

test("sync turned off on a device: a hand raised there stays there, and turned on again it goes to the others", async ({ browser }) => {
  const title = `Kept here ${Date.now() % 1_000_000}`;
  const a = await device(browser);
  await into(a, "/my/raised", 3);
  await a.getByTestId("shell-person-open").click();
  const sync = a.getByTestId("shell-person-sync");
  await expect(sync).toHaveAttribute("aria-checked", "true");
  await sync.click();
  await expect(sync).toHaveAttribute("aria-checked", "false");
  // The keys that open the copies went with it.
  await expect.poll(async () => (await deviceAll<{ id: string }>(a, "copies")).filter((one) => one.id.startsWith("keys:")).length).toBe(0);
  const before = (await deviceAll(a, "copies")).length;
  const { handId } = await raised(a, 3, title);
  await into(a, "/my/raised", 3);
  await expect(a.getByTestId("my-item").filter({ hasText: title })).toHaveCount(1, { timeout: 30_000 });
  await a.waitForTimeout(3000);
  expect((await deviceAll(a, "copies")).length).toBe(before);

  const b = await device(browser);
  await into(b, "/my/raised", 3);
  await expect(b.getByTestId("my-item").filter({ hasText: `Hand ${handId}` })).toHaveCount(1, { timeout: 30_000 });
  await b.waitForTimeout(3000);
  await expect(b.getByTestId("my-item").filter({ hasText: title })).toHaveCount(0);

  await a.getByTestId("shell-person-open").click();
  await expect(sync).toHaveAttribute("aria-checked", "false");
  await sync.click();
  await expect(sync).toHaveAttribute("aria-checked", "true");
  await expect.poll(async () => (await deviceAll(a, "copies")).length, { timeout: 20_000 }).toBeGreaterThan(before);
  await into(b, "/my/raised", 3);
  await expect(b.getByTestId("my-item").filter({ hasText: title })).toHaveCount(1, { timeout: 30_000 });
  for (const page of [a, b]) await page.context().close();
});
