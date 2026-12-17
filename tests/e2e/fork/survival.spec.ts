/**
 * The survival drill in the browser, driven by tests/e2e/fork/survival.ts (SURVIVAL_WORK names its
 * folder; run alone, this file skips). aHand's own names resolve nowhere, every request but the
 * page's file and one other public RPC is refused and listed, and the person has only the two files
 * the site hands out: exit.html and the kept copy ahand.html.
 *
 * Fork: exit.html reads Core through the typed RPC, sends a Hand back that it read by its hidden
 * link alone, sends back one whose payout gas is zero and delivers the money that then waits, and
 * sends back a Hand someone raised on Base Sepolia before the fork. The kept copy opens a hidden
 * link, takes the typed RPC, and sends that Hand back. A stranger's wallet sends it all.
 *
 * Live: the one Hand raised for the drill, read by its link, sent back once the chain's clock is past
 * its expiry, and the waiting payout delivered; the kept copy reads it by its link.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { createPublicClient, erc20Abi, http, type Address, type Hex } from "viem";

import { injectForkWallet } from "../lib/fork/key-wallet";
import { cutOff, resolverRules, type Asked } from "../lib/fork/survival";
import { coreAbi } from "../lib/rpc";
import { HOLD_PRESS_MS } from "../lib/ways";

const WORK = process.env.SURVIVAL_WORK ?? "";
test.skip(!WORK || !existsSync(join(WORK, "fixtures.json")), "run through tests/e2e/fork/survival.ts");

interface Raised {
  handId: string;
  address: string;
  raiser: Address;
  reward: string;
  payoutGasK: number;
  expiry: number;
  giveAddress?: string;
  payee?: Address;
}
interface Fixtures {
  mode: "fork" | "live";
  chainId: number;
  core: Address;
  usdc: Address;
  alias: string;
  ownRpc: string[];
  ours: string[];
  dist: string;
  shortLink: string;
  forkRpc?: string;
  sender: Address;
  real?: { handId: string; raiser: Address; reward: string };
  byLink?: Raised;
  waits?: Raised;
  copy?: Raised;
  thanks?: Raised;
  live?: Raised;
}

const F: Fixtures = WORK && existsSync(join(WORK, "fixtures.json")) ? JSON.parse(readFileSync(join(WORK, "fixtures.json"), "utf8")) : ({ ours: [] } as unknown as Fixtures);
const LIVE = F.mode === "live";
const READ_RPC = F.forkRpc ?? F.alias;
const SHOTS = join(WORK || ".", "shots");
const RESULTS = join(WORK || ".", "results.json");

test.describe.configure({ mode: "serial" });
test.use({ launchOptions: { args: F.ours.length ? [`--host-resolver-rules=${resolverRules(F.ours)}`] : [] } });

const chain = () => createPublicClient({ transport: http(READ_RPC) });
const hands = async (id: string) => {
  const row = (await chain().readContract({ address: F.core, abi: coreAbi(), functionName: "hands", args: [BigInt(id)] })) as unknown as [Address, number, number, number, Address, number, number, bigint];
  return { raiser: row[0], expiry: row[1], closedAt: row[3], reward: row[7] };
};
const pendingOf = async (payee: Address) => (await chain().readContract({ address: F.core, abi: coreAbi(), functionName: "pending", args: [F.usdc, payee] })) as bigint;
const balance = (who: Address) => chain().readContract({ address: F.usdc, abi: erc20Abi, functionName: "balanceOf", args: [who] });
const chainTime = async () => Number((await chain().getBlock()).timestamp);

function record(step: string, value: unknown): void {
  const all = existsSync(RESULTS) ? JSON.parse(readFileSync(RESULTS, "utf8")) : {};
  all[step] = value;
  writeFileSync(RESULTS, `${JSON.stringify(all, null, 2)}\n`);
}

async function shot(page: Page, name: string): Promise<void> {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: true });
}

/** A person with nothing but a browser, a wallet and the files: aHand's names resolve nowhere. */
async function person(browser: Browser, keyFile = process.env.SURVIVAL_WALLET_KEY_FILE!): Promise<{ context: BrowserContext; page: Page; asked: Asked[] }> {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const asked = await cutOff(context, F.ours, F.alias, F.forkRpc);
  const key = readFileSync(keyFile, "utf8").trim() as Hex;
  await injectForkWallet(context, LIVE ? F.alias : F.forkRpc!, F.chainId, key, { testnet: LIVE });
  const page = await context.newPage();
  page.on("dialog", (dialog) => void dialog.accept());
  return { context, page, asked };
}

const exitFile = () => pathToFileURL(join(F.dist, "exit.html")).href;
const copyFile = () => pathToFileURL(join(F.dist, "ahand.html")).href;

/** The transaction hash an exit action shows once sent. */
async function txOf(page: Page, key: string): Promise<Hex> {
  const text = (await page.getByTestId(`exit-${key}-tx`).textContent()) ?? "";
  const hash = /0x[0-9a-f]{64}/.exec(text)?.[0];
  expect(hash, `no hash in "${text}"`).toBeTruthy();
  return hash as Hex;
}

async function openExit(page: Page): Promise<string> {
  await page.goto(exitFile());
  expect(page.url().startsWith("file://")).toBe(true);
  // The file comes with the build's own RPC in its first field: cut off, it cannot be read.
  await expect(page.getByTestId("exit-rpc")).toHaveValue(F.ownRpc[0]!);
  await page.getByTestId("exit-read-chain").click();
  await expect(page.getByTestId("exit-net-error")).toBeVisible({ timeout: 30_000 });
  const said = (await page.getByTestId("exit-net-error").textContent()) ?? "";
  // Another provider's public RPC of the same network, typed by hand.
  await page.getByTestId("exit-rpc").fill(F.alias);
  await page.getByTestId("exit-read-chain").click();
  await expect(page.getByTestId("exit-net-facts")).toHaveAttribute("data-chain", String(F.chainId), { timeout: 30_000 });
  await page.getByTestId("exit-wallet-connect").first().click();
  return said;
}

/** Reads a Hand into the exit page by what the person has: its number, or its whole link. */
async function readHandIn(page: Page, what: string, state: string): Promise<void> {
  await page.getByTestId("exit-hand-number").fill(what);
  await page.getByTestId("exit-hand-read").click();
  await expect(page.getByTestId("exit-hand-state")).toHaveAttribute("data-value", state, { timeout: 30_000 });
}

/** Waits until the chain's own clock is past `expiry` (live: a raise of two minutes). */
async function waitPast(expiry: number): Promise<void> {
  for (;;) {
    if ((await chainTime()) >= expiry) return;
    await new Promise((done) => setTimeout(done, 5_000));
  }
}

test("exit.html from disk: the build's RPC is cut off, another public RPC is typed, and a Hand is read and sent back by its link alone", async ({ browser }) => {
  test.setTimeout(LIVE ? 420_000 : 120_000);
  const hand = (LIVE ? F.live : F.byLink)!;
  const { context, page, asked } = await person(browser);
  const said = await openExit(page);
  record("exit.ownRpcCutOff", { said });
  // A short link names no Hand by itself: the page says where it is kept and what to type instead.
  await page.getByTestId("exit-hand-number").fill(F.shortLink);
  await page.getByTestId("exit-hand-read").click();
  await expect(page.getByTestId("exit-hand-error")).toBeVisible({ timeout: 15_000 });
  record("exit.shortLink", { said: (await page.getByTestId("exit-hand-error").textContent()) ?? "" });
  if (LIVE) {
    await readHandIn(page, hand.address, "open");
    await shot(page, "live-exit-read-by-link-open");
    await waitPast(hand.expiry);
    await page.getByTestId("exit-hand-read").click();
  }
  await readHandIn(page, hand.address, "expired");
  await shot(page, `${F.mode}-exit-read-by-link`);
  const raiserBefore = await balance(hand.raiser);
  const pendingBefore = await pendingOf(hand.raiser);
  await page.getByTestId("exit-refund-send").click();
  await expect(page.getByTestId("exit-refund-tx")).toHaveAttribute("data-value", "mined", { timeout: 120_000 });
  const tx = await txOf(page, "refund");
  await expect(page.getByTestId("exit-hand-state")).toHaveAttribute("data-value", "refunded", { timeout: 30_000 });
  // The page says what the receipt says: delivered, or waiting in Core for the raiser.
  await expect(page.getByTestId(hand.payoutGasK === 0 ? "exit-refund-waits" : "exit-refund-done")).toBeVisible();
  const refundSaid = (await page.getByTestId(hand.payoutGasK === 0 ? "exit-refund-waits" : "exit-refund-done").textContent()) ?? "";
  await shot(page, `${F.mode}-exit-refunded`);
  expect((await hands(hand.handId)).closedAt).toBeGreaterThan(0);
  const got = (await balance(hand.raiser)) - raiserBefore;
  const waits = (await pendingOf(hand.raiser)) - pendingBefore;
  // With payout gas the reward reaches the raiser; with none it waits in Core for the raiser.
  expect(got + waits).toBe(BigInt(hand.reward));
  record(`exit.refundByLink.${hand.handId}`, { tx, delivered: String(got), waiting: String(waits), said: refundSaid });
  record("exit.asked.refund", asked);
  await context.close();
});

test("exit.html: a Hand whose payout gas is zero is sent back, and the money that waits is delivered to the raiser", async ({ browser }) => {
  test.setTimeout(180_000);
  const hand = (LIVE ? F.live : F.waits)!;
  const { context, page, asked } = await person(browser);
  await openExit(page);
  if (!LIVE) {
    await readHandIn(page, hand.address, "expired");
    await page.getByTestId("exit-refund-send").click();
    await expect(page.getByTestId("exit-refund-tx")).toHaveAttribute("data-value", "mined", { timeout: 60_000 });
    await expect(page.getByTestId("exit-refund-waits")).toBeVisible();
    await expect(page.getByTestId("exit-refund-done")).toHaveCount(0);
    // The waiting card takes the token and the payee the receipt named.
    await expect(page.getByTestId("exit-wait-payee")).toHaveValue(hand.raiser);
    record(`exit.refundWaits.${hand.handId}`, { tx: await txOf(page, "refund"), said: (await page.getByTestId("exit-refund-waits").textContent()) ?? "" });
    await shot(page, "fork-exit-refund-waits");
  }
  const waiting = await pendingOf(hand.raiser);
  expect(waiting >= BigInt(hand.reward)).toBe(true);
  const before = await balance(hand.raiser);
  await page.getByTestId("exit-wait-token").fill(F.usdc);
  await page.getByTestId("exit-wait-payee").fill(hand.raiser);
  await page.getByTestId("exit-wait-read").click();
  await expect(page.getByTestId("exit-wait-amount")).toHaveAttribute("data-value", String(waiting), { timeout: 30_000 });
  await page.getByTestId("exit-withdraw-send").click();
  await expect(page.getByTestId("exit-withdraw-done")).toBeVisible({ timeout: 120_000 });
  await expect(page.getByTestId("exit-wait-amount")).toHaveAttribute("data-value", "0", { timeout: 30_000 });
  const tx = await txOf(page, "withdraw");
  await shot(page, `${F.mode}-exit-withdrawn`);
  expect(await pendingOf(hand.raiser)).toBe(0n);
  expect((await balance(hand.raiser)) - before).toBe(waiting);
  record(`exit.withdraw.${hand.raiser}`, { tx, amount: String(waiting) });
  record("exit.asked.withdraw", asked);
  await context.close();
});

test("exit.html: a Hand raised on Base Sepolia before the fork, read by its number, goes back to its raiser", async ({ browser }) => {
  test.skip(LIVE || !F.real, "fork only, and only with an expired open Hand on Base Sepolia");
  const real = F.real!;
  const { context, page } = await person(browser);
  await openExit(page);
  await readHandIn(page, real.handId, "expired");
  const before = (await balance(real.raiser)) + (await pendingOf(real.raiser));
  await page.getByTestId("exit-refund-send").click();
  await expect(page.getByTestId("exit-refund-tx")).toHaveAttribute("data-value", "mined", { timeout: 60_000 });
  const tx = await txOf(page, "refund");
  expect((await hands(real.handId)).closedAt).toBeGreaterThan(0);
  expect((await balance(real.raiser)) + (await pendingOf(real.raiser)) - before).toBe(BigInt(real.reward));
  record(`exit.refundReal.${real.handId}`, { tx, raiser: real.raiser, reward: real.reward });
  await context.close();
});

test("exit.html: the raiser thanks from a give address, the answer that came by hand while the relays were gone", async ({ browser }) => {
  test.setTimeout(180_000);
  test.skip(!F.thanks, "a run that raised no Hand to thank");
  const hand = F.thanks!;
  const { context, page, asked } = await person(browser, process.env.SURVIVAL_RAISER_KEY_FILE!);
  await openExit(page);
  const before = await balance(hand.payee!);
  await page.getByTestId("exit-thank-input").fill(hand.giveAddress!);
  await page.getByTestId("exit-thank-open").click();
  await expect(page.getByTestId("exit-thank-core")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("exit-thank-share")).toHaveAttribute("data-amount", hand.reward);
  await page.getByTestId("exit-thank-send").click();
  await expect(page.getByTestId("exit-thank-tx")).toHaveAttribute("data-value", "mined", { timeout: 120_000 });
  await expect(page.getByTestId("exit-thank-done")).toBeVisible();
  const tx = await txOf(page, "thank");
  await shot(page, `${F.mode}-exit-thanked`);
  expect((await hands(hand.handId)).closedAt).toBeGreaterThan(0);
  expect((await balance(hand.payee!)) - before).toBe(BigInt(hand.reward));
  record(`exit.thank.${hand.handId}`, { tx, payee: hand.payee, amount: hand.reward });
  record("exit.asked.thank", asked);
  await context.close();
});

test("ahand.html from disk: a hidden link opens once another public RPC is typed, and the Hand goes back", async ({ browser }) => {
  test.setTimeout(LIVE ? 120_000 : 180_000);
  const hand = (LIVE ? F.live : F.copy)!;
  const { context, page, asked } = await person(browser);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));

  // First as anyone would: the link pasted into the copy, its own RPC cut off.
  await page.goto(copyFile());
  await page.getByTestId("landing-open-ask").click();
  await page.getByTestId("landing-open-input").fill(hand.address);
  await page.getByTestId("landing-open-submit").click();
  await page.waitForTimeout(15_000);
  const before = (await page.locator("main").innerText().catch(() => "")).slice(0, 600);
  record("copy.ownRpcCutOff", { said: before });
  await shot(page, `${F.mode}-copy-own-rpc-cut-off`);

  // The copy's network address, under the lens on /without-us.
  await page.goto(`${copyFile()}?at=${encodeURIComponent("/without-us")}`);
  // The lens by its own switch: a page from disk has no start page to be taken to.
  await page.getByTestId("shell-lens").click();
  await expect(page.locator("html")).toHaveAttribute("data-lens", "on");
  await page.getByTestId("without-us-rpc-input").fill(F.alias);
  await page.getByTestId("without-us-rpc-use").click();
  await expect(page.getByTestId("without-us-rpc")).toHaveAttribute("data-value", F.alias, { timeout: 20_000 });
  await shot(page, `${F.mode}-copy-own-rpc-typed`);

  await page.goto(copyFile());
  await page.getByTestId("landing-open-ask").click();
  await page.getByTestId("landing-open-input").fill(hand.address);
  await page.getByTestId("landing-open-submit").click();
  if (LIVE) {
    await expect(page.getByTestId("hand-closed")).toHaveAttribute("data-value", "refunded", { timeout: 30_000 });
    await shot(page, "live-copy-read-by-link");
  } else {
    await expect(page.getByTestId("hand-expired")).toBeVisible({ timeout: 30_000 });
    await shot(page, "fork-copy-expired");
    await page.getByTestId("shell-log-in").click();
    await page.locator('[data-testid="kit-connect-option"][data-value="test.ahand.fork"]').click();
    await expect(page.getByTestId("shell-person-open").first()).toHaveAttribute("data-value", F.sender, { timeout: 20_000 });
    await expect(page.getByTestId("shell-person")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("shell-person")).toBeHidden();
    const raiserBefore = await balance(hand.raiser);
    await page.getByTestId("hand-refund").click({ delay: HOLD_PRESS_MS });
    await expect(page.getByTestId("hand-closed")).toHaveAttribute("data-value", "refunded", { timeout: 60_000 });
    expect((await hands(hand.handId)).closedAt).toBeGreaterThan(0);
    expect((await balance(hand.raiser)) - raiserBefore).toBe(BigInt(hand.reward));
    await shot(page, "fork-copy-refunded");
    record(`copy.refund.${hand.handId}`, { delivered: hand.reward });
  }
  record("copy.asked", asked);
  record("copy.pageErrors", errors);
  await context.close();
});
