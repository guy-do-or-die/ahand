/**
 * People for the specs that press a button and then have something go wrong: somebody the chain
 * has not seen, their browser with a wallet the spec holds, and the network cut from under one page.
 */
import { expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { createWalletClient, erc20Abi, http, parseAbi, type Abi, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";

import { account } from "./accounts";
import { BATCH_WALLET_NAME, injectBatchWallet, type BatchWallet } from "./feat-raise/batch-wallet";
import { craft } from "./feat-thank/fixtures";
import type { Rpc } from "./rpc";
import { runProgram, standSlot, tokenOf, type StandInfo } from "./stand";
import { HOLD_PRESS_MS } from "./ways";

export const SEND = "eth_sendTransaction";
/** A person's "no", and a wallet whose answer never arrived. */
export const NO = { code: 4001, message: "User rejected the request." };
export const BROKE = { code: -32603, message: "Internal JSON-RPC error." };

export interface Person {
  address: Address;
  privateKey: Hex;
}

/** One transaction of this person's own, waited for. */
export async function sendAs(chain: Rpc, who: Person, request: { address: Address; abi: Abi | typeof erc20Abi; functionName: string; args: unknown[] }): Promise<void> {
  const wallet = createWalletClient({ account: privateKeyToAccount(who.privateKey), chain: foundry, transport: http(chain.url) });
  const receipt = await chain.client.waitForTransactionReceipt({ hash: await wallet.writeContract(request as never) });
  expect(receipt.status).toBe("success");
}

/** Somebody this chain has not seen, with `money` of the stand's dollars and enough to pay the network. */
export async function newcomer(chain: Rpc, stand: StandInfo, money: bigint): Promise<Person> {
  const privateKey = generatePrivateKey();
  const { address } = privateKeyToAccount(privateKey);
  await chain.test.setBalance({ address, value: 10n ** 18n });
  if (money > 0n) await sendAs(chain, account(0), { address: tokenOf(stand, "usd").address, abi: parseAbi(["function mint(address to, uint256 amount)"]), functionName: "mint", args: [address, money] });
  return { address, privateKey };
}

/** This person's phone, with their wallet in its browser: it asks step by step, unless `batch`. */
export async function phoneOf(browser: Browser, stand: StandInfo, who: Person, options: { batch?: boolean } = {}): Promise<{ context: BrowserContext; page: Page; wallet: BatchWallet }> {
  const context = await browser.newContext({ baseURL: stand.site!, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const wallet = await injectBatchWallet(context, stand.rpc, who.privateKey, { oneByOne: !options.batch });
  wallet.report("landed");
  return { context, page: await context.newPage(), wallet };
}

/**
 * Logs in by the header's way in, which stands on every screen. A reload keeps the person in, as
 * with a real browser wallet (smoke/back.spec.ts): someone already back is left as they are.
 */
export async function logIn(page: Page): Promise<void> {
  const header = page.getByTestId("shell-log-in");
  const back = page.getByTestId("shell-person-open");
  await expect(header.or(back).first()).toBeVisible({ timeout: 15_000 });
  if (await back.isVisible()) return;
  await header.click();
  await page.getByTestId("kit-connect-option").filter({ hasText: BATCH_WALLET_NAME }).click();
  await expect(page.getByTestId("shell-person")).toBeVisible({ timeout: 15_000 });
  await page.locator("dialog[open] .ah-sheet__close").click();
  await expect(page.getByTestId("shell-person")).toHaveCount(0);
}

/**
 * Holds a button as a person does, once it can be pressed. A line that comes over it just then (the
 * cost, a login) moves it from under the pointer: the button says "Hold to confirm", nothing was
 * done, and it is held again. A button with no hold (raise, give) is pressed once.
 */
export async function holdDown(page: Page, action: string): Promise<void> {
  const button = page.getByTestId(action);
  await expect(async () => {
    await expect(button).toBeEnabled({ timeout: 20_000 });
    await button.click({ delay: HOLD_PRESS_MS });
    if ((await button.count()) > 0) expect(await button.getAttribute("data-hold", { timeout: 1_000 }).catch(() => null)).not.toBe("short");
  }).toPass({ timeout: 40_000 });
}

/** Cuts this page off from the chain: every request fails, as on a train in a tunnel. Returns what gives it back. */
export async function cutNetwork(page: Page, stand: StandInfo): Promise<() => Promise<void>> {
  const toChain = (url: URL) => url.href.startsWith(stand.rpc);
  await page.route(toChain, (route) => route.abort("internetdisconnected"));
  return () => page.unroute(toChain);
}

/** A Hand raised by `raiser`, as their device raises it. */
export function raisedBy(raiser: Person, reward: string, ...more: string[]): { handId: string; address: string } {
  return JSON.parse(runProgram("tests/e2e/lib/feat-my/raise.ts", ["--key", raiser.privateKey, "--reward", reward, ...more, "--slot", String(standSlot())]).stdout) as { handId: string; address: string };
}

/** An answer of `helper`'s own account to the Hand of this link. */
export const answerTo = (address: string, helper: Person) => craft<{ address: string }>("give", address, "--key", helper.privateKey).address;

/** An answer opened on /thank or /tip. */
export async function answerPasted(page: Page, path: "/thank" | "/tip", link: string): Promise<void> {
  await page.goto(path);
  await page.getByTestId("thank-input").fill(link);
  await page.getByTestId("thank-open").click();
}

/** The same by whoever's phone this is, logged in. */
export async function answerOpen(page: Page, path: "/thank" | "/tip", link: string): Promise<void> {
  await answerPasted(page, path, link);
  await logIn(page);
}
