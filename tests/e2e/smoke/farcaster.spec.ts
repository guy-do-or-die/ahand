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
import { STAND_MINI_APP } from "../../../infra/stand/stand";
import { account, pickDevAccount } from "../lib/accounts";
import { deviceAll } from "../lib/feat-my/store";
import { lensOn } from "../lib/lens";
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
  // The raise unlocked this account, and the device kept it: the Hand's page opens with no question.
  await expect(page.getByTestId("my-unlock")).toHaveAttribute("data-value", "unlocked", { timeout: 20_000 });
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

test("after a pass the code stands on the page; made in a client, a public Hand's code opens the mini app on the Hand, in a browser the site", async ({ browser }) => {
  test.setTimeout(120_000);
  const raiser = await phone(browser, "en", "light", false);
  await raised(raiser, "public");
  const link = await linkIn(raiser.getByTestId("raise-copy"));
  expect(link).not.toContain("#");
  await raiser.context().close();

  // Passed on inside a client: the code is on the page and holds the mini app's address with the new short link's path.
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await insideFarcaster(context, { account: 2 });
  const shaker = await context.newPage();
  await shaker.goto(link);
  await shaker.getByTestId("hand-shake").click();
  await expect(shaker.getByTestId("shake-swipe")).toBeVisible({ timeout: 20_000 });
  await expect(shaker.locator("#shake-name")).toBeVisible({ timeout: 20_000 });
  await shaker.getByTestId("shake-swipe").click();
  const code = shaker.getByTestId("shake-qr-code");
  await expect(code).toBeVisible({ timeout: 30_000 });
  // The code is in sight as the screen settles: a phone held up shows it without a scroll.
  const box = (await code.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(844);
  // And the first of the link's ways under it, on a phone's screen as a client leaves it (about 660 px high).
  const first = (await shaker.getByTestId("shake-copy").locator("button").first().boundingBox())!;
  expect(first.y + first.height).toBeLessThanOrEqual(660);
  const passed = await linkIn(shaker.getByTestId("shake-copy"));
  const path = new URL(passed).pathname;
  await expect(code).toHaveAttribute("data-value", `${STAND_MINI_APP}${path}`);
  await expect(shaker.getByTestId("shake-qr-code")).toContainText("Opens in Farcaster");
  // The site's own code stays a row away, for someone with no Farcaster.
  await shaker.getByTestId("kit-link-more").click();
  await shaker.getByTestId("shake-qr").click();
  await expect(shaker.getByTestId("shake-qr-site")).toHaveAttribute("data-value", passed);
  await shaker.keyboard.press("Escape");
  await context.close();

  // Passed on in a browser: the same place, the site's own address.
  const plain = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await plain.goto(link);
  await plain.getByTestId("hand-shake").click();
  await expect(plain.getByTestId("shake-swipe")).toBeVisible({ timeout: 20_000 });
  await pickDevAccount(plain, 4);
  await expect(plain.locator("#shake-name")).toBeVisible({ timeout: 20_000 });
  await plain.getByTestId("shake-swipe").click();
  await expect(plain.getByTestId("shake-qr-code")).toBeVisible({ timeout: 30_000 });
  const plainPassed = await linkIn(plain.getByTestId("shake-copy"));
  await expect(plain.getByTestId("shake-qr-code")).toHaveAttribute("data-value", plainPassed);
  await expect(plain.getByTestId("shake-qr")).toHaveCount(0);
  await plain.close();
});

test("where the client's wallet signs nothing, a pass under one's name says so, and the lens shows what the wallet answered", async ({ browser }) => {
  test.setTimeout(120_000);
  const raiser = await phone(browser, "en", "light", false);
  await raised(raiser, "public");
  const link = await linkIn(raiser.getByTestId("raise-copy"));
  await raiser.context().close();

  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await insideFarcaster(context, { account: 2, signs: { code: -32603, message: "Operation reached timeout: wallets:connect" } });
  const shaker = await context.newPage();
  await shaker.goto(link);
  await shaker.getByTestId("hand-shake").click();
  await expect(shaker.locator("#shake-name")).toBeVisible({ timeout: 20_000 });
  await lensOn(shaker);
  await shaker.getByTestId("shake-swipe").click();
  await expect(shaker.getByTestId("shake-error")).toHaveAttribute("data-value", "shake.error.unconfirmed", { timeout: 30_000 });
  await expect(shaker.getByTestId("shake-said")).toContainText("wallets:connect");
  await context.close();
});

for (const [what, signs] of [
  ["never answers", { afterMs: Infinity }],
  ["signs after the press", { afterMs: 16_000 }],
  ["says no after the press", { afterMs: 16_000, refuse: true }],
] as const)
  test(`where the client's wallet ${what}, "Make it anonymously" in the waiting card makes the pass with no name, the same share and address, and the wallet's late answer changes nothing`, async ({ browser }) => {
    test.setTimeout(150_000);
    const raiser = await phone(browser, "en", "light", false);
    await raised(raiser, "public");
    const link = await linkIn(raiser.getByTestId("raise-copy"));
    await raiser.context().close();

    // Account 5 has a Farcaster name on the stand ("mila"): a pass under it would show it to the next reader.
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    await insideFarcaster(context, { account: 5, signs });
    const shaker = await context.newPage();
    await shaker.goto(link);
    await shaker.getByTestId("hand-shake").click();
    await expect(shaker.locator("#shake-name")).toBeVisible({ timeout: 20_000 });
    // A share kept: 1%.
    await shaker.locator('[data-testid="shake-margin-chip"][data-value="100"]').click();
    await shaker.getByTestId("shake-swipe").click();
    await expect(shaker.getByTestId("shake-busy")).toContainText("Your account has not answered yet.", { timeout: 20_000 });
    await shaker.getByTestId("shake-anonymously").click();
    const readBack = shaker.getByTestId("shake-read-back");
    await expect(readBack).toBeVisible({ timeout: 30_000 });
    await expect(readBack).toHaveAttribute("data-payee", account(5).address);
    await expect(readBack).toHaveAttribute("data-bps", "100");
    const made = await linkIn(shaker.getByTestId("shake-copy"));
    if (Number.isFinite(signs.afterMs)) {
      // The wallet's late answer comes: the same screen and link, no error over it.
      await shaker.waitForTimeout(signs.afterMs);
      await expect(readBack).toBeVisible();
      await expect(shaker.getByTestId("shake-error")).toHaveCount(0);
      expect(await linkIn(shaker.getByTestId("shake-copy"))).toBe(made);
    }
    await context.close();
    // The next reader is not told the shaker's name: the pass carries none.
    const next = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await next.goto(made);
    await expect(next.getByTestId("hand-card")).toBeVisible({ timeout: 20_000 });
    await next.waitForTimeout(2_000);
    await expect(next.getByTestId("hand-card")).not.toContainText("mila");
    await next.close();
  });

test("inside a client, logged in with its own account, one's own sheet is under the name the client calls it by, and no index is asked for it", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await insideFarcaster(context, { account: 2, user: { fid: 4242, username: "stand-person" } });
  const page = await context.newPage();
  const asked: string[] = [];
  page.on("request", (request) => {
    if (/\/ns\/batch\//.test(request.url())) asked.push(request.url());
  });
  await page.goto("/");
  await page.getByTestId("shell-person-open").click();
  await expect(page.getByTestId("shell-person-name")).toContainText("@stand-person", { timeout: 20_000 });
  await page.keyboard.press("Escape");
  await lensOn(page);
  await page.getByTestId("shell-person-open").click();
  await expect(page.getByTestId("shell-person-name-from")).toHaveAttribute("data-value", "farcaster");
  await expect(page.getByTestId("shell-person-name-from")).not.toContainText("read through");
  // One's own sheet asked no index for the account.
  expect(asked.filter((url) => url.toLowerCase().includes(account(2).address.slice(2).toLowerCase()))).toEqual([]);
  // What others are shown of the account, its own page, is the name their screens read, not the
  // client's word for it: this account has no name in the stand's index, so others see the worked-out one.
  await page.getByTestId("shell-person-name").click();
  await expect(page).toHaveURL(new RegExp(`/p/${account(2).address}$`));
  await expect(page.getByTestId("person-block").getByTestId("shell-person-name-from")).toHaveAttribute("data-value", "address", { timeout: 20_000 });
  await expect(page.getByTestId("person-block")).not.toContainText("@stand-person");
  // A name the client gives that a name may not be stays the worked-out one.
  await context.close();
  const odd = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await insideFarcaster(odd, { account: 2, user: { fid: 4243, username: "Not A Name!" } });
  const other = await odd.newPage();
  await other.goto("/");
  await other.getByTestId("shell-person-open").click();
  await expect(other.getByTestId("shell-person-name")).toBeVisible({ timeout: 20_000 });
  await expect(other.getByTestId("shell-person-name")).not.toContainText("@");
  await odd.close();
});

test("inside a client a name from Farcaster opens that account's profile there; in a browser the name opens the account's own page", async ({ browser }) => {
  test.setTimeout(120_000);
  // Account 5 is "mila" on Farcaster on the stand (infra/stand/stand.ts STAND_NAMES), number 7.
  const raising = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await insideFarcaster(raising, { account: 5 });
  const raiser = await raising.newPage();
  await raiser.goto("/raise");
  await compose(raiser, { title: "Who can lend a ladder this weekend?", reward: "5", mode: "public" });
  await swipe(raiser, 5);
  await expect(raiser.getByTestId("raise-up")).toBeVisible({ timeout: 30_000 });
  const link = await linkIn(raiser.getByTestId("raise-copy"));
  await raising.close();

  const reading = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await insideFarcaster(reading, { account: 2 });
  const reader = await reading.newPage();
  await reader.goto(link);
  await reader.getByTestId("kit-hand-raiser").click();
  const sheet = reader.getByTestId("shell-person");
  await expect(sheet).toContainText("@mila", { timeout: 20_000 });
  await reader.getByTestId("shell-person-profile").click();
  await expect.poll(() => asked(reader)).toContain(`viewProfile ${JSON.stringify({ fid: 7 })}`);
  await reading.close();

  const plain = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await plain.goto(link);
  await plain.getByTestId("kit-hand-raiser").click();
  await expect(plain.getByTestId("shell-person")).toContainText("mila", { timeout: 20_000 });
  await expect(plain.getByTestId("shell-person-profile")).toHaveCount(0);
  await expect(plain.getByTestId("shell-person-name")).toHaveAttribute("href", /^\/p\/0x[0-9a-fA-F]{40}$/);
  await plain.close();
});

test("inside a client, over a hidden Hand, the raiser's name opens no profile, no page and no glyph, and no index is asked", async ({ browser }) => {
  test.setTimeout(120_000);
  const raising = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await insideFarcaster(raising, { account: 5 });
  const raiser = await raising.newPage();
  await raiser.goto("/raise");
  await compose(raiser, { title: "Who can lend a ladder this weekend?", reward: "5", mode: "hidden" });
  await swipe(raiser, 5);
  await expect(raiser.getByTestId("raise-up")).toBeVisible({ timeout: 30_000 });
  const link = await linkIn(raiser.getByTestId("raise-copy"));
  await raising.close();

  const reading = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await insideFarcaster(reading, { account: 2 });
  const reader = await reading.newPage();
  const names: string[] = [];
  reader.on("request", (request) => {
    if (request.url().includes("/ns/batch/")) names.push(request.url());
  });
  await reader.goto(link);
  await reader.getByTestId("kit-hand-raiser").click();
  const sheet = reader.getByTestId("shell-person");
  await expect(sheet).toHaveAttribute("data-who", "other", { timeout: 20_000 });
  await expect(sheet).not.toContainText("@mila");
  await expect(sheet.getByTestId("shell-person-profile")).toHaveCount(0);
  await expect(sheet.getByTestId("shell-person-name")).toHaveCount(0);
  await expect(sheet.getByTestId("shell-person-link")).toHaveCount(0);
  expect(names).toEqual([]);
  await reading.close();
});

test("dropped at 0%, the anonymous pass names nobody; and a wallet that answers after the person went Back makes no pass behind their back", async ({ browser }) => {
  test.setTimeout(150_000);
  const raiser = await phone(browser, "en", "light", false);
  await raised(raiser, "public");
  const link = await linkIn(raiser.getByTestId("raise-copy"));
  await raiser.context().close();

  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await insideFarcaster(context, { account: 2, signs: { afterMs: Infinity } });
  const shaker = await context.newPage();
  await shaker.goto(link);
  await shaker.getByTestId("hand-shake").click();
  await expect(shaker.locator("#shake-name")).toBeVisible({ timeout: 20_000 });
  await shaker.getByTestId("shake-swipe").click();
  await shaker.getByTestId("shake-anonymously").click({ timeout: 20_000 });
  const readBack = shaker.getByTestId("shake-read-back");
  await expect(readBack).toBeVisible({ timeout: 30_000 });
  await expect(readBack).toHaveAttribute("data-payee", "");
  await expect(readBack).toHaveAttribute("data-bps", "0");
  await context.close();

  const late = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await insideFarcaster(late, { account: 3, signs: { afterMs: 6_000 } });
  const leaver = await late.newPage();
  await leaver.goto(link);
  await leaver.getByTestId("hand-shake").click();
  await expect(leaver.locator("#shake-name")).toBeVisible({ timeout: 20_000 });
  await leaver.getByTestId("shake-swipe").click();
  await expect(leaver.getByTestId("shake-busy")).toBeVisible();
  await leaver.goBack();
  await expect(leaver.getByTestId("hand-card")).toBeVisible({ timeout: 20_000 });
  // The wallet answers now: nothing is made, held or recorded for a screen nobody is on.
  await leaver.waitForTimeout(9_000);
  expect(await deviceAll(leaver, "shaken")).toEqual([]);
  await expect(leaver.getByTestId("shake-read-back")).toHaveCount(0);
  await late.close();
});

test("dropped at 0% after the person pressed for \"Me\" themselves, the anonymous pass still names them", async ({ browser }) => {
  test.setTimeout(120_000);
  const raiser = await phone(browser, "en", "light", false);
  await raised(raiser, "public");
  const link = await linkIn(raiser.getByTestId("raise-copy"));
  await raiser.context().close();

  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await insideFarcaster(context, { account: 2, signs: { afterMs: Infinity } });
  const shaker = await context.newPage();
  await shaker.goto(link);
  await shaker.getByTestId("hand-shake").click();
  await expect(shaker.locator("#shake-name")).toBeVisible({ timeout: 20_000 });
  const payee = shaker.locator("#shake-payee");
  await payee.getByRole("radio", { name: "No one" }).click();
  await payee.getByRole("radio", { name: "Me", exact: true }).click();
  await shaker.getByTestId("shake-swipe").click();
  await shaker.getByTestId("shake-anonymously").click({ timeout: 20_000 });
  const readBack = shaker.getByTestId("shake-read-back");
  await expect(readBack).toBeVisible({ timeout: 30_000 });
  await expect(readBack).toHaveAttribute("data-payee", account(2).address);
  await expect(readBack).toHaveAttribute("data-bps", "0");
  await context.close();
});
