/**
 * The conversation between the asker and a helper, in two real browsers (two devices) against a
 * real local chain and relay. Each test raises its own Hand, has a helper answer it through
 * /give, and then breaks one thing a conversation must survive:
 *
 *   STAND_SLOT=5 bunx playwright test tests/e2e/smoke/chat.spec.ts
 *
 * - a reload on each side, and messages written within one second: the same order on both sides;
 * - a relay that kept nothing (the stand's relay keeps events in memory: stopped and started, it
 *   has none): each side still has the other's messages, from its own device;
 * - the relay away while the asker writes: the message waits with its mark, and goes by itself
 *   when the relay is back, also across a reload with nobody in;
 * - the same words twice, and words typed while the message before is on its way;
 * - two tabs of the asker;
 * - a device whose clock is minutes ahead or behind: the order and the marks do not depend on it;
 * - a relay slow to acknowledge: one message on the other side, not two;
 * - a connection that goes silent without closing (the page's WebSocket is routed through the
 *   test, which stops carrying it): the page asks for a sign of life when it wakes, connects
 *   again, and the message arrives;
 * - a thanked Hand: the conversation stays, and both can still write;
 * - the asker's page reloaded with nobody in, and with another account in: the device holds no
 *   words (its whole store is read back and searched), the page says how many messages it keeps,
 *   and the asker's confirmation brings everything back;
 * - logging out: the same, at once and in the same tab, and the tab stops reading the inbox;
 * - a chain slow to answer: an answer Core accepted on an earlier visit shows its conversation at
 *   once while Core is asked again, with nothing to act on until Core has answered.
 */
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

import { account, pickDevAccount } from "../lib/accounts";
import { devicePut, handKey } from "../lib/feat-my/store";
import { readStand, runProgram, standSlot, startService, stopService } from "../lib/stand";


const slot = standSlot();
const STAND = ["--slot", String(slot)];

interface MyRaise {
  handId: string;
  chainId: number;
  core: string;
  raiser: string;
  book: string;
  n: number;
  mode: "unlisted" | "dark" | "public";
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

/** The asker's device: the Hand in its store, account 1 in, its page open and unlocked. */
async function askerOpens(page: Page, raised: MyRaise): Promise<void> {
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
  await askerIn(page, raised);
}

/** The Hand's page with account 1 in: the lock opens by itself for the stand's accounts. */
async function askerIn(page: Page, raised: MyRaise): Promise<void> {
  await page.goto(`/my/raised/${raised.chainId}/${raised.handId}`);
  await pickDevAccount(page, 1);
  await expect(page.getByTestId("my-unlock")).toHaveAttribute("data-value", "unlocked", { timeout: 20_000 });
}

/** A helper opens the link, answers to a pasted address, and waits until the relay has the answer. */
async function helperAnswers(page: Page, address: string, words: string): Promise<void> {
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
  await page.getByTestId("give-words").fill(words);
  await page.getByRole("radio", { name: "Someone else" }).click();
  await page.getByLabel("The address", { exact: true }).fill(PASTED);
  await page.getByTestId("give-swipe").click();
  await expect(page.getByTestId("give-delivered")).toHaveAttribute("data-value", "1/1", { timeout: 20_000 });
}

async function helperSays(page: Page, text: string): Promise<void> {
  await page.getByTestId("give-reply-input").fill(text);
  await page.getByTestId("give-reply-send").click();
  await expect(page.locator('[data-testid="give-thread"], [data-testid="my-answer-thread"]').locator('[data-from="you"]').filter({ hasText: text })).toHaveCount(1);
}

async function askerSays(page: Page, text: string): Promise<void> {
  await page.getByTestId("my-reply-input").fill(text);
  await page.getByTestId("my-reply-send").click();
  await expect(page.getByTestId("my-thread").locator('[data-from="you"]').filter({ hasText: text })).toHaveCount(1);
}

/** The lines of a conversation as the screen has them, in order: "you: …" or "helper: …". */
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

async function two(browser: Browser, clocks: { asker?: number; helper?: number } = {}): Promise<{ asker: Page; helper: Page; contexts: BrowserContext[] }> {
  const a = await browser.newContext(PHONE);
  const h = await browser.newContext(PHONE);
  if (clocks.asker) await skew(a, clocks.asker);
  if (clocks.helper) await skew(h, clocks.helper);
  return { asker: await a.newPage(), helper: await h.newPage(), contexts: [a, h] };
}

test.afterAll(() => {
  // Leave the slot's relay running whatever happened in the last test.
  try {
    startService(slot, "relay");
  } catch {
    // already running
  }
});

/** A started conversation: the helper's answer has reached the asker's open, unlocked page. */
async function started(browser: Browser, baseURL: string, clocks: { asker?: number; helper?: number } = {}): Promise<{ raised: MyRaise; asker: Page; helper: Page; contexts: BrowserContext[] }> {
  const raised = myRaise();
  const { asker, helper, contexts } = await two(browser, clocks);
  await askerOpens(asker, raised);
  await helperAnswers(helper, raised.address.replace(/^https?:\/\/[^/]+/, baseURL), ANSWER);
  await expect(asker.getByTestId("my-thread").locator('[data-from="helper"]')).toHaveCount(1, { timeout: 20_000 });
  return { raised, asker, helper, contexts };
}

const ANSWER = "A quiet room near the station.";
/** What the asker reads, as the helper reads it: the sides swapped. */
const forHelper = (lines: string[]) => lines.map((line) => (line.startsWith("you: ") ? line.replace("you: ", "asker: ") : line.replace("helper: ", "you: ")));
const marksOf = (page: Page, testId: string) => page.getByTestId(testId).locator("li").evaluateAll((items) => items.map((li) => li.getAttribute("data-state")));
const close = (contexts: BrowserContext[]) => Promise.all(contexts.map((context) => context.close()));

test("five messages stand in the order they were written on both sides, and after each side reloads", async ({ browser, baseURL }) => {
  const { asker, helper, contexts } = await started(browser, baseURL!);
  // As fast as the screens allow: several of these are written within one second.
  await askerSays(asker, "Is it open before nine?");
  await expect(helper.getByTestId("give-thread").locator('[data-from="asker"]')).toHaveCount(1, { timeout: 15_000 });
  await helperSays(helper, "From eight on weekdays.");
  await helperSays(helper, "Ten at the weekend.");
  await expect(asker.getByTestId("my-thread").locator('[data-from="helper"]')).toHaveCount(3, { timeout: 15_000 });
  await askerSays(asker, "Then Monday it is.");
  await expect(helper.getByTestId("give-thread").locator('[data-from="asker"]')).toHaveCount(2, { timeout: 15_000 });

  const askerSees = [`helper: ${ANSWER}`, "you: Is it open before nine?", "helper: From eight on weekdays.", "helper: Ten at the weekend.", "you: Then Monday it is."];
  expect(await linesOf(asker, "my-thread")).toEqual(askerSees);
  expect(await linesOf(helper, "give-thread")).toEqual(forHelper(askerSees));
  // Each side's messages the other wrote after are marked as seen; the last one is only sent.
  expect(await marksOf(asker, "my-thread")).toEqual([null, "seen", null, null, "sent"]);
  expect(await marksOf(helper, "give-thread")).toEqual(["seen", null, "seen", "seen", null]);

  // The helper reloads: the answer's own page, with the whole conversation.
  await helper.reload();
  await expect(helper).toHaveURL(/\/my\/given\//, { timeout: 20_000 });
  await expect(helper.getByTestId("my-answer-thread").locator("li")).toHaveCount(5, { timeout: 20_000 });
  expect(await linesOf(helper, "my-answer-thread")).toEqual(forHelper(askerSees));

  // The asker reloads and comes back in.
  await asker.reload();
  await pickDevAccount(asker, 1);
  await expect(asker.getByTestId("my-unlock")).toHaveAttribute("data-value", "unlocked", { timeout: 20_000 });
  await expect(asker.getByTestId("my-thread").locator("li")).toHaveCount(5, { timeout: 20_000 });
  expect(await linesOf(asker, "my-thread")).toEqual(askerSees);
  await close(contexts);
});

test("the same words twice are two messages, words typed while one is on its way stay, and five quick ones keep their order after a reload", async ({ browser, baseURL }) => {
  const { asker, helper, contexts } = await started(browser, baseURL!);
  // Typed and sent without waiting for the one before: the field is never cleared under the typing.
  const said = ["ok", "ok", "one", "two", "three"];
  for (const text of said) {
    await helper.getByTestId("give-reply-input").fill(text);
    await helper.getByTestId("give-reply-send").click();
  }
  const askerSees = [`helper: ${ANSWER}`, ...said.map((text) => `helper: ${text}`)];
  await expect(asker.getByTestId("my-thread").locator('[data-from="helper"]')).toHaveCount(6, { timeout: 15_000 });
  expect(await linesOf(asker, "my-thread")).toEqual(askerSees);
  expect(await linesOf(helper, "give-thread")).toEqual(forHelper(askerSees));

  for (const text of ["yes", "yes"]) {
    await asker.getByTestId("my-reply-input").fill(text);
    await asker.getByTestId("my-reply-send").click();
  }
  await expect(helper.getByTestId("give-thread").locator('[data-from="asker"]')).toHaveCount(2, { timeout: 15_000 });
  const both = [...askerSees, "you: yes", "you: yes"];
  expect(await linesOf(asker, "my-thread")).toEqual(both);
  expect(await linesOf(helper, "give-thread")).toEqual(forHelper(both));

  await asker.reload();
  await pickDevAccount(asker, 1);
  await expect(asker.getByTestId("my-thread").locator("li")).toHaveCount(8, { timeout: 20_000 });
  expect(await linesOf(asker, "my-thread")).toEqual(both);
  await helper.reload();
  await expect(helper.getByTestId("my-answer-thread").locator("li")).toHaveCount(8, { timeout: 20_000 });
  expect(await linesOf(helper, "my-answer-thread")).toEqual(forHelper(both));
  await close(contexts);
});

test("a relay that kept nothing: after both sides reload, each still has the other's messages", async ({ browser, baseURL }) => {
  const { asker, helper, contexts } = await started(browser, baseURL!);
  await askerSays(asker, "Is it open before nine?");
  await expect(helper.getByTestId("give-thread").locator('[data-from="asker"]')).toHaveCount(1, { timeout: 15_000 });
  await helperSays(helper, "From eight on weekdays.");
  await expect(asker.getByTestId("my-thread").locator('[data-from="helper"]')).toHaveCount(2, { timeout: 15_000 });

  // The stand's relay keeps events in memory: stopped and started, it has none of them.
  stopService(slot, "relay");
  startService(slot, "relay");

  const askerSees = [`helper: ${ANSWER}`, "you: Is it open before nine?", "helper: From eight on weekdays."];
  await helper.reload();
  await expect(helper).toHaveURL(/\/my\/given\//, { timeout: 20_000 });
  await expect(helper.getByTestId("my-answer-thread").locator("li")).toHaveCount(3, { timeout: 20_000 });
  expect(await linesOf(helper, "my-answer-thread")).toEqual(forHelper(askerSees));
  // The list's row counts the asker's messages from the device too. The answers this device sent
  // are a list of their own (/my/given), apart from the Hands raised on it.
  await helper.goto("/my/given");
  await expect(helper.getByTestId("my-answer-replies")).toHaveAttribute("data-value", "1", { timeout: 20_000 });

  await asker.reload();
  await pickDevAccount(asker, 1);
  await expect(asker.getByTestId("my-unlock")).toHaveAttribute("data-value", "unlocked", { timeout: 20_000 });
  await expect(asker.getByTestId("my-thread").locator("li")).toHaveCount(3, { timeout: 20_000 });
  expect(await linesOf(asker, "my-thread")).toEqual(askerSees);
  await close(contexts);
});

test("the asker writes while the relay is away: the message waits with its mark, survives a reload, and goes by itself when the relay is back", async ({ browser, baseURL }) => {
  const { asker, helper, contexts } = await started(browser, baseURL!);
  stopService(slot, "relay");
  await askerSays(asker, "Is it open before nine?");
  // On screen at once, the field free, and marked as waiting; then said in words, with the way to try now.
  await expect(asker.getByTestId("my-reply-input")).toHaveValue("");
  await expect(asker.getByTestId("my-thread").locator('[data-from="you"]')).toHaveAttribute("data-state", "waiting");
  await expect(asker.getByTestId("my-reply-state")).toHaveAttribute("data-value", "waiting");
  await expect(asker.getByTestId("my-answer")).toContainText("Not delivered yet.", { timeout: 15_000 });

  // The page is reloaded and nobody comes back in: the reply is on the device with its wrap, and needs no key to go.
  await asker.reload();
  await expect(asker.getByTestId("my-answer")).toBeVisible({ timeout: 20_000 });
  startService(slot, "relay");
  await expect(helper.getByTestId("give-thread").locator('[data-from="asker"]')).toHaveCount(1, { timeout: 45_000 });
  expect(await linesOf(helper, "give-thread")).toEqual([`you: ${ANSWER}`, "asker: Is it open before nine?"]);

  await pickDevAccount(asker, 1);
  await expect(asker.getByTestId("my-unlock")).toHaveAttribute("data-value", "unlocked", { timeout: 20_000 });
  await expect(asker.getByTestId("my-thread").locator('[data-from="you"]')).toHaveAttribute("data-state", "sent", { timeout: 45_000 });
  expect(await linesOf(asker, "my-thread")).toEqual([`helper: ${ANSWER}`, "you: Is it open before nine?"]);
  await close(contexts);
});

test("two tabs of the asker: what one writes and what arrives stand in both", async ({ browser, baseURL }) => {
  const { raised, asker, helper, contexts } = await started(browser, baseURL!);
  const second = await contexts[0]!.newPage();
  await askerIn(second, raised);
  await expect(second.getByTestId("my-thread").locator('[data-from="helper"]')).toHaveCount(1, { timeout: 20_000 });
  await askerSays(asker, "Is it open before nine?");
  await expect(second.getByTestId("my-thread").locator('[data-from="you"]')).toHaveCount(1, { timeout: 10_000 });
  await helperSays(helper, "From eight.");
  const askerSees = [`helper: ${ANSWER}`, "you: Is it open before nine?", "helper: From eight."];
  for (const tab of [asker, second]) {
    await expect(tab.getByTestId("my-thread").locator('[data-from="helper"]')).toHaveCount(2, { timeout: 15_000 });
    expect(await linesOf(tab, "my-thread")).toEqual(askerSees);
  }
  await close(contexts);
});

const MIN = 60_000;

for (const [name, clocks] of [
  ["the helper's clock ten minutes ahead", { helper: 10 * MIN }],
  ["the helper's clock ten minutes behind", { helper: -10 * MIN }],
  ["the asker's clock twenty minutes behind", { asker: -20 * MIN }],
] as const) {
  test(`${name}: both sides read the conversation in the order it happened, with the right marks`, async ({ browser, baseURL }) => {
    const { asker, helper, contexts } = await started(browser, baseURL!, clocks);
    await helperSays(helper, "From eight on weekdays.");
    await expect(asker.getByTestId("my-thread").locator('[data-from="helper"]')).toHaveCount(2, { timeout: 15_000 });
    await askerSays(asker, "And at the weekend?");
    await expect(helper.getByTestId("give-thread").locator('[data-from="asker"]')).toHaveCount(1, { timeout: 15_000 });
    await helperSays(helper, "Ten at the weekend.");
    await expect(asker.getByTestId("my-thread").locator('[data-from="helper"]')).toHaveCount(3, { timeout: 15_000 });
    const askerSees = [`helper: ${ANSWER}`, "helper: From eight on weekdays.", "you: And at the weekend?", "helper: Ten at the weekend."];
    expect(await linesOf(asker, "my-thread")).toEqual(askerSees);
    expect(await linesOf(helper, "give-thread")).toEqual(forHelper(askerSees));
    // Two ticks only for what the other person wrote after: never by comparing the two clocks.
    expect(await marksOf(asker, "my-thread")).toEqual([null, null, "seen", null]);
    expect(await marksOf(helper, "give-thread")).toEqual(["seen", "seen", null, "sent"]);
    await close(contexts);
  });
}

test("a relay slow to acknowledge: the asker's message is one message on both sides", async ({ browser, baseURL }) => {
  const { raised, asker, helper, contexts } = await started(browser, baseURL!);
  // From `slow` on, the relay's acknowledgements reach the asker's page four seconds late: later than the page waits for one.
  let slow = false;
  await asker.routeWebSocket(/./, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((message) => server.send(message));
    server.onMessage((message) => {
      if (slow && typeof message === "string" && message.startsWith('["OK"')) setTimeout(() => ws.send(message), 4_000);
      else ws.send(message);
    });
  });
  await askerIn(asker, raised);
  await expect(asker.getByTestId("my-thread").locator('[data-from="helper"]')).toHaveCount(1, { timeout: 20_000 });
  slow = true;
  await askerSays(asker, "Is it open before nine?");
  // The relay has it though the page was not told in time: the page tries the same message again, and the relay takes it as one.
  await expect(asker.getByTestId("my-thread").locator('[data-from="you"]')).toHaveAttribute("data-state", "waiting");
  await expect(helper.getByTestId("give-thread").locator('[data-from="asker"]')).toHaveCount(1, { timeout: 15_000 });
  slow = false;
  await expect(asker.getByTestId("my-thread").locator('[data-from="you"]')).toHaveAttribute("data-state", "sent", { timeout: 30_000 });
  await expect(asker.getByTestId("my-thread").locator('[data-from="you"]')).toHaveCount(1);
  await expect(helper.getByTestId("give-thread").locator('[data-from="asker"]')).toHaveCount(1);
  await close(contexts);
});

test("a connection that goes silent without closing: woken, the page connects again and the message arrives", async ({ browser, baseURL }) => {
  const { raised, asker, helper, contexts } = await started(browser, baseURL!);
  // Every connection open when `dead` is set stops carrying anything and never closes: what a
  // phone's network does when it changes under an open page. Connections made later work.
  let dead = false;
  await asker.routeWebSocket(/./, (ws) => {
    const born = dead;
    const server = ws.connectToServer();
    ws.onMessage((message) => {
      if (born || !dead) server.send(message);
    });
    server.onMessage((message) => {
      if (born || !dead) ws.send(message);
    });
  });
  await askerIn(asker, raised);
  await expect(asker.getByTestId("my-thread").locator('[data-from="helper"]')).toHaveCount(1, { timeout: 20_000 });
  dead = true;
  await helperSays(helper, "From eight on weekdays.");
  await asker.waitForTimeout(1_500);
  await expect(asker.getByTestId("my-thread").locator('[data-from="helper"]')).toHaveCount(1);
  // The page is looked at again (left alone it asks by itself, after 25 seconds of silence).
  await asker.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(asker.getByTestId("my-thread").locator('[data-from="helper"]')).toHaveCount(2, { timeout: 15_000 });
  await close(contexts);
});

test("a thanked hand: the conversation stays on both sides, and both can still write", async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  const { raised, asker, helper, contexts } = await started(browser, baseURL!);
  await askerSays(asker, "Thank you, that is the one.");
  await expect(helper.getByTestId("give-thread").locator('[data-from="asker"]')).toHaveCount(1, { timeout: 15_000 });
  await asker.getByTestId("my-answer-thank").click();
  await expect(asker.getByTestId("thank-swipe")).toBeEnabled({ timeout: 30_000 });
  await asker.getByTestId("thank-swipe").click();
  await expect(asker.getByTestId("thank-done")).toBeVisible({ timeout: 45_000 });

  await askerIn(asker, raised);
  await expect(asker.getByTestId("my-answer")).toContainText("This hand is closed", { timeout: 20_000 });
  await expect(asker.getByTestId("my-thread").locator("li")).toHaveCount(2, { timeout: 20_000 });
  await helperSays(helper, "Glad it helped.");
  await expect(asker.getByTestId("my-thread").locator('[data-from="helper"]')).toHaveCount(2, { timeout: 15_000 });
  await askerSays(asker, "See you there.");
  const askerSees = [`helper: ${ANSWER}`, "you: Thank you, that is the one.", "helper: Glad it helped.", "you: See you there."];
  expect(await linesOf(asker, "my-thread")).toEqual(askerSees);
  await expect(helper.getByTestId("give-thread").locator('[data-from="asker"]')).toHaveCount(2, { timeout: 15_000 });
  expect(await linesOf(helper, "give-thread")).toEqual(forHelper(askerSees));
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

test("without the asker's account the device holds no words: the page says how many messages it keeps, another account opens nothing, and the asker gets it all back", async ({ browser, baseURL }) => {
  const { raised, asker, helper, contexts } = await started(browser, baseURL!);
  await askerSays(asker, "Is it open before nine?");
  await expect(helper.getByTestId("give-thread").locator('[data-from="asker"]')).toHaveCount(1, { timeout: 15_000 });
  await helperSays(helper, "From eight on weekdays.");
  await expect(asker.getByTestId("my-thread").locator('[data-from="helper"]')).toHaveCount(2, { timeout: 15_000 });
  const askerSees = [`helper: ${ANSWER}`, "you: Is it open before nine?", "helper: From eight on weekdays."];
  const words = [ANSWER, "Is it open before nine?", "From eight on weekdays.", raised.title, raised.content];

  // With the asker in, the same store already holds ciphertext: the account's key is in the tab's memory only.
  await expect
    .poll(
      async () => {
        const kept = await deviceText(asker);
        return words.filter((one) => kept.includes(one));
      },
      { timeout: 15_000 },
    )
    .toEqual([]);

  // Reloaded: the stand's accounts do not outlive a reload, so nobody is in.
  await asker.reload();
  await expect(asker.getByTestId("my-answers")).toHaveAttribute("data-state", "locked", { timeout: 20_000 });
  const locked = asker.getByTestId("my-thread-locked");
  await expect(locked).toHaveAttribute("data-value", "3", { timeout: 20_000 });
  await expect(locked).toHaveText("3 messages are kept on this device, locked with your account.");
  await expect(asker.getByTestId("my-thread")).toHaveCount(0);
  await expect(asker.getByTestId("my-reply-input")).toHaveCount(0);
  const page = await asker.getByTestId("shell-main").innerText();
  for (const one of words) expect(page).not.toContain(one);

  // Another account: its own key opens nothing of this Hand.
  await pickDevAccount(asker, 2);
  await expect(asker.getByTestId("my-other-account")).toBeVisible({ timeout: 20_000 });
  await expect(asker.getByTestId("my-thread-locked")).toHaveAttribute("data-value", "3");
  await expect(asker.getByTestId("my-thread")).toHaveCount(0);
  // What the helper writes meanwhile is not read: that needs the Hand's key.
  await helperSays(helper, "Ten at the weekend.");

  // The asker: the same confirmation gives the same key, the words are back, and the new message is read.
  await pickDevAccount(asker, 1);
  await expect(asker.getByTestId("my-unlock")).toHaveAttribute("data-value", "unlocked", { timeout: 20_000 });
  await expect(asker.getByTestId("my-thread").locator("li")).toHaveCount(4, { timeout: 20_000 });
  expect(await linesOf(asker, "my-thread")).toEqual([...askerSees, "helper: Ten at the weekend."]);
  await expect(asker.getByTestId("my-thread-locked")).toHaveCount(0);
  await expect(asker.getByTestId("my-reply-input")).toBeVisible();
  await expect(asker.getByTestId("shell-main")).toContainText(raised.title);
  await close(contexts);
});

test("logging out closes the conversation at once: no words on the page or in the device's store, and nothing more is read until the asker is back", async ({ browser, baseURL }) => {
  const { asker, helper, contexts } = await started(browser, baseURL!);
  await askerSays(asker, "Is it open before nine?");
  await expect(helper.getByTestId("give-thread").locator('[data-from="asker"]')).toHaveCount(1, { timeout: 15_000 });

  await asker.getByTestId("shell-person-open").click();
  await asker.getByTestId("shell-person-log-out").click();
  // The same tab, no reload: the conversation is a number, the field is gone.
  await expect(asker.getByTestId("my-thread-locked")).toHaveAttribute("data-value", "2", { timeout: 10_000 });
  await expect(asker.getByTestId("my-thread")).toHaveCount(0);
  await expect(asker.getByTestId("my-reply-input")).toHaveCount(0);
  const kept = await deviceText(asker);
  for (const one of [ANSWER, "Is it open before nine?"]) expect(kept).not.toContain(one);

  // The tab no longer listens on the Hand's inbox: what arrives now is not stored.
  await helperSays(helper, "From eight on weekdays.");
  await asker.waitForTimeout(2_500);
  await expect(asker.getByTestId("my-thread-locked")).toHaveAttribute("data-value", "2");

  await pickDevAccount(asker, 1);
  await expect(asker.getByTestId("my-unlock")).toHaveAttribute("data-value", "unlocked", { timeout: 20_000 });
  await expect(asker.getByTestId("my-thread").locator("li")).toHaveCount(3, { timeout: 20_000 });
  expect(await linesOf(asker, "my-thread")).toEqual([`helper: ${ANSWER}`, "you: Is it open before nine?", "helper: From eight on weekdays."]);
  await close(contexts);
});

test("while the chain is slow to answer, an answer Core accepted before shows its conversation at once, and Thank only once Core has answered again", async ({ browser, baseURL }) => {
  const { asker, helper, contexts } = await started(browser, baseURL!);
  await askerSays(asker, "Is it open before nine?");
  await expect(helper.getByTestId("give-thread").locator('[data-from="asker"]')).toHaveCount(1, { timeout: 15_000 });
  // Core has said yes on this visit: the card is an answer, with its action.
  await expect(asker.getByTestId("my-answer-thank")).toBeVisible({ timeout: 20_000 });

  // From now on every question to a contract takes six seconds, as a public network can on a bad day.
  const rpc = new URL(readStand(slot).rpc).origin;
  let slow = true;
  await asker.route(`${rpc}/**`, async (route) => {
    if (slow && (route.request().postData() ?? "").includes("eth_call")) await new Promise((resolve) => setTimeout(resolve, 6_000));
    await route.continue();
  });
  await asker.reload();
  await pickDevAccount(asker, 1);
  await expect(asker.getByTestId("my-unlock")).toHaveAttribute("data-value", "unlocked", { timeout: 20_000 });
  // The conversation is the device's and stands as soon as the account is in, said to be checked,
  // with nothing to act on.
  const kept = asker.getByTestId("my-answer-kept");
  await expect(kept).toBeVisible({ timeout: 4_000 });
  await expect(asker.getByTestId("my-thread").locator("li")).toHaveCount(2, { timeout: 4_000 });
  expect(await linesOf(asker, "my-thread")).toEqual([`helper: ${ANSWER}`, "you: Is it open before nine?"]);
  await expect(kept).toContainText("Checking this answer with the contract");
  await expect(asker.getByTestId("my-answer-thank")).toHaveCount(0);
  await expect(asker.getByTestId("my-answer")).toHaveCount(0);

  // The chain answers at its pace again, and Core with it: the card is an answer once more, with
  // its action, and the conversation unchanged.
  slow = false;
  await expect(asker.getByTestId("my-answer-thank")).toBeVisible({ timeout: 40_000 });
  await expect(asker.getByTestId("my-answer-kept")).toHaveCount(0);
  expect(await linesOf(asker, "my-thread")).toEqual([`helper: ${ANSWER}`, "you: Is it open before nine?"]);
  await close(contexts);
});
