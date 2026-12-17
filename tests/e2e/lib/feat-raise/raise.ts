/**
 * Helpers of the raise smoke (tests/e2e/smoke/raise.spec.ts): fill the compose surface, swipe and
 * answer the connect sheet, read the device's IndexedDB as plain text, and run
 * the craft tool for opening an address and listing a link's secret forms.
 */
import { resolve } from "node:path";

import { expect, type Page } from "@playwright/test";

import { runProgram, standSlot } from "../stand";
import { HOLD_PRESS_MS, way } from "../ways";

export interface Compose {
  title: string;
  details?: string;
  /** A chip ("5", "20", "50") or any amount typed after "Your call". */
  reward: "5" | "20" | "50" | { custom: string };
  days?: 7 | 30 | 90 | 180;
  mode?: "public" | "unlisted" | "hidden";
}

export async function compose(page: Page, c: Compose): Promise<void> {
  await page.getByTestId("raise-what").fill(c.title);
  if (c.details) {
    await page.getByTestId("raise-details").fill(c.details);
  }
  if (typeof c.reward === "string") {
    await page.locator(`[data-testid="raise-reward-chip"][data-value="${c.reward}"]`).click();
  } else {
    await page.locator('[data-testid="raise-reward-chip"][data-value="custom"]').click();
    await page.getByTestId("raise-reward-custom").locator("input").fill(c.reward.custom);
  }
  const days = c.days ?? 30;
  if ([7, 30, 90].includes(days)) {
    await page.locator(`[data-testid="raise-expiry-chip"][data-value="${days}"]`).click();
  } else {
    // Any other term is the raiser's own date; 180 days is the last date the field offers (Core's cap).
    if (days !== 180) throw new Error(`compose: ${days} days has no chip; only the cap (180) is picked as a date here`);
    await page.getByTestId("raise-expiry-date").click();
    const calendar = page.getByTestId("raise-expiry-calendar");
    const last = (await calendar.getAttribute("data-max"))!;
    for (let month = 0; month < 8 && (await calendar.locator(`[data-date="${last}"]`).count()) === 0; month++) await calendar.locator('[data-step="later"]').click();
    await calendar.locator(`[data-date="${last}"]`).click();
  }
  await page.locator(`[data-testid="raise-visibility"][data-value="${c.mode ?? "unlisted"}"]`).click();
}

/**
 * Presses the swipe and connects `account` if the connect sheet opens.
 */
export async function swipe(page: Page, account: number): Promise<void> {
  await expect(page.getByTestId("raise-swipe")).toBeEnabled({ timeout: 15_000 });
  await page.getByTestId("raise-swipe").click({ delay: HOLD_PRESS_MS });
  await answerPrompts(page, account);
}

/**
 * Answers the connect sheet if it comes, and returns once the raise has moved past connecting
 * (its steps stand at a later one, or the hand is up). The screen asks nothing else of its own.
 */
export async function answerPrompts(page: Page, account: number): Promise<void> {
  const entry = page.getByTestId(`dev-account-${account}`);
  const on = page.locator('[data-testid="raise-steps"]:not([data-step="connect"]), [data-testid="raise-up"]').first();
  for (let round = 0; round < 3; round++) {
    const which = await Promise.race([
      entry.waitFor({ timeout: 15_000 }).then(() => "connect" as const),
      on.waitFor({ timeout: 15_000 }).then(() => "on" as const),
    ]).catch(() => undefined);
    // Moving on wins when both show: the connect sheet may still be closing after the pick.
    if (which !== "connect" || (await on.isVisible())) return;
    // The entry was just seen in the open sheet: press it there. A press missed while the sheet
    // closes is retried by the next round.
    await entry.click({ timeout: 10_000 }).catch(() => undefined);
  }
}

/** Every record of every store of the app's IndexedDB, as one string (bytes as numbers). */
export async function dumpDb(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("ahand");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const out: Record<string, unknown[]> = {};
    for (const name of Array.from(db.objectStoreNames)) {
      out[name] = await new Promise<unknown[]>((resolve, reject) => {
        const request = db.transaction(name, "readonly").objectStore(name).getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    }
    db.close();
    return JSON.stringify(out, (_key, value) => {
      if (value instanceof Uint8Array) return Array.from(value);
      if (typeof CryptoKey !== "undefined" && value instanceof CryptoKey) return `CryptoKey(${value.type}, extractable ${value.extractable})`;
      if (typeof value === "bigint") return value.toString();
      return value;
    });
  });
}

/** The escrow store's keys: the locked copies still on the device. */
export async function escrowKeys(page: Page): Promise<string[]> {
  return JSON.parse(await dumpDb(page)).escrow.map((record: { intent: string }) => record.intent);
}

/** The craft tool (tests/e2e/lib/craft.ts) on this run's stand (STAND_FILE, else the slot's), its JSON parsed. */
export function craft<T = Record<string, unknown>>(...args: string[]): T {
  const stand = process.env.STAND_FILE ? ["--stand", resolve(process.env.STAND_FILE)] : ["--slot", String(standSlot())];
  const run = runProgram("tests/e2e/lib/craft.ts", [...args, ...stand], { timeoutMs: 120_000 });
  return JSON.parse(run.stdout) as T;
}

/**
 * Presses the swipe and answers with a wallet the browser announced (EIP-6963), by its name in
 * the connect sheet. With `connected`, the wallet is connected already.
 */
export async function swipeWith(page: Page, walletName: string, opts: { connected?: boolean } = {}): Promise<void> {
  await expect(page.getByTestId("raise-swipe")).toBeEnabled({ timeout: 15_000 });
  await page.getByTestId("raise-swipe").click({ delay: HOLD_PRESS_MS });
  if (!opts.connected) await page.getByTestId("kit-connect-option").filter({ hasText: walletName }).click();
}

/** The `hands` records the device keeps, as plain objects. */
export async function keptHands(page: Page): Promise<Record<string, unknown>[]> {
  return JSON.parse(await dumpDb(page)).hands;
}

/**
 * The long address through the clipboard: the copy row's own when no short link was made, else
 * from the sheet the "Long link" row opens, which is closed again after. What the format checks
 * below read. The copy row waits for the short link to be settled first.
 */
export async function copied(page: Page): Promise<string> {
  const row = page.getByTestId("raise-copy").getByTestId("short-row");
  await expect(row).toBeVisible({ timeout: 15_000 });
  if ((await row.getAttribute("data-value")) !== "made") {
    await row.getByTestId("kit-copy-button").first().click();
    return page.evaluate(() => navigator.clipboard.readText());
  }
  await way(page, "short-long");
  const long = page.getByTestId("short-long-row");
  await long.getByTestId("kit-copy-button").first().click();
  const text = await page.evaluate(() => navigator.clipboard.readText());
  await page.keyboard.press("Escape");
  await expect(long).toHaveCount(0);
  return text;
}

/** The short link through the clipboard, as a person gets it from the copy row. The picture of the chat over it shows that very link's start, and nothing of its secret. */
export async function copiedShort(page: Page): Promise<string> {
  const row = page.getByTestId("raise-copy").getByTestId("short-row");
  await expect(row).toHaveAttribute("data-value", "made", { timeout: 15_000 });
  await row.getByTestId("kit-copy-button").first().click();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  const { host, pathname, hash } = new URL(link);
  // An open short link (a public Hand) has nothing after #, and the picture of the message says so.
  await expect(page.getByTestId("raise-unfurl")).toContainText(`${host}${pathname.slice(0, 5)}…${hash ? "#…" : ""}`);
  return link;
}
