/**
 * /down where a 👎 can't be put, or is not put as it is in the plain case: before the Hand's end and
 * after its 30 days, a second one, from another account, out of what the account has counted, and
 * with the wallet's answer lost. A 👎 put end to end is chat.spec.ts (a helper's) and fund.spec.ts
 * (the raiser's); a "no" to it is why.spec.ts; a fund taken off the list is fund.spec.ts.
 *
 *   STAND_SLOT=3 bunx playwright test tests/e2e/smoke/down.spec.ts
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { expect, test, type Page } from "@playwright/test";
import type { Address } from "viem";

import { answerOpen, answerTo, BROKE, holdDown, logIn, newcomer, phoneOf, raisedBy, SEND, type Person } from "../lib/people";
import { abiOf, balanceOf, jump, pauseBlocks, resumeBlocks, rpc, type Rpc } from "../lib/rpc";
import { readStand, standFile, tokenOf, type StandInfo } from "../lib/stand";

test.setTimeout(150_000);

const USD = 1_000_000n;
const DAY = 86_400;
const CLOSED = "This hand's time for a 👎 has passed, or the hand hasn't ended yet.";

let stand: StandInfo;
let chain: Rpc;
let usd: Address;
let signals: Address;

test.beforeAll(() => {
  stand = readStand();
  chain = rpc(stand.rpc);
  usd = tokenOf(stand, "usd").address;
  signals = (JSON.parse(readFileSync(join(dirname(standFile()), "config.json"), "utf8")) as { signals: { address: Address } }).signals.address;
});

test.afterEach(async () => {
  await resumeBlocks(chain);
});

const read = <T>(functionName: string, args: unknown[]) => chain.client.readContract({ address: signals, abi: abiOf("AHandSignals"), functionName, args }) as Promise<T>;
const against = (who: Person) => read<bigint>("downed", [who.address]);
const counted = (who: Person) => read<bigint>("counted", [who.address]);

/** A Hand of `asking`'s own, answered by `helping` and thanked in this browser. */
async function thanked(page: Page, asking: Person, helping: Person, reward: string): Promise<string> {
  const { handId, address } = raisedBy(asking, reward);
  await answerOpen(page, "/thank", answerTo(address, helping));
  await holdDown(page, "thank-swipe");
  await expect(page.getByTestId("thank-done")).toBeVisible({ timeout: 45_000 });
  return handId;
}

async function downOpen(page: Page, handId: string): Promise<void> {
  await page.goto(`/down/raised/${handId}`);
  await logIn(page);
  await expect(page.getByTestId("down-against")).toBeVisible({ timeout: 30_000 });
}

test("a second 👎 on the same hand is not offered, and another account is told it is not theirs to put", async ({ browser }) => {
  const [asking, helping, other] = [await newcomer(chain, stand, 20n * USD), await newcomer(chain, stand, 0n), await newcomer(chain, stand, 10n * USD)];
  const { context, page, wallet } = await phoneOf(browser, stand, asking);
  const handId = await thanked(page, asking, helping, "5");
  await downOpen(page, handId);
  await holdDown(page, "down-swipe");
  await expect(page.getByTestId("down-done")).toBeVisible({ timeout: 60_000 });
  const asked = wallet.asked(SEND);
  expect(await against(helping)).toBe(50_000n);
  await downOpen(page, handId);
  await expect(page.getByTestId("down-said")).toHaveText("You already put a 👎 for this hand.", { timeout: 20_000 });
  for (const id of ["down-swipe", "down-text", "down-price", "down-leaves"]) await expect(page.getByTestId(id)).toHaveCount(0);
  expect(wallet.asked(SEND)).toBe(asked);
  await context.close();

  // The answer is known to the raiser's device alone: on its own device the other account has nothing to name.
  const own = await phoneOf(browser, stand, asking);
  const second = await thanked(own.page, asking, helping, "5");
  await own.context.close();
  const stranger = await phoneOf(browser, stand, other);
  await downOpen(stranger.page, second);
  await expect(stranger.page.getByTestId("down-none")).toBeVisible({ timeout: 20_000 });
  await expect(stranger.page.getByTestId("down-swipe")).toHaveCount(0);
  await stranger.context.close();
});

test("the wallet's answer to a 👎 is lost: the page looks for it, and it was put and paid for once", async ({ browser }) => {
  const [asking, helping] = [await newcomer(chain, stand, 10n * USD), await newcomer(chain, stand, 0n)];
  const { context, page, wallet } = await phoneOf(browser, stand, asking, { batch: true });
  const handId = await thanked(page, asking, helping, "5");
  await downOpen(page, handId);
  await expect(page.getByTestId("down-swipe")).toBeEnabled({ timeout: 20_000 });
  await pauseBlocks(chain);
  wallet.lose("wallet_sendCalls", BROKE);
  await holdDown(page, "down-swipe");
  await expect(page.getByTestId("down-unknown")).toContainText("It isn't known yet whether this went out.", { timeout: 20_000 });
  await expect(page.getByTestId("down-swipe")).toBeDisabled();
  await resumeBlocks(chain);
  await expect(page.getByTestId("down-done")).toBeVisible({ timeout: 60_000 });
  expect(wallet.batches()).toHaveLength(1);
  expect(await against(helping)).toBe(50_000n);
  expect(await balanceOf(chain, usd, asking.address)).toBe(5n * USD - 50_000n);
  await context.close();
});

test("a 👎 paid out of what the account has counted: no money leaves, and the screen says what it costs in 👍", async ({ browser }) => {
  const [asking, helping] = [await newcomer(chain, stand, 210n * USD), await newcomer(chain, stand, 0n)];
  const { context, page, wallet } = await phoneOf(browser, stand, asking);
  // $2 to the fund for a hand of $200 counts a dollar to the raiser: one 👍.
  await thanked(page, asking, helping, "200");
  await page.getByTestId("thank-fund-row").click();
  await holdDown(page, "thank-fund-send");
  await expect(page.getByTestId("thank-fund-done")).toBeVisible({ timeout: 60_000 });
  expect(await counted(asking)).toBe(USD);
  const handId = await thanked(page, asking, helping, "5");
  const [money, asked] = [await balanceOf(chain, usd, asking.address), wallet.asked(SEND)];
  await downOpen(page, handId);
  await page.getByTestId("down-pay").filter({ hasText: "From your counted" }).click({ timeout: 20_000 });
  await expect(page.getByText("You have $1 counted, 👍 1. After this: $0.95, 👍 0.")).toBeVisible();
  // Nothing goes to a fund, so none is named.
  await expect(page.getByTestId("down-goes")).toHaveCount(0);
  await holdDown(page, "down-swipe");
  await expect(page.getByTestId("down-done")).toBeVisible({ timeout: 60_000 });
  expect(await counted(asking)).toBe(950_000n);
  expect(await balanceOf(chain, usd, asking.address)).toBe(money);
  // Who asked is recorded first, then the 👎: no permission to move money between them.
  expect(wallet.asked(SEND)).toBe(asked + 2);
  await context.close();
});

test("the way in from the hand's own page, by an account already logged in, opens the screen with its 👎 to put", async ({ browser }) => {
  // Fails today: the screen reads the allowance before it knows which 👎 it prepares, and stops. Drop this line with the fix.
  test.fail();
  const [asking, helping] = [await newcomer(chain, stand, 20n * USD), await newcomer(chain, stand, 0n)];
  const { context, page } = await phoneOf(browser, stand, asking);
  const handId = await thanked(page, asking, helping, "5");
  // Within the app, as a link of it goes: a load of the page would forget the login.
  await page.evaluate((to) => {
    history.pushState(null, "", to);
    dispatchEvent(new PopStateEvent("popstate"));
  }, `/my/raised/${handId}`);
  await page.getByTestId("down-asker-row").click({ timeout: 30_000 });
  await expect(page).toHaveURL(new RegExp(`/down/raised/${handId}$`));
  await expect(page.getByTestId("down-against")).toBeVisible({ timeout: 20_000 });
  await holdDown(page, "down-swipe");
  await expect(page.getByTestId("down-done")).toBeVisible({ timeout: 60_000 });
  expect(await against(helping)).toBe(50_000n);
  await context.close();
});

test("before the hand's end the screen says there is no 👎 to put, logged in or not", async ({ browser }) => {
  // Fails today: the screen says "Loading…" for good, and stops once somebody logs in. Drop this line with the fix.
  test.fail();
  const asking = await newcomer(chain, stand, 20n * USD);
  const { context, page } = await phoneOf(browser, stand, asking);
  await page.goto(`/down/raised/${raisedBy(asking, "5").handId}`);
  await expect(page.getByText(CLOSED)).toBeVisible({ timeout: 20_000 });
  await logIn(page);
  await expect(page.getByText(CLOSED)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("down-swipe")).toHaveCount(0);
  await context.close();
});

test("the 30 days end while the screen stands open: the 👎 is no longer offered, and the way in is gone from the hand's page", async ({ browser }) => {
  const [asking, helping] = [await newcomer(chain, stand, 20n * USD), await newcomer(chain, stand, 0n)];
  const { context, page } = await phoneOf(browser, stand, asking);
  const handId = await thanked(page, asking, helping, "5");
  await page.goto(`/my/raised/${handId}`);
  await expect(page.getByTestId("down-asker-row")).toBeVisible({ timeout: 30_000 });
  await jump(chain, 29 * DAY);
  await downOpen(page, handId);
  await expect(page.getByTestId("down-swipe")).toBeEnabled({ timeout: 20_000 });
  await jump(chain, DAY + 60);
  await expect(page.getByText(CLOSED)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("down-swipe")).toHaveCount(0);
  await page.goto(`/my/raised/${handId}`);
  await expect(page.getByText(/Thanked on/)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("down-asker-row")).toHaveCount(0);
  expect(await against(helping)).toBe(0n);
  await context.close();
});
