/**
 * A Hand the site does not show (the configuration's `notShown`), in a real browser against a real
 * local chain. A stand's site does not show one Hand, a number no stand reaches (infra/stand/stand.ts
 * `STAND_NOT_SHOWN`), so the refusal is reached without hiding any Hand a test raises: by its number,
 * and by a link whose first bytes name it (a link of a real Hand with its number rewritten, which
 * the site refuses before it would open it). The page asks the network nothing about that Hand.
 *
 * What a listed Hand keeps needs a Hand that is raised, answered and listed: this file raises one
 * with words of its own, and `listing` adds its path to the list in the page's own script as it
 * arrives (the built configuration is in it), for that page only. Its words then stand nowhere on
 * /care, /thank, /tip and /check with no network, while what moves its money is there; without
 * the listing the same pages draw them, so their absence is the list's doing.
 *
 *   STAND_SLOT=2 bunx playwright test tests/e2e/smoke/not-shown.spec.ts --project phone --project desk
 */
import { expect, test, type Browser, type Page } from "@playwright/test";
import { newBlobSigner, sealBlob, storeBlobs } from "@ahand/deliver";
import { makeShortRecords, restOf, shortAddressOf } from "@ahand/sdk";

import { account, pickDevAccount } from "../lib/accounts";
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

/** The listed Hand's own words: neither may stand on any page once it is listed. */
const TITLE = "Words this site does not draw";
const DETAILS = "Details it does not draw either";

let shown: { address: string; handId: string; title: string };
let named: string;
/** A real Hand with words, listed by `listing`, and an answer to it by account 4. */
let listed: { address: string; handId: string };
let answer: string;

test.beforeAll(() => {
  shown = craft<{ address: string; handId: string; title: string }>(["raise", "--mode", "unlisted", "--title", "A hand this site shows"]);
  // The same link with the listed number in its first bytes: what a link of that Hand names.
  named = craft<{ address: string }>(["tamper", shown.address, "--how", "number", "--to", String(NUMBER)]).address;
  listed = craft<{ address: string; handId: string }>(["raise", "--mode", "public", "--title", TITLE, "--content", DETAILS, "--reward", "20"]);
  answer = craft<{ address: string }>(["give", listed.address, "--giver", "4"]).address;
});

/**
 * Lists the Hand `handId` for this page: its path is added to the configuration's `notShown` in
 * the site's scripts as they arrive (the built list is `notShown:[…]`, the dev server's
 * `"notShown":[…]`). Returns how many lists were rewritten, so a test sees that one was.
 */
async function listing(page: Page, handId: string): Promise<{ rewritten: number }> {
  const seen = { rewritten: 0 };
  await page.route(/\/assets\/[^/?]+\.js(\?.*)?$|virtual:ahand-config/, async (route) => {
    const response = await route.fetch();
    const body = await response.text();
    const listing = body.replace(/("?notShown"?:\[)/g, (found) => {
      seen.rewritten++;
      return `${found}"/${handId}",`;
    });
    await route.fulfill({ response, body: listing });
  });
  return seen;
}

/**
 * What a page draws with nothing listed, read in a browser context of its own, so the page this
 * test lists loads the site's scripts for the first time in its context: WebKit gives a script that
 * a context already loaded past a route, and the listing would never reach the page. The context
 * takes the project's device, so a phone page is compared with a phone page.
 */
async function unlisted(browser: Browser, look: (page: Page) => Promise<void>): Promise<void> {
  const { viewport, hasTouch, isMobile, deviceScaleFactor, locale } = test.info().project.use;
  const context = await browser.newContext({ baseURL: stand.site!, viewport, hasTouch, isMobile, deviceScaleFactor, locale });
  try {
    await quietDevServer(context, stand.site!);
    await look(await context.newPage());
  } finally {
    await context.close();
  }
}

/** Neither of the listed Hand's words stands anywhere on the page. */
async function noWords(page: Page): Promise<void> {
  const body = page.locator("body");
  await expect(body).not.toContainText(TITLE);
  await expect(body).not.toContainText(DETAILS);
}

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

test("by its number: one line, no card, its page offered by its number, and the network is asked nothing about it; under the lens its number and that it stays on the network", async ({ page }) => {
  const asked = asksAbout(page);
  await page.goto(PATH);
  await refused(page, "hand");
  // Not raised on this device: its page under /my/raised is offered all the same, by its number.
  await expect(page.getByTestId("hand-not-shown-mine")).toHaveAttribute("data-value", "page");
  await expect(page.getByTestId("hand-not-shown-mine")).toHaveText(`Hand ${NUMBER}`);
  await expect(page.getByTestId("hand-to-thank")).toHaveCount(0);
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

test("on the device it was raised on, the refusal leads to its page under My hands, which names it by its number and draws none of the words the device keeps", async ({ page }) => {
  await page.goto(PATH);
  await refused(page, "hand");
  await devicePut(page, [{ store: "hands", value: { intent: "not-shown-spec", raiser: "0x0000000000000000000000000000000000000001", chainId: stand.chainId, core: stand.core, book: "0x0000000000000000", n: 0, mode: "unlisted", title: TITLE, content: DETAILS, hand: handKey(stand.chainId, stand.core, NUMBER), handId: String(NUMBER), status: "up" } }]);
  await page.reload();
  await refused(page, "hand");
  await expect(page.getByTestId("hand-not-shown-mine")).toHaveAttribute("data-value", "mine");
  await expect(page.getByTestId("hand-not-shown-mine")).toHaveText("My hands");
  await page.getByTestId("hand-not-shown-mine").click();
  await expect(page).toHaveURL(new RegExp(`/my/raised/${NUMBER}$`));
  await expect(page.getByRole("heading", { name: `Hand ${NUMBER}` })).toBeVisible({ timeout: 20_000 });
  await noWords(page);
  await page.goto("/my/raised");
  await expect(page.getByTestId("my-item").filter({ hasText: `Hand ${NUMBER}` })).toBeVisible({ timeout: 20_000 });
  await noWords(page);
});

test("what moves money does not refuse it: /care opens for the number as for any other", async ({ page }) => {
  await page.goto(`/care${PATH}`);
  await expect(page.locator('[data-screen="care"]')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('[data-value="hand.notShown"]')).toHaveCount(0);
});

/** Opens the listed Hand's link in this tab, then moves to its /care inside the app, the link still held (as after a raise). */
async function careWithLink(page: Page): Promise<void> {
  await page.goto(listed.address);
  await expect(page.getByTestId("hand-card").or(page.getByTestId("hand-error"))).toBeVisible({ timeout: 20_000 });
  await inApp(page, `/care/${listed.handId}`);
  await expect(page.getByTestId("kit-hand-card")).toBeVisible({ timeout: 20_000 });
}

test("/care with the listed Hand's link held: the card has no words, from the link or anywhere, and adding to the reward is there", async ({ page, browser }) => {
  // Not listed, the same page draws the words of the link it holds.
  await unlisted(browser, async (other) => {
    await careWithLink(other);
    await expect(other.getByTestId("kit-hand-card")).toContainText(TITLE, { timeout: 20_000 });
  });

  const list = await listing(page, listed.handId);
  await careWithLink(page);
  expect(list.rewritten).toBeGreaterThan(0);
  // Adding to the reward is the raiser's (account 1, which raised it).
  await pickDevAccount(page, 1);
  await expect(page.getByTestId("shell-person-open")).toHaveAttribute("data-value", account(1).address);
  await expect(page.getByTestId("care-fund-input")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("care-fund-swipe")).toBeVisible();
  await expect(page.locator('[data-value="hand.notShown"]')).toHaveCount(0);
  await noWords(page);
});

/** Pastes the answer on /thank or /tip and waits for what it pays. */
async function pasted(page: Page, path: "/thank" | "/tip"): Promise<void> {
  await page.goto(path);
  await page.getByTestId("thank-input").fill(answer);
  await page.getByTestId("thank-open").click();
  // /thank says at once what the thanks pays; /tip first asks how much.
  await expect(page.getByTestId(path === "/thank" ? "thank-predicted" : "thank-tip-amount")).toBeVisible({ timeout: 20_000 });
  // The Hand's card, drawn once the Hand is read: whatever words it has are in it by then.
  await expect(page.locator(`#${path === "/thank" ? "thank" : "tip"}-hand article`)).toBeVisible({ timeout: 20_000 });
}

test("/thank with an answer to the listed Hand: the thanks is offered, and its card has no words", async ({ page, browser }) => {
  await unlisted(browser, async (other) => {
    await pasted(other, "/thank");
    await expect(other.locator("body")).toContainText(TITLE);
  });

  const list = await listing(page, listed.handId);
  await pasted(page, "/thank");
  expect(list.rewritten).toBeGreaterThan(0);
  await expect(page.getByTestId("thank-swipe")).toBeVisible();
  await noWords(page);
});

test("/tip with an answer to the listed Hand: the tip is offered, and its card has no words", async ({ page, browser }) => {
  await unlisted(browser, async (other) => {
    await pasted(other, "/tip");
    await expect(other.locator("body")).toContainText(TITLE);
  });

  const list = await listing(page, listed.handId);
  await pasted(page, "/tip");
  expect(list.rewritten).toBeGreaterThan(0);
  await expect(page.getByTestId("thank-tip-amount")).toBeVisible();
  await expect(page.getByTestId("thank-tip-swipe")).toBeVisible();
  await noWords(page);
});

/** Checks the listed Hand's address on /check with the browser offline: what its bytes alone say. */
async function checkedOffline(page: Page): Promise<void> {
  await page.goto("/check");
  await expect(page.getByTestId("check-input")).toBeVisible({ timeout: 20_000 });
  await page.context().setOffline(true);
  try {
    await page.getByTestId("check-input").fill(listed.address);
    await page.getByTestId("check-run").click();
    await expect(page.getByTestId("check-offline")).toBeVisible({ timeout: 20_000 });
  } finally {
    await page.context().setOffline(false);
  }
}

test("/check with no network reads the listed Hand's link from its bytes, and leaves its words out", async ({ page, browser }) => {
  await unlisted(browser, async (other) => {
    await checkedOffline(other);
    await expect(other.getByTestId("check-offline")).toContainText(TITLE);
  });

  const list = await listing(page, listed.handId);
  await checkedOffline(page);
  expect(list.rewritten).toBeGreaterThan(0);
  await noWords(page);
});

test("an answer to the listed Hand on the Hand view: refused, then 'Open the answer' goes on to /thank, and its page under /my/raised keeps its money, all without its words", async ({ page }) => {
  const list = await listing(page, listed.handId);
  await page.goto(answer);
  await refused(page, "hand");
  expect(list.rewritten).toBeGreaterThan(0);
  await noWords(page);
  await expect(page.getByTestId("hand-not-shown-mine")).toHaveAttribute("data-value", "page");
  await page.getByTestId("hand-to-thank").click();
  await expect(page).toHaveURL(/\/thank$/);
  await expect(page.getByTestId("thank-predicted")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("thank-swipe")).toBeVisible();
  await noWords(page);

  await page.goto(listed.address);
  await refused(page, "hand");
  await expect(page.getByTestId("hand-to-thank")).toHaveCount(0);
  await page.getByTestId("hand-not-shown-mine").click();
  await expect(page).toHaveURL(new RegExp(`/my/raised/${listed.handId}$`));
  await expect(page.getByTestId("hand-card")).toBeVisible({ timeout: 20_000 });
  await noWords(page);
});

test("by its short links, open and with a card: refused once the relays gave its long address, whose d stays out of the address bar", async ({ page }) => {
  const list = await listing(page, listed.handId);
  for (const form of ["open", "card"] as const) {
    const made = makeShortRecords(restOf(listed.address, stand.site!), form);
    const sign = newBlobSigner();
    const stored = await storeBlobs([stand.relay!], made.records.map((record) => sealBlob({ sign, rcpt: record.rcpt, conversation: record.conversation }, record.text)));
    expect(stored.ok, form).toBe(true);
    await page.goto(shortAddressOf(stand.site!, made).link);
    await refused(page, "hand");
    await expect(page).toHaveURL(`${stand.site}/${listed.handId}`);
    await noWords(page);
  }
  expect(list.rewritten).toBeGreaterThan(0);
});

test("the view server gives its address the generic card", async ({ request }) => {
  // Only the view server writes cards; a stand served by static.ts writes none, and this test has nothing to read there.
  test.skip((stand as { server?: string }).server !== "view", "the stand's site is not served by the view server");
  const page = await request.get(PATH);
  expect(page.status()).toBe(200);
  const text = await page.text();
  expect(text).toContain('content="Someone raised a hand."');
  expect(text).toContain("/og/generic.png");
  // The number is one no stand reaches, so the card is the generic one whether or not the list is
  // read; that the list keeps a raised Hand's card generic, and its chain unread, is the view
  // server's own tests' (apps/view/tests/function.test.ts, reader.test.ts). Here a shown Hand's
  // address gets its own card from the same server, so the server above is one that draws them.
  const other = await (await request.get(shown.address.slice(0, shown.address.indexOf("#")).replace(stand.site!, ""))).text();
  expect(other).toMatch(/property="og:title" content="[^"]*A hand this site shows[^"]*"/);
  expect(other).not.toContain("/og/generic.png");
});
