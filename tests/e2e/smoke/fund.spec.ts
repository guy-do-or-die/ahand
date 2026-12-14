/**
 * Money to a fund after a thank (AHandSignals `donate`, apps/web/src/screens/thank/Donate.tsx), in a
 * real browser against the stand's chain, whose Signals lists one fund ("Test Guild").
 *
 *   STAND_SLOT=0 bunx playwright test tests/e2e/smoke/fund.spec.ts
 *
 * - the whole life on two devices, of two people the chain has not seen: a hand raised with words,
 *   answered, thanked; the row under the receipt is shut and asks nothing; opened, it sends 1 % of
 *   the $5 in three steps; the raiser's sheet shows 🙏, the helper's 🙌, and no 👍 yet; the helper
 *   gives as much from its own answer's page; the raiser's page of the hand says what went;
 * - 1 % of $200: 👍 on both cards as well;
 * - the same three steps as one batch, from a wallet that takes one;
 * - one by one with a "no" at the second: the first stands and only what is left is asked;
 * - an answer lost after the money went, and a reload while it is on its way: found, never sent twice;
 * - a hand whose thank somebody else recorded: no mark is promised twice and no step is asked twice;
 * - a sum under a cent said whole, the contract's refusal, another account;
 * - a hand with no reward, and a hand in another token: no row, and the helper's answer still says it was thanked;
 * - more than one fund: chosen by name, or by a short address when the configuration has no name;
 *   the chosen one taken off the list, before the press and between the steps: no other takes its place;
 * - an answer confirmed by a one-time key: its helper is asked nothing, its raiser reads whose the marks are;
 * - a small phone: what was sent, and the row just opened, are in the window;
 * - a person with less money than 1 % of the reward, with exactly that, and with none once the form stood open;
 * - the Hands that take no 👎: in another token, and with no reward.
 *
 * With FUND_SHOTS_DIR set, the moments are kept there at phone size, in both languages and themes.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { expect, test, type Browser, type BrowserContext, type Page, type Route } from "@playwright/test";
import { createWalletClient, erc20Abi, getAddress, http, parseAbi, type Abi, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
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
/** What the row sends from a hand of $5, as most here are: 1 % of it. Half of it is counted to each side. */
const GIFT = 50_000n;
const RAISER = account(1);
/** What the helper's own answer says once the hand was thanked for it. */
const THANKED = "The raiser thanked you for this answer.";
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

/** One transaction of the stand's own account by its number, or of a person by their key. */
async function sendAs(who: number | Person, request: { address: Address; abi: Abi | typeof erc20Abi; functionName: string; args: unknown[] }): Promise<void> {
  const wallet = createWalletClient({ account: privateKeyToAccount((typeof who === "number" ? account(who) : who).privateKey), chain: foundry, transport: http(stand.rpc) });
  const receipt = await chain.client.waitForTransactionReceipt({ hash: await wallet.writeContract(request as never) });
  expect(receipt.status).toBe("success");
}

interface Person {
  address: Address;
  privateKey: Hex;
}

/** Somebody this chain has not seen, so nothing an earlier run left is counted for them: they have `money` of the stand's dollars and can pay the network. */
async function newcomer(money: bigint): Promise<Person> {
  const privateKey = generatePrivateKey();
  const { address } = privateKeyToAccount(privateKey);
  await chain.test.setBalance({ address, value: 10n ** 18n });
  await mint(address, money);
  return { address, privateKey };
}
const mint = (to: Address, value: bigint) => sendAs(0, { address: usd, abi: parseAbi(["function mint(address to, uint256 amount)"]), functionName: "mint", args: [to, value] });

/** Signals may move nothing of this account's, whatever an earlier test left. */
const noAllowance = (index: number) => sendAs(index, { address: usd, abi: erc20Abi, functionName: "approve", args: [signals, 0n] });

const row = (page: Page) => page.getByTestId("thank-fund-row");
const send = (page: Page) => page.getByTestId("thank-fund-send");
const said = (page: Page) => page.getByTestId("thank-fund-marks");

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

/** An answer opened on /thank and thanked: by account 1 with the dev wallet, or by whoever the injected wallet in this browser belongs to. */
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

async function injected(browser: Browser, options: { oneByOne?: boolean; as?: Person } = {}): Promise<{ context: BrowserContext; page: Page; wallet: BatchWallet }> {
  const context = await browser.newContext(PHONE);
  const wallet = await injectBatchWallet(context, stand.rpc, (options.as ?? RAISER).privateKey, options);
  wallet.report("landed");
  return { context, page: await context.newPage(), wallet };
}

/** The person whose wallet is in this browser logs in with it: where the screen asks, else by its own way in, else by the header's. A reload forgets it. */
async function comesIn(page: Page): Promise<void> {
  const option = page.getByTestId("kit-connect-option").filter({ hasText: BATCH_WALLET_NAME });
  const own = page.getByTestId("connect-wallet").first();
  const header = page.getByTestId("shell-log-in");
  await option.or(own).or(header).first().waitFor({ timeout: 15_000 });
  const asked = (await option.isVisible()) || (await own.isVisible());
  if (!(await option.isVisible())) await (asked ? own : header).click();
  await option.click();
  // The header's way in brings the person's own sheet up.
  if (!asked) {
    await expect(page.getByTestId("shell-person")).toBeVisible({ timeout: 15_000 });
    await shutSheet(page);
  }
  await expect(page.getByTestId("shell-person-open")).toBeVisible({ timeout: 15_000 });
}

interface Raised {
  handId: string; chainId: number; core: string; raiser: string; book: string; n: number; mode: string; title: string; content: string; salt?: string; address: string;
}
/** A hand raised by `who`, as their device raises it. */
const raisedBy = (who: Person, reward: string, ...more: string[]): Raised =>
  JSON.parse(runProgram("tests/e2e/lib/feat-my/raise.ts", ["--key", who.privateKey, "--reward", reward, ...more, "--slot", String(standSlot())]).stdout) as Raised;
/** An answer of `helper` to a hand of `raiser`, both named by their keys. */
function answered(raiser: Person, helper: Person, reward: string): { handId: bigint; link: string } {
  const raised = raisedBy(raiser, reward);
  return { handId: BigInt(raised.handId), link: craft<{ address: string }>("give", raised.address, "--key", helper.privateKey).address };
}

/** Opens the row and waits until everything it says before the press stands: the marks, the cost, the button. */
async function opens(page: Page, marksSaid: string): Promise<void> {
  await expect(row(page)).toHaveAttribute("aria-expanded", "false", { timeout: 20_000 });
  await row(page).click();
  await expect(said(page)).toHaveAttribute("data-value", marksSaid, { timeout: 20_000 });
  await expect(page.getByTestId("thank-fund-cost")).toContainText(/network fee about|costs about|\$/, { timeout: 20_000 });
  await expect(send(page)).toBeEnabled();
}

test("thanked, then 1 % of $5 to the fund: nothing opens by itself, three steps one by one, 🙏 and 🙌 appear and no 👍 yet", async ({ browser, baseURL }) => {
  const [asking, helping] = [await newcomer(10n * USD), await newcomer(USD)];
  const raised = raisedBy(asking, "5", "--title", "Who can lend a three-metre ladder this weekend?", "--content", "For one afternoon, I carry it both ways.");
  const handId = BigInt(raised.handId);
  const { context: raiserDevice, page: raiser } = await injected(browser, { oneByOne: true, as: asking });
  const { context: helperDevice, page: helper } = await injected(browser, { oneByOne: true, as: helping });

  // The helper answers as its own account.
  await helper.goto(raised.address.replace(/^https?:\/\/[^/]+/, baseURL!), { waitUntil: "networkidle" });
  await helper.getByTestId("hand-give").click();
  await helper.getByTestId("give-words").fill("I have one, take it on Saturday.");
  await helper.getByRole("radio", { name: "Me", exact: true }).click();
  await comesIn(helper);
  await helper.getByTestId("give-swipe").click({ delay: HOLD_PRESS_MS });
  await expect(helper.getByTestId("give-delivered")).toHaveAttribute("data-value", "1/1", { timeout: 20_000 });

  // The raiser finds the answer on its own page of the hand and thanks.
  await raiser.goto("/my/raised");
  await devicePut(raiser, [
    { store: "books", value: { raiser: raised.raiser.toLowerCase(), book: raised.book, next: raised.n + 1, repeats: true } },
    { store: "hands", value: { intent: `fund-${raised.handId}`, raiser: raised.raiser.toLowerCase(), chainId: raised.chainId, core: raised.core, book: raised.book, n: raised.n, mode: raised.mode, title: raised.title, content: raised.content, ...(raised.salt ? { salt: raised.salt } : {}), hand: handKey(raised.chainId, raised.core, raised.handId), handId: raised.handId, status: "up" } },
  ]);
  await raiser.goto(`/my/raised/${raised.handId}`);
  await comesIn(raiser);
  await raiser.getByTestId("my-unlock").click();
  await expect(raiser.getByTestId("my-answer-thank")).toBeVisible({ timeout: 30_000 });
  // An open hand has no thank to give from.
  await expect(row(raiser)).toHaveCount(0);
  await raiser.getByTestId("my-answer-thank").click();
  await expect(raiser.getByTestId("thank-swipe")).toBeEnabled({ timeout: 30_000 });
  await expect(row(raiser)).toHaveCount(0);
  await raiser.getByTestId("thank-swipe").click({ delay: HOLD_PRESS_MS });
  await expect(raiser.getByTestId("thank-done")).toBeVisible({ timeout: 45_000 });

  // The row names the fund and is shut: no button, nothing asked.
  await expect(row(raiser)).toHaveText(`Send money to ${THE}`, { timeout: 20_000 });
  await expect(row(raiser)).toHaveAttribute("aria-expanded", "false");
  await expect(send(raiser)).toHaveCount(0);
  await keep(raiser, "1-after-the-thank", "thank-fund-row");

  const before = { fund: await held(FUND), money: await held(asking.address) };
  await opens(raiser, "🙏 +1 | 🙌 +1");
  await expect(said(raiser)).toHaveText("$0.05 is 1 % of the reward. You can send it once for this hand, and the money doesn't come back. Your Signals: 🙏 +1. Half of the money, $0.025, will be counted for you. A new 👍 comes when that reaches $1. The helper's Signals: 🙌 +1.");
  await expect(send(raiser)).toHaveText(`Send $0.05 to ${THE}`);
  // Nothing here is typed.
  await expect(raiser.getByTestId("thank-fund").locator("input")).toHaveCount(0);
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
  await expect(raiser.getByTestId("thank-fund-done")).toHaveAttribute("data-value", String(GIFT), { timeout: 60_000 });
  await expect(raiser.getByTestId("thank-fund-done")).toContainText(`Sent $0.05 to ${THE}.`);
  const steps = await raiser.evaluate(() => (window as unknown as { __steps: string[] }).__steps);
  expect([...new Set(steps.map((one) => one.split(":")[0]))].slice(0, 3)).toEqual(["0/3", "1/3", "2/3"]);
  await keep(raiser, "3-sent", "thank-fund-done");

  expect(await held(FUND)).toBe(before.fund + GIFT);
  expect(await held(asking.address)).toBe(before.money - GIFT);
  expect(await marks(asking.address)).toEqual([1n, 0n, 0n, 0n]);
  expect(await marks(helping.address)).toEqual([0n, 1n, 0n, 0n]);
  expect(await read<bigint>("counted", [asking.address])).toBe(GIFT / 2n);
  await sheetShows(raiser, asking.address);
  await shutSheet(raiser);

  // The helper's own side, from the page of its own answer: as much again, counted to it alone.
  await helper.goto("/my/given");
  await helper.getByTestId("my-given-item").first().locator("a").click();
  if (!(await helper.getByTestId("shell-person-open").isVisible())) await comesIn(helper);
  await expect(row(helper)).toHaveText(`Send money to ${THE}`, { timeout: 30_000 });
  await keep(helper, "4-helper", "thank-fund-row");
  await opens(helper, " | ");
  // Its 🙌 stands already, and the raiser's marks are not its business.
  await expect(said(helper)).toHaveText("$0.05 is 1 % of the reward. You can send it once for this hand, and the money doesn't come back. Half of the money, $0.025, will be counted for you, $0.05 in all. A new 👍 comes when that reaches $1.");
  await expect(helper.getByTestId("my-given-thanked")).toHaveText(THANKED);
  await expect(send(helper)).toHaveText(`Send $0.05 to ${THE}`);
  await keep(helper, "5-helper-open", "thank-fund-marks");
  await send(helper).click({ delay: HOLD_PRESS_MS });
  await expect(helper.getByTestId("thank-fund-done")).toContainText(`Sent $0.05 to ${THE}.`, { timeout: 60_000 });
  await expect(helper.getByTestId("my-given-thanked")).toHaveText(THANKED);
  await keep(helper, "19-helper-sent", "thank-fund-done");
  expect(await held(FUND)).toBe(before.fund + 2n * GIFT);
  expect(await held(helping.address)).toBe(USD + 5n * USD - GIFT);
  expect(await read<bigint>("counted", [helping.address])).toBe(GIFT);
  expect(await read<bigint>("counted", [asking.address])).toBe(GIFT / 2n);
  expect(await marks(helping.address)).toEqual([0n, 1n, 0n, 0n]);
  await sheetShows(helper, helping.address);
  await helper.waitForTimeout(300);
  if (shots) await helper.screenshot({ path: join(shots, "6-helper-sheet-light-en.png") });

  // Later, on the raiser's page of the hand, a line says what went, and the row is gone.
  await raiser.goto(`/my/raised/${raised.handId}`);
  await expect(raiser.getByTestId("thank-fund-done")).toHaveAttribute("data-value", String(GIFT), { timeout: 30_000 });
  await expect(row(raiser)).toHaveCount(0);
  expect(await givenBy("donations", handId)).toBe(GIFT);
  await raiserDevice.close();
  await helperDevice.close();
});

test("1 % of $200: $2 leaves, a dollar is counted to each side, and both get a 👍", async ({ browser }) => {
  const [asking, helping] = [await newcomer(210n * USD), await newcomer(0n)];
  const { handId, link } = answered(asking, helping, "200");
  const { context, page } = await injected(browser, { as: asking });
  await thanks(page, link, true);
  const before = { fund: await held(FUND), money: await held(asking.address) };
  await opens(page, "🙏 +1, 👍 +1 | 🙌 +1, 👍 +1");
  await expect(said(page)).toHaveText("$2 is 1 % of the reward. You can send it once for this hand, and the money doesn't come back. Your Signals: 🙏 +1, 👍 +1. The helper's Signals: 🙌 +1, 👍 +1.");
  await expect(send(page)).toHaveText(`Send $2 to ${THE}`);
  await keep(page, "9-two-hundred", "thank-fund-marks");
  await send(page).click({ delay: HOLD_PRESS_MS });
  await expect(page.getByTestId("thank-fund-done")).toContainText(`Sent $2 to ${THE}.`, { timeout: 60_000 });
  expect(await held(FUND)).toBe(before.fund + 2n * USD);
  expect(await held(asking.address)).toBe(before.money - 2n * USD);
  expect(await givenBy("donations", handId)).toBe(2n * USD);
  expect(await marks(asking.address)).toEqual([1n, 0n, 1n, 0n]);
  expect(await marks(helping.address)).toEqual([0n, 1n, 1n, 0n]);
  await sheetShows(page, asking.address);
  await expect(page.getByTestId("shell-person-signals")).toContainText("Counted");
  await context.close();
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
  await expect(page.getByTestId("thank-fund-done")).toContainText(`Sent $0.05 to ${THE}.`, { timeout: 60_000 });
  // Said by the send itself, not only read from the chain after it: a batch lands whole.
  await expect(page.getByTestId("thank-fund-done")).toHaveAttribute("role", "status");
  expect(wallet.batches().map((batch) => batch.hashes.length)).toEqual([3]);
  expect(wallet.asked("eth_sendTransaction")).toBe(single);
  expect(await givenBy("donations", handId)).toBe(GIFT);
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
  await expect(list.nth(1)).toContainText("Permission to move $0.05");
  await expect(list.nth(1)).toContainText(`This confirmation allows exactly $0.05 to go to ${THE}. Nothing leaves yet.`);
  await expect(list.nth(2)).toContainText(`$0.05 to ${THE}`);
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
  expect(await givenBy("donations", handId)).toBe(GIFT);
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
  await expect(page.getByTestId("thank-fund-done")).toContainText(`Sent $0.05 to ${THE}.`, { timeout: 60_000 });
  expect(wallet.batches()).toHaveLength(1);
  expect(await held(RAISER.address)).toBe(money - GIFT);
  expect(await givenBy("donations", handId)).toBe(GIFT);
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
  expect(await givenBy("donations", handId)).toBe(GIFT);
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
  expect(await givenBy("donations", handId)).toBe(GIFT);
  await context.close();
});

test("a sum under a cent is said whole, its cost comes without moving the button, the contract's refusal is told before the press, and another account is told whose row it is", async ({ page }) => {
  // 1 % of $1.50, half of which is counted to each side.
  const { handId } = await thanked(page, { reward: "1.50" });

  // The cost comes late, on a line held for it: the button does not move from under a finger.
  const slow = async (route: Route) => {
    if (/eth_simulateV1|eth_estimateGas/.test(route.request().postData() ?? "")) await new Promise((after) => setTimeout(after, 2_000));
    await route.continue().catch(() => undefined);
  };
  await page.route((url) => url.href.startsWith(stand.rpc), slow);
  const top = () => send(page).evaluate((button) => Math.round(button.getBoundingClientRect().top + window.scrollY));
  await row(page).click();
  await expect(page.getByText("Working out what it costs…")).toBeVisible({ timeout: 20_000 });
  await expect(send(page)).toHaveText(`Send $0.015 to ${THE}`);
  const before = await top();
  await expect(page.getByTestId("thank-fund-cost")).toBeVisible({ timeout: 20_000 });
  expect(await top()).toBe(before);
  await expect(send(page)).toBeEnabled();
  await page.unrouteAll({ behavior: "ignoreErrors" });

  // Shut and opened again, it asks the chain anew. The contract's own refusal, as a node that tried the calls answers it: said before the press, and nothing is asked.
  await row(page).click();
  await expect(send(page)).toHaveCount(0);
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
  await row(page).click();
  await expect(page.getByTestId("thank-fund-error")).toContainText("The contract refused it. Nothing was sent.", { timeout: 20_000 });
  await expect(send(page)).toBeDisabled();
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await row(page).click();
  await row(page).click();
  await expect(send(page)).toBeEnabled({ timeout: 20_000 });
  await expect(page.getByTestId("thank-fund-error")).toHaveCount(0);

  // Another account comes in while the row is open: it says whose it is, and asks nothing.
  await pickDevAccount(page, 3);
  await expect(page.getByTestId("thank-fund-error")).toContainText("Log in with the account you used for this hand.", { timeout: 20_000 });
  await expect(send(page)).toBeDisabled();
  expect(await givenBy("donations", handId)).toBe(0n);
});

test("a hand with no reward, and one in another token, have no row, under the receipt and on the raiser's page, and the helper's answer still says it was thanked", async ({ browser, page }) => {
  for (const options of [{ reward: "0" }, { token: "blacklist" }] as const) {
    const { handId, link } = await thanked(page, options);
    await page.waitForTimeout(3_000);
    await expect(page.getByTestId("thank-fund")).toHaveCount(0);
    await page.goto(`/my/raised/${handId}`);
    await expect(page.getByTestId("my-add-reward")).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(3_000);
    await expect(page.getByTestId("thank-fund")).toHaveCount(0);

    // The helper's device, with nobody in: a row, where there is one, stands for such a visitor too.
    const context = await browser.newContext(PHONE);
    const helper = await context.newPage();
    await helper.goto("/my/given");
    const [own, words] = [crypto.randomUUID(), "I have one, take it on Saturday."];
    await devicePut(helper, [{ store: "given", value: { id: own, hand: { chainId: stand.chainId, core: stand.core, handId: handId.toString() }, giveLink: link, words, answerSalt: `0x${"11".repeat(32)}`, at: Math.floor(Date.now() / 1000) } }]);
    await helper.goto(`/my/given/${own}`);
    await expect(helper.getByTestId("my-given-thanked")).toHaveText(THANKED, { timeout: 30_000 });
    await helper.waitForTimeout(3_000);
    await expect(helper.getByTestId("thank-fund")).toHaveCount(0);
    if ("reward" in options) await keep(helper, "20-helper-no-reward", "my-given-thanked");
    await context.close();
  }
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
    // The lens adds where the other half goes and how 👍 is counted.
    await expect(said(page)).toContainText(/(The other half will be counted for the helper|Signals counts half of the money to each side)\. 👍 is the square root of the whole dollars counted/);
    await funds.nth(1).click();
    await expect(page.getByTestId("thank-fund-pick-address")).toHaveAttribute("data-value", other);
    await expect(send(page)).toHaveText(`Send $0.05 to the fund ${short}`);
    // Shut and opened again, it starts from the first one, and the button says so.
    await row(page).click();
    await expect(send(page)).toHaveCount(0);
    await row(page).click();
    await expect(page.getByTestId("thank-fund-pick-address")).toHaveAttribute("data-value", FUND);
    await expect(send(page)).toHaveText(`Send $0.05 to ${THE}`);
    await funds.nth(1).click();
    await expect(send(page)).toHaveText(`Send $0.05 to the fund ${short}`);
    await expect(send(page)).toBeEnabled({ timeout: 20_000 });
    await keep(page, "10-two-funds", "thank-fund-pick");
    const before = await held(other);
    await send(page).click({ delay: HOLD_PRESS_MS });
    await expect(page.getByTestId("thank-fund-done")).toBeVisible({ timeout: 60_000 });
    expect(await held(other)).toBe(before + GIFT);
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
    await expect(send(page)).toHaveText(`Send $0.05 to ${THE}`);
    await expect(send(page)).toBeEnabled({ timeout: 20_000 });
    await send(page).click({ delay: HOLD_PRESS_MS });
    await expect(page.getByTestId("thank-fund-done")).toContainText(`Sent $0.05 to ${THE}.`, { timeout: 60_000 });
    expect(await held(FUND)).toBe(before.fund + GIFT);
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
    await expect(page.getByTestId("thank-fund-rail").locator("li").nth(2)).toContainText(`$0.05 to ${short}`);
    await expect(page.getByTestId("thank-fund-rail")).toContainText(`exactly $0.05 to go to ${short}`);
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
  expect((await marks(signer)).slice(1, 3)).toEqual([1n, 0n]);
  // A 👎 on that answer would stand on the same key, and /down says so.
  await raiser.goto(`/down/raised/${made.handId}`);
  await expect(raiser.getByTestId("down-against")).toContainText("It goes to the key they answered with, not to their address.", { timeout: 30_000 });

  // The helper's own page: nobody in, then in as the address that was paid. The key is gone either way.
  await helper.goto("/my/given");
  await helper.getByTestId("my-given-item").first().locator("a").click();
  await expect(helper.getByTestId("my-given-page")).toBeVisible();
  await expect(helper.getByTestId("my-given-thanked")).toHaveText(THANKED, { timeout: 30_000 });
  await helper.waitForTimeout(3_000);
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

test("less money than 1 % of the reward: a sentence stands in place of the form, with exactly that much the form comes, it goes again with the money, and then it sends", async ({ browser }) => {
  // Four cents are left once the $5 is in the hand.
  const [asking, helping] = [await newcomer(5n * USD + 40_000n), await newcomer(0n)];
  const { handId, link } = answered(asking, helping, "5");
  const { context, page } = await injected(browser, { as: asking });
  await thanks(page, link, true);
  await row(page).click();
  await expect(page.getByTestId("thank-fund-error")).toHaveText("You have $0.04, and it takes $0.05: 1 % of the reward.", { timeout: 20_000 });
  await expect(send(page)).toHaveCount(0);
  await expect(said(page)).toHaveCount(0);
  await keep(page, "16-four-cents", "thank-fund-error");
  await mint(asking.address, 10_000n);
  await expect(send(page)).toBeEnabled({ timeout: 20_000 });
  await expect(page.getByTestId("thank-fund-error")).toHaveCount(0);
  // The money leaves the account while the form stands open with its button ready.
  await sendAs(asking, { address: usd, abi: erc20Abi, functionName: "transfer", args: [account(0).address, GIFT] });
  await expect(page.getByTestId("thank-fund-error")).toHaveText("You have $0, and it takes $0.05: 1 % of the reward.", { timeout: 20_000 });
  await expect(send(page)).toHaveCount(0);
  await expect(said(page)).toHaveCount(0);
  await keep(page, "17-no-money", "thank-fund-error");
  await mint(asking.address, GIFT);
  await expect(send(page)).toBeEnabled({ timeout: 20_000 });
  await send(page).click({ delay: HOLD_PRESS_MS });
  await expect(page.getByTestId("thank-fund-done")).toContainText(`Sent $0.05 to ${THE}.`, { timeout: 60_000 });
  expect(await held(asking.address)).toBe(0n);
  expect(await givenBy("donations", handId)).toBe(GIFT);
  await context.close();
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

test("a small 👎 on the helper: the screen names the fund, says it is counted and does not show, and that is what the chain has", async ({ browser }) => {
  const [asking, helping] = [await newcomer(10n * USD), await newcomer(0n)];
  const { handId, link } = answered(asking, helping, "5");
  const { context, page } = await injected(browser, { oneByOne: true, as: asking });
  await thanks(page, link, true);
  await page.goto(`/down/raised/${handId}`);
  if (!(await page.getByTestId("shell-person-open").isVisible())) await comesIn(page);
  await expect(page.getByTestId("down-goes")).toHaveText(`The money goes to ${THE}. It doesn't come back.`, { timeout: 30_000 });
  await expect(page.getByTestId("down-fund")).toHaveCount(0);
  await expect(page.getByTestId("down-leaves")).toHaveAttribute("data-value", "0");
  await expect(page.getByTestId("down-leaves")).toContainText("$0.05 is counted against them. Their 👎 stays 0 until that reaches $1.");
  await keep(page, "11-down", "down-against");
  await expect(page.getByTestId("down-swipe")).toBeEnabled({ timeout: 20_000 });
  await page.getByTestId("down-swipe").click({ delay: HOLD_PRESS_MS });
  await expect(page.getByTestId("down-done")).toHaveAttribute("data-value", "0", { timeout: 60_000 });
  await expect(page.getByTestId("down-done")).toContainText("$0.05 is counted against them. Their 👎 stays 0 until that reaches $1.");
  await keep(page, "12-down-done", "down-done");
  expect(await read<bigint>("downed", [helping.address])).toBe(50_000n);
  await context.close();
});
