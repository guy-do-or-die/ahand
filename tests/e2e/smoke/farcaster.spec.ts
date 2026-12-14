/**
 * A Hand's link inside a Farcaster client (apps/web/src/ui/CopyRow.tsx, docs/app.md "Inside a
 * Farcaster client"), in a real browser against the stand, with a stand-in for the client's phone
 * app around the built page (lib/farcaster.ts):
 *
 *   STAND_SLOT=1 bunx playwright test tests/e2e/smoke/farcaster.spec.ts
 *
 * Which buttons stand in every other case is apps/web/src/ui/link-out.test.tsx and
 * apps/web/tests/sending-client.tsx.
 */
import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";

import { allowClipboard } from "../lib/clipboard";
import { asked, insideFarcaster } from "../lib/farcaster";
import { compose, swipe } from "../lib/feat-raise/raise";
import { linkIn } from "../lib/ways";

const ACCOUNT = 3;
const INBOX = `openUrl "https://farcaster.xyz/~/inbox"`;

const BUTTONS = {
  ru: { unlisted: ["Скопировать ссылку", "В личку", "В ленту", "Ещё…"], public: ["В ленту", "В личку", "Скопировать", "Ещё…"], hidden: ["Скопировать ссылку", "Ещё…"] },
  en: { unlisted: ["Copy link", "Message", "Post", "More…"], public: ["Post", "Message", "Copy", "More…"], hidden: ["Copy link", "More…"] },
} as const;

/** A page in the client on a phone 320 px wide, in one language and theme. */
async function phone(browser: Browser, lang: "ru" | "en", theme: "light" | "dark", shares: boolean): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 320, height: 700 }, hasTouch: true, isMobile: true, locale: lang === "ru" ? "ru-RU" : "en-US", colorScheme: theme });
  await allowClipboard(context);
  await insideFarcaster(context, { account: ACCOUNT, shares });
  return context.newPage();
}

async function raised(page: Page, mode: "public" | "unlisted" | "hidden"): Promise<Locator> {
  await page.goto("/raise");
  await compose(page, { title: "Who can fix a bicycle wheel this week?", reward: "5", mode });
  await swipe(page, ACCOUNT);
  await expect(page.getByTestId("raise-up")).toBeVisible({ timeout: 30_000 });
  const row = page.getByTestId("raise-copy").getByTestId("kit-copy-row");
  await expect(row).toBeVisible({ timeout: 20_000 });
  return row;
}

/** One ink button over at most one row: every button a finger's size, no word wrapped or cut, the row as wide as the ink button. */
async function fits(page: Page, row: Locator): Promise<void> {
  const seen = await row.locator("button").evaluateAll((buttons) =>
    buttons.map((button) => {
      const words = document.createRange();
      words.selectNodeContents(button);
      const [box, text] = [button.getBoundingClientRect(), words.getBoundingClientRect()];
      return { ink: button.classList.contains("ah-act"), left: box.left, right: box.right, top: box.top, height: box.height, lines: text.height / parseFloat(getComputedStyle(button).fontSize), spare: Math.min(text.left - box.left, box.right - text.right) };
    }),
  );
  const [first, ...rest] = seen;
  expect(seen.map((button) => button.ink)).toEqual([true, ...rest.map(() => false)]);
  for (const button of seen) {
    expect(button.height).toBeGreaterThanOrEqual(44);
    expect(button.lines).toBeLessThan(2);
    expect(button.spare).toBeGreaterThanOrEqual(4);
  }
  expect(new Set(rest.map((button) => button.top)).size).toBe(1);
  expect(Math.abs(rest[0]!.left - first!.left)).toBeLessThan(1);
  expect(Math.abs(rest.at(-1)!.right - first!.right)).toBeLessThan(1);
  for (const [n, button] of rest.slice(1).entries()) expect(button.left - rest[n]!.right).toBeCloseTo(8, 0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
}

for (const [lang, theme] of [["ru", "light"], ["en", "dark"]] as const) {
  test(`raised in a client, each link has its own buttons, and they fit 320 px (${lang}, ${theme})`, async ({ browser }) => {
    test.setTimeout(120_000);
    const page = await phone(browser, lang, theme, true);
    for (const mode of ["unlisted", "public", "hidden"] as const) {
      const row = await raised(page, mode);
      await expect(row.locator("button")).toHaveText([...BUTTONS[lang][mode]]);
      await fits(page, row);
      // "Copied" stands in the same place, and the row holds its shape.
      await row.getByTestId("kit-copy-button").click();
      await expect(row.getByTestId("kit-copy-button")).toHaveText(lang === "ru" ? "Скопировано" : "Copied");
      await fits(page, row);
    }
    await page.context().close();
  });
}

test("where the phone enlarges text, the buttons that don't fit 320 px go to the next line, and nothing passes the screen's edge", async ({ browser }) => {
  const page = await phone(browser, "ru", "light", true);
  const row = await raised(page, "public");
  // As a webview does it: the words grow, the buttons' own sizes stay.
  for (const larger of [1.15, 1.3, 2]) {
    const lines = await row.locator("button").evaluateAll((buttons, larger) => {
      for (const button of buttons) {
        button.style.fontSize = "";
        button.style.fontSize = `${parseFloat(getComputedStyle(button).fontSize) * larger}px`;
      }
      return new Set(buttons.slice(1).map((button) => button.getBoundingClientRect().top)).size;
    }, larger);
    const edges = await row.locator("button").evaluateAll((buttons) =>
      buttons.map((button) => {
        const words = document.createRange();
        words.selectNodeContents(button);
        const [box, text] = [button.getBoundingClientRect(), words.getBoundingClientRect()];
        return { spare: Math.min(text.left - box.left, box.right - text.right), right: box.right, height: box.height };
      }),
    );
    for (const button of edges) {
      expect(button.spare).toBeGreaterThanOrEqual(4);
      expect(button.right).toBeLessThanOrEqual(edges[0]!.right + 1);
      expect(button.height).toBeGreaterThanOrEqual(44);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
    expect(lines).toBeGreaterThan(1);
  }
  await page.context().close();
});

test("Message copies the link, opens the client's messages and says to paste it there, Post casts it, More… shares it; on the Hand's own page the same buttons stand", async ({ browser }) => {
  const page = await phone(browser, "en", "light", true);
  const row = await raised(page, "unlisted");
  const link = await linkIn(page.getByTestId("raise-copy"));
  expect(link).toContain("#");

  await row.getByTestId("kit-message-button").click();
  await expect(row.getByRole("status")).toHaveText("The link is copied. Paste it into a chat.");
  await expect.poll(() => asked(page)).toEqual([INBOX]);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link);

  await row.getByTestId("kit-post-button").click();
  await expect.poll(() => asked(page)).toEqual([`composeCast ${JSON.stringify({ text: "", embeds: [link] })}`]);

  await row.getByTestId("kit-more-button").click();
  const [shared] = await asked(page);
  expect(shared).toContain("share ");
  expect(shared).toContain(link);

  const id = await page.getByTestId("raise-up").getAttribute("data-hand-id");
  await page.goto(`/my/raised/${id}`);
  await page.getByTestId("my-unlock").click();
  await page.getByTestId("my-show-link").click();
  await expect(page.getByTestId("my-link-copy").getByTestId("kit-copy-row").locator("button")).toHaveText([...BUTTONS.en.unlisted]);
  await page.context().close();
});

test("where the client's pages have no share sheet there is no More…, and no gap in its place", async ({ browser }) => {
  const page = await phone(browser, "ru", "light", false);
  const row = await raised(page, "unlisted");
  await expect(row.locator("button")).toHaveText(BUTTONS.ru.unlisted.slice(0, 3));
  await fits(page, row);
  await page.context().close();
});
