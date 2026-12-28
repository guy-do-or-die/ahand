/**
 * A browser wallet stays logged in across a reload (apps/web/src/wallet/wallet-mark.ts,
 * `restoreWallet` in apps/web/src/wallet/state.ts): the person connected it once, and the next load
 * lets them back in with no window of the wallet's, and with their Hands unlocked with no new
 * confirmation (kept unlocks, src/store/keys.ts). A log out holds across a reload too.
 *
 *   STAND_SLOT=3 bunx playwright test tests/e2e/smoke/back.spec.ts
 *
 * The wallet is a test double that announces itself as an extension does (lib/feat-raise/batch-wallet.ts).
 */
import { expect, test } from "@playwright/test";

import { devicePut, handKey } from "../lib/feat-my/store";
import { logIn, newcomer, phoneOf } from "../lib/people";
import { rpc } from "../lib/rpc";
import { readStand, runProgram, standSlot } from "../lib/stand";

/** A Hand raised by this person's device, as feat-my's fixture prints it. */
interface Raised {
  handId: string;
  raiser: string;
  chainId: number;
  core: string;
  book: string;
  n: number;
  mode: string;
  title: string;
  content: string;
  salt?: string;
}

test.setTimeout(120_000);

/** What opens a window of the wallet's, and so must not be asked on the way back. */
const WINDOWS = ["eth_requestAccounts", "wallet_requestPermissions", "eth_signTypedData_v4", "wallet_switchEthereumChain"];

test("a reload keeps the person in with their browser wallet and their Hands unlocked, and asks the wallet for nothing that opens a window", async ({ browser }) => {
  const stand = readStand();
  const asking = await newcomer(rpc(stand.rpc), stand, 0n);
  const raised = JSON.parse(runProgram("tests/e2e/lib/feat-my/raise.ts", ["--key", asking.privateKey, "--reward", "0", "--slot", String(standSlot())]).stdout) as Raised;
  const { context, page, wallet } = await phoneOf(browser, stand, asking);
  await page.goto("/my/raised");
  const raiser = raised.raiser.toLowerCase();
  await devicePut(page, [
    { store: "books", value: { raiser, book: raised.book, next: raised.n + 1, repeats: true } },
    {
      store: "hands",
      value: { intent: `back-${raised.handId}`, raiser, chainId: raised.chainId, core: raised.core, book: raised.book, n: raised.n, mode: raised.mode, title: raised.title, content: raised.content, ...(raised.salt ? { salt: raised.salt } : {}), hand: handKey(raised.chainId, raised.core, raised.handId), handId: raised.handId, status: "up" },
    },
  ]);
  await logIn(page);
  await page.goto(`/my/raised/${raised.handId}`);
  const unlock = page.getByTestId("my-unlock");
  if ((await unlock.getAttribute("data-value", { timeout: 20_000 })) !== "unlocked") await unlock.click();
  await expect(unlock).toHaveAttribute("data-value", "unlocked", { timeout: 20_000 });
  const before = WINDOWS.map((method) => wallet.asked(method));

  for (let n = 0; n < 2; n++) {
    await page.reload();
    await expect(page.getByTestId("shell-person-open")).toHaveAttribute("data-value", new RegExp(asking.address, "i"), { timeout: 15_000 });
    await expect(page.getByTestId("shell-log-in")).toHaveCount(0);
    await expect(unlock).toHaveAttribute("data-value", "unlocked", { timeout: 20_000 });
    expect(WINDOWS.map((method) => wallet.asked(method))).toEqual(before);
  }
  await context.close();
});

test("after a log out a reload lets nobody in, and the wallet is asked nothing", async ({ browser }) => {
  const stand = readStand();
  const asking = await newcomer(rpc(stand.rpc), stand, 0n);
  const { context, page, wallet } = await phoneOf(browser, stand, asking);
  await page.goto("/");
  await logIn(page);
  await page.reload();
  await expect(page.getByTestId("shell-person-open")).toHaveAttribute("data-value", new RegExp(asking.address, "i"), { timeout: 15_000 });
  await page.getByTestId("shell-person-open").click();
  await page.getByTestId("shell-person-log-out").click();
  await expect(page.getByTestId("shell-log-in")).toBeVisible();
  const asked = wallet.asked("eth_accounts");
  await page.reload();
  await expect(page.getByTestId("shell-log-in")).toBeVisible();
  await page.waitForTimeout(3_000);
  await expect(page.getByTestId("shell-person-open")).toHaveCount(0);
  expect(wallet.asked("eth_accounts")).toBe(asked);
  expect(await page.evaluate(() => localStorage.getItem("ahand-wallet"))).toBeNull();
  await context.close();
});
