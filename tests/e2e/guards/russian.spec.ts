/**
 * Russian: the first five steps of a Hand's life with every
 * browser set to ru-RU — raise, open, pass on, help, thank — asserting the design's Russian sentences
 * word for word, and that no English value of the app's catalogues appears on those screens.
 *
 *   STAND_SLOT=2 bunx playwright test tests/e2e/guards/russian.spec.ts
 *
 * The catalogues are read by the guards' forge tool in a child process (spec files import no
 * workspace code). An English value counts as leaked when a literal run of it at least 14
 * characters long (outside its {placeholders}) stands on screen, compared without regard to case
 * because mono labels are drawn in capitals; values identical in both languages are skipped.
 */
import { expect, test, type Browser, type Page } from "@playwright/test";

import { account, pickDevAccount } from "../lib/accounts";
import { compose, copied, swipe } from "../lib/feat-raise/raise";
import { hands, rpc } from "../lib/rpc";
import { readStand } from "../lib/stand";
import { forge, quiet, visit } from "./lib/guard";
import { allowClipboard } from "../lib/clipboard";
import { HOLD_PRESS_MS, linkIn } from "../lib/ways";

const stand = readStand();
const chain = rpc(stand.rpc);

/** The literal runs of an ICU message: what is left once every {…} is cut out. */
function literals(message: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let current = "";
  for (const char of message) {
    if (char === "{") {
      if (depth === 0) {
        out.push(current);
        current = "";
      }
      depth++;
    } else if (char === "}") depth = Math.max(0, depth - 1);
    else if (depth === 0) current += char;
  }
  out.push(current);
  return out.map((part) => part.trim()).filter(Boolean);
}

let english: { key: string; run: string }[] = [];

test.beforeAll(() => {
  const catalogue = forge<{ ok: boolean; en: Record<string, string>; ru: Record<string, string> }>("catalogue");
  expect(catalogue.ok).toBe(true);
  for (const [key, value] of Object.entries(catalogue.en)) {
    if (catalogue.ru[key] === value) continue;
    for (const run of literals(value)) if (run.length >= 14 && !(catalogue.ru[key] ?? "").includes(run)) english.push({ key, run: run.toLowerCase() });
  }
  expect(english.length).toBeGreaterThan(100);
});

/** The English catalogue values on the screen now. */
async function englishOn(page: Page): Promise<string[]> {
  await page.waitForTimeout(300);
  const text = (await page.locator("body").innerText()).toLowerCase();
  return english.filter(({ run }) => text.includes(run)).map(({ key, run }) => `${key}: "${run}"`);
}

/** No English catalogue value on the screen now. */
async function noEnglish(page: Page, where: string): Promise<void> {
  expect(await englishOn(page), `English on ${where}`).toEqual([]);
}

test("the search works: /raise in English shows English catalogue values", async ({ browser }) => {
  const context = await browser.newContext({ locale: "en-US" });
  await quiet(context, stand.site!);
  const page = await context.newPage();
  await page.goto("/raise");
  await expect(page.getByTestId("raise-what")).toBeVisible({ timeout: 20_000 });
  expect((await englishOn(page)).length).toBeGreaterThan(3);
  await context.close();
});

async function person(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ locale: "ru-RU", viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await quiet(context, stand.site!);
  await allowClipboard(context);
  const page = await context.newPage();
  page.on("dialog", (dialog) => void dialog.accept());
  return page;
}

test("raise, open, pass on, help and thank in Russian: the design's sentences, and no English", async ({ browser }) => {
  test.setTimeout(240_000);

  // 1. Raise.
  const raiser = await person(browser);
  await raiser.goto("/raise");
  await expect(raiser.getByTestId("raise-what")).toBeVisible({ timeout: 20_000 });
  await expect(raiser.locator("html")).toHaveAttribute("lang", "ru");
  await expect(raiser.getByTestId("shell-main")).toContainText("Кого или что ищете?");
  await expect(raiser.getByTestId("raise-swipe")).toContainText(/Отложить \$\d+ и поднять руку/);
  // The calm view says one thing under the reward; what holds the money and what its issuer can do is the lens's.
  await expect(raiser.getByTestId("raise-reward-later")).toHaveText("Потом можно добавить.");
  await expect(raiser.getByTestId("raise-issuer-line")).toHaveCount(0);
  await compose(raiser, { title: "Кто одолжит палатку на выходные?", details: "На двоих, верну в понедельник.", reward: "20" });
  await noEnglish(raiser, "/raise");
  await swipe(raiser, 1);
  const up = raiser.getByTestId("raise-up");
  await expect(up).toBeVisible({ timeout: 40_000 });
  await expect(up).toContainText("Рука поднята");
  const handId = BigInt((await up.getAttribute("data-hand-id"))!);
  await expect(raiser.getByTestId("shell-main")).toContainText("Отправьте тем, кто может знать нужного человека или может помочь сам.");
  await noEnglish(raiser, "/raise, the hand is up");
  const raised = await copied(raiser);

  // 2. Open.
  const shaker = await person(browser);
  await visit(shaker, raised);
  await expect(shaker.getByTestId("hand-card")).toContainText("Кто одолжит палатку на выходные?");
  await expect(shaker.getByTestId("hand-card")).toContainText("поднимает руку:");
  await expect(shaker.getByTestId("hand-shake")).toContainText("Кто-то из знакомых");
  await expect(shaker.getByTestId("hand-give")).toContainText("Я");
  await expect(shaker.getByRole("group", { name: "Кто мог бы помочь?" })).toBeVisible();
  await expect(shaker.getByTestId("hand-tab-only")).toContainText("Ссылку мы не храним");
  await noEnglish(shaker, "the Hand view");

  // 3. Pass on, at 0%.
  await shaker.getByTestId("hand-shake").click();
  await expect(shaker.getByTestId("shell-main")).toContainText("Сколько оставите себе?");
  await expect(shaker.getByRole("heading", { level: 1 })).toHaveText("Отправьте им ссылку");
  await noEnglish(shaker, "/shake");
  await shaker.getByTestId("shake-swipe").click();
  await expect(shaker.getByTestId("shake-read-back")).toHaveAttribute("data-bps", "0");
  await noEnglish(shaker, "/shake, the link is made");
  const passed = (await linkIn(shaker.getByTestId("shake-copy")));

  // 4. Help, as dev account 4.
  const giver = await person(browser);
  await visit(giver, passed);
  await giver.getByTestId("hand-give").click();
  await expect(giver.getByTestId("give-words")).toBeVisible({ timeout: 20_000 });
  await expect(giver.getByTestId("shell-main")).toContainText("Поднявший руку сразу увидит первую строку, а подробности — после ответа вам, когда ваш ответ открыт в aHand. До тех пор они остаются у вас.");
  await expect(giver.getByTestId("shell-main")).toContainText("Кого благодарить?");
  await noEnglish(giver, "/give");
  await giver.getByTestId("give-words").fill("У меня есть палатка на двоих, могу привезти в пятницу.");
  await giver.getByRole("radio", { name: "Меня", exact: true }).click();
  await pickDevAccount(giver, 4);
  await expect(giver.getByTestId("give-swipe")).toContainText("Отправить ответ");
  await giver.getByTestId("give-swipe").click({ delay: HOLD_PRESS_MS });
  // The calm view says it plainly; how many relays took it is the lens's (data-value keeps the count).
  await expect(giver.getByTestId("give-delivered")).toHaveText("Доставлено", { timeout: 30_000 });
  await expect(giver.getByTestId("give-delivered")).toHaveAttribute("data-value", "1/1");
  await noEnglish(giver, "/give, delivered");
  const given = (await giver.getByTestId("give-copy").getAttribute("data-value"))!;

  // 5. Thank.
  await raiser.goto("/thank");
  await raiser.getByTestId("thank-input").fill(given);
  await raiser.getByTestId("thank-open").click();
  await expect(raiser.getByTestId("thank-predicted")).toBeVisible({ timeout: 30_000 });
  if (!(await raiser.getByTestId("shell-person-open").isVisible())) await pickDevAccount(raiser, 1);
  await expect(raiser.getByTestId("shell-person-open")).toHaveAttribute("data-value", account(1).address);
  await expect(raiser.getByTestId("thank-swipe")).toContainText("Выплатить");
  await expect(raiser.getByTestId("thank-swipe")).toBeEnabled({ timeout: 20_000 });
  await noEnglish(raiser, "/thank");
  await raiser.getByTestId("thank-swipe").click({ delay: HOLD_PRESS_MS });
  await expect(raiser.getByTestId("thank-done")).toContainText("Спасибо сказано. Вот все выплаты.", { timeout: 45_000 });
  await noEnglish(raiser, "/thank, thanked");
  expect((await hands(chain, stand.core, handId)).closedAt).toBeGreaterThan(0);

  for (const page of [raiser, shaker, giver]) await page.context().close();
});
