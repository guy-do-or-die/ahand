/**
 * What a thanked hand's sides can still leave in AHandSignals (apps/web/src/screens/thank/Donate.tsx):
 * money to a fund (`donate`), or 🙏 and 🙌 alone where no money can be sent (`mintThank`, `mintGive`), in a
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
 * - a hand with no reward, and a hand in another token: the same row for 🙏 and 🙌 alone, on either side, whoever
 *   comes first, and never two rows; somebody else records them, a lost answer, a reload;
 * - more than one fund: chosen by name, or by a short address when the configuration has no name;
 *   the chosen one taken off the list, before the press and between the steps: no other takes its place;
 * - a fund that gets its money through somebody else: both are named wherever the fund is, on /down too;
 * - an answer confirmed by a one-time key: its helper is asked nothing, its raiser reads whose the marks are;
 * - a small phone: what was sent, and the row just opened, are in the window;
 * - a person with less money than 1 % of the reward, with exactly that, and with none once the form stood open;
 * - the Hands that take no 👎: in another token, and with no reward;
 * - ✋, 🤝 and 🙏 waiting in the person's own sheet, and on a second browser of the account that keeps
 *   no answer and no pass: 🙏 from the raise's record the sheet reads, 🤝 from the thanked route.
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
import { deviceAll, devicePut, handKey } from "../lib/feat-my/store";
import { BATCH_WALLET_NAME, injectBatchWallet, type BatchWallet, logInFrom } from "../lib/feat-raise/batch-wallet";
import { craft, shakenAndGiven } from "../lib/feat-thank/fixtures";
import { compose, copied } from "../lib/feat-raise/raise";
import { holdDown } from "../lib/people";
import { allowClipboard } from "../lib/clipboard";
import { lensOn } from "../lib/lens";
import { abiOf, balanceOf, pauseBlocks, resumeBlocks, rpc, type Rpc } from "../lib/rpc";
import { readStand, runProgram, standFile, standSlot, tokenOf, type StandInfo } from "../lib/stand";
import { HOLD_PRESS_MS, hold } from "../lib/ways";

test.describe.configure({ mode: "serial" });
test.setTimeout(150_000);

const USD = 1_000_000n;
/** What the row sends from a hand of $5, as most here are: 1 % of it. Half of it is counted to each side. */
const GIFT = 50_000n;
const RAISER = account(1);
/** The line of what leaves. */
const ONCE = "1 % of the reward, once. It doesn't come back.";
/** What the helper's own answer says once the hand was thanked for it. */
const THANKED = "The raiser thanked you for this answer.";
/** The stand's fund (infra/stand/stand.ts STAND_FUND), and the one named there that gets its money through somebody else, which the stand does not list. */
const FUND = account(8).address;
const THROUGH = account(9).address;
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
const lens = (page: Page) => page.getByTestId("thank-fund-lens");
/** The open row says these lines before the press, and no more. */
const says = (page: Page, ...lines: string[]) => expect(said(page).locator("p")).toHaveText(lines);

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
  // The row reads all six Signals, in the order of their ids.
  const six = await read<bigint[]>("balanceOfBatch", [[who, who, who, who, who, who], [1n, 2n, 3n, 4n, 5n, 6n]]);
  await expect(page.getByTestId("shell-person-signals")).toHaveAttribute("data-value", six.join(","), { timeout: 20_000 });
  // It has its six places whatever is held: a count is found where it always is.
  await expect(page.getByTestId("shell-person-signals").locator("[data-signal]")).toHaveText(["👍", "👎", "✋", "🤝", "🙌", "🙏"].map((hand) => new RegExp(hand)));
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
    await logInFrom(page, page.getByTestId("thank-swipe"));
  } else await pickDevAccount(page, 1);
  const swipe = page.getByTestId("thank-swipe");
  await expect(swipe).toBeEnabled({ timeout: 30_000 });
  // A page still filling in (the wallet back by itself after the load, smoke/back.spec.ts) can
  // move the pinned button into the page's flow under a press: nothing was sent, and the button
  // stands enabled at rest. It is held again then, and only then.
  await expect(async () => {
    if ((await page.getByTestId("thank-done").count()) > 0 || !(await swipe.isEnabled())) return;
    await hold(swipe);
    await expect(page.getByTestId("thank-done").or(swipe.and(page.locator(":disabled")))).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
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

/**
 * The person whose wallet is in this browser logs in with it: where the screen asks, else by its own
 * way in, else by the header's. A reload keeps them in (smoke/back.spec.ts): someone back is left as they are.
 */
async function comesIn(page: Page): Promise<void> {
  const option = page.getByTestId("kit-connect-option").filter({ hasText: BATCH_WALLET_NAME });
  const own = page.getByTestId("connect-wallet").first();
  const header = page.getByTestId("shell-log-in");
  const back = page.getByTestId("shell-person-open");
  await option.or(own).or(header).or(back).first().waitFor({ timeout: 15_000 });
  if ((await back.isVisible()) && !(await option.isVisible()) && !(await own.isVisible())) return;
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

/** The helper's own answer as their device keeps one passed on by hand: its page, in this browser. */
async function ownAnswer(page: Page, { handId, link }: { handId: bigint; link: string }): Promise<void> {
  await page.goto("/my/given");
  const id = crypto.randomUUID();
  await devicePut(page, [{ store: "given", value: { id, hand: { chainId: stand.chainId, core: stand.core, handId: handId.toString() }, giveLink: link, words: "I have one, take it on Saturday.", answerSalt: `0x${"11".repeat(32)}`, at: Math.floor(Date.now() / 1000) } }]);
  await page.goto(`/my/given/${id}`);
  await expect(page.getByTestId("my-given-thanked")).toHaveText(THANKED, { timeout: 30_000 });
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
  await expect(row(raiser)).toContainText(`Send money to ${THE}`, { timeout: 20_000 });
  // It says what the money is for on the row itself, and once open which fund this is.
  await expect(raiser.getByTestId("thank-fund-why")).toHaveText("toward 👍");
  await expect(row(raiser)).toHaveAttribute("aria-expanded", "false");
  await expect(send(raiser)).toHaveCount(0);
  await keep(raiser, "1-after-the-thank", "thank-fund-row");

  const before = { fund: await held(FUND), money: await held(asking.address) };
  await opens(raiser, "🙏 | 🙌");
  await says(raiser, ONCE, "🙏 for you, 🙌 for the helper.");
  await expect(raiser.getByTestId("thank-fund-about")).toHaveText("A stand's own fund: the money goes to a test account.");
  await expect(raiser.getByTestId("thank-fund-toward")).toHaveText("After this: $0.025 of $1 to your next 👍");
  await expect(send(raiser)).toHaveText("Send $0.05");
  await expect(raiser.getByTestId("thank-fund")).toHaveAttribute("data-value", "money");
  await expect(lens(raiser)).toHaveCount(0);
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
  // No 👍 from so little, and how far the first one is stands under what was sent.
  await expect(raiser.getByTestId("thank-fund-next")).toHaveText("$0.025 of $1 to the next 👍");
  const steps = await raiser.evaluate(() => (window as unknown as { __steps: string[] }).__steps);
  expect([...new Set(steps.map((one) => one.split(":")[0]))].slice(0, 3)).toEqual(["0/3", "1/3", "2/3"]);
  await keep(raiser, "3-sent", "thank-fund-done");

  expect(await held(FUND)).toBe(before.fund + GIFT);
  expect(await held(asking.address)).toBe(before.money - GIFT);
  expect(await marks(asking.address)).toEqual([1n, 0n, 0n, 0n]);
  expect(await marks(helping.address)).toEqual([0n, 1n, 0n, 0n]);
  expect(await read<bigint>("counted", [asking.address])).toBe(GIFT / 2n);
  await sheetShows(raiser, asking.address);
  await expect(raiser.getByTestId("shell-person-up-next")).toHaveText("$0.025 of $1");
  if (shots) await raiser.screenshot({ path: join(shots, "3-sheet.png") });
  await shutSheet(raiser);

  // The helper's own side, from the page of its own answer: as much again, counted to it alone.
  await helper.goto("/my/given");
  await helper.getByTestId("my-given-item").first().locator("a").click();
  if (!(await helper.getByTestId("shell-person-open").isVisible())) await comesIn(helper);
  await expect(row(helper)).toContainText(`Send money to ${THE}`, { timeout: 30_000 });
  await keep(helper, "4-helper", "thank-fund-row");
  await opens(helper, " | ");
  // Its 🙌 stands already, and the raiser's marks are not its business.
  await says(helper, ONCE);
  await expect(helper.getByTestId("my-given-thanked")).toHaveText(THANKED);
  await expect(send(helper)).toHaveText("Send $0.05");
  await keep(helper, "5-helper-open", "thank-fund-marks");
  await lensOn(helper);
  await expect(lens(helper)).toHaveText("Half of it, $0.025, is counted for you, and half for nobody.");
  // What the sum brings this side to stands in the form itself, beside the 👍 it goes toward.
  await expect(helper.getByTestId("thank-fund-toward")).toHaveText("After this: $0.05 of $1 to your next 👍");
  await helper.getByTestId("shell-lens").click();
  await expect(lens(helper)).toHaveCount(0);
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
  await opens(page, "🙏 👍 | 🙌 👍");
  await says(page, ONCE, "🙏 👍 for you, 🙌 👍 for the helper.");
  await expect(send(page)).toHaveText("Send $2");
  await keep(page, "9-two-hundred", "thank-fund-marks");
  // The helper, before anything is recorded: its own marks and nobody else's. It leaves the row as it is.
  const { context: other, page: helper } = await injected(browser, { as: helping });
  await ownAnswer(helper, { handId, link });
  await comesIn(helper);
  await opens(helper, "🙌 👍 | ");
  await says(helper, ONCE, "🙌 👍 for you.");
  await keep(helper, "9-two-hundred-helper", "thank-fund-marks");
  await other.close();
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
  await expect(row(page)).toContainText(`Send money to ${THE}`, { timeout: 30_000 });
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
  await expect(said(page)).toHaveAttribute("data-value", /^(👍( \+\d+)?)? \| (👍( \+\d+)?)?$/, { timeout: 20_000 });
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
  // The injected wallet comes back after the reload by itself; where it has not yet, the press opens the way in and sends nothing.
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
  await expect(said(page)).toHaveAttribute("data-value", /^🙏.* \| 🙌/, { timeout: 20_000 });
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
  await expect(page.getByText("Working out what it costs")).toBeVisible({ timeout: 20_000 });
  await expect(send(page)).toHaveText("Send $0.015");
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

/** The one row is for the marks alone, shut until it is pressed; open it says this one line, the cost and the button. */
async function opensMarks(page: Page, label: string, line: string): Promise<void> {
  await expect(row(page)).toHaveCount(1, { timeout: 30_000 });
  await expect(row(page)).toHaveText(label);
  await expect(row(page)).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByTestId("thank-fund")).toHaveAttribute("data-value", "signals");
  await row(page).click();
  await says(page, line);
  await expect(page.getByTestId("thank-fund-pick")).toHaveCount(0);
  await expect(page.getByTestId("thank-fund-cost")).toContainText("$", { timeout: 20_000 });
  await expect(send(page)).toHaveText("Record");
  await expect(send(page)).toBeEnabled();
}

test("a hand with no reward: the raiser records 🙏 and 🙌 for the cost alone, and nothing is left for the helper to record", async ({ browser }) => {
  const [asking, helping] = [await newcomer(USD), await newcomer(0n)];
  const given = answered(asking, helping, "0");
  const { context, page, wallet } = await injected(browser, { as: asking });
  await thanks(page, given.link, true);
  const fund = await held(FUND);
  await opensMarks(page, "Record 🙏 and 🙌", "🙏 for you, 🙌 for the helper. No money moves.");
  await keep(page, "20-free-open", "thank-fund-marks");
  // Recording is for good too: a tap does nothing.
  await send(page).click();
  await expect(send(page)).toContainText("Hold to confirm");
  await expect(send(page)).toHaveAttribute("data-hold", "idle");
  const before = wallet.asked("eth_sendTransaction");
  await send(page).click({ delay: HOLD_PRESS_MS });
  await expect(page.getByTestId("thank-fund-done")).toHaveText("Recorded: 🙏 and 🙌.", { timeout: 60_000 });
  await expect(page.getByTestId("thank-fund-done")).toHaveAttribute("role", "status");
  await expect(row(page)).toHaveCount(0);
  await keep(page, "21-free-recorded", "thank-fund-done");
  expect(wallet.asked("eth_sendTransaction")).toBe(before + 1);
  expect(await marks(asking.address)).toEqual([1n, 0n, 0n, 0n]);
  expect(await marks(helping.address)).toEqual([0n, 1n, 0n, 0n]);
  expect(await held(asking.address)).toBe(USD);
  expect(await held(FUND)).toBe(fund);
  // Later there is nothing to ask, and nothing is said.
  await page.goto(`/my/raised/${given.handId}`);
  await expect(page.locator('article[data-state="thanked"]')).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(3_000);
  await expect(page.getByTestId("thank-fund")).toHaveCount(0);
  await expect(page.getByTestId("thank-fund-done")).toHaveCount(0);
  await context.close();

  const { context: other, page: helper } = await injected(browser, { as: helping });
  await ownAnswer(helper, given);
  await helper.waitForTimeout(3_000);
  await expect(helper.getByTestId("thank-fund")).toHaveCount(0);
  await expect(helper.getByTestId("thank-fund-done")).toHaveCount(0);
  await other.close();
});

test("a hand with no reward, the helper first: it records its own 🙌, and the raiser is then offered 🙏 alone", async ({ browser }) => {
  const [asking, helping] = [await newcomer(0n), await newcomer(0n)];
  const given = answered(asking, helping, "0");
  const { context, page } = await injected(browser, { as: asking });
  await thanks(page, given.link, true);
  await expect(row(page)).toHaveText("Record 🙏 and 🙌", { timeout: 30_000 });

  const { context: other, page: helper } = await injected(browser, { as: helping });
  await ownAnswer(helper, given);
  // With nobody in, the row stands, and the press opens the way in.
  await expect(row(helper)).toHaveText("Record 🙌", { timeout: 30_000 });
  if (!(await helper.getByTestId("shell-person-open").isVisible())) await comesIn(helper);
  await opensMarks(helper, "Record 🙌", "🙌 for you. No money moves.");
  await keep(helper, "22-free-helper-open", "thank-fund-marks");
  await send(helper).click({ delay: HOLD_PRESS_MS });
  await expect(helper.getByTestId("thank-fund-done")).toHaveText("Recorded: 🙌.", { timeout: 60_000 });
  await expect(helper.getByTestId("my-given-thanked")).toHaveText(THANKED);
  await keep(helper, "23-free-helper-recorded", "thank-fund-done");
  expect(await marks(helping.address)).toEqual([0n, 1n, 0n, 0n]);
  expect(await marks(asking.address)).toEqual([0n, 0n, 0n, 0n]);
  await other.close();

  // On the raiser's page of the hand the row says what is left.
  await page.goto(`/my/raised/${given.handId}`);
  await expect(row(page)).toBeVisible({ timeout: 30_000 });
  if (!(await page.getByTestId("shell-person-open").isVisible())) await comesIn(page);
  await opensMarks(page, "Record 🙏", "🙏 for you. No money moves.");
  await send(page).click({ delay: HOLD_PRESS_MS });
  await expect(page.getByTestId("thank-fund-done")).toHaveText("Recorded: 🙏 and 🙌.", { timeout: 60_000 });
  expect(await marks(asking.address)).toEqual([1n, 0n, 0n, 0n]);
  expect(await marks(helping.address)).toEqual([0n, 1n, 0n, 0n]);
  await context.close();
});

test("a hand in another token: the marks alone, on both sides; under the lens what recording tells of the title; and when somebody else records them meanwhile, nothing is asked", async ({ browser, page }) => {
  const [asker, helper] = [RAISER.address, account(4).address];
  const before = { asker: await marks(asker), helper: await marks(helper) };
  const { handId, link } = await thanked(page, { token: "blacklist" });
  await opensMarks(page, "Record 🙏 and 🙌", "🙏 for you, 🙌 for the helper. No money moves.");
  await expect(lens(page)).toHaveCount(0);
  await lensOn(page);
  await expect(lens(page)).toHaveText("Recording the thank leaves a fingerprint of this hand's title on the network for good. Whoever guesses the title can check the guess.");
  await page.getByTestId("shell-lens").click();

  // The helper's device with nobody in: the same one row.
  const device = await browser.newContext(PHONE);
  const other = await device.newPage();
  await ownAnswer(other, { handId, link });
  await expect(row(other)).toHaveText("Record 🙌", { timeout: 30_000 });
  await expect(row(other)).toHaveCount(1);

  const nonce = await chain.client.getTransactionCount({ address: asker });
  runProgram("tests/e2e/lib/feat-thank/mint.ts", [link, "--signals", signals, "--slot", String(standSlot())]);
  await expect(page.getByTestId("thank-fund-done")).toHaveText("Recorded: 🙏 and 🙌.", { timeout: 20_000 });
  await expect(row(page)).toHaveCount(0);
  // Shut, the helper's row goes with nothing said.
  await expect(row(other)).toHaveCount(0, { timeout: 20_000 });
  await expect(other.getByTestId("thank-fund-done")).toHaveCount(0);
  expect(await chain.client.getTransactionCount({ address: asker })).toBe(nonce);
  expect((await marks(asker))[0]).toBe(before.asker[0]! + 1n);
  expect((await marks(helper))[1]).toBe(before.helper[1]! + 1n);
  await device.close();
});

test("the marks alone, with the wallet's answer lost, and with the page left while they are on their way: found, said once, and never asked twice", async ({ browser }) => {
  const [asking, helping] = [await newcomer(0n), await newcomer(0n)];
  const { context, page, wallet } = await injected(browser, { as: asking });
  const ready = async (link: string) => {
    await thanks(page, link, true);
    await row(page).click();
    await expect(send(page)).toBeEnabled({ timeout: 20_000 });
    return wallet.asked("eth_sendTransaction");
  };

  const first = answered(asking, helping, "0");
  let before = await ready(first.link);
  await pauseBlocks(chain);
  wallet.lose("eth_sendTransaction", { code: -32603, message: "Internal JSON-RPC error." });
  await send(page).click({ delay: HOLD_PRESS_MS });
  await expect(page.getByTestId("thank-fund-unknown")).toHaveAttribute("data-value", "lost", { timeout: 20_000 });
  await expect(send(page)).toBeDisabled();
  await resumeBlocks(chain);
  await expect(page.getByTestId("thank-fund-done")).toHaveText("Recorded: 🙏 and 🙌.", { timeout: 60_000 });
  expect(wallet.asked("eth_sendTransaction")).toBe(before + 1);
  expect(await marks(asking.address)).toEqual([1n, 0n, 0n, 0n]);

  // The helper's own, left while it is on its way.
  const second = answered(asking, helping, "0");
  await thanks(page, second.link, true);
  await context.close();
  const { context: other, page: helper, wallet: own } = await injected(browser, { as: helping });
  await ownAnswer(helper, second);
  await comesIn(helper);
  await row(helper).click();
  await expect(send(helper)).toBeEnabled({ timeout: 20_000 });
  before = own.asked("eth_sendTransaction");
  await pauseBlocks(chain);
  await send(helper).click({ delay: HOLD_PRESS_MS });
  await expect(helper.getByTestId("thank-fund-rail")).toHaveAttribute("data-phase", "watching", { timeout: 20_000 });
  await helper.reload();
  await expect(helper.getByTestId("thank-fund-unknown")).toHaveAttribute("data-value", "on-its-way", { timeout: 30_000 });
  await expect(send(helper)).toBeDisabled();
  await resumeBlocks(chain);
  await expect(helper.getByTestId("thank-fund-done")).toHaveText("Recorded: 🙌.", { timeout: 60_000 });
  expect(own.asked("eth_sendTransaction")).toBe(before + 1);
  expect(await marks(helping.address)).toEqual([0n, 2n, 0n, 0n]);
  await other.close();
});

test("the marks alone, with the receipt late: the chain has them, and until the end is known the page says what it said at the press", async ({ browser }) => {
  const [asking, helping] = [await newcomer(0n), await newcomer(0n)];
  const given = answered(asking, helping, "0");
  const { context, page } = await injected(browser, { as: asking });
  await thanks(page, given.link, true);
  const { context: other, page: helper } = await injected(browser, { as: helping });
  await ownAnswer(helper, given);
  await comesIn(helper);

  for (const { at, who, has, line, end } of [
    { at: helper, who: helping, has: [0n, 1n, 0n, 0n], line: "🙌 for you. No money moves.", end: "Recorded: 🙌." },
    { at: page, who: asking, has: [1n, 0n, 0n, 0n], line: "🙏 for you. No money moves.", end: "Recorded: 🙏 and 🙌." },
  ]) {
    await row(at).click();
    await says(at, line);
    await expect(send(at)).toBeEnabled({ timeout: 20_000 });
    let late = true;
    let asked = 0;
    await at.route((url) => url.href.startsWith(stand.rpc), async (route) => {
      const question = route.request().postDataJSON() as { id: number; method: string } | { id: number; method: string }[] | null;
      const about = [question].flat().filter((one) => one?.method === "eth_getTransactionReceipt").map((one) => one!.id);
      if (!late || about.length === 0) return route.continue();
      asked += 1;
      const response = await route.fetch();
      const body = (await response.json()) as { id: number } | { id: number }[];
      const held = [body].flat().map((answer) => (about.includes(answer.id) ? { jsonrpc: "2.0", id: answer.id, result: null } : answer));
      return route.fulfill({ response, json: Array.isArray(body) ? held : held[0] });
    });
    await send(at).click({ delay: HOLD_PRESS_MS });
    await expect.poll(() => marks(who.address), { timeout: 20_000 }).toEqual(has);
    // Several blocks of the stand, each read by the page.
    await at.waitForTimeout(4_000);
    expect(asked).toBeGreaterThan(0);
    await expect(at.getByTestId("thank-fund-rail")).toHaveAttribute("data-phase", "watching");
    await expect(at.getByTestId("thank-fund-error")).toHaveCount(0);
    await says(at, line);
    await expect(at.getByTestId("thank-fund-cost")).toContainText("$");
    late = false;
    await expect(at.getByTestId("thank-fund-done")).toHaveText(end, { timeout: 60_000 });
    await at.unrouteAll({ behavior: "ignoreErrors" });
  }
  await context.close();
  await other.close();
});

/** A second fund on the stand's list while `run` goes, one nobody named unless it is given; afterwards the stand lists one again. `off` takes it off earlier. */
async function withSecondFund(run: (other: Address, off: () => Promise<void>) => Promise<void>, other: Address = privateKeyToAccount(generatePrivateKey()).address): Promise<void> {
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
    await expect(row(page)).toContainText("Send money to a fund", { timeout: 20_000 });
    await row(page).click();
    const funds = page.getByTestId("thank-fund-pick");
    await expect(funds).toHaveCount(2);
    await expect(funds.nth(0)).toHaveText(NAME);
    await expect(funds.nth(1)).toHaveText(short);
    // Nothing is written over the chips; a screen reader hears what is chosen.
    await expect(page.getByRole("radiogroup", { name: "Where the money goes" })).toBeVisible();
    await expect(page.getByTestId("thank-fund")).not.toContainText("Where the money goes");
    await expect(page.getByTestId("thank-fund-pick-address")).toContainText(FUND);
    // The lens adds how the sum is shared. How far it brings the 👍 stands in the form for everyone.
    await expect(lens(page)).toContainText(/^Half of it, \$0\.025, is counted for you, and half for the helper\./);
    await expect(lens(page)).not.toContainText("next 👍");
    await expect(page.getByTestId("thank-fund-toward")).toHaveText(/^After this: \$[\d.]+ of \$\d+ to your next 👍$/);
    await funds.nth(1).click();
    await expect(page.getByTestId("thank-fund-pick-address")).toHaveAttribute("data-value", other);
    await expect(funds.nth(1)).toHaveAttribute("aria-checked", "true");
    await expect(send(page)).toHaveText("Send $0.05");
    // Shut and opened again, it starts from the first one.
    await row(page).click();
    await expect(send(page)).toHaveCount(0);
    await row(page).click();
    await expect(page.getByTestId("thank-fund-pick-address")).toHaveAttribute("data-value", FUND);
    await expect(funds.nth(0)).toHaveAttribute("aria-checked", "true");
    await funds.nth(1).click();
    await expect(send(page)).toBeEnabled({ timeout: 20_000 });
    await keep(page, "10-two-funds", "thank-fund-pick");
    const before = await held(other);
    await send(page).click({ delay: HOLD_PRESS_MS });
    await expect(page.getByTestId("thank-fund-done")).toContainText(`Sent $0.05 to the fund ${short}.`, { timeout: 60_000 });
    expect(await held(other)).toBe(before + GIFT);
  });
});

test("a fund that gets its money through somebody else: both are named on the chip, in what was sent and on /down, and the lens says who takes a fee", async ({ page }) => {
  const both = "the Test Relief fund via Test Desk";
  await withSecondFund(async () => {
    const { handId } = await thanked(page);
    await row(page).click();
    const chip = page.getByTestId("thank-fund-pick").nth(1);
    await expect(chip).toHaveText("Test Relief via Test Desk");
    await chip.click();
    await lensOn(page);
    await expect(page.getByTestId("thank-fund-pick-address")).toContainText(THROUGH);
    await expect(page.getByTestId("thank-fund-pick-address")).toContainText("Test Desk receives the money, takes its fee and passes the rest on.");
    await page.getByTestId("thank-fund-pick").nth(0).click();
    await expect(page.getByTestId("thank-fund-pick-address")).toHaveText(FUND);
    await page.getByTestId("shell-lens").click();
    await chip.click();
    const before = await held(THROUGH);
    await expect(send(page)).toBeEnabled({ timeout: 20_000 });
    await send(page).click({ delay: HOLD_PRESS_MS });
    await expect(page.getByTestId("thank-fund-done")).toContainText(`Sent $0.05 to ${both}.`, { timeout: 60_000 });
    expect(await held(THROUGH)).toBe(before + GIFT);

    await page.goto(`/down/raised/${handId}`);
    await page.getByTestId("down-fund").nth(1).click({ timeout: 30_000 });
    await expect(page.getByTestId("down-goes")).toHaveText(`The money goes to ${both}. It doesn't come back.`);
  }, THROUGH);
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
    await expect(row(page)).toContainText(`Send money to ${THE}`);
    await expect(send(page)).toHaveText("Send $0.05");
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

for (const reward of ["5", "0"]) {
  test(`an answer confirmed by a one-time key to a hand of $${reward}: the helper is asked nothing, and under the lens the raiser reads whose the helper's Signals are`, async ({ browser, baseURL }) => {
    await noAllowance(1);
    const made = craft<{ handId: string; address: string }>("raise", "--reward", reward);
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
    // The helper's own page, with its 🙌 still to be recorded: nobody in, then in as the address that was paid. The key is gone either way.
    await helper.goto("/my/given");
    await helper.getByTestId("my-given-item").first().locator("a").click();
    await expect(helper.getByTestId("my-given-page")).toBeVisible();
    await expect(helper.getByTestId("my-given-thanked")).toHaveText(THANKED, { timeout: 30_000 });
    await helper.waitForTimeout(3_000);
    await expect(row(helper)).toHaveCount(0);
    await pickDevAccount(helper, 5);
    await helper.waitForTimeout(2_000);
    await expect(helper.getByTestId("thank-fund")).toHaveCount(0);
    const before = await marks(payee);
    await row(raiser).click();
    // The helper is not named, and under the lens it is said where those marks go.
    await says(raiser, ...(reward === "0" ? ["🙏 for you. No money moves."] : [ONCE, "🙏 for you."]));
    await lensOn(raiser);
    await expect(lens(raiser)).toContainText("The helper's Signals go to the key they answered with.");
    await raiser.getByTestId("shell-lens").click();
    await keep(raiser, `14-one-time-key-${reward}`, "thank-fund-marks");
    await send(raiser).click({ delay: HOLD_PRESS_MS });
    await expect(raiser.getByTestId("thank-fund-done")).toBeVisible({ timeout: 60_000 });
    expect(await marks(payee)).toEqual(before);
    expect((await marks(signer)).slice(1, 3)).toEqual([1n, 0n]);
    if (reward === "5") {
      // A 👎 on that answer would stand on the same key, and /down says so.
      await raiser.goto(`/down/raised/${made.handId}`);
      await expect(raiser.getByTestId("down-against")).toContainText("It goes to the key they answered with, not to their address.", { timeout: 30_000 });
    }
    await helperDevice.close();
    await raiserDevice.close();
  });
}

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
  await expect(page.locator('article[data-state="thanked"]')).toBeVisible({ timeout: 20_000 });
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

test("a ✋ waits in the raiser's own sheet: the disc says how many, a press on it records them, and Signals holds them", async ({ page }) => {
  // A hand of account 1 nobody recorded a ✋ for.
  const made = shakenAndGiven({ reward: "5" });
  expect(await read<boolean>("raiseMinted", [made.handId])).toBe(false);
  const raises = async () => (await read<bigint[]>("balanceOfBatch", [[RAISER.address], [1n]]))[0]!;
  const before = await raises();

  await page.goto("/");
  await pickDevAccount(page, 1);
  await page.getByTestId("shell-person-open").click();
  const row = page.getByTestId("shell-person-signals");
  const disc = row.locator('[data-signal="✋"]');
  // Nothing is sent by itself: the disc carries a small figure, and nothing under the row asks for anything.
  await expect(disc.locator(".ah-signal__more")).toHaveText(/^\+\d+$/, { timeout: 30_000 });
  await expect(page.getByTestId("shell-person-signal-said")).toHaveCount(0);
  if (shots) await page.screenshot({ path: `${shots}/20-raise-waits.png` });
  const count = Number((await disc.locator(".ah-signal__more").innerText()).slice(1));
  expect(count).toBeGreaterThan(0);
  const waiting = page.getByTestId("shell-person-raise-waiting");
  // The test account's wallet asks about each call apart, so a press asks for three at most; the rest wait for the next.
  const batch = Math.min(count, 3);
  // The press on the disc is the recording: no line with a button comes first.
  await disc.click();
  if (shots) await page.screenshot({ path: `${shots}/21-raise-line.png` });
  await expect(page.getByTestId("shell-person-raise-taken")).toHaveText(`Recorded: ${batch}.`, { timeout: 45_000 });
  await expect.poll(raises, { timeout: 20_000 }).toBe(before + BigInt(batch));
  await expect(disc.locator(".ah-signal__count")).toHaveText(String(before + BigInt(batch)), { timeout: 20_000 });
  if (shots) await page.screenshot({ path: `${shots}/22-raise-recorded.png` });
  if (count <= 3) {
    expect(await read<boolean>("raiseMinted", [made.handId])).toBe(true);
    await expect(disc.locator(".ah-signal__more")).toHaveCount(0);
    await expect(waiting).toHaveCount(0);
  }
});

test("a 🤝 waits in the sheet of the one who passed a thanked hand on: the disc says how many, a press on it takes them, and Signals holds them", async ({ browser, page }) => {
  // A hand of account 1 passed on by account 2, answered by account 4 and thanked.
  const { handId } = await thanked(page);
  const SHAKER = account(2);
  expect(await read<boolean>("shakeMinted", [handId, SHAKER.address])).toBe(false);
  const shakes = async () => (await read<bigint[]>("balanceOfBatch", [[SHAKER.address], [2n]]))[0]!;
  const before = await shakes();

  const context = await browser.newContext(PHONE);
  const theirs = await context.newPage();
  await theirs.goto("/");
  // The device's own record of the pass: read before the chain's thanked routes, so it is among the first taken.
  await devicePut(theirs, [{ store: "shaken", value: { id: `fund-shaken-${handId}`, hand: handKey(stand.chainId, stand.core, handId), chainId: stand.chainId, core: stand.core, handId: handId.toString(), position: 0, payee: SHAKER.address } }]);
  await theirs.reload();
  await pickDevAccount(theirs, 2);
  await theirs.getByTestId("shell-person-open").click();
  const disc = theirs.getByTestId("shell-person-signals").locator('[data-signal="🤝"]');
  await expect(disc.locator(".ah-signal__more")).toHaveText(/^\+\d+$/, { timeout: 30_000 });
  await expect(theirs.getByTestId("shell-person-signal-said")).toHaveCount(0);
  if (shots) await theirs.screenshot({ path: `${shots}/23-shake-waits.png` });
  const count = Number((await disc.locator(".ah-signal__more").innerText()).slice(1));
  expect(count).toBeGreaterThan(0);
  const batch = Math.min(count, 3);
  await disc.click();
  if (shots) await theirs.screenshot({ path: `${shots}/24-shake-line.png` });
  await expect(theirs.getByTestId("shell-person-shake-taken")).toHaveText(`Recorded: ${batch}.`, { timeout: 45_000 });
  await expect.poll(shakes, { timeout: 20_000 }).toBe(before + BigInt(batch));
  await expect(disc.locator(".ah-signal__count")).toHaveText(String(before + BigInt(batch)), { timeout: 20_000 });
  if (shots) await theirs.screenshot({ path: `${shots}/25-shake-recorded.png` });
  if (count <= 3) {
    expect(await read<boolean>("shakeMinted", [handId, SHAKER.address])).toBe(true);
    await expect(disc.locator(".ah-signal__more")).toHaveCount(0);
  }
  await context.close();
});

test("a 🙏 waits in the raiser's own sheet after a thank with nothing sent to a fund: a press on the disc mints it with the helper's 🙌, and a browser that has neither the raise's record nor one of the hand's answers is offered nothing", async ({ browser }) => {
  const [asking, helping] = [await newcomer(10n * USD), await newcomer(0n)];
  const { handId, link } = answered(asking, helping, "5");
  const { context, page } = await injected(browser, { as: asking });
  // The thank keeps the answer on this device, and records nothing in Signals by itself.
  await thanks(page, link, true);
  expect((await read<readonly [Address, boolean]>("minted", [handId]))[0]).toBe("0x0000000000000000000000000000000000000000");

  // The hand has data, so its 🙏 takes the hand's whole list, which the raise's record or a kept answer
  // holds. This hand was raised outside the app, so the account has no record of it, and this browser
  // keeps no answer.
  const bare = await injected(browser, { as: asking });
  await bare.page.goto("/");
  await comesIn(bare.page);
  await bare.page.getByTestId("shell-person-open").click();
  await expect(bare.page.getByTestId("shell-person-signals")).toHaveAttribute("data-value", /\d/, { timeout: 30_000 });
  await expect(bare.page.getByTestId("shell-person-signals").locator('[data-signal="✋"] .ah-signal__more')).toHaveText("+1", { timeout: 30_000 });
  await expect(bare.page.getByTestId("shell-person-signals").locator('[data-signal="🙏"] .ah-signal__more')).toHaveCount(0);
  await bare.context.close();

  await page.goto("/");
  await comesIn(page);
  await page.getByTestId("shell-person-open").click();
  const disc = page.getByTestId("shell-person-signals").locator('[data-signal="🙏"]');
  await expect(disc.locator(".ah-signal__more")).toHaveText("+1", { timeout: 30_000 });
  await expect(page.getByTestId("shell-person-signal-said")).toHaveCount(0);
  if (shots) await page.screenshot({ path: `${shots}/26-thank-waits.png` });
  await disc.click();
  await expect(page.getByTestId("shell-person-thank-taken")).toHaveText("Recorded: 1.", { timeout: 45_000 });
  await expect.poll(async () => (await marks(asking.address))[0], { timeout: 20_000 }).toBe(1n);
  expect((await marks(helping.address))[1]).toBe(1n);
  expect((await read<readonly [Address, boolean]>("minted", [handId]))[0]).toBe(asking.address);
  await expect(disc.locator(".ah-signal__count")).toHaveText("1", { timeout: 20_000 });
  await expect(disc.locator(".ah-signal__more")).toHaveCount(0);
  await expect(page.getByTestId("shell-person-thank-waiting")).toHaveCount(0);
  if (shots) await page.screenshot({ path: `${shots}/27-thank-recorded.png` });
  await context.close();
});

test("a second browser of the account, with no answer kept and no pass of its own, is offered the 🙏 and the 🤝 once its sheet opens", async ({ browser }) => {
  test.setTimeout(240_000);
  const [asking, helping] = [await newcomer(20n * USD), await newcomer(0n)];
  const title = `Who restores a cello bow ${Date.now() % 1_000_000}`;
  // The second browser was here before, when the account had one other hand: its unlock is kept, and what the account had then is all it read.
  raisedBy(asking, "0");
  const later = await injected(browser, { as: asking });
  const before = await later.context.newPage();
  await before.goto("/my/raised");
  await comesIn(before);
  await before.getByTestId("my-unlock").click({ timeout: 20_000 });
  await expect(before.getByTestId("my-unlock")).toHaveAttribute("data-value", "unlocked", { timeout: 20_000 });
  await before.close();
  await later.page.close();

  // The first browser raises a hand with words, and its record goes to the account's other devices.
  const first = await injected(browser, { as: asking });
  await allowClipboard(first.context);
  await first.page.goto("/raise");
  await comesIn(first.page);
  await compose(first.page, { title, details: "Horsehair, a Pernambuco stick.", reward: "5", mode: "hidden" });
  await holdDown(first.page, "raise-swipe");
  const up = first.page.getByTestId("raise-up");
  await expect(up).toBeVisible({ timeout: 45_000 });
  const raised = BigInt((await up.getAttribute("data-hand-id"))!);
  await expect.poll(async () => (await deviceAll(first.page, "copies")).length, { timeout: 20_000 }).toBeGreaterThan(0);
  const address = await copied(first.page);
  // Answered by somebody new, and thanked from the first browser with nothing sent to a fund.
  const link = craft<{ address: string }>("give", address, "--key", helping.privateKey).address;
  await thanks(first.page, link, true);
  await first.context.close();

  // A hand of somebody else's, passed on with this account as the Shake's payee, answered and thanked: no browser of the account keeps that pass.
  const made = craft<{ handId: string; address: string }>("raise", "--reward", "5");
  const passed = craft<{ address: string }>("shake", made.address, "--margin", "1000", "--payee", asking.address);
  const given = craft<{ address: string }>("give", passed.address, "--giver", "4");
  const raiser = await browser.newContext(PHONE);
  await thanks(await raiser.newPage(), given.address);
  await raiser.close();
  const shook = BigInt(made.handId);
  expect(await read<boolean>("shakeMinted", [shook, asking.address])).toBe(false);
  expect((await read<readonly [Address, boolean]>("minted", [raised]))[0]).toBe("0x0000000000000000000000000000000000000000");

  // Back in the second browser: the sheet opens, and both wait.
  const page = await later.context.newPage();
  await page.goto("/");
  await comesIn(page);
  // Nothing on this screen reads the account's shelf of raises: the hand's record is not here yet.
  await page.waitForTimeout(3000);
  expect((await deviceAll<{ handId?: string }>(page, "hands")).map((record) => record.handId)).not.toContain(raised.toString());
  await page.getByTestId("shell-person-open").click();
  const row = page.getByTestId("shell-person-signals");
  await expect(row.locator('[data-signal="🙏"] .ah-signal__more')).toHaveText("+1", { timeout: 45_000 });
  // A look reads eight routes: where parallel workers thanked more Hands since, the sheet opened again looks further.
  const shakeMore = row.locator('[data-signal="🤝"] .ah-signal__more');
  await expect(async () => {
    try {
      await expect(shakeMore).toHaveText("+1", { timeout: 20_000 });
    } catch (error) {
      await page.keyboard.press("Escape");
      await page.getByTestId("shell-person-open").click();
      throw error;
    }
  }).toPass({ timeout: 120_000 });
  await expect(page.getByTestId("shell-person-signal-said")).toHaveCount(0);
  // What it had: the raise's record, which came from the first browser; no answer and no pass.
  expect((await deviceAll<{ handId?: string }>(page, "hands")).map((record) => record.handId)).toContain(raised.toString());
  expect(await deviceAll(page, "inbox")).toEqual([]);
  expect(await deviceAll(page, "shaken")).toEqual([]);

  await row.locator('[data-signal="🙏"]').click();
  await expect(page.getByTestId("shell-person-thank-taken")).toHaveText("Recorded: 1.", { timeout: 45_000 });
  await expect.poll(async () => (await read<readonly [Address, boolean]>("minted", [raised]))[0], { timeout: 20_000 }).toBe(asking.address);
  await expect(row.locator('[data-signal="🙏"] .ah-signal__more')).toHaveCount(0, { timeout: 20_000 });
  await expect(row.locator('[data-signal="🤝"]')).not.toHaveAttribute("aria-busy", "true", { timeout: 20_000 });
  await row.locator('[data-signal="🤝"]').click();
  await expect(page.getByTestId("shell-person-shake-taken")).toHaveText("Recorded: 1.", { timeout: 45_000 });
  await expect.poll(() => read<boolean>("shakeMinted", [shook, asking.address]), { timeout: 20_000 }).toBe(true);
  await expect(row.locator('[data-signal="🤝"] .ah-signal__more')).toHaveCount(0, { timeout: 20_000 });
  await later.context.close();
});

/** Somebody new who raised `n` hands with no reward, and whose ✋ nobody recorded. */
async function raisedMany(n: number): Promise<Person> {
  const who = await newcomer(0n);
  for (let at = 0; at < n; at++) raisedBy(who, "0");
  return who;
}
const raisesOf = async (who: Person) => (await read<bigint[]>("balanceOfBatch", [[who.address], [1n]]))[0]!;
/** The ✋ disc: a press on it records what waits. */
const take = (page: Page) => page.getByTestId("shell-person-signals").locator('button[data-signal="✋"]');
/** A press on the ✋ disc while its line is open: the line goes, and nothing is sent. */
async function shutsLine(page: Page): Promise<void> {
  await expect(take(page)).not.toHaveAttribute("aria-busy", "true", { timeout: 20_000 });
  await take(page).click();
  await expect(page.getByTestId("shell-person-signal-said")).toHaveCount(0);
}
/** What the sheet says while they go: "Recording 2 of 3". */
const going = (page: Page) => page.getByTestId("shell-person-raise-waiting");
/** The viewer's own sheet, with so many ✋ waiting on the disc. Nothing is pressed. */
async function opensRaises(page: Page, waiting: number): Promise<void> {
  await page.getByTestId("shell-person-open").click();
  await expect(take(page).locator(".ah-signal__more")).toHaveText(`+${waiting}`, { timeout: 30_000 });
}

test("✋ with a wallet that takes batches: one confirmation records them all", async ({ browser }) => {
  const who = await raisedMany(4);
  const { context, page, wallet } = await injected(browser, { as: who });
  await page.goto("/");
  await comesIn(page);
  await opensRaises(page, 4);
  await expect(take(page)).not.toHaveAttribute("aria-busy", "true", { timeout: 20_000 });
  await take(page).click();
  await expect(page.getByTestId("shell-person-raise-taken")).toHaveText("Recorded: 4.", { timeout: 45_000 });
  expect(wallet.batches()).toHaveLength(1);
  expect(await raisesOf(who)).toBe(4n);
  await context.close();
});

test("✋ one by one, a no at the second: what is recorded is said, never that nothing was, and only the rest is offered", async ({ browser }) => {
  const who = await raisedMany(4);
  const { context, page, wallet } = await injected(browser, { oneByOne: true, as: who });
  await page.goto("/");
  await comesIn(page);
  await opensRaises(page, 4);
  await expect(take(page)).not.toHaveAttribute("aria-busy", "true", { timeout: 20_000 });

  // No at the first: nothing went.
  wallet.refuse("eth_sendTransaction", { code: 4001, message: "User rejected the request." });
  await take(page).click();
  await expect(page.getByTestId("shell-person-raise-failed")).toContainText("You said no. Nothing was sent.", { timeout: 20_000 });
  await expect(page.getByTestId("shell-person-raise-taken")).toHaveCount(0);

  // Yes to one, no to the next. The press that takes the line away asks the wallet nothing.
  const before = wallet.asked("eth_sendTransaction");
  await shutsLine(page);
  expect(wallet.asked("eth_sendTransaction")).toBe(before);
  const first = wallet.hold("eth_sendTransaction");
  await take(page).click();
  await expect.poll(() => wallet.asked("eth_sendTransaction")).toBe(before + 1);
  await expect(going(page)).toHaveText("Recording 1 of 3");
  const second = wallet.hold("eth_sendTransaction");
  first();
  await expect.poll(() => wallet.asked("eth_sendTransaction"), { timeout: 20_000 }).toBe(before + 2);
  await expect(going(page)).toHaveText("Recording 2 of 3");
  wallet.refuse("eth_sendTransaction", { code: 4001, message: "User rejected the request." });
  second();
  await expect(page.getByTestId("shell-person-raise-taken")).toHaveText("Recorded: 1.", { timeout: 20_000 });
  await expect(page.getByTestId("shell-person-raise-failed")).toContainText("Some steps went through, the last did not.");
  await expect(page.getByTestId("shell-person-raise-waiting")).toHaveAttribute("data-value", "3", { timeout: 20_000 });
  expect(await raisesOf(who)).toBe(1n);

  await shutsLine(page);
  await take(page).click();
  await expect(page.getByTestId("shell-person-raise-taken")).toHaveText("Recorded: 3.", { timeout: 45_000 });
  await expect(page.getByTestId("shell-person-raise-failed")).toHaveCount(0);
  expect(await raisesOf(who)).toBe(4n);
  await context.close();
});

test("✋ with the wallet's answer lost at the first of three: it is found, and one is said to be recorded, not three", async ({ browser }) => {
  const who = await raisedMany(3);
  const { context, page, wallet } = await injected(browser, { oneByOne: true, as: who });
  await page.goto("/");
  await comesIn(page);
  await opensRaises(page, 3);
  await expect(take(page)).not.toHaveAttribute("aria-busy", "true", { timeout: 20_000 });
  wallet.lose("eth_sendTransaction", { code: -32603, message: "Internal JSON-RPC error." });
  await take(page).click();
  await expect(page.getByTestId("shell-person-raise-taken")).toHaveText("Recorded: 1.", { timeout: 60_000 });
  await expect(page.getByTestId("shell-person-raise-waiting")).toHaveAttribute("data-value", "2", { timeout: 20_000 });
  expect(await raisesOf(who)).toBe(1n);
  await context.close();
});

test("✋ on their way with the sheet closed: opened again it follows them, and nothing is asked twice", async ({ browser }) => {
  const who = await raisedMany(2);
  const { context, page, wallet } = await injected(browser, { as: who });
  wallet.report("pending");
  await page.goto("/");
  await comesIn(page);
  await opensRaises(page, 2);
  await expect(take(page)).not.toHaveAttribute("aria-busy", "true", { timeout: 20_000 });
  await take(page).click();
  await expect.poll(() => wallet.batches().length, { timeout: 20_000 }).toBe(1);
  await shutSheet(page);
  await page.getByTestId("shell-person-open").click();
  // A press on the disc now only follows the send that is on its way: it sends nothing more.
  await take(page).click();
  await expect(page.getByTestId("shell-person-raise-failed")).toHaveAttribute("data-value", "on-its-way", { timeout: 20_000 });
  // The words say it, and the row is not held for it: shut and opened again it follows the same send.
  await shutsLine(page);
  await take(page).click();
  await expect(page.getByTestId("shell-person-raise-failed")).toHaveAttribute("data-value", "on-its-way", { timeout: 20_000 });
  wallet.report("landed");
  await expect(page.getByTestId("shell-person-raise-failed")).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByTestId("shell-person-raise-waiting")).toHaveCount(0, { timeout: 20_000 });
  expect(wallet.batches()).toHaveLength(1);
  expect(await raisesOf(who)).toBe(2n);
  await context.close();
});
