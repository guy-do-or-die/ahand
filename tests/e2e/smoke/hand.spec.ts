/**
 * The Hand view, the Shake, and sending a Hand back after its end, in a real browser against a
 * real local chain. Every Hand comes from this file's own seed run.
 *
 *   STAND_SLOT=2 bunx playwright test tests/e2e/smoke/hand.spec.ts
 *
 * What is asserted on the chain is read from the chain (lib/rpc.ts), not from the page.
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { makeShortRecords, shortAddressOf } from "@ahand/sdk";
import { erc20Abi, toFunctionSelector, type Address } from "viem";

import { account, pickDevAccount } from "../lib/accounts";
import { aggregateCount, craft, cutRpc, getLogsCount, logRequests, quietDevServer, type SeedRun } from "../lib/feat-hand/helpers";
import { hands, handsCount, rpc, type Rpc } from "../lib/rpc";
import { deviceAll } from "../lib/feat-my/store";
import { lensOn } from "../lib/lens";
import { readStand, seed, tokenOf } from "../lib/stand";
import { backTo, HOLD_PRESS_MS, linkIn, openInTab, way } from "../lib/ways";

test.describe.configure({ mode: "serial" });

let run: SeedRun;
let chain: Rpc;
const stand = readStand();

test.beforeAll(() => {
  run = seed<SeedRun>();
  chain = rpc(stand.rpc);
});

test.beforeEach(async ({ context }) => {
  await quietDevServer(context, stand.site!);
});

const fixture = (name: string) => {
  const found = run.fixtures[name];
  if (!found) throw new Error(`the seed made no ${name} fixture`);
  return found;
};

/** axe's findings at WCAG 2.2 AA for the page as it stands, as short lines. */
async function axe(page: Page): Promise<string[]> {
  const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"]).analyze();
  return result.violations.map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.target.join(" ")).join(", ")}`);
}

/** The text of the new address in the Shake screen's copy row (the row shows it whole): the short link once it is made. */
async function newAddress(page: Page): Promise<string> {
  const text = await linkIn(page.getByTestId("shake-copy").getByTestId("short-row"));
  expect(text).toContain("#");
  return text.trim();
}

/** The long address in the sheet the Shake screen's "Long link" row opens (closed again after): what the SDK outside the browser reads. */
async function newLongAddress(page: Page): Promise<string> {
  await way(page, "short-long");
  const text = await linkIn(page.getByTestId("short-long-row"));
  expect(text).toContain("#");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("short-long-row")).toHaveCount(0);
  return text.trim();
}

/** Opens an address in a fresh browser context, the way the next person would. */
async function openElsewhere(browser: Browser, address: string): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await quietDevServer(context, stand.site!);
  const page = await context.newPage();
  await page.goto(address);
  return page;
}

test("the fresh hand opens with no account, passes at 0%, and the next person sees one more hand; nothing goes but to the network and the site", async ({ page, browser }) => {
  const seen = logRequests(page.context());
  const unlisted = fixture("unlisted");
  await page.goto(unlisted.address);

  const card = page.getByTestId("hand-card");
  await expect(card).toBeVisible();
  await expect(card).toContainText(unlisted.title);
  await expect(card).toHaveAttribute("data-state", "open");
  await expect(page.getByTestId("hand-route")).toHaveAttribute("data-value", "1");
  // Nothing hangs between the card and the two actions: that the raiser decides is said where a giver commits, on /give.
  await expect(page.locator('[data-screen="hand"]')).not.toContainText("decides whether to thank");
  await expect(page.getByTestId("hand-tab-only")).toBeVisible();
  expect(page.url()).not.toContain("#");

  await page.getByTestId("hand-shake").click();
  await expect(page).toHaveURL(/\/shake$/);
  // Whom to send it to comes first, then the share.
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Send them your link");
  await expect(page.getByTestId("shake-margin-money")).toHaveAttribute("data-value", "0");
  // Nothing is made by coming here: the link is signed by the gesture's button, with its terms in sight.
  await expect(page.getByTestId("shake-copy")).toHaveCount(0);
  expect(await deviceAll(page, "shaken")).toEqual([]);
  await page.getByTestId("shake-swipe").click();
  const readBack = page.getByTestId("shake-read-back");
  await expect(readBack).toHaveAttribute("data-bps", "0");
  await expect(readBack).toHaveAttribute("data-payee", "");
  // The device keeps that it passed this Hand on: one record, which My hands lists.
  const kept = await deviceAll<{ handId: string; position: number }>(page, "shaken");
  expect(kept.map((record) => [record.handId, record.position])).toEqual([[String(unlisted.handId), 0]]); // the first place on the route after the raiser
  // The read-back is said in words; its "checked here" mark is the lens's.
  await expect(readBack).not.toContainText("checked here", { ignoreCase: true });
  // What is copied is the short link, with the card key before # for the card; the long one is a press away.
  const next = await newAddress(page);
  expect(next).toMatch(new RegExp(`^${stand.site}/[A-Za-z0-9_-]{16}#[A-Za-z0-9_-]{23}$`));
  await way(page, "short-long");
  const long = (await linkIn(page.getByTestId("short-long-row")));
  expect(long.startsWith(`${stand.site}/${unlisted.handId}?d=`)).toBe(true);

  // A preview robot asks for the short link's page (what stands before #): the view server reads the
  // open part from the relay and writes the Hand's card, its title included, and draws its image.
  const robot = { "user-agent": "TelegramBot (like TwitterBot)" };
  const robotPage = await page.request.get(next.slice(0, next.indexOf("#")), { headers: robot });
  const html = await robotPage.text();
  const meta = (name: string) => new RegExp(`<meta property="${name}" content="([^"]*)"`).exec(html)?.[1] ?? "";
  // Only when the stand serves through the view server (stand.json "server"), not static.ts.
  if ((stand as unknown as { server?: string }).server === "view") {
    expect(meta("og:title")).toContain(unlisted.title);
    expect(meta("og:image")).toMatch(/\/og\/[A-Za-z0-9_-]{16}\.png/);
    const image = await page.request.get(meta("og:image").replaceAll("&amp;", "&"), { headers: robot });
    expect(image.headers()["content-type"]).toBe("image/png");
  }

  const other = await openElsewhere(browser, next);
  await expect(other.getByTestId("hand-card")).toContainText(unlisted.title);
  await expect(other.getByTestId("hand-route")).toHaveAttribute("data-value", "2");
  await other.context().close();

  // The relays are the network too: the short link is stored on, and read from, the configured ones.
  const allowed = new Set([new URL(stand.site!).origin, new URL(stand.rpc).origin, ...(stand.relay ? [new URL(stand.relay.replace(/^ws/, "http")).origin] : [])]);
  const elsewhere = seen.filter((item) => !allowed.has(item.origin) && !item.url.startsWith("data:") && !item.url.startsWith("blob:"));
  expect(elsewhere).toEqual([]);
  expect(seen.some((item) => item.origin === new URL(stand.rpc).origin)).toBe(true);
});

for (const form of ["bare", "open"] as const) test(`a short link (${form}) no relay has is said as not found on the relays asked, never as expired, in both languages; the lens names the relays`, async ({ page }) => {
  // A short link whose record was never stored: what a reader sees when the relays lost it, or it ended.
  const link = shortAddressOf(stand.site!, makeShortRecords(form === "bare" ? "/h/#AAAA" : "/1#AAAA", form)).link;
  await page.goto(link);
  const error = page.getByTestId("hand-error");
  await expect(error).toHaveAttribute("data-value", "hand.short.lost", { timeout: 30_000 });
  await expect(error).toContainText("This link wasn't found on the relays we asked. Ask whoever sent it for the long link.");
  await expect(error).not.toContainText(/expired/i);
  // The relays may answer later: trying again stays.
  await expect(page.getByTestId("hand-retry")).toBeVisible();
  // The label and which relays were asked are the lens's.
  await expect(error).not.toContainText("ShortNotFound");
  await lensOn(page);
  await expect(error).toContainText("LINK · NOT FOUND");
  await expect(error).toContainText(`ShortNotFound · ${new URL(stand.relay!.replace(/^ws/, "http")).host}`);
  await page.getByTestId("shell-lang").click();
  await page.getByTestId("shell-lang-ru").click();
  await expect(page.locator("html")).toHaveAttribute("lang", "ru");
  await expect(error).toContainText("Этой ссылки не нашлось на реле, которые мы спросили. Попросите длинную ссылку у того, кто её прислал.");
  await expect(error).not.toContainText(/устарел/i);
});

test("on a hidden Hand a shaker who is logged in passes on at 0% naming nobody, as one who is not: 'No one' is the choice until asked otherwise", async ({ page }) => {
  const hidden = fixture("hidden");
  await page.goto(hidden.address);
  await expect(page.getByTestId("hand-card")).toContainText(hidden.title);
  await pickDevAccount(page, 3);
  await expect(page.getByTestId("shell-person-open")).toBeVisible({ timeout: 15_000 });
  await page.getByTestId("hand-shake").click();
  const payeeSection = page.locator("#shake-payee");
  await expect(payeeSection.getByRole("radio", { name: "No one" })).toBeChecked({ timeout: 15_000 });
  await expect(payeeSection.getByRole("radio", { name: "Me", exact: true })).not.toBeChecked();
  await page.getByTestId("shake-swipe").click();
  const readBack = page.getByTestId("shake-read-back");
  await expect(readBack).toHaveAttribute("data-bps", "0", { timeout: 20_000 });
  // The new link names no one: the account's address does not travel to strangers unless asked.
  await expect(readBack).toHaveAttribute("data-payee", "");
});

test("a shaker who is logged in passes an unlisted Hand on at 0% under 'Me', with a line that the address stays public; 'No one' is one press away", async ({ page }) => {
  const unlisted = fixture("unlisted");
  const payeeSection = page.locator("#shake-payee");
  const me = payeeSection.getByRole("radio", { name: "Me", exact: true });
  const nobody = payeeSection.getByRole("radio", { name: "No one" });
  await page.goto(unlisted.address);
  await expect(page.getByTestId("hand-card")).toContainText(unlisted.title);
  await page.getByTestId("hand-shake").click();
  // With no account in nobody is named, and nothing waits for one.
  await expect(nobody).toBeChecked({ timeout: 15_000 });
  // The account arrives: the choice nobody made goes to it.
  await pickDevAccount(page, 3);
  await expect(me).toBeChecked({ timeout: 15_000 });
  await expect(payeeSection).toContainText("If this route is thanked, you can record a 🤝. Your address is then public for good.");
  await expect(page.getByTestId("shake-payee-choice")).toHaveAttribute("data-value", account(3).address);
  await nobody.click();
  await expect(page.getByTestId("shake-payee-choice")).toHaveAttribute("data-none", "true");
  await me.click();
  await expect(me).toBeChecked();
  // With a share kept the same is said, after where the share lands.
  await page.locator('[data-testid="shake-margin-chip"][data-value="100"]').click();
  await expect(payeeSection).toContainText("Your share lands in your account. If this route is thanked, you can record a 🤝. Your address is then public for good.");
  await page.locator('[data-testid="shake-margin-chip"][data-value="0"]').click();
  await page.getByTestId("shake-swipe").click();
  const readBack = page.getByTestId("shake-read-back");
  await expect(readBack).toHaveAttribute("data-bps", "0", { timeout: 20_000 });
  await expect(readBack).toHaveAttribute("data-payee", account(3).address);
});

test("two hands opened in one tab: Back to the link made for the first one shows it under its own hand", async ({ page }) => {
  const first = fixture("unlisted");
  const other = fixture("public");
  await page.goto(first.address);
  await page.getByTestId("hand-shake").click();
  await page.getByTestId("shake-swipe").click();
  await expect(page.getByTestId("shake-read-back")).toBeVisible({ timeout: 20_000 });
  const made = await newLongAddress(page);
  await expect(page.locator('[data-screen="shake"]')).toContainText(first.title);

  await openInTab(page, other.address);
  await expect(page.getByTestId("hand-card")).toContainText(other.title);
  await backTo(page, "/shake");
  await expect(page.getByTestId("shake-read-back")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('[data-screen="shake"]')).toContainText(first.title);
  await expect(page.locator('[data-screen="shake"]')).not.toContainText(other.title);
  expect(await newLongAddress(page)).toBe(made);
});

test("a 10% share lands at a pasted address, read back from the new link; Core's own address is refused", async ({ page, browser }) => {
  const hidden = fixture("hidden");
  await page.goto(hidden.address);
  await expect(page.getByTestId("hand-card")).toContainText(hidden.title);
  await page.getByTestId("hand-shake").click();

  // Ready shares as chips, as every choice is offered; any other share is "Other", which opens the slider.
  const keep = (bps: number | "custom") => page.locator(`[data-testid="shake-margin-chip"][data-value="${bps}"]`);
  const slider = page.getByTestId("shake-slider");
  await expect(page.getByTestId("shake-margin-chip")).toHaveText(["0%", "1%", "3%", "5%", "Other"]);
  // The chips stand on one line on a phone.
  expect(new Set(await page.getByTestId("shake-margin-chip").evaluateAll((chips) => chips.map((chip) => Math.round(chip.getBoundingClientRect().top)))).size).toBe(1);
  // Ten percent is not a ready share: it is set on the slider.
  const tenPercent = async () => {
    await keep("custom").click();
    await slider.fill("1000");
  };
  await expect(keep(0)).toBeChecked();
  await expect(slider).toHaveCount(0);
  await keep("custom").click();
  await expect(slider).toHaveAttribute("data-max", "3000");
  await slider.fill("1700");
  await expect(page.getByTestId("shake-margin-money")).toHaveAttribute("data-value", "1700");
  await keep(300).click();
  await expect(slider).toHaveCount(0);
  await expect(page.getByTestId("shake-margin-money")).toHaveAttribute("data-value", "300");
  await tenPercent();
  await expect(page.getByTestId("shake-margin-money")).toHaveAttribute("data-value", "1000");
  await expect(page.getByTestId("shake-margin-money")).toContainText("10% — about $5 if this route is thanked");
  // A running sentence: with tabular figures this typeface sets "." and "," as wide as a digit ("$2 . 50").
  await keep(500).click();
  await expect(page.getByTestId("shake-margin-money")).toContainText("5% — about $2.50 if this route is thanked");
  expect(await page.getByTestId("shake-margin-money").evaluate((el) => getComputedStyle(el).fontVariantNumeric)).not.toContain("tabular-nums");
  // Who gets the thanks is asked at 0% too, where nobody is named at first, and the swipe is on.
  const strip = page.getByTestId("shake-nav");
  const payeeSection = page.locator("#shake-payee");
  await keep(0).click();
  await expect(strip.locator('[data-section="shake-payee"]')).toHaveText(/Thanks go to\s*no one/);
  await expect(payeeSection.getByRole("radio")).toHaveText(["No one", "Me", "Someone else"]);
  await expect(payeeSection.getByRole("radio", { name: "No one" })).toBeChecked();
  await expect(page.getByTestId("shake-swipe")).toBeEnabled();
  // A share needs someone: nobody is no longer a choice, and with no account nothing is chosen. "Me" is the way to log in, with no second button under it.
  await tenPercent();
  await expect(strip.locator('[data-section="shake-margin"]')).toContainText("10%");
  await expect(strip.locator('[data-section="shake-payee"]')).toContainText("not chosen");
  await expect(payeeSection.getByRole("radio")).toHaveText(["Me", "Someone else"]);
  await expect(payeeSection.getByRole("radio", { checked: true })).toHaveCount(0);
  await expect(payeeSection.getByRole("button")).toHaveCount(0);
  await expect(page.getByTestId("shake-swipe")).toBeDisabled();
  await expect(page.locator("#shake-swipe-note")).toHaveText("Choose who gets the thanks first.");

  await payeeSection.getByRole("radio", { name: "Someone else" }).click();
  const field = page.getByLabel("The address", { exact: true });
  await field.fill(run.core);
  await expect(page.locator('[data-reading="refused"][data-problem="core"]')).toBeVisible();
  await expect(page.getByText("That is the contract's own address.")).toBeVisible();
  await expect(page.getByTestId("shake-swipe")).toBeDisabled();

  const payee = account(7).address;
  await field.fill(payee);
  await expect(page.locator('[data-reading="ok"]')).toBeVisible();
  await expect(page.getByTestId("shake-payee-choice")).toHaveAttribute("data-value", payee);
  // The whole address stands on one line of the field: on a narrow screen the letters get smaller.
  expect(
    await field.evaluate((el) => {
      const style = getComputedStyle(el);
      return (el.scrollHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)) / parseFloat(style.lineHeight);
    }),
  ).toBeLessThan(1.5);
  await expect(strip.locator('[data-section="shake-payee"]')).toContainText(`${payee.slice(0, 6)}`);
  // The share back at 0% and up again: the address is still named, with or without a share.
  await keep(0).click();
  await expect(payeeSection.getByRole("radio", { name: "Someone else" })).toBeChecked();
  await expect(page.getByTestId("shake-swipe")).toBeEnabled();
  await tenPercent();
  await expect(field).toHaveValue(payee);
  await expect(page.getByTestId("shake-payee-choice")).toHaveAttribute("data-value", payee);
  await expect(page.getByTestId("shake-swipe")).toBeEnabled();
  await page.getByTestId("shake-swipe").click();

  const readBack = page.getByTestId("shake-read-back");
  await expect(readBack).toHaveAttribute("data-payee", payee);
  await expect(readBack).toHaveAttribute("data-bps", "1000");
  await expect(readBack).toContainText("10%");
  const next = await newAddress(page);
  expect(next.startsWith(`${stand.site}/h/#`)).toBe(true);
  const long = await newLongAddress(page);

  // The SDK, run outside the browser, reads the same pass out of the new link.
  const opened = craft<{ ok: boolean; shape: string; route: { payee: Address | null; marginBps: number }[] }>(["open", long]);
  expect(opened.ok).toBe(true);
  expect(opened.shape).toBe("bare");
  expect(opened.route).toEqual([expect.objectContaining({ payee: payee, marginBps: 1000 })]);
  const other = await openElsewhere(browser, next);
  await expect(other.getByTestId("hand-route")).toHaveAttribute("data-value", "2");
  // The calm view says only that someone passed it on; the lens shows the address the Shake named.
  await expect(other.getByTestId("hand-route")).toContainText("Someone passed it on");
  // Under the lens the address stands beside the Shake, in the line that opens.
  await lensOn(other);
  await other.getByTestId("hand-route").getByTestId("kit-route-fold").click();
  await expect(other.getByTestId("hand-route")).toContainText(`${payee.slice(0, 6)}…${payee.slice(-4)}`);
  await other.context().close();
});

test("a pass that keeps nothing can name its shaker: the new link carries the address with no share", async ({ page }) => {
  const hidden = fixture("hidden");
  await page.goto(hidden.address);
  await page.getByTestId("hand-shake").click();
  const payeeSection = page.locator("#shake-payee");
  await expect(payeeSection.getByRole("radio", { name: "No one" })).toBeChecked();
  await expect(page.getByTestId("shake-payee-choice")).toHaveAttribute("data-none", "true");

  const payee = account(8).address;
  await payeeSection.getByRole("radio", { name: "Someone else" }).click();
  await page.getByLabel("The address", { exact: true }).fill(payee);
  await expect(page.getByTestId("shake-nav").locator('[data-section="shake-payee"]')).toContainText(`${payee.slice(0, 6)}`);
  await expect(page.getByTestId("shake-swipe")).toBeEnabled();
  await page.getByTestId("shake-swipe").click();

  const readBack = page.getByTestId("shake-read-back");
  await expect(readBack).toHaveAttribute("data-payee", payee);
  await expect(readBack).toHaveAttribute("data-bps", "0");
  await expect(readBack).toContainText("You are named on this link's route. It keeps no share: everything travels on.");
  const long = await newLongAddress(page);
  const opened = craft<{ ok: boolean; route: { payee: Address | null; marginBps: number }[] }>(["open", long]);
  expect(opened.ok).toBe(true);
  expect(opened.route).toEqual([expect.objectContaining({ payee, marginBps: 0 })]);
});

test("a lost description still passes; a damaged link, another Core and a newer version each have their own sentence", async ({ page }) => {
  const lost = fixture("lost");
  await page.goto(lost.address);
  await expect(page.getByTestId("hand-lost")).toBeVisible();
  await expect(page.getByTestId("hand-card")).toHaveAttribute("data-description", "lost");
  await expect(page.getByText("The description didn't arrive with this link. Ask whoever sent it.")).toBeVisible();
  await page.getByTestId("hand-shake").click();
  await page.getByTestId("shake-swipe").click();
  await expect(page.getByTestId("shake-read-back")).toHaveAttribute("data-shakes", "1");

  const unlisted = fixture("unlisted");
  const cases: [string, string, string][] = [
    ["flip", "link.malformed", "This link is damaged. Ask for it again."],
    ["other-core", "link.untrusted", "This link names a contract this site doesn't read. Nothing was opened."],
    ["version", "link.unsupported", "This link was made by a newer app."],
  ];
  for (const [how, id, sentence] of cases) {
    const { address } = craft<{ address: string }>(["tamper", unlisted.address, "--how", how]);
    await page.goto("about:blank");
    await page.goto(address);
    const error = page.getByTestId("hand-error");
    await expect(error).toHaveAttribute("data-value", id);
    await expect(error).toContainText(sentence);
    await expect(page.getByTestId("hand-card")).toHaveCount(0);
    if (how === "other-core") await expect(error).not.toContainText("newer app");
    if (how === "version") await expect(error).not.toContainText("doesn't read");
  }

  // An address whose part before # is not its link's own Hand (review round 1). Each is said as
  // what it is, before the public part is weighed: another Hand's address with that Hand's own
  // public part, another number with no public part, and a chain this site does not read.
  const [before, link] = unlisted.address.split("#") as [string, string];
  const twoShakes = fixture("twoShakes");
  expect(twoShakes.handId).not.toBe(unlisted.handId);
  const numbered = before.slice(0, before.indexOf("?d="));
  expect(numbered.endsWith(`/${unlisted.handId}`)).toBe(true);
  const misplaced: [string, string, string, string][] = [
    ["another Hand's address", `${twoShakes.address.split("#")[0]}#${link}`, "link.another-hand", "The address shows one hand and the link is for another."],
    ["another number", `${numbered.slice(0, numbered.lastIndexOf("/"))}/${twoShakes.handId}#${link}`, "link.another-hand", "The address shows one hand and the link is for another."],
    ["another chain", `${before.replace(/\/([0-9]+)(\?|$)/, "/8453/$1$2")}#${link}`, "link.otherChain", "This hand is on another network, Base. This site works on"],
  ];
  for (const [what, address, id, sentence] of misplaced) {
    await page.goto("about:blank");
    await page.goto(address);
    const error = page.getByTestId("hand-error");
    await expect(error, what).toHaveAttribute("data-value", id);
    await expect(error, what).toContainText(sentence);
    await expect(error, what).not.toContainText("Part of this address doesn't match its link");
    await expect(page.getByTestId("hand-card"), what).toHaveCount(0);
    await expect(page.getByTestId("hand-shake"), what).toHaveCount(0);
  }
  // The right Hand with a public part that is not its own keeps its own sentence.
  const otherD = (twoShakes.address.split("#")[0] as string).split("?d=")[1];
  await page.goto("about:blank");
  await page.goto(`${numbered}?d=${otherD}#${link}`);
  await expect(page.getByTestId("hand-error")).toHaveAttribute("data-value", "link.unmatched-data");
});

test("past its end by the network's clock (the browser's two years behind) it reads Time's up, and account 3 sends it back", async ({ page }) => {
  // The proof, the count of requests and the evidence under the card stand under the lens.
  await lensOn(page);
  const expired = fixture("expired");
  await page.clock.setFixedTime(new Date(Date.now() - 2 * 365 * 86_400_000));
  const usd = tokenOf(stand, "usd");
  const before = await chain.client.readContract({ address: usd.address, abi: erc20Abi, functionName: "balanceOf", args: [run.raiser.address] });

  await page.goto(expired.address);
  await expect(page.getByTestId("hand-card")).toHaveAttribute("data-state", "expired");
  // The sentence stands in the card; the column under it is where it is sent back.
  await expect(page.getByTestId("hand-card")).toContainText("Time's up.");
  await expect(page.getByTestId("hand-expired")).toContainText("Send the reward back");
  await expect(page.getByTestId("hand-expired")).not.toContainText("Time's up.");
  await expect(page.getByTestId("hand-shake")).toHaveCount(0);

  await pickDevAccount(page, 3);
  await page.getByTestId("hand-refund").click({ delay: HOLD_PRESS_MS });
  // The send lands; the next block's read of hands(id) turns the view to the closed one, whose
  // receipt comes from the Refunded and Paid events.
  await expect(page.getByTestId("hand-closed")).toHaveAttribute("data-value", "refunded", { timeout: 20_000 });
  await expect(page.getByTestId("hand-card")).toContainText("The reward went back on");
  await expect(page.getByTestId("hand-closed").locator("table")).toContainText("$15.00");
  // Under the receipt, the way to the Hand's passport.
  await expect(page.getByTestId("hand-proof-link")).toHaveAttribute("href", `/${expired.handId}/proof`);

  const row = await hands(chain, run.core, BigInt(expired.handId));
  expect(Number(row.closedAt)).toBeGreaterThan(0);
  const after = await chain.client.readContract({ address: usd.address, abi: erc20Abi, functionName: "balanceOf", args: [run.raiser.address] });
  expect(after - before).toBe(BigInt(expired.reward));
});

test("a refunded hand whose node gives blocks and will not say what Core holds says that it closed, and does not wait for ever", async ({ page }) => {
  const refunded = fixture("refunded");
  const asks = toFunctionSelector("function pending(address,address)").slice(2);
  let cut = 0;
  await page.route((url) => url.origin === new URL(stand.rpc).origin, async (route) => {
    if (!(route.request().postData() ?? "").includes(asks)) return route.continue();
    cut++;
    await route.abort();
  });
  for (const path of [refunded.address, `/my/raised/${refunded.handId}`]) {
    await page.goto("about:blank");
    await page.goto(path);
    await expect(page.getByTestId("hand-card")).toContainText("This hand closed on", { timeout: 20_000 });
    await expect(page.getByTestId("hand-card")).not.toContainText("The reward went back");
  }
  expect(cut).toBeGreaterThan(0);
});

test("a refunded hand looks for a newer one by the same raiser by hand numbers, with exactly the requests it announced; a found hand opens with no actions", async ({ page }) => {
  // The proof, the count of requests and the evidence under the card stand under the lens.
  await lensOn(page);
  const refunded = fixture("refunded");
  await page.goto(refunded.address);
  await expect(page.getByTestId("hand-closed")).toHaveAttribute("data-value", "refunded");
  await expect(page.getByTestId("hand-ask-sender")).toHaveText("Ask whoever sent you the link whether there is a newer one.");
  const count = page.getByTestId("hand-newer-count");
  await expect(count).toBeVisible();
  // Core's handsCount was read first: every Hand numbered after this one is read, up to 200 per
  // request. Other workers may raise Hands on this stand meanwhile, so the count is at most today's.
  const after = Number(await count.getAttribute("data-hands"));
  expect(after).toBeGreaterThan(0);
  expect(BigInt(after)).toBeLessThanOrEqual((await handsCount(chain, run.core)) - BigInt(refunded.handId));
  const announced = Number(await count.getAttribute("data-value"));
  expect(announced).toBe(Math.ceil(after / 200));
  await expect(count).toHaveText(new RegExp(`^Reads (the one hand|the ${after} hands) raised after this one \\(${announced} requests?\\)\\. Any of them by the same address counts, even one raised while this one was still open\\.$`));

  // The receipt is the page's own read of the Hand's closing logs, block by block, and may come after the count: it is drawn before the look begins.
  await expect(page.getByTestId("hand-closed").locator("table")).toContainText("$", { timeout: 20_000 });
  const seen = logRequests(page);
  await page.getByTestId("hand-newer-look").click();
  const found = page.getByTestId("hand-newer-found");
  await expect(found).toBeVisible();
  // Found Hands show after any batch, so the count waits for the look to be done.
  await expect(found).toHaveAttribute("data-look", "done");
  // Each request is one eth_call to the forwarder's aggregate3, beside the page's own read of this Hand at each block, and no log is read.
  expect(aggregateCount(seen, stand.forwarder!, BigInt(refunded.handId))).toBe(announced);
  expect(getLogsCount(seen)).toBe(0);

  const ids = ((await found.getAttribute("data-value")) ?? "").split(",");
  const later = fixture("thanked").handId;
  expect(ids).toContain(later);
  await page.getByRole("button", { name: `Hand ${later}`, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/${later}$`));
  await expect(page.locator('[data-screen="hand"]')).toHaveAttribute("data-arrival", "public");
  await expect(page.getByTestId("hand-card")).toBeVisible();
  await expect(page.getByTestId("hand-shake")).toHaveCount(0);
  await expect(page.getByTestId("hand-give")).toHaveCount(0);
});

test("a give link opened by a shaker says pass it back; opened by the raiser it leads to thanks", async ({ page }) => {
  const give = run.fixtures.give as unknown as { giveAddress: string; title: string };
  await page.goto(give.giveAddress);
  const band = page.getByTestId("hand-give-link");
  await expect(band).toHaveAttribute("data-value", "shaker");
  await expect(band).toContainText("Someone answered this hand. Pass it back to whoever sent you the link.");
  // Core's own checkGive was asked, as the flip asks it, and it takes this answer.
  await expect(band).toHaveAttribute("data-check", "ok", { timeout: 10_000 });
  await expect(page.getByTestId("hand-give-refused")).toHaveCount(0);
  await expect(page.getByTestId("hand-copy")).toBeVisible();
  await expect(page.getByTestId("hand-route")).toHaveAttribute("data-value", "3");
  await expect(page.getByTestId("hand-shake")).toHaveCount(0);

  // The raiser connects here: the same link is now an answer to their own hand.
  await pickDevAccount(page, 1);
  await expect(page.getByTestId("hand-give-link")).toHaveAttribute("data-value", "raiser");
  await expect(page.getByTestId("hand-give-link")).toContainText("This is an answer to your hand.");
  await page.getByTestId("hand-to-thank").click();
  await expect(page).toHaveURL(/\/thank$/);
  // /thank takes the give link from the tab's memory: Core's check runs and the table shows.
  await expect(page.getByTestId("thank-predicted")).toBeVisible({ timeout: 20_000 });
});

test("a described address with no link is the public view: the title matched against Core, and no actions", async ({ page }) => {
  const open = fixture("public");
  await page.goto(open.address.slice(0, open.address.indexOf("#")));
  await expect(page.locator('[data-screen="hand"]')).toHaveAttribute("data-arrival", "public");
  await expect(page.getByTestId("hand-card")).toContainText(open.title);
  // Why there is nothing to press, and where a whole link is from: true after a reload and of a copied address alike.
  const note = page.getByTestId("hand-no-link");
  await expect(note).toContainText("This address has no key, so you can't help or pass the hand on from here.");
  await expect(note).toContainText("ask the sender to press “Someone I know” and send you the new link.");
  await expect(page.getByTestId("hand-shake")).toHaveCount(0);
  await expect(page.getByTestId("hand-give")).toHaveCount(0);
  await expect(page.getByTestId("hand-tab-only")).toHaveCount(0);
});

test("a mark a sentence left after a link does not stop it: the hand opens with both its buttons", async ({ page }) => {
  const open = fixture("public");
  for (const mark of [".", ",", ")", "».", "?"]) {
    await page.goto("about:blank");
    await page.goto(open.address + mark);
    await expect(page.locator('[data-screen="hand"]')).toHaveAttribute("data-arrival", "link");
    await expect(page.getByTestId("hand-shake")).toBeEnabled();
    await expect(page.getByTestId("hand-give")).toBeEnabled();
  }
  // The address with nothing after #: the same public view as without the mark.
  const bare = open.address.slice(0, open.address.indexOf("#"));
  for (const address of [`${bare.split("?")[0]!}.`, `${bare}.`]) {
    await page.goto(address);
    await expect(page.locator('[data-screen="hand"]')).toHaveAttribute("data-arrival", "public");
    await expect(page.getByTestId("hand-no-link")).toBeVisible();
  }
  // A link broken in its middle is still refused.
  await page.goto("about:blank");
  await page.goto(`${open.address.slice(0, -6)}.${open.address.slice(-6)}`);
  await expect(page.getByTestId("hand-shake")).toHaveCount(0);
  await expect(page.locator("main")).toContainText("This link is damaged.");
});

test("a hand with no reward says so and never shows $0; the address bar keeps no fragment", async ({ page }) => {
  const free = fixture("noReward");
  await page.goto(free.address);
  const card = page.getByTestId("hand-card");
  await expect(card).toHaveAttribute("data-reward", "0");
  await expect(card).toContainText("No reward: a thank-you only");
  // With no reward the card has no row about a share.
  await expect(card).not.toContainText("If you pass it on");
  expect(await page.evaluate(() => location.href)).not.toContain("#");
  expect(await page.locator("body").innerText()).not.toMatch(/\$0(?![.,]?\d*[1-9])/);
  await page.getByTestId("hand-shake").click();
  // Nothing to share out: the pass screen has no section about a share, and a pass is made as any other.
  await expect(page.getByTestId("shake-send")).toBeVisible();
  await expect(page.locator("#shake-margin")).toHaveCount(0);
  await expect(page.getByTestId("shake-margin-chip")).toHaveCount(0);
  await expect(page.getByTestId("shake-nav").locator("[data-section]").first()).toHaveAttribute("data-section", "shake-send");
  await expect(page.getByTestId("shake-nav").locator('[data-section="shake-margin"]')).toHaveCount(0);
  await expect(page.getByTestId("shake-swipe")).toBeEnabled();
  expect(await page.locator("body").innerText()).not.toMatch(/\$0(?![.,]?\d*[1-9])/);
});

/** Every request to the stand's RPC fails, as it does while the network can't be reached; returns the way back and how many failed. */
async function cutNetwork(page: Page, only?: (methods: string[]) => boolean): Promise<{ restore: () => Promise<void>; failed: () => number }> {
  const origin = new URL(stand.rpc).origin;
  let failed = 0;
  const matcher = (url: URL) => url.origin === origin;
  const handler = async (route: import("@playwright/test").Route) => {
    if (only) {
      let methods: string[] = [];
      try {
        const body = route.request().postDataJSON() as unknown;
        methods = (Array.isArray(body) ? body : [body]).map((item) => String((item as { method?: unknown })?.method ?? ""));
      } catch {
        // not JSON: let it through
      }
      if (!only(methods)) return route.continue();
    }
    ++failed;
    return route.abort("connectionrefused");
  };
  await page.route(matcher, handler);
  return { restore: () => page.unroute(matcher, handler), failed: () => failed };
}

test("the network fails as a hidden link opens: the link is kept and said so, the code is NETWORK, and the Hand appears without a reload when the network answers", async ({ page }) => {
  const hidden = fixture("hidden");
  const cut = await cutNetwork(page);
  await page.goto(hidden.address);
  const band = page.getByTestId("hand-unreachable");
  await expect(band).toBeVisible();
  await expect(band).toHaveAttribute("data-held", "true");
  await expect(band).toContainText("Can't reach the network right now. Nothing was sent.");
  await expect(band).not.toContainText(/on its own|every few seconds/);
  // The code NETWORK is the lens's; the calm view says the sentence and what was kept.
  await expect(band).not.toContainText("NETWORK");
  await expect(band).toContainText("We don't keep the link");
  await expect(page.locator("body")).not.toContainText(/ContractFunction|HttpRequest|Error\b/);
  // Not a verdict: no refusal, and nothing that sends the person away from their link.
  await expect(page.getByTestId("hand-error")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "To the start" })).toHaveCount(0);
  expect(page.url()).not.toContain("#");

  // It asks again on its own: more requests fail while the page is only looked at.
  const before = cut.failed();
  await expect.poll(() => cut.failed(), { timeout: 15_000 }).toBeGreaterThan(before);
  await expect(band).toBeVisible();
  // "Try again" asks at once, and a try that fails leaves the band and the link where they were.
  await page.getByTestId("hand-retry").click();
  await expect(band).toBeVisible();
  expect(await axe(page)).toEqual([]);

  // The network is back. The same document (a mark set now survives) shows the Hand: no reload, no link asked for again.
  await page.evaluate(() => {
    (window as unknown as { stillHere?: boolean }).stillHere = true;
  });
  await cut.restore();
  const card = page.getByTestId("hand-card");
  await expect(card).toContainText(hidden.title, { timeout: 20_000 });
  await expect(card).toHaveAttribute("data-state", "open");
  await expect(band).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { stillHere?: boolean }).stillHere)).toBe(true);
  // The link is the one that came: it still passes on.
  await page.getByTestId("hand-shake").click();
  await page.getByTestId("shake-swipe").click();
  await expect(page.getByTestId("shake-read-back")).toHaveAttribute("data-shakes", "1");
});

test("the link opens and then the network's clock can't be read: the same band, and the Hand comes when blocks do", async ({ page }) => {
  const unlisted = fixture("unlisted");
  // `hands(id)` answers (the link is proven), the latest block does not: no state can be claimed.
  const cut = await cutNetwork(page, (methods) => methods.some((method) => method === "eth_getBlockByNumber"));
  await page.goto(unlisted.address);
  const band = page.getByTestId("hand-unreachable");
  await expect(band).toBeVisible();
  await expect(band).toContainText("Nothing was sent.");
  await expect(page.getByTestId("hand-error")).toHaveCount(0);
  await expect(page.getByTestId("hand-shake")).toHaveCount(0);
  expect(cut.failed()).toBeGreaterThan(0);
  await cut.restore();
  await expect(page.getByTestId("hand-card")).toContainText(unlisted.title, { timeout: 20_000 });
  await expect(page.getByTestId("hand-card")).toHaveAttribute("data-state", "open");
});

test("a reward of five figures and the words beside it stay within the card where its column is narrow, in Russian and English", async ({ page }) => {
  const made = craft<{ ok: boolean; address: string }>(["raise", "--title", "Who has seen a cello left on the night train?", "--reward", "20000"]);
  expect(made.ok).toBe(true);
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto(made.address);
  const money = page.getByTestId("hand-card").locator('[data-plate="reaches"], [data-plate="reward"]').first();
  for (const lang of ["ru", "en"]) {
    await page.setViewportSize({ width: 320, height: 700 });
    await page.getByTestId("shell-lang").click();
    await page.getByTestId(`shell-lang-${lang}`).click();
    await expect(page.locator("html")).toHaveAttribute("lang", lang);
    await expect(money).toContainText("20");
    // A small phone, and a tablet, whose two columns leave the money about as little.
    for (const width of [320, 768]) {
      await page.setViewportSize({ width, height: 700 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${lang}, ${width} px`).toBeLessThanOrEqual(0);
      // Every line of the words, measured by its own ink: a word wider than its column leaves the box and not the box's own edge.
      const past = await money.evaluate((node) => {
        const range = document.createRange();
        range.selectNodeContents(node);
        return Math.max(...Array.from(range.getClientRects(), (line) => line.right)) - node.getBoundingClientRect().right;
      });
      expect(past, `${lang}, ${width} px: past the card's edge`).toBeLessThanOrEqual(1);
    }
  }
});

test("on a phone both actions of an open hand are on the first screen, in English and Russian, for a three-line title; the bar steps aside for a keyboard and a closed hand has none", async ({ page }) => {
  const hands = [
    { lang: "en", title: "Who can lend me a tent for two people for one long weekend in the mountains?", content: "Back on Monday." },
    { lang: "ru", title: "Кто одолжит палатку на двоих на одни длинные выходные в горах?", content: "Верну в понедельник." },
  ];
  for (const { lang, title, content } of hands) {
    const made = craft<{ ok: boolean; address: string }>(["raise", "--title", title, "--content", content, "--reward", "40"]);
    expect(made.ok).toBe(true);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("about:blank");
    await page.goto(made.address);
    // The hand is on the page first: while it loads, the footer moves from under the press.
    const heading = page.getByTestId("hand-card").getByRole("heading", { level: 1 });
    await expect(heading).toHaveText(title);
    await page.getByTestId("shell-lang").click();
    await page.getByTestId(`shell-lang-${lang}`).click();
    // The language is the footer's: choosing it may have scrolled the page to its foot. A reader
    // who opens a Hand starts at its top, and that is where the first screen is measured.
    await page.evaluate(() => window.scrollTo(0, 0));
    const lines = await heading.evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)));
    expect(lines, `${lang}: the title's lines`).toBe(3);

    // The question the two buttons answer stands over them, whole, and names their group.
    const who = lang === "en" ? "Who could help?" : "Кто мог бы помочь?";
    await expect(page.getByRole("group", { name: who }).getByRole("button")).toHaveText(lang === "en" ? [/^Someone I know/, /^Me/] : [/^Кто-то из знакомых/, /^Я/]);
    await expect(page.getByTestId("hand-who")).toBeInViewport({ ratio: 1 });

    // Before any scroll, both buttons lie whole inside the 844 px screen, each a full target.
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    for (const id of ["hand-shake", "hand-give"]) {
      const button = page.getByTestId(id);
      await expect(button).toHaveCount(1);
      await expect(button).toBeInViewport({ ratio: 1 });
      const box = (await button.boundingBox())!;
      expect(box.y, `${lang} ${id} top`).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height, `${lang} ${id} bottom`).toBeLessThanOrEqual(844);
      expect(box.height, `${lang} ${id} height`).toBeGreaterThanOrEqual(44);
      expect(box.width, `${lang} ${id} width`).toBeGreaterThanOrEqual(44);
      // Its words are whole and readable: inside the button, and on the solid part of its fill
      // (the fill fades out from 58% of the width, where the gesture stands).
      const label = await button.evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el.firstChild!);
        const text = range.getBoundingClientRect();
        const box = el.getBoundingClientRect();
        return { inside: text.top >= box.top && text.bottom <= box.bottom && text.left >= box.left, ends: (text.right - box.left) / box.width };
      });
      expect(label.inside, `${lang} ${id} label inside`).toBe(true);
      expect(label.ends, `${lang} ${id} label ends on the solid fill`).toBeLessThanOrEqual(0.58);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), `${lang}: no sideways scroll`).toBe(true);
    expect(await axe(page), `${lang}: axe with the bar`).toEqual([]);

    // A keyboard: while a text field has the focus the bar steps aside and the two buttons stand
    // in the page (never absent); the bar comes back after.
    await page.evaluate(() => {
      const field = document.createElement("input");
      field.id = "probe-field";
      field.setAttribute("aria-label", "probe");
      document.querySelector('[data-screen="hand"]')!.prepend(field);
      field.focus();
    });
    await expect(page.getByTestId("hand-action-bar")).toHaveCount(0);
    await expect(page.getByTestId("hand-shake")).toHaveCount(1);
    await expect(page.getByTestId("hand-give")).toHaveCount(1);
    await page.evaluate(() => document.getElementById("probe-field")!.remove());
    await expect(page.getByTestId("hand-action-bar")).toBeVisible();

    // A control focused by keyboard under the bar's place is scrolled clear of it.
    // (On a shorter screen, where that control starts out below the bar's top edge.) The control
    // is the evidence's own toggle, which stands under the lens.
    await lensOn(page);
    await page.setViewportSize({ width: 390, height: 640 });
    await page.evaluate(() => window.scrollTo(0, 0));
    const proof = page.getByRole("button", { name: lang === "en" ? "What this link proves" : "Что доказывает эта ссылка" });
    expect((await proof.boundingBox())!.y, `${lang}: the control starts below the bar's top`).toBeGreaterThan((await page.getByTestId("hand-action-bar").boundingBox())!.y);
    await proof.focus();
    const focused = (await proof.boundingBox())!;
    const over = (await page.getByTestId("hand-action-bar").boundingBox())!;
    expect(focused.y + focused.height, `${lang}: the focused control ends above the bar`).toBeLessThanOrEqual(over.y);
    await page.setViewportSize({ width: 390, height: 844 });

    // No line over the bar: what scrolls up from under it leaves through a haze of the page's own
    // colour, as on the raise screen, and the haze takes no taps.
    const edge = await page.getByTestId("hand-action-bar").evaluate((bar) => {
      const own = getComputedStyle(bar);
      const haze = getComputedStyle(bar, "::before");
      return { line: own.borderTopWidth, haze: haze.backgroundImage.includes("linear-gradient"), tall: haze.height, taps: haze.pointerEvents, above: haze.bottom };
    });
    expect(edge, `${lang}: the bar's edge`).toMatchObject({ line: "0px", haze: true, tall: "56px", taps: "none" });

    // At the foot of the page the bar rests above the footer and covers none of it.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const bar = (await page.getByTestId("hand-action-bar").boundingBox())!;
    const footer = (await page.getByTestId("shell-footer").boundingBox())!;
    expect(bar.y + bar.height).toBeLessThanOrEqual(footer.y);

    // A phone held sideways is wide and short: the bar stays, with the two buttons side by side
    // in one row, so it takes about a quarter of the screen and not half.
    await page.setViewportSize({ width: 667, height: 375 });
    await expect(page.getByTestId("hand-action-bar")).toBeVisible();
    const row = { bar: (await page.getByTestId("hand-action-bar").boundingBox())!, pass: (await page.getByTestId("hand-shake").boundingBox())!, help: (await page.getByTestId("hand-give").boundingBox())! };
    expect(Math.round(row.help.y), `${lang}: side by side when held sideways`).toBe(Math.round(row.pass.y));
    expect(row.help.x).toBeGreaterThan(row.pass.x + row.pass.width);
    expect([Math.round(row.pass.height), Math.round(row.help.height)]).toEqual([56, 56]);
    expect(Math.abs(row.pass.width - row.help.width)).toBeLessThanOrEqual(1);
    expect(row.bar.height / 375, `${lang}: the bar's share of a sideways screen`).toBeLessThan(0.3);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), `${lang}: no sideways scroll when held sideways`).toBe(true);
    // Turning the phone changes the bar from a row to two, and the room kept at the foot for a
    // control brought into view follows it: it is the bar's height now, and the haze's thick part.
    const kept = () => page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom));
    await expect.poll(kept, { message: `${lang}: room kept when held sideways` }).toBe(Math.round(row.bar.height) + 36);
    await page.setViewportSize({ width: 375, height: 667 });
    await expect(page.getByTestId("hand-action-bar")).toBeVisible();
    const upright = (await page.getByTestId("hand-action-bar").boundingBox())!;
    expect(upright.height, `${lang}: two rows are taller than one`).toBeGreaterThan(row.bar.height + 60);
    await expect.poll(kept, { message: `${lang}: room kept after turning upright` }).toBe(Math.round(upright.height) + 36);
    await page.setViewportSize({ width: 667, height: 375 });
    await expect.poll(kept, { message: `${lang}: room kept after turning back` }).toBe(Math.round(row.bar.height) + 36);

    // Narrow and short at once (a split screen): no room for two rows, so no bar, and the two buttons stand in the page.
    await page.setViewportSize({ width: 390, height: 500 });
    await expect(page.getByTestId("hand-action-bar")).toHaveCount(0);
    await expect(page.getByTestId("hand-shake")).toHaveCount(1);
    await expect(page.getByTestId("hand-give")).toHaveCount(1);
    // Narrow and just tall enough: the bar is back, one button over the other, under a third of the screen.
    await page.setViewportSize({ width: 390, height: 580 });
    await expect(page.getByTestId("hand-action-bar")).toBeVisible();
    const column = { bar: (await page.getByTestId("hand-action-bar").boundingBox())!, pass: (await page.getByTestId("hand-shake").boundingBox())!, help: (await page.getByTestId("hand-give").boundingBox())! };
    expect(column.help.y).toBeGreaterThan(column.pass.y + column.pass.height);
    expect(column.bar.height / 580, `${lang}: the bar's share of a 580px screen`).toBeLessThan(1 / 3);
    await page.setViewportSize({ width: 390, height: 844 });

    // Wider than a phone: no bar, the two buttons stand in the page as before.
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(page.getByTestId("hand-action-bar")).toHaveCount(0);
    await expect(page.getByTestId("hand-shake")).toHaveCount(1);
    await expect(page.getByTestId("hand-give")).toBeVisible();
    await expect(page.getByRole("group", { name: who }).getByRole("button")).toHaveCount(2);
    await page.getByTestId("shell-lang").click();
    await page.getByTestId("shell-lang-en").click();
  }

  // A hand that is not open has no bar.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("about:blank");
  await page.goto(fixture("refunded").address);
  await expect(page.getByTestId("hand-closed")).toBeVisible();
  await expect(page.getByTestId("hand-action-bar")).toHaveCount(0);
});

test("while the network can't be reached the card claims nothing, says the block it was read at, and passing and helping wait; it comes back by itself", async ({ page }) => {
  const unlisted = fixture("unlisted");
  await page.goto(unlisted.address);
  const card = page.getByTestId("hand-card");
  await expect(card).toHaveAttribute("data-state", "open");
  await expect(page.getByTestId("hand-offline")).toHaveCount(0);

  const restore = await cutRpc(page, stand.rpc);
  // The watcher gives a read 4 s and one retry: well inside 20 s.
  await expect(page.getByTestId("hand-offline")).toBeVisible({ timeout: 20_000 });
  // The calm view says it may have changed; the block it was read at stands in data-value and under the lens.
  await expect(page.getByTestId("hand-offline")).toHaveText("Can't reach the network right now. What you see here may have changed since.");
  await expect(page.getByTestId("hand-offline")).toHaveAttribute("data-value", /^\d+$/);
  await expect(card).not.toHaveAttribute("data-state", "open");
  await expect(card).not.toContainText("open until");
  await expect(page.getByTestId("hand-shake")).toBeDisabled();
  await expect(page.getByTestId("hand-give")).toBeDisabled();

  await restore();
  await expect(card).toHaveAttribute("data-state", "open", { timeout: 20_000 });
  await expect(page.getByTestId("hand-offline")).toHaveCount(0);
  await expect(page.getByTestId("hand-shake")).toBeEnabled();
  await expect(page.getByTestId("hand-give")).toBeEnabled();
});

test("a link opened while the network is down says NETWORK and that the link is still in this tab; Try again opens it once the network is back", async ({ page }) => {
  const unlisted = fixture("unlisted");
  const restore = await cutRpc(page, stand.rpc);
  await page.goto(unlisted.address);
  // Not a verdict on the link: the merged Hand view says it in its offline band (hand-unreachable), not as a refusal.
  const error = page.getByTestId("hand-unreachable");
  await expect(error).toHaveAttribute("data-code", "NETWORK", { timeout: 20_000 });
  await expect(page.getByTestId("hand-error")).toHaveCount(0);
  await expect(error).not.toContainText("NETWORK");
  await expect(error).toContainText("Can't reach the network right now. Nothing was sent.");
  await expect(error).not.toContainText("ContractFunctionExecutionError");
  await restore();
  await page.getByTestId("hand-retry").click();
  await expect(page.getByTestId("hand-card")).toHaveAttribute("data-state", "open", { timeout: 20_000 });
  await expect(page.getByTestId("hand-card")).toContainText(unlisted.title);
  expect(page.url()).not.toContain("#");
});

test("every Hand leads to its passport by a quiet row under the page, with no count beside it; what an open link proves opens in place and leads to /check with nothing in the address", async ({ page }) => {
  // The proof, the count of requests and the evidence under the card stand under the lens.
  await lensOn(page);
  const thanked = fixture("thanked");
  await page.goto(thanked.address);
  await expect(page.getByTestId("hand-closed")).toHaveAttribute("data-value", "thanked");
  // One row to the passport on the page, whatever state the Hand is in.
  await expect(page.getByTestId("hand-proof-link")).toHaveCount(1);
  await expect(page.getByTestId("hand-proof-link")).toHaveAttribute("href", `/${thanked.handId}/proof`);
  // No count of the hands it went through ("So far: the raiser and 2 more.", "3 hands so far.").
  await expect(page.locator("main")).not.toContainText(/\bso far\b/i);
  await page.getByTestId("hand-proof-link").click();
  await expect(page).toHaveURL(new RegExp(`/${thanked.handId}/proof$`));
  await expect(page.locator('[data-screen="proof"]')).toBeVisible();

  const unlisted = fixture("unlisted");
  await page.goto("about:blank");
  await page.goto(unlisted.address);
  // The two rows stand shut under the Hand; the first opens in place, as one source block.
  await expect(page.getByTestId("hand-proof-link")).toHaveAttribute("href", `/${unlisted.handId}/proof`);
  await expect(page.getByTestId("hand-proof-link")).toHaveText("The hand's passport");
  await expect(page.getByTestId("hand-check-link")).toHaveCount(0);
  await page.getByTestId("hand-evidence").click();
  await expect(page.locator('[data-source="link"]')).toContainText("Worked out here, in this browser");
  const toCheck = page.getByTestId("hand-check-link");
  await expect(toCheck).toHaveText("Check this link in detail");
  await toCheck.click();
  await expect(page).toHaveURL(/\/check$/);
  const url = new URL(page.url());
  expect(url.hash).toBe("");
  expect(url.search).toBe("");
  await expect(page.locator('[data-screen="check"]')).toBeVisible();
});

test("a screen whose code cannot arrive draws the offline band, not the crash screen, and Try again loads it with the link still in the tab", async ({ page }) => {
  const unlisted = fixture("unlisted");
  // /give's own chunk never arrives, as when the network drops before it was fetched.
  const giveChunk = /\/assets\/give-[^/]*\.js$/;
  await page.route(giveChunk, (route) => route.abort("internetdisconnected"));
  await page.goto(unlisted.address);
  await expect(page.getByTestId("hand-card")).toHaveAttribute("data-state", "open");
  await page.getByTestId("hand-give").click();
  const band = page.getByTestId("shell-offline");
  await expect(band).toBeVisible({ timeout: 20_000 });
  await expect(band).toContainText("Can't reach the network right now.");
  await expect(band).toContainText("Everything open in this tab is still here. Nothing was sent.");
  await expect(page.getByTestId("shell-crash")).toHaveCount(0);

  await page.unroute(giveChunk);
  await page.getByTestId("shell-offline-retry").click();
  // /give drew from the link this tab still holds: no reload, nothing in the address.
  await expect(page.getByTestId("give-words")).toBeVisible({ timeout: 20_000 });
  expect(new URL(page.url()).hash).toBe("");
});

test("a screen whose code is gone because the site was updated says so and offers to reload, not that the network is away", async ({ page }) => {
  const unlisted = fixture("unlisted");
  // The site serves another build than this tab will run: /give's chunk as this tab knows it is
  // gone, and the site's own page, asked for by the app, names another script.
  await page.route(/\/assets\/give-[^/]*\.js$/, (route) => route.fulfill({ status: 404, body: "" }));
  await page.route(
    (url) => url.origin === new URL(stand.site!).origin && url.pathname === "/",
    // Only the app's own question to the site: the page itself (a navigation) loads as it is.
    (route) =>
      route.request().resourceType() === "fetch"
        ? route.fulfill({ status: 200, contentType: "text/html", body: '<!doctype html><script type="module" src="/assets/index-another.js"></script>' })
        : route.continue(),
  );
  await page.goto(unlisted.address);
  await expect(page.getByTestId("hand-card")).toHaveAttribute("data-state", "open");
  await page.getByTestId("hand-give").click();
  const band = page.getByTestId("shell-offline");
  await expect(band).toHaveAttribute("data-value", "common.updated", { timeout: 20_000 });
  await expect(band).toContainText("This site was updated while this tab was open.");
  await expect(band).not.toContainText("Can't reach the network");
  await expect(page.getByTestId("shell-offline-retry")).toHaveText("Reload");
  await expect(page.getByTestId("shell-crash")).toHaveCount(0);
});
