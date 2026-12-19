/**
 * Privy test accounts (Privy's dashboard, "Test accounts"): an email of the form
 * test-XXXX@privy.io with a fixed code, in a development Privy app only. Their codes live outside Git in
 * ~/.config/ahand-demo/privy-test.json (0600; DEMO_PRIVY_FILE overrides), with the address of the
 * wallet Privy made on the first sign-in. The engine reads them in the test process and types
 * them into Privy's window the way a person would; it never prints them.
 *
 * Privy only answers pages on the origins its dashboard allows, so a scenario with a Privy
 * persona runs on a fork brought up on one of them (bun tests/demo/fork.ts up --privy-port 3411)
 * or on a branch site.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { expect, type Locator, type Page } from "@playwright/test";
import type { Address } from "viem";

const FILE = process.env.DEMO_PRIVY_FILE ?? join(homedir(), ".config/ahand-demo/privy-test.json");

interface PrivyAccount {
  name: string;
  email: string;
  otp: string;
  wallet?: Address;
}

/** Whether this computer has the Privy test accounts at all; CI has none. */
export function hasPrivyAccounts(): boolean {
  return existsSync(FILE);
}

export function privyAccounts(): PrivyAccount[] {
  if (!existsSync(FILE)) throw new Error(`no Privy test accounts: ${FILE} is missing (Privy's dashboard, Test accounts)`);
  if ((statSync(FILE).mode & 0o077) !== 0) throw new Error(`${FILE} is readable by others: chmod 600 it`);
  return (JSON.parse(readFileSync(FILE, "utf8")) as { accounts: PrivyAccount[] }).accounts;
}

/** The wallet addresses of the test accounts that have one (for a fork to fund). */
export function privyWallets(): Address[] {
  return existsSync(FILE) ? privyAccounts().flatMap((a) => (a.wallet ? [a.wallet] : [])) : [];
}

function accountOf(n: number): PrivyAccount {
  const found = privyAccounts()[n - 1];
  if (!found) throw new Error(`Privy test account ${n} is not in ${FILE}; the dashboard can add another`);
  return found;
}

/** Privy's own window (its modal), for what the app's sheet leaves to it. */
export function privyWindow(page: Page): Locator {
  return page.locator("#privy-modal-content");
}

/** The app's own email field on its login sheet (wallet/LoginWays.tsx), which asks Privy for the code. */
export function loginEmail(page: Page): Locator {
  return page.getByTestId("login-email");
}

/**
 * Signs in to Privy with test account n: opens the way in through the app's own control if it is
 * not open yet, types the email, then the fixed code, and waits until the person is in. The app
 * draws the email and the code on its own sheet (LoginWays.tsx); a build that still opens Privy's
 * window gets them typed there.
 */
export async function signInPrivy(page: Page, n: number, opener: Locator): Promise<Address> {
  const account = accountOf(n);
  const modal = privyWindow(page);
  const theirs = modal.locator("input[type=email]").first();
  const own = loginEmail(page);
  const email = own.or(theirs).first();
  await email.or(opener).first().waitFor({ timeout: 20_000 });
  if (!(await email.isVisible())) await opener.click();
  await email.waitFor({ timeout: 30_000 });
  if (await own.isVisible()) {
    await own.pressSequentially(account.email, { delay: 35 });
    await page.getByTestId("login-get-code").click();
    const code = page.getByTestId("login-code");
    await code.waitFor({ timeout: 30_000 });
    await page.waitForTimeout(800);
    // A recording shows dots, not the test account's fixed code.
    await code.evaluate((input) => (input as HTMLElement).style.setProperty("-webkit-text-security", "disc"));
    // Six digits enter by themselves: the sheet logs in once the sixth is typed.
    await code.pressSequentially(account.otp, { delay: 90 });
    await expect(page.getByTestId("login-ways")).toHaveCount(0, { timeout: 45_000 });
  } else {
    await theirs.fill(account.email);
    await modal.getByRole("button", { name: /submit/i }).click();
    // The code's six boxes take typed digits one after another, as a person types them.
    await expect(modal.locator("input").first()).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(1_500);
    await page.keyboard.type(account.otp, { delay: 60 });
    await expect(modal).toBeHidden({ timeout: 45_000 });
  }
  // The wallet Privy keeps for the account, as the app shows it in the header once it is in.
  const person = page.getByTestId("shell-person-open").first();
  await expect(person).toHaveAttribute("data-value", /^0x[0-9a-fA-F]{40}$/, { timeout: 30_000 });
  const wallet = (await person.getAttribute("data-value")) as Address;
  learned.set(n, wallet);
  return wallet;
}

/** Wallets learned at sign-in, for test accounts whose wallet the file does not name yet. */
const learned = new Map<number, Address>();

export function privyAddress(n: number): Address | null {
  return learned.get(n) ?? accountOf(n).wallet ?? null;
}

/**
 * With the lens on, Privy shows its own window for each signature (the app gives Privy
 * showWalletUIs = the lens): a person reads it and approves. Waits a moment for that window and
 * presses its approve button; with the lens off it never comes, and this returns.
 */
export async function approveInPrivy(page: Page, waitMs = 8_000): Promise<boolean> {
  const modal = privyWindow(page);
  const approve = modal.getByRole("button", { name: /^(approve|confirm|sign)/i }).first();
  if (!(await approve.waitFor({ timeout: waitMs }).then(() => true, () => false))) return false;
  await approve.click();
  await expect(modal).toBeHidden({ timeout: 30_000 });
  return true;
}
