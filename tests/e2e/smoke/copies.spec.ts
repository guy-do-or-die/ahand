/**
 * One person on two devices of their own: a device is a browser context, and the two share nothing
 * but the account. What the first keeps of a raised Hand reaches the second sealed, through the
 * stand's relay (apps/web/src/store/copies.ts).
 */
import { expect, test, type Browser, type Page } from "@playwright/test";
import { pickDevAccount } from "../lib/accounts";
import { allowClipboard } from "../lib/clipboard";
import { deviceAll } from "../lib/feat-my/store";
import { compose, copied, craft, swipe } from "../lib/feat-raise/raise";

test.describe.configure({ timeout: 180_000 });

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
