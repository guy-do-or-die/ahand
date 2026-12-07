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

/** The link a copy row holds (ui/CopyRow.tsx `data-value`), whether or not the lens shows it as text. */
export async function linkIn(scope: Locator): Promise<string> {
  return ((await scope.getByTestId("kit-copy-row").first().getAttribute("data-value")) ?? "").trim();
}
