/**
 * What the site counts (docs/count.md), in the browser: when nothing is sent, and what a person is
 * shown before they send the details of a crash. What a whole life sends is hygiene.spec.ts's.
 *
 *   bun infra/stand/stand.ts up --slot 7 --count     # a stand counts nothing unless asked to, and fails here then
 *   STAND_SLOT=7 bunx playwright test tests/e2e/guards/counts.spec.ts tests/e2e/guards/hygiene.spec.ts
 */
import { expect, test, type Page } from "@playwright/test";

import { detailsKey } from "../../../apps/count/src/store.ts";
import { pickDevAccount } from "../lib/accounts";
import { countedBuild, serveCounts } from "../lib/counts";
import { readStand } from "../lib/stand";

const stand = readStand();
let build: string;

test.beforeAll(async () => {
  build = await countedBuild(stand.site!);
});

/** Long enough for an idle moment the app waits 5 s for at most, and one more. */
const A_WHILE = 7_000;
/** The page is put away, as when a person goes to another app. */
const putAway = (page: Page) =>
  page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });

test("a visit is its screens, and its speed once the page is put away, each figure once", async ({ page, context, browserName }) => {
  const counts = await serveCounts(context, build);
  await page.goto("/");
  await page.getByTestId("shell-lens").click();
  await page.getByTestId("shell-footer-without-us").click();
  await expect.poll(() => counts.events().map(({ name, screen }) => `${name} ${screen}`), { timeout: 20_000 }).toEqual(["seen landing", "seen without-us"]);
  await putAway(page);
  await putAway(page);
  await page.waitForTimeout(1_000);
  const speed = counts.events().slice(2);
  if (browserName === "chromium") expect(speed.map((event) => event.name)).toEqual(expect.arrayContaining(["lcp", "cls"]));
  expect(new Set(speed.map((event) => event.name)).size).toBe(speed.length);
  for (const event of speed) expect(["lcp", "inp", "cls"]).toContain(event.name);
  expect(counts.sent.every(({ status }) => status === 204)).toBe(true);
});

for (const [name, ask] of [
  ["Global Privacy Control", () => Object.defineProperty(Navigator.prototype, "globalPrivacyControl", { configurable: true, get: () => true })],
  ["Do Not Track", () => Object.defineProperty(Navigator.prototype, "doNotTrack", { configurable: true, get: () => "1" })],
] as const) {
  test(`with ${name} nothing is sent, the line about it is not shown, and the screen that stopped offers no details`, async ({ page, context }) => {
    const counts = await serveCounts(context, build);
    await page.addInitScript(ask);
    await page.goto("/raise");
    await page.getByTestId("raise-what").fill("Who has a drill?");
    await putAway(page);
    await page.waitForTimeout(A_WHILE);
    expect(counts.sent).toEqual([]);
    await pickDevAccount(page, 1);
    await page.getByTestId("shell-person-open").click();
    await expect(page.getByTestId("shell-person")).toBeVisible();
    await page.getByTestId("shell-person-settings").click();
    await expect(page.getByTestId("shell-person-lang")).toBeVisible();
    await expect(page.getByTestId("shell-person-counts")).toHaveCount(0);
    await broken(page);
    await expect(page.getByTestId("shell-crash-retry")).toBeVisible();
    await expect(page.getByTestId("shell-crash-details")).toHaveCount(0);
    await page.waitForTimeout(A_WHILE);
    expect(counts.sent).toEqual([]);
  });
}

test("a host with no store is asked once in a visit", async ({ page, context }) => {
  const counts = await serveCounts(context, build, undefined, { store: false });
  await page.goto("/");
  await expect.poll(() => counts.sent.map(({ status }) => status), { timeout: 20_000 }).toEqual([503]);
  await page.getByTestId("shell-lens").click();
  await page.getByTestId("shell-footer-without-us").click();
  await putAway(page);
  await page.waitForTimeout(A_WHILE);
  expect(counts.sent).toHaveLength(1);
});

test("exit.html and the copy people keep send nothing", async ({ page, context }) => {
  const counts = await serveCounts(context, build);
  for (const path of ["/exit.html", "/ahand.html", "/ahand.html?at=%2Fraise"]) {
    await page.goto(path);
    await putAway(page);
    await page.waitForTimeout(A_WHILE);
  }
  expect(counts.sent).toEqual([]);
});

test("the person's own sheet says what leaves, in one line", async ({ page, context }) => {
  await serveCounts(context, build);
  await page.goto("/");
  await pickDevAccount(page, 1);
  await page.getByTestId("shell-person-open").click();
  await page.getByTestId("shell-person-settings").click();
  await expect(page.getByTestId("shell-person-counts")).toHaveText("Only numbers leave: which screen, which step, which error. There is no name and no hand in them.");
});

/** The code of /without-us replaced by one that throws as it is drawn, with a link in the error's message. */
async function broken(page: Page): Promise<void> {
  await page.route(/\/assets\/without-us-[^/]*\.js$/, (route) =>
    route.fulfill({ contentType: "text/javascript", body: 'function Broken() { throw new TypeError("no https://site.example/12?d=Zm9v#the-secret-of-a-link"); }\nexport { Broken as default, Broken as t, Broken as n, Broken as r };' }),
  );
  await page.goto("/");
  await page.getByTestId("shell-lens").click();
  await page.getByTestId("shell-footer-without-us").click();
  // The error is being counted while this stands, so the screen may not say that nothing was sent.
  await expect(page.getByTestId("shell-crash")).toContainText("Something broke while drawing it.");
  await expect(page.getByTestId("shell-crash")).not.toContainText("Nothing was sent");
}

test("a crash is counted by its class and place; its details leave only after the person has read them and pressed again", async ({ page, context }) => {
  const counts = await serveCounts(context, build);
  await broken(page);
  await expect.poll(() => counts.events().filter(({ name }) => name === "crash"), { timeout: 20_000 }).toEqual([{ name: "crash", screen: "without-us", build, detail: "TypeError", place: expect.stringMatching(/^assets\/without-us-[^/]*\.js:1:\d+$/) }]);

  await page.getByTestId("shell-crash-details").click();
  const text = page.getByTestId("shell-crash-text");
  await expect(text).toContainText("TypeError");
  await page.getByTestId("shell-crash-words").fill("I opened https://site.example/12?d=Zm9v#the-secret-of-a-link-the-secret and it fell");
  await expect(text).toContainText("I opened … and it fell");
  await page.waitForTimeout(1_000);
  expect(counts.sent.filter(({ path }) => path !== "/api/count")).toEqual([]);

  const shown = await text.textContent();
  await page.getByTestId("shell-crash-send").click();
  await expect(page.getByTestId("shell-crash-said")).toHaveAttribute("data-value", "sent");
  const [sent, ...more] = counts.sent.filter(({ path }) => path !== "/api/count");
  expect([sent?.path, sent?.status, more.length]).toEqual(["/api/count/details", 204, 0]);
  expect(sent!.body).toBe(shown);
  expect(sent!.body).toMatch(new RegExp(`^TypeError\\n(?:assets/[\\w.-]+\\.js:\\d+:\\d+\\n)+build ${build}\\n(?:Chrome|Safari) \\d+\\n\\nI opened … and it fell$`));
  expect(counts.store.kept(detailsKey(new Date().toISOString().slice(0, 10)))).toEqual({ [shown!]: 1 });
  for (const { body } of counts.sent) for (const secret of ["secret", "Zm9v", "site.example"]) expect(body).not.toContain(secret);
});

test("details that could not be sent are said to be, and can be sent again", async ({ page, context }) => {
  await serveCounts(context, build, undefined, { store: false });
  await broken(page);
  await page.getByTestId("shell-crash-details").click();
  await page.getByTestId("shell-crash-send").click();
  await expect(page.getByTestId("shell-crash-said")).toHaveAttribute("data-value", "failed");
  await expect(page.getByTestId("shell-crash-send")).toBeEnabled();
});
