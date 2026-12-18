/**
 * /thank in a real browser against the stand's chain (feat-thank).
 *
 *   STAND_SLOT=4 bunx playwright test tests/e2e/smoke/thank.spec.ts
 *
 * Fixtures, made in beforeAll and used by this file only: the seed's `give`, `resigned`,
 * `undeployed` and `noReward` Hands (dev account 1 raised them all), and this file's own made
 * with the craft tool (tests/e2e/lib/feat-thank/fixtures.ts): a Hand in the BlacklistToken whose
 * shaker is blocked before the thank, a fresh Give for the not-the-raiser test, and a Give whose
 * giver signature was altered. Every amount the screen shows after a thank is compared with what
 * the chain says: token balances before and after, Core's `pending`, `hands` and `thanks`, code;
 * what the thanks cost is compared with the transaction's own receipt and with the ETH that left
 * the raiser's account.
 */
import { expect, test, type Page } from "@playwright/test";
import { formatEther, getAddress, isAddressEqual, zeroHash, type Address, type Hex } from "viem";

import { account, pickDevAccount } from "../lib/accounts";
import { craft, shakenAndGiven, setBlocked } from "../lib/feat-thank/fixtures";
import { lensOn } from "../lib/lens";
import { balanceOf, code, hands, pending, rpc, thanks, type Rpc } from "../lib/rpc";
import { readStand, seed, standSlot, tokenOf, type StandInfo } from "../lib/stand";
import { HOLD_PRESS_MS } from "../lib/ways";

test.describe.configure({ mode: "serial" });

interface SeedRun {
  accounts: Record<string, Address>;
  fixtures: {
    give: { handId: string; giveAddress: string; giver: Address };
    resigned: { handId: string; firstGiveAddress: string; secondGiveAddress: string; dropped: { position: number; key: Address; payee: Address | null }[] };
    undeployed: { handId: string; giveAddress: string; account: Address };
    noReward: { handId: string; giveAddress: string };
  };
}

let stand: StandInfo;
let chain: Rpc;
let run: SeedRun;
let usd: Address;
let blacklist: Address;
const BLOCKED = account(7).address;

test.beforeAll(() => {
  stand = readStand();
  chain = rpc(stand.rpc);
  usd = tokenOf(stand, "usd").address;
  blacklist = tokenOf(stand, "blacklist").address;
  run = seed<SeedRun>(standSlot(), ["give", "resigned", "undeployed", "noReward"]);
});

// This file reads the thanks' evidence (each payout and its payee, the formulas, the events), all
// of which stands under the lens; the calm view of the same screens is smoke/lens.spec.ts's.
test.beforeEach(async ({ page }) => {
  await lensOn(page);
});

test.afterAll(async () => {
  // Leave the token as the seed expects to find it.
  await setBlocked(chain, blacklist, BLOCKED, false).catch(() => undefined);
});

async function paste(page: Page, address: string): Promise<void> {
  await page.goto("/thank");
  await page.getByTestId("thank-input").fill(address);
  await page.getByTestId("thank-open").click();
}

/** Waits for Core's answer, connects the raiser (dev account 1) and waits for the cost line. */
async function readyToThank(page: Page): Promise<void> {
  await expect(page.getByTestId("thank-predicted")).toBeVisible({ timeout: 20_000 });
  await pickDevAccount(page, 1);
  await expect(page.getByTestId("shell-person-open")).toHaveAttribute("data-value", account(1).address);
  await expect(page.getByTestId("thank-cost")).toContainText(/costs about/, { timeout: 20_000 });
  await expect(page.getByTestId("thank-swipe")).toBeEnabled();
}

async function thankAndWait(page: Page): Promise<void> {
  await page.getByTestId("thank-swipe").click({ delay: HOLD_PRESS_MS });
  await expect(page.getByTestId("thank-done")).toBeVisible({ timeout: 45_000 });
  // Every receipt row found again in the chain's logs.
  await expect(page.getByTestId("thank-receipt")).not.toHaveAttribute("data-landed", /false|^$/, { timeout: 10_000 });
}

async function payouts(page: Page) {
  return page.getByTestId("thank-payout").evaluateAll((items) =>
    items.map((item) => ({
      kind: item.getAttribute("data-kind")!,
      payee: item.getAttribute("data-payee")! as Address,
      amount: BigInt(item.getAttribute("data-amount")!),
      text: item.textContent ?? "",
    })),
  );
}

const FINE_PRINT = {
  en: "If a payment can't get through, it is held until whoever it belongs to takes it, or anyone delivers it to them.",
  ru: "Если выплата не может пройти, она хранится, пока её не заберёт тот, кому она причитается, или пока кто-нибудь не доставит её ему.",
};

/**
 * The fine print under "who gets what": one press away behind "The worst case", in the human voice
 * (sentence case, not mono), and no owner in it.
 */
async function expectFinePrint(page: Page, lang: "en" | "ru"): Promise<void> {
  const line = page.getByTestId("thank-predicted").getByText(FINE_PRINT[lang], { exact: true });
  await expect(line).toHaveCount(0);
  await page.getByTestId("thank-predicted").getByRole("button", { name: lang === "ru" ? "Худший случай" : "The worst case" }).click();
  await expect(line).toBeVisible();
  await expect(line).toHaveClass(/(^|\s)ah-label(\s|$)/);
  const style = await line.evaluate((node) => {
    const computed = getComputedStyle(node);
    return { transform: computed.textTransform, family: computed.fontFamily };
  });
  expect(style.transform).toBe("none");
  expect(style.family).not.toMatch(/mono/i);
  await expect(page.getByTestId("thank-predicted")).not.toContainText(/owner|владел/i);
}

/** Where the page stands once it has stopped moving: the same scroll for a third of a second. */
async function settledY(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        let y = window.scrollY;
        let since = performance.now();
        const tick = () => {
          if (window.scrollY !== y) {
            y = window.scrollY;
            since = performance.now();
          }
          if (performance.now() - since >= 350) resolve(y);
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
  );
}

/**
 * Where the receipt stands in the room the page leaves it: under the strip, and over the pinned
 * action where that lies across it (a phone). `whole`: all of it is there; `seen`: its head is.
 */
async function receiptInSight(page: Page): Promise<{ whole: boolean; seen: boolean; fits: boolean }> {
  return page.getByTestId("thank-done").evaluate((receipt) => {
    const box = receipt.getBoundingClientRect();
    const top = document.querySelector(".ah-strip")?.getBoundingClientRect().bottom ?? 0;
    const go = document.querySelector(".ah-go")?.getBoundingClientRect();
    const across = go !== undefined && go.left < box.right && go.right > box.left && go.top < window.innerHeight;
    const bottom = across ? Math.min(go.top, window.innerHeight) : window.innerHeight;
    return {
      whole: box.top >= top - 1 && box.bottom <= bottom + 1,
      seen: box.top >= top - 1 && box.top < bottom,
      fits: box.height <= bottom - top,
    };
  });
}

interface SpentRow {
  hash: Hex;
  from: Address;
  block: bigint;
  gasUsed: bigint;
  fee: bigint;
  text: string;
}

/** What the done state says the thanks cost: the block's totals, and each transaction's line read with its disclosure open. */
async function spent(page: Page): Promise<{ count: number; gasUsed: bigint; fee: bigint; sentence: string; rows: SpentRow[] }> {
  const block = page.getByTestId("thank-spent");
  await expect(block).toHaveAttribute("data-status", "read", { timeout: 15_000 });
  const toggle = block.getByRole("button", { name: /The transaction/ });
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  const rows = await block.getByTestId("thank-spent-tx").evaluateAll((items) =>
    items.map((item) => ({
      hash: item.getAttribute("data-hash")!,
      from: item.getAttribute("data-from")!,
      block: item.getAttribute("data-block")!,
      gasUsed: item.getAttribute("data-gas-used")!,
      fee: item.getAttribute("data-fee")!,
      text: item.textContent ?? "",
    })),
  );
  return {
    count: Number(await block.getAttribute("data-count")),
    gasUsed: BigInt((await block.getAttribute("data-gas-used"))!),
    fee: BigInt((await block.getAttribute("data-fee"))!),
    sentence: (await block.getByTestId("thank-spent-sentence").textContent()) ?? "",
    rows: rows.map((row) => ({ hash: row.hash as Hex, from: row.from as Address, block: BigInt(row.block), gasUsed: BigInt(row.gasUsed), fee: BigInt(row.fee), text: row.text })),
  };
}

/** Digits in threes with a no-break space, as the lens writes whole numbers. */
const grouped = (value: bigint) => value.toString().replace(/\B(?=(\d{3})+(?!\d))/g, "\u00a0");

/** Each transaction line against its own receipt on the chain: the sender, the block, the gas used and the fee. */
async function expectRowsMatchReceipts(rows: SpentRow[]): Promise<bigint> {
  let total = 0n;
  for (const row of rows) {
    const receipt = await chain.client.getTransactionReceipt({ hash: row.hash });
    const fee = receipt.gasUsed * receipt.effectiveGasPrice;
    expect(isAddressEqual(row.from, receipt.from)).toBe(true);
    expect(row.block).toBe(receipt.blockNumber);
    expect(row.gasUsed).toBe(receipt.gasUsed);
    expect(row.fee).toBe(fee);
    expect(row.text).toContain(row.hash);
    expect(row.text).toContain(getAddress(receipt.from));
    expect(row.text).toContain(`gas used ${grouped(receipt.gasUsed)}`);
    expect(row.text).toContain(`fee ${formatEther(fee)} ETH`);
    expect(row.text).toContain(`block ${grouped(receipt.blockNumber)}`);
    total += fee;
  }
  return total;
}

test("an answer opened on /thank and on /tip stands where it was opened: the page is not brought to rest on a section by itself", async ({ page }) => {
  // The calm view, as a person finds it: there the sections a Hand brings once drew the page down
  // on a phone, and on a laptop the form alone did, though nobody scrolled.
  await page.getByTestId("shell-lens").click();
  await expect(page.locator("html")).not.toHaveAttribute("data-lens", "on");
  // Every place the page stands at, frame by frame, kept by the page itself from its first frame.
  await page.addInitScript(() => {
    const seen: number[] = [];
    (window as unknown as { seenY: number[] }).seenY = seen;
    const look = () => {
      const y = Math.round(window.scrollY);
      if (seen[seen.length - 1] !== y) seen.push(y);
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  for (const [path, first] of [["/thank", "thank-answer"], ["/tip", "tip-answer"]] as const) {
    await page.goto(path);
    await expect(page.locator("html")).not.toHaveAttribute("data-lens", "on");
    await page.getByTestId("thank-input").fill(run.fixtures.give.giveAddress);
    await page.getByTestId("thank-open").click();
    await expect(page.locator(`#${first}`)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("thank-input")).toHaveCount(0);
    // Its sections laid out and the page at rest, it stands at its own top, where it opened, and
    // it has stood nowhere else meanwhile: nothing here was scrolled or pressed to move it.
    expect(await settledY(page)).toBe(0);
    expect(await page.evaluate(() => (window as unknown as { seenY: number[] }).seenY)).toEqual([0]);
  }
});

test("the give fixture: Core's check, the predicted table, the thanks, and a receipt equal to the balances", async ({ page }) => {
  const { give } = run.fixtures;
  const handId = BigInt(give.handId);
  const shaker = run.accounts.shakerA!;
  const before = { shaker: await balanceOf(chain, usd, shaker), giver: await balanceOf(chain, usd, give.giver) };

  await paste(page, give.giveAddress);
  await expect(page.getByTestId("thank-checking")).toBeHidden({ timeout: 20_000 });
  await readyToThank(page);
  // Who gets what is what the action pays: it stands in the light even while the answer is the section in front.
  await page.getByTestId("thank-nav").locator(".ah-strip__item").first().click();
  await expect(page.locator("#thank-answer")).toHaveAttribute("data-front", "true");
  await expect(page.locator("#thank-split")).toHaveAttribute("data-front", "true");
  await expectFinePrint(page, "en");
  // The worst case the lens shows is the gas the thank is sent with, not the wallet's estimate.
  const fit = (await page.getByTestId("thank-predicted").getByText(/^Worst case .* gas · /).textContent()) ?? "";
  const worst = BigInt(fit.match(/^Worst case ([\d\s\u00a0\u2009\u202f,]+) gas/)![1]!.replace(/\D/g, ""));
  const ethBefore = await chain.client.getBalance({ address: account(1).address });

  const predicted = await page.getByTestId("thank-predicted-row").evaluateAll((rows) => rows.map((row) => [row.getAttribute("data-kind"), row.getAttribute("data-payee"), row.getAttribute("data-amount")]));
  expect(predicted).toEqual([
    ["passed", getAddress(shaker), "1500000"],
    ["helped", getAddress(give.giver), "28500000"],
  ]);
  // Who gets what stands in the table: no second sentence repeats it over the action.
  await expect(page.locator('[data-screen="thank"], [data-testid="shell-main"]').first()).not.toContainText("It can't be undone");
  // Each row's amount opens how it is counted, as one source block under it.
  const firstRow = page.getByTestId("thank-predicted-row").first();
  await expect(firstRow).not.toContainText("30000000 × 500");
  await firstRow.locator(".ah-figure").click();
  await expect(firstRow.locator('[data-source="payout"]')).toContainText("Worked out here, in this browser");
  await expect(firstRow).toContainText("30000000 × 500 ÷ 10 000 = 1500000");

  await thankAndWait(page);
  await expect(page.getByTestId("thank-done")).toContainText("Thanked. Here is every payout.");
  // The receipt answers the press: its section is the one in front, with the focus, and in view.
  await expect(page.locator("#thank-split")).toHaveAttribute("data-front", "true");
  // The strip marks it too: a section that stands in the light throughout says nothing by its light alone.
  await expect(page.getByTestId("thank-nav").locator('[aria-current="true"]')).toHaveAttribute("data-section", "thank-split");
  await expect(page.locator("#thank-split")).toBeFocused();
  await expect(page.getByTestId("thank-done")).toBeInViewport();

  const rows = await payouts(page);
  expect(rows).toHaveLength(2);
  const after = { shaker: await balanceOf(chain, usd, shaker), giver: await balanceOf(chain, usd, give.giver) };
  for (const row of rows) {
    expect(row.kind).toBe("paid");
    expect(row.text).toContain("left the contract for");
    expect(row.text).not.toMatch(/received/i);
    const delta = isAddressEqual(row.payee, shaker) ? after.shaker - before.shaker : after.giver - before.giver;
    expect(row.amount).toBe(delta);
  }
  const closed = await hands(chain, stand.core, handId);
  expect(closed.closedAt).toBeGreaterThan(0);
  expect((await thanks(chain, stand.core, handId)).giveHash).not.toBe(zeroHash);

  // What it cost: one transaction, its line equal to its receipt, and the fee equal to the ETH that left the raiser.
  const cost = await spent(page);
  expect(cost.count).toBe(1);
  expect(cost.rows).toHaveLength(1);
  expect(cost.rows[0]!.hash).toBe((await page.getByTestId("thank-done").getAttribute("data-hash")) as Hex);
  expect(isAddressEqual(cost.rows[0]!.from, account(1).address)).toBe(true);
  expect(await expectRowsMatchReceipts(cost.rows)).toBe(cost.fee);
  expect(cost.gasUsed).toBe(cost.rows[0]!.gasUsed);
  const sentWith = (await chain.client.getTransaction({ hash: cost.rows[0]!.hash })).gas;
  expect(sentWith).toBe(worst);
  expect(sentWith).toBeGreaterThan(cost.rows[0]!.gasUsed);
  expect(ethBefore - (await chain.client.getBalance({ address: account(1).address }))).toBe(cost.fee);
  expect(cost.sentence).toMatch(/^Saying thanks cost about \$\d[\d.]*, at the prices of \d+ \w+$/);
  // The estimate shown before sending is gone; what stands now is what was used.
  await expect(page.getByTestId("thank-cost")).toHaveCount(0);
});

test("the same answer opened again after the thanks: the receipt and what it cost are read back from the chain", async ({ page }) => {
  // The give fixture was thanked by the test above; this page sent nothing and holds no receipt.
  const { give } = run.fixtures;
  await paste(page, give.giveAddress);
  // Where the page stands once the form has given way to the Hand, not while the form is still up:
  // filling the field scrolled the form, and an engine may put the new page back at its top.
  await expect(page.getByTestId("thank-input")).toHaveCount(0);
  const openedAt = await settledY(page);
  const done = page.getByTestId("thank-done");
  // The Hand's own card says it was thanked; the receipt under it adds no second headline, in either view.
  await expect(done).toContainText("left the contract for", { timeout: 20_000 });
  await expect(done).not.toContainText(/Thanked\.|was thanked for this answer/);
  await expect(page.getByTestId("thank-swipe")).toHaveCount(0);
  // Nobody pressed anything on this page: a receipt read back from the chain is not brought to them,
  // and the page stays where it opened.
  await expect(page.locator("#thank-split")).not.toBeFocused();
  expect(await settledY(page)).toBe(openedAt);

  const cost = await spent(page);
  expect(cost.count).toBe(1);
  expect(cost.rows[0]!.hash).toBe((await done.getAttribute("data-hash")) as Hex);
  expect(isAddressEqual(cost.rows[0]!.from, account(1).address)).toBe(true);
  expect(await expectRowsMatchReceipts(cost.rows)).toBe(cost.fee);
  // The block's time is the chain's: the line names the block the receipt names, with a time after it.
  expect(cost.rows[0]!.text).toMatch(new RegExp(`block ${grouped(cost.rows[0]!.block)} · \\d+ \\w+ \\d\\d:\\d\\d`));
});

test("the receipt is brought only as far as it takes: in sight on a laptop the page stays, on a phone it comes clear of the action, and a reload moves nothing", async ({ page }, testInfo) => {
  // The calm view, where a person reading the page from its top finds the table under the Hand.
  await page.getByTestId("shell-lens").click();
  await expect(page.locator("html")).not.toHaveAttribute("data-lens", "on");
  const fresh = shakenAndGiven({ reward: "12" });
  await paste(page, fresh.given.address);
  await expect(page.locator("html")).not.toHaveAttribute("data-lens", "on");
  await expect(page.getByTestId("thank-predicted")).toBeVisible({ timeout: 20_000 });
  await pickDevAccount(page, 1);
  await expect(page.getByTestId("thank-cost")).toContainText(/costs about/, { timeout: 20_000 });
  await expect(page.getByTestId("thank-swipe")).toBeEnabled();
  const pressedAt = await settledY(page);

  await thankAndWait(page);
  await expect(page.locator("#thank-split")).toBeFocused();
  const answeredAt = await settledY(page);
  const sight = await receiptInSight(page);
  if (testInfo.project.name === "desk") {
    // The receipt comes where the table stood, in sight beside the action: the page stays where the eyes are.
    expect(sight.whole).toBe(true);
    expect(answeredAt).toBe(pressedAt);
  } else {
    // Under a phone's action it comes up only as far as it takes to stand clear of it and of the strip.
    expect(sight.seen).toBe(true);
    if (sight.fits) expect(sight.whole).toBe(true);
  }

  // The same thanked Hand after a reload: what the page finds is not an answer to a press, so nothing
  // moves. The chain's logs are held back a moment, so the page is seen at rest before the receipt
  // read back from them arrives.
  const rpcOrigin = new URL(stand.rpc).origin;
  let holdLogs = true;
  await page.route(
    (url) => url.origin === rpcOrigin,
    async (route) => {
      if (holdLogs && route.request().postData()?.includes("eth_getLogs")) await new Promise((resolve) => setTimeout(resolve, 2_500));
      await route.continue();
    },
  );
  await page.reload();
  await page.getByTestId("thank-input").fill(fresh.given.address);
  await page.getByTestId("thank-open").click();
  await expect(page.locator("#thank-answer")).toBeVisible({ timeout: 20_000 });
  const drawnAt = await settledY(page);
  await expect(page.getByTestId("thank-done")).toHaveCount(0);
  holdLogs = false;
  await expect(page.getByTestId("thank-spent")).toHaveAttribute("data-status", "read", { timeout: 20_000 });
  await expect(page.locator("#thank-split")).not.toBeFocused();
  expect(await settledY(page)).toBe(drawnAt);
});

test("the undeployed account: the set-up band, two steps, then code, a thanked hand and the giver's money", async ({ page }) => {
  const { undeployed } = run.fixtures;
  const handId = BigInt(undeployed.handId);
  expect(await code(chain, undeployed.account)).toBe("0x");
  const before = await balanceOf(chain, usd, undeployed.account);

  await paste(page, undeployed.giveAddress);
  await expect(page.getByTestId("thank-setup-band")).toContainText("The helper's account isn't set up on this network yet. Saying thanks sets it up first.", { timeout: 20_000 });
  await readyToThank(page);
  await expect(page.getByTestId("thank-two-steps")).toHaveText(
    "Two steps: the first sets up the helper's account, the second says thanks. If you stop after the first, only its cost is spent.",
  );
  const ethBefore = await chain.client.getBalance({ address: account(1).address });

  await thankAndWait(page);
  const rows = await payouts(page);
  const giver = rows.find((row) => isAddressEqual(row.payee, undeployed.account));
  expect(giver).toBeDefined();
  expect(await code(chain, undeployed.account)).not.toBe("0x");
  const closed = await hands(chain, stand.core, handId);
  expect(closed.closedAt).toBeGreaterThan(0);
  expect((await thanks(chain, stand.core, handId)).giveHash).not.toBe(zeroHash);
  expect((await balanceOf(chain, usd, undeployed.account)) - before).toBe(giver!.amount);

  // What it cost: both steps, each line equal to its own receipt, together the ETH that left the raiser.
  const cost = await spent(page);
  expect(cost.count).toBe(2);
  expect(cost.rows).toHaveLength(2);
  expect(cost.rows[1]!.hash).toBe((await page.getByTestId("thank-done").getAttribute("data-hash")) as Hex);
  expect(cost.rows[0]!.text).toContain("Setting up the helper's account");
  expect(cost.rows[1]!.text).toContain("Saying thanks");
  expect(await expectRowsMatchReceipts(cost.rows)).toBe(cost.fee);
  expect(cost.gasUsed).toBe(cost.rows[0]!.gasUsed + cost.rows[1]!.gasUsed);
  expect(ethBefore - (await chain.client.getBalance({ address: account(1).address }))).toBe(cost.fee);
  expect(cost.sentence).toMatch(/^Both steps together cost about \$\d[\d.]*, at the prices of \d+ \w+$/);
});

test("a hand with no reward: Thanked and Given land, no money row is paid, and no $0 anywhere", async ({ page }) => {
  const { noReward } = run.fixtures;
  await paste(page, noReward.giveAddress);
  await expect(page.getByTestId("thank-no-reward")).toBeVisible({ timeout: 20_000 });
  await pickDevAccount(page, 1);
  await expect(page.getByTestId("thank-cost")).toContainText(/costs about/, { timeout: 20_000 });
  await thankAndWait(page);

  await page.getByRole("button", { name: /What the chain recorded/ }).click();
  const events = await page.getByTestId("thank-receipt-event").evaluateAll((items) => items.map((item) => item.getAttribute("data-value")));
  expect(events).toEqual(["Thanked", "Given"]);
  expect(await page.getByTestId("thank-payout").count()).toBe(0);
  await expect(page.getByTestId("thank-no-money")).toBeVisible();
  // No amount of nothing anywhere ("$0", "$0.00"); what the thanks cost ("$0.43") is not one.
  await expect(page.getByTestId("shell-main")).not.toContainText(/\$0(?:[.,]0+)?(?![.,]?\d)/);
  expect((await spent(page)).count).toBe(1);
  expect((await hands(chain, stand.core, BigInt(noReward.handId))).closedAt).toBeGreaterThan(0);
});

test("the re-signed pair: the second shows the dropped shaker and its share, and only ticking it unlocks the thanks", async ({ page }) => {
  const { resigned } = run.fixtures;
  const dropped = resigned.dropped[0]!;
  expect(dropped.payee).not.toBeNull();

  await paste(page, resigned.firstGiveAddress);
  await expect(page.getByTestId("thank-predicted")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("thank-resigned")).toHaveCount(0);

  await paste(page, resigned.secondGiveAddress);
  const band = page.getByTestId("thank-resigned");
  await expect(band).toBeVisible({ timeout: 20_000 });
  await expect(band).toContainText("This answer came by a shorter route than one you already saw.");
  // The sentence names who is left out, in the short form only it uses: the row below has the whole address.
  await expect(band).toContainText(`It drops: ${dropped.payee!.slice(0, 6)}…${dropped.payee!.slice(-4)}.`);
  const row = page.getByTestId("thank-dropped");
  await expect(row).toHaveCount(1);
  await expect(row).toHaveAttribute("data-payee", dropped.payee!);
  await expect(row.locator("s")).toContainText(dropped.payee!);
  await expect(row.locator("s")).toContainText("kept 5%");
  // The band says who was left out, once: the route is not drawn a second time under the card.
  await expect(page.locator(".ah-route--proofs")).toHaveCount(0);
  await expect(page.getByTestId("thank-first-seen")).toContainText("First seen on this device");

  await pickDevAccount(page, 1);
  await expect(page.getByTestId("shell-person-open")).toHaveAttribute("data-value", account(1).address);
  await expect(page.getByTestId("thank-swipe")).toBeDisabled();
  await expect(page.getByTestId("thank-anyway")).toBeDisabled();
  await page.getByTestId("thank-dropped-tick").check();
  await expect(page.getByTestId("thank-anyway")).toBeEnabled();
  await expect(page.getByTestId("thank-swipe")).toBeDisabled();
  await page.getByTestId("thank-anyway").click();
  await expect(page.getByTestId("thank-swipe")).toBeEnabled({ timeout: 20_000 });
  // Nothing was sent: the Hand is still open.
  expect((await hands(chain, stand.core, BigInt(resigned.handId))).closedAt).toBe(0);
});

test("a giver signature that was altered: the refusal's sentence, and never the word answer", async ({ page }) => {
  const fresh = shakenAndGiven({ reward: "12" });
  const tampered = craft<{ address: string }>("tamper", fresh.given.address, "--how", "giver-sig");
  await paste(page, tampered.address);
  const error = page.getByTestId("thank-error");
  await expect(error).toContainText("The helper's confirmation doesn't check out.", { timeout: 20_000 });
  await expect(error).toHaveAttribute("data-value", "InvalidGiverSig");
  await expect(page.getByTestId("shell-main")).not.toContainText(/answer/i);
  await expect(page.getByTestId("thank-swipe")).toHaveCount(0);
  await expect(page.getByTestId("thank-predicted")).toHaveCount(0);
});

test("the BlacklistToken fixture: the blocked payee's row reads waiting for, equal to pending on chain", async ({ page }) => {
  const fixture = shakenAndGiven({ token: "blacklist", reward: "50", marginBps: 1_000, payeeAccount: 7, title: "Who can find me a used cargo bike?" });
  await setBlocked(chain, blacklist, BLOCKED, true);
  const before = await pending(chain, stand.core, blacklist, BLOCKED);

  await paste(page, fixture.given.address);
  await readyToThank(page);
  await thankAndWait(page);

  const rows = await payouts(page);
  const waiting = rows.find((row) => isAddressEqual(row.payee, BLOCKED));
  expect(waiting?.kind).toBe("waiting");
  expect(waiting?.text).toContain("is held until the one it belongs to takes it");
  expect(waiting?.text).not.toMatch(/received/i);
  const after = await pending(chain, stand.core, blacklist, BLOCKED);
  expect(after - before).toBe(waiting!.amount);
  expect(waiting!.amount).toBe(5_000_000n);
});

test("a second account connected, not the raiser: stopped before sending with the NotRaiser sentence", async ({ page }) => {
  const fresh = shakenAndGiven({ reward: "9" });
  await paste(page, fresh.given.address);
  await expect(page.getByTestId("thank-predicted")).toBeVisible({ timeout: 20_000 });
  await pickDevAccount(page, 2);
  await expect(page.getByTestId("shell-person-open")).toHaveAttribute("data-value", account(2).address);
  const error = page.getByTestId("thank-error");
  await expect(error).toHaveAttribute("data-value", "NotRaiser");
  await expect(error).toContainText("Only the account that raised this hand can do that.");
  await expect(page.getByTestId("thank-swipe")).toBeDisabled();
  expect((await hands(chain, stand.core, fresh.handId)).closedAt).toBe(0);
});

test("in Russian: the fine print names no owner in the human voice, and the done state says what was spent", async ({ page }) => {
  const fresh = shakenAndGiven({ reward: "15" });
  await page.goto("/thank");
  await page.getByTestId("shell-lang").click();
  await page.getByTestId("shell-lang-ru").click();
  await page.getByTestId("thank-input").fill(fresh.given.address);
  await page.getByTestId("thank-open").click();
  await expect(page.getByTestId("thank-predicted")).toBeVisible({ timeout: 20_000 });
  await expectFinePrint(page, "ru");

  await pickDevAccount(page, 1);
  await expect(page.getByTestId("thank-cost")).toContainText(/стоит около/, { timeout: 20_000 });
  await thankAndWait(page);

  const block = page.getByTestId("thank-spent");
  await expect(block).toHaveAttribute("data-status", "read", { timeout: 15_000 });
  await expect(block.getByTestId("thank-spent-sentence")).toHaveText(/^Спасибо стоило около \$\d[\d,]*, по ценам на \d+ \S+$/);
  await block.getByRole("button", { name: /Транзакция/ }).click();
  const receipt = await chain.client.getTransactionReceipt({ hash: (await page.getByTestId("thank-done").getAttribute("data-hash")) as Hex });
  await expect(block.getByTestId("thank-spent-tx")).toContainText(`потрачено gas ${grouped(receipt.gasUsed)}`);
  await expect(block.getByTestId("thank-spent-tx")).toContainText(`от ${getAddress(receipt.from)}`);
  await expect(block.getByTestId("thank-spent-tx")).toContainText(`плата ${formatEther(receipt.gasUsed * receipt.effectiveGasPrice)} ETH`);
  await expect(page.getByTestId("thank-done")).not.toContainText(/владел/i);
});
