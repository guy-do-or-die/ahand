/**
 * /tip in a real browser against the stand's chain: anyone tips an answer and its route from their
 * own money through AHandTip, and every amount the screen shows is what the chain moved.
 *
 *   STAND_SLOT=0 bunx playwright test tests/e2e/smoke/tip.spec.ts
 *
 * Fixtures made with the craft tool (tests/e2e/lib/feat-thank/fixtures.ts): a Hand raised by dev
 * account 1 with a $20 reward, passed once by a shaker who keeps 10% for account 2, and answered by
 * account 4. Account 3 tips: it raised nothing and stands nowhere on the route.
 */
import { expect, test, type Page } from "@playwright/test";
import type { Address } from "viem";

import { account, pickDevAccount } from "../lib/accounts";
import { devicePut, handKey } from "../lib/feat-my/store";
import { shakenAndGiven } from "../lib/feat-thank/fixtures";
import { balanceOf, hands, rpc, type Rpc } from "../lib/rpc";
import { readStand, tokenOf, type StandInfo } from "../lib/stand";

test.describe.configure({ mode: "serial" });

const USD = 1_000_000n;
let stand: StandInfo;
let chain: Rpc;
let usd: Address;
let made: ReturnType<typeof shakenAndGiven>;

test.beforeAll(() => {
  stand = readStand();
  chain = rpc(stand.rpc);
  usd = tokenOf(stand, "usd").address;
  made = shakenAndGiven({ reward: "20", marginBps: 1_000, payeeAccount: 2, title: "An Armenian translator for a weekend" });
});

/** Opens the answer on /tip as account 3 and types the amount. */
async function tipScreen(page: Page, amount: string): Promise<void> {
  await page.goto("/tip");
  await page.getByTestId("thank-input").fill(made.given.address);
  await page.getByTestId("thank-open").click();
  await pickDevAccount(page, 3);
  await expect(page.getByTestId("shell-person-open")).toHaveAttribute("data-value", account(3).address);
  await page.getByTestId("thank-tip-amount").locator("input").fill(amount);
  await expect(page.getByTestId("thank-predicted")).toBeVisible({ timeout: 20_000 });
}

async function predicted(page: Page) {
  return page.getByTestId("thank-predicted-row").evaluateAll((rows) => rows.map((row) => ({ kind: row.getAttribute("data-kind"), amount: BigInt(row.getAttribute("data-amount")!) })));
}

async function tipAndWait(page: Page): Promise<void> {
  await expect(page.getByTestId("thank-cost")).toContainText(/costs about/, { timeout: 20_000 });
  await page.getByTestId("thank-tip-swipe").click();
  await expect(page.getByTestId("thank-tip-done")).toBeVisible({ timeout: 45_000 });
}

test("anyone tips an answer and its route: split as a thank splits the reward, from the tipper's own money, and the Hand is untouched", async ({ page }) => {
  const shaker = account(2).address;
  const payee = made.given.payee;
  const before = { shaker: await balanceOf(chain, usd, shaker), payee: await balanceOf(chain, usd, payee), tipper: await balanceOf(chain, usd, account(3).address) };

  await tipScreen(page, "10");
  expect(await predicted(page)).toEqual([
    { kind: "passed", amount: 1n * USD },
    { kind: "helped", amount: 9n * USD },
  ]);
  // The route of an answer nobody thanked goes on the chain with the tip: the screen says so.
  await expect(page.getByText("This answer's route will be seen on the network.")).toBeVisible();
  // The tipper is not the raiser: the card speaks of a Hand someone raised, not of "your" Hand.
  await expect(page.getByText("You raised a hand")).toHaveCount(0);
  // Nor is a share of the reward offered to the tipper: the card is the Hand, not an invitation to help.
  await expect(page.getByText("It reached you")).toHaveCount(0);
  await tipAndWait(page);

  expect(await balanceOf(chain, usd, shaker)).toBe(before.shaker + 1n * USD);
  expect(await balanceOf(chain, usd, payee)).toBe(before.payee + 9n * USD);
  expect(await balanceOf(chain, usd, account(3).address)).toBe(before.tipper - 10n * USD);
  const hand = await hands(chain, stand.core, made.handId);
  expect(hand.reward).toBe(20n * USD);
  expect(hand.closedAt).toBe(0);
});

test("only those who passed it on: the shaker gets the whole tip by the margin it kept, the helper nothing", async ({ page }) => {
  const shaker = account(2).address;
  const payee = made.given.payee;
  const before = { shaker: await balanceOf(chain, usd, shaker), payee: await balanceOf(chain, usd, payee) };

  await tipScreen(page, "3");
  await page.getByRole("radio", { name: "Only those who passed it on" }).click();
  await expect(page.getByText("Split by the shares they kept. The helper gets nothing.")).toBeVisible();
  expect(await predicted(page)).toEqual([{ kind: "passed", amount: 3n * USD }]);
  await tipAndWait(page);

  expect(await balanceOf(chain, usd, shaker)).toBe(before.shaker + 3n * USD);
  expect(await balanceOf(chain, usd, payee)).toBe(before.payee);
});

test("in Russian: the screen speaks of a tip in plain words, and with TIP_SHOTS_DIR set it is kept there", async ({ page }) => {
  await page.goto("/tip");
  await page.getByTestId("shell-lang").click();
  await page.getByTestId("shell-lang-ru").click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Дать чаевые");
  await page.getByTestId("thank-input").fill(made.given.address);
  await page.getByTestId("thank-open").click();
  await pickDevAccount(page, 3);
  await page.getByTestId("thank-tip-amount").locator("input").fill("3");
  await expect(page.getByTestId("thank-predicted")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("thank-tip-swipe")).toContainText("Дать $3 чаевых");
  await expect(page.getByText("Путь этого ответа станет виден в сети.")).toBeVisible();
  await expect(page.getByTestId("thank-cost")).toBeVisible({ timeout: 20_000 });
  const shots = process.env.TIP_SHOTS_DIR;
  if (shots) await page.screenshot({ path: `${shots}/tip-ru.png`, fullPage: true });
});

test("the tips a place got stand on its row: the shaker's in Shaken, the helper's in Given, each the sum the chain moved to it", async ({ page }) => {
  const hand = { chainId: stand.chainId, core: stand.core, handId: made.handId.toString() };
  await page.goto("/my/shaken");
  await devicePut(page, [
    { store: "shaken", value: { id: `tip-${hand.handId}`, hand: handKey(hand.chainId, hand.core, hand.handId), ...hand, position: 0, payee: account(2).address } },
    { store: "given", value: { id: "7b0e1c52-6a3d-4f1e-9c2b-0d5e8a4f3c21", hand, giveLink: made.given.address, answerSalt: `0x${"11".repeat(32)}`, at: Math.floor(Date.now() / 1000) } },
  ]);
  await page.reload();
  // $1 with the answer, then $3 to the route alone.
  await expect(page.getByTestId("my-tipped")).toHaveAttribute("data-value", String(4n * USD), { timeout: 20_000 });
  await expect(page.getByTestId("my-tipped")).toContainText("$4");
  await page.goto("/my/given");
  // $9 with the answer; the route-alone tip paid the helper nothing.
  await expect(page.getByTestId("my-tipped")).toHaveAttribute("data-value", String(9n * USD), { timeout: 20_000 });
});
