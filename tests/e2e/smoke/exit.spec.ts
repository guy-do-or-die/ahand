/**
 * exit.html, opened from disk by a file:// address, moves money with no site: it refunds an expired Hand, delivers a pending payout once the token lets it
 * through, thanks a give address, and thanks an account that is not set up yet in two presses.
 * Each result is asserted from Core's own views. Without any wallet the page still shows the
 * Hand's status, the calldata, the cast lines and the file-page sentence, and the refund's cast
 * line, run in a shell, refunds a second Hand. What is sent is what stands in the fields: a changed
 * field takes the action drawn from it away. Then the /without-us screen, in both languages,
 * on the slot's site: one action in the calm view, and exit.html with the other ways under the lens.
 *
 *   bun infra/stand/stand.ts up --slot 7 --dev && bun infra/stand/stand.ts build --slot 7
 *   STAND_SLOT=7 bunx playwright test tests/e2e/smoke/exit.spec.ts
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { expect, test, type Page } from "@playwright/test";
import { encodeFunctionData, parseAbi, zeroHash, type Address, type Hex } from "viem";

import { account } from "../lib/accounts";
import { rpcCall, injectWallet } from "../lib/exit-page/provider";
import { lensOn } from "../lib/lens";
import { balanceOf, code, hands, pending, rpc, thanks, type Rpc } from "../lib/rpc";
import { readStand, REPO_ROOT, seed, standSlot, type StandInfo } from "../lib/stand";

test.describe.configure({ mode: "serial" });

type Fixture = Record<string, unknown> & { handId: string; giveAddress?: string };
interface Run {
  accounts: Record<string, Address>;
  fixtures: Record<string, Fixture>;
}

const RAISER = account(1);
const STRANGER = account(7);

let stand: StandInfo;
let chain: Rpc;
let run: Run;
let fileUrl: string;

test.beforeAll(() => {
  stand = readStand();
  chain = rpc(stand.rpc);
  const file = join(REPO_ROOT, "infra/stand/.run", String(standSlot()), "dist/exit.html");
  if (!existsSync(file)) throw new Error(`no ${file}: bun infra/stand/stand.ts build --slot ${standSlot()}`);
  fileUrl = pathToFileURL(file).href;
  run = seed<Run>(standSlot(), ["expired", "give", "undeployed", "blocked"]);
});

async function openExit(page: Page, withWallet: boolean, as: Address = RAISER.address): Promise<void> {
  if (withWallet) await injectWallet(page, stand.rpc, as);
  await page.goto(fileUrl);
  expect(page.url().startsWith("file://")).toBe(true);
  // The build's own RPC is the starting value; the stand's is the same address.
  await expect(page.getByTestId("exit-rpc")).toHaveValue(stand.rpc);
  await expect(page.getByTestId("exit-net-facts")).toHaveAttribute("data-chain", String(stand.chainId));
  if (withWallet) {
    await page.getByTestId("exit-wallet-connect").first().click();
    await expect(page.getByTestId("exit-wallet-account")).toHaveAttribute("data-value", as);
  }
}

async function readHandOnPage(page: Page, handId: string): Promise<void> {
  await page.getByTestId("exit-hand-number").fill(handId);
  await page.getByTestId("exit-hand-read").click();
  await expect(page.getByTestId("exit-hand-field")).toHaveCount(10);
}

async function codeText(page: Page, testId: string): Promise<string> {
  return (await page.getByTestId(testId).textContent())!.trim();
}

test("with no wallet the file page shows status, calldata, cast lines and the file-page sentence", async ({ page }) => {
  const elsewhere: string[] = [];
  page.on("request", (request) => {
    const url = request.url();
    if (!url.startsWith("file://") && !url.startsWith("data:") && !url.startsWith(stand.rpc)) elsewhere.push(url);
  });
  await openExit(page, false);
  await expect(page.getByTestId("exit-file-note")).toContainText("Opened from a file, a browser wallet can't see this page.");
  await expect(page.getByTestId("exit-file-command")).toContainText("python3 -m http.server 8000 --bind 127.0.0.1");
  await expect(page.getByTestId("exit-wallet-none")).toBeVisible();

  const expired = run.fixtures.expired!;
  await readHandOnPage(page, expired.handId);
  await expect(page.getByTestId("exit-hand-state")).toHaveAttribute("data-value", "expired");
  await expect(page.locator("[data-testid=exit-hand-field][data-name=raiser]")).toContainText(RAISER.address);
  await expect(page.getByTestId("exit-hand-cast")).toContainText(`cast call ${stand.core} 'hands(uint256)`);
  await expect(page.getByTestId("exit-refund-send")).toBeDisabled();
  expect(await codeText(page, "exit-refund-cast")).toMatch(new RegExp(`^cast send ${stand.core} 0x[0-9a-f]+ --rpc-url ${stand.rpc.replaceAll(".", "\\.")}$`));
  expect(await codeText(page, "exit-refund-calldata")).toMatch(/^0x278ecde1[0-9a-f]{64}$/); // refund(uint256)
  await expect(page.getByTestId("exit-refund-field-handId")).toHaveText(expired.handId);

  // The thank card works without a wallet too: it opens, asks Core, and prints the cast line.
  await page.getByTestId("exit-thank-input").fill(run.fixtures.give!.giveAddress!);
  await page.getByTestId("exit-thank-open").click();
  await expect(page.getByTestId("exit-thank-core")).toContainText("accepted");
  expect(await codeText(page, "exit-thank-cast")).toMatch(/--gas-limit [0-9]+$/);
  // No request but to the RPC address in the first field.
  expect(elsewhere).toEqual([]);
});

test("the refund's cast line, run in a shell, refunds a second expired hand", async ({ page }) => {
  const second = seed<Run>(standSlot(), ["expired"]).fixtures.expired!;
  await openExit(page, false);
  await readHandOnPage(page, second.handId);
  await expect(page.getByTestId("exit-hand-state")).toHaveAttribute("data-value", "expired");
  const line = await codeText(page, "exit-refund-cast");
  const words = line.split(" ");
  expect(words[0]).toBe("cast");
  const cast = join(process.env.FOUNDRY_BIN || join(homedir(), ".foundry/bin"), "cast");
  // As shown, plus how cast signs (a stranger: anyone may refund).
  execFileSync(cast, [...words.slice(1), "--private-key", STRANGER.privateKey], { encoding: "utf8" });

  const row = await hands(chain, stand.core, BigInt(second.handId));
  expect(row.closedAt).toBeGreaterThan(0);
  expect((await thanks(chain, stand.core, BigInt(second.handId))).giveHash).toBe(zeroHash);
  await page.getByTestId("exit-hand-read").click();
  await expect(page.getByTestId("exit-hand-state")).toHaveAttribute("data-value", "refunded");
});

test("refund with the wallet: the expired fixture goes back to its raiser", async ({ page }) => {
  const expired = run.fixtures.expired!;
  await openExit(page, true);
  await readHandOnPage(page, expired.handId);
  await page.getByTestId("exit-refund-send").click();
  await expect(page.getByTestId("exit-refund-done")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("exit-hand-state")).toHaveAttribute("data-value", "refunded");
  const row = await hands(chain, stand.core, BigInt(expired.handId));
  expect(row.closedAt).toBeGreaterThan(0);
  expect((await thanks(chain, stand.core, BigInt(expired.handId))).giveHash).toBe(zeroHash);
});

/** The payee of the waiting money, its wallet in, with its pending sum read on the page. */
async function openWaiting(page: Page): Promise<{ token: Address; payee: Address; amount: bigint }> {
  const { token, payee } = (run.fixtures.blocked as Fixture & { pending: { token: Address; payee: Address } }).pending;
  const amount = await pending(chain, stand.core, token, payee);
  expect(amount > 0n).toBe(true);
  await openExit(page, true, payee);
  await page.getByTestId("exit-wait-token").fill(token);
  await page.getByTestId("exit-wait-payee").fill(payee);
  await page.getByTestId("exit-wait-read").click();
  await expect(page.getByTestId("exit-wait-amount")).toHaveAttribute("data-value", String(amount));
  return { token, payee, amount };
}

test("only an empty destination is the payee: a wrong one, aHand's contracts and the token say so, and nothing can be sent", async ({ page }) => {
  const { token, payee } = await openWaiting(page);
  const to = page.getByTestId("exit-wait-to");
  await expect(page.getByTestId("exit-withdraw-field-to")).toHaveText(`"${payee}"`);
  await expect(page.getByTestId("exit-withdraw-send")).toBeEnabled();

  const tip = (JSON.parse(readFileSync((stand as StandInfo & { deploymentFile: string }).deploymentFile, "utf8")) as { tip: Address }).tip;
  const slip = `0x${payee.slice(2).replace(/[a-fA-F]/, (letter) => (letter === letter.toLowerCase() ? letter.toUpperCase() : letter.toLowerCase()))}`;
  for (const [value, problem] of [
    [payee.slice(0, 41), "bad"],
    ["the same place", "bad"],
    [slip, "bad"],
    [`0x${"0".repeat(40)}`, "zero"],
    [stand.core, "core"],
    [stand.core.toLowerCase(), "core"],
    [tip, "tip"],
    [token, "token"],
  ] as const) {
    await to.fill(value);
    await expect(page.getByTestId("exit-wait-to-error")).toHaveAttribute("data-value", problem);
    // No way to send is left: not the button, not the cast line, not the explorer's fields.
    for (const gone of ["exit-withdraw-send", "exit-withdraw-cast", "exit-withdraw-field-to", "exit-withdraw-calldata"]) await expect(page.getByTestId(gone)).toHaveCount(0);
  }
  await to.fill("  ");
  await expect(page.getByTestId("exit-wait-to-error")).toHaveCount(0);
  await expect(page.getByTestId("exit-withdraw-field-to")).toHaveText(`"${payee}"`);
});

test("what was read is gone as soon as a field it was read from changes, also while it is being read", async ({ page }) => {
  const { payee } = await openWaiting(page);
  await readHandOnPage(page, run.fixtures.give!.handId);
  await page.getByTestId("exit-thank-input").fill(run.fixtures.give!.giveAddress!);
  await page.getByTestId("exit-thank-open").click();
  await expect(page.getByTestId("exit-thank-core")).toContainText("accepted");

  /** Types into a field, sees the action go, and puts the field back: the same read stands again. */
  const gone = async (field: string, action: string) => {
    await expect(page.getByTestId(action)).toHaveCount(1);
    const before = await page.getByTestId(field).inputValue();
    await page.getByTestId(field).press("End");
    await page.getByTestId(field).pressSequentially("1");
    await expect(page.getByTestId(action)).toHaveCount(0);
    await expect(page.getByTestId(field)).toBeFocused();
    await page.getByTestId(field).fill(before);
  };
  await gone("exit-hand-number", "exit-refund-send");
  await gone("exit-wait-token", "exit-withdraw-send");
  await gone("exit-wait-payee", "exit-withdraw-send");
  await gone("exit-thank-input", "exit-thank-send");
  await gone("exit-forwarder", "exit-thank-send");
  for (const action of ["exit-refund-send", "exit-withdraw-send", "exit-thank-send"]) {
    await gone("exit-core", action);
    await gone("exit-rpc", action);
  }

  // A read still on its way when the field changes is not shown under the new words.
  let held: (() => void) | undefined;
  await page.route(stand.rpc, async (route) => {
    if (held === undefined) await new Promise<void>((resolve) => (held = resolve));
    await route.continue();
  });
  await page.getByTestId("exit-wait-read").click();
  await expect.poll(() => held !== undefined).toBe(true);
  await page.getByTestId("exit-wait-payee").fill(STRANGER.address === payee ? RAISER.address : STRANGER.address);
  const answered = page.waitForResponse(stand.rpc);
  held!();
  await answered;
  await page.waitForTimeout(500);
  await expect(page.getByTestId("exit-wait-amount")).toHaveCount(0);
  await expect(page.getByTestId("exit-withdraw-send")).toHaveCount(0);
});

test("a destination typed after the sum was read is the one the money goes to, and a field changed unseen sends nothing", async ({ page }) => {
  const { token, payee, amount } = await openWaiting(page);
  const [first, second] = [account(2).address, account(3).address];
  const before = { first: await balanceOf(chain, token, first), second: await balanceOf(chain, token, second) };
  const to = page.getByTestId("exit-wait-to");
  await to.fill(first);
  await expect(page.getByTestId("exit-withdraw-field-to")).toHaveText(`"${first}"`);

  // Changed with no event for the page to hear: the press finds it, sends nothing and draws the call anew.
  await to.evaluate((input: HTMLInputElement, value) => void (input.value = value), second);
  await page.getByTestId("exit-withdraw-send").click();
  await expect(page.getByTestId("exit-withdraw-error")).toHaveText("What stands in the fields changed. Nothing was sent. Look at it again, then press.");
  await expect(page.getByTestId("exit-withdraw-field-to")).toHaveText(`"${second}"`);
  expect(await pending(chain, stand.core, token, payee)).toBe(amount);

  await to.fill(first);
  await to.fill(second);
  expect(await codeText(page, "exit-withdraw-cast")).toContain(second.slice(2).toLowerCase());
  await page.getByTestId("exit-withdraw-send").click();
  await expect(page.getByTestId("exit-withdraw-done")).toBeVisible({ timeout: 30_000 });
  expect(await pending(chain, stand.core, token, payee)).toBe(0n);
  expect(await balanceOf(chain, token, first)).toBe(before.first);
  expect(await balanceOf(chain, token, second)).toBe(before.second + amount);
  // Another waiting sum for the next test.
  run.fixtures.blocked = seed<Run>(standSlot(), ["blocked"]).fixtures.blocked!;
});

test("a destination typed while the wallet's window is open: the result names the one the money went to", async ({ page }) => {
  const { token, payee, amount } = await openWaiting(page);
  const [first, second] = [account(2).address, account(3).address];
  const before = { first: await balanceOf(chain, token, first), second: await balanceOf(chain, token, second) };
  // The wallet's window stays open until the test answers it.
  await page.evaluate(() => {
    const wallet = (window as unknown as { ethereum: { request(args: { method: string }): Promise<unknown> } }).ethereum;
    const ask = wallet.request.bind(wallet);
    wallet.request = async (args) => {
      if (args.method === "eth_sendTransaction") await new Promise<void>((resolve) => Object.assign(window, { answerWallet: resolve }));
      return ask(args);
    };
  });
  const to = page.getByTestId("exit-wait-to");
  await to.fill(first);
  await page.getByTestId("exit-withdraw-send").click();
  await page.waitForFunction(() => "answerWallet" in window);
  await to.fill(second);
  await page.evaluate(() => (window as unknown as { answerWallet(): void }).answerWallet());

  const line = page.getByTestId("exit-withdraw-tx");
  await expect(page.getByTestId("exit-withdraw-done")).toBeVisible({ timeout: 30_000 });
  await expect(line).toContainText(`to ${first}`);
  await expect(line).not.toContainText(second);
  expect(await balanceOf(chain, token, first)).toBe(before.first + amount);
  expect(await balanceOf(chain, token, second)).toBe(before.second);
  expect(await pending(chain, stand.core, token, payee)).toBe(0n);
  // Another waiting sum for the next test.
  run.fixtures.blocked = seed<Run>(standSlot(), ["blocked"]).fixtures.blocked!;
});

test("a read begun with one network's address is not answered by another's, though the address is put back", async ({ page }) => {
  const { token, payee, amount } = await openWaiting(page);
  // Two more addresses of the stand's chain. The first is slow to say which chain it is, once; by the second, 7 waits.
  const [slow, other] = ["http://slow.test/", "http://other.test/"];
  const held: { chain: (() => void)[]; pending: (() => void)[] } = { chain: [], pending: [] };
  const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json" };
  const asksPending = encodeFunctionData({ abi: parseAbi(["function pending(address,address) view returns (uint256)"]), functionName: "pending", args: [token, payee] });
  for (const url of [slow, other]) {
    await page.route(`${url}**`, async (route) => {
      if (route.request().method() !== "POST") return route.fulfill({ status: 204, headers });
      const asked = route.request().postDataJSON() as { id: number; method: string; params?: unknown[] };
      if (url === slow && asked.method === "eth_chainId" && held.chain.length === 0) await new Promise<void>((resolve) => held.chain.push(resolve));
      let result = await rpcCall(stand.rpc, asked.method, asked.params);
      if (url === other && JSON.stringify(asked).includes(asksPending)) {
        await new Promise<void>((resolve) => held.pending.push(resolve));
        result = `0x${"7".padStart(64, "0")}`;
      }
      await route.fulfill({ headers, body: JSON.stringify({ jsonrpc: "2.0", id: asked.id, result }) });
    });
  }
  const rpcField = page.getByTestId("exit-rpc");
  await page.getByTestId("exit-hand-number").fill(run.fixtures.give!.handId);
  await rpcField.fill(slow);
  await page.getByTestId("exit-wait-read").click();
  await expect.poll(() => held.chain.length).toBe(1);
  await rpcField.fill(other);
  await page.getByTestId("exit-hand-read").click();
  await expect(page.getByTestId("exit-hand-field")).toHaveCount(10);
  // The first address answers while the second stands in the field, which is then put back.
  held.chain[0]!();
  await page.waitForTimeout(1_000);
  await rpcField.fill(slow);
  for (const go of held.pending) go();
  await page.waitForTimeout(500);
  await page.getByTestId("exit-hand-read").click();
  await expect(page.getByTestId("exit-hand-field")).toHaveCount(10);
  await expect(page.getByTestId("exit-wait-amount")).toHaveCount(0);
  await expect(page.getByTestId("exit-withdraw-send")).toHaveCount(0);

  await page.getByTestId("exit-wait-read").click();
  await expect(page.getByTestId("exit-wait-amount")).toHaveAttribute("data-value", String(amount));
});

test("withdraw: the blocked payee's pending amount is delivered once the token unblocks it", async ({ page }) => {
  const blocked = run.fixtures.blocked as Fixture & { pending: { token: Address; payee: Address; amount: string }; unblock: { to: Address; data: Hex } };
  const { token, payee, amount } = blocked.pending;
  // Waiting money is counted per token and payee, not per hand: earlier runs on this chain may
  // have left more for the same payee. The whole of it moves at once.
  const before = await pending(chain, stand.core, token, payee);
  expect(before >= BigInt(amount)).toBe(true);
  // The token lets the payee receive again (sent by anyone, as the seed blocked it).
  const hash = (await rpcCall(stand.rpc, "eth_sendTransaction", [{ from: run.accounts.anyone, to: blocked.unblock.to, data: blocked.unblock.data }])) as Hex;
  await chain.client.waitForTransactionReceipt({ hash });

  await openExit(page, true);
  await page.getByTestId("exit-wait-token").fill(token);
  await page.getByTestId("exit-wait-payee").fill(payee);
  await page.getByTestId("exit-wait-read").click();
  await expect(page.getByTestId("exit-wait-amount")).toHaveAttribute("data-value", String(before));
  await page.getByTestId("exit-withdraw-send").click();
  await expect(page.getByTestId("exit-withdraw-done")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("exit-wait-amount")).toHaveAttribute("data-value", "0");
  expect(await pending(chain, stand.core, token, payee)).toBe(0n);
});

test("thank from the give fixture: Core is asked, then the raiser thanks", async ({ page }) => {
  const give = run.fixtures.give!;
  await openExit(page, true);
  await page.getByTestId("exit-thank-input").fill(give.giveAddress!);
  await page.getByTestId("exit-thank-open").click();
  await expect(page.getByTestId("exit-thank-core")).toContainText("accepted");
  await expect(page.getByTestId("exit-thank-share")).toHaveCount(2);
  await expect(page.getByTestId("exit-setup-send")).toHaveCount(0);
  await page.getByTestId("exit-thank-send").click();
  await expect(page.getByTestId("exit-thank-done")).toBeVisible({ timeout: 30_000 });
  const row = await hands(chain, stand.core, BigInt(give.handId));
  expect(row.closedAt).toBeGreaterThan(0);
  expect((await thanks(chain, stand.core, BigInt(give.handId))).giveHash).toBe(give.giveHash);
});

test("thank an account not set up yet in two presses: setup through the forwarder, then thank", async ({ page }) => {
  const undeployed = run.fixtures.undeployed as Fixture & { account: Address };
  expect(await code(chain, undeployed.account)).toBe("0x");
  await openExit(page, true);
  await expect(page.getByTestId("exit-forwarder")).toHaveValue(stand.forwarder!);
  await page.getByTestId("exit-thank-input").fill(undeployed.giveAddress!);
  await page.getByTestId("exit-thank-open").click();
  await expect(page.getByTestId("exit-thank-core")).toContainText("through the forwarder");
  await expect(page.getByTestId("exit-thank-send")).toBeDisabled();
  expect(await codeText(page, "exit-setup-cast")).toContain(`cast send ${stand.forwarder}`);

  await page.getByTestId("exit-setup-send").click(); // press 1
  await expect(page.getByTestId("exit-setup-done")).toBeVisible({ timeout: 30_000 });
  expect(await code(chain, undeployed.account)).not.toBe("0x");
  await expect(page.getByTestId("exit-thank-core")).not.toContainText("through the forwarder");

  await page.getByTestId("exit-thank-send").click(); // press 2
  await expect(page.getByTestId("exit-thank-done")).toBeVisible({ timeout: 30_000 });
  const row = await hands(chain, stand.core, BigInt(undeployed.handId));
  expect(row.closedAt).toBeGreaterThan(0);
  expect((await thanks(chain, stand.core, BigInt(undeployed.handId))).giveHash).not.toBe(zeroHash);
});

test("/without-us is one action in the calm view, the app to keep, and under the lens its link to /exit.html answers 200", async ({ page, request }) => {
  await page.goto("/without-us");
  // The footer comes up into the window with the screen: a press made before that misses it.
  await expect(page.locator('[data-screen="without-us"]')).toBeVisible();
  await page.getByTestId("shell-lang").click();
  await page.getByTestId("shell-lang-en").click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Do it without us");
  // Calm: the app itself and one line. No command, no address, no second file.
  const get = page.getByTestId("without-us-get");
  await expect(get).toHaveText("Download the app");
  await expect(page.locator('[data-screen="without-us"]')).toContainText("Keep the file. If this site is ever gone, it still thanks, sends back and takes out.");
  for (const hidden of ["without-us-exit", "without-us-command", "without-us-explorer", "without-us-core", "without-us-copy", "without-us-email"]) await expect(page.getByTestId(hidden)).toHaveCount(0);
  expect(await get.getAttribute("href")).toBe("/ahand.html");
  const file = await request.get("/ahand.html");
  expect(file.status()).toBe(200);
  expect(file.headers()["content-type"]).toContain("text/html");

  await lensOn(page);
  await expect(page.getByTestId("without-us-copy")).toHaveAttribute("data-hash", /^[0-9a-f]{64}$/);
  await expect(page.getByTestId("without-us-exit")).toBeVisible();
  await expect(page.getByTestId("without-us-command")).toContainText("contracts/exit/ahand.sh");
  await expect(page.getByTestId("without-us-explorer")).toContainText("refund");
  await expect(page.getByTestId("without-us-core")).toContainText(stand.core);
  const href = await page.getByTestId("without-us-download").getAttribute("href");
  expect(href).toBe("/exit.html");
  const answer = await request.get(href!);
  expect(answer.status()).toBe(200);
  expect(await answer.text()).toContain('id="exit"');

  await page.getByTestId("shell-lang").click();
  await page.getByTestId("shell-lang-ru").click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Сделать без нас");
  await expect(get).toHaveText("Скачать приложение");
  await expect(page.getByTestId("without-us-exit")).toContainText("exit.html");
});

test("a device that logs in by email is told the copy cannot open that account", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("ahand-privy", "1"));
  await page.goto("/without-us");
  await expect(page.getByTestId("without-us-email")).toContainText("The copy can't open that account");
});
