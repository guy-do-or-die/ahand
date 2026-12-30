/**
 * When an action does not go through, the reason stands where the person is looking
 * (apps/web/src/ui/Sectioned.tsx `Go`): every screen with an action, at a phone's size, pressed
 * with a wallet that answers the first request with an error, the person's "no" (4001) or a
 * failure of its own (-32603).
 *
 *   STAND_SLOT=1 bunx playwright test tests/e2e/smoke/why.spec.ts
 *
 * The wallet is a test double (lib/feat-raise/batch-wallet.ts) over one of anvil's public accounts.
 * With WHY_SHOTS_DIR set, each screen is kept there as the person sees it.
 */
import { resolve } from "node:path";

import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import type { Address } from "viem";

import { account } from "../lib/accounts";
import { BATCH_WALLET_NAME, injectBatchWallet, type BatchWallet } from "../lib/feat-raise/batch-wallet";
import { compose, craft } from "../lib/feat-raise/raise";
import { shakenAndGiven } from "../lib/feat-thank/fixtures";
import { lensOn } from "../lib/lens";
import { pauseBlocks, resumeBlocks, rpc } from "../lib/rpc";
import { readStand, runProgram, seed, standSlot, type StandInfo } from "../lib/stand";
import { HOLD_PRESS_MS } from "../lib/ways";

const SIGN = "eth_signTypedData_v4";
const KEYS = "personal_sign";
const SEND = "eth_sendTransaction";
const NO = { code: 4001, message: "User rejected the request." };
const BROKE = { code: -32603, message: "Internal JSON-RPC error." };
const ANSWERS = [NO, BROKE];

const SAID_NO = /^You said no\. Nothing was sent\./;
const NOT_KNOWN = /^It isn't known yet whether this went out\./;
/** What a screen that sends says to each answer: the second may have come after the transaction left. */
const sentence = (answer: { code: number }) => (answer === NO ? SAID_NO : NOT_KNOWN);

let stand: StandInfo;

test.beforeAll(() => {
  stand = readStand();
});

/** A phone with the failing wallet in its browser. */
async function phone(browser: Browser, who: number, path: string, size = { width: 390, height: 844 }): Promise<{ context: BrowserContext; page: Page; wallet: BatchWallet }> {
  const context = await browser.newContext({ viewport: size, hasTouch: true, isMobile: true });
  const wallet = await injectBatchWallet(context, stand.rpc, account(who).privateKey, { oneByOne: true });
  const page = await context.newPage();
  await page.goto(path);
  return { context, page, wallet };
}

/**
 * The wallet's account comes in by the header's way in, which stands on every screen. A reload
 * keeps it in (smoke/back.spec.ts): someone already back only has their sheet opened, with `stay`.
 */
async function logIn(page: Page, { stay = false } = {}): Promise<void> {
  const header = page.getByTestId("shell-log-in");
  const back = page.getByTestId("shell-person-open");
  await expect(header.or(back).first()).toBeVisible({ timeout: 15_000 });
  if (await back.isVisible()) {
    if (stay) await back.click();
    return;
  }
  await header.click();
  await page.getByTestId("kit-connect-option").filter({ hasText: BATCH_WALLET_NAME }).click();
  await expect(page.getByTestId("shell-person")).toBeVisible({ timeout: 15_000 });
  if (stay) return;
  await page.locator("dialog[open] .ah-sheet__close").click();
  await expect(page.getByTestId("shell-person")).toHaveCount(0);
}

/** Opens a link as a person would, then goes on inside the app, as the Hand's own buttons do. */
async function openThen(page: Page, address: string, to: string): Promise<void> {
  await page.goto(address, { waitUntil: "networkidle" });
  await expect.poll(() => page.evaluate(() => window.location.hash)).toBe("");
  await page.evaluate((to) => {
    window.history.pushState(null, "", to);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, to);
}

/**
 * Holds the action as a person does, with the page where it stands: the pointer goes to the
 * button, the page is not moved for it. Only a button out of view is scrolled to first.
 */
async function press(page: Page, action: string): Promise<void> {
  const button = page.getByTestId(action);
  await expect(button).toBeEnabled({ timeout: 20_000 });
  await button.scrollIntoViewIfNeeded();
  // A page still coming to rest would carry the button from under the pointer.
  let last = -1;
  await expect
    .poll(
      async () => {
        const now = await page.evaluate(() => window.scrollY);
        const rests = now === last;
        last = now;
        return rests;
      },
      { intervals: [200] },
    )
    .toBe(true);
  const box = (await button.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(HOLD_PRESS_MS);
  await page.mouse.up();
}

const REASON = '[role="alert"], .ah-note[role="status"]';

/** The reason is on the page once, whole inside the window with nothing over it, and over the button that was pressed. */
async function says(page: Page, action: string, text: RegExp, shot: string): Promise<void> {
  const reason = page.locator(REASON).filter({ visible: true });
  await expect(reason.first()).toHaveText(text, { timeout: 30_000 });
  await expect(reason).toHaveCount(1);
  await expect
    .poll(
      () =>
        reason.first().evaluate((band, action) => {
          const { top, bottom, left, right } = band.getBoundingClientRect();
          const seen = (y: number) => band.contains(document.elementFromPoint((left + right) / 2, y));
          const button = document.querySelector(`[data-testid="${action}"]`)!.getBoundingClientRect();
          return { inside: top >= 0 && bottom <= window.innerHeight, seen: seen(top + 4) && seen(bottom - 4), over: bottom <= button.top && button.bottom <= window.innerHeight };
        }, action),
      { message: `${shot}: where the reason stands` },
    )
    .toEqual({ inside: true, seen: true, over: true });
  if (process.env.WHY_SHOTS_DIR) await page.screenshot({ path: resolve(process.env.WHY_SHOTS_DIR, `${shot}.png`) });
}

async function typed(page: Page, reward: "5" | { custom: string } = "5"): Promise<void> {
  await expect(page.getByTestId("raise-what")).toBeVisible({ timeout: 20_000 });
  await compose(page, { title: "Looking for a bass player", details: "Two rehearsals a week, own instrument.", reward, mode: "public" });
}

test("raise, at the page's end with the network slow: the button does not move when the cost comes", async ({ browser }) => {
  const { context, page } = await phone(browser, 3, "/raise");
  await logIn(page);
  let slow = true;
  await page.route((url) => url.href.startsWith(stand.rpc), async (route) => {
    if (slow) await new Promise((after) => setTimeout(after, 1_500));
    await route.continue().catch(() => undefined);
  });
  await typed(page);
  await page.evaluate(() => window.scrollTo(0, 1e6));
  const cost = page.getByTestId("raise-cost");
  await expect(page.getByText("Working out what it costs")).toBeVisible();
  await expect(cost).toHaveCount(0);
  const top = () => page.getByTestId("raise-swipe").evaluate((button) => Math.round(button.getBoundingClientRect().top));
  const before = await top();
  await expect(cost).toBeVisible({ timeout: 20_000 });
  slow = false;
  await page.waitForTimeout(300);
  expect(await top()).toBe(before);
  await context.close();
});

for (const answer of ANSWERS) {
  test(`raise, ${answer.code} to the first signature: the sentence is in the window, over the button`, async ({ browser }) => {
    const { context, page, wallet } = await phone(browser, 3, "/raise");
    await logIn(page);
    await typed(page);
    await page.evaluate(() => window.scrollTo(0, 0));
    wallet.refuse(KEYS, answer);
    await press(page, "raise-swipe");
    await says(page, "raise-swipe", answer === NO ? SAID_NO : /^Something went wrong\. Nothing was sent\.$/, `raise-sign${answer.code}`);
    await context.close();
  });

  test(`raise, ${answer.code} to the first transaction, from the page's top, its end and a small phone: the sentence is in the window`, async ({ browser }) => {
    for (const [at, size] of [
      ["top", { width: 390, height: 844 }],
      ["end", { width: 390, height: 844 }],
      ["small", { width: 320, height: 568 }],
      // Here the action stands so high over the page's foot that the strip would lie over the reason.
      ["small-end", { width: 320, height: 568 }],
    ] as const) {
      const { context, page, wallet } = await phone(browser, 3, "/raise", size);
      await logIn(page);
      await typed(page);
      // With a reason standing already the page is longer: its end is further than at the first press.
      for (let round = 0; round < (at === "small-end" ? 2 : 1); round++) {
        if (at !== "small") await page.evaluate((y) => window.scrollTo(0, y), at === "top" ? 0 : 1e6);
        wallet.refuse(SEND, answer);
        await press(page, "raise-swipe");
        await expect.poll(() => wallet.asked(SEND)).toBe(round + 1);
        await says(page, "raise-swipe", answer === NO ? SAID_NO : /^It isn't known whether the permission step went out\./, `raise-send${answer.code}-${at}`);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      await context.close();
    }
  });

  test(`give, ${answer.code}: the sentence is in the window, over the button`, async ({ browser }) => {
    const made = craft<{ address: string }>("raise", "--reward", "20", "--title", "A quiet room for a week");
    const { context, page, wallet } = await phone(browser, 4, "/");
    await openThen(page, made.address, "/give");
    await logIn(page);
    await page.getByTestId("give-words").fill("I have one.");
    await page.getByRole("radio", { name: "Me", exact: true }).click();
    await page.evaluate(() => window.scrollTo(0, 0));
    wallet.refuse(SIGN, answer);
    await press(page, "give-swipe");
    await says(page, "give-swipe", answer === NO ? SAID_NO : /^Your answer couldn't be confirmed\./, `give${answer.code}`);
    await context.close();
  });

  for (const [path, action] of [
    ["/thank", "thank-swipe"],
    ["/tip", "thank-tip-swipe"],
  ] as const) {
    test(`${path}, ${answer.code}: the sentence is in the window, over the button`, async ({ browser }) => {
      const made = shakenAndGiven({ reward: "20" });
      const { context, page, wallet } = await phone(browser, 1, path);
      await page.getByTestId("thank-input").fill(made.given.address);
      await page.getByTestId("thank-open").click();
      await logIn(page);
      if (path === "/tip") await page.getByTestId("thank-tip-amount").locator("input").fill("3");
      await expect(page.getByTestId("thank-cost")).toContainText(/costs about/, { timeout: 20_000 });
      wallet.refuse(SEND, answer);
      await press(page, action);
      await says(page, action, sentence(answer), `${path.slice(1)}${answer.code}`);
      await context.close();
    });
  }

  test(`/care, ${answer.code} to adding and to keeping it open: the sentence is in the window, over the button pressed`, async ({ browser }) => {
    for (const action of ["care-fund-swipe", "care-extend-swipe"]) {
      const made = craft<{ handId: string }>("raise", "--reward", "25", "--title", "Who can fix a bicycle wheel?");
      const { context, page, wallet } = await phone(browser, 1, `/care/${made.handId}`);
      await logIn(page);
      if (action === "care-fund-swipe") await page.getByTestId("care-fund-input").locator("input").fill("10");
      wallet.refuse(SEND, answer);
      await press(page, action);
      await says(page, action, sentence(answer), `${action}${answer.code}`);
      await context.close();
    }
  });

  test(`sending a reward back, ${answer.code}: the sentence is in the window, over the button`, async ({ browser }) => {
    const { expired } = seed<{ fixtures: { expired: { address: string } } }>(standSlot(), ["expired"]).fixtures;
    const { context, page, wallet } = await phone(browser, 3, "/");
    await page.goto(expired.address);
    await logIn(page);
    await expect(page.getByTestId("hand-expired")).toContainText(/costs about/, { timeout: 20_000 });
    wallet.refuse(SEND, answer);
    await press(page, "hand-refund");
    await says(page, "hand-refund", sentence(answer), `refund${answer.code}`);
    await context.close();
  });

  test(`/waiting, ${answer.code} to taking it out and to Deliver: the sentence is in the window, over the button`, async ({ browser }) => {
    const where = process.env.STAND_FILE ? ["--stand", resolve(process.env.STAND_FILE)] : ["--slot", String(standSlot())];
    const own = JSON.parse(runProgram("tests/e2e/lib/feat-waiting/pending.ts", ["--payee-account", "2", ...where]).stdout) as { payee: Address };
    for (const [who, action] of [
      [2, "waiting-withdraw"],
      [3, "waiting-withdraw-to-payee"],
    ] as const) {
      const { context, page, wallet } = await phone(browser, who, `/waiting?for=${own.payee}`);
      await logIn(page);
      wallet.refuse(SEND, answer);
      await press(page, action);
      await says(page, action, answer === NO ? SAID_NO : NOT_KNOWN, `${action}${answer.code}`);
      await context.close();
    }
  });

  test(`Take out, ${answer.code}: the sentence is in the window, over the button`, async ({ browser }) => {
    const { context, page, wallet } = await phone(browser, 5, "/");
    await logIn(page, { stay: true });
    await page.getByTestId("shell-person-out").click();
    await page.getByTestId("shell-person-out-to").locator("textarea").fill(account(8).address);
    wallet.refuse(SEND, answer);
    await press(page, "shell-person-out-send");
    await says(page, "shell-person-out-send", sentence(answer), `take-out${answer.code}`);
    await context.close();
  });

  test(`a 👎, ${answer.code}: the sentence says why and is in the window, over the button`, async ({ browser }) => {
    const made = shakenAndGiven({ reward: "20" });
    const { context, page, wallet } = await phone(browser, 1, "/thank");
    await page.getByTestId("thank-input").fill(made.given.address);
    await page.getByTestId("thank-open").click();
    await logIn(page);
    await press(page, "thank-swipe");
    await expect(page.getByTestId("thank-receipt").first()).toBeVisible({ timeout: 30_000 });
    await page.goto(`/down/raised/${made.handId}`);
    await logIn(page);
    wallet.refuse(SEND, answer);
    await press(page, "down-swipe");
    await says(page, "down-swipe", sentence(answer), `down${answer.code}`);
    if (answer === NO) {
      // Asked again and let through: who asked is recorded first (the Hand has data), then the money and the 👎.
      await press(page, "down-swipe");
      await expect(page.getByTestId("down-done")).toBeVisible({ timeout: 45_000 });
    }
    await context.close();
  });
}

test("pass it on, when the link can't be made: the sentence is in the window, over the button", async ({ browser }) => {
  const made = craft<{ address: string }>("raise", "--reward", "20", "--title", "A quiet room for a week");
  const { context, page } = await phone(browser, 4, "/");
  await openThen(page, made.address, "/shake");
  await expect(page.getByTestId("shake-swipe")).toBeEnabled({ timeout: 20_000 });
  // No wallet is asked here: the one thing that can fail after the press is the new key.
  await page.evaluate(() => {
    crypto.getRandomValues = () => {
      throw new Error("no randomness");
    };
  });
  await press(page, "shake-swipe");
  await says(page, "shake-swipe", /^Something went wrong\. Nothing was sent\.$/, "shake");
  await context.close();
});

test("the reason goes on the next press and the same press goes through, on /raise and on /thank; the focus is back on the button", async ({ browser }) => {
  const raising = await phone(browser, 3, "/raise");
  await logIn(raising.page);
  await typed(raising.page);
  raising.wallet.refuse(SEND, NO);
  await press(raising.page, "raise-swipe");
  await says(raising.page, "raise-swipe", SAID_NO, "raise-again");
  if (test.info().project.use.browserName !== "webkit") await expect(raising.page.getByTestId("raise-swipe")).toBeFocused();
  await press(raising.page, "raise-swipe");
  await expect(raising.page.locator('[role="alert"]')).toHaveCount(0);
  await expect(raising.page.getByTestId("raise-up")).toBeVisible({ timeout: 30_000 });
  await raising.context.close();

  const made = shakenAndGiven({ reward: "20" });
  const thanking = await phone(browser, 1, "/thank");
  await thanking.page.getByTestId("thank-input").fill(made.given.address);
  await thanking.page.getByTestId("thank-open").click();
  await logIn(thanking.page);
  thanking.wallet.refuse(SEND, NO);
  await press(thanking.page, "thank-swipe");
  await says(thanking.page, "thank-swipe", SAID_NO, "thank-again");
  await press(thanking.page, "thank-swipe");
  await expect(thanking.page.getByTestId("thank-receipt").first()).toBeVisible({ timeout: 30_000 });
  await thanking.context.close();
});

test("too little money for the reward is said over the button, and goes when the reward is changed", async ({ browser }) => {
  const { context, page } = await phone(browser, 3, "/raise");
  await logIn(page);
  await typed(page, { custom: "9999999" });
  await press(page, "raise-swipe");
  await says(page, "raise-swipe", /^You need \$9,999,999 and a little ETH for the cost\. Nothing was sent\.$/, "raise-short");
  await page.locator('[data-testid="raise-reward-chip"][data-value="5"]').click();
  await expect(page.locator(REASON).filter({ visible: true })).toHaveCount(0);
  await context.close();
});

test("a raise whose own answer is lost: what is not known and what the wallet said are in the window, and nothing is offered again", async ({ browser }) => {
  const { context, page, wallet } = await phone(browser, 3, "/raise");
  await lensOn(page);
  await logIn(page);
  await typed(page, { custom: "0" });
  wallet.refuse(SEND, BROKE);
  await press(page, "raise-swipe");
  const unknown = page.getByTestId("raise-unknown");
  await expect(unknown).toBeInViewport({ ratio: 1, timeout: 30_000 });
  await expect(unknown).toContainText("WALLET -32603 · Internal JSON-RPC error.");
  await expect(page.getByTestId("raise-swipe")).toHaveCount(0);
  await context.close();
});

test("under the lens the band carries the wallet's own code and message, with no address and no data; the calm view has the sentence alone", async ({ browser }) => {
  const { context, page, wallet } = await phone(browser, 3, "/raise");
  await logIn(page);
  await typed(page);
  wallet.refuse(SEND, { code: -32603, message: `Internal JSON-RPC error for ${account(3).address} with 0xa9059cbb${"00".repeat(64)}` });
  await press(page, "raise-swipe");
  const band = page.getByTestId("raise-error");
  await says(page, "raise-swipe", /^It isn't known whether the permission step went out\./, "raise-calm");
  await expect(band).not.toContainText("WALLET");
  await page.getByTestId("shell-lens").click();
  await expect(band).toContainText("WALLET -32603 · Internal JSON-RPC error for 0x… with 0x…");
  await context.close();
});

test("the link of a raised hand asked for again and refused: the sentence stands over its button, once", async ({ browser }) => {
  const chain = rpc(stand.rpc);
  const { context, page, wallet } = await phone(browser, 3, "/raise");
  await logIn(page);
  // The device keeps an unlock, and then asks for no link: this person chose to be asked on every visit.
  await page.getByTestId("shell-person-open").click();
  await page.getByTestId("shell-person-settings").click();
  await page.getByTestId("shell-person-unlocks-choice").click();
  await page.keyboard.press("Escape");
  await typed(page);
  // Blocks five seconds apart: the raise is sent right after the approval's block, so the pause
  // comes before the next one and the page is reloaded with the raise still on its way.
  await resumeBlocks(chain, 5);
  try {
    await press(page, "raise-swipe");
    await expect.poll(() => wallet.asked(SEND), { timeout: 30_000, intervals: [100] }).toBe(2);
    await pauseBlocks(chain);
    // The device asks for the unlock on every visit (the person sheet's padlock switched off): the
    // account comes back by itself after the reload, but the link is asked for again.
    await page.evaluate(
      () =>
        new Promise<void>((resolve, reject) => {
          const open = indexedDB.open("ahand");
          open.onsuccess = () => {
            const tx = open.result.transaction("prefs", "readwrite");
            tx.objectStore("prefs").put(true, "askUnlock");
            tx.oncomplete = () => (open.result.close(), resolve());
            tx.onerror = () => reject(tx.error);
          };
          open.onerror = () => reject(open.error);
        }),
    );
    await page.reload();
  } finally {
    await resumeBlocks(chain);
  }
  const show = page.getByTestId("raise-copy-show");
  await expect(show).toBeVisible({ timeout: 30_000 });
  await logIn(page);
  wallet.refuse(KEYS, NO);
  await show.click();
  await says(page, "raise-copy-show", SAID_NO, "raise-show");
  await context.close();
});
