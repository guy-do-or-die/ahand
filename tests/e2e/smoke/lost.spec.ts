/**
 * What happens to money when something goes wrong between the press and the end: the wallet's
 * answer is lost, the network goes away, the page is reloaded or stands open twice, the person says
 * no at the second step, the Hand closes meanwhile. In each the page says what is true, and nothing
 * is sent a second time.
 *
 *   STAND_SLOT=3 bunx playwright test tests/e2e/smoke/lost.spec.ts
 *
 * Each person is somebody the chain has not seen, so a count of their transactions is a count of
 * this test's. The wallet is a test double (lib/feat-raise/batch-wallet.ts). A "no" to the first
 * request of every screen is why.spec.ts; the same for money to a fund and for Take out is in
 * fund.spec.ts and money.spec.ts.
 */
import { expect, test, type Page } from "@playwright/test";
import { createWalletClient, http, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";

import { account } from "../lib/accounts";
import { deviceAll } from "../lib/feat-my/store";
import { compose } from "../lib/feat-raise/raise";
import { craft } from "../lib/feat-thank/fixtures";
import { answerOpen, answerPasted, answerTo, BROKE, cutNetwork, holdDown, logIn, newcomer, NO, phoneOf, raisedBy, SEND, sendAs, type Person } from "../lib/people";
import { balanceOf, coreAbi, hands, handsCount, jump, mine, pauseBlocks, resumeBlocks, rpc, type Rpc } from "../lib/rpc";
import { readStand, runProgram, standSlot, tokenOf, type StandInfo } from "../lib/stand";

test.setTimeout(150_000);

const USD = 1_000_000n;
const NOT_KNOWN = "It isn't known yet whether this went out.";
const ON_ITS_WAY = "Already sent from this device and on its way. Nothing is sent a second time.";

let stand: StandInfo;
let chain: Rpc;
let usd: Address;

test.beforeAll(() => {
  stand = readStand();
  chain = rpc(stand.rpc);
  usd = tokenOf(stand, "usd").address;
});

// Whatever a test left when it failed, the next one finds a chain that makes blocks.
test.afterEach(async () => {
  await resumeBlocks(chain);
});

const held = (who: Address) => balanceOf(chain, usd, who);
/** How many transactions of this account the chain has. */
const sent = (who: Person) => chain.client.getTransactionCount({ address: who.address });

/* ─────────────────────────────────────────────────────────── the thanks */

test("a thanks whose answer is lost: the page says it is looking, holds the button, finds it, and the reward left once", async ({ browser }) => {
  const [asking, helping] = [await newcomer(chain, stand, 20n * USD), await newcomer(chain, stand, 0n)];
  const { handId, address } = raisedBy(asking, "20");
  const { context, page, wallet } = await phoneOf(browser, stand, asking);
  await answerOpen(page, "/thank", answerTo(address, helping));
  const before = await sent(asking);
  await expect(page.getByTestId("thank-swipe")).toBeEnabled({ timeout: 20_000 });
  await pauseBlocks(chain);
  wallet.lose(SEND, BROKE);
  await holdDown(page, "thank-swipe");
  await expect(page.getByTestId("thank-unknown")).toContainText(NOT_KNOWN, { timeout: 20_000 });
  await expect(page.getByTestId("thank-swipe")).toBeDisabled();
  await resumeBlocks(chain);
  await expect(page.getByTestId("thank-done")).toBeVisible({ timeout: 45_000 });
  await expect(page.getByTestId("thank-unknown")).toHaveCount(0);
  expect(wallet.asked(SEND)).toBe(1);
  expect(await sent(asking)).toBe(before + 1);
  expect(await held(helping.address)).toBe(20n * USD);
  expect((await hands(chain, stand.core, BigInt(handId))).closedAt).not.toBe(0);
  await context.close();
});

test("the page reloaded while the thanks is on its way: the same answer opened again follows it and sends nothing", async ({ browser }) => {
  const [asking, helping] = [await newcomer(chain, stand, 20n * USD), await newcomer(chain, stand, 0n)];
  const link = answerTo(raisedBy(asking, "20").address, helping);
  const { context, page, wallet } = await phoneOf(browser, stand, asking);
  await answerOpen(page, "/thank", link);
  await expect(page.getByTestId("thank-swipe")).toBeEnabled({ timeout: 20_000 });
  await pauseBlocks(chain);
  await holdDown(page, "thank-swipe");
  await expect(page.getByTestId("thank-tx-rail")).toHaveAttribute("data-phase", "watching", { timeout: 20_000 });
  // It is followed before anybody logs in: the page finds what this device sent.
  await answerPasted(page, "/thank", link);
  await expect(page.getByTestId("thank-tx-rail")).toHaveAttribute("data-phase", "watching", { timeout: 20_000 });
  await expect(page.getByTestId("thank-busy")).toHaveAttribute("data-covered", "true");
  await resumeBlocks(chain);
  await expect(page.getByTestId("thank-done")).toBeVisible({ timeout: 45_000 });
  expect(wallet.asked(SEND)).toBe(1);
  expect(await held(helping.address)).toBe(20n * USD);
  await context.close();
});

test("the same answer open in two tabs: thanked in one, the other shows the receipt with nothing to press", async ({ browser }) => {
  const [asking, helping] = [await newcomer(chain, stand, 20n * USD), await newcomer(chain, stand, 0n)];
  const link = answerTo(raisedBy(asking, "20").address, helping);
  const { context, page, wallet } = await phoneOf(browser, stand, asking);
  const other = await context.newPage();
  for (const tab of [other, page]) {
    await answerOpen(tab, "/thank", link);
    await expect(tab.getByTestId("thank-swipe")).toBeEnabled({ timeout: 20_000 });
  }
  await holdDown(page, "thank-swipe");
  await expect(page.getByTestId("thank-done")).toBeVisible({ timeout: 45_000 });
  await expect(other.getByTestId("thank-done")).toBeVisible({ timeout: 30_000 });
  await expect(other.getByTestId("thank-swipe")).toHaveCount(0);
  await expect(other.getByTestId("thank-error")).toHaveCount(0);
  expect(wallet.asked(SEND)).toBe(1);
  await context.close();
});

test("pressed in one tab, then in the other before a block comes: the second asks the wallet for nothing and stops offering it", async ({ browser }) => {
  const [asking, helping] = [await newcomer(chain, stand, 20n * USD), await newcomer(chain, stand, 0n)];
  const link = answerTo(raisedBy(asking, "20").address, helping);
  const { context, page, wallet } = await phoneOf(browser, stand, asking);
  const other = await context.newPage();
  for (const tab of [other, page]) {
    await answerOpen(tab, "/thank", link);
    await expect(tab.getByTestId("thank-swipe")).toBeEnabled({ timeout: 20_000 });
  }
  await pauseBlocks(chain);
  await page.bringToFront();
  await holdDown(page, "thank-swipe");
  await expect(page.getByTestId("thank-tx-rail")).toHaveAttribute("data-phase", "watching", { timeout: 20_000 });
  await other.bringToFront();
  await holdDown(other, "thank-swipe");
  await expect(other.getByRole("alert")).toContainText("This hand is already closed.", { timeout: 20_000 });
  await expect(other.getByRole("alert")).toContainText("Nothing left your account.");
  await resumeBlocks(chain);
  await expect(page.getByTestId("thank-done")).toBeVisible({ timeout: 45_000 });
  await expect(other.getByTestId("thank-swipe")).toHaveCount(0, { timeout: 30_000 });
  expect(wallet.asked(SEND)).toBe(1);
  expect(await held(helping.address)).toBe(20n * USD);
  await context.close();
});

test("the network goes away between the yes and the sending: the thanks went, the page waits for the network, and says it when it is back", async ({ browser }) => {
  const [asking, helping] = [await newcomer(chain, stand, 20n * USD), await newcomer(chain, stand, 0n)];
  const link = answerTo(raisedBy(asking, "20").address, helping);
  const { context, page, wallet } = await phoneOf(browser, stand, asking);
  await answerOpen(page, "/thank", link);
  const yes = wallet.hold(SEND);
  await holdDown(page, "thank-swipe");
  await expect.poll(() => wallet.asked(SEND), { timeout: 20_000 }).toBe(1);
  const back = await cutNetwork(page, stand);
  yes();
  await expect.poll(() => held(helping.address), { timeout: 20_000 }).toBe(20n * USD);
  // Neither said to be done nor offered again: the page can't see the chain.
  await expect(page.getByTestId("kit-tx-offline")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("thank-done")).toHaveCount(0);
  await expect(page.getByTestId("thank-swipe")).toBeDisabled();
  await back();
  await expect(page.getByTestId("thank-done")).toBeVisible({ timeout: 45_000 });
  expect(wallet.asked(SEND)).toBe(1);
  await context.close();
});

test("pressed with the network away: nothing is asked of the wallet, the page says nothing was sent, and the same press goes through later", async ({ browser }) => {
  const [asking, helping] = [await newcomer(chain, stand, 20n * USD), await newcomer(chain, stand, 0n)];
  const link = answerTo(raisedBy(asking, "20").address, helping);
  const { context, page, wallet } = await phoneOf(browser, stand, asking);
  await answerOpen(page, "/thank", link);
  await expect(page.getByTestId("thank-swipe")).toBeEnabled({ timeout: 20_000 });
  const back = await cutNetwork(page, stand);
  await holdDown(page, "thank-swipe");
  await expect(page.locator('[role="alert"]').filter({ visible: true }).first()).toContainText("Can't reach the network right now.", { timeout: 30_000 });
  await expect(page.locator('[role="alert"]').filter({ visible: true }).first()).toContainText("Nothing left your account.");
  expect(wallet.asked(SEND)).toBe(0);
  await back();
  await holdDown(page, "thank-swipe");
  await expect(page.getByTestId("thank-done")).toBeVisible({ timeout: 45_000 });
  expect(wallet.asked(SEND)).toBe(1);
  await context.close();
});

test("the Hand's time runs out while its answer stands open: the thanks is no longer offered", async ({ browser }) => {
  const helping = await newcomer(chain, stand, 0n);
  const { address, expiry } = craft<{ address: string; expiry: number }>("raise", "--reward", "20", "--expiry", "900");
  const { context, page } = await phoneOf(browser, stand, account(1));
  await answerOpen(page, "/thank", answerTo(address, helping));
  await expect(page.getByTestId("thank-swipe")).toBeEnabled({ timeout: 20_000 });
  const now = Number((await chain.client.getBlock()).timestamp);
  await jump(chain, expiry - now + 2);
  await expect(page.getByTestId("thank-error")).toHaveAttribute("data-value", "Expired", { timeout: 20_000 });
  await expect(page.getByTestId("thank-swipe")).toHaveCount(0);
  expect(await held(helping.address)).toBe(0n);
  await context.close();
});

test("no ETH for the cost: the page says how much is needed, and the wallet is not asked", async ({ browser }) => {
  const [asking, helping] = [await newcomer(chain, stand, 20n * USD), await newcomer(chain, stand, 0n)];
  const link = answerTo(raisedBy(asking, "20").address, helping);
  await chain.test.setBalance({ address: asking.address, value: 1_000n });
  const { context, page, wallet } = await phoneOf(browser, stand, asking);
  await answerOpen(page, "/thank", link);
  await holdDown(page, "thank-swipe");
  await expect(page.getByTestId("thank-error")).toContainText(/^You need about [0-9.]+ ETH more for the cost\. Nothing was sent\./, { timeout: 20_000 });
  expect(wallet.asked(SEND)).toBe(0);
  await chain.test.setBalance({ address: asking.address, value: 10n ** 18n });
  await holdDown(page, "thank-swipe");
  await expect(page.getByTestId("thank-done")).toBeVisible({ timeout: 45_000 });
  await context.close();
});

/* ──────────────────────────────────────────────────────────── the raise */

async function form(page: Page, reward: string): Promise<void> {
  await page.goto("/raise");
  await logIn(page);
  await compose(page, { title: "Who has a spare bicycle pump near the river?", details: "For an hour, today.", reward: { custom: reward } });
}

test("a raise: yes to the permission, no to the raise. No reward moved, and the next press asks for the raise alone", async ({ browser }) => {
  const asking = await newcomer(chain, stand, 7n * USD);
  const { context, page, wallet } = await phoneOf(browser, stand, asking);
  await form(page, "7");
  const [first, second] = [wallet.hold(SEND), wallet.hold(SEND)];
  await holdDown(page, "raise-swipe");
  await expect.poll(() => wallet.asked(SEND), { timeout: 30_000 }).toBe(1);
  first();
  await expect.poll(() => wallet.asked(SEND), { timeout: 30_000 }).toBe(2);
  wallet.refuse(SEND, NO);
  second();
  await expect(page.getByTestId("raise-error")).toHaveAttribute("data-value", "raise.error.allowSent", { timeout: 20_000 });
  await expect(page.getByTestId("raise-error")).toContainText("no reward moved. The next try skips the permission step.");
  expect(await held(asking.address)).toBe(7n * USD);
  await holdDown(page, "raise-swipe");
  await expect(page.getByTestId("raise-up")).toBeVisible({ timeout: 45_000 });
  expect(wallet.asked(SEND)).toBe(3);
  expect(await sent(asking)).toBe(2);
  expect(await held(asking.address)).toBe(0n);
  await context.close();
});

test("a raise with the network gone after the yes: the page keeps looking and says so, and the hand is up when it is back", async ({ browser }) => {
  const asking = await newcomer(chain, stand, 0n);
  const { context, page, wallet } = await phoneOf(browser, stand, asking);
  await form(page, "0");
  const yes = wallet.hold(SEND);
  await holdDown(page, "raise-swipe");
  await expect.poll(() => wallet.asked(SEND), { timeout: 30_000 }).toBe(1);
  const count = await handsCount(chain, stand.core);
  const back = await cutNetwork(page, stand);
  yes();
  await expect.poll(() => handsCount(chain, stand.core), { timeout: 20_000 }).toBe(count + 1n);
  await expect(page.getByTestId("kit-tx-offline").first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("raise-up")).toHaveCount(0);
  await back();
  await expect(page.getByTestId("raise-up")).toBeVisible({ timeout: 45_000 });
  expect(wallet.asked(SEND)).toBe(1);
  await context.close();
});

test("a raise replaced in the wallet by another transaction: said to have come to nothing, also after a reload, and it can be raised again", async ({ browser }) => {
  const asking = await newcomer(chain, stand, 0n);
  const { context, page } = await phoneOf(browser, stand, asking);
  await form(page, "0");
  const count = await handsCount(chain, stand.core);
  const nonce = await sent(asking);
  await pauseBlocks(chain);
  await holdDown(page, "raise-swipe");
  await expect.poll(async () => chain.client.getTransactionCount({ address: asking.address, blockTag: "pending" }), { timeout: 30_000 }).toBe(nonce + 1);
  await page.reload();
  await expect(page.getByTestId("raise-pending")).toBeVisible({ timeout: 30_000 });
  // "Cancel" in a wallet: the same number, a higher price, and nothing in it.
  const own = createWalletClient({ account: privateKeyToAccount(asking.privateKey), chain: foundry, transport: http(stand.rpc) });
  await own.sendTransaction({ to: asking.address, value: 0n, nonce, gas: 21_000n, maxFeePerGas: 10n ** 11n, maxPriorityFeePerGas: 10n ** 11n });
  await resumeBlocks(chain);
  await expect.poll(() => sent(asking), { timeout: 20_000 }).toBe(nonce + 1);
  // Said only once it is certain: not at the first block that holds the other transaction.
  await expect(page.getByTestId("raise-pending")).toBeVisible();
  await jump(chain, 300);
  await mine(chain, 30);
  const said = page.getByText("Your last raise didn't go through: nothing left your account, and the reward is still yours. You can raise it again.");
  await expect(said).toBeVisible({ timeout: 60_000 });
  expect(await handsCount(chain, stand.core)).toBe(count);
  await page.reload();
  await expect(said).toBeVisible({ timeout: 30_000 });
  await form(page, "0");
  await holdDown(page, "raise-swipe");
  await expect(page.getByTestId("raise-up")).toBeVisible({ timeout: 45_000 });
  expect(await handsCount(chain, stand.core)).toBe(count + 1n);
  await context.close();
});

test("Stop waiting frees the form and sends nothing; the next visit finds the hand that went up meanwhile", async ({ browser }) => {
  const asking = await newcomer(chain, stand, 0n);
  const { context, page, wallet } = await phoneOf(browser, stand, asking);
  await form(page, "0");
  await pauseBlocks(chain);
  await holdDown(page, "raise-swipe");
  await expect.poll(() => wallet.asked(SEND), { timeout: 30_000 }).toBe(1);
  await page.waitForTimeout(1_000);
  await page.reload();
  await page.getByTestId("raise-stop-waiting").click({ timeout: 30_000 });
  await expect(page.getByTestId("raise-what")).toBeVisible();
  await resumeBlocks(chain);
  await page.reload();
  await expect(page.getByTestId("raise-up")).toBeVisible({ timeout: 45_000 });
  expect(wallet.asked(SEND)).toBe(1);
  await context.close();
});

/* ──────────────────────────────── adding to the reward, and a longer term */

test("adding to the reward: yes to the permission, no to the adding, then the page is reloaded while it goes. The reward grows once", async ({ browser }) => {
  const asking = await newcomer(chain, stand, 15n * USD);
  const { handId } = raisedBy(asking, "5");
  const reward = async () => (await hands(chain, stand.core, BigInt(handId))).reward;
  const { context, page, wallet } = await phoneOf(browser, stand, asking);
  await page.goto(`/care/${handId}`);
  await logIn(page);
  await page.getByTestId("care-fund-input").locator("input").fill("10");
  const [first, second] = [wallet.hold(SEND), wallet.hold(SEND)];
  await holdDown(page, "care-fund-swipe");
  await expect.poll(() => wallet.asked(SEND), { timeout: 30_000 }).toBe(1);
  first();
  await expect.poll(() => wallet.asked(SEND), { timeout: 30_000 }).toBe(2);
  wallet.refuse(SEND, NO);
  second();
  await expect(page.getByTestId("care-error")).toContainText("The first step went through, the second did not. Next time only the second is asked.", { timeout: 20_000 });
  expect(await reward()).toBe(5n * USD);

  await expect(page.getByTestId("care-fund-swipe")).toBeEnabled({ timeout: 20_000 });
  await pauseBlocks(chain);
  await holdDown(page, "care-fund-swipe");
  await expect.poll(() => wallet.asked(SEND), { timeout: 30_000 }).toBe(3);
  await page.waitForTimeout(1_000);
  await page.reload();
  await expect(page.getByTestId("care-in-flight")).toHaveText(ON_ITS_WAY, { timeout: 30_000 });
  await expect(page.getByTestId("care-in-flight")).toHaveAttribute("data-value", "fund");
  // The wallet comes back by itself after the reload (back.spec.ts).
  await expect(page.getByTestId("shell-person-open")).toHaveAttribute("data-value", new RegExp(asking.address, "i"), { timeout: 15_000 });
  await expect(page.getByTestId("care-fund-swipe")).toBeDisabled();
  await resumeBlocks(chain);
  await expect(page.getByTestId("care-tx-rail-fund-done")).toHaveAttribute("data-reward", String(15n * USD), { timeout: 45_000 });
  expect(await reward()).toBe(15n * USD);
  expect(await held(asking.address)).toBe(0n);
  expect(wallet.asked(SEND)).toBe(3);
  await context.close();
});

test("a longer term asked for in the last minutes, the wallet's answer lost: the page warns, looks for it, and the term moved once", async ({ browser }) => {
  const { handId, expiry } = craft<{ handId: string; expiry: number }>("raise", "--reward", "5", "--expiry", "540");
  const { context, page, wallet } = await phoneOf(browser, stand, account(1));
  await page.goto(`/care/${handId}`);
  await logIn(page);
  await expect(page.getByTestId("care-last-minutes")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("care-extend-swipe")).toBeEnabled({ timeout: 20_000 });
  await pauseBlocks(chain);
  wallet.lose(SEND, BROKE);
  await holdDown(page, "care-extend-swipe");
  await expect(page.getByTestId("care-unknown")).toContainText(NOT_KNOWN, { timeout: 20_000 });
  await expect(page.getByTestId("care-extend-swipe")).toBeDisabled();
  await resumeBlocks(chain);
  await expect(page.getByTestId("care-tx-rail-extend-done")).toBeVisible({ timeout: 45_000 });
  expect((await hands(chain, stand.core, BigInt(handId))).expiry).toBe(expiry + 30 * 86_400);
  expect(wallet.asked(SEND)).toBe(1);
  await expect(page.getByTestId("care-last-minutes")).toHaveCount(0);
  await context.close();
});

/* ─────────────────────────────────────── sending back, and taking out */

/** A Hand of `raiser`'s own past its end. */
async function past(raiser: Person): Promise<{ handId: string; address: string }> {
  const made = raisedBy(raiser, "5", "--days", "1");
  await jump(chain, 86_400 + 60);
  return made;
}

test("a reward being sent back when the page is reloaded: it is followed, the button held, and it goes back once", async ({ browser }) => {
  const [asking, passing] = [await newcomer(chain, stand, 5n * USD), await newcomer(chain, stand, 0n)];
  const made = await past(asking);
  const { context, page, wallet } = await phoneOf(browser, stand, passing);
  await page.goto(`/${made.handId}`);
  await logIn(page);
  await expect(page.getByTestId("hand-refund")).toBeEnabled({ timeout: 20_000 });
  await pauseBlocks(chain);
  await holdDown(page, "hand-refund");
  await expect(page.getByTestId("hand-refund-rail")).toHaveAttribute("data-phase", "watching", { timeout: 20_000 });
  await page.reload();
  await expect(page.getByTestId("hand-refund-in-flight")).toHaveText(ON_ITS_WAY, { timeout: 30_000 });
  await expect(page.getByTestId("hand-refund")).toBeDisabled();
  await resumeBlocks(chain);
  await expect.poll(() => held(asking.address), { timeout: 30_000 }).toBe(5n * USD);
  await expect(page.getByTestId("hand-refund")).toHaveCount(0, { timeout: 30_000 });
  expect(wallet.asked(SEND)).toBe(1);
  await context.close();
});

test("somebody else sent the reward back while the page stood open: there is nothing left to press", async ({ browser }) => {
  const [asking, passing] = [await newcomer(chain, stand, 5n * USD), await newcomer(chain, stand, 0n)];
  const made = await past(asking);
  const { context, page, wallet } = await phoneOf(browser, stand, passing);
  await page.goto(`/${made.handId}`);
  await logIn(page);
  await expect(page.getByTestId("hand-refund")).toBeEnabled({ timeout: 20_000 });
  await sendAs(chain, account(2), { address: stand.core, abi: coreAbi(), functionName: "refund", args: [BigInt(made.handId)] });
  await expect(page.getByTestId("hand-refund")).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByTestId("hand-closed")).toBeVisible();
  expect(wallet.asked(SEND)).toBe(0);
  expect(await held(asking.address)).toBe(5n * USD);
  await context.close();
});

test("waiting money taken out with the wallet's answer lost: it is found, said once, and left once", async ({ browser }) => {
  const { payee } = JSON.parse(runProgram("tests/e2e/lib/feat-waiting/pending.ts", ["--payee-account", "2", "--slot", String(standSlot())]).stdout) as { payee: Address };
  const { context, page, wallet } = await phoneOf(browser, stand, account(2));
  await page.goto(`/waiting?for=${payee}`);
  await logIn(page);
  await expect(page.getByTestId("waiting-withdraw")).toBeEnabled({ timeout: 20_000 });
  await pauseBlocks(chain);
  wallet.lose(SEND, BROKE);
  await holdDown(page, "waiting-withdraw");
  await expect(page.getByTestId("waiting-unknown")).toContainText(NOT_KNOWN, { timeout: 20_000 });
  await expect(page.getByTestId("waiting-withdraw")).toBeDisabled();
  await resumeBlocks(chain);
  await expect(page.getByTestId("waiting-withdrawn")).toBeVisible({ timeout: 45_000 });
  expect(wallet.asked(SEND)).toBe(1);
  await context.close();
});

/* ─────────────────────────────────────────────────────────────── a tip */

test("a tip: yes to the permission, no to the tip, then its answer lost. What stands is said each time, and one tip arrives", async ({ browser }) => {
  const [asking, helping, tipping] = [await newcomer(chain, stand, 5n * USD), await newcomer(chain, stand, 0n), await newcomer(chain, stand, 3n * USD)];
  const link = answerTo(raisedBy(asking, "5").address, helping);
  const { context, page, wallet } = await phoneOf(browser, stand, tipping);
  await answerOpen(page, "/tip", link);
  await page.getByTestId("thank-tip-amount").locator("input").fill("3.01");
  await expect(page.getByRole("alert").filter({ hasText: "At most $3." })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("thank-tip-swipe")).toBeDisabled();
  await page.getByTestId("thank-tip-amount").locator("input").fill("3");

  const [first, second] = [wallet.hold(SEND), wallet.hold(SEND)];
  await holdDown(page, "thank-tip-swipe");
  await expect.poll(() => wallet.asked(SEND), { timeout: 30_000 }).toBe(1);
  first();
  await expect.poll(() => wallet.asked(SEND), { timeout: 30_000 }).toBe(2);
  wallet.refuse(SEND, NO);
  second();
  await expect(page.getByTestId("thank-error")).toContainText("The first step went through, the second did not. Next time only the second is asked.", { timeout: 20_000 });
  expect(await held(tipping.address)).toBe(3n * USD);

  await expect(page.getByTestId("thank-tip-swipe")).toBeEnabled({ timeout: 20_000 });
  await pauseBlocks(chain);
  wallet.lose(SEND, BROKE);
  await holdDown(page, "thank-tip-swipe");
  await expect(page.getByTestId("thank-unknown")).toContainText(NOT_KNOWN, { timeout: 20_000 });
  await expect(page.getByTestId("thank-tip-swipe")).toBeDisabled();
  await resumeBlocks(chain);
  await expect(page.getByTestId("thank-tip-done")).toContainText("$3", { timeout: 45_000 });
  expect(wallet.asked(SEND)).toBe(3);
  expect(await held(helping.address)).toBe(3n * USD);
  expect(await held(tipping.address)).toBe(0n);
  await context.close();
});

test("the page reloaded while a tip is on its way: the same answer opened again follows it, one tip goes, and the answer keeps how much", async ({ browser }) => {
  const [asking, helping] = [await newcomer(chain, stand, 10n * USD), await newcomer(chain, stand, 0n)];
  const link = answerTo(raisedBy(asking, "5").address, helping);
  const { context, page, wallet } = await phoneOf(browser, stand, asking);
  const before = await held(asking.address);
  await answerOpen(page, "/tip", link);
  await page.getByTestId("thank-tip-amount").locator("input").fill("2");
  const [permission, tip] = [wallet.hold(SEND), wallet.hold(SEND)];
  await holdDown(page, "thank-tip-swipe");
  await expect.poll(() => wallet.asked(SEND), { timeout: 30_000 }).toBe(1);
  permission();
  await expect.poll(() => wallet.asked(SEND), { timeout: 30_000 }).toBe(2);
  await pauseBlocks(chain);
  tip();
  await expect(page.getByTestId("thank-tx-rail")).toHaveAttribute("data-phase", "watching", { timeout: 20_000 });
  await page.waitForTimeout(1_000);
  await answerPasted(page, "/tip", link);
  await expect(page.getByTestId("thank-tx-rail")).toHaveAttribute("data-phase", "watching", { timeout: 20_000 });
  await resumeBlocks(chain);
  await expect(page.getByTestId("thank-tip-done")).toContainText("$2", { timeout: 45_000 });
  expect(wallet.asked(SEND)).toBe(2);
  expect(await held(helping.address)).toBe(2n * USD);
  expect(await held(asking.address)).toBe(before - 2n * USD);
  await expect.poll(async () => (await deviceAll<{ tipped?: { amount: string }[] }>(page, "inbox")).flatMap((record) => record.tipped ?? []).map((one) => one.amount)).toEqual([String(2n * USD)]);
  await context.close();
});

/* ─────────────────────────────────────────────────────────── the answer */

test("the raiser thanks somebody else while an answer is being written: the form gives way to one line and the words that were typed, and nothing is sent", async ({ browser }) => {
  const [asking, quick, slow] = [await newcomer(chain, stand, 5n * USD), await newcomer(chain, stand, 0n), await newcomer(chain, stand, 0n)];
  const { address } = raisedBy(asking, "5");
  const helper = await phoneOf(browser, stand, slow);
  await helper.page.goto(address.replace(/^https?:\/\/[^/]+/, stand.site!), { waitUntil: "networkidle" });
  await helper.page.getByTestId("hand-give").click();
  await logIn(helper.page);
  await helper.page.getByTestId("give-words").fill("I have one, by the old mill.");
  await helper.page.getByTestId("give-gist").fill("Ask for Nino.\nAny day before noon.");
  await expect(helper.page.getByTestId("give-swipe")).toBeEnabled({ timeout: 20_000 });

  const raiser = await phoneOf(browser, stand, asking);
  await answerOpen(raiser.page, "/thank", answerTo(address, quick));
  await holdDown(raiser.page, "thank-swipe");
  await expect(raiser.page.getByTestId("thank-done")).toBeVisible({ timeout: 45_000 });

  await expect(helper.page.getByTestId("give-error")).toHaveAttribute("data-value", "state-thanked", { timeout: 30_000 });
  await expect(helper.page.getByTestId("give-error")).toContainText("This hand can't be answered any more.");
  await expect(helper.page.getByTestId("give-swipe")).toHaveCount(0);
  // The form is gone; what was written in it is not.
  await expect(helper.page.getByTestId("give-unsent")).toContainText("I have one, by the old mill.");
  await expect(helper.page.getByTestId("give-unsent")).toContainText("Any day before noon.");
  expect(helper.wallet.asked("eth_signTypedData_v4")).toBe(0);
  expect(helper.wallet.asked("personal_sign")).toBe(0);
  await raiser.context.close();
  await helper.context.close();
});
