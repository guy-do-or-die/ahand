/**
 * The calm view and the lens (since 2026-11-21): ordinary people see plain sentences,
 * amounts, dates and the actions; whoever wants to check turns the lens on with the switch
 * beside the theme switch (or the `?` key) and sees every piece of evidence where it was.
 *
 *   STAND_SLOT=0 bunx playwright test tests/e2e/smoke/lens.spec.ts
 *
 * The kit's half (each component in both views) is apps/web/src/ui/lens.test.tsx.
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

import { fixtureOf, quiet, seedFixtures, visit, type SeedRun } from "../guards/lib/guard";
import { lensOn } from "../lib/lens";
import { readStand } from "../lib/stand";

const stand = readStand();
let run: SeedRun;

test.beforeAll(() => {
  run = seedFixtures(["unlisted", "thanked"]);
});

test.beforeEach(async ({ context }) => {
  await quiet(context, stand.site!);
});

/** Short addresses as the kit writes them: 0x and four, an ellipsis, four. */
const SHORT = /0x[0-9a-fA-F]{4}…[0-9a-fA-F]{4}/;
/** What only the lens may show on a Hand's screen. */
const EVIDENCE = [/On chain/i, /hands\(\d+\)/, /\bblock \d/i, /What this link proves/i, /Checked here/i, SHORT];

async function mainText(page: Page): Promise<string> {
  return page.getByTestId("shell-main").innerText();
}

test("a Hand opens calm: plain words and the actions, none of the chain's machinery", async ({ page }) => {
  await visit(page, fixtureOf(run, "unlisted").address);
  await expect(page.locator("html")).not.toHaveAttribute("data-lens", "on");
  await expect(page.getByTestId("hand-shake")).toBeVisible();
  await expect(page.getByTestId("hand-give")).toBeVisible();
  // Safety stays: the test-money ribbon. The raiser's words are the first beat of the route,
  // under the line that says someone asked; the line that nobody checked them is drawn for words
  // that give a reason for care, and under the lens.
  await expect(page.getByTestId("shell-ribbon")).toBeVisible();
  await expect(page.locator(".ah-route .ah-raiser__words")).toBeVisible();
  await expect(page.locator(".ah-raiser__bubble")).toHaveCount(0);
  await expect(page.getByTestId("kit-hand-words-label")).toHaveCount(0);
  const text = await mainText(page);
  expect(text).toContain("$50");
  // The line over the words names the raiser; no separate row repeats it without the lens.
  expect(text).toContain(" raised a hand");
  expect(text).not.toContain("Asked by");
  for (const evidence of EVIDENCE) expect(text).not.toMatch(evidence);
  // The route names people in words and nothing on it turns over.
  await expect(page.getByTestId("twist-flip")).toHaveCount(0);
  // The footer has no Core line and none of the old "Unaudited · No owner · No fee" (removed by
  // the change of 2026-11-21).
  // "Unaudited" is said in full on /core.
  await expect(page.getByTestId("shell-footer-core")).toHaveCount(0);
  await expect(page.getByTestId("shell-footer")).not.toContainText(/unaudited|no owner|no fee|0x/i);
  // Off the lens it leads out to where else aHand is, and "Do it without us" is the lens's.
  await expect(page.getByTestId("shell-footer-social").locator("a")).toHaveCount(3);
  await expect(page.getByTestId("shell-footer-without-us")).toHaveCount(0);
});

test("the lens switch stands beside the theme switch, drawn alike (a bare glyph, no word), and names what it does", async ({ page }) => {
  await page.goto("/", { waitUntil: "networkidle" });
  const lens = page.getByTestId("shell-lens");
  const theme = page.getByTestId("shell-theme").getByRole("button");
  await expect(page.getByTestId("shell-header").getByTestId("shell-lens")).toHaveCount(0);
  await expect(page.getByTestId("shell-footer").getByTestId("shell-lens")).toBeVisible();
  await expect(lens).toHaveAccessibleName("Show details");
  await expect(lens).toHaveAttribute("aria-pressed", "false");
  await expect(lens).toHaveAttribute("aria-keyshortcuts", "?");
  await expect(lens).toHaveAttribute("title", /\?/);
  // Since 2026-11-21: the lens switch is a bare glyph, drawn like the theme switch.
  expect((await lens.innerText()).trim()).toBe("");
  const look = (button: typeof lens) =>
    button.evaluate((node) => {
      const css = getComputedStyle(node);
      return { border: css.borderTopWidth, background: css.backgroundColor, padding: css.paddingLeft, color: css.color, cursor: css.cursor };
    });
  expect(await look(lens)).toEqual(await look(theme));
  // Off, the magnifier's lens is an outline; on, it is filled: a change of shape, not only of colour.
  await expect(lens.locator("circle")).toHaveAttribute("fill", "none");
  const [a, b] = [await lens.boundingBox(), await theme.boundingBox()];
  expect(a && b).toBeTruthy();
  expect(Math.round(a!.height)).toBe(Math.round(b!.height));
  expect(Math.round(a!.width)).toBe(Math.round(b!.width));
  expect(Math.abs(a!.y - b!.y)).toBeLessThan(2);
  expect(Math.abs(a!.x + a!.width - b!.x)).toBeLessThan(12);
});

test("the lens shows the evidence where it stood, stays on after a reload, and ? turns it off", async ({ page }) => {
  await visit(page, fixtureOf(run, "unlisted").address);
  await page.getByTestId("shell-lens").click();
  await expect(page.locator("html")).toHaveAttribute("data-lens", "on");
  await expect(page.getByTestId("shell-lens")).toHaveAttribute("aria-pressed", "true");
  // The lens marks the evidence on the same page and opens none of it by itself.
  const text = await mainText(page);
  expect(text).toMatch(SHORT);
  expect(text).not.toMatch(/hands\(\d+\)\./);
  await expect(page.locator(".ah-evidence")).toHaveCount(0);
  // A figure opens its source when pressed, and the next one shuts the last.
  await page.locator(".ah-hand__sum .ah-figure").click();
  const reward = page.locator('[data-source="reward"]');
  await expect(reward).toContainText(/Read from the network, block [\d\s\u00a0]+/);
  await expect(reward).toContainText(/hands\(\d+\)\.reward = /);
  await page.locator(".ah-route__when .ah-figure").click();
  await expect(reward).toHaveCount(0);
  await expect(page.locator('[data-source="expiry"]')).toContainText(/hands\(\d+\)\.expiry = /);
  await page.locator(".ah-route__when .ah-figure").click();
  await expect(page.locator(".ah-evidence")).toHaveCount(0);
  // Nothing on the page is set in capitals by a style.
  expect(await page.evaluate(() => Array.from(document.querySelectorAll("main *")).filter((node) => getComputedStyle(node).textTransform === "uppercase").length)).toBe(0);
  await expect(page.getByTestId("shell-lens").locator("circle")).toHaveAttribute("fill", "currentColor");
  // Under the lens the footer gains its two: "Do it without us" beside the links out, and one
  // quiet line, Core's short address, linking to /core.
  await expect(page.getByTestId("shell-footer-without-us")).toHaveAttribute("href", "/without-us");
  const core = page.getByTestId("shell-footer-core");
  await expect(core).toHaveText(new RegExp(`^core ${SHORT.source}$`, "i"));
  await expect(core).toHaveAttribute("href", "/core");
  await expect(page.getByTestId("shell-footer")).not.toContainText(/unaudited|no owner|no fee/i);
  await expect(page.getByTestId("twist-flip").first()).toBeVisible();
  // Core's line stands beside the switches, in room the footer already has: with the lens on and
  // off the footer is the same size and its switches stand where they stood, at a phone's width,
  // between, and wide.
  for (const width of [390, 800, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    const look = () =>
      page.evaluate(() => {
        const footer = document.querySelector('[data-testid="shell-footer"]')!.getBoundingClientRect();
        const lens = document.querySelector('[data-testid="shell-lens"]')!.getBoundingClientRect();
        return { height: Math.round(footer.height), left: Math.round(lens.left), down: Math.round(lens.top - footer.top), over: document.documentElement.scrollWidth - document.documentElement.clientWidth };
      });
    await expect(core).toBeVisible();
    const on = await look();
    await page.keyboard.press("?");
    await expect(core).toHaveCount(0);
    const off = await look();
    expect(off, `the footer at ${width}px`).toEqual(on);
    expect(on.over).toBeLessThanOrEqual(0);
    await page.keyboard.press("?");
    await expect(core).toBeVisible();
  }

  // Kept on this device: the next page opens with the lens on. The choice is written to the
  // device's store one flip after another, and the flips above end on the value some of them
  // already wrote, so one read of "on" proves nothing. The store is read until it has said "on"
  // five times running over a second, which no queue of single writes outlasts.
  const stored = () =>
    page.evaluate(
      () =>
        new Promise<unknown>((resolve) => {
          const open = indexedDB.open("ahand");
          open.onerror = () => resolve(undefined);
          open.onsuccess = () => {
            try {
              const read = open.result.transaction("prefs").objectStore("prefs").get("lens");
              read.onsuccess = () => resolve(read.result);
              read.onerror = () => resolve(undefined);
            } catch {
              resolve(undefined); // no such store: said as a value, not as a wait that never ends
            } finally {
              open.result.close();
            }
          };
        }),
    );
  await expect
    .poll(
      async () => {
        for (let read = 0; read < 5; read++) {
          if ((await stored()) !== true) return false;
          await page.waitForTimeout(250);
        }
        return true;
      },
      { timeout: 30_000 },
    )
    .toBe(true);
  await page.goto("/raise", { waitUntil: "networkidle" });
  await expect(page.locator("html")).toHaveAttribute("data-lens", "on");

  // Out of any field first: "?" typed into a field is a character, not the switch.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("?");
  await expect(page.locator("html")).not.toHaveAttribute("data-lens", "on");
  await expect(page.getByTestId("shell-lens")).toHaveAttribute("aria-pressed", "false");
});

test("a closed Hand's receipt says who got what in words; the lens adds the addresses and the proof", async ({ page }) => {
  await visit(page, fixtureOf(run, "thanked").address);
  const closed = page.getByTestId("hand-closed");
  await expect(closed.locator("table")).toBeVisible({ timeout: 20_000 });
  await expect(closed).toContainText("$38.00");
  await expect(closed).not.toContainText(SHORT);
  await expect(page.getByTestId("hand-proof-link")).toHaveCount(0);
  await expect(page.getByTestId("hand-newer-count")).toHaveCount(0);
  // The whole look for newer hands is the lens's: the calm view keeps one line, whom to ask.
  await expect(page.getByTestId("hand-newer-look")).toHaveCount(0);
  await expect(page.getByTestId("hand-ask-sender")).toBeVisible();
  await lensOn(page);
  await expect(closed).toContainText(SHORT);
  await expect(page.getByTestId("hand-proof-link").first()).toBeVisible();
  await expect(page.getByTestId("hand-newer-count")).toBeVisible();
  await expect(page.getByTestId("hand-newer-look")).toHaveText("Look for a newer hand from the same account");
});

test("in Russian the switch says what it shows, and the footer carries none of the old line", async ({ browser }) => {
  const context = await browser.newContext({ locale: "ru-RU" });
  try {
    await quiet(context, stand.site!);
    const page = await context.newPage();
    await page.goto("/", { waitUntil: "networkidle" });
    await expect(page.getByTestId("shell-lens")).toHaveAccessibleName("Показать подробности");
    expect((await page.getByTestId("shell-lens").innerText()).trim()).toBe("");
    await expect(page.getByTestId("shell-footer-core")).toHaveCount(0);
    await expect(page.getByTestId("shell-footer")).not.toContainText(/без аудита|без владельца|без комиссии/i);
  } finally {
    await context.close();
  }
});

test("both views of a Hand pass axe (WCAG 2.2 AA): no serious or critical violation", async ({ page }) => {
  await visit(page, fixtureOf(run, "unlisted").address);
  for (const view of ["calm", "lens"] as const) {
    if (view === "lens") await lensOn(page);
    await page.waitForTimeout(800);
    const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    const grave = result.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => `${view}: ${v.id} at ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
    expect(grave).toEqual([]);
  }
});
