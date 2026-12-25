/**
 * The details of an answer, when the raiser replies while the helper is not on the answer's page.
 * Two real browsers against the stand's chain and relay, each test on a Hand of its own:
 *
 *   STAND_SLOT=5 bunx playwright test tests/e2e/smoke/held.spec.ts
 *
 * - the helper stands on another screen, or opens any screen later: the details go by themselves;
 * - two tabs of the helper: they go once;
 * - a reply with no signature, or a Hand that ended meanwhile: they wait for the answer's own page.
 */
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

import { account, pickDevAccount } from "../lib/accounts";
import { deviceAll, devicePut, handKey } from "../lib/feat-my/store";
import { jump, rpc } from "../lib/rpc";
import { readStand, runProgram, standSlot } from "../lib/stand";
import { HOLD_PRESS_MS } from "../lib/ways";

const STAND = ["--slot", String(standSlot())];
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 };
const HOOK = "I know a café that opens at seven.";
const GIST = "Café Lumen, the side street behind platform 2: sockets along the back wall.";
const REPLY = "Which café?";
/** The helper's own page asks nobody for longer than this; without the fix the details never come. */
const SOON = { timeout: 20_000 };

interface MyRaise {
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

const myRaise = (...args: string[]) => JSON.parse(runProgram("tests/e2e/lib/feat-my/raise.ts", [...args, ...STAND]).stdout) as MyRaise;

async function raiserOpens(page: Page, raised: MyRaise): Promise<void> {
  await page.goto("/my/raised");
  await devicePut(page, [
    { store: "books", value: { raiser: raised.raiser.toLowerCase(), book: raised.book, next: raised.n + 1, repeats: true } },
    {
      store: "hands",
      value: {
        intent: `held-${raised.handId}`,
        raiser: raised.raiser.toLowerCase(),
        chainId: raised.chainId,
        core: raised.core,
        book: raised.book,
        n: raised.n,
        mode: raised.mode,
        title: raised.title,
        content: raised.content,
        ...(raised.salt ? { salt: raised.salt } : {}),
        hand: handKey(raised.chainId, raised.core, raised.handId),
        handId: raised.handId,
        status: "up",
      },
    },
  ]);
  await page.goto(`/my/raised/${raised.handId}`);
  await pickDevAccount(page, 1);
  await expect(page.getByTestId("my-unlock")).toHaveAttribute("data-value", "unlocked", SOON);
}

async function helperAnswers(page: Page, address: string, gist = GIST, own?: number): Promise<void> {
  await page.goto(address, { waitUntil: "networkidle" });
  await expect.poll(() => page.evaluate(() => window.location.hash)).toBe("");
  await page.evaluate(() => {
    window.history.pushState(null, "", "/give");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await page.getByTestId("give-words").fill(HOOK, SOON);
  if (gist) await page.getByTestId("give-gist").fill(gist);
  if (own === undefined) {
    await page.getByRole("radio", { name: "Someone else" }).click();
    await page.getByLabel("The address", { exact: true }).fill(account(7).address);
  } else {
    await page.getByRole("radio", { name: "Me", exact: true }).click();
    await pickDevAccount(page, own);
  }
  await page.getByTestId("give-swipe").click({ delay: HOLD_PRESS_MS });
  await expect(page.getByTestId("give-delivered")).toHaveAttribute("data-value", "1/1", SOON);
}

async function raiserSays(page: Page, text: string): Promise<void> {
  await page.getByTestId("my-reply-input").fill(text);
  await page.getByTestId("my-reply-send").click();
  await expect(page.getByTestId("my-thread").locator('[data-from="you"]').filter({ hasText: text })).toHaveAttribute("data-state", /sent|seen/, SOON);
}

const theirs = (raiser: Page) => raiser.getByTestId("my-thread").locator('[data-from="giver"]');

/** An answer with details, on the raiser's open page; the helper is where the answer left them. */
async function answered(browser: Browser, baseURL: string, args: string[] = [], gist = GIST, own?: number): Promise<{ raised: MyRaise; raiser: Page; helper: Page; device: BrowserContext; close: () => Promise<unknown> }> {
  const raised = myRaise(...args);
  const [a, device] = [await browser.newContext(PHONE), await browser.newContext(PHONE)];
  const [raiser, helper] = [await a.newPage(), await device.newPage()];
  await raiserOpens(raiser, raised);
  await helperAnswers(helper, raised.address.replace(/^https?:\/\/[^/]+/, baseURL), gist, own);
  await expect(theirs(raiser)).toHaveCount(1, SOON);
  return { raised, raiser, helper, device, close: () => Promise.all([a.close(), device.close()]) };
}

test("the helper has gone to another screen: the details go when the raiser replies", async ({ browser, baseURL }) => {
  const { raiser, helper, close } = await answered(browser, baseURL!);
  await helper.goto("/");
  await raiserSays(raiser, REPLY);
  await expect(theirs(raiser)).toHaveCount(2, SOON);
  await expect(theirs(raiser).last()).toContainText(GIST);
  // The signed reply is the helper's, on the device, though its conversation was not opened.
  const heard = await deviceAll<{ text: string; signedReply?: { sig: string } }>(helper, "heard");
  expect(heard.map((line) => [line.text, Boolean(line.signedReply)])).toEqual([[REPLY, true]]);
  await close();
});

test("the helper had closed the site: the details go when any page of it opens", async ({ browser, baseURL }) => {
  const { raiser, helper, device, close } = await answered(browser, baseURL!);
  await helper.close();
  await raiserSays(raiser, REPLY);
  await raiser.waitForTimeout(3_000);
  await expect(theirs(raiser)).toHaveCount(1);
  const back = await device.newPage();
  await back.goto("/how");
  await expect(theirs(raiser)).toHaveCount(2, SOON);
  await close();
});

test("two tabs of the helper: the details go once", async ({ browser, baseURL }) => {
  const { raiser, helper, device, close } = await answered(browser, baseURL!);
  const second = await device.newPage();
  await Promise.all([helper.goto("/my/given"), second.goto("/")]);
  await helper.getByTestId("my-given-item").first().locator("a").click();
  await expect(helper.getByTestId("my-given-page")).toBeVisible();
  await raiserSays(raiser, REPLY);
  await expect(theirs(raiser)).toHaveCount(2, SOON);
  await raiser.waitForTimeout(4_000);
  await expect(theirs(raiser)).toHaveCount(2);
  const sent = await deviceAll<{ envelope: { kind: string } }>(helper, "outbox");
  expect(sent.filter((entry) => entry.envelope.kind === "note")).toHaveLength(1);
  await close();
});

test("a reply with no signature: the details wait for the helper's own press, on any screen", async ({ browser, baseURL }) => {
  const { raiser, helper, close } = await answered(browser, baseURL!, ["--token", "blacklist"]);
  await helper.goto("/");
  await raiserSays(raiser, REPLY);
  await expect.poll(async () => (await deviceAll(helper, "heard")).length, SOON).toBe(1);
  await helper.waitForTimeout(4_000);
  await expect(theirs(raiser)).toHaveCount(1);
  await helper.goto("/my/given");
  await helper.getByTestId("my-given-item").first().locator("a").click();
  await helper.getByTestId("give-gist-send").click(SOON);
  await expect(theirs(raiser)).toHaveCount(2, SOON);
  await close();
});

/** Last, for it moves the chain's clock. */
test("the hand ran out before the helper came back: no other page sends the details, the answer's own does", async ({ browser, baseURL }) => {
  const { raiser, helper, device, close } = await answered(browser, baseURL!, ["--days", "1"]);
  await helper.close();
  await raiserSays(raiser, REPLY);
  await jump(rpc(readStand().rpc), 2 * 86_400);
  const back = await device.newPage();
  await back.goto("/");
  // No page waits for this raiser any more: the reply is fetched on the answer's own.
  await expect.poll(async () => (await deviceAll<{ over?: true }>(back, "held"))[0]?.over, SOON).toBe(true);
  await back.waitForTimeout(4_000);
  expect(await deviceAll(back, "heard")).toHaveLength(0);
  await expect(theirs(raiser)).toHaveCount(1);
  await back.goto("/my/given");
  await back.getByTestId("my-given-item").first().locator("a").click();
  await expect(theirs(raiser)).toHaveCount(2, SOON);
  await close();
});
