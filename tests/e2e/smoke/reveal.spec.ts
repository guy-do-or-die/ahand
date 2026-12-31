/**
 * What a press opens in place comes into view (apps/web/src/ui/reveal.ts, ui/open-one.ts): the
 * person sheet scrolled to its end, "Settings" pressed, and its last row ends inside the sheet's
 * visible part with the row pressed still on it, with motion and with less of it. A shut moves
 * nothing. The arithmetic is apps/web/src/ui/reveal.test.ts.
 *
 *   STAND_SLOT=0 bunx playwright test tests/e2e/smoke/reveal.spec.ts
 */
import { expect, test, type Page } from "@playwright/test";

import { quiet } from "../guards/lib/guard";
import { pickDevAccount } from "../lib/accounts";
import { readStand } from "../lib/stand";

const stand = readStand();
const MARGIN = 12;

test.beforeEach(async ({ context }) => {
  await quiet(context, stand.site!);
});

/** The own sheet, logged in, scrolled to its end before anything in it is opened. */
async function sheetAtItsEnd(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/raise");
  await expect(page.getByTestId("raise-what")).toBeVisible({ timeout: 20_000 });
  await pickDevAccount(page, 1);
  await page.getByTestId("shell-person-open").click();
  const sheet = page.getByTestId("shell-person");
  await expect(sheet.getByTestId("shell-person-balance")).toHaveAttribute("data-value", /^[0-9]+$/);
  await sheet.evaluate((inside) => (inside.closest("dialog")!.scrollTop = 1e6));
  return sheet;
}

/** Where the pressed row and the end of what it opened stand, against the sheet's visible part. */
async function standing(page: Page) {
  return page.evaluate(() => {
    const row = document.querySelector<HTMLElement>('[data-testid="shell-person-settings"]')!;
    const part = document.getElementById(row.getAttribute("aria-controls") ?? "")!;
    const dialog = row.closest("dialog")!;
    const box = dialog.getBoundingClientRect();
    return { rowTop: row.getBoundingClientRect().top - box.top, partBottom: part.lastElementChild!.getBoundingClientRect().bottom - box.top, height: Math.min(box.height, window.innerHeight), scrollTop: dialog.scrollTop, wide: document.documentElement.scrollWidth - document.documentElement.clientWidth };
  });
}

for (const reducedMotion of ["no-preference", "reduce"] as const) {
  test(`the sheet's settings, opened from its end, come into view whole with their row on screen (${reducedMotion === "reduce" ? "less motion" : "motion"})`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion });
    const sheet = await sheetAtItsEnd(page);
    const settings = sheet.getByTestId("shell-person-settings");
    const before = await sheet.evaluate((inside) => inside.closest("dialog")!.scrollTop);
    expect(before).toBeGreaterThan(0);
    await settings.click();
    await expect(settings).toHaveAttribute("aria-expanded", "true");
    // The glide takes the tone's time at most: wait until the sheet stands still.
    await expect.poll(async () => {
      const one = (await standing(page)).scrollTop;
      await page.waitForTimeout(120);
      return (await standing(page)).scrollTop === one;
    }).toBe(true);
    const at = await standing(page);
    expect(at.scrollTop).toBeGreaterThan(before);
    expect(at.partBottom).toBeLessThanOrEqual(at.height - MARGIN + 1);
    expect(at.rowTop).toBeGreaterThanOrEqual(MARGIN - 1);
    expect(at.wide).toBeLessThanOrEqual(0);
    // Shut again, nothing moves.
    await settings.click();
    await expect(settings).toHaveAttribute("aria-expanded", "false");
    await page.waitForTimeout(400);
    expect(await sheet.evaluate((inside) => inside.closest("dialog")!.scrollTop)).toBeLessThanOrEqual(at.scrollTop);
  });
}

test("the sheet's settings are drawn in on the press that opens them, and not when the sheet is drawn", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const sheet = await sheetAtItsEnd(page);
  const settings = sheet.getByTestId("shell-person-settings");
  await settings.click();
  const part = sheet.locator(`[id="${await settings.getAttribute("aria-controls")}"]`);
  // In the first frames the part is being drawn in, and then it stands as any other block.
  await expect(part).toHaveAttribute("data-unfolding", "");
  await expect(part).not.toHaveAttribute("data-unfolding", /.*/, { timeout: 2_000 });
});
