/**
 * Getting around: the viewer's own button in the header of every screen,
 * the person sheet it opens (and the same sheet for anyone else, from their name), and a long
 * screen's sections with the strip that moves between them.
 *
 *   STAND_SLOT=0 bunx playwright test tests/e2e/smoke/nav.spec.ts
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { fixtureOf, quiet, seedFixtures, visit, type SeedRun } from "../guards/lib/guard";
import { account, pickDevAccount } from "../lib/accounts";
import { deviceDelete, devicePut } from "../lib/feat-my/store";
import { lensOn } from "../lib/lens";
import { readStand } from "../lib/stand";

const stand = readStand();
let run: SeedRun;

test.beforeAll(() => {
  run = seedFixtures(["unlisted", "twoShakes"]);
});

test.beforeEach(async ({ context }) => {
  await quiet(context, stand.site!);
});

async function serious(page: Page): Promise<string[]> {
  const found = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
  return found.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`);
}

test("with no account the header says Log in, and the word opens the way in at once over the page it stands on: no head, no sheet of settings, and the link held in the tab stays", async ({ page }) => {
  await visit(page, fixtureOf(run, "unlisted").address);
  await expect(page.getByTestId("hand-shake")).toBeVisible();
  const before = page.url();
  const logIn = page.getByTestId("shell-log-in");
  await expect(logIn).toHaveText("Log in");
  // Nobody to draw a mark for, and a device that keeps no hand gets no link to its hands.
  await expect(page.getByTestId("shell-person-open")).toHaveCount(0);
  await expect(page.getByTestId("shell-my-hands")).toHaveCount(0);
  expect(await logIn.evaluate((node) => node.getBoundingClientRect().height + 8)).toBeGreaterThanOrEqual(44);
  expect(await serious(page)).toEqual([]);
  await logIn.click();
  // The way in itself, not the person sheet.
  await expect(page.getByTestId("dev-account-1")).toBeVisible();
  await expect(page.getByTestId("shell-person")).toHaveCount(0);
  // Closing it leaves the page where it was: same address, the hand still open with its actions.
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("dev-account-1")).toHaveCount(0);
  await expect(page.getByTestId("shell-person")).toHaveCount(0);
  expect(page.url()).toBe(before);
  await expect(page.getByTestId("hand-shake")).toBeVisible();
  await page.getByTestId("shell-lang").click();
  await page.getByTestId("shell-lang-ru").click();
  await expect(logIn).toHaveText("Войти");
});

test("the language is one word in the footer that opens the app's own list upward: each language under its own name, the one in use marked, walked with the arrows, closed by a choice, by Escape and by a press elsewhere", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("landing-hero")).toBeVisible();
  const bubble = page.getByTestId("shell-lang");
  // It is the footer's, with the proof and the theme, and no part of the header.
  await expect(page.getByTestId("shell-footer").getByTestId("shell-lang")).toHaveCount(1);
  await expect(page.getByTestId("shell-header").getByTestId("shell-lang")).toHaveCount(0);
  const menu = page.getByRole("menu", { name: "Language" });
  await expect(bubble).toHaveAttribute("data-value", "en");
  await expect(bubble).toHaveAttribute("aria-expanded", "false");
  await expect(bubble).toHaveAccessibleName("en , Language: English");
  await expect(menu).toHaveCount(0);
  await bubble.click();
  await expect(bubble).toHaveAttribute("aria-expanded", "true");
  const items = menu.getByRole("menuitemradio");
  expect(await items.allInnerTexts()).toEqual(["English", "Русский"]);
  await expect(items.nth(0)).toHaveAttribute("aria-checked", "true");
  await expect(items.nth(0)).toBeFocused();
  expect(await items.nth(1).evaluate((node) => node.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
  // The list stays on the screen, over its word: the page ends under the footer.
  const box = (await menu.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual((await bubble.boundingBox())!.y);
  expect(await serious(page)).toEqual([]);
  await page.keyboard.press("ArrowDown");
  await expect(items.nth(1)).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(items.nth(0)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(bubble).toBeFocused();
  // A press anywhere else closes it and changes nothing.
  await bubble.click();
  await page.mouse.click(8, 300); // the page's own margin: under no control, clear of the list
  await expect(menu).toHaveCount(0);
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  // A choice changes the language and closes the list.
  await bubble.click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await expect(page.locator("html")).toHaveAttribute("lang", "ru");
  await expect(bubble).toHaveAttribute("data-value", "ru");
  await expect(menu).toHaveCount(0);
  await bubble.click();
  await expect(page.getByRole("menu", { name: "Язык" }).getByRole("menuitemradio").nth(1)).toHaveAttribute("aria-checked", "true");
});

test("a device that keeps a hand without an account gets one quiet link to its hands beside Log in, and the header still fits a phone", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto("/");
  await expect(page.getByTestId("shell-log-in")).toBeVisible();
  await expect(page.getByTestId("shell-my-hands")).toHaveCount(0);
  // Without the link the lockup and the way in are one row, each centred on it.
  const middles = await page.evaluate(() => ["shell-logo", "shell-log-in"].map((id) => { const box = document.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect(); return Math.round((box.top + box.bottom) / 2); }));
  expect(Math.max(...middles) - Math.min(...middles)).toBeLessThanOrEqual(8);
  await devicePut(page, [{ store: "shaken", value: { id: "smoke-nav-shaken", hand: "smoke-nav-hand", chainId: 31337, core: "0x0000000000000000000000000000000000000001", handId: "1", position: 0 } }]);
  await page.reload();
  const mine = page.getByTestId("shell-my-hands");
  await expect(mine).toHaveText("My hands");
  // It leads to what this device has: the Hands it passed on.
  await expect(mine).toHaveAttribute("href", "/my/shaken");
  // The start page is drawn first: while it loads, the footer moves from under the press.
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Four gestures" })).toBeVisible();
  await page.getByTestId("shell-lang").click();
  await page.getByTestId("shell-lang-ru").click();
  await expect(mine).toHaveText("Мои руки");
  // With the link the header is still one row on a phone: the lockup, the link and the way in,
  // each centred on it, nothing off the side or into the page's margin.
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  const row = await page.evaluate(() => ["shell-logo", "shell-my-hands", "shell-log-in"].map((id) => { const box = document.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect(); return Math.round((box.top + box.bottom) / 2); }));
  expect(Math.max(...row) - Math.min(...row)).toBeLessThanOrEqual(8);
  expect(await page.getByTestId("shell-log-in").evaluate((node) => Math.round(node.getBoundingClientRect().right))).toBeLessThanOrEqual(360 - 16);
  // At 320px the row does not fit: it wraps, the way in under the lockup, and nothing runs off the side in either language.
  await page.setViewportSize({ width: 320, height: 700 });
  for (const lang of ["ru", "en"]) {
    if (lang === "en") {
      await page.getByTestId("shell-lang").click();
      await page.getByTestId("shell-lang-en").click();
      await expect(mine).toHaveText("My hands");
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), lang).toBeLessThanOrEqual(0);
    expect(await page.getByTestId("shell-log-in").evaluate((node) => Math.round(node.getBoundingClientRect().right)), lang).toBeLessThanOrEqual(320 - 16);
  }
  // A hand raised on this device belongs to its account: with nobody logged in it brings no link.
  await deviceDelete(page, "shaken", "smoke-nav-shaken");
  await devicePut(page, [{ store: "hands", value: { intent: "smoke-nav-raised", raiser: "0x0000000000000000000000000000000000000002", hand: "smoke-nav-hand" } }]);
  await page.reload();
  await expect(page.getByTestId("shell-log-in")).toBeVisible();
  await expect(mine).toHaveCount(0);
  await deviceDelete(page, "hands", "smoke-nav-raised");
  await devicePut(page, [{ store: "shaken", value: { id: "smoke-nav-shaken", hand: "smoke-nav-hand", chainId: 31337, core: "0x0000000000000000000000000000000000000001", handId: "1", position: 0 } }]);
  await page.reload();
  await mine.click();
  await expect(page).toHaveURL(/\/my\/shaken$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Hands you passed on");
});

test("logging in from the header brings the person sheet connected: the header carries the account's mark, the sheet shows its address, its money read from the token, this device's settings and the way out", async ({ page }) => {
  await page.goto("/raise");
  await page.getByTestId("shell-log-in").click();
  await expect(page.getByTestId("dev-account-1")).toBeVisible();
  await pickDevAccount(page, 1);
  const sheet = page.getByTestId("shell-person");
  const open = page.getByTestId("shell-person-open");
  await expect(sheet).toBeVisible();
  await expect(open).toHaveAttribute("data-value", account(1).address);
  await expect(page.getByTestId("shell-log-in")).toHaveCount(0);
  await expect(sheet).toHaveAttribute("data-who", "me");
  await expect(sheet.getByTestId("shell-person-address")).toHaveAttribute("data-value", account(1).address);
  // The calm view shows the address short; the whole of it is the lens's.
  await expect(sheet.getByTestId("shell-person-address")).toContainText(account(1).address.slice(0, 6));
  // It is one quiet line that copies by a press: the glyph says so, the word is a screen reader's.
  await expect(sheet.getByTestId("shell-person-address").locator(".ah-copy svg")).toHaveCount(1);
  await expect(sheet.getByTestId("shell-person-address").getByTestId("kit-copy-button")).toContainText("Copy");
  // The address's code is behind a small mark at the head's end, drawn under the head by a press, and put away by another.
  const qr = sheet.getByTestId("shell-person-qr");
  await expect(qr).toHaveAttribute("aria-expanded", "false");
  await expect(sheet.locator("[data-qr-dense]")).toHaveCount(0);
  await qr.click();
  await expect(qr).toHaveAttribute("aria-expanded", "true");
  await expect(sheet.locator('[data-qr-dense="false"]')).toHaveCount(1);
  await qr.click();
  await expect(sheet.locator("[data-qr-dense]")).toHaveCount(0);
  const balance = sheet.getByTestId("shell-person-balance");
  await expect(balance).toHaveAttribute("data-value", /^[0-9]+$/);
  await expect(balance).toContainText("$");
  await expect(sheet.getByTestId("shell-person-hands")).toBeVisible();
  // The rows say their words, not their catalogue ids.
  // The raised ones are the account's, wherever it raised them: the stand's seed raised some, and this device keeps none.
  await expect(sheet.getByTestId("shell-person-hands")).toHaveText(/^Raised\s*[1-9][0-9]*$/);
  // The other two lists stand beside it whatever they hold. The account's other devices may hold more, and nobody has read them yet: no zero is claimed.
  await expect(sheet.getByTestId("shell-person-shaken")).toHaveText("Passed on");
  await expect(sheet.getByTestId("shell-person-shaken")).toHaveAttribute("href", "/my/shaken");
  await expect(sheet.getByTestId("shell-person-given")).toHaveText("Answered");
  await expect(sheet.getByTestId("shell-person-given")).toHaveAttribute("href", "/my/given");
  await expect(sheet.getByTestId("shell-person-raise")).toHaveText("Raise a hand");
  // The gestures' row leans to neither side: the hands of its left half stand out to the left of their discs, those of the right half to the right, by the same step.
  const leans = await sheet.getByTestId("shell-person-signals").locator(".ah-signals__row button[data-signal]").evaluateAll((discs) =>
    discs.map((disc) => {
      const round = disc.getBoundingClientRect();
      const hand = disc.querySelector(".ah-ring__out")!.getBoundingClientRect();
      return Math.round(hand.left + hand.width / 2 - (round.left + round.width / 2));
    }),
  );
  expect(leans).toHaveLength(4);
  expect(leans.map(Math.sign)).toEqual([-1, -1, 1, 1]);
  expect(Math.abs(leans.reduce((sum, lean) => sum + lean, 0))).toBeLessThanOrEqual(2);
  expect(await serious(page)).toEqual([]);

  // The settings stand under their own quiet label, the group's heading as the hands' is, and shut
  // under one row that opens only on its press: in place, the rows in their order.
  const device = sheet.getByRole("heading", { level: 3, name: "This device" });
  await expect(device).toHaveClass(/ah-label/);
  expect(await device.evaluate((h) => h.className)).toBe(await sheet.getByRole("heading", { level: 3, name: "Hands" }).evaluate((h) => h.className));
  const settings = sheet.getByTestId("shell-person-settings");
  await expect(settings).toHaveAttribute("aria-expanded", "false");
  expect(await settings.evaluate((row) => row.closest("h1, h2, h3, h4"))).toBeNull();
  expect(await settings.evaluate((row) => row.closest("section")?.querySelector("h3")?.textContent)).toBe("This device");
  await expect(sheet.getByTestId("shell-person-lens")).toHaveCount(0);
  await settings.click();
  await expect(settings).toHaveAttribute("aria-expanded", "true");
  const rows = sheet.locator(`[id="${await settings.getAttribute("aria-controls")}"] .ah-person__row > span:first-child`);
  expect((await rows.allTextContents()).slice(0, 5)).toEqual(["Language", "Theme", "Details", "Names from other services", "Keep links and replies unlocked"]);
  // At the right of "Details", before its switch, quiet words name the lens's key, only with a keyboard and a fine pointer (none on a phone);
  // the switch itself names it for a screen reader. They are lighter than the language's word, and smaller and lighter than the hands' counts in the same quiet ink, so they do not read as the row's value.
  const key = sheet.getByTestId("shell-person-lens-key");
  const lens = sheet.getByTestId("shell-person-lens");
  await expect(key).toHaveText("key ?");
  await expect(key).toHaveAttribute("aria-hidden", "true");
  if (await page.evaluate(() => matchMedia("(hover: hover) and (pointer: fine)").matches)) {
    await expect(key).toBeVisible();
    const [at, of] = [(await key.boundingBox())!, (await lens.boundingBox())!];
    expect(at.x + at.width).toBeLessThanOrEqual(of.x + 1);
    expect(Math.abs(at.y + at.height / 2 - (of.y + of.height / 2))).toBeLessThanOrEqual(2);
    // The quiet label's colour, set in a lighter weight than the language's word, which is in ink.
    const look = (el: Element) => {
      const style = getComputedStyle(el);
      const parts = style.color.match(/[\d.]+/g) ?? [];
      return { weight: Number(style.fontWeight), alpha: parts.length > 3 ? Number(parts[3]) : 1, size: parseFloat(style.fontSize) };
    };
    const [hint, word] = [await key.evaluate(look), await sheet.getByTestId("shell-person-lang").evaluate(look)];
    expect(hint.weight).toBeLessThan(word.weight);
    expect(hint.alpha).toBeLessThan(word.alpha);
    const count = await sheet.getByTestId("shell-person-hands").locator(".ah-row__value").evaluate(look);
    expect(hint.weight).toBeLessThan(count.weight);
    expect(hint.size).toBeLessThan(count.size);
  } else await expect(key).toBeHidden();
  await expect(lens).toHaveAttribute("aria-keyshortcuts", "?");

  // The proof switch in the sheet is the footer's lens.
  await sheet.getByTestId("shell-person-lens").click();
  await expect(page.locator("html")).toHaveAttribute("data-lens", "on");
  await sheet.getByTestId("shell-person-lens").click();
  await expect(page.locator("html")).not.toHaveAttribute("data-lens", "on");

  // The sheet's theme switch and the footer's show the same theme, whichever was pressed: the glyph
  // turns over sideways, its dark half on the other side.
  const footerDisc = page.getByTestId("shell-theme").locator("svg");
  const sheetDisc = sheet.getByRole("button", { name: /Switch between light and dark$/ }).locator("svg");
  const turned = (disc: typeof footerDisc) => disc.evaluate((svg) => getComputedStyle(svg).transform);
  await expect(footerDisc).not.toHaveAttribute("data-dark");
  await sheet.getByRole("button", { name: /Switch between light and dark$/ }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(footerDisc).toHaveAttribute("data-dark", "");
  await expect(sheetDisc).toHaveAttribute("data-dark", "");
  // Turned about its upright axis: mirrored, not spun.
  await expect.poll(() => turned(sheetDisc)).toBe("matrix3d(-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1)");
  await sheet.getByRole("button", { name: /Switch between light and dark$/ }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(footerDisc).not.toHaveAttribute("data-dark");
  await expect.poll(() => turned(sheetDisc)).toBe("none");

  // The language in the sheet is the footer's own bubble: one word that opens the list upward,
  // and Escape closes the list and leaves the sheet.
  const bubble = sheet.getByTestId("shell-person-lang");
  await expect(bubble).toHaveAttribute("data-value", "en");
  await bubble.click();
  const list = sheet.getByRole("menu", { name: "Language" });
  await expect(list.getByRole("menuitemradio")).toHaveText(["English", "Русский"]);
  expect((await list.boundingBox())!.y).toBeLessThan((await bubble.boundingBox())!.y);
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
  await expect(sheet).toBeVisible();
  await bubble.click();
  await sheet.getByTestId("shell-person-lang-ru").click();
  await expect(bubble).toHaveAttribute("data-value", "ru");
  await expect(page.getByTestId("shell-lang")).toHaveAttribute("data-value", "ru");
  await expect(sheet.getByTestId("shell-person-raise")).toHaveText("Поднять руку");
  await bubble.click();
  await sheet.getByTestId("shell-person-lang-en").click();
  await expect(sheet.getByTestId("shell-person-raise")).toHaveText("Raise a hand");

  // A second press shuts them again.
  await settings.click();
  await expect(settings).toHaveAttribute("aria-expanded", "false");
  await expect(sheet.getByTestId("shell-person-lang")).toHaveCount(0);

  // The viewer's name goes to their own page, what anyone else is shown of the account: a link with
  // no arrow after it. The glyph beside it copies that page's link, as the address's copy mark does.
  const name = sheet.getByTestId("shell-person-name");
  const called = (await name.innerText()).trim();
  await expect(name).toHaveAttribute("href", `/p/${account(1).address}`);
  await expect(name).toHaveAccessibleName(called);
  await expect(name.locator("svg")).toHaveCount(0);
  const pageLink = sheet.getByTestId("shell-person-link");
  await expect(pageLink).toHaveAttribute("data-value", `${new URL(page.url()).origin}/p/${account(1).address}`);
  const glyph = pageLink.getByRole("button", { name: "Copy the link to this account's page" });
  await expect(glyph.locator("svg")).toHaveCount(1);
  // The glyph follows the name's last word on its line, the address's letters under both. The two
  // boxes may touch: how far a font's box goes past its line differs by engine.
  const last = await name.evaluate((element) => {
    const rects = element.getClientRects();
    const rect = rects[rects.length - 1]!;
    return { right: rect.right, top: rect.top, bottom: rect.bottom };
  });
  const glyphBox = await glyph.locator("svg").boundingBox();
  const letters = await sheet
    .getByTestId("shell-person-address")
    .getByText(/^0x/)
    .evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return range.getBoundingClientRect().top;
    });
  expect(glyphBox!.x).toBeGreaterThan(last.right);
  expect(glyphBox!.y + glyphBox!.height / 2).toBeGreaterThan(last.top);
  expect(glyphBox!.y + glyphBox!.height / 2).toBeLessThan(last.bottom);
  expect(letters).toBeGreaterThanOrEqual(last.bottom);
  await glyph.click();
  await expect(pageLink.getByTestId("kit-copy-button")).toHaveAttribute("data-state", "copied");
  // Where the clipboard is closed (a frame that gives none), the words that say so and the link go
  // under the name's line: the glyph stays where it stood, and the sheet does not grow sideways.
  await expect(pageLink.getByTestId("kit-copy-button")).toHaveAttribute("data-state", "idle");
  const before = await glyph.locator("svg").boundingBox();
  const wide = await sheet.evaluate((element) => element.scrollWidth);
  await page.evaluate(() => {
    const kept = window as unknown as { keptCopy?: [typeof navigator.clipboard.writeText, typeof document.execCommand] };
    kept.keptCopy = [navigator.clipboard.writeText, document.execCommand];
    navigator.clipboard.writeText = () => Promise.reject(new Error("closed"));
    document.execCommand = () => false;
  });
  await glyph.click();
  await expect(pageLink.getByTestId("kit-copy-button")).toHaveAttribute("data-state", "failed");
  const said = pageLink.getByRole("status");
  await expect(said).toHaveText("Couldn't copy. Select the text and copy it by hand.");
  const after = await glyph.locator("svg").boundingBox();
  expect(Math.abs(after!.x - before!.x)).toBeLessThan(1);
  expect(Math.abs(after!.y - before!.y)).toBeLessThan(1);
  expect(after!.width).toBe(before!.width);
  expect((await said.boundingBox())!.y).toBeGreaterThanOrEqual(after!.y + after!.height);
  expect(await sheet.evaluate((element) => element.scrollWidth)).toBe(wide);
  await page.evaluate(() => {
    const kept = window as unknown as { keptCopy: [typeof navigator.clipboard.writeText, typeof document.execCommand] };
    [navigator.clipboard.writeText, document.execCommand] = kept.keptCopy;
  });
  // No row for the link any more: the glyph is its one place.
  await expect(sheet.getByText("Link", { exact: true })).toHaveCount(0);
  await name.click();
  await expect(sheet).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/p/${account(1).address}$`));
  const own = page.getByTestId("person-block");
  await expect(own).toHaveAttribute("data-mine", "true");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("How others see you");
  await expect(own.getByRole("heading", { level: 2 })).toHaveText(called);
  // On its own page the name is plain words: it is that page. Its glyph stays.
  await expect(own.getByTestId("shell-person-name")).toHaveCount(0);
  await expect(own.getByTestId("shell-person-link")).toHaveAttribute("data-value", `${new URL(page.url()).origin}/p/${account(1).address}`);
  await expect(own.getByTestId("shell-person-address")).toHaveAttribute("data-value", account(1).address);
  for (const id of ["shell-person-balance", "shell-person-log-out", "shell-person-settings"]) await expect(own.getByTestId(id)).toHaveCount(0);
  // That the name was worked out from the address is evidence, the lens's: the calm page does not say it.
  await expect(own.getByTestId("shell-person-name-from")).toHaveCount(0);
  await expect(own.getByTestId("shell-person-evidence")).toHaveCount(0);
  await open.click();
  await expect(sheet).toHaveAttribute("data-who", "me");
  await expect(sheet.getByTestId("shell-person-balance")).toBeVisible();

  // A row that leads to a screen closes the sheet and goes there.
  await sheet.getByTestId("shell-person-raise").click();
  await expect(sheet).toHaveCount(0);
  await expect(page).toHaveURL(/\/raise$/);

  // The mark opens the sheet again; logging out closes it and the header says Log in once more.
  await open.click();
  await page.getByTestId("shell-person-log-out").click();
  await expect(page.getByTestId("shell-person")).toHaveCount(0);
  await expect(page.getByTestId("shell-person-open")).toHaveCount(0);
  await expect(page.getByTestId("shell-log-in")).toBeVisible();
});

test("a row of the person sheet adds one history entry: one Back returns to where the sheet was opened", async ({ page }) => {
  await page.goto("/raise");
  await expect(page.getByTestId("raise-what")).toBeVisible({ timeout: 20_000 });
  await pickDevAccount(page, 1);
  await page.getByTestId("shell-person-open").click();
  const before = await page.evaluate(() => history.length);
  await page.getByTestId("shell-person-hands").click();
  await expect(page).toHaveURL(/\/my\/raised$/);
  // The link is followed once, though both the row's own handler and the page's link handler see the press.
  expect(await page.evaluate(() => history.length)).toBe(before + 1);
  await page.goBack();
  await expect(page).toHaveURL(/\/raise$/);
  await expect(page.getByTestId("raise-what")).toBeVisible();
});

test("the line over the raiser's words opens the raiser as a person: the same sheet, with the address and nothing claimed beyond it", async ({ page }) => {
  await visit(page, fixtureOf(run, "unlisted").address);
  await page.getByTestId("kit-hand-raiser").click();
  const sheet = page.getByTestId("shell-person");
  await expect(sheet).toHaveAttribute("data-who", "other");
  await expect(sheet.getByTestId("shell-person-address")).toContainText("0x");
  // What the site knows of a person and the chain's own page for the address are evidence: the calm sheet says neither.
  await expect(sheet.getByTestId("shell-person-evidence")).toHaveCount(0);
  await expect(sheet).not.toContainText(/knows an account|worked out from the address/);
  await expect(sheet.getByTestId("shell-person-balance")).toHaveCount(0);
  await expect(sheet.getByTestId("shell-person-log-out")).toHaveCount(0);
  expect(await serious(page)).toEqual([]);
  await page.keyboard.press("?");
  await expect(sheet.getByTestId("shell-person-evidence")).toContainText("aHand knows an account by its address and nothing else.");
  await page.keyboard.press("?");
  await expect(sheet.getByTestId("shell-person-evidence")).toHaveCount(0);
});

test("a hand that came through passes reads in three beats, each amount with whose it is: the whole reward at the raiser, what was kept at those who passed it on, on amber what reaches the viewer; the line of those who passed opens them, and one opens its person", async ({ page }) => {
  await visit(page, fixtureOf(run, "twoShakes").address);
  const card = page.getByTestId("hand-card");
  await expect(card).toHaveAttribute("data-state", "open");
  // Core's own figure stays the card's data; the amber amount is what is left at this place.
  await expect(card).toHaveAttribute("data-reward", "60000000");
  const route = page.getByTestId("hand-route");
  await expect(route).toHaveAttribute("data-value", "3");
  await expect(route.locator("> li")).toHaveCount(3);
  await expect(route.locator('[data-role="raiser"]')).toContainText(" raised a hand:");
  await expect(route.getByTestId("kit-route-whole")).toHaveText("Reward $60");
  await expect(route.getByTestId("kit-route-fold")).toHaveText("Passed on 2 times");
  await expect(route.getByTestId("kit-route-margin")).toHaveText("kept $3");
  const you = route.locator('[data-role="you"]');
  await expect(you.locator(".ah-hand__money")).toHaveAttribute("data-plate", "reaches");
  await expect(you.locator(".ah-hand__sum")).toHaveText("$57");
  await expect(you).toContainText("If you help and they thank you");
  // One sentence used to join the two amounts; now each stands in its own row.
  await expect(card.getByTestId("kit-hand-of-whole")).toHaveCount(0);
  // No second list of hands is drawn beside the route, and no mark stands on a plate.
  await expect(page.locator(".ah-route--proofs")).toHaveCount(0);
  expect(await route.locator(".ah-route__gesture").first().evaluate((mark) => getComputedStyle(mark).backgroundColor)).toBe("rgba(0, 0, 0, 0)");

  // Those who passed it on stay folded until asked for. Opened, the line goes on down the route,
  // one row for each Shake in the route's order with what that Shake kept; a pass that named an
  // address opens that person (the same sheet as from the line over the words), and one that
  // named none is "someone" and opens nothing.
  const fold = route.getByTestId("kit-route-fold");
  await expect(fold).toHaveAttribute("aria-expanded", "false");
  await expect(route.getByTestId("kit-route-shake")).toHaveCount(0);
  await fold.click();
  await expect(fold).toHaveAttribute("aria-expanded", "true");
  const passes = route.getByTestId("kit-route-shake");
  await expect(passes).toHaveCount(2);
  await expect(passes.nth(0)).toHaveText("someonekept $3");
  await expect(passes.nth(1)).toHaveText("someone");
  await expect(passes.nth(1).getByRole("button")).toHaveCount(0);
  // The beats are still three: the Shakes are rows inside the second one.
  await expect(route.locator("> li")).toHaveCount(3);
  const people = route.getByTestId("kit-route-person");
  await expect(people).toHaveCount(1);
  await people.first().click();
  const sheet = page.getByTestId("shell-person");
  await expect(sheet).toHaveAttribute("data-who", "other");
  await expect(sheet.getByTestId("shell-person-address")).toContainText("0x");
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  expect(await serious(page)).toEqual([]);
});

test("a link to a person opens their own page: the sheet's block for anyone else, its name plain words with the glyph that copies the link beside it, no money, hands or settings; one's own is how others see you; anyone's sheet leads there by the name, and a path that is not a whole address is no page", async ({ page }) => {
  const address = account(2).address;
  await page.goto(`/p/${address.toLowerCase()}`);
  const block = page.getByTestId("person-block");
  await expect(block).toHaveAttribute("data-mine", "false");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Account");
  await expect(block.getByTestId("shell-person-address")).toHaveAttribute("data-value", address);
  const link = block.getByTestId("shell-person-link");
  await expect(link).toHaveAttribute("data-value", `${new URL(page.url()).origin}/p/${address}`);
  await expect(link.getByRole("button")).toHaveAccessibleName("Copy the link to this account's page");
  await expect(block.getByTestId("shell-person-name")).toHaveCount(0);
  // Nothing of a device's own: no money, no lists of hands, no settings.
  for (const id of ["shell-person-balance", "shell-person-hands", "shell-person-settings", "shell-person-log-out"]) await expect(block.getByTestId(id)).toHaveCount(0);
  // Where the name is from is the lens's.
  await expect(block.getByTestId("shell-person-name-from")).toHaveCount(0);
  // The page is not a layer: no sheet stands over it.
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await serious(page)).toEqual([]);

  // One's own address is how others see you: logged in on the page itself, for the stand's accounts do not outlive a reload.
  await page.goto(`/p/${account(1).address}`);
  await pickDevAccount(page, 1);
  await expect(page.getByTestId("person-block")).toHaveAttribute("data-mine", "true");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("How others see you");

  // The same link stands in anyone's sheet: the raiser's, opened from a Hand, and their name leads to their page.
  await visit(page, fixtureOf(run, "unlisted").address);
  await page.getByTestId("kit-hand-raiser").click();
  const sheet = page.getByTestId("shell-person");
  const raiser = await sheet.getByTestId("shell-person-address").getAttribute("data-value");
  await expect(sheet.getByTestId("shell-person-link")).toHaveAttribute("data-value", `${new URL(page.url()).origin}/p/${raiser}`);
  const theirs = sheet.getByTestId("shell-person-name");
  await expect(theirs).toHaveAttribute("href", `/p/${raiser}`);
  const called = (await theirs.innerText()).trim();
  await theirs.click();
  await expect(sheet).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/p/${raiser}$`));
  await expect(page.getByTestId("person-block").getByRole("heading", { level: 2 })).toHaveText(called);
  await page.goBack();
  await expect(page.getByTestId("person-block")).toHaveCount(0);

  await page.goto("/p/0x12");
  await expect(page.getByTestId("shell-not-found")).toBeVisible();
  await expect(page.getByTestId("person-block")).toHaveCount(0);
});

test("/raise in sections: the strip says what each is set to, moves to a section without touching the address, and the one action stays on the first screen", async ({ page }) => {
  await page.goto("/raise");
  const strip = page.getByTestId("raise-nav");
  await expect(strip).toBeVisible();
  const item = (id: string) => strip.locator(`[data-section="${id}"]`);
  await expect(item("raise-reward")).toContainText("$20");
  await expect(item("raise-who")).toContainText("Unlisted");

  // The action is within the first screen before any scroll, though its place is the screen's end.
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await expect(page.getByTestId("raise-swipe")).toBeInViewport({ ratio: 1 });

  // What the strip says follows what is chosen.
  await page.getByTestId("raise-reward-chip").and(page.locator('[data-value="50"]')).click();
  await expect(item("raise-reward")).toContainText("$50");

  // Pressing a section moves there and focuses it; the address gains nothing after "#".
  const before = page.url();
  await item("raise-who").click();
  await expect(page.locator("#raise-who")).toBeFocused();
  await expect(page.locator("#raise-who")).toBeInViewport();
  await expect(item("raise-who")).toHaveAttribute("aria-current", "true");
  expect(page.url()).toBe(before);
  expect(page.url()).not.toContain("#");
  // The strip is still at the top, and the section's heading is not under it.
  const stripBox = (await strip.boundingBox())!;
  expect(stripBox.y).toBeLessThanOrEqual(1);
  const heading = (await page.locator("#raise-who h2").boundingBox())!;
  expect(heading.y).toBeGreaterThanOrEqual(stripBox.y + stripBox.height);

  await item("raise-ask").click();
  await expect(page.locator("#raise-ask")).toBeFocused();
  expect(await serious(page)).toEqual([]);
});

/** Where the strip, the action and each section's start stand on the screen right now. */
const lookAtRaise = (page: Page) =>
  page.evaluate(() => {
    const top = document.querySelector(".ah-strip")!.getBoundingClientRect();
    const action = document.querySelector('[data-testid="raise-swipe"]')!.getBoundingClientRect();
    const starts = Array.from(document.querySelectorAll<HTMLElement>(".ah-section"))
      .map((section) => ({ id: section.id, at: Math.round(section.getBoundingClientRect().top) }))
      .filter((section) => section.at >= top.bottom - 2 && section.at < window.innerHeight - 8);
    return { strip: Math.round(top.top), stripEnd: Math.round(top.bottom), action: [Math.round(action.top), Math.round(action.bottom)], starts, height: window.innerHeight, snap: getComputedStyle(document.documentElement).scrollSnapType };
  });

test("/raise on a phone is read a piece at a time by scrolling: the strip stays at the top and the action at the bottom, the section scrolled to is in front, the page holds and pulls nothing, any section is reached from any, and the footer is reached and stays", async ({ page }) => {
  test.skip(page.viewportSize()!.width >= 1100, "from 1100 px /raise stands in two columns, held by the wide screen's own test below");
  await page.goto("/raise");
  const strip = page.getByTestId("raise-nav");
  await expect(strip).toBeVisible({ timeout: 20_000 });
  const look = () => lookAtRaise(page);
  // The page scrolls as any page does and comes to rest at a section's head only when let go
  // near one, once its sections have been laid out. While a field is typed in it is not brought
  // to rest at all: a keyboard moves the page, and the two would fight.
  await expect.poll(async () => (await look()).snap).toMatch(/^y( proximity)?$/);
  await page.getByTestId("raise-what").focus();
  await expect.poll(async () => (await look()).snap).toBe("none");
  await page.getByTestId("raise-what").blur();
  await expect.poll(async () => (await look()).snap).toMatch(/^y( proximity)?$/);
  // It loads at its own top, with the header in view.
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await expect(page.getByTestId("shell-log-in")).toBeInViewport();
  // The sections stand one under another at one step, and none is sized to the window.
  const steps = await page.evaluate(() => {
    const all = Array.from(document.querySelectorAll<HTMLElement>(".ah-sided .ah-section[id]"));
    return {
      gaps: all.slice(1).map((section, index) => Math.round(section.getBoundingClientRect().top - all[index]!.getBoundingClientRect().bottom)),
      held: all.map((section) => getComputedStyle(section).minHeight),
    };
  });
  expect(steps.gaps).toEqual([72, 72, 72, 72]);
  // None is sized to the window but the last, which is tall enough for its head to come up under the strip.
  expect(new Set(steps.held.slice(0, -1))).toEqual(new Set(["auto"]));
  expect(parseFloat(steps.held[steps.held.length - 1]!)).toBeGreaterThan(400);
  const items = strip.locator(".ah-strip__item");
  const ids = ["raise-ask", "raise-reward", "raise-expiry", "raise-who", "raise-preview"];
  for (const [index, id] of ids.entries()) {
    await items.nth(index).click();
    await expect(page.locator(`#${id}`)).toBeFocused();
    // Settled: the section named starts on the screen, under the strip, and has stopped moving.
    await expect
      .poll(async () => {
        const before = (await look()).starts.find((start) => start.id === id)?.at;
        await page.waitForTimeout(150);
        const after = (await look()).starts.find((start) => start.id === id)?.at;
        return before !== undefined && before === after;
      })
      .toBe(true);
    // It is the one in front, alone.
    expect(await page.locator('.ah-section[data-front="true"]').evaluateAll((all) => all.map((section) => section.id))).toEqual([id]);
    const now = await look();
    // The first section stands under the header at the page's top; from the second on the strip is pinned.
    if (index > 0) expect(now.strip).toBe(0);
    else expect(now.strip).toBeGreaterThanOrEqual(0);
    // The action is whole on the screen, in its lower half, wherever the page stands.
    expect(now.action[0]).toBeGreaterThan(now.height / 2);
    expect(now.action[1]).toBeLessThanOrEqual(now.height);
  }
  // The scroll alone brings each section in front in turn, and only the line at its left moves.
  await page.evaluate(() => window.scrollTo(0, 0));
  const inTurn: string[] = [];
  const end = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
  for (let y = 0; y <= end + 60; y += 120) {
    await page.evaluate((to) => window.scrollTo(0, to), y);
    await page.waitForTimeout(120);
    const front = await page.locator('.ah-section[data-front="true"]').getAttribute("id");
    if (front && inTurn[inTurn.length - 1] !== front) inTurn.push(front);
  }
  expect(inTurn).toEqual(ids);
  // Let go near a section, the page comes to rest with that section's head under the strip.
  await page.evaluate(() => window.scrollTo(0, 0));
  const head = await page.evaluate(() => Math.round(document.getElementById("raise-reward")!.getBoundingClientRect().top + window.scrollY));
  await page.evaluate((to) => window.scrollTo(0, to), head - 100);
  await expect.poll(async () => (await look()).starts[0]).toMatchObject({ id: "raise-reward" });
  await expect.poll(async () => { const seen = await look(); return seen.starts[0]!.at - seen.stripEnd; }).toBeLessThan(24);
  // The preview's two looks are also switched by a swipe to the side.
  const swipe = (from: number, to: number) =>
    page.getByTestId("raise-looks").evaluate(
      (box, [x0, x1]) => {
        const send = (type: string, x: number, down: boolean) => {
          let event: Event;
          try {
            const touch = new Touch({ identifier: 1, target: box, clientX: x, clientY: 300 });
            event = new TouchEvent(type, { bubbles: true, touches: down ? [touch] : [], changedTouches: [touch] });
          } catch {
            // WebKit on a desktop builds no Touch: the same event, its two lists set by hand.
            const touch = { identifier: 1, target: box, clientX: x, clientY: 300 };
            event = new Event(type, { bubbles: true });
            Object.defineProperty(event, "touches", { value: down ? [touch] : [] });
            Object.defineProperty(event, "changedTouches", { value: [touch] });
          }
          box.dispatchEvent(event);
        };
        send("touchstart", x0!, true);
        send("touchend", x1!, false);
      },
      [from, to],
    );
  const looks = page.locator("#raise-preview").getByRole("radio");
  await swipe(300, 80);
  await expect(looks.nth(1)).toBeChecked();
  await swipe(80, 300);
  await expect(looks.nth(0)).toBeChecked();
  // What is not in front works at the first touch, and the touch brings its section in front.
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(page.locator("#raise-ask")).toHaveAttribute("data-front", "true");
  const fifty = page.locator('[data-testid="raise-reward-chip"][data-value="50"]');
  await fifty.scrollIntoViewIfNeeded();
  expect(await page.locator("#raise-reward").evaluate((section) => getComputedStyle(section, "::after").pointerEvents)).toBe("none");
  await fifty.click();
  await expect(fifty).toBeChecked();
  await expect(page.locator("#raise-reward")).toHaveAttribute("data-front", "true");
  // …and, the touch over, that section comes up under the strip.
  await expect.poll(async () => (await look()).starts[0]?.id).toBe("raise-reward");
  await expect.poll(async () => { const seen = await look(); return seen.starts[0]!.at - seen.stripEnd; }).toBeLessThan(24);
  // The same for a section that is in front but stands lower on the screen: a touch inside
  // it brings it up to its place.
  const low = await page.evaluate(() => Math.round(document.getElementById("raise-reward")!.getBoundingClientRect().top + window.scrollY));
  await page.evaluate((to) => window.scrollTo(0, to), low - 260);
  await page.waitForTimeout(400);
  await page.locator('[data-testid="raise-reward-chip"][data-value="20"]').click();
  await expect(page.locator('[data-testid="raise-reward-chip"][data-value="20"]')).toBeChecked();
  await expect.poll(async () => (await look()).starts[0]?.id).toBe("raise-reward");
  await expect.poll(async () => { const seen = await look(); return seen.starts[0]!.at - seen.stripEnd; }).toBeLessThan(24);
  // The page's end is reached and kept: nothing pulls the page back to a section.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.waitForTimeout(700);
  expect(await page.evaluate(() => Math.round(window.scrollY + window.innerHeight) - document.documentElement.scrollHeight)).toBeGreaterThanOrEqual(-1);
  await expect(page.getByTestId("shell-footer")).toBeInViewport();
  // No control steps to the next section: the strip names them all.
  await expect(page.getByTestId("raise-nav-next")).toHaveCount(0);
  // The link as a message in a chat and the page it opens stand in the last section, one at a
  // time, the chat first.
  const examples = page.locator("#raise-preview");
  await expect(examples.getByRole("radio")).toHaveText(["In a chat", "On the page"]);
  await expect(examples.getByTestId("raise-unfurl")).toBeVisible();
  await expect(examples.getByTestId("raise-preview")).toHaveCount(0);
  await examples.getByRole("radio", { name: "On the page" }).click();
  await expect(examples.getByTestId("raise-preview")).toBeVisible();
  await expect(examples.getByTestId("raise-unfurl")).toHaveCount(0);
  // From the last back to the first, in one step, and up to the page's own top.
  await items.nth(0).click();
  await expect.poll(async () => (await look()).starts[0]?.id).toBe("raise-ask");
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await expect(page.getByTestId("shell-log-in")).toBeInViewport();
  await expect(page).toHaveURL(/\/raise$/);
});

/** The day a moment falls on in a zone, as the card writes it (UTC's) or as a reader there counts it. */
const dayIn = (expiry: number, timeZone: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone }).format(new Date(expiry * 1000));

/** The expiry the screen counts from and the UTC line in the date's section, read in one look at the page. */
const readUtcNote = (page: Page) =>
  page.evaluate(() => ({
    expiry: Number(document.querySelector('[data-testid="raise-expiry-line"]')!.getAttribute("data-expiry")),
    inSection: document.querySelector('#raise-expiry [data-testid="raise-expiry-utc"]')?.textContent ?? null,
    anywhere: document.querySelectorAll('[data-testid="raise-expiry-utc"]').length,
  }));

test("/raise's preview writes its date in UTC, as the card does: where the reader's own day is another, the date's section says the day the preview will show", async ({ browser }) => {
  // Between them, these two zones put the reader's day apart from UTC's at any hour.
  let said = 0;
  for (const timezoneId of ["Pacific/Kiritimati", "Etc/GMT+12"]) {
    const context = await browser.newContext({ timezoneId });
    await quiet(context, stand.site!);
    const page = await context.newPage();
    // Which day the preview shows is the lens's (docs/phone.md): the line is read with it on.
    await lensOn(page);
    await page.goto("/raise");
    await expect(page.getByTestId("raise-expiry-line")).toBeVisible({ timeout: 20_000 });
    // The expiry is the chain's clock plus the days: whether the days differ follows from it, not from the hour the suite runs.
    const seen = await readUtcNote(page);
    if (dayIn(seen.expiry, timezoneId) === dayIn(seen.expiry, "UTC")) expect(seen.anywhere).toBe(0);
    else {
      expect(seen.anywhere).toBe(1);
      expect(seen.inSection).toBe(`The link's preview counts days in UTC and will show ${dayIn(seen.expiry, "UTC").replace(" ", "\u00a0")}.`);
      said++;
    }
    // Nothing about it stands with the preview itself.
    await expect(page.locator("#raise-preview").getByText("UTC")).toHaveCount(0);
    await context.close();
  }
  expect(said).toBeGreaterThan(0);
});

test("/raise on a wide screen: the examples and the action stand beside the sections in a box no taller than the window, the strip has no item for them, and the section in front stands in the light", async ({ browser }) => {
  // Where the reader's day of the expiry is not UTC's, the date's section gains a line saying the
  // preview's day. The box of examples must not take it: the chat's preview, drawn in UTC, is
  // measured first in UTC, where the line never shows, then in a zone where it does.
  const wide = { viewport: { width: 1280, height: 720 }, hasTouch: false, isMobile: false, deviceScaleFactor: 1 };
  const unfurl = (page: Page) => page.getByTestId("raise-unfurl").evaluate((box) => box.scrollHeight);
  const utc = await browser.newContext({ ...wide, timezoneId: "UTC" });
  const inUtc = await utc.newPage();
  // The line is the lens's (docs/phone.md): both pages are read with it on.
  await lensOn(inUtc);
  await inUtc.goto("/raise");
  await expect(inUtc.getByTestId("raise-expiry-line")).toBeVisible({ timeout: 20_000 });
  await expect(inUtc.getByTestId("raise-expiry-utc")).toHaveCount(0);
  await expect(inUtc.getByTestId("raise-unfurl")).toBeInViewport();
  const plain = await unfurl(inUtc);
  await utc.close();

  // Kiritimati (UTC+14) is on the next day from 10:00 UTC to midnight, Etc/GMT+12 (UTC−12) on the
  // day before from midnight to 12:00: the zone whose page shows the line is kept, whatever the hour.
  let context: BrowserContext | undefined;
  let page!: Page;
  for (const timezoneId of ["Pacific/Kiritimati", "Etc/GMT+12"]) {
    context = await browser.newContext({ ...wide, timezoneId });
    page = await context.newPage();
    await lensOn(page);
    await page.goto("/raise");
    await expect(page.getByTestId("raise-expiry-line")).toBeVisible({ timeout: 20_000 });
    const seen = await readUtcNote(page);
    if (dayIn(seen.expiry, timezoneId) !== dayIn(seen.expiry, "UTC")) {
      expect(seen.anywhere).toBe(1);
      break;
    }
    expect(seen.anywhere).toBe(0);
    await context.close();
    context = undefined;
  }
  if (!context) throw new Error("neither zone put the reader's day apart from UTC's");
  const strip = page.getByTestId("raise-nav");
  await expect(strip).toBeVisible();
  await expect(page.locator("#raise-expiry").getByTestId("raise-expiry-utc")).toBeVisible();
  await expect(page.locator(".ah-sided__side").getByTestId("raise-expiry-utc")).toHaveCount(0);
  expect(await unfurl(page)).toBe(plain);
  const look = () => lookAtRaise(page);
  // Four sections to move between: the examples are beside them, in view throughout.
  await expect(strip.locator(".ah-strip__item:visible")).toHaveCount(4);
  await expect(strip.locator('[data-section="raise-preview"]')).toBeHidden();
  await expect(page.getByTestId("raise-unfurl")).toBeInViewport();
  await page.locator("#raise-preview").getByRole("radio", { name: "On the page" }).click();
  await expect(page.getByTestId("raise-preview")).toBeInViewport();
  await page.locator("#raise-preview").getByRole("radio", { name: "In a chat" }).click();
  // The action is whole on the screen even on a short window, and no scrollbar is drawn in the box of examples.
  const first = await look();
  expect(first.action[1]).toBeLessThanOrEqual(first.height);
  expect(await page.locator("#raise-preview").evaluate((box) => getComputedStyle(box).scrollbarWidth)).toBe("none");

  // No control steps to the next section on any width: the page scrolls, the strip moves between
  // the four, and the one in front has the line. What stands beside is never in shade.
  await expect(page.getByTestId("raise-nav-next")).toHaveCount(0);
  const items = strip.locator(".ah-strip__item:visible");
  await items.nth(1).click();
  await expect(page.locator("#raise-reward")).toBeFocused();
  await expect(page.locator("#raise-reward")).toHaveAttribute("data-front", "true");
  await expect(page.locator("#raise-ask")).toHaveAttribute("data-front", "false");
  expect(await page.locator("#raise-preview").evaluate((box) => getComputedStyle(box, "::after").content)).toBe("none");
  await items.nth(3).click();
  await expect(page.locator("#raise-who")).toBeFocused();
  const last = await look();
  expect(last.action[1]).toBeLessThanOrEqual(last.height);
  // The page is judged as a person first sees it, at the same place: the lens was on only to read
  // the preview's day, and its switch at the page's foot moved the page there.
  await page.getByTestId("shell-lens").click();
  await expect(page.locator("html")).not.toHaveAttribute("data-lens", "on");
  await strip.locator(".ah-strip__item:visible").nth(3).click();
  await expect(page.locator("#raise-who")).toBeFocused();
  expect(await serious(page)).toEqual([]);
  await context.close();
});

test("on a wide screen a gesture's word rises through the header between its sides: centred, under the window's top, clear of the lockup and of the viewer's part, and standing on the strip's line", async ({ browser }) => {
  for (const width of [1100, 1280, 1920]) {
    const context = await browser.newContext({ viewport: { width, height: 800 }, hasTouch: false, isMobile: false, deviceScaleFactor: 1 });
    const page = await context.newPage();
    await page.goto("/raise");
    await expect(page.getByTestId("raise-expiry-line")).toBeVisible({ timeout: 20_000 });
    const seen = await page.evaluate(() => {
      const mark = document.querySelector(".ah-gesture-word--page")!;
      const word = mark.getBoundingClientRect();
      const header = document.querySelector('[data-testid="shell-header"]')!;
      const parts = Array.from(header.querySelectorAll("a, button")).map((part) => part.getBoundingClientRect()).filter((box) => box.width > 0);
      const crossed = parts.filter((box) => box.left < word.right && box.right > word.left && box.top < word.bottom && box.bottom > word.top).length;
      // The word's baseline is 0.755em under its box's top (design/components.css).
      const base = word.top + parseFloat(getComputedStyle(mark).fontSize) * 0.755;
      const root = document.documentElement;
      return { parts: parts.length, crossed, top: word.top, intoHeader: header.getBoundingClientRect().bottom - word.top, // Centred on the page, which is the header's width: the window less the scrollbar's room, kept on every page.
        offCentre: (word.left + word.right) / 2 - (header.getBoundingClientRect().left + header.getBoundingClientRect().right) / 2, offLine: base - document.querySelector(".ah-strip")!.getBoundingClientRect().bottom, over: root.scrollWidth - root.clientWidth };
    });
    expect(seen.parts, `${width}px: the header's parts are found`).toBeGreaterThan(1);
    expect(seen.crossed, `${width}px: nothing of the header is crossed`).toBe(0);
    expect(seen.top, `${width}px: under the window's top`).toBeGreaterThanOrEqual(0);
    expect(seen.intoHeader, `${width}px: it rises into the header`).toBeGreaterThan(40);
    expect(Math.abs(seen.offCentre), `${width}px: centred`).toBeLessThanOrEqual(1);
    expect(Math.abs(seen.offLine), `${width}px: on the strip's line`).toBeLessThanOrEqual(2);
    // Not wider than the window. The page keeps the scrollbar's room (design/tokens.css), which a
    // headless browser counts into the window's width while it draws no scrollbar: so "no more than".
    expect(seen.over, `${width}px: nothing off the side`).toBeLessThanOrEqual(0);
    await context.close();
  }
});

test("/raise, how long it stays open: bare numbers of days and beside them the date they come to, which opens the app's own calendar for any other day up to the contract's last", async ({ page }) => {
  await page.goto("/raise");
  const strip = page.getByTestId("raise-nav");
  await expect(strip).toBeVisible({ timeout: 20_000 });
  await strip.locator('.ah-strip__item[data-section="raise-expiry"]').click();
  const chips = page.getByTestId("raise-expiry-chip");
  expect(await chips.allInnerTexts()).toEqual(["7", "30", "90"]);
  // The screen starts at the build's default: a week.
  await expect(page.locator('[data-testid="raise-expiry-chip"][aria-checked="true"]')).toHaveText("7");
  const date = page.getByTestId("raise-expiry-date");
  // The date is said once in the row, and the strip says the same.
  await expect(date).toHaveText(/^until \d{1,2} \w{3,4}$/);
  await chips.nth(0).click();
  const week = (await date.getAttribute("data-value"))!;
  await expect(strip.locator('[data-section="raise-expiry"]')).toContainText((await date.innerText()).replace("until ", ""));
  // No browser's own date field anywhere: the calendar is the app's.
  await expect(page.locator('input[type="date"]')).toHaveCount(0);
  await expect(page.getByTestId("raise-expiry-calendar")).toHaveCount(0);

  await date.click();
  const calendar = page.getByTestId("raise-expiry-calendar");
  await expect(calendar).toBeVisible();
  await expect(date).toHaveAttribute("aria-expanded", "true");
  await expect(calendar).toHaveAttribute("data-value", week);
  await expect(calendar.locator('[aria-pressed="true"]')).toHaveAttribute("data-date", week);
  // The span is the contract's: from tomorrow by the chain's clock to its cap. Days outside it are not pressable.
  const first = (await calendar.getAttribute("data-min"))!;
  const last = (await calendar.getAttribute("data-max"))!;
  expect(Math.round((Date.parse(last) - Date.parse(first)) / 86_400_000)).toBeGreaterThanOrEqual(178);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  // The last day of the span: a few months on, and pressing it is the whole cap, with no ready number chosen.
  for (let month = 0; month < 8 && (await calendar.locator(`[data-date="${last}"]`).count()) === 0; month++) await calendar.locator('[data-step="later"]').click();
  await expect(calendar.locator('[data-step="later"]')).toBeDisabled();
  await calendar.locator(`[data-date="${last}"]`).click();
  await expect(calendar).toHaveCount(0);
  await expect(date).toHaveAttribute("data-value", last);
  // Picking closes the calendar and hands the keyboard back to the date, which now holds the choice.
  await expect(date).toBeFocused();
  await expect(date).toHaveAttribute("aria-current", "true");
  await expect(page.locator('[data-testid="raise-expiry-chip"][aria-checked="true"]')).toHaveCount(0);
  await expect(page.getByTestId("raise-expiry-line")).toContainText("If you thank nobody by then, the reward can be sent back to you.");
  // Escape closes the calendar without picking, and the keyboard is back on the date.
  await date.press("Enter");
  await expect(calendar).toBeVisible();
  await calendar.locator('.ah-cal__day[tabindex="0"]').focus();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Escape");
  await expect(calendar).toHaveCount(0);
  await expect(date).toBeFocused();
  await expect(date).toHaveAttribute("data-value", last);
  // A ready number takes over again.
  await chips.nth(1).click();
  await expect(page.locator('[data-testid="raise-expiry-chip"][aria-checked="true"]')).toHaveText("30");
  await expect(date).not.toHaveAttribute("data-value", last);
  await expect(date).not.toHaveAttribute("aria-current", "true");
  expect(await serious(page)).toEqual([]);
});
