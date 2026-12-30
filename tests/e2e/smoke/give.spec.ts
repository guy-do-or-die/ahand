/**
 * /give in a real browser against a stand (feat-give): a shaker of a live link helps
 * in each of its three ways, and the result is checked on the chain and at the
 * Hand's inbox, never on the page's word alone.
 *
 *   STAND_SLOT=3 bunx playwright test tests/e2e/smoke/give.spec.ts
 *
 * - a pasted payee with no wallet: a one-time key confirms (its file is downloaded), Core's
 *   checkGive accepts the give address (tools/ahand.ts thank-calldata), the screen says
 *   "Delivered to 1 of 1 relay", the inbox receives the give with the words, and the thread works
 *   both ways;
 * - dev account 4 as the wallet: signer and payee are that account;
 * - the dev wallet's "not set up yet" account: the set-up sentence, an ERC-6492-wrapped answer
 *   that Core accepts with the setup and refuses bare;
 * - a Hand with no reward: said twice, the two ways of where the money lands with no marks to
 *   tick, and an answer to a pasted address;
 * - back from a social login (simulated: the stand has no Privy): the answer typed before it is in
 *   the field again, for that Hand only, and the tab's session storage is empty again;
 * - the stand's relay stopped: the fallback sentence and a copyable give address; started again,
 *   the outbox delivers it by itself.
 *
 * Every Give's dataHash is the giver's words under a salt: never zero, empty words included
 * (read back from the produced link).
 */
import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { isAnswerOf } from "@ahand/sdk";
import { bytesToHex, getAddress, zeroHash, type Address, type Hex } from "viem";

import { account, NOT_SET_UP, pickDevAccount } from "../lib/accounts";
import { lensOn } from "../lib/lens";
import { storageText } from "../lib/feat-give/storage";
import { readStand, runProgram, seed, standSlot, startService, stopService } from "../lib/stand";
import { allowClipboard, WEBKIT } from "../lib/clipboard";
import { backTo, HOLD_PRESS_MS, linkIn, openInTab, way } from "../lib/ways";

test.describe.configure({ mode: "serial" });

interface Fixture {
  handId: string;
  n: number;
  title: string;
  address: string;
  inbox?: Hex;
  reward: string;
  /** twoShakes: the raiser's own link, and the link after its first pass, which named a payee. */
  firstAddress?: string;
  passedOnce?: string;
  passes?: { payee: Address | null; marginBps: number }[];
}
type Seeded = { fixtures: Record<"unlisted" | "hidden" | "public" | "twoShakes" | "noReward" | "lost", Fixture> };

const slot = standSlot();
const stand = readStand(slot);
let fixtures: Seeded["fixtures"];

/** A spare test account as the pasted payee: it holds no role in the fixtures. */
const PASTED = account(7).address;

function json<T = Record<string, unknown>>(script: string, args: string[]): T {
  const { stdout, stderr, code } = runProgram(script, [...args, "--slot", String(slot)], { allowFailure: true });
  try {
    return JSON.parse(stdout) as T;
  } catch {
    throw new Error(`${script} ${args[0]} exited ${code} without JSON:\n${stderr || stdout}`);
  }
}
const craft = <T = Record<string, unknown>>(args: string[]) => json<T>("tests/e2e/lib/craft.ts", args);
const raiser = <T = Record<string, unknown>>(args: string[]) => json<T>("tests/e2e/lib/feat-give/raiser.ts", args);

interface GiveOf {
  ok: boolean;
  kind: string;
  shape: string;
  signer: Address;
  payee: Address;
  dataHash: Hex;
  wrapped6492: boolean;
  seedPresent: boolean;
}

/** Opens a link as a person would (link intake takes the fragment), then goes to /give inside the app, as "Me" on a Hand does. */
async function openGive(page: Page, address: string): Promise<void> {
  // A dev server may reload the page once while it prepares modules, and a reload forgets the
  // link by design; so the visit is repeated until the screen holds it (at most three times).
  for (let attempt = 1; ; attempt++) {
    try {
      await page.goto(address, { waitUntil: "networkidle" });
      await expect(page.getByTestId("shell-main")).toBeVisible();
      await expect.poll(() => page.evaluate(() => window.location.hash)).toBe("");
      await page.evaluate(() => {
        window.history.pushState(null, "", "/give");
        window.dispatchEvent(new PopStateEvent("popstate"));
      });
      await expect(page.getByTestId("give-words")).toBeVisible({ timeout: 20_000 });
      break;
    } catch (error) {
      if (attempt >= 3) throw error;
    }
  }
  await expect(page.locator(".ah-hand")).toBeVisible();
}

async function produced(page: Page): Promise<string> {
  // The element carries the answer's link whether or not the screen offers it.
  const copy = page.getByTestId("give-copy");
  await expect(copy).toHaveAttribute("data-value", /#/, { timeout: 20_000 });
  const address = (await copy.getAttribute("data-value"))!;
  expect(address.startsWith(`${stand.site}/h/#`)).toBe(true);
  return address;
}

function expectSealedDataHash(give: GiveOf): void {
  expect(give.ok).toBe(true);
  expect(give.kind).toBe("give");
  expect(give.shape).toBe("bare");
  expect(give.dataHash).toMatch(/^0x[0-9a-f]{64}$/);
  expect(give.dataHash).not.toBe(zeroHash);
  expect(give.seedPresent).toBe(false);
}

test.beforeAll(() => {
  fixtures = seed<Seeded>(slot, ["unlisted", "hidden", "public", "twoShakes", "noReward", "lost"]).fixtures;
});

test.afterAll(() => {
  // Leave the slot's relay running whatever happened in the last test.
  try {
    startService(slot, "relay");
  } catch {
    // already running
  }
});

test("a pasted payee and no wallet: a one-time key confirms, Core accepts, delivered to 1 of 1 relay, and the thread runs both ways", async ({ page }) => {
  const hand = fixtures.unlisted;
  expect(hand.inbox).toBeTruthy();
  await openGive(page, hand.address);
  const words = "I know a quiet room in Vake; I can send you the owner's number tonight.";
  await page.getByTestId("give-words").fill(words);
  await expect(page.getByTestId("give-swipe")).toBeDisabled();

  await page.getByRole("radio", { name: "Someone else" }).click();
  await page.getByLabel("The address", { exact: true }).fill(PASTED);
  await expect(page.getByTestId("give-payee-choice")).toHaveAttribute("data-value", PASTED);
  // What the answer says field by field (the network, the claim, the contract, the hand's number,
  // who confirms) is exact data: the lens's. The calm view has no such section, and one line
  // under the field: what the address reads as.
  await expect(page.getByTestId("give-agree")).toHaveCount(0);
  await expect(page.getByTestId("give-nav").locator('[data-section="give-agree"]')).toHaveCount(0);
  await expect(page.locator("#give-payee .ah-payee p")).toHaveText(["We can't check who owns an address. Read it twice."]);
  await expect(page.getByRole("checkbox", { name: /Keep this answer's key/ })).toHaveCount(0);
  // Keeping the one-time key is for those who check: the lens shows the choice, and a shut row
  // that opens what the answer says field by field. It adds no section to the form.
  await lensOn(page);
  await page.getByRole("checkbox", { name: /Keep this answer's key/ }).check();
  await expect(page.getByTestId("give-agree")).toHaveCount(0);
  await page.getByRole("button", { name: "Before you agree" }).click();
  const card = page.getByTestId("give-agree");
  await expect(card.locator("[data-payee]")).toHaveAttribute("data-payee", PASTED);
  await expect(card).toContainText("Local test network");
  await expect(card).toContainText(/100% of the reward — \$[0-9.,]+ today/);
  await expect(card).toContainText(`number ${hand.handId}`);
  await expect(card).toContainText("Who confirms it");
  await expect(page.getByTestId("give-nav").locator('[data-section="give-agree"]')).toHaveCount(0);

  const download = page.waitForEvent("download");
  await page.getByTestId("give-swipe").click({ delay: HOLD_PRESS_MS });
  const file = JSON.parse(readFileSync((await (await download).path())!, "utf8")) as { address: Address; privateKey: Hex };
  await expect(page.getByTestId("give-delivered")).toHaveAttribute("data-value", "1/1", { timeout: 20_000 });
  const address = await produced(page);

  // The Give inside the link: the one-time key confirmed it, the pasted address receives, the words sealed.
  const give = raiser<GiveOf>(["give-of", address]);
  expectSealedDataHash(give);
  expect(give.signer).toBe(getAddress(file.address));
  expect(give.payee).toBe(PASTED);
  expect(give.wrapped6492).toBe(false);

  // Core's own checkGive accepts it: the CLI asks Core and prints the thank calldata only then.
  const calldata = runProgram("tools/ahand.ts", ["thank-calldata", address, "--rpc", stand.rpc], { allowFailure: true });
  expect(calldata.code, calldata.stderr || calldata.stdout).toBe(0);
  expect(calldata.stdout).toMatch(/0x[0-9a-f]{200,}/);
  const inspect = runProgram("tools/ahand.ts", ["inspect", address, "--rpc", stand.rpc]);
  expect(inspect.stdout).toContain(`a Give by ${give.signer}, paid to ${PASTED}`);
  expect(craft<{ give: { core: string } }>(["open", address]).give.core).toBe("accepted");

  // The Hand's inbox received the give link with the words, from the giver's chat key.
  const arrived = craft<{ ok: boolean; envelopes: { kind: string; giveLink: string; text: string; replyTo: Hex; from: Hex }[] }>(["deliver-listen", "--n", String(hand.n), "--wait", "8000"]);
  expect(arrived.ok).toBe(true);
  const envelope = arrived.envelopes[0]!;
  expect(envelope.kind).toBe("give");
  expect(envelope.giveLink).toBe(address);
  expect(envelope.text).toBe(words);
  // The key file's private key is not in the delivered envelope or anywhere in the page's storage.
  expect(JSON.stringify(arrived)).not.toContain(file.privateKey.slice(2));
  expect((await storageText(page)).toLowerCase()).not.toContain(file.privateKey.slice(2).toLowerCase());

  // The raiser answers from the Hand's inbox key; the reply appears; the giver answers back.
  const answer = "Thank you! Please send the number here.";
  expect(raiser<{ ok: boolean }>(["reply", "--n", String(hand.n), "--to", envelope.replyTo, "--hand", hand.address, "--text", answer]).ok).toBe(true);
  const thread = page.getByTestId("give-thread");
  await expect(thread.locator('[data-from="raiser"]')).toContainText(answer, { timeout: 15_000 });
  const back = "Sent: +995 555 000 000, ask for Nino.";
  await page.getByTestId("give-reply-input").fill(back);
  await page.getByTestId("give-reply-send").click();
  await expect(thread.locator('[data-from="you"]').filter({ hasText: back })).toBeVisible();
  const both = craft<{ envelopes: { kind: string; text?: string }[] }>(["deliver-listen", "--n", String(hand.n), "--count", "2", "--wait", "8000"]);
  expect(both.envelopes.some((e) => e.kind === "note" && e.text === back)).toBe(true);

  // The answer stands on its history entry: away and Back finds it and its conversation, not the form.
  await page.getByTestId("shell-header").getByRole("link").first().click();
  await expect(page).not.toHaveURL(/\/give$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/give$/);
  await expect(page.getByTestId("give-thread").locator('[data-from="you"]').filter({ hasText: back })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("give-words")).toHaveCount(0);

  // After a reload the tab's link is gone: the entry leads to the answer's own page, and the
  // answer is a row of the answers' own list, /my/given.
  await page.reload();
  await expect(page).toHaveURL(/\/my\/given\/[0-9a-f-]{36}$/, { timeout: 20_000 });
  await expect(page.getByTestId("my-given-page")).toHaveAttribute("data-value", address);
  await page.goto("/my/given");
  const mine = page.locator(`[data-testid="my-given-item"][data-value="${address}"]`);
  await expect(page.getByTestId("my-given-list")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Your answers");
  // The list of raised Hands is another screen and does not repeat the answer.
  await expect(page.getByTestId("my-list")).toHaveCount(0);
  await expect(mine).toHaveAttribute("data-delivery", "delivered");
  await expect(mine).toContainText(words);
  // In the list an answer is one row, saying how many messages came back; the row opens its page.
  await expect(mine.getByTestId("my-given-replies")).toHaveAttribute("data-value", "1", { timeout: 20_000 });
  await mine.getByRole("link").click();
  await expect(page).toHaveURL(/\/my\/given\/[0-9a-f-]{36}$/);
  const own = page.getByTestId("my-given-page");
  await expect(own).toHaveAttribute("data-value", address);
  // This test reads with the lens on, where the answer's link stands as its proof.
  await expect(own.getByRole("button", { name: "Copy link" })).toBeVisible();
  // And the salt of the words, kept on this device only: with the words it opens the Give's
  // dataHash, and the raiser's inbox never received it.
  const salt = (await own.getByTestId("my-given-salt").getAttribute("data-value")) as Hex;
  expect(salt).toMatch(/^0x[0-9a-f]{64}$/);
  expect(isAnswerOf(give.dataHash, words, salt)).toBe(true);
  expect(JSON.stringify(arrived).toLowerCase()).not.toContain(salt.slice(2));
  const kept = own.getByTestId("my-given-thread");
  await expect(kept.locator('[data-from="raiser"]')).toContainText(answer, { timeout: 20_000 });
  await expect(kept.locator('[data-from="you"]').filter({ hasText: back })).toBeVisible();

  // The same link opened again: /give says this device already answered it.
  await page.goto(hand.address);
  await page.getByTestId("hand-give").click();
  await expect(page.locator('[data-value="answered-before"]')).toBeVisible({ timeout: 20_000 });
});

test("dev account 4 as the wallet: it confirms and receives", async ({ page }) => {
  const hand = fixtures.hidden;
  await openGive(page, hand.address);
  await page.getByTestId("give-words").fill("I helped a friend with exactly this permit last spring.");
  await page.getByRole("radio", { name: "Me", exact: true }).click();
  await pickDevAccount(page, 4);
  const me = account(4).address;
  await expect(page.getByTestId("give-payee-choice")).toHaveAttribute("data-value", me);
  await page.getByTestId("give-swipe").click({ delay: HOLD_PRESS_MS });
  await expect(page.getByTestId("give-delivered")).toHaveAttribute("data-value", "1/1", { timeout: 20_000 });
  const address = await produced(page);
  const give = raiser<GiveOf>(["give-of", address]);
  expectSealedDataHash(give);
  expect(give.signer).toBe(me);
  expect(give.payee).toBe(me);
  expect(give.wrapped6492).toBe(false);
  expect(craft<{ give: { core: string } }>(["open", address]).give.core).toBe("accepted");
});

test("whoever makes a link and then goes Back passes on and answers from the link they came by, never from their own", async ({ page, context }) => {
  test.setTimeout(120_000);
  await allowClipboard(context);
  const hand = fixtures.twoShakes;
  type Opened = { ok: boolean; route: { payee: Address | null; marginBps: number }[] };
  const came = craft<Opened>(["open", hand.address]).route;
  // The Hand's route shows the raiser first, then everyone who passed it on.
  const arrived = String(came.length + 1);
  await page.goto(hand.address);
  await expect(page.getByTestId("hand-route")).toHaveAttribute("data-value", arrived);

  /** Presses "Someone I know", keeps nothing and names PASTED; resolves with what the made screen copies. */
  const pass = async (): Promise<string> => {
    await page.getByTestId("hand-shake").click();
    await page.getByRole("radio", { name: "Someone else" }).click();
    await page.getByLabel("The address", { exact: true }).fill(PASTED);
    await page.getByTestId("shake-swipe").click();
    await expect(page.getByTestId("shake-read-back")).toHaveAttribute("data-shakes", String(came.length + 1), { timeout: 20_000 });
    await way(page, "short-long");
    const made = (await linkIn(page.getByTestId("short-long-row"))).trim();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("short-long-row")).toHaveCount(0);
    return made;
  };
  // The made screen hands on the new link: one more place on the route, the one just made.
  const own = [...came, expect.objectContaining({ payee: PASTED, marginBps: 0 })];
  const first = await pass();
  expect(craft<Opened>(["open", first]).route).toEqual(own);

  // Back on the Hand: the route is the one the person arrived by.
  await page.goBack();
  await expect(page.getByTestId("hand-card")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("hand-route")).toHaveAttribute("data-value", arrived);
  // A second link starts from there too, beside the first one and not on top of it.
  expect(craft<Opened>(["open", await pass()]).route).toEqual(own);
  // Forward and Back again: the made screen still has its own link.
  await page.goBack();
  await page.goForward();
  await expect(page.getByTestId("shake-read-back")).toHaveAttribute("data-shakes", String(came.length + 1), { timeout: 20_000 });
  await page.goBack();

  // "Me": the answer holds nobody the person did not come through.
  await page.getByTestId("hand-give").click();
  await page.getByTestId("give-words").fill("I can do it myself.");
  await page.getByRole("radio", { name: "Me", exact: true }).click();
  await pickDevAccount(page, 4);
  await page.getByTestId("give-swipe").click({ delay: HOLD_PRESS_MS });
  await expect(page.getByTestId("give-delivered")).toHaveAttribute("data-value", "1/1", { timeout: 20_000 });
  expect(craft<Opened>(["open", await produced(page)]).route).toEqual(came);

  // Their own new link, opened as a link, is shown as it is.
  await page.goto(first);
  await expect(page.getByTestId("hand-route")).toHaveAttribute("data-value", String(came.length + 2));
});

test("two hands opened in one tab: Back to the first one's answer shows it under its own hand, and what is written there goes to its own raiser", async ({ page }) => {
  test.setTimeout(120_000);
  const { unlisted: first, public: other } = fixtures;
  await page.goto(first.address);
  await page.getByTestId("hand-give").click();
  await page.getByTestId("give-words").fill("My neighbour lets one, two streets from you.");
  await page.getByRole("radio", { name: "Someone else" }).click();
  await page.getByLabel("The address", { exact: true }).fill(PASTED);
  await page.getByTestId("give-swipe").click({ delay: HOLD_PRESS_MS });
  await expect(page.getByTestId("give-delivered")).toHaveAttribute("data-value", "1/1", { timeout: 20_000 });
  const answer = await produced(page);

  await openInTab(page, other.address);
  await page.getByTestId("hand-give").click();
  await page.getByTestId("give-words").fill("I have one, row B.");
  await page.goBack();
  await expect(page.getByTestId("hand-card")).toBeVisible();
  await backTo(page, "/give");

  await expect(page.getByTestId("give-thread")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator(".ah-hand")).toContainText(first.title);
  await expect(page.locator(".ah-hand")).not.toContainText(other.title);
  expect(await produced(page)).toBe(answer);
  const contact = "Call Nino, +995 555 010 203.";
  await page.getByTestId("give-reply-input").fill(contact);
  await page.getByTestId("give-reply-send").click();
  await expect(page.getByTestId("give-thread").locator('[data-from="you"]').filter({ hasText: contact })).toBeVisible();
  const inbox = (hand: Fixture) => craft<{ envelopes: { text?: string }[] }>(["deliver-listen", "--n", String(hand.n), "--count", "50", "--wait", "5000"]).envelopes.map((envelope) => envelope.text);
  await expect.poll(() => inbox(first), { timeout: 30_000 }).toContain(contact);
  expect(inbox(other)).not.toContain(contact);
});

test("on one's own link of a public hand, opened anew, \"Me\" answers from the link the person had come by, and the page never says it reached them through themselves", async ({ page, context, browser }) => {
  test.setTimeout(150_000);
  await allowClipboard(context);
  type Opened = { ok: boolean; route: { payee: Address | null; marginBps: number }[] };
  const me = account(4).address;
  const keeps = async (on: Page, who: number): Promise<string> => {
    await on.getByTestId("hand-shake").click();
    await expect(on.getByTestId("shake-swipe")).toBeVisible({ timeout: 20_000 });
    await pickDevAccount(on, who);
    await on.getByTestId("shake-margin-chip").filter({ hasText: "5" }).first().click();
    await on.getByRole("radio", { name: "Me", exact: true }).click();
    await on.getByTestId("shake-swipe").click();
    await expect(on.getByTestId("shake-read-back")).toBeVisible({ timeout: 30_000 });
    return (await linkIn(on.getByTestId("shake-copy"))).trim();
  };
  // Somebody passes a public hand on: an open short link, nothing after "#".
  const first = await browser.newContext({ baseURL: stand.site! });
  await allowClipboard(first);
  const sender = await first.newPage();
  await sender.goto(fixtures.public.address);
  const came = await keeps(sender, 5);
  expect(came).not.toContain("#");
  await first.close();

  // The person comes by it, passes the hand on keeping 5% for themselves, and closes the page.
  await page.goto(came);
  await expect(page.getByTestId("hand-route")).toBeVisible({ timeout: 20_000 });
  const places = Number(await page.getByTestId("hand-route").getAttribute("data-value"));
  const own = await keeps(page, 4);
  await page.close();

  // Later they open the link from their own post.
  const later = await context.newPage();
  await later.goto(own);
  await expect(later.getByTestId("hand-route")).toHaveAttribute("data-value", String(places + 1), { timeout: 20_000 });
  await expect(later.getByTestId("kit-route-you")).toBeVisible();
  await expect(later.getByTestId("kit-route-through")).toHaveCount(0);
  await later.getByTestId("hand-give").click();
  await later.getByTestId("give-words").fill("I can do it myself after all.");
  await later.getByRole("radio", { name: "Me", exact: true }).click();
  if (!(await later.getByTestId("shell-person-open").first().isVisible())) await pickDevAccount(later, 4);
  await later.getByTestId("give-swipe").click({ delay: HOLD_PRESS_MS });
  await expect(later.getByTestId("give-delivered")).toHaveAttribute("data-value", "1/1", { timeout: 30_000 });
  const { route } = craft<Opened>(["open", await produced(later)]);
  expect(route).toHaveLength(places - 1);
  expect(route.at(-1)).toMatchObject({ payee: account(5).address, marginBps: 500 });
  expect(route.some(({ payee }) => payee?.toLowerCase() === me.toLowerCase())).toBe(false);
});

test("an account not set up yet: the set-up sentence, a wrapped answer Core accepts with the setup and refuses bare", async ({ page }) => {
  const hand = fixtures.public;
  await openGive(page, hand.address);
  await page.getByRole("radio", { name: "Me", exact: true }).click();
  await pickDevAccount(page, NOT_SET_UP);
  // The attribute is empty until the account is chosen: wait for it before reading.
  await expect(page.getByTestId("give-payee-choice")).not.toHaveAttribute("data-value", "");
  const payee = (await page.getByTestId("give-payee-choice").getAttribute("data-value")) as Address;
  // An answer is its first line: with none the swipe waits (screens/give/index.tsx).
  await expect(page.getByTestId("give-swipe")).toBeDisabled();
  await expect(page.locator("#give-swipe-note")).toHaveText("Write your answer first.");
  await page.getByTestId("give-words").fill("I can translate it by Friday.");
  await page.getByTestId("give-swipe").click({ delay: HOLD_PRESS_MS });
  await expect(page.getByTestId("give-setup-band")).toHaveText(
    "Your account isn't set up on this network yet. That's fine: it gets set up when the raiser thanks you.",
    { timeout: 20_000 },
  );
  const address = await produced(page);
  const give = raiser<GiveOf>(["give-of", address]);
  expectSealedDataHash(give);
  expect(give.signer).toBe(payee);
  expect(give.payee).toBe(payee);
  const opened = craft<{ give: { wrapped6492: boolean; deployed: boolean; core: string; coreWithSetup: string } }>(["open", address]);
  expect(opened.give.wrapped6492).toBe(true);
  expect(opened.give.deployed).toBe(false);
  expect(opened.give.coreWithSetup).toBe("accepted");
  expect(opened.give.core).not.toBe("accepted");
  expect(opened.give.core).toBe("InvalidGiverSig");
});

test("a Hand with no reward: said by the answer and by where the money would land, and answered to a pasted address", async ({ page }) => {
  const hand = fixtures.noReward;
  await openGive(page, hand.address);
  await expect(page.getByText("This hand carries no reward: a thank-you only.")).toBeVisible();
  await expect(page.getByText("There is no reward now. If the raiser adds one before thanking, it lands here.")).toBeVisible();
  await page.getByTestId("give-words").fill("Count me in for Thursday, I play at that level.");

  // An answer always names someone: "Me" or an address, and no key is made for the money.
  const payeeSection = page.locator("#give-payee");
  await expect(payeeSection.getByRole("radio")).toHaveText(["Me", "Someone else"]);
  // With no account nothing is chosen: "Me" is the way to log in, with no second button under it.
  await expect(payeeSection.getByRole("radio", { checked: true })).toHaveCount(0);
  await expect(payeeSection.getByRole("button")).toHaveCount(0);
  await expect(page.getByTestId("give-swipe")).toBeDisabled();
  await payeeSection.getByRole("radio", { name: "Someone else" }).click();
  await page.getByLabel("The address", { exact: true }).fill(PASTED);
  await expect(page.getByTestId("give-payee-choice")).toHaveAttribute("data-value", PASTED);
  // The arrow keys reach "Me" without pressing it: no window to log in opens, and the address
  // stays the choice.
  await payeeSection.getByRole("radio", { name: "Someone else" }).press("ArrowLeft");
  await expect(payeeSection.getByRole("radio", { name: "Me", exact: true })).toBeFocused();
  await expect(payeeSection.getByRole("radio", { name: "Someone else" })).toBeChecked();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByTestId("give-swipe")).toBeEnabled();
  await page.getByTestId("give-swipe").click({ delay: HOLD_PRESS_MS });
  await expect(page.getByTestId("give-delivered")).toHaveAttribute("data-value", "1/1", { timeout: 20_000 });
  const address = await produced(page);
  // Delivered, the screen offers no link to send by hand: the people a hand brings together do
  // not know each other. The link stands under the lens, as the answer's own proof.
  await expect(page.getByTestId("give-delivered")).toHaveText("Delivered");
  // The screen is the hand the answer went to and the conversation: the hand's own words are its one
  // heading, and nothing of the form stays over what was sent.
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  await expect(page.getByRole("heading", { level: 1 })).not.toHaveText("I can help");
  await expect(page.locator('[data-testid="kit-route"] [data-role="giver"]')).toContainText("You answered");
  await expect(page.getByTestId("give-copy")).toHaveAttribute("data-open", "false");
  await expect(page.getByTestId("give-copy").getByRole("button")).toHaveCount(0);
  await expect(page.getByTestId("give-qr")).toHaveCount(0);
  await expect(page.getByText(address)).toHaveCount(0);
  // The card of this answer among "Your answers" offers none either.
  await page.goto("/my/given");
  const mine = page.locator(`[data-testid="my-given-item"][data-value="${address}"]`);
  await expect(mine).toHaveAttribute("data-delivery", "delivered", { timeout: 20_000 });
  await mine.getByRole("link").click();
  const own = page.getByTestId("my-given-page");
  await expect(own).toHaveAttribute("data-delivery", "delivered");
  await expect(own.getByRole("button", { name: "Copy link" })).toHaveCount(0);
  await expect(own.getByText(address)).toHaveCount(0);

  const give = raiser<GiveOf>(["give-of", address]);
  expectSealedDataHash(give);
  expect(give.payee).toBe(PASTED);
  expect(craft<{ give: { core: string } }>(["open", address]).give.core).toBe("accepted");
});

test("back from a social login: the answer typed before it is in the field again, for that Hand only, and the keys are gone", async ({ page }) => {
  // The stand has no Privy (its configurations carry no `privy`), so the page cannot leave for a
  // provider by itself and its own write (link-carry.ts, as the page leaves with Privy's window
  // open) does not run here; apps/web/tests/guards/carry.test.ts covers that write. Here the two
  // keys are put in the tab's session storage in the shape it writes, and the page comes back as
  // the provider sends it: a fresh load of /give with Privy's code and state in the query.
  const hand = fixtures.twoShakes;
  await openGive(page, hand.address);
  const words = "Typed before logging in: I can introduce you to the clinic's head nurse.\nShe answers by Friday.";
  await page.getByTestId("give-words").fill(words);
  const returning = "/give?privy_oauth_code=one-time&privy_oauth_state=st&privy_oauth_provider=twitter";
  const mark = hand.address.indexOf("#");
  const keys = { before: hand.address.slice(0, mark), fragment: hand.address.slice(mark + 1), chainId: stand.chainId, core: stand.core.toLowerCase(), words };
  const leave = (handId: string) =>
    page.evaluate(
      ({ before, fragment, chainId, core, words, handId }) => {
        const at = Date.now();
        sessionStorage.setItem("ahand-link-carry", JSON.stringify({ before, fragment, via: "address", path: "/give", hand: false, at }));
        sessionStorage.setItem("ahand-give-draft", JSON.stringify({ chainId, core, handId, text: words, at }));
      },
      { ...keys, handId },
    );
  const left = () => page.evaluate(() => [sessionStorage.getItem("ahand-link-carry"), sessionStorage.getItem("ahand-give-draft")]);

  await leave(hand.handId);
  await page.goto(returning);
  await expect(page.getByTestId("give-words")).toHaveValue(words, { timeout: 20_000 });
  // The count follows the text; in the calm view it shows only near the limit, as on /raise.
  await expect(page.locator("#give-words-count")).toHaveText(`${Array.from(words).length} of 280 characters`);
  await expect(page.locator("#give-words-count")).toBeHidden();
  expect(await left()).toEqual([null, null]);

  // A draft written for another Hand: the link comes back, the field stays empty.
  await leave(String(BigInt(hand.handId) + 1000n));
  await page.goto(returning);
  await expect(page.locator(".ah-hand")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("give-words")).toHaveValue("");
  expect(await left()).toEqual([null, null]);

  // A load that is not the way back from a social login: both keys erased, nothing restored.
  await leave(hand.handId);
  await page.goto("/give");
  // With no link in the tab, /give hands over to the Hand view on "/", which says so.
  await expect.poll(() => page.evaluate(() => window.location.pathname), { timeout: 20_000 }).toBe("/h/");
  await expect(page.getByTestId("give-words")).toHaveCount(0);
  expect(await left()).toEqual([null, null]);
});

test("who passed it to me: the last pass's payee is one chip away, a one-time key confirms, and Core pays that address; a pass that named nobody offers no such chip", async ({ page }) => {
  const hand = fixtures.twoShakes;
  const passer = getAddress(hand.passes![0]!.payee!);
  // After the second pass, which named nobody: no chip of the passer's.
  await openGive(page, hand.address);
  await expect(page.getByRole("radio", { name: "Me", exact: true })).toBeVisible();
  await expect(page.getByRole("radio", { name: "Who passed it to me" })).toHaveCount(0);

  // After the first pass, which named its payee: the chip names that address, with nothing to paste.
  await openGive(page, hand.passedOnce!);
  await page.getByTestId("give-words").fill("A friend of mine fixes M3 shutters in Tbilisi; I can introduce you.");
  await page.getByRole("radio", { name: "Who passed it to me" }).click();
  await expect(page.getByTestId("give-payee-choice")).toHaveAttribute("data-value", passer);
  await expect(page.locator("#give-payee .ah-payee p")).toHaveText(["If they thank you, the money goes to the address named by whoever passed this hand to you."]);
  await expect(page.getByLabel("The address", { exact: true })).toHaveCount(0);

  await page.getByTestId("give-swipe").click({ delay: HOLD_PRESS_MS });
  await expect(page.getByTestId("give-delivered")).toHaveAttribute("data-value", "1/1", { timeout: 20_000 });
  const address = await produced(page);
  const give = raiser<GiveOf>(["give-of", address]);
  expect(give.payee).toBe(passer);
  const calldata = runProgram("tools/ahand.ts", ["thank-calldata", address, "--rpc", stand.rpc], { allowFailure: true });
  expect(calldata.code, calldata.stderr || calldata.stdout).toBe(0);
  expect(craft<{ give: { core: string } }>(["open", address]).give.core).toBe("accepted");
});

test("with the relay stopped: the fallback sentence and a copyable give address; started again, the outbox delivers it", async ({ page, context }) => {
  const hand = fixtures.twoShakes;
  await allowClipboard(context);
  stopService(slot, "relay");
  try {
    await openGive(page, hand.address);
    await page.getByRole("radio", { name: "Someone else" }).click();
    await page.getByLabel("The address", { exact: true }).fill(PASTED);
    await page.getByTestId("give-words").fill("The repair shop on Rustaveli fixes Leicas.");
    await page.getByTestId("give-swipe").click({ delay: HOLD_PRESS_MS });
    await expect(page.getByTestId("give-fallback")).toContainText(
      "We couldn't reach them directly. Send this back to whoever sent you the link — each person knows the one before.",
      { timeout: 20_000 },
    );
    const address = await produced(page);
    await page.getByTestId("give-copy").getByRole("button", { name: "Copy link" }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(address);
    await way(page, "give-qr");
    const code = page.locator("[data-qr-dense]");
    await expect(code).toBeVisible();
    // On the narrowest phone the code stays whole on the screen.
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: 320, height: size.height });
    await expect(code).toHaveAttribute("data-qr-dense", "false");
    const drawn = (await code.locator("svg").boundingBox())!;
    expect(drawn.x).toBeGreaterThanOrEqual(0);
    expect(drawn.x + drawn.width).toBeLessThanOrEqual(320);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    await page.setViewportSize(size);
    expect(craft<{ give: { core: string } }>(["open", address]).give.core).toBe("accepted");
    expectSealedDataHash(raiser<GiveOf>(["give-of", address]));

    startService(slot, "relay");
    // No press: the outbox retries on its own while the page is open.
    await expect(page.getByTestId("give-delivered")).toHaveAttribute("data-value", "1/1", { timeout: 40_000 });
    const arrived = craft<{ ok: boolean; envelopes: { kind: string; giveLink: string }[] }>(["deliver-listen", "--n", String(hand.n), "--wait", "8000"]);
    expect(arrived.ok).toBe(true);
    expect(arrived.envelopes[0]!.giveLink).toBe(address);
  } finally {
    try {
      startService(slot, "relay");
    } catch {
      // already running
    }
  }
});

test("a link that names no inbox: the answer goes by hand, and the device still keeps its words and salt on the answer's own page", async ({ page }) => {
  // The link was written without the Hand's description, so it names no inbox: nothing is sent and
  // no outbox entry is made. The giver's own record keeps what proves the words.
  const hand = fixtures.lost;
  await openGive(page, hand.address);
  const words = "Dr Ana Kapanadze, two streets from Rustaveli; she speaks English.";
  // It goes whole, through the people on the way: the form does not say that the details wait or stay with the giver.
  await expect(page.locator("#give-words-hint")).toBeEmpty();
  await page.getByTestId("give-words").fill(words);
  await page.getByRole("radio", { name: "Someone else" }).click();
  await page.getByLabel("The address", { exact: true }).fill(PASTED);
  await page.getByTestId("give-swipe").click({ delay: HOLD_PRESS_MS });
  await expect(page.getByTestId("give-fallback")).toBeVisible({ timeout: 20_000 });
  const address = await produced(page);
  const give = raiser<GiveOf>(["give-of", address]);
  expectSealedDataHash(give);

  // After a reload the tab forgets the answer; the device does not: its own page, with the salt
  // under the lens, opens the Give's dataHash with the words.
  await lensOn(page);
  await page.reload();
  await expect(page).toHaveURL(/\/my\/given\/[0-9a-f-]{36}$/, { timeout: 20_000 });
  const own = page.getByTestId("my-given-page");
  await expect(own).toHaveAttribute("data-value", address);
  await expect(own).toHaveAttribute("data-delivery", "by-hand");
  await expect(own).toContainText(words);
  const salt = (await own.getByTestId("my-given-salt").getAttribute("data-value")) as Hex;
  expect(salt).toMatch(/^0x[0-9a-f]{64}$/);
  expect(isAnswerOf(give.dataHash, words, salt)).toBe(true);
  await expect(own.getByRole("button", { name: "Copy link" })).toBeVisible();

  // And it is a row of the answers' own list.
  await page.goto("/my/given");
  const row = page.locator(`[data-testid="my-given-item"][data-value="${address}"]`);
  await expect(row).toHaveAttribute("data-delivery", "by-hand", { timeout: 20_000 });
  await expect(row).toContainText(words);
  await expect(row).toContainText("By hand");
});

test("a Hand with no reward and no chat: that there is no reward is still said by the answer", async ({ page }) => {
  await openGive(page, craft<{ address: string }>(["raise", "--reward", "0", "--without-description"]).address);
  await expect(page.locator("#give-words-hint")).toHaveText("This hand carries no reward: a thank-you only.");
});

test("an answer put in whole after a press on the empty details loses nothing, and waits for its first line", async ({ page, context }) => {
  await allowClipboard(context);
  await openGive(page, fixtures.twoShakes.address);
  await page.getByRole("radio", { name: "Someone else" }).click();
  await page.getByLabel("The address", { exact: true }).fill(PASTED);
  // One paragraph, longer than a first line may be, with what matters most at its end.
  const answer = `${"I know a man in the old town who repairs exactly these recorders. ".repeat(12)}Ask for Amina, stall 14.`;
  const first = page.getByTestId("give-words");
  const details = page.getByTestId("give-gist");
  const paste = async (text: string) => {
    if (WEBKIT) {
      // No clipboard of the system's to paste from here (lib/clipboard.ts): the page is told of the paste itself.
      await page.evaluate((copied) => {
        const clipboardData = new DataTransfer();
        clipboardData.setData("text/plain", copied);
        document.activeElement!.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
      }, text);
      return;
    }
    await page.evaluate((copied) => navigator.clipboard.writeText(copied), text);
    await page.keyboard.press("ControlOrMeta+V");
  };
  const ways = [() => paste(answer)];
  // An Android keyboard puts its clipboard in as typing.
  if (!WEBKIT) ways.push(() => page.keyboard.insertText(answer));
  for (const put of ways) {
    await details.fill("");
    await first.fill("");
    await details.click();
    await expect(first).toBeFocused();
    await put();
    await expect.poll(async () => (await first.inputValue()) + (await details.inputValue())).toBe(answer);
    await expect(page.locator("#give-swipe-note")).toBeVisible();
    await expect(page.getByTestId("give-swipe")).toBeDisabled();
  }
  // Short enough for an empty first line, too long for what is left of one already begun.
  await details.fill("");
  await first.fill("I know him.");
  await paste(answer.slice(-275));
  await expect.poll(async () => (await first.inputValue()) + (await details.inputValue())).toBe(`I know him.${answer.slice(-275)}`);
});

test("the answer in sections: one level-one heading bound to its field, the money's question asked once, the strip says where the money lands and moves, and the Hand stands beside on a wide screen", async ({ page }) => {
  await openGive(page, fixtures.twoShakes.address);

  // The page's question is its heading, and still the field's label.
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("How can you help?");
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  await expect(page.getByLabel("How can you help?")).toHaveAttribute("data-testid", "give-words");

  // Who gets the thanks is asked once: the section's heading names the choices.
  await expect(page.getByText("Who gets the thanks?")).toHaveCount(1);
  await expect(page.getByRole("group", { name: "Who gets the thanks?" })).toBeVisible();

  // The strip says what is chosen, from any place on the screen.
  const strip = page.getByTestId("give-nav");
  const payeeSection = strip.locator('[data-section="give-payee"]');
  await expect(payeeSection).toHaveText(/Thanks go to\s*not chosen/);
  // What the swipe waits for, one reason at a time: the first line, then who gets the thanks.
  await expect(page.locator("#give-swipe-note")).toHaveText("Write your answer first.");
  // A press in the empty block starts in the first line.
  await page.getByTestId("give-gist").click();
  await expect(page.getByTestId("give-words")).toBeFocused();
  // Details with no first line: the line over the button names the first line, and pressing it puts the caret there.
  await page.getByTestId("give-gist").fill("The one with the green door.");
  await expect(page.locator("#give-swipe-note")).toHaveText("Write the first line too, above the details. The raiser sees it first.");
  await page.locator("#give-swipe-note").click();
  await expect(page.getByTestId("give-words")).toBeFocused();
  await page.getByTestId("give-gist").fill("");
  await page.getByTestId("give-words").fill("Ask at the bakery on the corner.");
  await expect(page.locator("#give-swipe-note")).toHaveText("Choose who gets the thanks first.");
  await page.getByRole("radio", { name: "Someone else" }).click();
  await page.getByLabel("The address", { exact: true }).fill(PASTED);
  await expect(payeeSection).toContainText(`${PASTED.slice(0, 6)}…${PASTED.slice(-4)}`);
  await expect(page.locator("#give-swipe-note")).toHaveCount(0);

  // Pressing an item moves there and gives it the focus, and writes nothing to the address. Pressed
  // by the mouse where it stands, as a person does: the test's own `click` first scrolls to the
  // pinned item, though it is in sight, and that scroll cuts the page's glide short.
  const item = (await payeeSection.boundingBox())!;
  await page.mouse.click(item.x + item.width / 2, item.y + item.height / 2);
  await expect(page.locator("#give-payee")).toBeFocused();
  await expect(payeeSection).toHaveAttribute("aria-current", "true");
  expect(new URL(page.url()).hash).toBe("");
  await expect.poll(() => page.evaluate(() => Math.round(document.getElementById("give-payee")!.getBoundingClientRect().top))).toBeLessThan(90);

  // On a phone the Hand follows the sections and the strip leads to it.
  const hand = strip.locator('[data-section="give-hand"]');
  if (page.viewportSize()!.width < 1100) {
    await expect(hand).toBeVisible();
    const narrow = await page.evaluate(() => [document.getElementById("give-payee")!.getBoundingClientRect().left, document.getElementById("give-hand")!.getBoundingClientRect().left]);
    expect(narrow[1]).toBe(narrow[0]);
  }

  // From 1100 px it stands beside them and the strip has no item for it. With the last section
  // at the window's top, a short one in a short window, the side still stands whole under the strip.
  await page.setViewportSize({ width: 1280, height: 620 });
  await expect(hand).toBeHidden();
  await payeeSection.click();
  await expect(page.locator("#give-payee")).toBeFocused();
  await expect.poll(() => page.evaluate(() => Math.round(document.getElementById("give-payee")!.getBoundingClientRect().top))).toBeLessThan(90);
  const wide = await page.evaluate(() => {
    const box = (id: string) => document.getElementById(id)!.getBoundingClientRect();
    const strip = document.querySelector('[data-testid="give-nav"]')!.getBoundingClientRect();
    return { payeeRight: box("give-payee").right, handLeft: box("give-hand").left, handTop: box("give-hand").top, stripBottom: strip.bottom };
  });
  expect(wide.handLeft).toBeGreaterThan(wide.payeeRight);
  expect(wide.handTop).toBeGreaterThanOrEqual(wide.stripBottom);
});
