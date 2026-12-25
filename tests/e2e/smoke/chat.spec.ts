/**
 * The conversation between the raiser and a giver, in two real browsers (two devices) against a
 * real local chain and relay. Each test raises its own Hand, has a giver answer it through
 * /give, and then breaks one thing a conversation must survive:
 *
 *   STAND_SLOT=5 bunx playwright test tests/e2e/smoke/chat.spec.ts
 *
 * - a reload on each side, and messages written within one second: the same order on both sides;
 * - a relay that kept nothing (the stand's relay keeps events in memory: stopped and started, it
 *   has none): each side still has the other's messages, from its own device;
 * - the relay away while the raiser writes: the message waits with its mark, and goes by itself
 *   when the relay is back, also across a reload with nobody in;
 * - the same words twice, and words typed while the message before is on its way;
 * - two tabs of the raiser;
 * - a device whose clock is minutes ahead or behind: the order and the marks do not depend on it;
 * - a relay slow to acknowledge: one message on the other side, not two;
 * - a connection that goes silent without closing (the page's WebSocket is routed through the
 *   test, which stops carrying it): the page asks for a sign of life when it wakes, connects
 *   again, and the message arrives;
 * - a thanked Hand: the conversation stays, and both can still write;
 * - the raiser's page reloaded with nobody in, and with another account in: the device holds no
 *   words (its whole store is read back and searched), the page says how many messages it keeps,
 *   and the raiser's confirmation brings everything back;
 * - logging out: the same, at once and in the same tab, and the tab stops reading the inbox;
 * - a chain slow to answer: an answer Core accepted on an earlier visit shows its conversation at
 *   once while Core is asked again, with nothing to act on until Core has answered.
 * - hook, reply, gist: the answer's hook goes with the Give, the raiser's reply is signed by the
 *   Hand's reply key (told once what it gives), the giver's device checks it, keeps it across a
 *   reload and saves it as a file, and only then offers the gist;
 * - thanked without a word of reply: the giver can send the gist, and it reaches the raiser who paid;
 * - a Hand outside Signals' measure: the giver is told before answering that there is no
 *   Down, the reply is not signed, and the gist is the giver's to send anyway;
 * - a Hand with no reward: the raiser is told a reply can bring a Down, for the helper may price
 *   it by the whole reward once the raiser adds to it, the helper that it has none with weight now,
 *   and the gist goes once the raiser replies, as the giver was told.
 */
import { approveCall, checkReply, fundCall } from "@ahand/sdk";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { createWalletClient, http, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";

import { account, pickDevAccount } from "../lib/accounts";
import { deviceAll, devicePut, handKey } from "../lib/feat-my/store";
import { lensOn } from "../lib/lens";
import { jump, rpc } from "../lib/rpc";
import { readStand, runProgram, standSlot, startService, stopService, tokenOf } from "../lib/stand";
import { HOLD_PRESS_MS } from "../lib/ways";


const slot = standSlot();
const STAND = ["--slot", String(slot)];

interface MyRaise {
  handId: string;
  chainId: number;
  core: string;
  raiser: string;
  book: string;
  n: number;
  mode: "unlisted" | "hidden" | "public";
  title: string;
  content: string;
  salt?: string;
  address: string;
}

function myRaise(...args: string[]): MyRaise {
  return JSON.parse(runProgram("tests/e2e/lib/feat-my/raise.ts", [...args, ...STAND]).stdout) as MyRaise;
}

const PASTED = account(7).address;
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 };

/** The raiser's device: the Hand in its store, account 1 in, its page open and unlocked. */
async function raiserOpens(page: Page, raised: MyRaise): Promise<void> {
  await page.goto("/my/raised");
  await devicePut(page, [
    { store: "books", value: { raiser: raised.raiser.toLowerCase(), book: raised.book, next: raised.n + 1, repeats: true } },
    {
      store: "hands",
      value: {
        intent: `chat-${raised.handId}`,
        raiser: raised.raiser.toLowerCase(),
        chainId: raised.chainId,
        core: raised.core,
        book: raised.book,
        n: raised.n,
        mode: raised.mode,
        title: raised.title,
        content: raised.content,
        ...(raised.salt ? { salt: raised.salt } : {}),
        hand: handKey(raised.chainId, raised.core, raised.handId),
        handId: raised.handId,
        status: "up",
      },
    },
  ]);
  await raiserIn(page, raised);
}

/** The Hand's page with account 1 in: the lock opens by itself for the stand's accounts. */
async function raiserIn(page: Page, raised: MyRaise): Promise<void> {
  await page.goto(`/my/raised/${raised.handId}`);
  await pickDevAccount(page, 1);
  await expect(page.getByTestId("my-unlock")).toHaveAttribute("data-value", "unlocked", { timeout: 20_000 });
}

/** A giver opens the link, answers to a pasted address, and waits until the relay has the answer. */
async function giverAnswers(page: Page, address: string, words: string, gist?: string): Promise<void> {
  await giverOpens(page, address);
  await giverSends(page, words, gist);
}

/** A giver opens the link and comes to the answer's form. */
async function giverOpens(page: Page, address: string): Promise<void> {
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
}

/** Switches a page's language from the header (for the kept pictures only). */
async function speak(page: Page, lang: "en" | "ru"): Promise<void> {
  await page.getByTestId("shell-lang").click();
  await page.getByTestId(lang === "ru" ? "shell-lang-ru" : "shell-lang-en").click();
  await expect(page.getByTestId("shell-lang")).toHaveAttribute("data-value", lang);
}

/** The hook, the gist if any, a pasted address, the swipe; waits until the relay has the answer. */
async function giverSends(page: Page, words: string, gist?: string): Promise<void> {
  await page.getByTestId("give-words").fill(words);
  if (gist) await page.getByTestId("give-gist").fill(gist);
  await page.getByRole("radio", { name: "Someone else" }).click();
  await page.getByLabel("The address", { exact: true }).fill(PASTED);
  await page.getByTestId("give-swipe").click({ delay: HOLD_PRESS_MS });
  await expect(page.getByTestId("give-delivered")).toHaveAttribute("data-value", "1/1", { timeout: 20_000 });
}

async function giverSays(page: Page, text: string): Promise<void> {
  await page.getByTestId("give-reply-input").fill(text);
  await page.getByTestId("give-reply-send").click();
  await expect(page.locator('[data-testid="give-thread"], [data-testid="my-given-thread"]').locator('[data-from="you"]').filter({ hasText: text })).toHaveCount(1);
}

async function raiserSays(page: Page, text: string): Promise<void> {
  await page.getByTestId("my-reply-input").fill(text);
  await page.getByTestId("my-reply-send").click();
  await expect(page.getByTestId("my-thread").locator('[data-from="you"]').filter({ hasText: text })).toHaveCount(1);
}

/** The lines of a conversation as the screen has them, in order: "you: …" or "giver: …". */
async function linesOf(page: Page, testId: string): Promise<string[]> {
  return page.getByTestId(testId).locator("li").evaluateAll((items) =>
    items.map((li) => {
      const bubble = li.querySelector(".ah-chat__bubble")!.cloneNode(true) as HTMLElement;
      bubble.querySelectorAll(".sr-only, .ah-chat__meta").forEach((extra) => extra.remove());
      return `${li.getAttribute("data-from")}: ${bubble.textContent!.trim()}`;
    }),
  );
}

/** Moves a device's clock by `ms` from the machine's: every `Date.now()` the page reads. */
async function skew(context: BrowserContext, ms: number): Promise<void> {
  await context.addInitScript((offset) => {
    const real = Date.now.bind(Date);
    Date.now = () => real() + offset;
  }, ms);
}

async function two(browser: Browser, clocks: { raiser?: number; giver?: number } = {}): Promise<{ raiser: Page; giver: Page; contexts: BrowserContext[] }> {
  const a = await browser.newContext(PHONE);
  const h = await browser.newContext(PHONE);
  if (clocks.raiser) await skew(a, clocks.raiser);
  if (clocks.giver) await skew(h, clocks.giver);
  return { raiser: await a.newPage(), giver: await h.newPage(), contexts: [a, h] };
}

test.afterAll(() => {
  // Leave the slot's relay running whatever happened in the last test.
  try {
    startService(slot, "relay");
  } catch {
    // already running
  }
});

/** A started conversation: the giver's answer has reached the raiser's open, unlocked page. */
async function started(browser: Browser, baseURL: string, clocks: { raiser?: number; giver?: number } = {}): Promise<{ raised: MyRaise; raiser: Page; giver: Page; contexts: BrowserContext[] }> {
  const raised = myRaise();
  const { raiser, giver, contexts } = await two(browser, clocks);
  await raiserOpens(raiser, raised);
  await giverAnswers(giver, raised.address.replace(/^https?:\/\/[^/]+/, baseURL), ANSWER);
  await expect(raiser.getByTestId("my-thread").locator('[data-from="giver"]')).toHaveCount(1, { timeout: 20_000 });
  return { raised, raiser, giver, contexts };
}

const ANSWER = "A quiet room near the station.";
/** What the raiser reads, as the giver reads it: the sides swapped. */
const forGiver = (lines: string[]) => lines.map((line) => (line.startsWith("you: ") ? line.replace("you: ", "raiser: ") : line.replace("giver: ", "you: ")));
const marksOf = (page: Page, testId: string) => page.getByTestId(testId).locator("li").evaluateAll((items) => items.map((li) => li.getAttribute("data-state")));
const close = (contexts: BrowserContext[]) => Promise.all(contexts.map((context) => context.close()));

test("five messages stand in the order they were written on both sides, and after each side reloads", async ({ browser, baseURL }) => {
  const { raiser, giver, contexts } = await started(browser, baseURL!);
  // As fast as the screens allow: several of these are written within one second.
  await raiserSays(raiser, "Is it open before nine?");
  await expect(giver.getByTestId("give-thread").locator('[data-from="raiser"]')).toHaveCount(1, { timeout: 15_000 });
  await giverSays(giver, "From eight on weekdays.");
  await giverSays(giver, "Ten at the weekend.");
  await expect(raiser.getByTestId("my-thread").locator('[data-from="giver"]')).toHaveCount(3, { timeout: 15_000 });
  await raiserSays(raiser, "Then Monday it is.");
  await expect(giver.getByTestId("give-thread").locator('[data-from="raiser"]')).toHaveCount(2, { timeout: 15_000 });

  const raiserSees = [`giver: ${ANSWER}`, "you: Is it open before nine?", "giver: From eight on weekdays.", "giver: Ten at the weekend.", "you: Then Monday it is."];
  expect(await linesOf(raiser, "my-thread")).toEqual(raiserSees);
  expect(await linesOf(giver, "give-thread")).toEqual(forGiver(raiserSees));
  // Each side's messages the other wrote after are marked as seen; the last one is only sent.
  expect(await marksOf(raiser, "my-thread")).toEqual([null, "seen", null, null, "sent"]);
  expect(await marksOf(giver, "give-thread")).toEqual(["seen", null, "seen", "seen", null]);

  // The giver reloads: the answer's own page, with the whole conversation.
  await giver.reload();
  await expect(giver).toHaveURL(/\/my\/given\//, { timeout: 20_000 });
  await expect(giver.getByTestId("my-given-thread").locator("li")).toHaveCount(5, { timeout: 20_000 });
  expect(await linesOf(giver, "my-given-thread")).toEqual(forGiver(raiserSees));

  // The raiser reloads and comes back in.
  await raiser.reload();
  await pickDevAccount(raiser, 1);
  await expect(raiser.getByTestId("my-unlock")).toHaveAttribute("data-value", "unlocked", { timeout: 20_000 });
  await expect(raiser.getByTestId("my-thread").locator("li")).toHaveCount(5, { timeout: 20_000 });
  expect(await linesOf(raiser, "my-thread")).toEqual(raiserSees);
  await close(contexts);
});

test("the same words twice are two messages, words typed while one is on its way stay, and five quick ones keep their order after a reload", async ({ browser, baseURL }) => {
  const { raiser, giver, contexts } = await started(browser, baseURL!);
  // Typed and sent without waiting for the one before: the field is never cleared under the typing.
  const said = ["ok", "ok", "one", "two", "three"];
  for (const text of said) {
    await giver.getByTestId("give-reply-input").fill(text);
    await giver.getByTestId("give-reply-send").click();
  }
  const raiserSees = [`giver: ${ANSWER}`, ...said.map((text) => `giver: ${text}`)];
  await expect(raiser.getByTestId("my-thread").locator('[data-from="giver"]')).toHaveCount(6, { timeout: 15_000 });
  expect(await linesOf(raiser, "my-thread")).toEqual(raiserSees);
  expect(await linesOf(giver, "give-thread")).toEqual(forGiver(raiserSees));

  for (const text of ["yes", "yes"]) {
    await raiser.getByTestId("my-reply-input").fill(text);
    await raiser.getByTestId("my-reply-send").click();
  }
  await expect(giver.getByTestId("give-thread").locator('[data-from="raiser"]')).toHaveCount(2, { timeout: 15_000 });
  const both = [...raiserSees, "you: yes", "you: yes"];
  expect(await linesOf(raiser, "my-thread")).toEqual(both);
  expect(await linesOf(giver, "give-thread")).toEqual(forGiver(both));

  await raiser.reload();
  await pickDevAccount(raiser, 1);
  await expect(raiser.getByTestId("my-thread").locator("li")).toHaveCount(8, { timeout: 20_000 });
  expect(await linesOf(raiser, "my-thread")).toEqual(both);
  await giver.reload();
  await expect(giver.getByTestId("my-given-thread").locator("li")).toHaveCount(8, { timeout: 20_000 });
  expect(await linesOf(giver, "my-given-thread")).toEqual(forGiver(both));
  await close(contexts);
});

test("a relay that kept nothing: after both sides reload, each still has the other's messages", async ({ browser, baseURL }) => {
  const { raiser, giver, contexts } = await started(browser, baseURL!);
  await raiserSays(raiser, "Is it open before nine?");
  await expect(giver.getByTestId("give-thread").locator('[data-from="raiser"]')).toHaveCount(1, { timeout: 15_000 });
  await giverSays(giver, "From eight on weekdays.");
  await expect(raiser.getByTestId("my-thread").locator('[data-from="giver"]')).toHaveCount(2, { timeout: 15_000 });

  // The stand's relay keeps events in memory: stopped and started, it has none of them.
  stopService(slot, "relay");
  startService(slot, "relay");

  const raiserSees = [`giver: ${ANSWER}`, "you: Is it open before nine?", "giver: From eight on weekdays."];
  await giver.reload();
  await expect(giver).toHaveURL(/\/my\/given\//, { timeout: 20_000 });
  await expect(giver.getByTestId("my-given-thread").locator("li")).toHaveCount(3, { timeout: 20_000 });
  expect(await linesOf(giver, "my-given-thread")).toEqual(forGiver(raiserSees));
  // The list's row counts the raiser's messages from the device too. The answers this device sent
  // are a list of their own (/my/given), apart from the Hands raised on it.
  await giver.goto("/my/given");
  await expect(giver.getByTestId("my-given-replies")).toHaveAttribute("data-value", "1", { timeout: 20_000 });

  await raiser.reload();
  await pickDevAccount(raiser, 1);
  await expect(raiser.getByTestId("my-unlock")).toHaveAttribute("data-value", "unlocked", { timeout: 20_000 });
  await expect(raiser.getByTestId("my-thread").locator("li")).toHaveCount(3, { timeout: 20_000 });
  expect(await linesOf(raiser, "my-thread")).toEqual(raiserSees);
  await close(contexts);
});

test("the raiser writes while the relay is away: the message waits with its mark, survives a reload, and goes by itself when the relay is back", async ({ browser, baseURL }) => {
  const { raiser, giver, contexts } = await started(browser, baseURL!);
  stopService(slot, "relay");
  await raiserSays(raiser, "Is it open before nine?");
  // On screen at once, the field free, and marked as waiting; then said in words, with the way to try now.
  await expect(raiser.getByTestId("my-reply-input")).toHaveValue("");
  await expect(raiser.getByTestId("my-thread").locator('[data-from="you"]')).toHaveAttribute("data-state", "waiting");
  await expect(raiser.getByTestId("my-reply-state")).toHaveAttribute("data-value", "waiting");
  await expect(raiser.getByTestId("my-answer")).toContainText("Not delivered yet.", { timeout: 15_000 });

  // The page is reloaded and nobody comes back in: the reply is on the device with its wrap, and needs no key to go.
  await raiser.reload();
  await expect(raiser.getByTestId("my-answer")).toBeVisible({ timeout: 20_000 });
  startService(slot, "relay");
  await expect(giver.getByTestId("give-thread").locator('[data-from="raiser"]')).toHaveCount(1, { timeout: 45_000 });
  expect(await linesOf(giver, "give-thread")).toEqual([`you: ${ANSWER}`, "raiser: Is it open before nine?"]);

  await pickDevAccount(raiser, 1);
  await expect(raiser.getByTestId("my-unlock")).toHaveAttribute("data-value", "unlocked", { timeout: 20_000 });
  await expect(raiser.getByTestId("my-thread").locator('[data-from="you"]')).toHaveAttribute("data-state", "sent", { timeout: 45_000 });
  expect(await linesOf(raiser, "my-thread")).toEqual([`giver: ${ANSWER}`, "you: Is it open before nine?"]);
  await close(contexts);
});

test("two tabs of the raiser: what one writes and what arrives stand in both", async ({ browser, baseURL }) => {
  const { raised, raiser, giver, contexts } = await started(browser, baseURL!);
  const second = await contexts[0]!.newPage();
  await raiserIn(second, raised);
  await expect(second.getByTestId("my-thread").locator('[data-from="giver"]')).toHaveCount(1, { timeout: 20_000 });
  await raiserSays(raiser, "Is it open before nine?");
  await expect(second.getByTestId("my-thread").locator('[data-from="you"]')).toHaveCount(1, { timeout: 10_000 });
  await giverSays(giver, "From eight.");
  const raiserSees = [`giver: ${ANSWER}`, "you: Is it open before nine?", "giver: From eight."];
  for (const tab of [raiser, second]) {
    await expect(tab.getByTestId("my-thread").locator('[data-from="giver"]')).toHaveCount(2, { timeout: 15_000 });
    expect(await linesOf(tab, "my-thread")).toEqual(raiserSees);
  }
  await close(contexts);
});

const MIN = 60_000;

for (const [name, clocks] of [
  ["the giver's clock ten minutes ahead", { giver: 10 * MIN }],
  ["the giver's clock ten minutes behind", { giver: -10 * MIN }],
  ["the raiser's clock twenty minutes behind", { raiser: -20 * MIN }],
] as const) {
  test(`${name}: both sides read the conversation in the order it happened, with the right marks`, async ({ browser, baseURL }) => {
    const { raiser, giver, contexts } = await started(browser, baseURL!, clocks);
    await giverSays(giver, "From eight on weekdays.");
    await expect(raiser.getByTestId("my-thread").locator('[data-from="giver"]')).toHaveCount(2, { timeout: 15_000 });
    await raiserSays(raiser, "And at the weekend?");
    await expect(giver.getByTestId("give-thread").locator('[data-from="raiser"]')).toHaveCount(1, { timeout: 15_000 });
    await giverSays(giver, "Ten at the weekend.");
    await expect(raiser.getByTestId("my-thread").locator('[data-from="giver"]')).toHaveCount(3, { timeout: 15_000 });
    const raiserSees = [`giver: ${ANSWER}`, "giver: From eight on weekdays.", "you: And at the weekend?", "giver: Ten at the weekend."];
    expect(await linesOf(raiser, "my-thread")).toEqual(raiserSees);
    expect(await linesOf(giver, "give-thread")).toEqual(forGiver(raiserSees));
    // Two ticks only for what the other person wrote after: never by comparing the two clocks.
    expect(await marksOf(raiser, "my-thread")).toEqual([null, null, "seen", null]);
    expect(await marksOf(giver, "give-thread")).toEqual(["seen", "seen", null, "sent"]);
    await close(contexts);
  });
}

test("a relay slow to acknowledge: the raiser's message is one message on both sides", async ({ browser, baseURL }) => {
  const { raised, raiser, giver, contexts } = await started(browser, baseURL!);
  // From `slow` on, the relay's acknowledgements reach the raiser's page four seconds late: later than the page waits for one.
  let slow = false;
  await raiser.routeWebSocket(/./, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((message) => server.send(message));
    server.onMessage((message) => {
      if (slow && typeof message === "string" && message.startsWith('["OK"')) setTimeout(() => ws.send(message), 4_000);
      else ws.send(message);
    });
  });
  await raiserIn(raiser, raised);
  await expect(raiser.getByTestId("my-thread").locator('[data-from="giver"]')).toHaveCount(1, { timeout: 20_000 });
  slow = true;
  await raiserSays(raiser, "Is it open before nine?");
  // The relay has it though the page was not told in time: the page tries the same message again, and the relay takes it as one.
  await expect(raiser.getByTestId("my-thread").locator('[data-from="you"]')).toHaveAttribute("data-state", "waiting");
  await expect(giver.getByTestId("give-thread").locator('[data-from="raiser"]')).toHaveCount(1, { timeout: 15_000 });
  slow = false;
  await expect(raiser.getByTestId("my-thread").locator('[data-from="you"]')).toHaveAttribute("data-state", "sent", { timeout: 30_000 });
  await expect(raiser.getByTestId("my-thread").locator('[data-from="you"]')).toHaveCount(1);
  await expect(giver.getByTestId("give-thread").locator('[data-from="raiser"]')).toHaveCount(1);
  await close(contexts);
});

test("a connection that goes silent without closing: woken, the page connects again and the message arrives", async ({ browser, baseURL }) => {
  const { raised, raiser, giver, contexts } = await started(browser, baseURL!);
  // Every connection open when `dead` is set stops carrying anything and never closes: what a
  // phone's network does when it changes under an open page. Connections made later work.
  let dead = false;
  await raiser.routeWebSocket(/./, (ws) => {
    const born = dead;
    const server = ws.connectToServer();
    ws.onMessage((message) => {
      if (born || !dead) server.send(message);
    });
    server.onMessage((message) => {
      if (born || !dead) ws.send(message);
    });
  });
  await raiserIn(raiser, raised);
  await expect(raiser.getByTestId("my-thread").locator('[data-from="giver"]')).toHaveCount(1, { timeout: 20_000 });
  dead = true;
  await giverSays(giver, "From eight on weekdays.");
  await raiser.waitForTimeout(1_500);
  await expect(raiser.getByTestId("my-thread").locator('[data-from="giver"]')).toHaveCount(1);
  // The page is looked at again (left alone it asks by itself, after 25 seconds of silence).
  await raiser.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(raiser.getByTestId("my-thread").locator('[data-from="giver"]')).toHaveCount(2, { timeout: 15_000 });
  await close(contexts);
});

test("a thanked hand: the conversation stays on both sides, and both can still write", async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  const { raised, raiser, giver, contexts } = await started(browser, baseURL!);
  await raiserSays(raiser, "Thank you, that is the one.");
  await expect(giver.getByTestId("give-thread").locator('[data-from="raiser"]')).toHaveCount(1, { timeout: 15_000 });
  await raiser.getByTestId("my-answer-thank").click();
  await expect(raiser.getByTestId("thank-swipe")).toBeEnabled({ timeout: 30_000 });
  await raiser.getByTestId("thank-swipe").click({ delay: HOLD_PRESS_MS });
  await expect(raiser.getByTestId("thank-done")).toBeVisible({ timeout: 45_000 });

  await raiserIn(raiser, raised);
  // Closed: nothing is left to thank, and where Tip stands (the stand deploys it) the card's one action is a tip.
  await expect(raiser.getByTestId("my-answer-tip")).toBeVisible({ timeout: 20_000 });
  await expect(raiser.getByTestId("my-answer-thank")).toHaveCount(0);
  await expect(raiser.getByTestId("my-thread").locator("li")).toHaveCount(2, { timeout: 20_000 });
  await giverSays(giver, "Glad it helped.");
  await expect(raiser.getByTestId("my-thread").locator('[data-from="giver"]')).toHaveCount(2, { timeout: 15_000 });
  await raiserSays(raiser, "See you there.");
  const raiserSees = [`giver: ${ANSWER}`, "you: Thank you, that is the one.", "giver: Glad it helped.", "you: See you there."];
  expect(await linesOf(raiser, "my-thread")).toEqual(raiserSees);
  await expect(giver.getByTestId("give-thread").locator('[data-from="raiser"]')).toHaveCount(2, { timeout: 15_000 });
  expect(await linesOf(giver, "give-thread")).toEqual(forGiver(raiserSees));
  await close(contexts);
});

/** Everything this browser keeps for the site, as its own storage shows it: every store's values as one text. */
async function deviceText(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("ahand");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const text = (value: unknown): string => {
      if (value instanceof Uint8Array) return new TextDecoder("latin1").decode(value);
      if (Array.isArray(value)) return value.map(text).join(" ");
      if (value && typeof value === "object") return Object.entries(value as Record<string, unknown>).map(([key, inner]) => `${key} ${text(inner)}`).join(" ");
      return String(value);
    };
    let out = "";
    for (const store of Array.from(db.objectStoreNames)) {
      const rows = await new Promise<unknown[]>((resolve) => {
        const request = db.transaction(store, "readonly").objectStore(store).getAll();
        request.onsuccess = () => resolve(request.result);
      });
      out += ` ${text(rows)}`;
    }
    db.close();
    return `${out} ${text({ ...localStorage })} ${text({ ...sessionStorage })}`;
  });
}

test("without the raiser's account the device holds no words: the page says how many messages it keeps, another account opens nothing, and the raiser gets it all back", async ({ browser, baseURL }) => {
  const { raised, raiser, giver, contexts } = await started(browser, baseURL!);
  await raiserSays(raiser, "Is it open before nine?");
  await expect(giver.getByTestId("give-thread").locator('[data-from="raiser"]')).toHaveCount(1, { timeout: 15_000 });
  await giverSays(giver, "From eight on weekdays.");
  await expect(raiser.getByTestId("my-thread").locator('[data-from="giver"]')).toHaveCount(2, { timeout: 15_000 });
  const raiserSees = [`giver: ${ANSWER}`, "you: Is it open before nine?", "giver: From eight on weekdays."];
  const words = [ANSWER, "Is it open before nine?", "From eight on weekdays.", raised.title, raised.content];

  // With the raiser in, the same store already holds ciphertext: the account's key is in the tab's memory only.
  await expect
    .poll(
      async () => {
        const kept = await deviceText(raiser);
        return words.filter((one) => kept.includes(one));
      },
      { timeout: 15_000 },
    )
    .toEqual([]);

  // Reloaded: the stand's accounts do not outlive a reload, so nobody is in.
  await raiser.reload();
  await expect(raiser.getByTestId("my-answers")).toHaveAttribute("data-state", "locked", { timeout: 20_000 });
  const locked = raiser.getByTestId("my-thread-locked");
  await expect(locked).toHaveAttribute("data-value", "3", { timeout: 20_000 });
  await expect(locked).toHaveText("3 messages are kept on this device, locked with your account.");
  await expect(raiser.getByTestId("my-thread")).toHaveCount(0);
  await expect(raiser.getByTestId("my-reply-input")).toHaveCount(0);
  const page = await raiser.getByTestId("shell-main").innerText();
  for (const one of words) expect(page).not.toContain(one);

  // Another account: its own key opens nothing of this Hand.
  await pickDevAccount(raiser, 2);
  await expect(raiser.getByTestId("my-other-account")).toBeVisible({ timeout: 20_000 });
  await expect(raiser.getByTestId("my-thread-locked")).toHaveAttribute("data-value", "3");
  await expect(raiser.getByTestId("my-thread")).toHaveCount(0);
  // What the giver writes meanwhile is not read: that needs the Hand's key.
  await giverSays(giver, "Ten at the weekend.");

  // The raiser: the same confirmation gives the same key, the words are back, and the new message is read.
  await pickDevAccount(raiser, 1);
  await expect(raiser.getByTestId("my-unlock")).toHaveAttribute("data-value", "unlocked", { timeout: 20_000 });
  await expect(raiser.getByTestId("my-thread").locator("li")).toHaveCount(4, { timeout: 20_000 });
  expect(await linesOf(raiser, "my-thread")).toEqual([...raiserSees, "giver: Ten at the weekend."]);
  await expect(raiser.getByTestId("my-thread-locked")).toHaveCount(0);
  await expect(raiser.getByTestId("my-reply-input")).toBeVisible();
  await expect(raiser.getByTestId("shell-main")).toContainText(raised.title);
  await close(contexts);
});

test("logging out closes the conversation at once: no words on the page or in the device's store, and nothing more is read until the raiser is back", async ({ browser, baseURL }) => {
  const { raiser, giver, contexts } = await started(browser, baseURL!);
  await raiserSays(raiser, "Is it open before nine?");
  await expect(giver.getByTestId("give-thread").locator('[data-from="raiser"]')).toHaveCount(1, { timeout: 15_000 });

  await raiser.getByTestId("shell-person-open").click();
  await raiser.getByTestId("shell-person-log-out").click();
  // The same tab, no reload: the conversation is a number, the field is gone.
  await expect(raiser.getByTestId("my-thread-locked")).toHaveAttribute("data-value", "2", { timeout: 10_000 });
  await expect(raiser.getByTestId("my-thread")).toHaveCount(0);
  await expect(raiser.getByTestId("my-reply-input")).toHaveCount(0);
  const kept = await deviceText(raiser);
  for (const one of [ANSWER, "Is it open before nine?"]) expect(kept).not.toContain(one);

  // The tab no longer listens on the Hand's inbox: what arrives now is not stored.
  await giverSays(giver, "From eight on weekdays.");
  await raiser.waitForTimeout(2_500);
  await expect(raiser.getByTestId("my-thread-locked")).toHaveAttribute("data-value", "2");

  await pickDevAccount(raiser, 1);
  await expect(raiser.getByTestId("my-unlock")).toHaveAttribute("data-value", "unlocked", { timeout: 20_000 });
  await expect(raiser.getByTestId("my-thread").locator("li")).toHaveCount(3, { timeout: 20_000 });
  expect(await linesOf(raiser, "my-thread")).toEqual([`giver: ${ANSWER}`, "you: Is it open before nine?", "giver: From eight on weekdays."]);
  await close(contexts);
});

test("while the chain is slow to answer, an answer Core accepted before shows its conversation at once, and Thank only once Core has answered again", async ({ browser, baseURL }) => {
  const { raiser, giver, contexts } = await started(browser, baseURL!);
  await raiserSays(raiser, "Is it open before nine?");
  await expect(giver.getByTestId("give-thread").locator('[data-from="raiser"]')).toHaveCount(1, { timeout: 15_000 });
  // Core has said yes on this visit: the card is an answer, with its action.
  await expect(raiser.getByTestId("my-answer-thank")).toBeVisible({ timeout: 20_000 });

  // From now on every question to a contract takes six seconds, as a public network can on a bad day.
  const rpc = new URL(readStand(slot).rpc).origin;
  let slow = true;
  await raiser.route(`${rpc}/**`, async (route) => {
    if (slow && (route.request().postData() ?? "").includes("eth_call")) await new Promise((resolve) => setTimeout(resolve, 6_000));
    await route.continue();
  });
  await raiser.reload();
  await pickDevAccount(raiser, 1);
  await expect(raiser.getByTestId("my-unlock")).toHaveAttribute("data-value", "unlocked", { timeout: 20_000 });
  // The conversation is the device's and stands as soon as the account is in, said to be checked,
  // with nothing to act on.
  const kept = raiser.getByTestId("my-answer-kept");
  await expect(kept).toBeVisible({ timeout: 4_000 });
  await expect(raiser.getByTestId("my-thread").locator("li")).toHaveCount(2, { timeout: 4_000 });
  expect(await linesOf(raiser, "my-thread")).toEqual([`giver: ${ANSWER}`, "you: Is it open before nine?"]);
  await expect(kept).toContainText("Checking this answer with the contract");
  await expect(raiser.getByTestId("my-answer-thank")).toHaveCount(0);
  await expect(raiser.getByTestId("my-answer")).toHaveCount(0);

  // The chain answers at its pace again, and Core with it: the card is an answer once more, with
  // its action, and the conversation unchanged.
  slow = false;
  await expect(raiser.getByTestId("my-answer-thank")).toBeVisible({ timeout: 40_000 });
  await expect(raiser.getByTestId("my-answer-kept")).toHaveCount(0);
  expect(await linesOf(raiser, "my-thread")).toEqual([`giver: ${ANSWER}`, "you: Is it open before nine?"]);
  await close(contexts);
});

const HOOK = "I know a café that opens at seven.";
const GIST = "Café Lumen, the side street behind platform 2: sockets along the back wall.";

test("hook, reply, gist: the reply is signed by the Hand's reply key, the giver's device checks and keeps it, and the gist goes by itself", async ({ browser, baseURL }) => {
  const raised = myRaise();
  const { raiser, giver, contexts } = await two(browser);
  await raiserOpens(raiser, raised);
  await giverOpens(giver, raised.address.replace(/^https?:\/\/[^/]+/, baseURL!));
  // Before a word is written the app knows this hand leaves a 👎; the calm view does not say it.
  // "history" when the raiser has no thanked hand in Signals yet: the 👎 stands, it weighs little.
  await expect(giver.getByTestId("give-down")).toHaveAttribute("data-value", /^(yes|history)$/, { timeout: 20_000 });
  await expect(giver.getByTestId("give-down")).toBeHidden();
  // With REPLY_SHOTS_DIR set, the three moments are kept there, in Russian (the words are the owner's to read).
  const shots = process.env.REPLY_SHOTS_DIR;
  if (shots) {
    await speak(giver, "ru");
    await giver.getByTestId("give-words").fill("Знаю кафе у вокзала, открывается в семь.");
    await giver.getByTestId("give-gist").fill("«Люмен», переулок за второй платформой: розетки вдоль задней стены, Wi-Fi держит.");
    await giver.locator("#give-words").locator("xpath=ancestor::section[1]").screenshot({ path: `${shots}/1-form.png` });
    await speak(giver, "en");
  }
  await giverSends(giver, HOOK, GIST);

  // The raiser reads the hook alone; the gist waits on the giver's device.
  await expect(raiser.getByTestId("my-thread").locator('[data-from="giver"]')).toHaveCount(1, { timeout: 20_000 });
  expect(await linesOf(raiser, "my-thread")).toEqual([`giver: ${HOOK}`]);
  await expect(giver.getByTestId("give-gist-state")).toHaveAttribute("data-value", "waiting");
  await expect(giver.getByTestId("give-gist-send")).toHaveCount(0);
  // They stand as the giver's own message not sent yet, with one line under it and no second one beside it.
  await expect(giver.getByTestId("give-gist-state").locator('[data-from="you"][data-state="waiting"]')).toContainText(GIST);
  await expect(giver.getByTestId("give-gist-state")).toContainText("The details go after the raiser replies, while this page is open.");
  await expect(giver.getByText("The raiser's replies appear here.")).toHaveCount(0);

  // The raiser is told once what a reply gives, and replies: no window opens for it.
  await expect(raiser.getByTestId("my-reply-down")).toBeVisible();
  if (shots) {
    await speak(raiser, "ru");
    await speak(giver, "ru");
    await raiser.getByTestId("my-answer").first().screenshot({ path: `${shots}/2-raiser.png` });
    await giver.getByTestId("give-gist-state").locator("xpath=..").screenshot({ path: `${shots}/3-helper-waits.png` });
    await speak(raiser, "en");
    await speak(giver, "en");
  }
  await raiserSays(raiser, "Which café?");

  // The signed reply checks against the Hand's reply key, the Give's signer, the reward and the dataHash
  // in Core, and the gist goes by itself, after the reply.
  await expect(giver.getByTestId("give-gist-state")).toHaveAttribute("data-value", "sent", { timeout: 20_000 });
  await expect(raiser.getByTestId("my-thread").locator('[data-from="giver"]')).toHaveCount(2, { timeout: 20_000 });
  expect(await linesOf(raiser, "my-thread")).toEqual([`giver: ${HOOK}`, "you: Which café?", `giver: ${GIST}`]);
  // Nothing about signed replies in the calm view.
  await expect(giver.getByTestId("give-signed-reply-save")).toHaveCount(0);
  await expect(giver.locator("main")).not.toContainText(/a 👎/i);

  // It is the device's: a reload finds the signed reply, and the gist sent.
  await giver.reload();
  await expect(giver.getByTestId("give-gist-state")).toHaveAttribute("data-value", "sent", { timeout: 20_000 });
  const heard = await deviceAll<{ text: string; signedReply?: { sig: `0x${string}`; reward: string } }>(giver, "heard");
  expect(heard.map((line) => line.text)).toEqual(["Which café?"]);
  expect(heard[0]!.signedReply?.sig).toMatch(/^0x[0-9a-f]{130}$/);
  expect(await deviceAll(giver, "held")).toHaveLength(1);

  // Under the lens the signed replies leave the device as a file, and checks there as Signals will check it.
  await lensOn(giver);
  const [download] = await Promise.all([giver.waitForEvent("download"), giver.getByTestId("give-signed-reply-save").click({ timeout: 20_000 })]);
  const file = JSON.parse(readFileSync((await download.path())!, "utf8")) as {
    reply: `0x${string}`;
    giver: `0x${string}`;
    hand: { dataHash: `0x${string}` };
    domain: { chainId: number; verifyingContract: `0x${string}` };
    replies: { sig: `0x${string}`; reward: string }[];
    answer: { hook: string; gist: string };
  };
  expect(file.replies).toHaveLength(1);
  expect(file.answer).toMatchObject({ hook: HOOK, gist: GIST });
  const fields = { chainId: file.domain.chainId, signals: file.domain.verifyingContract, handId: BigInt(raised.handId), giver: file.giver, reward: BigInt(file.replies[0]!.reward), dataHash: file.hand.dataHash };
  expect(await checkReply(file.reply, fields, file.replies[0]!.sig)).toBe(true);
  expect(await checkReply(file.reply, { ...fields, reward: fields.reward / 2n }, file.replies[0]!.sig)).toBe(false);

  // Told once: on the next visit the line is not there.
  await raiser.reload();
  await pickDevAccount(raiser, 1);
  await expect(raiser.getByTestId("my-unlock")).toHaveAttribute("data-value", "unlocked", { timeout: 20_000 });
  await expect(raiser.getByTestId("my-reply-input")).toBeVisible({ timeout: 20_000 });
  await expect(raiser.getByTestId("my-reply-down")).toHaveCount(0);
  await close(contexts);
});

test("a helper who opens the hand's link again finds the answer there, with what came back to it", async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  const raised = myRaise();
  const link = raised.address.replace(/^https?:\/\/[^/]+/, baseURL!);
  const { raiser, giver, contexts } = await two(browser);
  await raiserOpens(raiser, raised);
  // Before the answer the hand's page has none.
  await giver.goto(link);
  await expect(giver.getByTestId("hand-give")).toBeVisible({ timeout: 20_000 });
  await expect(giver.getByTestId("hand-answered")).toHaveCount(0);
  await giverAnswers(giver, link, HOOK, GIST);
  await expect(raiser.getByTestId("my-thread").locator('[data-from="giver"]')).toHaveCount(1, { timeout: 20_000 });
  await giver.goto("about:blank");
  await raiserSays(raiser, "Which café?");

  await giver.goto(link);
  const row = giver.getByTestId("hand-answered").getByTestId("my-given-item");
  await expect(row).toContainText(HOOK, { timeout: 20_000 });
  await expect(row).toContainText("1 message back", { timeout: 20_000 });
  // Another answer can still be given.
  await expect(giver.getByTestId("hand-give")).toBeVisible();
  await row.locator("a").click();
  await expect(giver.getByTestId("my-given-thread").locator('[data-from="raiser"]')).toHaveCount(1, { timeout: 20_000 });
  await close(contexts);
});

test("thanked without a reply: the helper is offered to send the details, and they reach the raiser", async ({ browser, baseURL }) => {
  test.setTimeout(150_000);
  const raised = myRaise();
  const { raiser, giver, contexts } = await two(browser);
  await raiserOpens(raiser, raised);
  await giverAnswers(giver, raised.address.replace(/^https?:\/\/[^/]+/, baseURL!), HOOK, GIST);
  await expect(raiser.getByTestId("my-thread").locator('[data-from="giver"]')).toHaveCount(1, { timeout: 20_000 });
  // Until the thank the details wait for a reply, with nothing to press.
  await expect(giver.getByTestId("give-gist-state")).toHaveAttribute("data-value", "waiting");
  await expect(giver.getByTestId("give-gist-send")).toHaveCount(0);

  await raiser.getByTestId("my-answer-thank").click();
  await expect(raiser.getByTestId("thank-swipe")).toBeEnabled({ timeout: 30_000 });
  await raiser.getByTestId("thank-swipe").click({ delay: HOLD_PRESS_MS });
  await expect(raiser.getByTestId("thank-done")).toBeVisible({ timeout: 45_000 });
  await raiserIn(raiser, raised);

  await giver.getByTestId("give-gist-send").click({ timeout: 20_000 });
  await expect(giver.getByTestId("give-gist-state")).toHaveAttribute("data-value", "sent", { timeout: 20_000 });
  await expect(raiser.getByTestId("my-thread").locator('[data-from="giver"]')).toHaveCount(2, { timeout: 20_000 });
  expect(await linesOf(raiser, "my-thread")).toEqual([`giver: ${HOOK}`, `giver: ${GIST}`]);
  await close(contexts);
});

test("two answers, one thanked: whose answer it was, and with how much, stands in the helper's list and on the answer's page, and nobody passed over is told to wait", async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  const raised = myRaise();
  const thanked = JSON.parse(runProgram("tests/e2e/lib/craft.ts", ["give", raised.address, ...STAND]).stdout) as { address: string };
  const context = await browser.newContext(PHONE);
  const giver = await context.newPage();
  await giverAnswers(giver, raised.address.replace(/^https?:\/\/[^/]+/, baseURL!), HOOK, GIST);
  await giver.goto("/my/given");
  const row = giver.getByTestId("my-given-item");
  await expect(row).toHaveCount(1, { timeout: 20_000 });
  await expect(giver.getByTestId("my-ending")).toHaveCount(0);
  await row.locator("a").click();
  const waits = [giver.getByText("The raiser's replies appear here."), giver.getByText("The details go after the raiser replies, while this page is open.")] as const;
  // While details wait, their own line is the only one.
  await expect(waits[1]).toBeVisible({ timeout: 20_000 });

  const stand = readStand(slot);
  const data = /0x[0-9a-f]{200,}/.exec(runProgram("tools/ahand.ts", ["thank-calldata", thanked.address, "--rpc", stand.rpc]).stdout)![0] as `0x${string}`;
  const wallet = createWalletClient({ account: privateKeyToAccount(account(1).privateKey), chain: foundry, transport: http(stand.rpc) });
  const hash = await wallet.sendTransaction({ to: stand.core, data });
  expect((await rpc(stand.rpc).client.waitForTransactionReceipt({ hash })).status).toBe("success");

  await expect(giver.getByTestId("my-ending")).toHaveText("they thanked another answer", { timeout: 30_000 });
  for (const line of waits) await expect(line).toHaveCount(0);
  await expect(giver.getByTestId("give-gist-send")).toHaveCount(0);
  await giver.goto("/my/given");
  await expect(giver.getByTestId("my-ending")).toHaveText("they thanked another answer", { timeout: 20_000 });
  await context.close();
});

test("a hand with no reward: the details go once the raiser replies, as the line under the answer says, the raiser is told a reply can bring a 👎, and the helper that it has none with weight", async ({ browser, baseURL }) => {
  const raised = myRaise("--reward", "0");
  const { raiser, giver, contexts } = await two(browser);
  await raiserOpens(raiser, raised);
  await giverOpens(giver, raised.address.replace(/^https?:\/\/[^/]+/, baseURL!));
  await expect(giver.locator("#give-words-hint")).toHaveText("This hand carries no reward: a thank-you only. The raiser sees the first line at once and the details after replying to you, while your answer is open in aHand.");
  await expect(giver.getByTestId("give-down")).toHaveAttribute("data-value", "reward", { timeout: 20_000 });
  await giverSends(giver, HOOK, GIST);
  await expect(raiser.getByTestId("my-thread").locator('[data-from="giver"]')).toHaveCount(1, { timeout: 20_000 });
  await expect(raiser.getByTestId("my-reply-input")).toBeVisible();
  // A reward added to later can price a 👎 by the whole reward, so the raiser is told on a hand of $0 too.
  await expect(raiser.getByTestId("my-reply-down")).toBeVisible();
  // Under the lens, everything the gist's place says from now on is written down, however short it stands.
  await lensOn(giver);
  await giver.evaluate(() => {
    const said = new Set<string>();
    (window as unknown as { gistSaid: Set<string> }).gistSaid = said;
    const look = () => said.add(document.querySelector<HTMLElement>('[data-testid="give-gist-state"]')?.textContent ?? "");
    new MutationObserver(look).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  await raiserSays(raiser, "Which café?");

  await expect(giver.getByTestId("give-gist-state")).toHaveAttribute("data-value", "sent", { timeout: 20_000 });
  await expect(raiser.getByTestId("my-thread").locator('[data-from="giver"]')).toHaveCount(2, { timeout: 20_000 });
  expect(await linesOf(raiser, "my-thread")).toEqual([`giver: ${HOOK}`, "you: Which café?", `giver: ${GIST}`]);
  await expect(giver.getByTestId("give-gist-state")).toContainText("no 👎 with weight");
  await expect(giver.getByTestId("give-signed-reply-save")).toHaveCount(0);
  // The right to a 👎, and the button that saves what proves it, stood there at no moment.
  const said = await giver.evaluate(() => [...(window as unknown as { gistSaid: Set<string> }).gistSaid]);
  expect(said.some((text) => text.includes("no 👎 with weight"))).toBe(true);
  expect(said.filter((text) => text.includes("the right to a 👎") || text.includes("Save the raiser's replies"))).toEqual([]);
  await close(contexts);
});

test("a hand outside Signals' measure: no 👎; the reply is not signed; the gist waits for the giver's own press", async ({ browser, baseURL }) => {
  const raised = myRaise("--token", "blacklist");
  const { raiser, giver, contexts } = await two(browser);
  await raiserOpens(raiser, raised);
  await giverOpens(giver, raised.address.replace(/^https?:\/\/[^/]+/, baseURL!));
  await expect(giver.getByTestId("give-down")).toHaveAttribute("data-value", "token", { timeout: 20_000 });
  await giverSends(giver, HOOK, GIST);
  await expect(raiser.getByTestId("my-thread").locator('[data-from="giver"]')).toHaveCount(1, { timeout: 20_000 });

  // Nothing to be told: the reply gives no right here.
  await expect(raiser.getByTestId("my-reply-input")).toBeVisible();
  await expect(raiser.getByTestId("my-reply-down")).toHaveCount(0);
  await raiserSays(raiser, "Which café?");

  // The gist does not go by itself; the calm view offers it with no word about signed replies, the lens says why.
  await expect(giver.getByTestId("give-gist-state")).toHaveAttribute("data-value", "missing", { timeout: 20_000 });
  await expect(giver.getByTestId("give-gist-send")).toBeVisible();
  await expect(giver.getByTestId("give-gist-state")).not.toContainText("👎");
  await lensOn(giver);
  await expect(giver.getByTestId("give-gist-state")).toContainText("no 👎 with weight");
  await expect(giver.getByTestId("give-signed-reply-save")).toHaveCount(0);
  await giver.getByTestId("give-gist-send").click();
  await expect(raiser.getByTestId("my-thread").locator('[data-from="giver"]')).toHaveCount(2, { timeout: 20_000 });
  expect(await linesOf(raiser, "my-thread")).toEqual([`giver: ${HOOK}`, "you: Which café?", `giver: ${GIST}`]);
  await close(contexts);
});

/**
 * Last in this file, for it moves the chain's clock: a 👎, put in the app end to end. A
 * helper answers as its own account, the raiser replies (the reply is signed), the hand
 * runs out without a thank, and the helper puts a 👎 from its answer's page: it pays 1 % of the
 * reward the reply names to the stand's listed fund, though the raiser added to the reward after
 * the reply, and the raiser holds one 👎. With DOWN_SHOTS_DIR set, the
 * screen is kept there in Russian.
 */
test("a 👎, end to end: a helper the raiser replied to puts it once the hand ran out, pays 1 % to the fund, and the raiser holds 👎", async ({ browser, baseURL }) => {
  const raised = myRaise("--days", "1", "--reward", "100");
  const { raiser, giver, contexts } = await two(browser);
  await raiserOpens(raiser, raised);
  await giverOpens(giver, raised.address.replace(/^https?:\/\/[^/]+/, baseURL!));
  await giver.getByTestId("give-words").fill(HOOK);
  await giver.getByTestId("give-gist").fill(GIST);
  await giver.getByRole("radio", { name: "Me", exact: true }).click();
  await pickDevAccount(giver, 4);
  await giver.getByTestId("give-swipe").click({ delay: HOLD_PRESS_MS });
  await expect(giver.getByTestId("give-delivered")).toHaveAttribute("data-value", "1/1", { timeout: 20_000 });

  await expect(raiser.getByTestId("my-thread").locator('[data-from="giver"]')).toHaveCount(1, { timeout: 20_000 });
  await raiserSays(raiser, "Which café?");
  await expect(giver.getByTestId("give-gist-state")).toHaveAttribute("data-value", "sent", { timeout: 20_000 });

  // The raiser adds to the reward after its reply, $100 to $10,000: the helper loses nothing by it,
  // and the 👎 still takes 1 % of the $100 the reply names, as /down says under the card of $10,000.
  const stand = readStand();
  const chain = rpc(stand.rpc);
  const wallet = createWalletClient({ account: privateKeyToAccount(account(1).privateKey), chain: foundry, transport: http(stand.rpc) });
  const added = 9_900_000_000n;
  for (const call of [approveCall(tokenOf(stand, "usd").address as Address, raised.core as Address, added), fundCall(raised.core as Address, BigInt(raised.handId), added)]) {
    const receipt = await chain.client.waitForTransactionReceipt({ hash: await wallet.sendTransaction(call) });
    expect(receipt.status).toBe("success");
  }

  // The hand runs out, nobody thanked: the helper may put a 👎 for 30 days.
  await jump(chain, 2 * 86_400);
  await giver.goto("/my/given");
  await expect(giver.getByTestId("down-note")).toBeVisible({ timeout: 30_000 });
  await giver.getByTestId("my-given-item").first().locator("a").click();
  await expect(giver.getByTestId("down-line")).toContainText("The hand was closed without thanking you.", { timeout: 30_000 });

  // Somebody tips the answer: the helper is told of the tip, not of thanks that never came, and the 👎 is still theirs to put.
  const link = (await giver.getByTestId("my-given-page").getAttribute("data-value"))!;
  const kind = await browser.newContext({ baseURL: baseURL! });
  const tipper = await kind.newPage();
  await tipper.goto("/tip");
  await tipper.getByTestId("thank-input").fill(link);
  await tipper.getByTestId("thank-open").click();
  await pickDevAccount(tipper, 3);
  await tipper.getByTestId("thank-tip-amount").locator("input").fill("10");
  await expect(tipper.getByTestId("thank-predicted")).toBeVisible({ timeout: 20_000 });
  await expect(tipper.getByTestId("thank-cost")).toContainText(/costs about/, { timeout: 20_000 });
  await tipper.getByTestId("thank-tip-swipe").click({ delay: HOLD_PRESS_MS });
  await expect(tipper.getByTestId("thank-tip-done")).toBeVisible({ timeout: 45_000 });
  await kind.close();
  await giver.goto("/my/given");
  await expect(giver.getByTestId("my-tipped")).toContainText("Tips: $10", { timeout: 30_000 });
  await expect(giver.getByTestId("down-note")).toHaveCount(0);
  await giver.getByTestId("my-given-item").first().locator("a").click();
  await expect(giver.getByTestId("down-line")).toContainText("The hand is closed. The reward didn't go to you, but you were tipped for your answer.", { timeout: 30_000 });
  await giver.getByTestId("down-go").click();
  await expect(giver).toHaveURL(/\/down\/given\//);
  await expect(giver.getByTestId("down-against")).toHaveAttribute("data-value", new RegExp(raised.raiser, "i"), { timeout: 30_000 });
  await giver.getByTestId("down-text").fill("Replied to me, then let the hand run out.");
  await expect(giver.getByTestId("down-price")).toHaveAttribute("data-value", "1000000", { timeout: 20_000 });
  await expect(giver.getByTestId("down-price")).toHaveAttribute("data-line", "reply");
  await expect(giver.getByTestId("down-price")).toContainText("It takes $1: 1 % of $100, the reward the raiser's reply names.");
  // Where the money goes is said by the fund's name. A whole dollar counted is a 👎 that shows; on a
  // chain where an earlier run put one on this raiser, the second and third dollar are counted under it.
  await expect(giver.getByTestId("down-goes")).toHaveText("The money goes to the Test Guild fund. It doesn't come back.");
  await expect(giver.getByTestId("down-leaves")).toHaveText(/^\s*(Their 👎 will be 1, and anyone can see it\.|With yours, \$[23] is counted against them\. Their 👎 stays 1 until that reaches \$4\.)$/);
  const shots = process.env.DOWN_SHOTS_DIR;
  if (shots) {
    await giver.screenshot({ path: `${shots}/down-en.png`, fullPage: true });
    await speak(giver, "ru");
    await expect(giver.getByTestId("down-price")).toContainText("Стоит $1: 1 % от $100, награды из расписки.");
    await giver.screenshot({ path: `${shots}/down-ru.png`, fullPage: true });
    await speak(giver, "en");
  }
  // The page was opened anew: the helper logs in again, as the account that signed its answer.
  if (!(await giver.getByTestId("shell-person-open").isVisible())) await pickDevAccount(giver, 4);
  await expect(giver.getByTestId("shell-person-open")).toHaveAttribute("data-value", account(4).address);
  await expect(giver.getByTestId("down-swipe")).toBeEnabled({ timeout: 30_000 });
  await giver.getByTestId("down-swipe").click({ delay: HOLD_PRESS_MS });
  await expect(giver.getByTestId("down-done")).toHaveAttribute("data-value", "1", { timeout: 45_000 });
  if (shots) {
    await speak(giver, "ru");
    await giver.screenshot({ path: `${shots}/down-done-ru.png`, fullPage: true });
  }

  // The raiser's own sheet reads the 👎 (the facts of its hands stand in others' view of it, not in its own).
  await raiser.reload();
  if (!(await raiser.getByTestId("shell-person-open").isVisible())) await pickDevAccount(raiser, 1);
  await raiser.getByTestId("shell-person-open").click();
  const signals = raiser.getByTestId("shell-person-signals");
  await expect(signals).toHaveAttribute("data-value", /,1$/, { timeout: 30_000 });
  if (shots) {
    await raiser.keyboard.press("Escape");
    await speak(raiser, "ru");
    await raiser.getByTestId("shell-person-open").click();
    await expect(signals).toContainText("Поставили другие");
    await signals.screenshot({ path: `${shots}/sheet-ru.png` });
  }

  // Anyone else's view of the raiser: the same 👎, picked first, with the facts of the raiser's hands beside it.
  await giver.goto(raised.address.replace(/^https?:\/\/[^/]+/, baseURL!));
  await speak(giver, "en");
  await giver.getByTestId("kit-hand-raiser").first().click();
  const theirs = giver.getByTestId("shell-person-signals");
  await expect(theirs).toHaveAttribute("data-value", /,1$/, { timeout: 30_000 });
  // 👎 stands in its ring with its words beside it: nothing has to be pressed to read them.
  await expect(theirs.locator('[data-signal="👎"]')).toContainText(/Put by others\s*\$\d+(\.\d+)? of \$4$/);
  await expect(theirs).toContainText(/Hands raised: \d+\. Thanked \d+, went back \d+\./, { timeout: 30_000 });
  if (shots) await giver.screenshot({ path: `${shots}/sheet-other-en.png` });
  for (const context of contexts) await context.close();
});
