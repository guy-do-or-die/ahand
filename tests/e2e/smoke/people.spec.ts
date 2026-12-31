/**
 * Whom a Hand came through, in a real browser: an account with a name passes a Hand on under it,
 * the next reader sees that name in their own line and everyone who signed in the opened route,
 * and whoever passes anonymously is "someone". Names come from the stand's stand-in for the index
 * (infra/stand/stand.ts STAND_NAMES): account 5 is mila, account 8 is ravi. Any other account goes by
 * the default name of its address.
 *
 *   STAND_SLOT=2 bunx playwright test tests/e2e/smoke/people.spec.ts
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";

import { account, pickDevAccount } from "../lib/accounts";
import { quietDevServer, type SeedRun } from "../lib/feat-hand/helpers";
import { devicePut, handKey } from "../lib/feat-my/store";
import { craft } from "../lib/feat-thank/fixtures";
import { lensOn } from "../lib/lens";
import { nameLabel, nameOnScreen } from "../../../apps/web/src/default-name";
import { readStand, seed } from "../lib/stand";
import { HOLD_PRESS_MS, linkIn } from "../lib/ways";

test.describe.configure({ mode: "serial" });

const stand = readStand();
const MILA = account(5).address;
let run: SeedRun;

test.beforeAll(() => {
  run = seed<SeedRun>();
});

const address = (name: string) => run.fixtures[name]!.address as string;

async function reader(browser: Browser, at: string, locale = "en-US"): Promise<{ page: Page; asked: string[] }> {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale });
  await quietDevServer(context, stand.site!);
  const page = await context.newPage();
  const asked: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/ns/batch/")) asked.push(decodeURIComponent(request.url()));
  });
  await page.goto(at);
  await expect(page.getByTestId("hand-card")).toHaveAttribute("data-state", "open", { timeout: 20_000 });
  return { page, asked };
}

const you = (page: Page) => page.getByTestId("kit-route-you");

const RAISER = nameOnScreen(nameLabel(account(1).address));

test("a Hand straight from the raiser says so, and names the raiser, who opens as a person", async ({ browser }) => {
  const { page, asked } = await reader(browser, address("unlisted"));
  await expect(you(page)).toHaveText("It reached you straight from the raiser");
  // The fixtures' raiser has no name elsewhere: the default name of the account Core records, with its mark.
  const raiser = page.getByTestId("kit-hand-raiser");
  await expect(raiser).toHaveText(`${RAISER} raised a hand:`);
  await expect(raiser.locator("svg")).toHaveCount(1);
  expect(asked).toHaveLength(1);
  await raiser.click();
  await expect(page.getByTestId("shell-person")).toContainText(RAISER);
  // That the name was worked out from the address is evidence: the sheet says it under the lens only.
  await expect(page.getByTestId("shell-person-name-from")).toHaveCount(0);
  await page.keyboard.press("?");
  await expect(page.getByTestId("shell-person-name-from")).toHaveAttribute("data-value", "address");
  await page.context().close();
});

test("passes nobody signed stay someone's, though one names an address", async ({ browser }) => {
  const { page, asked } = await reader(browser, address("twoShakes"));
  await expect(page.getByTestId("kit-route-fold")).toHaveText("Passed on 2 times");
  await expect(you(page)).toHaveText("It reached you");
  // Only the raiser is asked about: an address somebody wrote into a pass is nobody's word.
  await expect(page.getByTestId("kit-hand-raiser")).toHaveText(`${RAISER} raised a hand:`);
  expect(asked).toHaveLength(1);
  expect(asked[0]!.toLowerCase()).toContain(account(1).address.toLowerCase());
  expect(asked[0]!.match(/ens,0x/g)).toHaveLength(1);
  await page.context().close();
});

test("signed passes: the last one's name in the reader's line, everyone's in the opened route, their person says where the name is from", async ({ browser }) => {
  const { page, asked } = await reader(browser, address("signed"));
  await expect(you(page)).toHaveText("It reached you through mila.eth");
  await page.getByTestId("kit-route-fold").click();
  // The second account has no name anywhere: its default name stands, with its mark.
  const nobody = nameOnScreen(nameLabel(account(9).address));
  const passes = page.getByTestId("kit-route-shake");
  await expect(passes).toHaveText(["ravi.ethkept $2", nobody, "mila.ethkept $2"]);
  expect(asked).toHaveLength(1);

  await page.getByTestId("kit-route-through").click();
  const sheet = page.getByTestId("shell-person");
  await expect(sheet).toContainText("mila.eth");
  await expect(sheet.getByTestId("shell-person-address")).toContainText(MILA.slice(0, 6));
  // Anyone's sheet has the address's code too, behind the same mark.
  await sheet.getByTestId("shell-person-qr").click();
  await expect(sheet.locator('[data-qr-dense="false"]')).toHaveCount(1);
  // Where the name is from is evidence: the lens's, as in one's own sheet.
  await expect(sheet.getByTestId("shell-person-name-from")).toHaveCount(0);
  await page.keyboard.press("?");
  // Under the lens the index it was read through stands after it.
  await expect(sheet.getByTestId("shell-person-name-from")).toHaveText(/^The name is from ENS\. As read through /);
  await page.keyboard.press("?");
  await expect(sheet.getByTestId("shell-person-name-from")).toHaveCount(0);
  await page.keyboard.press("Escape");

  const found = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"]).analyze();
  expect(found.violations.map((violation) => violation.id)).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

  // The lens leaves the sentence and adds the account beside it and in the Shake's own record.
  await lensOn(page);
  await expect(you(page)).toContainText("It reached you through mila.eth");
  await expect(you(page).locator("[data-address], .ah-meta--exact").first()).toContainText("0x9965");
  await passes.last().getByTestId("twist-flip-front").click();
  await expect(passes.last().getByTestId("twist-account")).toHaveAttribute("data-value", MILA);
  await page.context().close();
});

test("an account with a name passes a Hand on under it or anonymously, and the next reader sees just that", async ({ browser }) => {
  for (const anonymous of [false, true]) {
    const { page } = await reader(browser, address("unlisted"));
    await page.getByTestId("hand-shake").click();
    await pickDevAccount(page, 5);
    const choice = page.getByTestId("shake-name");
    await expect(choice).toHaveText(["mila.eth", "Anonymously"]);
    await expect(choice.first()).toHaveAttribute("aria-checked", "true");
    if (anonymous) await choice.last().click();
    // At 0% the address goes with the name: an anonymous pass writes none into the link.
    await expect(page.getByTestId("shake-payee-choice")).toHaveAttribute("data-value", anonymous ? "" : MILA);
    await page.getByTestId("shake-swipe").click();
    await expect(page.getByTestId("shake-read-back")).toHaveAttribute("data-payee", anonymous ? "" : MILA);
    const link = await linkIn(page.getByTestId("shake-copy").getByTestId("short-row"));
    const next = await reader(browser, link, "ru-RU");
    await expect(you(next.page)).toHaveText(anonymous ? "Дошло до вас" : "Дошло до вас через mila.eth");
    await expect.poll(() => next.asked.length).toBe(1);
    expect(next.asked[0]!.toLowerCase().includes(MILA.toLowerCase())).toBe(!anonymous);
    await next.page.context().close();
    await page.context().close();
  }
});

test("an account with no name elsewhere passes on under its default name, the same in either language, with its mark", async ({ browser }) => {
  const name = nameOnScreen(nameLabel(account(4).address));
  const { page } = await reader(browser, address("unlisted"));
  await page.getByTestId("hand-shake").click();
  await pickDevAccount(page, 4);
  await expect(page.getByTestId("shake-name")).toHaveText([name, "Anonymously"]);
  await page.getByTestId("shake-swipe").click();
  const next = await reader(browser, await linkIn(page.getByTestId("shake-copy").getByTestId("short-row")), "ru-RU");
  await expect(you(next.page)).toHaveText(`Дошло до вас через ${name}`);
  await expect(you(next.page).locator("svg")).toHaveCount(1);
  await next.page.getByTestId("kit-route-through").click();
  // That a name was worked out from the address is evidence: the sheet says it under the lens only.
  await expect(next.page.getByTestId("shell-person")).toHaveAttribute("data-who", "other");
  await expect(next.page.getByTestId("shell-person-name-from")).toHaveCount(0);
  await next.page.keyboard.press("?");
  await expect(next.page.getByTestId("shell-person-name-from")).toHaveAttribute("data-value", "address");
  await next.page.context().close();
  await page.context().close();
});

test("on a hidden Hand nobody is asked for names: anyone's name over it leads to no page and has no glyph, the one passing starts anonymous, and a name given is the default one", async ({ browser }) => {
  const name = nameOnScreen(nameLabel(MILA));
  const { page, asked } = await reader(browser, address("hidden"));
  // The raiser's page would ask the index for them, which this screen never does.
  await page.getByTestId("kit-hand-raiser").click();
  const sheet = page.getByTestId("shell-person");
  await expect(sheet).toHaveAttribute("data-who", "other");
  await expect(sheet.getByTestId("shell-person-name")).toHaveCount(0);
  await expect(sheet.getByTestId("shell-person-link")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await page.getByTestId("hand-shake").click();
  await pickDevAccount(page, 5);
  // mila.eth is not looked up here, for her or for the next reader.
  const choice = page.getByTestId("shake-name");
  await expect(choice).toHaveText([name, "Anonymously"]);
  await expect(choice.last()).toHaveAttribute("aria-checked", "true");
  await choice.first().click();
  await page.getByTestId("shake-swipe").click();
  const next = await reader(browser, await linkIn(page.getByTestId("shake-copy").getByTestId("short-row")));
  await expect(you(next.page)).toHaveText(`It reached you through ${name}`);
  // The name of the one who passed it on leads nowhere either.
  await next.page.getByTestId("kit-route-through").click();
  const theirs = next.page.getByTestId("shell-person");
  await expect(theirs).toHaveAttribute("data-who", "other");
  await expect(theirs.getByTestId("shell-person-name")).toHaveCount(0);
  await expect(theirs.getByTestId("shell-person-link")).toHaveCount(0);
  expect([...asked, ...next.asked]).toEqual([]);
  await next.page.context().close();
  await page.context().close();
});

test("one's own sheet asks no index, and stands under the name its own page read, kept on this device; with names off nothing is asked and that name is forgotten", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await quietDevServer(context, stand.site!);
  const page = await context.newPage();
  const asked: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/ns/batch/")) asked.push(decodeURIComponent(request.url()));
  });
  const sheet = page.getByTestId("shell-person");
  const name = sheet.getByTestId("shell-person-name");
  const ownPage = page.getByTestId("person-block");
  const worked = nameOnScreen(nameLabel(MILA));
  // A visit on /raise, logged in, with the own sheet open.
  const visitSheet = async (first: boolean) => {
    await page.goto("/raise");
    await expect(page.getByTestId("raise-what")).toBeVisible({ timeout: 20_000 });
    if (first || !(await page.getByTestId("shell-person-open").isVisible())) await pickDevAccount(page, 5);
    if (!(await sheet.isVisible())) await page.getByTestId("shell-person-open").click();
  };
  // A press on the own name goes to the account's own page, what others are shown of it.
  const toPage = async (called: string) => {
    await name.click();
    await expect(sheet).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`/p/${MILA}$`));
    await expect(ownPage).toHaveAttribute("data-mine", "true");
    await expect(ownPage.getByRole("heading", { level: 2 })).toHaveText(called);
  };
  await visitSheet(true);
  await expect(name).toContainText(worked);
  expect(asked).toEqual([]);
  // The page asks the index for this one account, and the name it gives stands back in the own sheet with nothing more asked.
  await toPage("mila.eth");
  expect(asked).toHaveLength(1);
  await page.getByTestId("shell-person-open").click();
  await expect(name).toContainText("mila.eth");
  // A later visit on this device: the same name, and still nothing asked for it.
  await visitSheet(false);
  await expect(name).toContainText("mila.eth");
  expect(asked).toHaveLength(1);
  // Off: the worked-out name at once, and the own page asks nothing either.
  await sheet.getByTestId("shell-person-settings").click();
  const names = sheet.getByTestId("shell-person-names");
  await expect(names).toHaveAttribute("data-value", "on");
  await names.getByRole("switch", { name: "Names from other services" }).click();
  await expect(names).toHaveAttribute("data-value", "off");
  await expect(name).toContainText(worked);
  await toPage(worked);
  await visitSheet(false);
  await expect(name).toContainText(worked);
  await toPage(worked);
  expect(asked).toHaveLength(1);
  await context.close();
});

// The last test of the file: it closes the `signed` Hand the tests above read open.
test("after the thanks the receipt names who passed it on: to the raiser, on the raiser's page of the Hand, and to whoever holds that route, but to nobody who came by its number", async ({ browser }) => {
  const nobody = nameOnScreen(nameLabel(account(9).address));
  const named = ["ravi.eth", nobody, "mila.eth"];
  const handId = String(run.fixtures.signed!.handId);
  // Another pass of the same Hand by nobody in particular, which the thanks does not go through.
  const aside = craft<{ address: string }>("shake", address("signed"), "--margin", "0");
  const answer = craft<{ address: string }>("give", address("signed"), "--giver", "4");

  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "en-US" });
  await quietDevServer(context, stand.site!);
  const raiser = await context.newPage();
  await raiser.goto("/thank");
  // The device the Hand was raised on: its record says the Hand is public, which an answer's link does not.
  await devicePut(raiser, [
    { store: "hands", value: { intent: `people-${handId}`, raiser: account(1).address.toLowerCase(), chainId: stand.chainId, core: stand.core, mode: "public", hand: handKey(stand.chainId, stand.core, handId), handId, status: "up" } },
  ]);
  await raiser.reload();
  await raiser.getByTestId("thank-input").fill(answer.address);
  await raiser.getByTestId("thank-open").click();
  await expect(raiser.getByTestId("thank-predicted")).toBeVisible({ timeout: 20_000 });
  await pickDevAccount(raiser, 1);
  await expect(raiser.getByTestId("thank-swipe")).toBeEnabled({ timeout: 20_000 });
  await raiser.getByTestId("thank-swipe").click({ delay: HOLD_PRESS_MS });
  await expect(raiser.getByTestId("thank-done")).toBeVisible({ timeout: 45_000 });
  await expect(raiser.getByTestId("thank-receipt").getByTestId("kit-receipt-who")).toHaveText(named);

  // The raiser's page of the Hand reads the names out of the answer this device keeps.
  await raiser.goto(`/my/raised/${handId}`);
  await expect(raiser.getByTestId("my-receipt").getByTestId("kit-receipt-who")).toHaveText(named, { timeout: 20_000 });
  expect(await raiser.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await context.close();

  const closed = async (at: string) => {
    const own = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "en-US" });
    await quietDevServer(own, stand.site!);
    const page = await own.newPage();
    await page.goto(at);
    await expect(page.getByTestId("hand-closed")).toHaveAttribute("data-value", "thanked", { timeout: 20_000 });
    await expect(page.locator(".ah-receipt tbody tr")).toHaveCount(4, { timeout: 20_000 });
    return page;
  };
  const holder = await closed(address("signed"));
  await expect(holder.getByTestId("kit-receipt-who")).toHaveText(named);
  const found = await new AxeBuilder({ page: holder }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"]).analyze();
  expect(found.violations.map((violation) => violation.id)).toEqual([]);
  await holder.context().close();

  // The link that went another way shares the first three passes with the thanked route: those it names, and nobody else.
  const other = await closed(aside.address);
  await expect(other.getByTestId("kit-receipt-who")).toHaveText(named);
  await other.context().close();

  // With no link there is no route, so the receipt says what each did and names nobody.
  const visitor = await closed(`/${handId}`);
  await expect(visitor.getByTestId("kit-receipt-who")).toHaveCount(0);
  await visitor.context().close();
});
