/**
 * One person on two devices of their own: a device is a browser context, and the two share nothing
 * but the account. What the first keeps of a raised Hand reaches the second sealed, through the
 * stand's relay (apps/web/src/store/copies.ts, helped.ts). With sync off on a device nothing of
 * its own leaves it.
 */
import { newBlobSigner, sealBlob, storeBlobs } from "@ahand/deliver";
import { copySecretsOf, keysText, masterOfText, movedKeysOf } from "@ahand/sdk";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { privateKeyToAccount } from "viem/accounts";
import { pickDevAccount } from "../lib/accounts";
import { allowClipboard } from "../lib/clipboard";
import { deviceAll } from "../lib/feat-my/store";
import { HOLD_PRESS_MS } from "../lib/ways";
import { holdDown, logIn, newcomer, phoneOf } from "../lib/people";
import { rpc } from "../lib/rpc";
import { readStand } from "../lib/stand";
import { compose, copied, craft, dumpDb, swipe } from "../lib/feat-raise/raise";

test.describe.configure({ timeout: 75_000 });

async function device(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await allowClipboard(context);
  return context.newPage();
}

async function raised(page: Page, who: number, title: string): Promise<{ handId: string; address: string }> {
  await page.goto("/raise");
  await compose(page, { title, details: "The details stay in the link.", reward: "5", mode: "hidden" });
  await swipe(page, who);
  const up = page.getByTestId("raise-up");
  await expect(up).toBeVisible({ timeout: 40_000 });
  return { handId: (await up.getAttribute("data-hand-id"))!, address: await copied(page) };
}

test("a hidden hand raised on one device opens on another with its words and its link, and a stranger's list has nothing of it", async ({ browser }) => {
  const title = `Two devices ${Date.now() % 1_000_000}`;
  const a = await device(browser);
  const { handId, address } = await raised(a, 1, title);
  await expect.poll(async () => (await deviceAll(a, "copies")).length, { timeout: 20_000 }).toBeGreaterThan(0);
  const kept = JSON.stringify(await deviceAll(a, "copies"));
  expect(kept).not.toContain(title);

  const b = await device(browser);
  await b.goto("/my/raised");
  await pickDevAccount(b, 1);
  const row = b.getByTestId("my-item").filter({ hasText: title });
  await expect(row).toHaveCount(1, { timeout: 30_000 });
  await row.getByRole("link").first().click();
  await expect(b.getByTestId("hand-card")).toContainText(title, { timeout: 20_000 });
  await b.getByTestId("my-show-link").click();
  const link = b.getByTestId("my-link-row");
  await expect(link).toHaveAttribute("data-words", "attached", { timeout: 20_000 });
  const again = craft<{ handId: string; description: { status: string; title: string } }>("open", (await link.getAttribute("data-value"))!);
  expect(again).toMatchObject({ handId, description: { status: "attached", title } });
  expect(craft<{ handId: string }>("open", address).handId).toBe(handId);

  const c = await device(browser);
  await c.goto("/my/raised");
  await pickDevAccount(c, 2);
  await c.waitForTimeout(4000);
  await expect(c.getByTestId("my-item").filter({ hasText: title })).toHaveCount(0);
  for (const page of [a, b, c]) await page.context().close();
});

/** Opens a page of the account's, logging in where the load left nobody in. */
async function into(page: Page, path: string, who: number): Promise<void> {
  await page.goto(path);
  await page.getByTestId("shell-person-open").or(page.getByTestId("shell-log-in")).first().waitFor({ timeout: 30_000 });
  if (!(await page.getByTestId("shell-person-open").isVisible())) await pickDevAccount(page, who);
}

/** A page of the app's reached with the opened link still in the tab. */
async function onward(page: Page, address: string, path: string): Promise<void> {
  await page.goto(address);
  await expect(page.getByTestId("hand-card")).toHaveAttribute("data-state", "open", { timeout: 20_000 });
  await page.evaluate((to) => {
    window.history.pushState(null, "", to);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, path);
}

test("what a person answered and passed on stands on their other device, the conversation goes on from there, and nothing of it is left there once the account is out", async ({ browser }) => {
  const at = Date.now() % 1_000_000;
  const words = `I mend cameras, since ${at}`;
  const r = await device(browser);
  const { handId, address } = await raised(r, 2, `Who mends cameras ${at}`);

  const b = await device(browser);
  await onward(b, address, "/give");
  await b.getByTestId("give-words").fill(words);
  await b.getByTestId("give-gist").fill("Bring it on Monday.");
  await b.getByRole("radio", { name: "Me", exact: true }).click();
  await pickDevAccount(b, 4);
  await b.getByTestId("give-swipe").click({ delay: HOLD_PRESS_MS });
  await expect(b.getByTestId("give-delivered")).toHaveAttribute("data-value", /^[1-9]/, { timeout: 30_000 });
  // It goes to the other devices as soon as it got through, with nothing more done here.
  const kept = async () => (await deviceAll<{ ids?: string[] }>(b, "copies")).flatMap((one) => one.ids ?? []).map((id) => id.split(":")[0]).sort();
  await expect.poll(kept, { timeout: 20_000 }).toEqual(["given"]);
  await onward(b, address, "/shake");
  await expect(b.getByTestId("shake-swipe")).toBeVisible({ timeout: 20_000 });
  if (!(await b.getByTestId("shell-person-open").isVisible())) await pickDevAccount(b, 4);
  // A hidden Hand is passed on by nobody, and still it is in the list of the account that did it.
  await b.getByTestId("shake-swipe").click();
  await expect(b.getByTestId("shake-read-back")).toHaveAttribute("data-payee", "", { timeout: 20_000 });
  // Both are on their way from the screens they were done on.
  await expect.poll(kept, { timeout: 20_000 }).toEqual(["given", "shaken"]);

  const a = await device(browser);
  // The relay is slow: until it has answered the list says that something is on its way, never that there is nothing.
  let slow = 4000;
  await a.routeWebSocket(/:\d+\/?$/, (ws) => {
    const relay = ws.connectToServer();
    relay.onMessage((message) => void setTimeout(() => ws.send(message), slow));
  });
  await into(a, "/my/given", 4);
  await expect(a.locator(".ah-loading")).toHaveCount(1, { timeout: 20_000 });
  await expect(a.getByText("Loading", { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(a.getByText("No answers sent yet.")).toHaveCount(0);
  if (process.env.SHOTS) await a.screenshot({ path: `${process.env.SHOTS}/loading.png` });
  await expect(a.getByTestId("my-given-item").filter({ hasText: words })).toHaveCount(1, { timeout: 40_000 });
  await expect(a.locator(".ah-loading")).toHaveCount(0, { timeout: 20_000 });
  slow = 0;
  await into(a, "/my/shaken", 4);
  await expect(a.getByTestId("my-shaken-item").filter({ hasText: `Hand ${handId}` })).toHaveCount(1, { timeout: 30_000 });
  await into(a, "/my/given", 4);
  const item = a.getByTestId("my-given-item").filter({ hasText: words });
  await expect(item).toHaveCount(1, { timeout: 30_000 });
  await item.locator("a").first().click();
  await a.getByTestId("give-reply-input").fill("Is Monday good?");
  await a.getByTestId("give-reply-send").click();
  await into(r, `/my/raised/${handId}`, 2);
  await expect(r.getByTestId("my-thread")).toContainText("Is Monday good?", { timeout: 30_000 });
  // The Hand's own page says it was answered, though the answer came from the other device.
  await a.getByTestId("my-given-page").getByText("Open the hand").click();
  await expect(a.getByTestId("hand-answered")).toContainText(words, { timeout: 20_000 });

  await a.getByTestId("shell-person-open").click();
  await a.getByTestId("shell-person-log-out").click();
  await a.waitForTimeout(1200);
  const left = await dumpDb(a);
  expect(left).not.toContain(words);
  expect(left).not.toContain("Is Monday good?");
  expect(await deviceAll(a, "shaken")).toEqual([]);
  for (const page of [r, a, b]) await page.context().close();
});

test("sync turned off on a device: a hand raised there stays there, and turned on again it goes to the others", async ({ browser }) => {
  const title = `Kept here ${Date.now() % 1_000_000}`;
  const a = await device(browser);
  await into(a, "/my/raised", 3);
  await a.getByTestId("shell-person-open").click();
  await a.getByTestId("shell-person-settings").click();
  const sync = a.getByTestId("shell-person-sync");
  await expect(sync).toHaveAttribute("aria-checked", "true");
  await sync.click();
  await expect(sync).toHaveAttribute("aria-checked", "false");
  const before = (await deviceAll(a, "copies")).length;
  const { handId } = await raised(a, 3, title);
  await into(a, "/my/raised", 3);
  await expect(a.getByTestId("my-item").filter({ hasText: title })).toHaveCount(1, { timeout: 30_000 });
  await a.waitForTimeout(3000);
  expect((await deviceAll(a, "copies")).length).toBe(before);

  const b = await device(browser);
  await into(b, "/my/raised", 3);
  await expect(b.getByTestId("my-item").filter({ hasText: `Hand ${handId}` })).toHaveCount(1, { timeout: 30_000 });
  await b.waitForTimeout(3000);
  await expect(b.getByTestId("my-item").filter({ hasText: title })).toHaveCount(0);

  await a.getByTestId("shell-person-open").click();
  await a.getByTestId("shell-person-settings").click();
  await expect(sync).toHaveAttribute("aria-checked", "false");
  await sync.click();
  await expect(sync).toHaveAttribute("aria-checked", "true");
  await expect.poll(async () => (await deviceAll(a, "copies")).length, { timeout: 20_000 }).toBeGreaterThan(before);
  await into(b, "/my/raised", 3);
  await expect(b.getByTestId("my-item").filter({ hasText: title })).toHaveCount(1, { timeout: 30_000 });
  for (const page of [a, b]) await page.context().close();
});

/** Answers with nobody logged in: a throwaway account of the page signs. */
async function answeredAlone(page: Page, address: string, words: string, payee: string, details = ""): Promise<void> {
  await onward(page, address, "/give");
  await page.getByTestId("give-words").fill(words);
  if (details) await page.getByTestId("give-gist").fill(details);
  await page.getByRole("radio", { name: "Someone else" }).click();
  await page.getByLabel("The address", { exact: true }).fill(payee);
  await expect(page.getByTestId("give-payee-choice")).toHaveAttribute("data-value", payee);
  await page.getByTestId("give-swipe").click({ delay: HOLD_PRESS_MS });
  await expect(page.getByTestId("give-delivered")).toHaveAttribute("data-value", /^[1-9]/, { timeout: 30_000 });
}

test("with no account a link carries the answers that are here now to another device, where they are marked and can be let go of", async ({ browser }) => {
  const at = Date.now() % 1_000_000;
  const words = `I know a tailor, since ${at}`;
  const r = await device(browser);
  const { address } = await raised(r, 2, `Who knows a tailor ${at}`);
  const a = await device(browser);
  await answeredAlone(a, address, words, "0x90F79bf6EB2c4f870365E785982E1f101E93b906");
  await a.goto("/my/given");
  await a.getByTestId("my-other-make").click();
  const link = a.getByTestId("my-other-link");
  await expect(link).toBeVisible({ timeout: 20_000 });
  if (process.env.SHOTS) await a.screenshot({ path: `${process.env.SHOTS}/link.png`, fullPage: true });
  const carried = (await link.getAttribute("data-value"))!;

  const b = await device(browser);
  await b.goto(carried);
  await expect(b.getByTestId("my-given-item")).toHaveCount(0);
  await b.getByTestId("my-other-take").click();
  const row = b.getByTestId("my-given-item").filter({ hasText: words });
  await expect(row).toContainText("by link", { timeout: 20_000 });
  await row.locator("a").first().click();
  await expect(b.getByTestId("my-other-brought")).toBeVisible();
  await expect(b.getByTestId("my-given-thread")).toContainText(words);
  if (process.env.SHOTS) await b.screenshot({ path: `${process.env.SHOTS}/brought.png`, fullPage: true });
  await b.getByTestId("my-other-drop").click();
  await expect(b.getByTestId("my-given-list")).toBeVisible();
  await expect(row).toHaveCount(0);
  expect(await dumpDb(b)).not.toContain(words);

  await a.getByTestId("my-other-stop").click();
  await expect(a.getByTestId("my-other-stopped")).toHaveAttribute("data-value", "stopped", { timeout: 20_000 });
  const c = await device(browser);
  await c.goto(carried);
  await c.getByTestId("my-other-take").click();
  await expect(c.getByText("This link has nothing to bring.")).toBeVisible({ timeout: 20_000 });
  for (const page of [r, a, b, c]) await page.context().close();
});

test("an answer a link brought is let go of while its details wait for a reply: the reply that comes later writes nothing of it back", async ({ browser }) => {
  const at = Date.now() % 1_000_000;
  const words = `I know a glazier, since ${at}`;
  const details = `Ring twice, ${at}.`;
  const r = await device(browser);
  const { handId, address } = await raised(r, 2, `Who knows a glazier ${at}`);
  const a = await device(browser);
  await answeredAlone(a, address, words, "0x90F79bf6EB2c4f870365E785982E1f101E93b906", details);
  await a.goto("/my/given");
  await a.getByTestId("my-other-make").click();
  const carried = (await a.getByTestId("my-other-link").getAttribute("data-value", { timeout: 20_000 }))!;
  await a.close();

  const b = await device(browser);
  await b.goto(carried);
  await b.getByTestId("my-other-take").click();
  const row = b.getByTestId("my-given-item").filter({ hasText: words });
  await expect(row).toHaveCount(1, { timeout: 20_000 });
  // Opened anew, the site waits for the reply on every page (screens/give/release.ts).
  await b.goto("/my/given");
  await row.locator("a").first().click();
  await expect(b.getByTestId("my-given-page")).toContainText(details, { timeout: 20_000 });
  await b.getByTestId("my-other-drop").click();
  // The list is drawn once the answer was let go of: on the answer's own page no row stands to be gone.
  await expect(b.getByTestId("my-given-page")).toHaveCount(0);
  await expect(row).toHaveCount(0);
  expect(await dumpDb(b)).not.toContain(details);

  await into(r, `/my/raised/${handId}`, 2);
  await r.getByTestId("my-reply-input").fill("Which floor?", { timeout: 30_000 });
  await r.getByTestId("my-reply-send").click();
  await expect(r.getByTestId("my-thread").locator('[data-from="you"]')).toHaveAttribute("data-state", /sent|seen/, { timeout: 20_000 });
  await b.waitForTimeout(5_000);
  const left = await dumpDb(b);
  for (const one of [words, details, "Which floor?"]) expect(left).not.toContain(one);
  for (const page of [r, a, b]) await page.context().close();
});

test("a second answer written with the first one's chat key stops the raiser before the money: the address stands to be compared, and only a press brings the button", async ({ browser }) => {
  const r = await device(browser);
  const { handId, address } = await raised(r, 2, `Who mends a violin ${Date.now() % 1_000_000}`);
  const own = craft<{ address: string; giveHash: string }>("give", address, "--giver", "4");
  const first = craft<{ acks: number; chatSecret: string }>("deliver-send", own.address, "--text", "I do, in Tbilisi");
  await into(r, `/my/raised/${handId}`, 2);
  const card = (hash: string) => r.locator(`[data-testid="my-answer"][data-value="${hash}"]`);
  await expect(card(own.giveHash).getByTestId("my-answer-thank")).toBeVisible({ timeout: 30_000 });
  await expect(r.getByTestId("my-answer-twin")).toHaveCount(0);

  const taken = craft<{ address: string; giveHash: string; payee: string }>("give", address, "--giver", "5");
  expect(craft<{ acks: number }>("deliver-send", taken.address, "--text", "Pay me here instead", "--from", first.chatSecret).acks).toBe(1);
  await into(r, `/my/raised/${handId}`, 2);
  await expect(r.getByTestId("my-answer")).toHaveCount(2, { timeout: 30_000 });
  for (const hash of [own.giveHash, taken.giveHash]) {
    if ((await card(hash).getAttribute("data-shut")) !== null) await card(hash).getByTestId("my-answer-row").click();
    await expect(card(hash).getByTestId("my-answer-twin")).toHaveAttribute("data-value", /^0x[0-9a-fA-F]{40}$/);
    await expect(card(hash).getByTestId("my-answer-thank")).toHaveCount(0);
  }
  if (process.env.SHOTS) await r.screenshot({ path: `${process.env.SHOTS}/twin.png`, fullPage: true });
  await card(taken.giveHash).getByTestId("my-answer-twin-ok").click();
  await expect(card(taken.giveHash).getByTestId("my-answer-thank")).toBeVisible();
  await r.context().close();
});

test("a wallet is asked once on a new device, and an account that changed its keys goes on with them on both", async ({ browser }) => {
  test.setTimeout(150_000);
  const stand = readStand();
  const who = await newcomer(rpc(stand.rpc), stand, 20_000_000n);
  const at = Date.now() % 1_000_000;
  const raise = async (page: Page, title: string) => {
    await page.goto("/raise");
    await logIn(page);
    await compose(page, { title, details: "The details stay in the link.", reward: "5", mode: "hidden" });
    await holdDown(page, "raise-swipe");
    await expect(page.getByTestId("raise-up")).toBeVisible({ timeout: 45_000 });
  };
  // The device keeps an unlock, so only a new one asks for it.
  const open = async (page: Page, first = false) => {
    await page.goto("/my/raised");
    await logIn(page);
    if (first) await page.getByTestId("my-unlock").click({ timeout: 20_000 });
    await expect(page.getByTestId("my-unlock")).toHaveAttribute("data-value", "unlocked", { timeout: 20_000 });
  };
  const row = (page: Page, title: string) => page.getByTestId("my-item").filter({ hasText: title });

  const a = await phoneOf(browser, stand, who);
  await raise(a.page, `Before ${at}`);
  // The first Hand's keys are made from an answer that came twice.
  expect(a.wallet.asked("personal_sign")).toBe(2);
  const b = await phoneOf(browser, stand, who);
  await open(b.page, true);
  await expect(row(b.page, `Before ${at}`)).toHaveCount(1, { timeout: 30_000 });
  expect(b.wallet.asked("personal_sign")).toBe(1);
  expect(b.wallet.asked("eth_signTypedData_v4")).toBe(0);

  await open(a.page);
  await expect(row(a.page, `Before ${at}`)).toHaveCount(1, { timeout: 30_000 });
  expect(a.wallet.asked("personal_sign")).toBe(2);
  await a.page.getByTestId("shell-person-open").click();
  await a.page.getByTestId("shell-person-settings").click();
  await a.page.getByTestId("shell-person-keys").click();
  if (process.env.SHOTS) await a.page.getByTestId("shell-person-keys-change").scrollIntoViewIfNeeded().then(() => a.page.screenshot({ path: `${process.env.SHOTS}/keys-change.png` }));
  // Nothing was asked by opening it.
  expect(a.wallet.asked("personal_sign")).toBe(2);
  await a.page.getByTestId("shell-person-keys-change").click();
  await expect(a.page.getByTestId("shell-person-keys-said")).toHaveAttribute("data-value", "changed", { timeout: 40_000 });
  if (process.env.SHOTS) await a.page.screenshot({ path: `${process.env.SHOTS}/keys-changed.png` });
  expect(a.wallet.asked("personal_sign")).toBe(4);
  await raise(a.page, `After ${at}`);
  // What the change gave is kept too.
  expect(a.wallet.asked("personal_sign")).toBe(4);

  await open(b.page);
  await expect(row(b.page, `Before ${at}`)).toHaveCount(1, { timeout: 30_000 });
  await expect(b.page.getByTestId("my-copy-ask")).toBeVisible({ timeout: 30_000 });
  if (process.env.SHOTS) await b.page.screenshot({ path: `${process.env.SHOTS}/keys-elsewhere.png`, fullPage: true });
  await expect(row(b.page, `After ${at}`)).toHaveCount(0);
  // The words come with the confirmation, so nothing says that this device has none, or that they are here alone.
  await expect(b.page.getByTestId("my-item")).toHaveCount(2, { timeout: 30_000 });
  await expect(b.page.getByTestId("my-no-words")).toHaveCount(0);
  await expect(b.page.getByTestId("my-device-only")).toHaveCount(0);
  expect(b.wallet.asked("personal_sign")).toBe(1);
  await b.page.getByTestId("my-copy-ask").click();
  await expect(row(b.page, `After ${at}`)).toHaveCount(1, { timeout: 30_000 });
  await expect(b.page.getByTestId("my-copy-ask")).toHaveCount(0);
  expect(b.wallet.asked("personal_sign")).toBe(2);
  for (const one of [a, b]) await one.context.close();
});

test("an account whose keys somebody uses to hide their change is told so, raises nothing under them, and goes on with new ones", async ({ browser }) => {
  test.setTimeout(150_000);
  const stand = readStand();
  const who = await newcomer(rpc(stand.rpc), stand, 20_000_000n);
  const { page, wallet, context } = await phoneOf(browser, stand, who);
  const press = async (title: string) => {
    await page.goto("/raise");
    await logIn(page);
    await compose(page, { title, details: "The details stay in the link.", reward: "5", mode: "hidden" });
    await holdDown(page, "raise-swipe");
  };
  await press("Before the flood");
  await expect(page.getByTestId("raise-up")).toBeVisible({ timeout: 45_000 });
  const sent = wallet.asked("eth_sendTransaction");

  // Whoever has the account's keys fills the place where a change of them is looked for.
  const host = new URL(stand.site!).host;
  const signed = { chainId: stand.chainId, core: stand.core as `0x${string}`, raiser: who.address };
  const signature = await privateKeyToAccount(who.privateKey).signMessage({ message: keysText(host, signed, 1) });
  const secrets = await copySecretsOf(await masterOfText(signature, host, signed, 1));
  for (const secret of [secrets.raised, secrets.given]) {
    const place = await movedKeysOf(secret);
    const events = Array.from({ length: 120 }, (_, n) => sealBlob({ sign: newBlobSigner(), rcpt: place.rcpt, conversation: place.conversation }, `x${n}`));
    for (let n = 0; n < events.length; n += 8) expect((await storeBlobs([stand.relay!], events.slice(n, n + 8), { as: place.rcpt, need: 1 })).ok).toBe(true);
  }

  await page.goto("/my/raised");
  await logIn(page);
  await expect(page.getByTestId("shell-person-keys-change")).toBeVisible({ timeout: 40_000 });
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/keys-jammed.png`, fullPage: true });
  await press("Under a flood");
  await expect(page.getByTestId("raise-error")).toBeVisible({ timeout: 45_000 });
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/keys-jammed-raise.png` });
  expect(wallet.asked("eth_sendTransaction")).toBe(sent);

  await page.goto("/my/raised");
  await logIn(page);
  await page.getByTestId("shell-person-keys-change").click({ timeout: 40_000 });
  await expect(page.getByTestId("shell-person-keys-change")).toHaveCount(0, { timeout: 40_000 });
  await press("After the flood");
  await expect(page.getByTestId("raise-up")).toBeVisible({ timeout: 45_000 });
  await context.close();
});
