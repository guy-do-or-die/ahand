/**
 * /down where a 👎 can't be put, or is not put as it is in the plain case: before the Hand's end and
 * after its 30 days, a second one, from another account, out of what the account has counted, and
 * with the wallet's answer lost. A 👎 put end to end is chat.spec.ts (a helper's) and fund.spec.ts
 * (the raiser's); a "no" to it is why.spec.ts; a fund taken off the list is fund.spec.ts. Here too: a
 * 👎's words, on a public hand and on an unlisted one, read on the hand's page and in the marked
 * account's sheet by whoever can read the hand, and by nobody else: a raiser's on the helper it
 * thanked, and a helper's on the raiser who replied to it and let the hand run out.
 *
 *   STAND_SLOT=3 bunx playwright test tests/e2e/smoke/down.spec.ts
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { expect, test, type Browser, type Page } from "@playwright/test";
import { keccak256, stringToBytes, type Address, type Hex } from "viem";

import { devicePut, handKey } from "../lib/feat-my/store";
import { answerOpen, answerTo, BROKE, holdDown, logIn, newcomer, phoneOf, raisedBy, SEND, sendAs, type Person } from "../lib/people";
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

/** Moves inside the app, as a link on a screen does, keeping this tab's memory (the link it opened). */
async function inApp(page: Page, to: string): Promise<void> {
  await page.evaluate((path) => {
    history.pushState(null, "", path);
    dispatchEvent(new PopStateEvent("popstate"));
  }, to);
}

/** The words of the 👎 on this Hand as the chain keeps them: what they commit to. */
async function textHashOn(handId: string): Promise<Hex> {
  const logs = (await chain.client.getContractEvents({ address: signals, abi: abiOf("AHandSignals"), eventName: "Down", fromBlock: 0n })) as unknown as { args: { handId: bigint; textHash: Hex } }[];
  return logs.find((log) => log.args.handId === BigInt(handId))!.args.textHash;
}

/** The 👎 put by the asker on the helper it thanked, with words, on a Hand of `mode`: what the asker's own screen says. The asker's page is left open. */
async function downWithWords(browser: Browser, mode: "public" | "unlisted" | "hidden", words: string): Promise<{ handId: string; address: string; helping: Person; page: Page }> {
  const [asking, helping] = [await newcomer(chain, stand, 20n * USD), await newcomer(chain, stand, 0n)];
  const { page } = await phoneOf(browser, stand, asking);
  const raised = raisedBy(asking, "5", "--mode", mode);
  await answerOpen(page, "/thank", answerTo(raised.address, helping));
  await holdDown(page, "thank-swipe");
  await expect(page.getByTestId("thank-done")).toBeVisible({ timeout: 45_000 });
  await downOpen(page, raised.handId);
  await expect(page.getByTestId("down-reach")).toHaveAttribute("data-value", mode === "public" ? "public" : "link", { timeout: 20_000 });
  await expect(page.getByTestId("down-reach")).toHaveText(mode === "public" ? "Everyone will read it, with your 👎." : "Whoever has this hand's link will read it, with your 👎.");
  await page.getByTestId("down-text").fill(words);
  await holdDown(page, "down-swipe");
  await expect(page.getByTestId("down-done")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("down-words")).toHaveAttribute("data-state", "out", { timeout: 30_000 });
  await expect(page.getByTestId("down-words")).toContainText(words);
  await expect(page.getByTestId("down-words")).toContainText(mode === "public" ? "Your words are under the hand." : "Your words are with the hand.");
  // Back on the screen later, the words stand with the 👎 already put.
  await downOpen(page, raised.handId);
  await expect(page.getByTestId("down-said")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("down-words")).toHaveAttribute("data-state", "out", { timeout: 20_000 });
  return { handId: raised.handId, address: raised.address, helping, page };
}

/** What a reader finds under the marked account's 👎 in its sheet. */
async function downsIn(page: Page): Promise<ReturnType<Page["getByTestId"]>> {
  await page.getByTestId("shell-person-down-press").click({ timeout: 30_000 });
  await expect(page.getByTestId("shell-person-downs")).toHaveAttribute("data-state", "read", { timeout: 30_000 });
  return page.getByTestId("shell-person-down");
}

async function downOpen(page: Page, handId: string): Promise<void> {
  await page.goto(`/down/raised/${handId}`);
  await logIn(page);
  await expect(page.getByTestId("down-against")).toBeVisible({ timeout: 30_000 });
}

test("a second 👎 on the same hand is not offered, and on another device there is no answer to put one on", async ({ browser }) => {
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

test("a 👎's words on an unlisted hand are read by whoever holds its link, on the hand's page and in the helper's sheet, and by nobody else", async ({ browser }) => {
  const words = "Thanked, then never came.";
  const { handId, address, helping, page } = await downWithWords(browser, "unlisted", words);
  await page.context().close();
  // The chain keeps a hash keyed by the hand's link: a guess of the words checks nothing there.
  const textHash = await textHashOn(handId);
  expect(textHash).not.toBe(keccak256(stringToBytes(words)));
  expect(textHash).not.toBe(`0x${"00".repeat(32)}`);

  const holder = await phoneOf(browser, stand, await newcomer(chain, stand, 0n));
  await holder.page.goto(address);
  await expect(holder.page.getByTestId("hand-whys")).toContainText(words, { timeout: 30_000 });
  await expect(holder.page.getByTestId("hand-whys")).toContainText("Why the 👎");
  await inApp(holder.page, `/p/${helping.address}`);
  const held = await downsIn(holder.page);
  await expect(held).toHaveCount(1);
  await expect(held.first()).toContainText(words);
  await expect(held.first()).toContainText("as helper");
  // No hand is named outside the lens.
  await expect(held.first()).not.toContainText(`#${handId}`);
  await holder.context.close();

  const stranger = await phoneOf(browser, stand, await newcomer(chain, stand, 0n));
  await stranger.page.goto(`/p/${helping.address}`);
  const sealed = await downsIn(stranger.page);
  await expect(sealed.first()).toHaveAttribute("data-quiet", "sealed");
  await expect(sealed.first()).toContainText("The words can't be read here.");
  await expect(sealed.first()).not.toContainText(words);
  await stranger.context.close();
});

test("a 👎's words on a hidden hand go with the raiser who logs out: whoever is next at the device can't read them, in the same tab or after a reload", async ({ browser }) => {
  const words = "Thanked, then never came.";
  const { helping, page } = await downWithWords(browser, "hidden", words);
  await inApp(page, `/p/${helping.address}`);
  await expect((await downsIn(page)).first()).toContainText(words);

  // The helper's page stands open under the raiser's own sheet, with the words on it.
  await page.getByTestId("shell-person-open").click();
  await page.getByTestId("shell-person-log-out").click();
  await expect(page.getByTestId("shell-log-in")).toBeVisible({ timeout: 15_000 });
  const sealed = async () => {
    await expect(page.getByTestId("shell-person-down").first()).toHaveAttribute("data-quiet", "sealed", { timeout: 30_000 });
    await expect(page.getByTestId("shell-person-downs")).not.toContainText(words);
  };
  await sealed();
  // Read anew in the same tab, then in a page loaded anew.
  await inApp(page, "/");
  await expect(page.getByTestId("shell-person-down-press")).toHaveCount(0);
  await inApp(page, `/p/${helping.address}`);
  await downsIn(page);
  await sealed();
  await page.reload();
  await downsIn(page);
  await sealed();

  // The raiser, back in, reads them again.
  await logIn(page);
  await expect(page.getByTestId("shell-person-down").first()).toContainText(words, { timeout: 30_000 });
  await page.context().close();
});

test("a 👎's words on a public hand are read by everyone: under the hand and in the helper's sheet, with no link", async ({ browser }) => {
  const words = "Took the reward and stopped answering.";
  const { handId, address, helping, page } = await downWithWords(browser, "public", words);
  await page.context().close();
  expect(await textHashOn(handId)).toBe(keccak256(stringToBytes(words)));

  const reader = await phoneOf(browser, stand, await newcomer(chain, stand, 0n));
  // The hand's own public address, with nothing after #.
  await reader.page.goto(address.split("#")[0]!);
  await expect(reader.page.getByTestId("hand-whys")).toContainText(words, { timeout: 30_000 });
  await reader.page.goto(`/p/${helping.address}`);
  const read = await downsIn(reader.page);
  await expect(read.first()).toContainText(words);
  await expect(read.first()).toHaveAttribute("data-quiet", "");
  await reader.context.close();
});

/** What `raisedBy` prints of a Hand of its own: what the raiser's device keeps of it. */
interface Raised {
  handId: string;
  address: string;
  chainId: number;
  core: Address;
  raiser: Address;
  book: string;
  n: number;
  mode: string;
  title: string;
  content: string;
  salt?: string;
}

/**
 * The 👎 a helper puts on the raiser, with words: it answered from its own phone, the raiser
 * replied, and the hand of `mode` ran out with nobody thanked. The raiser's page is left open.
 */
async function downUnthanked(browser: Browser, mode: "public" | "unlisted", words: string): Promise<{ raised: Raised; asking: Person; page: Page }> {
  const [asking, helping] = [await newcomer(chain, stand, 20n * USD), await newcomer(chain, stand, USD)];
  const [raiser, helper] = [await phoneOf(browser, stand, asking), await phoneOf(browser, stand, helping)];
  const raised = raisedBy(asking, "5", "--mode", mode, "--days", "1") as Raised;
  await raiser.page.goto("/my/raised");
  await devicePut(raiser.page, [
    { store: "books", value: { raiser: raised.raiser.toLowerCase(), book: raised.book, next: raised.n + 1, repeats: true } },
    { store: "hands", value: { intent: `down-${raised.handId}`, raiser: raised.raiser.toLowerCase(), chainId: raised.chainId, core: raised.core, book: raised.book, n: raised.n, mode, title: raised.title, content: raised.content, ...(raised.salt ? { salt: raised.salt } : {}), hand: handKey(raised.chainId, raised.core, raised.handId), handId: raised.handId, status: "up" } },
  ]);
  await raiser.page.goto(`/my/raised/${raised.handId}`);
  await logIn(raiser.page);
  await raiser.page.getByTestId("my-unlock").click({ timeout: 20_000 });
  await expect(raiser.page.getByTestId("my-unlock")).toHaveAttribute("data-value", "unlocked", { timeout: 20_000 });

  await helper.page.goto(raised.address);
  await helper.page.getByTestId("hand-give").click({ timeout: 20_000 });
  await helper.page.getByTestId("give-words").fill("I can show you one.");
  // Logged in first: with nobody in, "Me" opens the way in itself.
  await logIn(helper.page);
  await helper.page.getByRole("radio", { name: "Me", exact: true }).click();
  await holdDown(helper.page, "give-swipe");
  await expect(helper.page.getByTestId("give-delivered")).toHaveAttribute("data-value", "1/1", { timeout: 20_000 });
  await expect(raiser.page.getByTestId("my-thread").locator('[data-from="giver"]')).toHaveCount(1, { timeout: 20_000 });
  await raiser.page.getByTestId("my-reply-input").fill("Yes, please. Thank you!");
  await raiser.page.getByTestId("my-reply-send").click();
  await expect(helper.page.getByTestId("give-thread").locator('[data-from="raiser"]')).toHaveCount(1, { timeout: 20_000 });

  await jump(chain, 2 * DAY);
  // The hand's page is read before there is any 👎, and again in the same tab right after it.
  await helper.page.goto(raised.address);
  await expect(helper.page.getByTestId("hand-expired")).toBeVisible({ timeout: 30_000 });
  await expect(helper.page.getByTestId("hand-whys")).toHaveCount(0);
  await inApp(helper.page, "/my/given");
  await helper.page.getByTestId("my-given-item").first().locator("a").click({ timeout: 20_000 });
  await helper.page.getByTestId("down-go").click({ timeout: 30_000 });
  await logIn(helper.page);
  await expect(helper.page.getByTestId("down-against")).toHaveAttribute("data-value", new RegExp(asking.address, "i"), { timeout: 30_000 });
  const asked = helper.wallet.asked(SEND);
  await helper.page.getByTestId("down-text").fill(words);
  await holdDown(helper.page, "down-swipe");
  await expect(helper.page.getByTestId("down-done")).toBeVisible({ timeout: 60_000 });
  await expect(helper.page.getByTestId("down-words")).toHaveAttribute("data-state", "out", { timeout: 30_000 });
  // The allowance and one 👎.
  expect(helper.wallet.asked(SEND)).toBe(asked + 2);
  expect(await against(asking)).toBe(50_000n);
  const down = helper.page.url();
  await inApp(helper.page, raised.address);
  await expect(helper.page.getByTestId("hand-whys")).toContainText(words, { timeout: 30_000 });
  // Back on the screen later, the words stand with the 👎 already put.
  await helper.page.goto(down);
  await expect(helper.page.getByTestId("down-said")).toBeVisible({ timeout: 30_000 });
  await expect(helper.page.getByTestId("down-words")).toHaveAttribute("data-state", "out", { timeout: 20_000 });
  await helper.context.close();
  return { raised, asking, page: raiser.page };
}

/** The words of a 👎 on the raiser's own page of the Hand: shut in a row, as its comments are. */
async function whysOnOwnPage(page: Page, handId: string, words: string): Promise<void> {
  await page.goto(`/my/raised/${handId}`);
  await logIn(page);
  await page.getByTestId("hand-comments-row").click({ timeout: 30_000 });
  await expect(page.getByTestId("hand-whys")).toContainText(words, { timeout: 30_000 });
}

test("a helper replied to and not thanked: its 👎's words on a public hand that ran out are read by everyone, under the hand and in the raiser's sheet, and after the reward went back", async ({ browser }) => {
  const words = "Said yes, then let the hand run out.";
  const { raised, asking, page } = await downUnthanked(browser, "public", words);
  await whysOnOwnPage(page, raised.handId, words);
  await page.context().close();

  const helper = await newcomer(chain, stand, 0n);
  const reader = await phoneOf(browser, stand, helper);
  // The hand's own public address, with nothing after #.
  await reader.page.goto(raised.address.split("#")[0]!);
  await expect(reader.page.getByTestId("hand-expired")).toBeVisible({ timeout: 30_000 });
  await expect(reader.page.getByTestId("hand-whys")).toContainText(words, { timeout: 30_000 });
  await sendAs(chain, helper, { address: raised.core, abi: abiOf("AHandCore"), functionName: "refund", args: [BigInt(raised.handId)] });
  await reader.page.reload();
  await expect(reader.page.getByTestId("hand-closed")).toHaveAttribute("data-value", "refunded", { timeout: 30_000 });
  await expect(reader.page.getByTestId("hand-whys")).toContainText(words, { timeout: 30_000 });
  await reader.page.goto(`/p/${asking.address}`);
  const read = await downsIn(reader.page);
  await expect(read).toHaveCount(1);
  await expect(read.first()).toContainText(words);
  await expect(read.first()).toContainText("as raiser");
  await reader.context.close();
});

test("a helper replied to and not thanked: its 👎's words on an unlisted hand that ran out are read by whoever holds the link, on the hand's page and in the raiser's sheet, and by nobody else", async ({ browser }) => {
  const words = "Said yes, then never came back.";
  const { raised, asking, page } = await downUnthanked(browser, "unlisted", words);
  await whysOnOwnPage(page, raised.handId, words);
  await page.context().close();

  const holder = await phoneOf(browser, stand, await newcomer(chain, stand, 0n));
  await holder.page.goto(raised.address);
  await expect(holder.page.getByTestId("hand-whys")).toContainText(words, { timeout: 30_000 });
  await inApp(holder.page, `/p/${asking.address}`);
  const held = await downsIn(holder.page);
  await expect(held.first()).toContainText(words);
  await expect(held.first()).toContainText("as raiser");
  await holder.context.close();

  const stranger = await phoneOf(browser, stand, await newcomer(chain, stand, 0n));
  await stranger.page.goto(raised.address.split("#")[0]!);
  await expect(stranger.page.getByTestId("hand-expired")).toBeVisible({ timeout: 30_000 });
  await expect(stranger.page.getByTestId("hand-whys")).toHaveCount(0);
  await stranger.page.goto(`/p/${asking.address}`);
  const sealed = await downsIn(stranger.page);
  await expect(sealed.first()).toHaveAttribute("data-quiet", "sealed");
  await expect(sealed.first()).not.toContainText(words);
  await stranger.context.close();
});
