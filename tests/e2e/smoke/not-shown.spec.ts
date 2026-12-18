/**
 * A Hand the site does not show (the configuration's `notShown`), in a real browser against a real
 * local chain. A stand's site does not show one Hand, a number no stand reaches (infra/stand/stand.ts
 * `STAND_NOT_SHOWN`), so the refusal is reached without hiding any Hand a test raises: by its number,
 * and by a link whose first bytes name it (a link of a real Hand with its number rewritten, which
 * the site refuses before it would open it). The page asks the network nothing about that Hand.
 *
 *   STAND_SLOT=2 bunx playwright test tests/e2e/smoke/not-shown.spec.ts --project phone --project desk
 */
import { expect, test, type Page } from "@playwright/test";

import { craft, quietDevServer } from "../lib/feat-hand/helpers";
import { devicePut, handKey } from "../lib/feat-my/store";
import { lensOn } from "../lib/lens";
import { readStand } from "../lib/stand";

test.describe.configure({ mode: "serial" });

const stand = readStand();
const NUMBER = 1_000_000;
const PATH = `/${NUMBER}`;
/** The Hand's number as a call's argument carries it: 32 bytes, in hex. */
const AS_ARGUMENT = NUMBER.toString(16).padStart(64, "0");
const HOST = new URL(stand.site!).host;

let shown: { address: string; handId: string; title: string };
let named: string;

test.beforeAll(() => {
  shown = craft<{ address: string; handId: string; title: string }>(["raise", "--mode", "unlisted", "--title", "A hand this site shows"]);
  // The same link with the listed number in its first bytes: what a link of that Hand names.
  named = craft<{ address: string }>(["tamper", shown.address, "--how", "number", "--to", String(NUMBER)]).address;
});

test.beforeEach(async ({ context }) => {
  await quietDevServer(context, stand.site!);
});

/** Every request body the page sends that carries the Hand's number as an argument. */
function asksAbout(page: Page): string[] {
  const asked: string[] = [];
  page.on("request", (request) => {
    const body = request.postData();
    if (body?.toLowerCase().includes(AS_ARGUMENT)) asked.push(request.url());
  });
  return asked;
}

/** Moves inside the app, as a button on a screen does, keeping this tab's memory of the link. */
async function inApp(page: Page, to: string): Promise<void> {
  await page.evaluate((path) => {
    history.pushState(null, "", path);
    dispatchEvent(new PopStateEvent("popstate"));
  }, to);
}

/** The one line, on the screen that is open, and nothing to try again. */
async function refused(page: Page, screen: string): Promise<void> {
  const band = page.locator(`[data-screen="${screen}"]`).getByTestId("hand-error");
  await expect(band).toHaveAttribute("data-value", "hand.notShown", { timeout: 20_000 });
  await expect(band).toContainText(`${HOST} doesn't show this hand.`);
  await expect(page.getByTestId("hand-retry")).toHaveCount(0);
  await expect(page.getByTestId("hand-card")).toHaveCount(0);
}

test("by its number: one line, no card, and the network is asked nothing about it; under the lens its number and that it stays on the network", async ({ page }) => {
  const asked = asksAbout(page);
  await page.goto(PATH);
  await refused(page, "hand");
  await expect(page.getByTestId("hand-not-shown-mine")).toHaveCount(0);
  await lensOn(page);
  await page.goto(PATH);
  await refused(page, "hand");
  await expect(page.locator('[data-screen="hand"]')).toContainText(`Hand ${NUMBER} stays on the network.`);
  expect(asked).toEqual([]);
});

test("by a link that names it: the Hand view, /shake, /give and /print each refuse it in the same words, and nothing of it is asked", async ({ page }) => {
  const asked = asksAbout(page);
  await page.goto(named);
  await refused(page, "hand");
  for (const [path, screen] of [
    ["/shake", "shake"],
    ["/give", "give"],
    ["/print", "print"],
  ] as const) {
    await inApp(page, path);
    await refused(page, screen);
  }
  expect(asked).toEqual([]);
});

test("a Hand that is not listed opens as before, from its own link", async ({ page }) => {
  await page.goto(shown.address);
  await expect(page.getByTestId("hand-card")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("hand-error")).toHaveCount(0);
});

test("on the device it was raised on, the refusal leads to its page under My hands", async ({ page }) => {
  await page.goto(PATH);
  await refused(page, "hand");
  await devicePut(page, [{ store: "hands", value: { intent: "not-shown-spec", raiser: "0x0000000000000000000000000000000000000001", chainId: stand.chainId, core: stand.core, book: "0x0000000000000000", n: 0, mode: "unlisted", title: "", hand: handKey(stand.chainId, stand.core, NUMBER), handId: String(NUMBER), status: "up" } }]);
  await page.reload();
  await refused(page, "hand");
  await page.getByTestId("hand-not-shown-mine").click();
  await expect(page).toHaveURL(new RegExp(`/my/raised/${NUMBER}$`));
});

test("what moves money does not ask the list: /care opens for the number as for any other", async ({ page }) => {
  await page.goto(`/care${PATH}`);
  await expect(page.locator('[data-screen="care"]')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('[data-value="hand.notShown"]')).toHaveCount(0);
});

test("the view server gives its address the generic card", async ({ request }) => {
  const page = await request.get(PATH);
  expect(page.status()).toBe(200);
  const text = await page.text();
  // A stand served by static.ts writes no card at all; the view server writes the generic one.
  if (text.includes('property="og:title"')) {
    expect(text).toContain('content="Someone raised a hand."');
    expect(text).toContain("/og/generic.png");
  }
});
