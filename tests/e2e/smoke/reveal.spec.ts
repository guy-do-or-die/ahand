/**
 * What a press opens in place comes into view (apps/web/src/ui/reveal.ts, ui/open-one.ts), with
 * motion and with less of it:
 *
 * - the person sheet scrolled to its end, "Settings" pressed: its last row ends inside the sheet's
 *   visible part with the row pressed still on it, and a shut moves nothing;
 * - on a wide screen the sheet stands centred once what it reads is in, and keeps its top from a
 *   press on (ui/Sheet.tsx): "Settings" stays where it was pressed while the panel grows under it;
 * - in a sheet with room to spare a part that opens moves nothing behind it (ui/reveal.ts `scrollerOf`);
 * - a Hand's comments on its raiser's page: the row pressed low on the screen, the thread comes up
 *   into view (an open list beside the stand, tests/demo/engine/services.ts, carries them);
 * - a lower part of the passport opened while an upper one stands open: the upper one shuts, the
 *   head pressed stays where it was (`hold`), and the lines it opened stand in view.
 *
 * The arithmetic is apps/web/src/ui/reveal.test.ts, the hook's presses apps/web/src/ui/open-one.test.tsx.
 *
 *   STAND_SLOT=0 bunx playwright test tests/e2e/smoke/reveal.spec.ts
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";
import type { Address } from "viem";

import { SiteServers } from "../../demo/engine/services";
import { quiet } from "../guards/lib/guard";
import { pickDevAccount } from "../lib/accounts";
import { devicePut, handKey } from "../lib/feat-my/store";
import { readStand, runProgram, seed, standFile, standSlot } from "../lib/stand";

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
    // Shut again, nothing moves: the sheet stays where it stood, or as far down as it still goes.
    await settings.click();
    await expect(settings).toHaveAttribute("aria-expanded", "false");
    await page.waitForTimeout(400);
    const shut = await sheet.evaluate((inside) => {
      const dialog = inside.closest("dialog")!;
      return { scrollTop: dialog.scrollTop, most: dialog.scrollHeight - dialog.clientHeight };
    });
    expect(Math.abs(shut.scrollTop - Math.min(at.scrollTop, shut.most))).toBeLessThanOrEqual(1);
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

/** Waits until the page and every sheet stand still: a glide takes the tone's time at most. */
async function still(page: Page): Promise<void> {
  const where = () => page.evaluate(() => [scrollY, ...Array.from(document.querySelectorAll("dialog[open]"), (one) => one.scrollTop)].join(","));
  await expect
    .poll(async () => {
      const one = await where();
      await page.waitForTimeout(150);
      return (await where()) === one;
    })
    .toBe(true);
}

/** The part of the window a reader sees, inside the margins and what the page declares covered (ui/reveal.ts `band`). */
async function windowBand(page: Page): Promise<{ top: number; bottom: number }> {
  return page.evaluate((margin) => {
    const style = getComputedStyle(document.documentElement);
    return { top: (parseFloat(style.scrollPaddingTop) || 0) + margin, bottom: innerHeight - (parseFloat(style.scrollPaddingBottom) || 0) - margin };
  }, MARGIN);
}

for (const reducedMotion of ["no-preference", "reduce"] as const) {
  const how = reducedMotion === "reduce" ? "less motion" : "motion";

  test(`on a wide screen the sheet stands centred once its rows are in, and keeps its top when Settings is pressed: the panel grows under it, which moves only by what brings its part into view (${how})`, async ({ browser }) => {
    // A desktop tall enough for the whole sheet: centred, it fits, so a panel that centred itself
    // again around what opened would move. A mouse and no touch, whatever the project's phone is.
    const context = await browser.newContext({ baseURL: stand.site!, viewport: { width: 1920, height: 1080 }, reducedMotion });
    await quiet(context, stand.site!);
    const page = await context.newPage();
    await page.goto("/raise");
    await expect(page.getByTestId("raise-what")).toBeVisible({ timeout: 20_000 });
    await pickDevAccount(page, 1);
    await page.getByTestId("shell-person-open").click();
    const sheet = page.getByTestId("shell-person");
    await expect(sheet.getByTestId("shell-person-balance")).toHaveAttribute("data-value", /^[0-9]+$/);
    await still(page);
    const settings = sheet.getByTestId("shell-person-settings");
    const at = () =>
      settings.evaluate((row) => {
        const dialog = row.closest("dialog")!;
        const panel = dialog.querySelector(".ah-sheet__panel")!;
        const part = document.getElementById(row.getAttribute("aria-controls") ?? "");
        const pad = parseFloat(getComputedStyle(dialog).paddingTop) || 0;
        const box = panel.getBoundingClientRect();
        return { row: row.getBoundingClientRect().top, panel: box.top + dialog.scrollTop, height: box.height, room: dialog.clientHeight - 2 * pad, pad, scroll: dialog.scrollTop, end: part?.lastElementChild?.getBoundingClientRect().bottom };
      });
    // What came in after the sheet opened (its hands, its signals) is in: the panel stands in the
    // middle of the window as a whole, not where its first, shorter drawing was centred.
    await expect.poll(async () => {
      const one = await at();
      return Math.abs(one.panel - (one.pad + (one.room - one.height) / 2)) <= 1;
    }).toBe(true);
    const before = await at();
    expect(before.height).toBeLessThan(before.room);
    await settings.click();
    await expect(settings).toHaveAttribute("aria-expanded", "true");
    await still(page);
    const after = await at();
    // The panel's top stands where it stood: it grew downward, and did not centre itself again.
    expect(after.height).toBeGreaterThan(before.height);
    expect(Math.abs(after.panel - before.panel)).toBeLessThanOrEqual(1);
    // The row moved by the sheet's own move alone, the one that brings its part's end into view.
    expect(Math.abs(after.row - before.row + (after.scroll - before.scroll))).toBeLessThanOrEqual(1);
    expect(after.row).toBeGreaterThanOrEqual(MARGIN - 1);
    expect(after.end!).toBeLessThanOrEqual(1080 - MARGIN + 1);
    await context.close();
  });

  test(`a part opened in a sheet that fits the window moves nothing behind it: the page under the sheet stays where it was (${how})`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion });
    // A phone tall enough for the whole sheet with its settings open, over a screen whose action
    // is pinned at its foot: the settings end lower than the page's own band would let them.
    await page.setViewportSize({ width: 390, height: 1200 });
    await page.goto("/raise");
    await expect(page.getByTestId("raise-what")).toBeVisible({ timeout: 20_000 });
    await pickDevAccount(page, 1);
    await page.getByTestId("shell-person-open").click();
    const sheet = page.getByTestId("shell-person");
    await expect(sheet.getByTestId("shell-person-balance")).toHaveAttribute("data-value", /^[0-9]+$/);
    await still(page);
    const under = () => page.evaluate(() => ({ y: scrollY, classes: ["ah-moving", "ah-unsnapped"].filter((one) => document.documentElement.classList.contains(one)) }));
    const before = await under();
    const settings = sheet.getByTestId("shell-person-settings");
    await settings.click();
    await expect(settings).toHaveAttribute("aria-expanded", "true");
    await still(page);
    expect(await under()).toEqual(before);
    await settings.click();
    await expect(settings).toHaveAttribute("aria-expanded", "false");
    await still(page);
    expect(await under()).toEqual(before);
  });

  test(`a Hand's comments, opened low on its raiser's page, come up into view with their row on screen (${how})`, async ({ page, context }) => {
    test.setTimeout(120_000);
    await page.emulateMedia({ reducedMotion });
    await page.setViewportSize({ width: 390, height: 700 });
    const up = await commentedHand(8);
    try {
      await up.servers.serve(context);
      await ownPage(page, up.raised);
      const row = page.getByTestId("hand-comments-row");
      await expect(row).toContainText("8", { timeout: 30_000 });
      // The row at the foot of the window, as a reader who scrolled to it finds it.
      await row.evaluate((head) => scrollBy({ top: head.getBoundingClientRect().bottom - innerHeight + 24, behavior: "instant" }));
      await still(page);
      const before = await page.evaluate(() => scrollY);
      await row.click();
      await expect(row).toHaveAttribute("aria-expanded", "true");
      await still(page);
      const band = await windowBand(page);
      const at = await row.evaluate((head) => {
        const part = document.getElementById(head.getAttribute("aria-controls") ?? "")!;
        return { head: head.getBoundingClientRect().top, end: part.getBoundingClientRect().bottom, scroll: scrollY };
      });
      expect(at.scroll).toBeGreaterThan(before);
      expect(at.head).toBeGreaterThanOrEqual(band.top - 1);
      // Its end in view, or, taller than the window, its head at the top of what is seen.
      expect(at.end <= band.bottom + 1 || at.head <= band.top + 1).toBe(true);
    } finally {
      await up.servers.stop();
    }
  });

  test(`a lower part of the passport opened under an open one: its head stays where it was pressed and its lines stand in view (${how})`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/${thanked().handId}/proof`);
    await expect(page.getByTestId("proof-tally")).toHaveAttribute("data-done", "true", { timeout: 30_000 });
    const parts = page.getByTestId("proof-part");
    const count = await parts.count();
    expect(count).toBeGreaterThan(2);
    // The lower part with the fewest lines, measured open, then shut again.
    const heights: number[] = [];
    for (let index = 1; index < count; index++) {
      await parts.nth(index).click();
      heights.push(await parts.nth(index).evaluate((head) => document.getElementById(head.getAttribute("aria-controls")!)!.getBoundingClientRect().height));
      await parts.nth(index).click();
    }
    const lower = 1 + heights.indexOf(Math.min(...heights));
    const head = parts.nth(lower);
    // The first part open above it, and the lower head brought to the middle of the window.
    await parts.first().click();
    await expect(parts.first()).toHaveAttribute("aria-expanded", "true");
    await head.evaluate((one) => scrollBy({ top: one.getBoundingClientRect().top - 300, behavior: "instant" }));
    await still(page);
    const top = () => head.evaluate((one) => one.getBoundingClientRect().top);
    const before = await top();
    await head.click();
    await expect(head).toHaveAttribute("aria-expanded", "true");
    await expect(parts.first()).toHaveAttribute("aria-expanded", "false");
    await still(page);
    const band = await windowBand(page);
    expect(Math.abs((await top()) - before)).toBeLessThanOrEqual(1);
    const end = await head.evaluate((one) => document.getElementById(one.getAttribute("aria-controls")!)!.getBoundingClientRect().bottom);
    expect(end).toBeLessThanOrEqual(band.bottom + 1);
  });
}

/** The seed's thanked Hand, made once for this file. */
let seeded: { handId: string } | undefined;
function thanked(): { handId: string } {
  return (seeded ??= seed<{ fixtures: { thanked: { handId: string } } }>(standSlot(), ["thanked"]).fixtures.thanked);
}

interface Raised {
  handId: string;
  chainId: number;
  core: string;
  raiser: string;
  book: string;
  n: number;
  mode: string;
  title: string;
  content: string;
  salt?: string;
  address: string;
}

/** A public Hand raised as a device raises it, offered to an open list beside the stand with `many` comments under it. */
async function commentedHand(many: number): Promise<{ raised: Raised; servers: SiteServers }> {
  const folder = join(standFile(), "..");
  const config = JSON.parse(readFileSync(join(folder, "config.json"), "utf8")) as Record<string, unknown>;
  const servers = new SiteServers({ site: stand.site!, relay: stand.relay!, rpcUrl: stand.rpc, chainId: stand.chainId, core: stand.core as Address, config }, ["list"]);
  await servers.start();
  const title = "Who can take in an old piano for free?";
  const content = "It plays, but wants tuning. The reward is for the one who takes it away.";
  const raised = JSON.parse(runProgram("tests/e2e/lib/feat-my/raise.ts", ["--mode", "public", "--title", title, "--content", content, "--reward", "20", "--slot", String(standSlot())]).stdout) as Raised;
  const post = await servers.offer({ link: raised.address, title, content });
  for (let index = 1; index <= many; index++) await servers.comment(post, `Question ${index}: which floor is it on, and is there a lift?`);
  return { raised, servers };
}

/** The raiser's own page of that Hand: the Hand written into this device as the raise keeps it, logged in as its raiser. */
async function ownPage(page: Page, r: Raised): Promise<void> {
  await page.goto("/my/raised");
  await devicePut(page, [
    { store: "books", value: { raiser: r.raiser.toLowerCase(), book: r.book, next: r.n + 1, repeats: true } },
    {
      store: "hands",
      value: { intent: `reveal-${r.handId}`, raiser: r.raiser.toLowerCase(), chainId: r.chainId, core: r.core, book: r.book, n: r.n, mode: r.mode, title: r.title, content: r.content, ...(r.salt ? { salt: r.salt } : {}), hand: handKey(r.chainId, r.core, r.handId), handId: r.handId, status: "up" },
    },
  ]);
  await page.goto(`/my/raised/${r.handId}`);
  await pickDevAccount(page, 1);
}
