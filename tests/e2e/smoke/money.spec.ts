/**
 * The money section of the viewer's sheet in a real browser against the stand's chain: "Take out"
 * sends exactly what was typed to the pasted address, an account with no ETH is told so before
 * anything is pressed, and "Add money" names the network, with the QR and the token's address
 * only under the lens. The card window (Privy's) is not on a local build: it needs a real network
 * and a wallet Privy keeps.
 *
 *   STAND_SLOT=0 bunx playwright test tests/e2e/smoke/money.spec.ts
 */
import { expect, test, type Page } from "@playwright/test";
import { createWalletClient, erc20Abi, http, parseUnits } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";

import { quiet } from "../guards/lib/guard";
import { account, pickDevAccount } from "../lib/accounts";
import { BATCH_WALLET_NAME, injectBatchWallet } from "../lib/feat-raise/batch-wallet";
import { lensOn } from "../lib/lens";
import { balanceOf, rpc } from "../lib/rpc";
import { readStand } from "../lib/stand";
import { HOLD_PRESS_MS } from "../lib/ways";

test.describe.configure({ mode: "serial" });

const stand = readStand();
const chain = rpc(stand.rpc);
// The token the sheet counts in: the build's USDC, else its test dollar (apps/web/src/shell/PersonSheet.tsx `TOKEN`).
const token = stand.tokens.find((t) => t.kind === "usdc") ?? stand.tokens.find((t) => t.kind === "usd")!;
// Account 5 sends (it holds both test tokens and answers no fixture of other files by balance); account 8 is a spare.
const FROM = account(5);
const TO = account(8);

test.beforeEach(async ({ context }) => {
  await quiet(context, stand.site!);
});

async function sheetAs(page: Page, which: 5): Promise<ReturnType<Page["getByTestId"]>> {
  await page.goto("/");
  await page.getByTestId("shell-log-in").click();
  await expect(page.getByTestId(`dev-account-${which}`)).toBeVisible();
  await pickDevAccount(page, which);
  const sheet = page.getByTestId("shell-person");
  await expect(sheet.getByTestId("shell-person-balance")).toHaveAttribute("data-value", /^[1-9][0-9]*$/, { timeout: 20_000 });
  return sheet;
}

test("Take out sends exactly the amount typed to the pasted address, as the token's own transfer, and the balance follows", async ({ page }) => {
  const before = { from: await balanceOf(chain, token.address, FROM.address), to: await balanceOf(chain, token.address, TO.address) };
  const amount = parseUnits("12.5", token.decimals);
  const sheet = await sheetAs(page, 5);
  await sheet.getByTestId("shell-person-out").click();
  await expect(sheet.getByTestId("shell-person-out")).toHaveAttribute("aria-pressed", "true");
  // The field starts with everything there is, and refuses more.
  const howMuch = sheet.getByLabel("How much");
  await expect(howMuch).not.toHaveValue("");
  await sheet.getByTestId("shell-person-out-to").locator("textarea").fill(TO.address);
  await howMuch.fill("12.5");
  await expect(sheet.getByTestId("kit-cost-line")).toBeVisible({ timeout: 20_000 });
  // A transfer is not one of the gestures: its button carries no hand (ui/ActButton.tsx).
  await expect(sheet.getByTestId("shell-person-out-send").locator(".ah-gesture")).toHaveCount(0);
  await sheet.getByTestId("shell-person-out-send").click({ delay: HOLD_PRESS_MS });
  await expect(sheet.getByTestId("shell-person-out-sent")).toContainText("Sent $12.50 to 0x23", { timeout: 30_000 });
  expect(await balanceOf(chain, token.address, FROM.address)).toBe(before.from - amount);
  expect(await balanceOf(chain, token.address, TO.address)).toBe(before.to + amount);
  await expect(sheet.getByTestId("shell-person-balance")).toHaveAttribute("data-value", (before.from - amount).toString(), { timeout: 20_000 });
});

test("a wallet whose answer is lost: the address stands as it was sent until the transfer is found, and it is sent once", async ({ page, context }) => {
  const wallet = await injectBatchWallet(context, stand.rpc, FROM.privateKey, { oneByOne: true });
  const before = await balanceOf(chain, token.address, TO.address);
  await page.goto("/");
  await page.getByTestId("shell-log-in").click();
  await page.getByTestId("kit-connect-option").filter({ hasText: BATCH_WALLET_NAME }).click();
  const sheet = page.getByTestId("shell-person");
  await sheet.getByTestId("shell-person-out").click();
  const to = sheet.getByTestId("shell-person-out-to").locator("textarea");
  // The token's own contract is no place to send to.
  await to.fill(token.address);
  await expect(sheet.getByTestId("shell-person-out-to")).toContainText("Money sent there stays there for good.");
  await expect(sheet.getByTestId("shell-person-out-send")).toBeDisabled();
  await to.fill(TO.address);
  await sheet.getByLabel("How much").fill("3");
  // The field starts with all there is: a "3" that did not get in would send that, and leave this account empty for every later file.
  await expect(sheet.getByLabel("How much")).toHaveValue("3");
  await expect(sheet.getByTestId("kit-cost-line")).toBeVisible({ timeout: 20_000 });

  const release = wallet.hold("eth_sendTransaction");
  wallet.lose("eth_sendTransaction", { code: -32603, message: "Internal JSON-RPC error." });
  await sheet.getByTestId("shell-person-out-send").click({ delay: HOLD_PRESS_MS });
  await expect.poll(() => wallet.asked("eth_sendTransaction")).toBe(1);
  await expect(to).toBeDisabled();
  await expect(to).toHaveValue(TO.address);
  release();
  await expect(sheet.getByTestId("shell-person-out-sent")).toContainText("Sent $3.00 to 0x23", { timeout: 30_000 });
  expect(wallet.asked("eth_sendTransaction")).toBe(1);
  expect(await balanceOf(chain, token.address, TO.address)).toBe(before + parseUnits("3", token.decimals));
});

test("the money leaves and comes back while Take out is open: the form starts over, and sends what stands in its fields", async ({ page }) => {
  const usd = (n: string) => parseUnits(n, token.decimals);
  const move = async (from: ReturnType<typeof account>, to: ReturnType<typeof account>, amount: bigint) => {
    const signer = createWalletClient({ account: privateKeyToAccount(from.privateKey), chain: foundry, transport: http(stand.rpc) });
    const hash = await signer.writeContract({ address: token.address, abi: erc20Abi, functionName: "transfer", args: [to.address, amount] });
    expect((await chain.client.waitForTransactionReceipt({ hash })).status).toBe("success");
  };
  const all = await balanceOf(chain, token.address, FROM.address);
  const [first, second, keeper] = [account(7), TO, account(3)];
  let kept = 0n;
  const sheet = await sheetAs(page, 5);
  await sheet.getByTestId("shell-person-out").click();
  const to = sheet.getByTestId("shell-person-out-to").locator("textarea");
  const howMuch = sheet.getByLabel("How much");
  const send = sheet.getByTestId("shell-person-out-send");
  try {
    await to.fill(first.address);
    await howMuch.fill("50");
    await expect(send).toBeEnabled({ timeout: 20_000 });
    await move(FROM, keeper, all);
    kept = all;
    await expect(sheet.getByTestId("shell-person-out-none")).toBeVisible({ timeout: 20_000 });
    await move(keeper, FROM, usd("80"));
    kept -= usd("80");

    // An empty address and the whole $80 stand in the fields: that is what the form goes by.
    await expect(to).toHaveValue("", { timeout: 20_000 });
    await expect(howMuch).toHaveValue("80");
    await expect(sheet.getByTestId("shell-person-out-waiting")).toHaveAttribute("data-value", "to");
    await expect(sheet.getByTestId("kit-cost-line")).toHaveCount(0);
    await expect(send).toBeDisabled();

    const before = { first: await balanceOf(chain, token.address, first.address), second: await balanceOf(chain, token.address, second.address) };
    await to.fill(second.address);
    await expect(send).toBeEnabled({ timeout: 20_000 });
    await send.click({ delay: HOLD_PRESS_MS });
    await expect(sheet.getByTestId("shell-person-out-sent")).toContainText("Sent $80.00 to 0x23", { timeout: 30_000 });
    expect(await balanceOf(chain, token.address, first.address)).toBe(before.first);
    expect(await balanceOf(chain, token.address, second.address)).toBe(before.second + usd("80"));
  } finally {
    if (kept > 0n) await move(keeper, FROM, kept);
  }
});

test("an account with dollars and no ETH is told the cost needs a little ETH, and the button stays held", async ({ page }) => {
  const eth = await chain.client.getBalance({ address: FROM.address });
  await chain.test.setBalance({ address: FROM.address, value: 0n });
  try {
    const sheet = await sheetAs(page, 5);
    await sheet.getByTestId("shell-person-out").click();
    await expect(sheet.getByTestId("shell-person-out-no-eth")).toContainText("Sending costs a little ETH, and this account has none.", { timeout: 20_000 });
    await sheet.getByTestId("shell-person-out-to").locator("textarea").fill(TO.address);
    await expect(sheet.getByTestId("shell-person-out-send")).toBeDisabled();
  } finally {
    await chain.test.setBalance({ address: FROM.address, value: eth });
  }
});

test("Add money names the token and the network to send it on from another app, with no QR in the calm view and no card window on a local build", async ({ page }) => {
  const sheet = await sheetAs(page, 5);
  await sheet.getByTestId("shell-person-add").click();
  const ways = sheet.getByTestId("shell-person-add-ways");
  await expect(ways.getByTestId("shell-person-other-app")).toContainText(`send ${token.symbol} on`);
  await expect(ways.getByTestId("shell-person-card")).toHaveCount(0);
  await expect(ways.locator(".ah-qr")).toHaveCount(0);
  // One way open at a time: Take out closes Add money.
  await sheet.getByTestId("shell-person-out").click();
  await expect(ways).toHaveCount(0);
});

test("under the lens Add money also carries the address as a QR and the token's own address", async ({ page }) => {
  await lensOn(page);
  const again = await sheetAs(page, 5);
  await again.getByTestId("shell-person-add").click();
  const lensed = again.getByTestId("shell-person-add-ways");
  await expect(lensed.locator(".ah-qr")).toBeVisible();
  await expect(lensed).toContainText(token.address);
});
