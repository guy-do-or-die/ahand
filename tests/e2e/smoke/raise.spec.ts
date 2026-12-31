/**
 * /raise in a real browser against the stand's chain (feat-raise).
 *
 *   STAND_SLOT=1 bunx playwright test tests/e2e/smoke/raise.spec.ts
 *
 * Each test raises its own Hands through the screen with the dev wallet and checks them on the
 * chain afterwards: hands(id), handsCount, the raiser's nonce, the address opened by the craft tool
 * and by a second browser context. Time is read from the chain only.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { createWalletClient, erc20Abi, http, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";

import { account, pickDevAccount } from "../lib/accounts";
import { chainNow, handsCount, hands, pauseBlocks, resumeBlocks, rpc, type Rpc } from "../lib/rpc";
import { readStand, tokenOf, type StandInfo } from "../lib/stand";
import { BATCH_WALLET_NAME, injectBatchWallet } from "../lib/feat-raise/batch-wallet";
import { answerPrompts, compose, copied, copiedShort, craft, dumpDb, escrowKeys, keptHands, swipe, swipeWith } from "../lib/feat-raise/raise";
import { allowClipboard } from "../lib/clipboard";
import { HOLD_PRESS_MS, way } from "../lib/ways";

const DAY = 86_400;
const USD = 1_000_000n;

test.describe.configure({ mode: "serial" });

let stand: StandInfo;
let chain: Rpc;

test.beforeAll(() => {
  stand = readStand();
  chain = rpc(stand.rpc);
});

test.afterEach(async () => {
  // A failed pause test must not leave the stand without blocks.
  await resumeBlocks(chain);
});

/** With RAISE_SHOTS_DIR set, the states this file reaches are also kept as pictures there. */
async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env.RAISE_SHOTS_DIR;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${name}.png`), fullPage: true });
}

async function fresh(browser: Browser, prepare?: (context: BrowserContext) => Promise<void>): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await allowClipboard(context);
  await prepare?.(context);
  const page = await context.newPage();
  page.on("dialog", (dialog) => void dialog.accept());
  await page.goto("/raise");
  await expect(page.getByTestId("raise-what")).toBeVisible({ timeout: 20_000 });
  return { context, page };
}

interface Seen {
  handId: bigint;
  dataHash: Hex;
}

async function upOf(page: Page): Promise<Seen> {
  const up = page.getByTestId("raise-up");
  await expect(up).toBeVisible({ timeout: 30_000 });
  await expect(up).toContainText(/Your hand is up|Рука поднята/);
  return { handId: BigInt((await up.getAttribute("data-hand-id"))!), dataHash: (await up.getAttribute("data-data-hash")) as Hex };
}

async function openedTitle(browser: Browser, address: string): Promise<string> {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await page.goto(address);
  const card = page.getByTestId("hand-card");
  await expect(card).toBeVisible({ timeout: 20_000 });
  const text = await card.innerText();
  await context.close();
  return text;
}

test("an unlisted hand of 50 test dollars: up, on chain with the network's 30 days, and the copied address opens elsewhere", async ({ browser }) => {
  const { context, page } = await fresh(browser);
  const title = `A quiet room in Tbilisi for a week ${Date.now() % 100000}`;
  await compose(page, { title, details: "June 3 to 10, up to $40 a night.", reward: "50" });
  const before = await chainNow(chain);
  await swipe(page, 1);
  const { handId, dataHash } = await upOf(page);

  const row = await hands(chain, stand.core, handId);
  expect(row.raiser).toBe(account(1).address);
  expect(row.reward).toBe(50n * USD);
  expect(row.dataHash).toBe(dataHash);
  expect(row.expiry).toBeGreaterThanOrEqual(before.timestamp + 30 * DAY);
  expect(row.expiry).toBeLessThanOrEqual(row.openedAt + 30 * DAY);

  const address = await copied(page);
  expect(address).toMatch(new RegExp(`/${handId}\\?d=[A-Za-z0-9_-]+#[A-Za-z0-9_-]+$`));
  const opened = craft<{ ok: boolean; handId: string; shape: string; description: { status: string; title: string; content: string } }>("open", address);
  expect(opened.shape).toBe("described");
  expect(opened.description.status).toBe("attached");
  expect(opened.description.title).toBe(title);

  const shown = await openedTitle(browser, address);
  expect(shown).toContain(title);
  expect(shown).toContain("$50");

  // The short link that is copied first: the card key before # (16 characters), K after it; it opens the same Hand.
  const short = await copiedShort(page);
  expect(short).toMatch(/\/[A-Za-z0-9_-]{16}#[A-Za-z0-9_-]{23}$/);
  const shownShort = await openedTitle(browser, short);
  expect(shownShort).toContain(title);
  expect(shownShort).toContain("$50");

  // From here straight to the Hand's own page, where its answers come.
  await page.getByTestId("raise-own").click();
  await expect(page).toHaveURL(new RegExp(`/my/raised/(?:[0-9]+/)?${handId}$`));
  await expect(page.locator("main")).toContainText(title);
  await context.close();
});

test("the picture's ground is the sender's choice: the switch under the preview turns it to ink, the choice is kept on the device, and the address and the short link handed over carry it and open as before", async ({ browser, request }) => {
  const { context, page } = await fresh(browser);
  const title = `Who can lend a ladder in Porto ${Date.now() % 100000}`;
  await compose(page, { title, details: "For one afternoon.", reward: "5" });
  const said = page.getByTestId("raise-unfurl-ground-said");
  const ground = page.getByTestId("raise-unfurl-ground");
  await expect(said).toHaveAttribute("data-value", "paper");
  await expect(said).toHaveText("Light picture");
  const paper = await page.getByTestId("raise-unfurl-card").locator("div > div").first().evaluate((node) => getComputedStyle(node).backgroundColor);
  await ground.click();
  await expect(said).toHaveAttribute("data-value", "ink");
  await expect(said).toHaveText("Dark picture");
  await expect(ground).toHaveAttribute("aria-pressed", "true");
  const ink = await page.getByTestId("raise-unfurl-card").locator("div > div").first().evaluate((node) => getComputedStyle(node).backgroundColor);
  expect(ink).not.toBe(paper);
  // The page's own theme is not the picture's: it stays as it was.
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBeUndefined();

  await swipe(page, 1);
  const { handId } = await upOf(page);
  const address = await copied(page);
  expect(address).toMatch(new RegExp(`/${handId}\\?d=[A-Za-z0-9_-]+&th=d#[A-Za-z0-9_-]+$`));
  // The word stands outside the link: the SDK's own reader opens the address as the same Hand.
  const opened = craft<{ ok: boolean; handId: string; description: { status: string; title: string } }>("open", address);
  expect(opened.description.status).toBe("attached");
  expect(opened.description.title).toBe(title);
  expect(await openedTitle(browser, address)).toContain(title);
  // The page the preview service writes for that address names the picture on ink.
  const html = await (await request.get(address.slice(0, address.indexOf("#")))).text();
  expect(html).toMatch(/property="og:image" content="[^"]*th=d/);
  // The short link takes no query: it stands for the address that carries the choice, and opens the same Hand.
  const short = await copiedShort(page);
  expect(short).not.toContain("th=d");
  expect(await openedTitle(browser, short)).toContain(title);

  // Kept on the device: a new raise starts on ink, and the switch turns it back.
  await page.goto("/raise");
  await expect(page.getByTestId("raise-what")).toBeVisible({ timeout: 20_000 });
  await compose(page, { title: `${title} again`, reward: "5" });
  await expect(page.getByTestId("raise-unfurl-ground-said")).toHaveAttribute("data-value", "ink");
  await page.getByTestId("raise-unfurl-ground").click();
  await expect(page.getByTestId("raise-unfurl-ground-said")).toHaveAttribute("data-value", "paper");
  await context.close();
});

test("hidden at 180 days, public, and one with no reward (no approve); each holds describeHand's dataHash; root keys differ", async ({ browser }) => {
  const { context, page } = await fresh(browser);
  const raiser = account(1).address;
  const rootKeys: Address[] = [];

  // Hidden, the 180-day chip: the contract's cap less ten minutes, never refused as too late.
  await compose(page, { title: "Someone who repairs film cameras", details: "A Zenit E, the shutter sticks.", reward: "5", days: 180, mode: "hidden" });
  await swipe(page, 1);
  let seen = await upOf(page);
  let row = await hands(chain, stand.core, seen.handId);
  expect(row.dataHash).toBe(seen.dataHash);
  const cap = Number(await chain.client.readContract({ address: stand.core, abi: [{ type: "function", name: "MAX_EXPIRY_PERIOD", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] }], functionName: "MAX_EXPIRY_PERIOD" }));
  expect(row.expiry).toBeLessThanOrEqual(row.openedAt + cap - 600);
  expect(row.expiry).toBeGreaterThan(row.openedAt + cap - 700);
  rootKeys.push(row.rootKey);
  const hidden = await copied(page);
  expect(hidden).toMatch(/\/h\/#[A-Za-z0-9_-]+$/);
  expect(craft<{ description: { title: string } }>("open", hidden).description.title).toBe("Someone who repairs film cameras");

  // Public.
  await page.getByRole("button", { name: /Raise another hand/ }).click();
  await compose(page, { title: "A bass player for Saturday", details: "Jazz standards, two sets.", reward: "20", mode: "public" });
  await swipe(page, 1);
  seen = await upOf(page);
  row = await hands(chain, stand.core, seen.handId);
  expect(row.dataHash).toBe(seen.dataHash);
  rootKeys.push(row.rootKey);
  const pub = craft<{ shape: string; description: { content: string } }>("open", await copied(page));
  expect(pub.shape).toBe("described");
  expect(pub.description.content).toBe("Jazz standards, two sets.");
  // Its short link is open: the open key alone, nothing after #, and it opens the same Hand elsewhere.
  const pubShort = await copiedShort(page);
  expect(pubShort).toMatch(/\/[A-Za-z0-9_-]{12}$/);
  expect(await openedTitle(browser, pubShort)).toContain("A bass player for Saturday");

  // No reward: "your call" at zero; exactly one action leaves the account (no approve).
  await page.getByRole("button", { name: /Raise another hand/ }).click();
  await compose(page, { title: "A thank-you for a good book tip", reward: { custom: "0" } });
  await expect(page.getByTestId("raise-no-reward")).toBeVisible();
  await page.locator("#raise-preview").getByRole("radio", { name: "On the page" }).click();
  await expect(page.getByTestId("raise-preview")).toContainText("No reward: a thank-you only");
  const nonce = await chain.client.getTransactionCount({ address: raiser });
  await swipe(page, 1);
  seen = await upOf(page);
  row = await hands(chain, stand.core, seen.handId);
  expect(row.reward).toBe(0n);
  expect(row.dataHash).toBe(seen.dataHash);
  expect(await chain.client.getTransactionCount({ address: raiser })).toBe(nonce + 1);
  rootKeys.push(row.rootKey);

  expect(new Set(rootKeys.map((key) => key.toLowerCase())).size).toBe(3);
  await context.close();
});

/** Lets the raiser's account spend `amount` for Core from the test side, so a paused chain holds only the raise. */
async function preApprove(index: number, amount: bigint): Promise<void> {
  const wallet = createWalletClient({ account: privateKeyToAccount(account(index).privateKey), chain: foundry, transport: http(stand.rpc) });
  const hash = await wallet.writeContract({ address: tokenOf(stand, "usd").address, abi: erc20Abi, functionName: "approve", args: [stand.core, amount] });
  await chain.client.waitForTransactionReceipt({ hash });
}

async function pausedRaise(page: Page, index: number): Promise<bigint> {
  await compose(page, { title: `Paused raise ${index} ${Date.now() % 100000}`, details: "Sent while no blocks are made.", reward: "5" });
  await expect(page.getByTestId("raise-swipe")).toBeEnabled({ timeout: 15_000 });
  const count = await handsCount(chain, stand.core);
  await pauseBlocks(chain);
  await page.getByTestId("raise-swipe").click({ delay: HOLD_PRESS_MS });
  await answerPrompts(page, index);
  // The raise is in the pool and its hash is on the device before the reload.
  await expect.poll(async () => JSON.parse(await dumpDb(page)).hands.some((h: { status?: string }) => h.status === "sent"), { timeout: 20_000 }).toBe(true);
  // While the raise is on its way nothing in the form can be changed: what was pressed is what
  // goes. Every control in the sections is off, none of them is in front, and the side stays.
  await expect(page.getByTestId("raise-what")).toBeDisabled();
  await expect(page.getByTestId("raise-details")).toBeDisabled();
  await expect(page.getByTestId("raise-reward-chip").first()).toBeDisabled();
  await expect(page.locator('.ah-sections .ah-section[data-front="true"]')).toHaveCount(0);
  await expect(page.locator("#raise-preview").getByRole("radio", { name: "On the page" })).toBeEnabled();
  await page.reload();
  await expect(page.getByTestId("raise-pending")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("raise-pending")).toContainText("Your last raise is still on its way");
  await resumeBlocks(chain);
  return count;
}

test("a reload while the raise waits for a block sends nothing again, and the screen resumes", async ({ browser }) => {
  const { context, page } = await fresh(browser);
  await preApprove(1, 5n * USD);
  const count = await pausedRaise(page, 1);
  const { handId } = await upOf(page);
  expect(await handsCount(chain, stand.core)).toBe(count + 1n);
  // Some blocks later still exactly one more.
  await chain.test.mine({ blocks: 3 });
  expect(await handsCount(chain, stand.core)).toBe(count + 1n);

  // An account that repeats gets its link back after one confirmation.
  await page.getByTestId("raise-copy-show").click();
  await answerPrompts(page, 1);
  const address = await copied(page);
  expect(craft<{ handId: string }>("open", address).handId).toBe(handId.toString());
  await context.close();
});

test("an account that answers differently: the link survives the reload from the locked copy; no seed in clear storage; the tick empties escrow", async ({ browser }) => {
  const { context, page } = await fresh(browser);
  await preApprove(5, 5n * USD);
  const count = await pausedRaise(page, 5);
  const { handId } = await upOf(page);
  expect(await handsCount(chain, stand.core)).toBe(count + 1n);
  await expect(page.getByTestId("raise-locked-copy")).toContainText("Your account can't rebuild this link later.");

  const address = await copied(page);
  const opened = craft<{ handId: string; description: { status: string } }>("open", address);
  expect(opened.handId).toBe(handId.toString());
  expect(opened.description.status).toBe("attached");
  const shown = await openedTitle(browser, address);
  expect(shown).toContain("Paused raise 5");

  const forms = craft<{ hex: string; base64url: string; digits: string }>("secrets", address);
  const search = (dump: string) => [forms.hex, forms.base64url, forms.digits].filter((form) => dump.toLowerCase().includes(form.toLowerCase()));
  const before = await dumpDb(page);
  expect(JSON.parse(before).escrow.length).toBe(1);
  expect(search(before)).toEqual([]);

  await page.getByTestId("raise-saved-tick").check();
  await expect(page.getByTestId("raise-copy-gone")).toBeVisible();
  expect(await escrowKeys(page)).toEqual([]);
  expect(search(await dumpDb(page))).toEqual([]);
  await context.close();
});

test("the compose state: one level-one heading bound to its field, the raiser in words before an account is connected, and the caps hold", async ({ browser }) => {
  const { context, page } = await fresh(browser);

  // The page's question is its heading, and still the field's label.
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("What are you looking for?");
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  await expect(page.getByLabel("What are you looking for?")).toHaveAttribute("data-testid", "raise-what");

  // No account yet: the preview names no address, least of all the zero one.
  await page.getByTestId("raise-what").fill("A quiet room in Tbilisi for a week");
  await page.locator("#raise-preview").getByRole("radio", { name: "On the page" }).click();
  const preview = page.getByTestId("raise-preview");
  // The card's own "Asked by" row says the address comes once an account is connected.
  await expect(preview.locator('.ah-hand__foot[data-raiser="later"]')).toHaveText(/Asked by\s*your address, once you log in/);
  await expect(preview).toHaveAttribute("data-raiser", "none");
  expect(await preview.innerText()).not.toMatch(/0x[0-9a-fA-F]/);
  await shot(page, "smoke-compose-no-account");

  // "Your call" pressed puts the caret in the amount at once, so the next thing typed is the amount.
  await page.locator('[data-testid="raise-reward-chip"][data-value="custom"]').click();
  await expect(page.getByTestId("raise-reward-custom").locator("input")).toBeFocused();
  await page.locator('[data-testid="raise-reward-chip"][data-value="20"]').click();

  // The title: 160 characters fit, the 161st stops the swipe and says why.
  await expect(page.getByTestId("raise-title-count")).toHaveText("Title: 34 of 160 characters");
  await expect(page.getByTestId("raise-swipe")).toBeEnabled({ timeout: 15_000 });
  await page.getByTestId("raise-what").fill("t".repeat(161));
  await expect(page.getByTestId("raise-title-count")).toHaveText("Title: 161 of 160 characters");
  await expect(page.getByTestId("raise-title-count")).toHaveAttribute("data-over", "true");
  await expect(page.getByTestId("raise-too-long")).toHaveText("The title is too long: 161 of 160 characters. Move the rest to the details.");
  await expect(page.getByTestId("raise-swipe")).toBeDisabled();
  await shot(page, "smoke-title-too-long");
  await page.getByTestId("raise-what").fill("t".repeat(160));
  await expect(page.getByTestId("raise-too-long")).toHaveCount(0);
  await expect(page.getByTestId("raise-swipe")).toBeEnabled();

  // The details stand under the title from the start, with a name of their own for a screen reader.
  await expect(page.getByRole("textbox", { name: "Details" })).toHaveAttribute("data-testid", "raise-details");
  // Enter in the title goes on in the details, and Backspace at their start goes back.
  await page.getByTestId("raise-what").press("End");
  await page.getByTestId("raise-what").press("Enter");
  await expect(page.getByTestId("raise-details")).toBeFocused();
  await expect(page.getByTestId("raise-what")).toHaveValue("t".repeat(160));
  await page.getByTestId("raise-details").press("Backspace");
  await expect(page.getByTestId("raise-what")).toBeFocused();
  // The details: the field stops at 1000 characters.
  await page.getByTestId("raise-details").fill("d".repeat(1200));
  expect((await page.getByTestId("raise-details").inputValue()).length).toBe(1000);
  await expect(page.getByTestId("raise-details-count")).toHaveText("Details: 1000 of 1000 characters");
  await expect(page.getByTestId("raise-swipe")).toBeEnabled();
  // Text of several lines put into the title is parted: the first line stays, the rest goes to
  // the head of the details. With it the details are over, and the swipe waits.
  await page.getByTestId("raise-what").fill(`A quiet room\n${"x".repeat(9)}`);
  await expect(page.getByTestId("raise-what")).toHaveValue("A quiet room");
  await expect(page.getByTestId("raise-details")).toHaveValue(`${"x".repeat(9)}\n${"d".repeat(1000)}`);
  await expect(page.getByTestId("raise-details-count")).toHaveText("Details: 1010 of 1000 characters");
  await expect(page.getByTestId("raise-too-long")).toHaveAttribute("data-value", "details");
  await expect(page.getByTestId("raise-swipe")).toBeDisabled();
  await page.getByTestId("raise-what").fill("A quiet room in Tbilisi for a week");
  await page.getByTestId("raise-details").fill("June 3 to 10.");
  await expect(page.getByTestId("raise-swipe")).toBeEnabled();
  await context.close();
});

test("a public hand with its words at the caps: what stands before # stays under 8 KB, is served, and opens", async ({ browser }) => {
  const { context, page } = await fresh(browser);
  // Three-byte characters: the heaviest words the fields take, counted in the address.
  const title = "手".repeat(160);
  const details = "助".repeat(1000);
  await compose(page, { title, details, reward: "5", mode: "public" });
  await expect(page.getByTestId("raise-title-count")).toHaveText("Title: 160 of 160 characters");
  await expect(page.getByTestId("raise-details-count")).toHaveText("Details: 1000 of 1000 characters");
  await expect(page.getByTestId("raise-too-long")).toHaveCount(0);
  await swipe(page, 1);
  const { handId } = await upOf(page);

  const address = await copied(page);
  const before = address.slice(0, address.indexOf("#"));
  expect(before.length).toBeGreaterThan(4000);
  expect(before.length).toBeLessThanOrEqual(8000);
  expect((await fetch(before)).status).toBe(200);
  const opened = craft<{ handId: string; shape: string; description: { status: string; title: string; content: string } }>("open", address);
  expect(opened.handId).toBe(handId.toString());
  expect(opened.shape).toBe("described");
  expect(opened.description).toMatchObject({ status: "attached", title, content: details });
  await context.close();
});

test("an account with a window of its own: while each window is open, one line under the step says why it asks", async ({ browser }) => {
  // Account 4 has never let Core spend for it here, so the raise is two calls and goes as a batch.
  let wallet!: Awaited<ReturnType<typeof injectBatchWallet>>;
  const { context, page } = await fresh(browser, async (ctx) => {
    wallet = await injectBatchWallet(ctx, stand.rpc, account(4).privateKey);
  });
  const usd = tokenOf(stand, "usd").address;
  const reset = createWalletClient({ account: privateKeyToAccount(account(4).privateKey), chain: foundry, transport: http(stand.rpc) });
  await chain.client.waitForTransactionReceipt({ hash: await reset.writeContract({ address: usd, abi: erc20Abi, functionName: "approve", args: [stand.core, 0n] }) });

  await compose(page, { title: `Why the window ${Date.now() % 100000}`, details: "Each window says what it asks for.", reward: "5" });
  // Every window held open until the test answers it: the two keys confirmations, then the batch.
  const firstKeys = wallet.hold("personal_sign");
  const secondKeys = wallet.hold("personal_sign");
  const batch = wallet.hold("wallet_sendCalls");
  await swipeWith(page, BATCH_WALLET_NAME);

  const steps = page.getByTestId("raise-steps");
  const why = steps.getByTestId("kit-window-why");
  await expect(steps).toHaveAttribute("data-step", "keys");
  await expect(why).toHaveText("This confirmation makes your link and the inbox for answers.");
  await shot(page, "smoke-why-keys");
  firstKeys();
  // The first time on this device the confirmation is asked again, and the line says what for.
  await expect(why).toHaveText("A second time, to check this device gets the same keys.");
  secondKeys();
  await expect(steps).toHaveAttribute("data-step", "allow");
  await expect(why).toHaveText(/^Core will take exactly \S+, only for this hand\.$/);
  await expect(why).toContainText("5");
  await shot(page, "smoke-why-allow");
  batch();
  // The batch is in the account's hands: no window is open, so no line.
  await expect.poll(() => wallet.batches().length, { timeout: 20_000 }).toBe(1);
  await expect(page.getByTestId("kit-window-why")).toHaveCount(0);
  wallet.report("landed");
  await context.close();
});

test("a wallet that takes approve and raise as one batch: a reload before the batch's hash is known keeps the record and the locked seed, and the account that sent it finds the hand", async ({ browser }) => {
  // Account 3 has never let Core spend for it here, so the raise is two calls and goes as a batch.
  let wallet!: Awaited<ReturnType<typeof injectBatchWallet>>;
  const { context, page } = await fresh(browser, async (ctx) => {
    wallet = await injectBatchWallet(ctx, stand.rpc, account(3).privateKey, { differs: true });
  });
  const usd = tokenOf(stand, "usd").address;
  const balanceOf = (who: Address) => chain.client.readContract({ address: usd, abi: erc20Abi, functionName: "balanceOf", args: [who] });
  // Whatever an earlier run left: no allowance, so the approve is needed again.
  const reset = createWalletClient({ account: privateKeyToAccount(account(3).privateKey), chain: foundry, transport: http(stand.rpc) });
  await chain.client.waitForTransactionReceipt({ hash: await reset.writeContract({ address: usd, abi: erc20Abi, functionName: "approve", args: [stand.core, 0n] }) });

  const title = `One batch ${Date.now() % 100000}`;
  await compose(page, { title, details: "Approve and raise, in the wallet's hands as one.", reward: "5" });
  const count = await handsCount(chain, stand.core);
  const nonce = await chain.client.getTransactionCount({ address: wallet.address });
  const held = await balanceOf(wallet.address);
  await swipeWith(page, BATCH_WALLET_NAME);

  // The wallet took the batch (one ask, two calls) and still calls it pending; the chain has the hand.
  await expect.poll(() => wallet.batches().length, { timeout: 20_000 }).toBe(1);
  expect(wallet.batches()[0]!.hashes.length).toBe(2);
  await expect.poll(() => handsCount(chain, stand.core), { timeout: 20_000 }).toBe(count + 1n);
  expect(held - (await balanceOf(wallet.address))).toBe(5n * USD);
  const batchId = wallet.batches()[0]!.id;

  // The device kept the record under the batch's id before any hash was known, and the locked seed.
  await expect.poll(async () => (await keptHands(page)).map((h) => [h.status, h.batchId, h.txHash ?? null]), { timeout: 20_000 }).toEqual([["sent", batchId, null]]);
  expect(await escrowKeys(page)).toHaveLength(1);
  await expect(page.getByTestId("raise-tx-rail")).toHaveAttribute("data-value", "sent");

  // The reload: the follow is gone, and the wallet does not come back (its mark taken out, as a
  // wallet locked meanwhile or another browser would leave it): nobody is in.
  await page.evaluate(() => localStorage.removeItem("ahand-wallet"));
  await page.reload();
  const pending = page.getByTestId("raise-pending");
  await expect(pending).toBeVisible({ timeout: 20_000 });
  await expect(pending).toContainText("Your last raise is still on its way");
  await expect(pending).toHaveAttribute("data-batch", batchId);
  await expect(page.getByTestId("raise-error")).toHaveAttribute("data-value", "raise.error.connectToLook");
  await shot(page, "smoke-batch-pending-connect");

  // Another account cannot know this batch, and is told so.
  await page.getByTestId("raise-pending-connect").click();
  await page.getByTestId("dev-account-2").click();
  await expect(page.getByTestId("raise-error")).toHaveAttribute("data-value", "raise.error.otherAccount");
  await expect(page.getByTestId("raise-error")).toContainText(wallet.address);
  await shot(page, "smoke-batch-pending-other-account");

  // The account that sent it: the screen asks the wallet for the batch, and sends nothing.
  const statusAsks = wallet.asked("wallet_getCallsStatus");
  await page.getByTestId("raise-pending-connect").click();
  await page.getByTestId("kit-connect-option").filter({ hasText: BATCH_WALLET_NAME }).click();
  await expect.poll(() => wallet.asked("wallet_getCallsStatus"), { timeout: 20_000 }).toBeGreaterThan(statusAsks);
  await expect(pending).toBeVisible();
  await expect(page.getByTestId("raise-error")).toHaveCount(0);

  // The wallet names the batch's hash: the hand is up, with its link from the locked copy.
  wallet.report("landed");
  const { handId } = await upOf(page);
  await expect(page.getByTestId("raise-locked-copy")).toContainText("Your account can't rebuild this link later.");
  await shot(page, "smoke-batch-up");
  const row = await hands(chain, stand.core, handId);
  expect(row.raiser).toBe(wallet.address);
  expect(row.reward).toBe(5n * USD);
  const address = await copied(page);
  const opened = craft<{ handId: string; description: { status: string; title: string } }>("open", address);
  expect(opened.handId).toBe(handId.toString());
  expect(opened.description).toMatchObject({ status: "attached", title });

  // Nothing was sent twice: one batch, two actions from the account, one hand.
  expect(wallet.asked("wallet_sendCalls")).toBe(1);
  expect(wallet.asked("eth_sendTransaction")).toBe(0);
  expect(await chain.client.getTransactionCount({ address: wallet.address })).toBe(nonce + 2);
  expect(await handsCount(chain, stand.core)).toBe(count + 1n);
  const [kept] = await keptHands(page);
  expect(kept).toMatchObject({ status: "up", batchId, handId: handId.toString(), txHash: wallet.batches()[0]!.hashes[1] });
  await context.close();
});

test("the hand that is up stays on its history entry: Back from the card and the reminder returns to it, a new raise is a new entry, and a reload goes to the hand's own page", async ({ browser }) => {
  const { context, page } = await fresh(browser);
  await compose(page, { title: `Back to the hand ${Date.now() % 100000}`, reward: "5" });
  await swipe(page, 1);
  const { handId } = await upOf(page);
  const up = page.getByTestId("raise-up");

  // Away and Back: the hand, not an empty form.
  // Printing stands with the code: the same code on paper.
  await way(page, "raise-qr");
  await page.getByTestId("raise-print").click();
  await expect(page).toHaveURL(/\/print$/);
  await page.goBack();
  await expect(up).toHaveAttribute("data-hand-id", handId.toString());
  await expect(page.getByTestId("raise-what")).toHaveCount(0);
  await way(page, "raise-reminder");
  await expect(page).toHaveURL(new RegExp(`/care/${handId}$`));
  await page.goBack();
  await expect(up).toHaveAttribute("data-hand-id", handId.toString());

  // The code opens in a sheet over the page and leaves the page as it was.
  await way(page, "raise-qr");
  await expect(page.getByTestId("raise-qr-code").locator("[data-qr-dense]")).toBeVisible();
  await page.locator("dialog[open] .ah-sheet__close").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(up).toBeVisible();

  // A new raise is a new entry: Back from its form returns to this hand, Forward to the form.
  await page.getByRole("button", { name: /Raise another hand/ }).click();
  await expect(page.getByTestId("raise-what")).toBeVisible();
  // A new hand starts from nothing: the last hand's reward (5) is not carried over.
  await expect(page.locator('[data-testid="raise-reward-chip"][aria-checked="true"]')).toHaveAttribute("data-value", "20");
  await page.goBack();
  await expect(up).toHaveAttribute("data-hand-id", handId.toString());
  await page.goForward();
  await expect(page.getByTestId("raise-what")).toBeVisible();
  await expect(up).toHaveCount(0);
  await page.goBack();
  await expect(up).toBeVisible();

  // A reload empties the tab's memory: the entry leads to the hand's own page, where it is found again.
  await page.reload();
  await expect(page).toHaveURL(new RegExp(`/my/raised/${handId}$`));
  await context.close();
});

test("the form is kept as it is typed: a reload brings the words and the choices back, and once the hand is up the form is empty", async ({ browser }) => {
  const { context, page } = await fresh(browser);
  const title = `A ladder for a day ${Date.now() % 100000}`;
  const details = "Three metres, near the station.";
  // Neither the days nor the mode is the one a new form starts with, so both are seen coming back.
  await compose(page, { title, details, reward: "50", days: 90, mode: "public" });
  const chosen = (kind: string) => page.locator(`[data-testid="${kind}"][aria-checked="true"]`);

  // A reload, as a social login's way back or a phone that dropped the tab makes one.
  await page.reload();
  await expect(page.getByTestId("raise-what")).toHaveValue(title, { timeout: 20_000 });
  await expect(page.getByTestId("raise-details")).toHaveValue(details);
  await expect(chosen("raise-reward-chip")).toHaveAttribute("data-value", "50");
  await expect(chosen("raise-expiry-chip")).toHaveAttribute("data-value", "90");
  await expect(page.locator('[data-testid="raise-visibility"][data-value="public"] input')).toBeChecked();

  // Emptied, it is not kept.
  await page.getByTestId("raise-what").fill("");
  await page.getByTestId("raise-details").fill("");
  await page.reload();
  await expect(page.getByTestId("raise-what")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("raise-what")).toHaveValue("");

  // Raised: the form left the tab before the hand went up, so it never comes back to be raised twice.
  await compose(page, { title, details, reward: "5" });
  await swipe(page, 1);
  const { handId } = await upOf(page);
  // Gone from the tab before any reload could take it.
  expect(await page.evaluate(() => sessionStorage.getItem("ahand-raise-draft"))).toBeNull();
  await page.reload();
  await expect(page).toHaveURL(new RegExp(`/my/raised/${handId}$`));
  await page.goto("/raise");
  await expect(page.getByTestId("raise-what")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("raise-what")).toHaveValue("");
  await expect(page.getByTestId("raise-details")).toHaveValue("");
  await context.close();
});

/** Logs out in the person sheet, as a person does. */
async function logOut(page: Page): Promise<void> {
  await page.getByTestId("shell-person-open").click();
  await page.getByTestId("shell-person-log-out").click();
  await expect(page.getByTestId("shell-log-in")).toBeVisible();
}

/** The form as a first visit finds it, with nothing of it kept in the tab. */
async function expectNew(page: Page): Promise<void> {
  await expect(page.getByTestId("raise-what")).toHaveValue("");
  await expect(page.getByTestId("raise-details")).toHaveValue("");
  await expect(page.locator('[data-testid="raise-reward-chip"][aria-checked="true"]')).toHaveAttribute("data-value", "20");
  await expect(page.locator('[data-testid="raise-visibility"][data-value="unlisted"] input')).toBeChecked();
  expect(await page.evaluate(() => sessionStorage.getItem("ahand-raise-draft"))).toBeNull();
}

test("words typed and not raised stay when their person logs in and go when they log out, here or in another tab: the next account finds a new form", async ({ browser }) => {
  const { context, page } = await fresh(browser);
  const title = `Someone to sit with my father ${Date.now() % 100000}`;
  const details = "He was let out of hospital on Monday.";
  const typed = async (on: Page) => {
    await expect(on.getByTestId("raise-what")).toHaveValue(title);
    await expect(on.getByTestId("raise-details")).toHaveValue(details);
  };

  // Typed with nobody in: they are the words of whoever logs in next.
  await compose(page, { title, details, reward: "50", mode: "hidden" });
  await pickDevAccount(page, 1);
  await typed(page);
  await logOut(page);
  await expectNew(page);
  await pickDevAccount(page, 2);
  await expectNew(page);
  await page.reload();
  await expect(page.getByTestId("raise-what")).toBeVisible({ timeout: 20_000 });
  await expectNew(page);

  // Logged in and out on another screen of the site, which never drew this form.
  await compose(page, { title, details, reward: "5" });
  await page.goto("/my");
  await pickDevAccount(page, 1);
  await logOut(page);
  await page.goto("/raise");
  await expect(page.getByTestId("raise-what")).toBeVisible({ timeout: 20_000 });
  await expectNew(page);

  // Logged out in another tab.
  await pickDevAccount(page, 1);
  await compose(page, { title, details, reward: "5" });
  const other = await context.newPage();
  await other.goto("/raise");
  await expect(other.getByTestId("raise-what")).toBeVisible({ timeout: 20_000 });
  await pickDevAccount(other, 1);
  await typed(page);
  await logOut(other);
  await expect(page.getByTestId("shell-log-in")).toBeVisible();
  await expectNew(page);
  await context.close();
});

test("a raise that has left goes up after its raiser logged out in another tab, with its link, and leaves a new form behind it", async ({ browser }) => {
  const { context, page } = await fresh(browser);
  const other = await context.newPage();
  await other.goto("/raise");
  await expect(other.getByTestId("raise-what")).toBeVisible({ timeout: 20_000 });
  await pickDevAccount(other, 1);
  await pickDevAccount(page, 1);
  const title = `A lift to the clinic ${Date.now() % 100000}`;
  await compose(page, { title, details: "At eight in the morning.", reward: "5" });
  // The reward's permission is there already, so what waits for a block is the raise itself.
  await preApprove(1, 5n * USD);
  await pauseBlocks(chain);
  await swipe(page, 1);
  await expect(page.getByTestId("raise-tx-rail")).toBeVisible({ timeout: 30_000 });
  await logOut(other);
  await expect(page.getByTestId("shell-log-in")).toBeAttached();
  // What is being raised is still what the steps say.
  await expect(page.getByTestId("raise-steps")).toContainText("$5");
  await resumeBlocks(chain);
  const { handId } = await upOf(page);
  expect((await hands(chain, stand.core, handId)).reward).toBe(5n * USD);
  expect(await openedTitle(browser, await copied(page))).toContain(title);
  await page.getByRole("button", { name: /Raise another hand/ }).click();
  await expectNew(page);
  await context.close();
});

test("the empty question field shows examples in turn: the landing's own set, held while the field has the focus, going on when it is left", async ({ browser }) => {
  const { context, page } = await fresh(browser);
  const field = page.getByTestId("raise-what");
  // The landing's first three examples, in the landing's order.
  await expect(field).toHaveAttribute("placeholder", "Who knows of a sublet in Barcelona for June?");
  await expect(field).toHaveAttribute("placeholder", "Our cat got out near Ueno Park in Tokyo", { timeout: 9_000 });
  // A hint that changes under the caret is in the way: with the focus in the field it stays.
  await field.focus();
  await page.waitForTimeout(6_500);
  await expect(field).toHaveAttribute("placeholder", "Our cat got out near Ueno Park in Tokyo");
  await field.blur();
  await expect(field).toHaveAttribute("placeholder", "Which bank in Berlin opens an account without a registered address?", { timeout: 9_000 });
  await context.close();
});
