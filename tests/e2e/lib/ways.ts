import type { Locator, Page } from "@playwright/test";

/**
 * Presses one of the other ways under a ready link (ui/LinkOut.tsx): they stand in a sheet that
 * the row "Other ways" opens, so the row is pressed first unless the way is already in view.
 */
export async function way(page: Page, testId: string, within?: Locator): Promise<void> {
  const target = page.getByTestId(testId);
  if (!(await target.isVisible())) await (within ?? page).getByTestId("kit-link-more").first().click();
  await target.click();
}

/** Opens another Hand's link in the tab a person is on, with no new load of the page: the start page, then its box for a link. */
export async function openInTab(page: Page, address: string): Promise<void> {
  await page.getByTestId("shell-header").getByRole("link").first().click();
  await page.getByTestId("landing-open-ask").click();
  await page.getByTestId("landing-open-input").fill(address);
  await page.getByTestId("landing-open-submit").click();
  await page.getByTestId("hand-card").waitFor();
}

/** Goes Back until the tab is on `path`, as far as a person would have to. */
export async function backTo(page: Page, path: string, most = 4): Promise<void> {
  for (let step = 0; step < most; step++) {
    await page.goBack();
    await page.waitForTimeout(300);
    if (new URL(page.url()).pathname === path) return;
  }
  throw new Error(`${most} steps Back did not come to ${path}: ${page.url()}`);
}

/** The link a copy row holds (ui/CopyRow.tsx `data-value`), whether or not the lens shows it as text. */
export async function linkIn(scope: Locator): Promise<string> {
  return ((await scope.getByTestId("kit-copy-row").first().getAttribute("data-value")) ?? "").trim();
}

/**
 * How long a spec holds a button that is held to confirm (apps/web/src/ui/hold.ts, HOLD_MS 700):
 * a little longer, as a person does. `locator.click({ delay })` holds the pointer that long.
 */
export const HOLD_PRESS_MS = 900;

/** How long the page keeps still before a held press begins: it comes to rest a moment after a scroll ends (scroll-snap). */
const STILL_MS = 500;

/**
 * Holds a button that is held to confirm as a person does: on a page that stands still, the
 * pointer goes down on the button and comes up there HOLD_PRESS_MS later. `locator.click` scrolls
 * first, even to a button pinned at the window's foot that is in sight, since the page keeps room
 * under itself for that button (`scroll-padding-bottom`, design/sections.css). The page comes to
 * rest a moment after that scroll (`scroll-snap-type`). On a page not much taller than the window
 * that is its end, where the pinned button rises from under the pointer and the hold lets go.
 */
export async function hold(target: Locator): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  await target.evaluate(
    (_, ms) =>
      new Promise<void>((done) => {
        let timer = setTimeout(stop, ms);
        function moved() {
          clearTimeout(timer);
          timer = setTimeout(stop, ms);
        }
        function stop() {
          removeEventListener("scroll", moved, true);
          done();
        }
        addEventListener("scroll", moved, { capture: true, passive: true });
      }),
    STILL_MS,
  );
  const box = await target.boundingBox();
  if (!box) throw new Error("the button to hold has no box");
  const page = target.page();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(HOLD_PRESS_MS);
  await page.mouse.up();
}
