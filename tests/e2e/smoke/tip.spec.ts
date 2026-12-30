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
import { readFileSync } from "node:fs";

import { expect, test, type Page } from "@playwright/test";
import { createWalletClient, erc20Abi, http, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";

import { account, pickDevAccount } from "../lib/accounts";
import { devicePut, handKey } from "../lib/feat-my/store";
import { injectBatchWallet, logInFrom } from "../lib/feat-raise/batch-wallet";
import { craft, shakenAndGiven } from "../lib/feat-thank/fixtures";
import { balanceOf, hands, rpc, type Rpc } from "../lib/rpc";
import { readStand, tokenOf, type StandInfo } from "../lib/stand";
import { HOLD_PRESS_MS, hold } from "../lib/ways";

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

/** AHandTip's address on this stand. */
function tipAddress(): Address {
  return (JSON.parse(readFileSync((stand as StandInfo & { deploymentFile: string }).deploymentFile, "utf8")) as { tip: Address }).tip;
}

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
  await page.getByTestId("thank-tip-swipe").click({ delay: HOLD_PRESS_MS });
  // Said where the action stood: the person who pressed it reads it without moving the page.
  await expect(page.getByTestId("thank-tip-done")).toBeInViewport({ ratio: 1, timeout: 45_000 });
  if (process.env.TIP_SHOT) await page.screenshot({ path: process.env.TIP_SHOT });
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

test("in Russian: the screen speaks of a tip in plain words, and with TIP_SHOTS_DIR set it is kept there", async ({ page }) => {
  await page.goto("/tip");
  await page.getByTestId("shell-lang").click();
  await page.getByTestId("shell-lang-ru").click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Что вам прислали");
  await page.getByTestId("thank-input").fill(made.given.address);
  await page.getByTestId("thank-open").click();
  await pickDevAccount(page, 3);
  await page.getByTestId("thank-tip-amount").locator("input").fill("3");
  await expect(page.getByTestId("thank-predicted")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("thank-tip-swipe")).toContainText("Отправить $3 чаевых");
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
  // $1 of the $10 tip, by the 10% the shaker kept.
  await expect(page.getByTestId("my-tipped")).toHaveAttribute("data-value", String(1n * USD), { timeout: 20_000 });
  await expect(page.getByTestId("my-tipped")).toContainText("$1");
  await page.goto("/my/given");
  // The rest of the $10, $9, to the helper.
  await expect(page.getByTestId("my-tipped")).toHaveAttribute("data-value", String(9n * USD), { timeout: 20_000 });
  // An answer passed on by hand has no conversation: its page says the tip in a line of its own.
  await page.getByTestId("my-given-item").getByRole("link").click();
  await expect(page.locator('[data-testid="my-given-page"] [data-event="tip"]')).toContainText("Tip for your answer: $9", { timeout: 20_000 });
  if (process.env.TIP_SHOTS_DIR) await page.screenshot({ path: `${process.env.TIP_SHOTS_DIR}/tip-by-hand.png` });
});

test("the helper sees each tip in the conversation, with its amount and time, and the sum named in the list; another answer from the same account shows none", async ({ page, browser }) => {
  test.setTimeout(150_000);
  // The helper made a link that keeps 5% for the very account that answers, as whoever opens their own link does:
  // a tip then reaches it in two parts, its share as the one who passed it on and the rest as the helper.
  const raised = craft<{ address: string }>("raise", "--reward", "20", "--title", "A camera to borrow for a school play");
  const passed = craft<{ address: string }>("shake", raised.address, "--margin", "500", "--payee-account", "4");
  const answered = async (words: string): Promise<string> => {
    await page.goto(passed.address);
    await page.getByTestId("hand-give").click();
    await page.getByTestId("give-words").fill(words);
    await page.getByRole("radio", { name: "Me", exact: true }).click();
    await pickDevAccount(page, 4);
    await page.getByTestId("give-swipe").click({ delay: HOLD_PRESS_MS });
    await expect(page.getByTestId("give-delivered")).toHaveAttribute("data-value", "1/1", { timeout: 20_000 });
    return (await page.getByTestId("give-copy").getAttribute("data-value"))!;
  };
  const link = await answered("I have one, and a tripod for it.");
  await answered("My sister has another one.");

  // Two tips for the first answer, one after the other, by somebody else.
  const context = await browser.newContext({ baseURL: stand.site! });
  const tipper = await context.newPage();
  const before = await balanceOf(chain, usd, account(4).address);
  for (const amount of ["10", "30"]) {
    await tipper.goto("/tip");
    await tipper.getByTestId("thank-input").fill(link);
    await tipper.getByTestId("thank-open").click();
    await pickDevAccount(tipper, 3);
    await tipper.getByTestId("thank-tip-amount").locator("input").fill(amount);
    await tipAndWait(tipper);
  }
  await context.close();
  expect(await balanceOf(chain, usd, account(4).address)).toBe(before + 40n * USD);

  // The list: one row holds the whole sum, in words, and the other answer holds nothing.
  await page.goto("/my/given");
  const row = page.locator(`[data-testid="my-given-item"][data-value="${link}"]`);
  await expect(row.getByTestId("my-tipped")).toHaveAttribute("data-value", String(40n * USD), { timeout: 20_000 });
  await expect(row.getByTestId("my-tipped")).toContainText("Tips: $40");
  await expect(page.getByTestId("my-given-item")).toHaveCount(2);
  await expect(page.getByTestId("my-tipped")).toHaveCount(1);

  // The conversation: a line for each, after the answer, in the order they came, and still there after a reload.
  await row.getByRole("link").click();
  const thread = page.getByTestId("my-given-thread");
  for (const again of [false, true]) {
    if (again) await page.reload();
    const tips = thread.locator('[data-event="tip"]');
    await expect(tips).toHaveCount(2, { timeout: 20_000 });
    await expect(tips.first()).toContainText("Tip for your answer: $10");
    await expect(tips.last()).toContainText("Tip for your answer: $30");
    await expect(tips.first().getByRole("button")).toHaveText(/\d{1,2}:\d{2}/);
    await expect(thread.locator("li").first()).toContainText("I have one, and a tripod for it.");
  }
  if (process.env.TIP_SHOTS_DIR) await page.screenshot({ path: `${process.env.TIP_SHOTS_DIR}/tip-thread.png`, fullPage: true });
});

test("a wallet that takes the permission and the tip as one batch: the tip is said to be done, and nothing is offered a second time", async ({ browser }) => {
  const context = await browser.newContext({ baseURL: stand.site! });
  const wallet = await injectBatchWallet(context, stand.rpc, account(2).privateKey);
  const page = await context.newPage();
  // No permission is left from before, so the tip is two calls and goes as one batch.
  const payer = createWalletClient({ account: privateKeyToAccount(account(2).privateKey), chain: foundry, transport: http(stand.rpc) });
  await chain.client.waitForTransactionReceipt({ hash: await payer.writeContract({ address: usd, abi: erc20Abi, functionName: "approve", args: [tipAddress(), 0n] }) });
  const before = await balanceOf(chain, usd, made.given.payee);

  await page.goto("/tip");
  await page.getByTestId("thank-input").fill(made.given.address);
  await page.getByTestId("thank-open").click();
  await logInFrom(page, page.getByTestId("thank-tip-swipe"));
  await page.getByTestId("thank-tip-amount").locator("input").fill("10");
  await expect(page.getByTestId("thank-cost")).toContainText(/costs about/, { timeout: 20_000 });
  wallet.report("landed");
  await page.getByTestId("thank-tip-swipe").click({ delay: HOLD_PRESS_MS });

  await expect.poll(() => wallet.batches().length, { timeout: 20_000 }).toBe(1);
  expect(wallet.batches()[0]!.hashes).toHaveLength(2);
  await expect(page.getByTestId("thank-tip-done").or(page.getByTestId("thank-error"))).toBeVisible({ timeout: 45_000 });
  await expect(page.getByTestId("thank-error")).toHaveCount(0);
  await expect(page.getByTestId("thank-tip-done")).toBeVisible();
  await expect(page.getByTestId("thank-tip-swipe")).toHaveCount(0);
  expect(await balanceOf(chain, usd, made.given.payee)).toBe(before + 9n * USD);
  await context.close();
});

test("a Hand in a token the build does not list: every amount is in its units, with no dollar sign but the cost's", async ({ page }) => {
  const token = tokenOf(stand, "blacklist").address;
  const other = shakenAndGiven({ token: "blacklist", reward: "20", marginBps: 1_000, payeeAccount: 2, title: "A choir that needs one more alto" });
  // The same build, its list without this token: anyone can raise a Hand in a token of their own.
  await page.route("**/*.js", async (route) => {
    const answer = await route.fetch();
    await route.fulfill({ response: answer, body: (await answer.text()).replaceAll(token, `0x${"0".repeat(36)}dEaD`) });
  });
  await page.goto("/tip");
  await page.getByTestId("thank-input").fill(other.given.address);
  await page.getByTestId("thank-open").click();
  await pickDevAccount(page, 3);
  const amount = page.getByTestId("thank-tip-amount");
  await expect(amount).toContainText("units");
  await amount.locator("input").fill("10");
  await expect(page.getByTestId("thank-tip-swipe")).toContainText("10 units");
  await expect(page.getByTestId("thank-predicted")).toContainText("9.00 units");
  await expect(page.getByTestId("thank-cost")).toContainText(/costs about/, { timeout: 20_000 });
  if (process.env.TIP_SHOTS_DIR) await page.screenshot({ path: `${process.env.TIP_SHOTS_DIR}/tip-units.png`, fullPage: true });
  const shown = async () => (await page.locator('[data-screen="thank"]').innerText()).replace(await page.getByTestId("thank-cost").innerText().catch(() => ""), "");
  expect(await shown()).not.toContain("$");
  await page.getByTestId("thank-tip-swipe").click({ delay: HOLD_PRESS_MS });
  await expect(page.getByTestId("thank-tip-done")).toContainText("10 units", { timeout: 45_000 });
});

test("a tipper who stands on the route pays and allows only what leaves: their own share is asked of nobody", async ({ page }) => {
  // Account 2 kept 10% of this route: a tip of $10 takes $9 from it, so $9 is enough to hold and to allow.
  const tipper = account(2);
  const wallet = createWalletClient({ account: privateKeyToAccount(tipper.privateKey), chain: foundry, transport: http(stand.rpc) });
  const back = createWalletClient({ account: privateKeyToAccount(account(3).privateKey), chain: foundry, transport: http(stand.rpc) });
  const landed = async (hash: Promise<Hex>) => expect((await chain.client.waitForTransactionReceipt({ hash: await hash })).status).toBe("success");
  const aside = (await balanceOf(chain, usd, tipper.address)) - 9n * USD;
  await landed(wallet.writeContract({ address: usd, abi: erc20Abi, functionName: "approve", args: [tipAddress(), 0n] }));
  await landed(wallet.writeContract({ address: usd, abi: erc20Abi, functionName: "transfer", args: [account(3).address, aside] }));
  try {
    const before = await balanceOf(chain, usd, made.given.payee);
    await page.goto("/tip");
    await page.getByTestId("thank-input").fill(made.given.address);
    await page.getByTestId("thank-open").click();
    await pickDevAccount(page, 2);
    const amount = page.getByTestId("thank-tip-amount");
    await expect(amount).toContainText("You have $9");
    // More than leaves is held: refused as before.
    await amount.locator("input").fill("10.01");
    await expect(page.getByText("You don't have that much.")).toBeVisible();
    await expect(page.getByTestId("thank-tip-swipe")).toBeDisabled();
    await amount.locator("input").fill("10");
    await tipAndWait(page);
    expect(await balanceOf(chain, usd, tipper.address)).toBe(0n);
    expect(await balanceOf(chain, usd, made.given.payee)).toBe(before + 9n * USD);
    expect(await chain.client.readContract({ address: usd, abi: erc20Abi, functionName: "allowance", args: [tipper.address, tipAddress()] })).toBe(0n);
  } finally {
    await landed(back.writeContract({ address: usd, abi: erc20Abi, functionName: "transfer", args: [tipper.address, aside] }));
  }
});

test("a share that stays by rounding alone is not asked for: of 3 units along two halves 2 leave, and 2 held are enough", async ({ page }) => {
  // The two shakers keep half each, so the helper's claim is 0: of 3 units each shaker gets 1 and
  // the third, the dust, is the helper's. The helper tips its own answer, so that unit stays.
  const raised = craft<{ address: string }>("raise", "--reward", "20", "--min-claim", "0", "--title", "A violin to borrow for one evening");
  const first = craft<{ address: string }>("shake", raised.address, "--margin", "5000", "--payee-account", "2");
  const second = craft<{ address: string }>("shake", first.address, "--margin", "5000", "--payee-account", "4");
  const given = craft<{ address: string }>("give", second.address, "--giver", "5");
  const tipper = account(5);
  const wallet = createWalletClient({ account: privateKeyToAccount(tipper.privateKey), chain: foundry, transport: http(stand.rpc) });
  const back = createWalletClient({ account: privateKeyToAccount(account(3).privateKey), chain: foundry, transport: http(stand.rpc) });
  const landed = async (hash: Promise<Hex>) => expect((await chain.client.waitForTransactionReceipt({ hash: await hash })).status).toBe("success");
  const aside = (await balanceOf(chain, usd, tipper.address)) - 2n;
  await landed(wallet.writeContract({ address: usd, abi: erc20Abi, functionName: "transfer", args: [account(3).address, aside] }));
  try {
    await page.goto("/tip");
    await page.getByTestId("thank-input").fill(given.address);
    await page.getByTestId("thank-open").click();
    await pickDevAccount(page, 5);
    const amount = page.getByTestId("thank-tip-amount");
    await expect(amount).toContainText("You have $0.000002");
    await amount.locator("input").fill("0.000003");
    await expect(page.getByTestId("thank-tip-swipe")).toContainText("0.000003");
    await expect(amount.getByRole("alert")).toHaveCount(0);
    expect((await predicted(page)).map((row) => row.amount)).toEqual([1n, 1n, 0n]);
    await tipAndWait(page);
    expect(await balanceOf(chain, usd, tipper.address)).toBe(0n);
  } finally {
    await landed(back.writeContract({ address: usd, abi: erc20Abi, functionName: "transfer", args: [tipper.address, aside] }));
  }
});

test("a route whose pass names the token's own address is not tipped: one plain line says so, and the tip cannot be sent", async ({ page }) => {
  // USDC refuses every transfer to itself, and Tip moves each share straight from the tipper, so such a tip only fails.
  const raised = craft<{ address: string }>("raise", "--token", "usd", "--reward", "20", "--title", "A bike mechanic in Hanoi who still keeps parts from the 1990s");
  const passed = craft<{ address: string }>("shake", raised.address, "--margin", "1000", "--payee", usd);
  const given = craft<{ address: string }>("give", passed.address, "--giver", "4");
  await page.goto("/tip");
  await page.getByTestId("thank-input").fill(given.address);
  await page.getByTestId("thank-open").click();
  await pickDevAccount(page, 3);
  await page.getByTestId("thank-tip-amount").locator("input").fill("5", { timeout: 20_000 });
  const line = page.getByTestId("thank-payee-refused");
  await expect(line).toHaveAttribute("data-problem", "token", { timeout: 20_000 });
  await expect(line).toContainText("One share on this route lands at the token's own address, so this answer can't be tipped.");
  expect((await line.getAttribute("data-value"))!.toLowerCase()).toBe(usd.toLowerCase());
  await expect(page.getByTestId("thank-tip-swipe")).toBeDisabled();
});

/** The raiser, account 1, thanks the answer on /thank. */
async function thankAsRaiser(page: Page, link: string): Promise<void> {
  await page.goto("/thank");
  await page.getByTestId("thank-input").fill(link);
  await page.getByTestId("thank-open").click();
  await expect(page.getByTestId("thank-predicted")).toBeVisible({ timeout: 30_000 });
  await pickDevAccount(page, 1);
  const swipe = page.getByTestId("thank-swipe");
  await expect(swipe).toBeEnabled({ timeout: 30_000 });
  // As in fund.spec: a page still filling in can move the button from under the press, and then nothing was sent.
  await expect(async () => {
    if ((await page.getByTestId("thank-done").count()) > 0 || !(await swipe.isEnabled())) return;
    await hold(swipe);
    await expect(page.getByTestId("thank-done").or(swipe.and(page.locator(":disabled")))).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  await expect(page.getByTestId("thank-done")).toBeVisible({ timeout: 45_000 });
}

/** The helper's own answer as their device keeps one passed on by hand, opened on its page. */
async function helperPage(page: Page, handId: bigint, link: string): Promise<void> {
  await page.goto("/my/given");
  const id = crypto.randomUUID();
  await devicePut(page, [{ store: "given", value: { id, hand: { chainId: stand.chainId, core: stand.core, handId: handId.toString() }, giveLink: link, answerSalt: `0x${"11".repeat(32)}`, at: Math.floor(Date.now() / 1000) } }]);
  await page.goto(`/my/given/${id}`);
  await expect(page.getByTestId("my-given-thanked")).toBeVisible({ timeout: 30_000 });
}

test("after the thanks the helper tips those who passed it on: a row only where a pass kept a share, and the helper's own share stays", async ({ page }) => {
  const kept = shakenAndGiven({ reward: "5", marginBps: 1_000, payeeAccount: 2, title: "A sign language teacher for a parents' evening" });
  await thankAsRaiser(page, kept.given.address);
  await helperPage(page, kept.handId, kept.given.address);
  const row = page.getByTestId("my-given-tip");
  await expect(row).toHaveText("Tip those who passed it on", { timeout: 20_000 });
  await row.click();
  await expect(page).toHaveURL(/\/tip$/);
  // The helper, account 4, is the Give's payee: of a $10 tip the pass's 10% leaves, the rest stays.
  await pickDevAccount(page, 4);
  await page.getByTestId("thank-tip-amount").locator("input").fill("10");
  await expect(page.getByTestId("thank-predicted")).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => predicted(page)).toEqual([
    { kind: "passed", amount: 1n * USD },
    { kind: "helped", amount: 0n },
  ]);
  await expect(page.locator('[data-testid="thank-predicted-row"][data-kind="helped"]')).toHaveAttribute("data-stays", "true");

  // A pass that kept nothing: the tip would move nothing, and there is no row.
  const none = shakenAndGiven({ reward: "5", marginBps: 0, title: "A chess coach for a village school" });
  await thankAsRaiser(page, none.given.address);
  await helperPage(page, none.handId, none.given.address);
  await expect(page.getByTestId("my-given-tip")).toHaveCount(0);
});
