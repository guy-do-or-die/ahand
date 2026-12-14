/**
 * Money to a fund after a thank (AHandSignals `donate`, apps/web/src/screens/thank/Donate.tsx), in a
 * real browser against the stand's chain, whose Signals lists one fund ("Test Guild").
 *
 *   STAND_SLOT=0 bunx playwright test tests/e2e/smoke/fund.spec.ts
 *
 * - the whole life on two devices: a hand raised with words, answered, thanked; the row under the
 *   receipt is shut and asks nothing; opened, it sends $2 in three steps; the raiser's sheet shows
 *   🙏 and 👍, the helper's 🙌 and 👍; the helper gives from its own answer's page; the raiser's page
 *   of the hand says what went;
 * - the same three steps as one batch, from a wallet that takes one;
 * - one by one with a "no" at the second: the first stands and only what is left is asked;
 * - an answer lost after the money went, and a reload while it is on its way: found, never sent twice;
 * - a hand whose thank somebody else recorded: no mark is promised twice and no step is asked twice;
 * - too little money, less than Signals takes, another account, a hand in another token;
 * - more than one fund: chosen by name, or by a short address when the configuration has no name;
 *   the chosen one taken off the list, before the press and between the steps: no other takes its place;
 * - the row shut and opened again: the field and the button name one sum, and that sum leaves;
 * - an answer confirmed by a one-time key: its helper is asked nothing, its raiser reads whose the marks are;
 * - a small phone: what was sent, and the row just opened, are in the window;
 * - a person with less money than is usually offered, or with none;
 * - the Hands that take no 👎: in another token, and with no reward.
 *
 * With FUND_SHOTS_DIR set, the moments are kept there at phone size, in both languages and themes.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { expect, test, type Browser, type BrowserContext, type Page, type Route } from "@playwright/test";
import { createWalletClient, erc20Abi, getAddress, http, type Abi, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";

import { account, pickDevAccount } from "../lib/accounts";
import { devicePut, handKey } from "../lib/feat-my/store";
import { BATCH_WALLET_NAME, injectBatchWallet, type BatchWallet } from "../lib/feat-raise/batch-wallet";
import { craft, shakenAndGiven } from "../lib/feat-thank/fixtures";
import { lensOn } from "../lib/lens";
import { abiOf, balanceOf, pauseBlocks, resumeBlocks, rpc, type Rpc } from "../lib/rpc";
import { readStand, runProgram, standFile, standSlot, tokenOf, type StandInfo } from "../lib/stand";
import { HOLD_PRESS_MS } from "../lib/ways";

test.describe.configure({ mode: "serial" });
test.setTimeout(150_000);

const USD = 1_000_000n;
const RAISER = account(1);
const HELPER = account(4);
/** The stand's fund (infra/stand/stand.ts STAND_FUND). */
const FUND = account(8).address;
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 };
const shots = process.env.FUND_SHOTS_DIR;

let stand: StandInfo;
let chain: Rpc;
let usd: Address;
let signals: Address;
let abi: Abi;
/** The fund's name as the stand's configuration gives it. */
let NAME: string;
/** The same in a sentence. */
let THE: string;

test.beforeAll(() => {
  stand = readStand();
  chain = rpc(stand.rpc);
  usd = tokenOf(stand, "usd").address;
  const config = JSON.parse(readFileSync(join(dirname(standFile()), "config.json"), "utf8")) as { signals: { address: string }; funds: { address: string; name: string }[] };
  signals = getAddress(config.signals.address);
  NAME = config.funds.find((fund) => getAddress(fund.address) === FUND)!.name;
  THE = `the ${NAME} fund`;
  abi = abiOf("AHandSignals");
});

test.afterAll(async () => {
  await resumeBlocks(chain);
});

const read = <T>(functionName: string, args: unknown[]) => chain.client.readContract({ address: signals, abi, functionName, args }) as Promise<T>;
/** 🙏, 🙌, 👍, 👎, in the order the person's sheet shows them. */
const marks = (who: Address) => read<bigint[]>("balanceOfBatch", [[who, who, who, who], [4n, 3n, 5n, 6n]]);
const givenBy = async (side: "donations" | "giverDonations", handId: bigint) => (await read<readonly [bigint, bigint]>(side, [handId]))[1];
const held = (who: Address) => balanceOf(chain, usd, who);

/** By how many 👍 an account grows when `half` more is counted to it, by what it counted so far: the root of its whole dollars. */
async function grows(who: Address, half: bigint): Promise<bigint> {
  const root = (sum: bigint) => BigInt(Math.floor(Math.sqrt(Number(sum / USD))));
  const counted = await read<bigint>("counted", [who]);
  return root(counted + half) - root(counted);
}
/** What the row says of an amount that adds no 👍: what is counted with it, and at what sum the next one comes. */
async function stays(who: Address, half: bigint): Promise<string> {
  const counted = (await read<bigint>("counted", [who])) + half;
  const up = BigInt(Math.floor(Math.sqrt(Number(counted / USD))));
  const dollars = (sum: bigint) => `$${Number(sum) / 1e6}`;
  return ` With this, ${dollars(counted)} is counted for you. Your 👍 stays ${up} until that reaches ${dollars((up + 1n) ** 2n * USD)}.`;
}
const line = (...parts: [string, bigint][]) => parts.filter(([, n]) => n > 0n).map(([mark, n]) => `${mark} +${n}`).join(", ");

async function sendAs(index: number, request: { address: Address; abi: Abi | typeof erc20Abi; functionName: string; args: unknown[] }): Promise<void> {
  const wallet = createWalletClient({ account: privateKeyToAccount(account(index).privateKey), chain: foundry, transport: http(stand.rpc) });
  const receipt = await chain.client.waitForTransactionReceipt({ hash: await wallet.writeContract(request as never) });
  expect(receipt.status).toBe("success");
}

/** Signals may move nothing of this account's, whatever an earlier test left. */
const noAllowance = (index: number) => sendAs(index, { address: usd, abi: erc20Abi, functionName: "approve", args: [signals, 0n] });

const row = (page: Page) => page.getByTestId("thank-fund-row");
const send = (page: Page) => page.getByTestId("thank-fund-send");
const said = (page: Page) => page.getByTestId("thank-fund-marks");
const amount = (page: Page) => page.getByTestId("thank-fund-amount").locator("input");

async function speak(page: Page, lang: "en" | "ru"): Promise<void> {
  await page.getByTestId("shell-lang").click();
  await page.getByTestId(`shell-lang-${lang}`).click();
  await expect(page.getByTestId("shell-lang")).toHaveAttribute("data-value", lang);
}

/** The page at phone size in both languages and both themes, around `at` when it is named. */
async function keep(page: Page, name: string, at?: string): Promise<void> {
  if (!shots) return;
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    for (const lang of ["en", "ru"] as const) {
      await speak(page, lang);
      if (at) await page.getByTestId(at).first().evaluate((node) => node.scrollIntoView({ block: "center" }));
      await page.waitForTimeout(400);
      await page.screenshot({ path: join(shots, `${name}-${theme}-${lang}.png`) });
    }
  }
  await page.emulateMedia({ colorScheme: "light" });
  await speak(page, "en");
}

/** The viewer's own sheet: the four counts as the chain has them. */
async function sheetShows(page: Page, who: Address): Promise<void> {
  await page.getByTestId("shell-person-open").click();
  await expect(page.getByTestId("shell-person-signals")).toHaveAttribute("data-value", (await marks(who)).join(","), { timeout: 20_000 });
}
async function shutSheet(page: Page): Promise<void> {
  await page.locator("dialog[open] .ah-sheet__close").click();
  await expect(page.getByTestId("shell-person")).toBeHidden();
}

/** An answer opened on /thank and thanked by account 1, with the dev wallet or the injected one. */
async function thanks(page: Page, link: string, injectedWallet = false): Promise<void> {
  await page.goto("/thank");
  await page.getByTestId("thank-input").fill(link);
  await page.getByTestId("thank-open").click();
  await expect(page.getByTestId("thank-predicted")).toBeVisible({ timeout: 30_000 });
  if (injectedWallet) {
    await page.getByTestId("thank-swipe").click();
    await page.getByTestId("kit-connect-option").filter({ hasText: BATCH_WALLET_NAME }).click();
  } else await pickDevAccount(page, 1);
  await expect(page.getByTestId("thank-swipe")).toBeEnabled({ timeout: 30_000 });
  await page.getByTestId("thank-swipe").click({ delay: HOLD_PRESS_MS });
  await expect(page.getByTestId("thank-done")).toBeVisible({ timeout: 45_000 });
}

/** An answer of account 4 to a hand of account 1, thanked. */
async function thanked(page: Page, options: { reward?: string; token?: "usd" | "blacklist"; wallet?: boolean } = {}): Promise<{ handId: bigint; link: string }> {
  const made = shakenAndGiven({ reward: options.reward ?? "5", ...(options.token ? { token: options.token } : {}) });
  await thanks(page, made.given.address, options.wallet);
  return { handId: made.handId, link: made.given.address };
}

async function injected(browser: Browser, options: { oneByOne?: boolean } = {}): Promise<{ context: BrowserContext; page: Page; wallet: BatchWallet }> {
  const context = await browser.newContext(PHONE);
  const wallet = await injectBatchWallet(context, stand.rpc, RAISER.privateKey, options);
  wallet.report("landed");
  return { context, page: await context.newPage(), wallet };
}

/** Opens the row and waits until everything it says before the press stands: the marks, the cost, the button. */
async function opens(page: Page, marksSaid: string): Promise<void> {
  await expect(row(page)).toHaveAttribute("aria-expanded", "false", { timeout: 20_000 });
  await row(page).click();
  await expect(said(page)).toHaveAttribute("data-value", marksSaid, { timeout: 20_000 });
  await expect(page.getByTestId("thank-fund-cost")).toContainText(/network fee about|costs about|\$/, { timeout: 20_000 });
  await expect(send(page)).toBeEnabled();
}

test("thanked, then $2 to the fund: nothing opens by itself, three steps one by one, and both sheets show their marks", async ({ browser, baseURL }) => {
  const raised = JSON.parse(runProgram("tests/e2e/lib/feat-my/raise.ts", ["--reward", "5", "--title", "Who can lend a three-metre ladder this weekend?", "--content", "For one afternoon, I carry it both ways.", "--slot", String(standSlot())]).stdout) as {
    handId: string; chainId: number; core: string; raiser: string; book: string; n: number; mode: string; title: string; content: string; salt?: string; address: string;
  };
  const handId = BigInt(raised.handId);
  const raiserDevice = await browser.newContext(PHONE);
  const helperDevice = await browser.newContext(PHONE);
  const raiser = await raiserDevice.newPage();
  const helper = await helperDevice.newPage();
  await noAllowance(1);
  await noAllowance(4);

  // The helper answers as its own account.
  await helper.goto(raised.address.replace(/^https?:\/\/[^/]+/, baseURL!), { waitUntil: "networkidle" });
  await helper.getByTestId("hand-give").click();
  await helper.getByTestId("give-words").fill("I have one, take it on Saturday.");
  await helper.getByRole("radio", { name: "Me", exact: true }).click();
  await pickDevAccount(helper, 4);
  await helper.getByTestId("give-swipe").click({ delay: HOLD_PRESS_MS });
  await expect(helper.getByTestId("give-delivered")).toHaveAttribute("data-value", "1/1", { timeout: 20_000 });

  // The raiser finds the answer on its own page of the hand and thanks.
  await raiser.goto("/my/raised");
  await devicePut(raiser, [
    { store: "books", value: { raiser: raised.raiser.toLowerCase(), book: raised.book, next: raised.n + 1, repeats: true } },
    { store: "hands", value: { intent: `fund-${raised.handId}`, raiser: raised.raiser.toLowerCase(), chainId: raised.chainId, core: raised.core, book: raised.book, n: raised.n, mode: raised.mode, title: raised.title, content: raised.content, ...(raised.salt ? { salt: raised.salt } : {}), hand: handKey(raised.chainId, raised.core, raised.handId), handId: raised.handId, status: "up" } },
  ]);
  await raiser.goto(`/my/raised/${raised.handId}`);
  await pickDevAccount(raiser, 1);
  await expect(raiser.getByTestId("my-answer-thank")).toBeVisible({ timeout: 30_000 });
  // An open hand has no thank to give from.
  await expect(row(raiser)).toHaveCount(0);
  await raiser.getByTestId("my-answer-thank").click();
  await expect(raiser.getByTestId("thank-swipe")).toBeEnabled({ timeout: 30_000 });
  await expect(row(raiser)).toHaveCount(0);
  await raiser.getByTestId("thank-swipe").click({ delay: HOLD_PRESS_MS });
  await expect(raiser.getByTestId("thank-done")).toBeVisible({ timeout: 45_000 });

  // The row names the fund and is shut: no field, no button, nothing asked.
  await expect(row(raiser)).toHaveText(`Send money to ${THE}`, { timeout: 20_000 });
  await expect(row(raiser)).toHaveAttribute("aria-expanded", "false");
  await expect(send(raiser)).toHaveCount(0);
  await keep(raiser, "1-after-the-thank", "thank-fund-row");

  const before = { raiser: await marks(RAISER.address), helper: await marks(HELPER.address), fund: await held(FUND), money: await held(RAISER.address) };
  // On a fresh stand each side gets one 👍 for its dollar; on a used one, what its sum says.
  const ups = { raiser: await grows(RAISER.address, USD), helper: await grows(HELPER.address, USD) };
  const mine = line(["🙏", 1n], ["👍", ups.raiser]);
  const theirs = line(["🙌", 1n], ["👍", ups.helper]);
  await opens(raiser, `${mine} | ${theirs}`);
  await expect(amount(raiser)).toHaveValue("2");
  await expect(said(raiser)).toHaveText(`You can do this once for this hand. The money doesn't come back. Your Signals: ${mine}.${ups.raiser === 0n ? await stays(RAISER.address, USD) : ""} The helper's Signals: ${theirs}.`);
  await expect(send(raiser)).toHaveText(`Send $2 to ${THE}`);
  await keep(raiser, "2-open", "thank-fund-marks");
  // A tap sends nothing: the money is gone for good, so the button is held.
  await send(raiser).click();
  await expect(send(raiser)).toContainText("Hold to confirm");
  await expect(raiser.getByTestId("thank-fund-rail")).toHaveCount(0);
  // The tap also brought the section up under the strip, so the button moved: held once it stands still again.
  await expect(send(raiser)).toHaveAttribute("data-hold", "idle");

  // The steps as they go: three, in order, and the one being done never lags behind the chain's own reads.
  await raiser.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { __steps: string[] }).__steps = seen;
    new MutationObserver(() => {
      const rail = document.querySelector('[data-testid="thank-fund-rail"]');
      if (!rail) return;
      const now = `${rail.getAttribute("data-step")}/${rail.getAttribute("data-of")}:${rail.querySelectorAll("li").length}`;
      if (seen.at(-1) !== now) seen.push(now);
    }).observe(document.body, { subtree: true, childList: true, attributes: true });
  });
  await send(raiser).click({ delay: HOLD_PRESS_MS });
  await expect(raiser.getByTestId("thank-fund-done")).toHaveAttribute("data-value", String(2n * USD), { timeout: 60_000 });
  await expect(raiser.getByTestId("thank-fund-done")).toContainText(`Sent $2 to ${THE}.`);
  const steps = await raiser.evaluate(() => (window as unknown as { __steps: string[] }).__steps);
  expect([...new Set(steps.map((one) => one.split(":")[0]))].slice(0, 3)).toEqual(["0/3", "1/3", "2/3"]);
  await keep(raiser, "3-sent", "thank-fund-done");

  expect(await held(FUND)).toBe(before.fund + 2n * USD);
  expect(await held(RAISER.address)).toBe(before.money - 2n * USD);
  const after = { raiser: await marks(RAISER.address), helper: await marks(HELPER.address) };
  expect(after.raiser).toEqual([before.raiser[0]! + 1n, before.raiser[1]!, before.raiser[2]! + ups.raiser, before.raiser[3]!]);
  expect(after.helper).toEqual([before.helper[0]!, before.helper[1]! + 1n, before.helper[2]! + ups.helper, before.helper[3]!]);
  await sheetShows(raiser, RAISER.address);
  await expect(raiser.getByTestId("shell-person-signals")).toContainText("Counted");
  await shutSheet(raiser);

  // The helper's own side, from the page of its own answer: one sum more, counted to it alone.
  await helper.goto("/my/given");
  await helper.getByTestId("my-given-item").first().locator("a").click();
  if (!(await helper.getByTestId("shell-person-open").isVisible())) await pickDevAccount(helper, 4);
  const hadBefore = { fund: await held(FUND), counted: await read<bigint>("counted", [HELPER.address]) };
  await expect(row(helper)).toHaveText(`Send money to ${THE}`, { timeout: 30_000 });
  await keep(helper, "4-helper", "thank-fund-row");
  await row(helper).click();
  await expect(said(helper)).not.toHaveAttribute("data-value", "", { timeout: 20_000 });
  await amount(helper).fill("6");
  await expect(send(helper)).toHaveText(`Send $6 to ${THE}`);
  await expect(said(helper)).not.toContainText("helper");
  await expect(helper.getByTestId("thank-fund")).toContainText("The raiser thanked you for this answer.");
  await expect(said(helper)).not.toContainText("🙌");
  await expect(send(helper)).toBeEnabled({ timeout: 20_000 });
  await keep(helper, "5-helper-open", "thank-fund-marks");
  await send(helper).click({ delay: HOLD_PRESS_MS });
  await expect(helper.getByTestId("thank-fund-done")).toContainText(`Sent $6 to ${THE}.`, { timeout: 60_000 });
  expect(await held(FUND)).toBe(hadBefore.fund + 6n * USD);
  expect(await read<bigint>("counted", [HELPER.address])).toBe(hadBefore.counted + 3n * USD);
  expect(await marks(RAISER.address)).toEqual(after.raiser);
  await sheetShows(helper, HELPER.address);
  await helper.waitForTimeout(300);
  if (shots) await helper.screenshot({ path: join(shots, "6-helper-sheet-light-en.png") });

  // Later, on the raiser's page of the hand, a line says what went, and the row is gone.
  await raiser.goto(`/my/raised/${raised.handId}`);
  await expect(raiser.getByTestId("thank-fund-done")).toHaveAttribute("data-value", String(2n * USD), { timeout: 30_000 });
  await expect(row(raiser)).toHaveCount(0);
  expect(await givenBy("donations", handId)).toBe(2n * USD);
  await raiserDevice.close();
  await helperDevice.close();
});

test("left without giving, the thank is whole: the row waits on the raiser's page of the hand, and a closed row sends nothing", async ({ page }) => {
  const nonce = () => chain.client.getTransactionCount({ address: RAISER.address });
  const { handId } = await thanked(page);
  const sent = await nonce();
  await expect(row(page)).toBeVisible({ timeout: 20_000 });
  await page.goto(`/my/raised/${handId}`);
  // The answer was pasted on this device, so this device can name the thanked one.
  await expect(row(page)).toHaveText(`Send money to ${THE}`, { timeout: 30_000 });
  // It comes after its own reads, so it stands under every row that was there before it.
  expect(await row(page).evaluate((button) => Array.from(document.querySelectorAll(".ah-rows .ah-row")).at(-1) === button)).toBe(true);
  await keep(page, "18-raisers-page", "thank-fund-row");
  expect(await nonce()).toBe(sent);
  expect(await givenBy("donations", handId)).toBe(0n);
});

test("a wallet that takes a batch is asked once for all three", async ({ browser }) => {
  await noAllowance(1);
  const { context, page, wallet } = await injected(browser);
  const { handId } = await thanked(page, { wallet: true });
  await row(page).click();
  await expect(send(page)).toBeEnabled({ timeout: 20_000 });
  const single = wallet.asked("eth_sendTransaction");
  const open = wallet.hold("wallet_sendCalls");
  await send(page).click({ delay: HOLD_PRESS_MS });
  // One window: no list of steps, one line of why.
  await expect(page.getByTestId("thank-fund-rail")).toHaveAttribute("data-atomic", "true");
  await expect(page.getByTestId("thank-fund-rail").locator("li")).toHaveCount(0);
  await expect(page.getByTestId("thank-fund-rail")).toContainText(`This confirmation records that this hand was thanked and sends the money to ${THE}.`);
  open();
  await expect(page.getByTestId("thank-fund-done")).toContainText(`Sent $2 to ${THE}.`, { timeout: 60_000 });
  // Said by the send itself, not only read from the chain after it: a batch lands whole.
  await expect(page.getByTestId("thank-fund-done")).toHaveAttribute("role", "status");
  expect(wallet.batches().map((batch) => batch.hashes.length)).toEqual([3]);
  expect(wallet.asked("eth_sendTransaction")).toBe(single);
  expect(await givenBy("donations", handId)).toBe(2n * USD);
  await context.close();
});

test("one by one, a no at the second step: the first stands, the screen says so, and only what is left is asked next", async ({ browser }) => {
  await noAllowance(1);
  const { context, page, wallet } = await injected(browser, { oneByOne: true });
  const { handId } = await thanked(page, { wallet: true });
  await row(page).click();
  await expect(send(page)).toBeEnabled({ timeout: 20_000 });
  const money = await held(RAISER.address);

  // No at the first: nothing went, and it says so.
  wallet.refuse("eth_sendTransaction", { code: 4001, message: "User rejected the request." });
  await send(page).click({ delay: HOLD_PRESS_MS });
  await expect(page.getByTestId("thank-fund-error")).toContainText("You said no. Nothing was sent.", { timeout: 20_000 });

  // Yes to the mint, no to the approval.
  const second = wallet.asked("eth_sendTransaction");
  const first = wallet.hold("eth_sendTransaction");
  await expect(send(page)).toBeEnabled({ timeout: 20_000 });
  await send(page).click({ delay: HOLD_PRESS_MS });
  await expect.poll(() => wallet.asked("eth_sendTransaction")).toBe(second + 1);
  const later = wallet.hold("eth_sendTransaction");
  first();
  await expect.poll(() => wallet.asked("eth_sendTransaction"), { timeout: 20_000 }).toBe(second + 2);
  // The list still has its three steps, with the second under way, though the chain already has the first.
  await expect(page.getByTestId("thank-fund-rail")).toHaveAttribute("data-step", "1");
  await page.waitForTimeout(2_500);
  const list = page.getByTestId("thank-fund-rail").locator("li");
  await expect(list).toHaveCount(3);
  await expect(list.nth(0)).toContainText("Recording the thank");
  await expect(list.nth(1)).toContainText("Permission to move $2");
  await expect(list.nth(1)).toContainText(`This confirmation allows exactly $2 to go to ${THE}. Nothing leaves yet.`);
  await expect(list.nth(2)).toContainText(`$2 to ${THE}`);
  // Covered by the send's own layer, the page takes no press: one picture as it stands.
  if (shots) await page.screenshot({ path: join(shots, "7-step-two-light-en.png") });
  wallet.refuse("eth_sendTransaction", { code: 4001, message: "User rejected the request." });
  later();
  await expect(page.getByTestId("thank-fund-error")).toContainText("Some steps went through, the last did not. Next time only what is left is asked.", { timeout: 20_000 });
  expect(await held(RAISER.address)).toBe(money);
  await keep(page, "8-partly", "thank-fund-error");

  // The thank stands recorded, so its marks are not promised again, and two steps are left.
  await expect(said(page)).toHaveAttribute("data-value", /^(👍 \+\d+)? \| (👍 \+\d+)?$/, { timeout: 20_000 });
  const before = wallet.asked("eth_sendTransaction");
  await send(page).click({ delay: HOLD_PRESS_MS });
  await expect(page.getByTestId("thank-fund-done")).toBeVisible({ timeout: 60_000 });
  expect(wallet.asked("eth_sendTransaction")).toBe(before + 2);
  expect(await givenBy("donations", handId)).toBe(2n * USD);
  await context.close();
});

test("the wallet's answer lost after the money went: it is looked for and found, and nothing goes twice", async ({ browser }) => {
  await noAllowance(1);
  const { context, page, wallet } = await injected(browser);
  const { handId } = await thanked(page, { wallet: true });
  await row(page).click();
  await expect(send(page)).toBeEnabled({ timeout: 20_000 });
  const money = await held(RAISER.address);
  await pauseBlocks(chain);
  wallet.lose("wallet_sendCalls", { code: -32603, message: "Internal JSON-RPC error." });
  await send(page).click({ delay: HOLD_PRESS_MS });
  await expect(page.getByTestId("thank-fund-unknown")).toHaveAttribute("data-value", "lost", { timeout: 20_000 });
  await expect(send(page)).toBeDisabled();
  await resumeBlocks(chain);
  await expect(page.getByTestId("thank-fund-done")).toContainText(`Sent $2 to ${THE}.`, { timeout: 60_000 });
  expect(wallet.batches()).toHaveLength(1);
  expect(await held(RAISER.address)).toBe(money - 2n * USD);
  expect(await givenBy("donations", handId)).toBe(2n * USD);
  await context.close();
});

test("the page reloaded while a step is on its way: it is followed, the button held, and the rest is asked after it", async ({ browser }) => {
  await noAllowance(1);
  const { context, page, wallet } = await injected(browser, { oneByOne: true });
  const { handId, link } = await thanked(page, { wallet: true });
  await row(page).click();
  await expect(send(page)).toBeEnabled({ timeout: 20_000 });
  const before = wallet.asked("eth_sendTransaction");
  await pauseBlocks(chain);
  await send(page).click({ delay: HOLD_PRESS_MS });
  await expect.poll(() => wallet.asked("eth_sendTransaction"), { timeout: 20_000 }).toBe(before + 1);
  await expect(page.getByTestId("thank-fund-rail")).toHaveAttribute("data-phase", "watching", { timeout: 20_000 });
  await page.goto("/thank");
  await page.getByTestId("thank-input").fill(link);
  await page.getByTestId("thank-open").click();
  // The person's own send is followed in the open, and not offered again.
  await expect(page.getByTestId("thank-fund-unknown")).toHaveAttribute("data-value", "on-its-way", { timeout: 30_000 });
  await expect(send(page)).toBeDisabled();
  await resumeBlocks(chain);
  await expect(page.getByTestId("thank-fund-error")).toContainText("Some steps went through", { timeout: 30_000 });
  // "It went through." does not stand beside it, and cannot leave from over the button while it is held.
  await expect(page.getByTestId("thank-fund-rail")).toHaveCount(0);
  // The injected wallet is asked in again after a reload: with nobody in, the press opens the way in and sends nothing.
  if (!(await page.getByTestId("shell-person-open").isVisible())) {
    await send(page).click();
    await page.getByTestId("kit-connect-option").filter({ hasText: BATCH_WALLET_NAME }).click();
    await expect(page.getByTestId("shell-person-open")).toBeVisible();
    expect(wallet.asked("eth_sendTransaction")).toBe(before + 1);
  }
  await expect(page.getByTestId("thank-fund-cost")).toContainText("$", { timeout: 20_000 });
  await expect(send(page)).toBeEnabled({ timeout: 20_000 });
  await send(page).click({ delay: HOLD_PRESS_MS });
  await expect(page.getByTestId("thank-fund-done")).toBeVisible({ timeout: 60_000 });
  expect(wallet.asked("eth_sendTransaction")).toBe(before + 3);
  expect(await givenBy("donations", handId)).toBe(2n * USD);
  await context.close();
});

test("a thank somebody else recorded: its marks are not promised again, and the mint is not asked", async ({ browser }) => {
  await noAllowance(1);
  const { context, page, wallet } = await injected(browser, { oneByOne: true });
  const { handId, link } = await thanked(page, { wallet: true });
  await row(page).click();
  await expect(said(page)).toHaveAttribute("data-value", /🙏 \+1.* \| 🙌 \+1/, { timeout: 20_000 });
  runProgram("tests/e2e/lib/feat-thank/mint.ts", [link, "--signals", signals, "--slot", String(standSlot())]);
  await expect(said(page)).toHaveAttribute("data-value", /^[^🙏🙌]*$/u, { timeout: 20_000 });
  await expect(send(page)).toBeEnabled({ timeout: 20_000 });
  const before = wallet.asked("eth_sendTransaction");
  await send(page).click({ delay: HOLD_PRESS_MS });
  await expect(page.getByTestId("thank-fund-done")).toBeVisible({ timeout: 60_000 });
  expect(wallet.asked("eth_sendTransaction")).toBe(before + 2);
  expect(await givenBy("donations", handId)).toBe(2n * USD);
  await context.close();
});

test("too much, too little, another account: the reason stands there and nothing goes; a hand in another token has no row", async ({ page }) => {
  // 1 % of $500 is $5, more than the usual $2.
  const { handId } = await thanked(page, { reward: "500" });
  await row(page).click();
  await expect(amount(page)).toHaveValue("5");
  await amount(page).fill("4.99");
  await expect(page.getByTestId("thank-fund-error")).toContainText("The least here is $5: 1 % of the reward.");
  await expect(send(page)).toBeDisabled();
  await keep(page, "9-least", "thank-fund-error");
  await amount(page).fill("99999999");
  await expect(page.getByTestId("thank-fund-amount")).toContainText("At most $", { timeout: 20_000 });
  await expect(send(page)).toBeDisabled();
  await expect(send(page)).toHaveText("Send money");
  await amount(page).fill("0");
  await expect(send(page)).toBeDisabled();
  await amount(page).fill("5");
  await expect(send(page)).toBeEnabled({ timeout: 20_000 });

  // The cost comes late, on a line held for it: the button does not move from under a finger.
  const slow = async (route: Route) => {
    if (/eth_simulateV1|eth_estimateGas/.test(route.request().postData() ?? "")) await new Promise((after) => setTimeout(after, 2_000));
    await route.continue().catch(() => undefined);
  };
  await page.route((url) => url.href.startsWith(stand.rpc), slow);
  const top = () => send(page).evaluate((button) => Math.round(button.getBoundingClientRect().top + window.scrollY));
  await amount(page).fill("6");
  await expect(page.getByText("Working out what it costs…")).toBeVisible();
  const before = await top();
  await expect(page.getByTestId("thank-fund-cost")).toBeVisible({ timeout: 20_000 });
  expect(await top()).toBe(before);
  await page.unrouteAll({ behavior: "ignoreErrors" });

  // The contract's own refusal, as a node that tried the calls answers it: said before the press, and nothing is asked.
  await page.route((url) => url.href.startsWith(stand.rpc), async (route) => {
    if (!(route.request().postData() ?? "").includes("eth_simulateV1")) return route.continue();
    const response = await route.fetch();
    const body = (await response.json()) as { result?: { calls: Record<string, unknown>[] }[] } | { result?: { calls: Record<string, unknown>[] }[] }[];
    for (const answer of Array.isArray(body) ? body : [body]) {
      const calls = answer.result?.[0]?.calls;
      if (calls) calls[0] = { status: "0x0", returnData: "0x", gasUsed: "0x5208", logs: [], error: { code: 3, message: "execution reverted" } };
    }
    return route.fulfill({ response, json: body });
  });
  await amount(page).fill("7");
  await expect(page.getByTestId("thank-fund-error")).toContainText("The contract refused it. Nothing was sent.", { timeout: 20_000 });
  await expect(send(page)).toBeDisabled();
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await amount(page).fill("5");
  await expect(send(page)).toBeEnabled({ timeout: 20_000 });

  // Another account comes in while the row is open: it says whose it is, and asks nothing.
  await pickDevAccount(page, 3);
  await expect(page.getByTestId("thank-fund-error")).toContainText("Log in with the account you used for this hand.", { timeout: 20_000 });
  await expect(send(page)).toBeDisabled();
  expect(await givenBy("donations", handId)).toBe(0n);

  await thanked(page, { token: "blacklist" });
  await page.waitForTimeout(3_000);
  await expect(page.getByTestId("thank-fund")).toHaveCount(0);
});

/** A second fund on the stand's list while `run` goes; afterwards the stand lists one again. `off` takes it off earlier. */
async function withSecondFund(run: (other: Address, off: () => Promise<void>) => Promise<void>): Promise<void> {
  const other = account(9).address;
  await sendAs(0, { address: signals, abi, functionName: "addDonee", args: [other] });
  const number = await read<bigint>("doneesCount", []);
  let listed = true;
  const off = async () => {
    if (!listed) return;
    listed = false;
    await sendAs(0, { address: signals, abi, functionName: "removeDonee", args: [number] });
  };
  try {
    await run(other, off);
  } finally {
    await off();
  }
}

test("two funds: one is chosen, by its name or by its short address, and under the lens the whole address stands", async ({ page }) => {
  await withSecondFund(async (other) => {
    const short = `${other.slice(0, 6)}…${other.slice(-4)}`;
    await lensOn(page);
    await thanked(page);
    await expect(row(page)).toHaveText("Send money to a fund", { timeout: 20_000 });
    await row(page).click();
    const funds = page.getByTestId("thank-fund-pick");
    await expect(funds).toHaveCount(2);
    await expect(funds.nth(0)).toHaveText(NAME);
    await expect(funds.nth(1)).toHaveText(short);
    await expect(page.getByTestId("thank-fund-pick-address")).toContainText(FUND);
    await funds.nth(1).click();
    await expect(page.getByTestId("thank-fund-pick-address")).toHaveAttribute("data-value", other);
    await expect(send(page)).toHaveText(`Send $2 to the fund ${short}`);
    await expect(send(page)).toBeEnabled({ timeout: 20_000 });
    await keep(page, "10-two-funds", "thank-fund-pick");
    const before = await held(other);
    await send(page).click({ delay: HOLD_PRESS_MS });
    await expect(page.getByTestId("thank-fund-done")).toBeVisible({ timeout: 60_000 });
    expect(await held(other)).toBe(before + 2n * USD);
  });
});

test("the chosen fund is taken off the list: no other takes its place, the line over the button says so, and the person chooses again", async ({ page }) => {
  await withSecondFund(async (other, off) => {
    await thanked(page);
    await row(page).click();
    await page.getByTestId("thank-fund-pick").nth(1).click();
    await expect(send(page)).toBeEnabled({ timeout: 20_000 });
    await off();
    await expect(page.getByTestId("thank-fund-error")).toHaveText("That fund is no longer listed. Choose another.", { timeout: 20_000 });
    await expect(send(page)).toBeDisabled();
    await expect(send(page)).toHaveText("Send money");
    await keep(page, "13-unlisted", "thank-fund-error");
    // The one left is offered, not chosen.
    const left = page.getByTestId("thank-fund-pick");
    await expect(left).toHaveCount(1);
    await expect(left).toHaveAttribute("aria-checked", "false");
    const before = { fund: await held(FUND), other: await held(other) };
    await left.click();
    await expect(send(page)).toHaveText(`Send $2 to ${THE}`);
    await expect(send(page)).toBeEnabled({ timeout: 20_000 });
    await send(page).click({ delay: HOLD_PRESS_MS });
    await expect(page.getByTestId("thank-fund-done")).toContainText(`Sent $2 to ${THE}.`, { timeout: 60_000 });
    expect(await held(FUND)).toBe(before.fund + 2n * USD);
    expect(await held(other)).toBe(before.other);
  });
});

test("the fund is taken off between the steps: the page goes on naming the one chosen at the press, and under the lens the refusal has the contract's own name", async ({ browser }) => {
  await noAllowance(1);
  await withSecondFund(async (other, off) => {
    const short = `the fund ${other.slice(0, 6)}…${other.slice(-4)}`;
    const { context, page, wallet } = await injected(browser, { oneByOne: true });
    await lensOn(page);
    const { handId } = await thanked(page, { wallet: true });
    await row(page).click();
    await page.getByTestId("thank-fund-pick").nth(1).click();
    await expect(send(page)).toBeEnabled({ timeout: 20_000 });
    const money = await held(RAISER.address);
    const before = wallet.asked("eth_sendTransaction");
    const first = wallet.hold("eth_sendTransaction");
    const second = wallet.hold("eth_sendTransaction");
    await send(page).click({ delay: HOLD_PRESS_MS });
    await expect.poll(() => wallet.asked("eth_sendTransaction"), { timeout: 20_000 }).toBe(before + 1);
    first();
    await expect.poll(() => wallet.asked("eth_sendTransaction"), { timeout: 20_000 }).toBe(before + 2);
    await off();
    await page.waitForTimeout(2_500);
    await expect(page.getByTestId("thank-fund-rail").locator("li").nth(2)).toContainText(`$2 to ${short}`);
    await expect(page.getByTestId("thank-fund-rail")).toContainText(`exactly $2 to go to ${short}`);
    await expect(page.getByTestId("thank-fund-rail")).not.toContainText(NAME);
    second();
    await expect(page.getByTestId("thank-fund-error")).toContainText("Some steps went through, the last did not. Next time only what is left is asked. That fund is no longer listed. Choose another.", { timeout: 30_000 });
    await expect(page.getByTestId("thank-fund-error")).toHaveAttribute("data-value", "UnlistedDonee");
    await expect(page.getByTestId("thank-fund-error")).toContainText("UnlistedDonee");
    expect(wallet.asked("eth_sendTransaction")).toBe(before + 2);
    expect(await held(RAISER.address)).toBe(money);
    expect(await givenBy("donations", handId)).toBe(0n);
    await context.close();
  });
});

test("the last step refused on the chain itself: it says what went, and under the lens why it did not", async ({ browser }) => {
  await noAllowance(1);
  await withSecondFund(async (_other, off) => {
    const { context, page, wallet } = await injected(browser, { oneByOne: true });
    await lensOn(page);
    await thanked(page, { wallet: true });
    await row(page).click();
    await page.getByTestId("thank-fund-pick").nth(1).click();
    await expect(send(page)).toBeEnabled({ timeout: 20_000 });
    const before = wallet.asked("eth_sendTransaction");
    const windows = [wallet.hold("eth_sendTransaction"), wallet.hold("eth_sendTransaction"), wallet.hold("eth_sendTransaction")];
    await send(page).click({ delay: HOLD_PRESS_MS });
    for (const [index, open] of windows.entries()) {
      await expect.poll(() => wallet.asked("eth_sendTransaction"), { timeout: 20_000 }).toBe(before + index + 1);
      // Checked and asked while the fund was listed, confirmed after it was not.
      if (index === 2) await off();
      open();
    }
    await expect(page.getByTestId("thank-fund-error")).toContainText("Some steps went through", { timeout: 40_000 });
    await expect(page.getByTestId("thank-fund-error")).toHaveAttribute("data-value", "UnlistedDonee");
    await context.close();
  });
});

test("shut and opened again: what was typed is forgotten, and the field, the button and what leaves are one sum", async ({ page }) => {
  await thanked(page);
  await row(page).click();
  for (const before of ["50", "0", "99999999", "x"]) {
    await amount(page).fill(before);
    await row(page).click();
    await expect(send(page)).toHaveCount(0);
    await row(page).click();
    await expect(amount(page)).toHaveValue("2");
    await expect(send(page)).toHaveText(`Send $2 to ${THE}`);
    await expect(send(page)).toBeEnabled({ timeout: 20_000 });
    await expect(page.getByTestId("thank-fund-error")).toHaveCount(0);
  }
  const had = await held(FUND);
  await send(page).click({ delay: HOLD_PRESS_MS });
  await expect(page.getByTestId("thank-fund-done")).toContainText(`Sent $2 to ${THE}.`, { timeout: 60_000 });
  expect(await held(FUND)).toBe(had + 2n * USD);
});

test("an answer confirmed by a one-time key: the helper is asked nothing, and the raiser reads whose the helper's Signals are", async ({ browser, baseURL }) => {
  await noAllowance(1);
  const made = craft<{ handId: string; address: string }>("raise", "--reward", "5");
  const payee = account(5).address;
  const helperDevice = await browser.newContext(PHONE);
  const helper = await helperDevice.newPage();
  await helper.goto(made.address.replace(/^https?:\/\/[^/]+/, baseURL!), { waitUntil: "networkidle" });
  await helper.getByTestId("hand-give").click();
  await helper.getByTestId("give-words").fill("The one by the bridge, from six in the morning.");
  await helper.getByRole("radio", { name: "Someone else", exact: true }).click();
  await helper.locator(".ah-payee").getByRole("textbox").first().fill(payee);
  await helper.getByTestId("give-swipe").click({ delay: HOLD_PRESS_MS });
  await expect(helper.getByTestId("give-copy")).toHaveAttribute("data-value", /#/, { timeout: 20_000 });
  const link = (await helper.getByTestId("give-copy").getAttribute("data-value"))!;
  const signer = craft<{ give: { signer: Address } }>("open", link).give.signer;

  const raiserDevice = await browser.newContext(PHONE);
  const raiser = await raiserDevice.newPage();
  await thanks(raiser, link);
  const before = await marks(payee);
  await row(raiser).click();
  await expect(said(raiser)).toContainText("The helper's Signals go to the key they answered with, not to their address.", { timeout: 20_000 });
  await expect(said(raiser)).not.toContainText("🙌");
  await keep(raiser, "14-one-time-key", "thank-fund-marks");
  await send(raiser).click({ delay: HOLD_PRESS_MS });
  await expect(raiser.getByTestId("thank-fund-done")).toBeVisible({ timeout: 60_000 });
  expect(await marks(payee)).toEqual(before);
  expect((await marks(signer)).slice(1, 3)).toEqual([1n, 1n]);
  // A 👎 on that answer would stand on the same key, and /down says so.
  await raiser.goto(`/down/raised/${made.handId}`);
  await expect(raiser.getByTestId("down-against")).toContainText("It goes to the key they answered with, not to their address.", { timeout: 30_000 });

  // The helper's own page: nobody in, then in as the address that was paid. The key is gone either way.
  await helper.goto("/my/given");
  await helper.getByTestId("my-given-item").first().locator("a").click();
  await expect(helper.getByTestId("my-given-page")).toBeVisible();
  await helper.waitForTimeout(4_000);
  await expect(row(helper)).toHaveCount(0);
  await pickDevAccount(helper, 5);
  await helper.waitForTimeout(2_000);
  await expect(helper.getByTestId("thank-fund")).toHaveCount(0);
  await helperDevice.close();
  await raiserDevice.close();
});

/** Where an element stands: whole inside the window, and under the strip when one lies over its top. */
const inSight = (page: Page, id: string) =>
  page.getByTestId(id).evaluate((node) => {
    const box = node.getBoundingClientRect();
    const strip = document.querySelector(".ah-strip")?.getBoundingClientRect();
    return box.top >= Math.max(0, strip?.bottom ?? 0) && box.bottom <= window.innerHeight;
  });

test("a small phone: what was sent stands in the window when the form goes, from wherever the button was held", async ({ browser }) => {
  for (const [round, lift] of [["middle", 0.5], ["low", 0.85]] as const) {
    const context = await browser.newContext({ ...PHONE, viewport: { width: 320, height: 568 } });
    const page = await context.newPage();
    await thanked(page);
    await row(page).tap();
    await expect(send(page)).toBeEnabled({ timeout: 20_000 });
    await send(page).evaluate((button, lift) => window.scrollBy(0, button.getBoundingClientRect().bottom - window.innerHeight * lift), lift);
    await page.waitForTimeout(800);
    if (shots) await page.screenshot({ path: join(shots, `15-small-${round}-open.png`) });
    await send(page).click({ delay: HOLD_PRESS_MS });
    await expect(page.getByTestId("thank-fund-done")).toHaveAttribute("role", "status", { timeout: 60_000 });
    await page.waitForTimeout(1_000);
    if (shots) await page.screenshot({ path: join(shots, `15-small-${round}-sent.png`) });
    expect(await inSight(page, "thank-fund-done"), round).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await context.close();
  }
});

test("the row pressed while it lies partly under the strip: it opens in sight", async ({ page }) => {
  await thanked(page);
  for (const at of [40, 56]) {
    await expect(row(page)).toHaveAttribute("aria-expanded", "false", { timeout: 20_000 });
    await row(page).evaluate((button, at) => window.scrollBy(0, button.getBoundingClientRect().top - at), at);
    await page.waitForTimeout(900);
    const box = (await row(page).boundingBox())!;
    await page.mouse.click(box.x + 60, box.y + box.height - 4);
    await expect(send(page)).toBeEnabled({ timeout: 20_000 });
    await page.waitForTimeout(900);
    expect(await inSight(page, "thank-fund-row"), `from ${Math.round(box.y)}`).toBe(true);
    await row(page).click();
  }
});

test("less money than is usually offered leaves the field empty, and with none a sentence stands in place of the form", async ({ page }) => {
  await thanked(page);
  const all = await held(RAISER.address);
  const back = (value: bigint, from: number, to: Address) => sendAs(from, { address: usd, abi: erc20Abi, functionName: "transfer", args: [to, value] });
  await back(all - USD, 1, account(0).address);
  try {
    await row(page).click();
    await expect(page.getByTestId("thank-fund-amount")).toContainText("You have $1", { timeout: 20_000 });
    await expect(amount(page)).toHaveValue("");
    await expect(page.getByTestId("thank-fund-amount")).not.toContainText("At most");
    await expect(send(page)).toBeDisabled();
    await keep(page, "16-one-dollar", "thank-fund-amount");
    await amount(page).fill("1");
    await expect(send(page)).toHaveText(`Send $1 to ${THE}`);
    await expect(send(page)).toBeEnabled({ timeout: 20_000 });
    await back(USD, 1, account(0).address);
    await expect(page.getByTestId("thank-fund-error")).toHaveText("You have $0, and the least here is $0.05.", { timeout: 20_000 });
    await expect(send(page)).toHaveCount(0);
    await keep(page, "17-no-money", "thank-fund-error");
  } finally {
    const gone = all - (await held(RAISER.address));
    await back(gone, 0, RAISER.address);
  }
});

test("a hand in another token, or with no reward, takes no 👎: no row leads there, and the screen says why and counts nothing", async ({ page }) => {
  const other = await thanked(page, { token: "blacklist" });
  await page.goto(`/my/raised/${other.handId}`);
  await expect(page.getByTestId("my-add-reward")).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(2_500);
  await expect(page.getByTestId("down-asker-row")).toHaveCount(0);
  await page.goto(`/down/raised/${other.handId}`);
  await expect(page.getByTestId("down-none")).toContainText("This hand's reward is not in mUSD, so a 👎 can't be put here.", { timeout: 30_000 });
  for (const id of ["down-leaves", "down-goes", "down-swipe", "down-price"]) await expect(page.getByTestId(id)).toHaveCount(0);

  const none = await thanked(page, { reward: "0" });
  await page.goto(`/down/raised/${none.handId}`);
  await expect(page.getByTestId("down-none")).toContainText("A 👎 takes 1 % of the reward, and here that is nothing.", { timeout: 30_000 });
  for (const id of ["down-leaves", "down-goes", "down-swipe", "down-price"]) await expect(page.getByTestId(id)).toHaveCount(0);

  // A sum between two cents is said whole: 1 % of $1.50.
  const small = await thanked(page, { reward: "1.50" });
  await page.goto(`/my/raised/${small.handId}`);
  await expect(page.getByTestId("down-asker-row")).toBeVisible({ timeout: 30_000 });
  await page.goto(`/down/raised/${small.handId}`);
  await expect(page.getByTestId("down-price")).toContainText("It takes $0.015: 1 % of the hand's reward.", { timeout: 30_000 });
  await expect(page.getByTestId("down-swipe")).toHaveText("Put a 👎 for $0.015");
});

test("a 👎: the chosen fund is taken off the list, and here too no other takes its place", async ({ page }) => {
  await withSecondFund(async (_other, off) => {
    const { handId } = await thanked(page);
    await page.goto(`/down/raised/${handId}`);
    if (!(await page.getByTestId("shell-person-open").isVisible())) await pickDevAccount(page, 1);
    const funds = page.getByTestId("down-fund");
    await expect(funds).toHaveCount(2, { timeout: 30_000 });
    await funds.nth(1).click();
    await expect(page.getByTestId("down-swipe")).toBeEnabled({ timeout: 20_000 });
    await off();
    await expect(page.getByText("That fund is no longer listed. Choose another.")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("down-swipe")).toBeDisabled();
    await expect(page.getByTestId("down-goes")).toHaveCount(0);
    await funds.first().click();
    await expect(page.getByTestId("down-goes")).toHaveText(`The money goes to ${THE}. It doesn't come back.`);
    await expect(page.getByTestId("down-swipe")).toBeEnabled({ timeout: 20_000 });
  });
});

test("a small 👎 on the helper: the screen names the fund, says it is counted and does not show, and that is what the chain has", async ({ page }) => {
  const { handId } = await thanked(page);
  await page.goto(`/down/raised/${handId}`);
  if (!(await page.getByTestId("shell-person-open").isVisible())) await pickDevAccount(page, 1);
  await expect(page.getByTestId("down-goes")).toHaveText(`The money goes to ${THE}. It doesn't come back.`, { timeout: 30_000 });
  await expect(page.getByTestId("down-fund")).toHaveCount(0);
  const [shown, sum] = [(await marks(HELPER.address))[3]!, await read<bigint>("downed", [HELPER.address])];
  await expect(page.getByTestId("down-leaves")).toHaveAttribute("data-value", shown.toString());
  await expect(page.getByTestId("down-leaves")).toContainText(`Their 👎 stays ${shown} until that reaches $`);
  await keep(page, "11-down", "down-against");
  await expect(page.getByTestId("down-swipe")).toBeEnabled({ timeout: 20_000 });
  await page.getByTestId("down-swipe").click({ delay: HOLD_PRESS_MS });
  await expect(page.getByTestId("down-done")).toHaveAttribute("data-value", shown.toString(), { timeout: 60_000 });
  await expect(page.getByTestId("down-done")).toContainText(`Their 👎 stays ${shown} until that reaches $`);
  await keep(page, "12-down-done", "down-done");
  expect(await read<bigint>("downed", [HELPER.address])).toBe(sum + 50_000n);
});
