/**
 * My hands in a real browser against a real local chain and
 * relay:
 *
 *   STAND_SLOT=5 bunx playwright test tests/e2e/smoke/my.spec.ts
 *   STAND_FILE=<folder>/stand.json STAND_BASE_URL=http://127.0.0.1:<port> bunx playwright test tests/e2e/smoke/my.spec.ts
 *     (a stand on other ports: tests/e2e/lib/feat-my/own-stand.ts)
 *
 * - a Hand raised as a device raises it (tests/e2e/lib/feat-my/raise.ts: its own random book,
 *   n = 0) is written into the device's store through the app's own store functions; after a
 *   reload and one unlock, "Show the link again" writes an address that opens the same Hand with
 *   its words;
 * - a give envelope sent to the Hand's inbox by `craft deliver-send` shows as an answer only once
 *   Core's checkGive said yes; one with a broken giver confirmation shows as refused with its
 *   sentence; a reply typed here arrives at `craft deliver-listen` on the giver's key;
 * - the seed's test book typed into "Rebuild a link from another device's code" rebuilds a seeded
 *   Hand's link, which opens with its words not arrived;
 * - "Add a hand by its number" refuses a Hand raised by another account;
 * - while the session is locked the list and the Hand's page say the answers are locked, in both
 *   languages, and never that there are none; "No answers yet" comes only after every relay has
 *   answered an unlocked read; with no relay in reach the screen says that instead;
 * - the giver's words are quoted “…” in English and «…» in Russian;
 * - an account's Hands raised elsewhere stand in its list by number, read from Core with no
 *   confirmation and written nowhere; a network that does not answer is said, never an empty list;
 * - no eth_getLogs without a handId topic is sent by these screens (every RPC request is read).
 */
import { join, resolve } from "node:path";

import { expect, test, type Page } from "@playwright/test";
import { privateKeyToAccount } from "viem/accounts";

import { account, NOT_SET_UP, pickDevAccount } from "../lib/accounts";
import { deviceAll, deviceDelete, devicePut, handKey } from "../lib/feat-my/store";
import { lensOn } from "../lib/lens";
import { jump, rpc } from "../lib/rpc";
import { readStand, runProgram, seed, standSlot, startService, stopService } from "../lib/stand";
import { HOLD_PRESS_MS } from "../lib/ways";

test.describe.configure({ mode: "serial" });

const stand = readStand();
const STAND = process.env.STAND_FILE ? ["--stand", resolve(process.env.STAND_FILE)] : ["--slot", String(standSlot())];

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
  expiry: number;
  rootKey: string;
  inbox: string;
  inboxSecret: string;
  replySecret: string;
  /** The first live link, as the raise screen hands it out. */
  address: string;
}

function json<T>(script: string, args: string[], allowFailure = false): T {
  const { stdout } = runProgram(script, [...args, ...STAND], { allowFailure });
  return JSON.parse(stdout) as T;
}
const craft = <T = Record<string, unknown>>(...args: string[]) => json<T>("tests/e2e/lib/craft.ts", args, true);
const myRaise = (...args: string[]) => json<MyRaise>("tests/e2e/lib/feat-my/raise.ts", args);
const keyOf = (r: { chainId: number; core: string; handId: string }) => `${r.chainId}:${r.core.toLowerCase()}:${r.handId}`;

/** Reads every request to the chain's RPC and keeps each eth_getLogs that names no handId topic. */
function watchLogs(page: Page): { unbounded: unknown[]; getLogs: number } {
  const seen = { unbounded: [] as unknown[], getLogs: 0 };
  const origin = new URL(stand.rpc).origin;
  page.on("request", (request) => {
    if (new URL(request.url()).origin !== origin || request.method() !== "POST") return;
    let body: unknown;
    try {
      body = request.postDataJSON();
    } catch {
      return;
    }
    for (const call of Array.isArray(body) ? body : [body]) {
      const { method, params } = (call ?? {}) as { method?: string; params?: { topics?: unknown[] }[] };
      if (method !== "eth_getLogs") continue;
      seen.getLogs++;
      const topics = params?.[0]?.topics;
      if (!Array.isArray(topics) || topics[1] === undefined || topics[1] === null) seen.unbounded.push(call);
    }
  });
  return seen;
}

/** Writes the Hand into this browser's device store, in the shape the app's store/db.ts keeps. */
async function keepOnDevice(page: Page, r: MyRaise, repeats = true, marks?: Record<string, string>): Promise<void> {
  // An account whose confirmations differ: the raise learned it from two answers, and kept the verdict and the Hand's reply key.
  await devicePut(page, [
    { store: "books", value: { raiser: r.raiser.toLowerCase(), book: r.book, next: r.n + 1, repeats, ...(marks ? { marks } : {}) } },
    {
      store: "hands",
      value: {
        intent: `smoke-${r.handId}`,
        raiser: r.raiser.toLowerCase(),
        chainId: r.chainId,
        core: r.core,
        book: r.book,
        n: r.n,
        mode: r.mode,
        title: r.title,
        content: r.content,
        ...(r.salt ? { salt: r.salt } : {}),
        hand: handKey(r.chainId, r.core, r.handId),
        handId: r.handId,
        status: "up",
        ...(repeats ? {} : { inboxSecret: r.inboxSecret, replySecret: r.replySecret }),
      },
    },
  ]);
}

/**
 * Unlocked: logged in as the dev wallet's account `who`, whose confirmation needs no window, so
 * the lock opens by itself (an account with a window of its own would press the button instead).
 */
async function unlock(page: Page, who = 1): Promise<void> {
  if (!(await page.getByTestId("shell-person-open").isVisible())) await pickDevAccount(page, who);
  await expect(page.getByTestId("my-unlock")).toHaveAttribute("data-value", "unlocked", { timeout: 20_000 });
}

/** The device's list, connected as account 1 (the raiser), after a reload. */
async function openMine(page: Page, raised: MyRaise): Promise<void> {
  await page.goto("/my/raised");
  await keepOnDevice(page, raised);
  await page.reload();
  await pickDevAccount(page, 1);
  await expect(page.getByTestId("shell-person-open").first()).toHaveAttribute("data-value", account(1).address);
}

let mine: MyRaise;
let liveAddress: string;

test.beforeAll(() => {
  // Three days: the "keep it open longer?" band must show.
  mine = myRaise("--days", "3");
});

test("raised on this device, reloaded, unlocked: Show the link again writes an address that opens the same hand", async ({ page }) => {
  const logs = watchLogs(page);
  await page.goto("/my/raised");
  // An empty list is one phrase and one action, and with nobody in one line on hands raised elsewhere: no second way in under the header's, nothing about where the list lives.
  await expect(page.getByTestId("my-empty")).toBeVisible();
  await expect(page.getByTestId("my-device-only")).toHaveCount(0);
  await expect(page.getByTestId("my-empty-log-in")).toBeVisible();
  await expect(page.locator('[data-screen="my"]').getByTestId("connect-wallet")).toHaveCount(0);

  await openMine(page, mine);
  const item = page.locator(`[data-testid="my-item"][data-value="${keyOf(mine)}"]`);
  await expect(item).toContainText(mine.title);
  await expect(item).toHaveAttribute("data-state", "open");
  // A hand is one row that opens it: no button of its own, and what it pays is its page's to say.
  await expect(item.getByRole("button")).toHaveCount(0);
  await expect(item.getByRole("link")).toHaveCount(1);
  await expect(item).toContainText(/2 days left|3 days left/);

  await unlock(page);
  await item.getByRole("link", { name: mine.title }).click();
  await expect(page).toHaveURL(new RegExp(`/my/raised/${mine.handId}$`));
  await expect(page.getByTestId("hand-card")).toContainText(mine.title); // the kept words matched Core's dataHash
  // The page is the hand, its answers and a short list of what else can be done: the days left stand
  // on the row that keeps it open longer, and nothing leads back but the header.
  await expect(page.getByTestId("my-keep-open")).toHaveAttribute("href", `/care/${mine.handId}`);
  await expect(page.getByTestId("my-care-band")).toHaveText(/2 days left|3 days left/);
  await expect(page.getByRole("link", { name: /All my hands/ })).toHaveCount(0);

  // The way back without relays or the site is the lens's: the Hand's number, and its long link once
  // shown, with one line to keep them. The calm view says none of it.
  const keep = page.getByTestId("my-keep");
  await expect(keep).toHaveCount(0);
  await lensOn(page);
  await expect(keep).toContainText(`handId ${mine.handId} · chain ${stand.chainId}`);
  await expect(keep.getByTestId("my-keep-long")).toHaveCount(0);
  await expect(keep).toContainText("Keep this number. With it you can come back to this hand without us.");

  await page.getByTestId("my-show-link").click();
  const row = page.getByTestId("my-link-row");
  await expect(row).toHaveAttribute("data-words", "attached");
  liveAddress = (await row.getAttribute("data-value"))!;
  expect(liveAddress.startsWith(`${stand.site}/${mine.handId}?d=`)).toBe(true);

  // Once shown, the long link stands beside the number, with one line to keep both.
  await expect(keep.getByTestId("my-keep-long")).toHaveAttribute("data-value", liveAddress);
  await expect(keep).toContainText("Keep this number and this long link. With them you can come back to this hand without us.");

  const opened = craft<{ ok: boolean; handId: string; state: string; description: { status: string; title?: string; content?: string } }>("open", liveAddress);
  expect(opened.ok).toBe(true);
  expect(opened.handId).toBe(mine.handId);
  expect(opened.state).toBe("open");
  expect(opened.description).toMatchObject({ status: "attached", title: mine.title, content: mine.content });

  // The same address opens in a fresh tab of this browser: the fragment is read and dropped.
  // (Written for the site the build names; opened on whichever origin this run serves the app from.)
  const origin = new URL(page.url()).origin;
  const fresh = await page.context().newPage();
  await fresh.goto(`${origin}${liveAddress.slice(new URL(liveAddress).origin.length)}`);
  await expect(fresh).toHaveURL(`${origin}/${mine.handId}${new URL(liveAddress).search}`);
  await fresh.close();

  expect(logs.unbounded).toEqual([]);
});

test("a give in the inbox is an answer only after Core's checkGive; a broken one is refused with its sentence; a reply reaches the giver", async ({ page }) => {
  const logs = watchLogs(page);
  const give = craft<{ ok: boolean; address: string; giveHash: string }>("give", liveAddress, "--giver", "4");
  expect(give.ok).toBe(true);
  const broken = craft<{ ok: boolean; address: string }>("tamper", give.address, "--how", "giver-sig");
  expect(broken.ok).toBe(true);
  const words = "Café Lumen, two minutes from the station: sockets everywhere, opens at eight.";
  const sent = craft<{ ok: boolean; acks: number; chatSecret: string; replyTo: string }>("deliver-send", give.address, "--text", words);
  expect(sent).toMatchObject({ ok: true, acks: 1 });
  const brokenWords = "The same, with a confirmation that does not check out.";
  const sentBroken = craft<{ ok: boolean }>("deliver-send", broken.address, "--text", brokenWords);
  expect(sentBroken.ok).toBe(true);

  await openMine(page, mine);
  await page.goto(`/my/raised/${mine.handId}`);
  await pickDevAccount(page, 1);
  await unlock(page);

  const answer = page.locator(`[data-testid="my-answer"][data-value="${give.giveHash}"]`);
  await expect(answer).toBeVisible({ timeout: 20_000 });
  // The answer is the conversation's first message, on the giver's side, with no label over it.
  await expect(answer.getByTestId("my-thread").locator('[data-from="giver"]').first()).toContainText(words);
  await expect(answer).not.toContainText(/Their words/);
  await expect(answer).toContainText(/The helper gets the whole/);
  await expect(answer.getByTestId("my-answer-thank")).toBeVisible();
  const refused = page.locator('[data-testid="my-answer-refused"][data-value="core.InvalidGiverSig"]');
  await expect(refused).toBeVisible();
  await expect(refused).toContainText("The helper's confirmation doesn't check out.");
  await expect(page.getByTestId("my-answer")).toHaveCount(1);

  // A refused answer's words are quoted as each language quotes: “…” in English, «…» in Russian.
  // An accepted one stands as a message, and a message needs no quotes.
  await expect(refused).toContainText(`“${brokenWords}”`);
  await expect(answer).not.toContainText(/[“”]/);
  await page.getByTestId("shell-lang").click();
  await page.getByTestId("shell-lang-ru").click();
  await expect(refused).toContainText(`«${brokenWords}»`);
  await expect(page.getByTestId("my-answers")).not.toContainText(/[“”]/);
  await page.getByTestId("shell-lang").click();
  await page.getByTestId("shell-lang-en").click();
  await expect(refused).toContainText(`“${brokenWords}”`);

  // While the field holds words, sending them is the next thing to do: "Thank" steps aside for
  // the field's own button, and comes back once the words went.
  const reply = "Thank you! Is it quiet in the mornings?";
  await expect(answer.getByTestId("my-answer-thank")).not.toHaveAttribute("data-aside", "");
  await answer.getByTestId("my-reply-input").fill(reply);
  await expect(answer.getByTestId("my-answer-thank")).toHaveAttribute("data-aside", "");
  await answer.getByTestId("my-reply-send").click();
  await expect(answer.getByTestId("my-answer-thank")).not.toHaveAttribute("data-aside", "");
  // A reply that went stands in the conversation, on the raiser's side: that is its sign.
  await expect(answer.getByTestId("my-reply-state")).toHaveAttribute("data-value", "sent");
  await expect(answer.getByTestId("my-thread").locator('[data-from="you"]')).toContainText(reply);
  const heard = craft<{ ok: boolean; envelopes: { kind: string; text?: string; replyTo: string; hand: { handId: string } }[] }>("deliver-listen", "--secret", sent.chatSecret, "--wait", "8000");
  expect(heard.ok).toBe(true);
  expect(heard.envelopes).toContainEqual(expect.objectContaining({ kind: "note", text: reply, replyTo: mine.inbox, hand: expect.objectContaining({ handId: mine.handId }) }));

  // The raiser's own line is there after a reload too: no relay sends it back, the device kept it.
  await page.reload();
  await pickDevAccount(page, 1);
  await unlock(page);
  await expect(page.locator(`[data-testid="my-answer"][data-value="${give.giveHash}"]`)).toContainText(reply, { timeout: 20_000 });

  // On /my the count says one answer: the refused one is not counted.
  await page.goto("/my/raised");
  await pickDevAccount(page, 1);
  await expect(page.locator(`[data-testid="my-item"][data-value="${keyOf(mine)}"] [data-testid="my-answer-count"]`)).toHaveAttribute("data-value", "1");

  // Words typed and not sent are not lost to a press on "Thank": the way back finds them in the field.
  await page.goto(`/my/raised/${mine.handId}`);
  await pickDevAccount(page, 1);
  await unlock(page);
  const again = page.locator(`[data-testid="my-answer"][data-value="${give.giveHash}"]`);
  const unsent = "One more thing before I thank you";
  await again.getByTestId("my-reply-input").fill(unsent);
  await again.getByTestId("my-answer-thank").click();
  await expect(page).toHaveURL(/\/thank$/);
  await page.goBack();
  await expect(again.getByTestId("my-reply-input")).toHaveValue(unsent, { timeout: 20_000 });
  await again.getByTestId("my-reply-input").fill("");

  // Thank hands the give address to /thank through the tab's memory.
  await again.getByTestId("my-answer-thank").click();
  await expect(page).toHaveURL(/\/thank$/);
  // /thank takes the handed-over give link from the tab's memory: Core's check runs and the table shows.
  await expect(page.getByTestId("thank-predicted")).toBeVisible({ timeout: 20_000 });

  expect(logs.unbounded).toEqual([]);
});

test("a hand raised on another device stands in the list by its number, with what it pays and its days left; nothing is confirmed and nothing is kept", async ({ page }) => {
  const logs = watchLogs(page);
  const title = "Who can water two plants while I am away?";
  const there = myRaise("--title", title, "--reward", "37");
  const here = myRaise("--title", "Who has a spare desk lamp?");
  const row = (r: MyRaise) => page.locator(`[data-testid="my-item"][data-value="${keyOf(r)}"]`);

  await page.goto("/my/raised");
  await expect(page.getByTestId("my-empty")).toContainText("from this device");
  await pickDevAccount(page, 1);
  await expect(row(there)).toHaveAttribute("data-from", "core", { timeout: 20_000 });
  await expect(row(there)).toHaveAttribute("data-state", "open");
  await expect(row(there)).toContainText(`Hand ${there.handId}`);
  await expect(row(there)).toContainText(/\$37/);
  await expect(row(there)).toContainText(/(29|30) days left/);
  await expect(row(there)).not.toContainText(title);
  // It says nothing of answers it cannot read; the account's keys may open the copy its other device gave the relays.
  await expect(row(there).getByTestId("my-answer-count")).toHaveCount(0);
  await expect(page.getByTestId("my-unlock")).toHaveCount(1);
  await expect(page.getByTestId("my-no-words")).toBeVisible();
  await expect(page.getByTestId("my-partial")).toHaveCount(0);
  await expect(page.getByTestId("my-device-only")).toHaveCount(0);
  expect((await deviceAll<{ handId?: string }>(page, "hands")).filter((r) => r.handId === String(there.handId))).toEqual([]);

  // The person sheet counts what the list shows.
  const listed = await page.getByTestId("my-item").count();
  await page.getByTestId("shell-person-open").click();
  await expect(page.getByTestId("shell-person-hands")).toHaveText(new RegExp(`^Raised\\s*${listed}$`));
  await page.keyboard.press("Escape");

  // Its page has the Hand and its money, and says where the rest is instead of asking to add it.
  await row(there).getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`/my/raised/${there.handId}$`));
  await expect(page.getByTestId("my-elsewhere")).toBeVisible();
  await expect(page.getByTestId("my-keep-open")).toHaveAttribute("href", `/care/${there.handId}`);
  await page.goBack();

  // One this device keeps has its words and stands once, among the others, newest first.
  await keepOnDevice(page, here);
  await page.reload();
  await pickDevAccount(page, 1);
  await expect(row(here)).toContainText(here.title);
  await expect(row(there)).toHaveAttribute("data-from", "core", { timeout: 20_000 });
  await expect(row(here)).toHaveCount(1);
  await expect(row(here)).not.toHaveAttribute("data-from", "core");
  const numbers = await page.getByTestId("my-item").evaluateAll((items) => items.map((item) => Number(item.getAttribute("data-value")!.split(":")[2])));
  expect(numbers).toEqual([...numbers].sort((a, b) => b - a));

  // Logged out, the list is this device's again.
  await page.getByTestId("shell-person-open").click();
  await page.getByTestId("shell-person-log-out").click();
  await expect(row(there)).toHaveCount(0);
  await expect(row(here)).toBeVisible();
  expect(logs.unbounded).toEqual([]);
});

test("a thanked and a refunded hand raised on another device stand in the list with how they ended, and the thanked one's page says who got what", async ({ page }) => {
  const run = seed<{ fixtures: Record<"thanked" | "refunded", { handId: string }> }>(standSlot(), ["thanked", "refunded"]);
  const row = (handId: string) => page.locator(`[data-testid="my-item"][data-value="${stand.chainId}:${stand.core.toLowerCase()}:${handId}"]`);
  const thanked = String(run.fixtures.thanked.handId);
  const refunded = String(run.fixtures.refunded.handId);
  await page.goto("/my/raised");
  await pickDevAccount(page, 1);
  for (const [handId, state, says] of [[thanked, "thanked", /Thanked on /], [refunded, "refunded", /The reward went back on /]] as const) {
    await expect(row(handId)).toHaveAttribute("data-from", "core", { timeout: 20_000 });
    await expect(row(handId)).toHaveAttribute("data-state", state);
    await expect(row(handId)).toContainText(`Hand ${handId}`);
    await expect(row(handId)).toContainText(says);
    await expect(row(handId)).not.toContainText(/days left/);
  }
  await row(thanked).getByRole("link").click();
  await expect(page.getByTestId("my-elsewhere")).toBeVisible();
  await expect(page.getByTestId("my-receipt")).toBeVisible({ timeout: 20_000 });
  // Closed: nothing is offered that Core would refuse.
  await expect(page.getByTestId("my-keep-open")).toHaveCount(0);
  await expect(page.getByTestId("my-add-reward")).toHaveCount(0);
  expect((await deviceAll<{ handId?: string }>(page, "hands")).filter((r) => r.handId === thanked || r.handId === refunded)).toEqual([]);
});

test("an account that raised nothing is told so; when the network doesn't give the list, the screen says it may be short", async ({ page }) => {
  await page.goto("/my/raised");
  await pickDevAccount(page, NOT_SET_UP);
  await expect(page.getByTestId("my-empty")).toContainText("No hands raised from this account yet.", { timeout: 20_000 });
  await expect(page.getByTestId("my-empty-log-in")).toHaveCount(0);

  // Only the reads of many Hands at once fail (Multicall3's aggregate3): the page itself is online.
  const origin = new URL(stand.rpc).origin;
  await page.route(
    (url) => url.origin === origin,
    (route) => (route.request().postData()?.includes("0x82ad56cb") ? route.abort() : route.continue()),
  );
  await keepOnDevice(page, mine);
  await page.reload();
  await pickDevAccount(page, 1);
  await expect(page.locator(`[data-testid="my-item"][data-value="${keyOf(mine)}"]`)).toContainText(mine.title);
  await expect(page.getByTestId("my-partial")).toBeVisible({ timeout: 30_000 });
});

const countOf = (page: Page, r: MyRaise) => page.locator(`[data-testid="my-item"][data-value="${keyOf(r)}"] [data-testid="my-answer-count"]`);

test("locked, the screen says the answers are locked and never that there are none; 'No answers yet' comes only after an unlocked read of the inbox", async ({ page }) => {
  const logs = watchLogs(page);
  const answered = myRaise("--title", "Who can lend a ladder on Saturday?");
  const quiet = myRaise("--title", "Who knows a good piano tuner?");
  const words = "I have one, three metres. Come by after ten.";
  const give = craft<{ ok: boolean; address: string; giveHash: string }>("give", answered.address, "--giver", "4");
  expect(give.ok).toBe(true);
  // The answer is on the relay before the raiser opens the page: delivered, and not yet readable here.
  expect(craft<{ ok: boolean; acks: number }>("deliver-send", give.address, "--to", answered.inbox, "--text", words)).toMatchObject({ ok: true, acks: 1 });

  await page.goto("/my/raised");
  await keepOnDevice(page, answered);
  await keepOnDevice(page, quiet);
  await page.reload();

  // The list, locked (nobody is in yet; logging in with a test account opens the lock by itself): neither hand claims to have no answers, in either language.
  for (const hand of [answered, quiet]) {
    await expect(countOf(page, hand)).toHaveAttribute("data-state", "locked");
    await expect(countOf(page, hand)).toHaveText("Answers are locked — unlock to check.");
  }
  await expect(page.getByTestId("my-list")).not.toContainText("No answers yet");
  await page.getByTestId("shell-lang").click();
  await page.getByTestId("shell-lang-ru").click();
  await expect(countOf(page, answered)).toHaveText("Ответы закрыты — откройте доступ, чтобы проверить.");
  await expect(page.getByTestId("my-list")).not.toContainText("Ответов пока нет");
  await page.getByTestId("shell-lang").click();
  await page.getByTestId("shell-lang-en").click();

  // Unlocking on the list: the line goes from locked to the answer that was waiting, and at no
  // moment in between does it say there are none (every text it shows is kept and read).
  await countOf(page, answered).evaluate((line) => {
    const seen = [line.textContent ?? ""];
    new MutationObserver(() => seen.push(line.textContent ?? "")).observe(line, { childList: true, characterData: true, subtree: true });
    (window as unknown as { seenCounts: string[] }).seenCounts = seen;
  });
  await unlock(page);
  await expect(countOf(page, answered)).toHaveAttribute("data-value", "1", { timeout: 20_000 });
  await expect(countOf(page, answered)).toHaveAttribute("data-state", "read");
  await expect(countOf(page, answered)).toHaveText("1 answer");
  const seen = await page.evaluate(() => (window as unknown as { seenCounts: string[] }).seenCounts);
  expect(seen[0]).toBe("Answers are locked — unlock to check.");
  expect(seen).not.toContain("No answers yet");
  // The hand nobody answered says so only now, after the relay answered an unlocked read.
  await expect(countOf(page, quiet)).toHaveAttribute("data-state", "read");
  await expect(countOf(page, quiet)).toHaveText("No answers yet");

  // The quiet hand's page, locked again by the reload: the same sentence, and not "Nothing has arrived yet."
  await page.goto(`/my/raised/${quiet.handId}`);
  const section = page.getByTestId("my-answers");
  await expect(section).toHaveAttribute("data-state", "locked");
  await expect(section).toContainText("Answers are locked — unlock to check.");
  await expect(section).not.toContainText("Nothing has arrived yet.");
  await page.getByTestId("shell-lang").click();
  await page.getByTestId("shell-lang-ru").click();
  await expect(section).toContainText("Ответы закрыты — откройте доступ, чтобы проверить.");
  await expect(section).not.toContainText("Пока ничего не пришло.");
  await page.getByTestId("shell-lang").click();
  await page.getByTestId("shell-lang-en").click();
  await unlock(page);
  await expect(section).toHaveAttribute("data-state", "read");
  await expect(section).toContainText("Nothing has arrived yet.");

  // The answered hand's page, locked: the answer this device already holds is shown, with the
  // note that more may wait; unlocked, the relay is read again.
  await page.goto(`/my/raised/${answered.handId}`);
  await expect(section).toHaveAttribute("data-state", "locked");
  // The answer's words are sealed for the raiser's account: locked, the card says only that one message is kept.
  const lockedCard = page.locator(`[data-testid="my-answer"][data-value="${give.giveHash}"]`);
  await expect(lockedCard).toContainText("1 message is kept on this device, locked with your account.", { timeout: 20_000 });
  await expect(lockedCard).not.toContainText(words);
  await expect(section).toContainText("Unlock to check for new answers.");
  await expect(section).not.toContainText("Nothing has arrived yet.");
  await unlock(page);
  await expect(section).toHaveAttribute("data-state", "read");
  await expect(section).not.toContainText("Nothing has arrived yet.");

  // The list after a reload (locked again): what is held is counted, and more may wait.
  await page.goto("/my/raised");
  await expect(countOf(page, answered)).toHaveAttribute("data-value", "1");
  await expect(countOf(page, answered)).toHaveText("1 answer here — unlock to check for more.");
  await expect(countOf(page, quiet)).toHaveText("Answers are locked — unlock to check.");

  // Another account comes in. The list under an account is that account's: these two Hands are
  // not in it, and one line says that others raised Hands in this browser. Nothing of them can be
  // unlocked by it, so the screen does not say "unlock"; a Hand's own page, reached by its
  // address, says whose it is once, with what to do.
  await pickDevAccount(page, 2);
  await expect(page.getByTestId("my-others")).toHaveText("2 more hands were raised here by other accounts.", { timeout: 15_000 });
  await expect(page.locator(`[data-testid="my-item"][data-value="${keyOf(quiet)}"]`)).toHaveCount(0);
  await expect(page.locator(`[data-testid="my-item"][data-value="${keyOf(answered)}"]`)).toHaveCount(0);
  // Opening an address loads the page afresh, and on the stand nobody is in after that: in again.
  await page.goto(`/my/raised/${quiet.handId}`);
  await pickDevAccount(page, 2);
  await expect(page.getByTestId("my-other-account")).toContainText("This hand was raised with another account.", { timeout: 15_000 });
  await expect(section).toHaveAttribute("data-state", "other");
  await expect(page.getByTestId("shell-main")).not.toContainText("unlock");

  expect(logs.unbounded).toEqual([]);
});

test("with no relay in reach the screen says it can't check, not that there are no answers", async ({ page }) => {
  const quiet = myRaise("--title", "Who has a spare bicycle pump?");
  // Every connection to the stand's relay is closed as it is made: the relay is out of reach from this browser.
  await page.routeWebSocket(stand.relay!, (socket) => void socket.close());

  await page.goto("/my/raised");
  await keepOnDevice(page, quiet);
  await page.reload();
  await expect(countOf(page, quiet)).toHaveAttribute("data-state", "locked");
  await unlock(page);
  await expect(countOf(page, quiet)).toHaveAttribute("data-state", "unreachable");
  await expect(countOf(page, quiet)).toHaveText("No relay can be reached right now, so answers can't be checked.");
  await expect(page.getByTestId("my-list")).not.toContainText("No answers yet");

  await page.goto(`/my/raised/${quiet.handId}`);
  await pickDevAccount(page, 1);
  await unlock(page);
  const section = page.getByTestId("my-answers");
  await expect(section).toHaveAttribute("data-state", "unreachable");
  await expect(section).toContainText("No relay can be reached right now, so answers can't be checked.");
  await expect(section).not.toContainText("Nothing has arrived yet.");
});

test("one Give is one inbox record under its giveHash: sent twice through the relay, heard again after a reload, its first-seen time stays; a thank kept as an intent shows as on its way", async ({ page }) => {
  const give = craft<{ ok: boolean; address: string; giveHash: string }>("give", liveAddress, "--giver", "5");
  expect(give.ok).toBe(true);
  const words = "The library on the corner: quiet until noon.";
  for (let i = 0; i < 2; i++) expect(craft<{ ok: boolean }>("deliver-send", give.address, "--text", words).ok).toBe(true);

  await openMine(page, mine);
  await page.goto(`/my/raised/${mine.handId}`);
  await pickDevAccount(page, 1);
  await unlock(page);
  const card = page.locator(`[data-testid="my-answer"][data-value="${give.giveHash}"]`);
  await expect(card).toBeVisible({ timeout: 20_000 });
  await expect(card).toHaveCount(1);
  type Row = { id: string; hand: string; giveLink: string; firstSeen: number; words?: string; sealed?: { by: string } };
  const ofThisGive = async () => (await deviceAll<Row>(page, "inbox")).filter((row) => row.giveLink === give.address);
  await expect.poll(async () => (await ofThisGive()).map((row) => row.id)).toEqual([give.giveHash]);
  const first = (await ofThisGive())[0]!;
  // The giver's words stand on the page; in the store they are sealed for the raiser's account.
  await expect(card).toContainText(words);
  expect(first.words).toBeUndefined();
  expect(first.sealed?.by).toBe(`${mine.chainId}:${mine.core.toLowerCase()}:${mine.raiser.toLowerCase()}`);

  // A reload is a new session: the relay sends both wraps again; nothing writes over the first time.
  await page.reload();
  await pickDevAccount(page, 1);
  await unlock(page);
  await expect(card).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(2_000);
  expect((await ofThisGive()).map((row) => [row.id, row.firstSeen])).toEqual([[give.giveHash, first.firstSeen]]);

  // A thank this device sent and has not seen through: /my says it is on its way.
  const hash = `0x${"ab".repeat(32)}`;
  await devicePut(page, [
    { store: "inbox", value: { id: `on-way-${mine.handId}`, hand: keyOf(mine), giveLink: give.address, firstSeen: first.firstSeen, thank: { kind: "tx", chainId: mine.chainId, hash, step: 0, of: 1 } } },
  ]);
  await page.goto("/my/raised");
  const onWay = page.locator(`[data-testid="my-thank-on-way"][data-value="on-way-${mine.handId}"]`);
  await expect(onWay).toBeVisible({ timeout: 20_000 });
  await expect(onWay).toHaveAttribute("data-state", "on-way");
  await expect(onWay).toContainText(`hand ${mine.handId}`);
  await deviceDelete(page, "inbox", `on-way-${mine.handId}`);
});

test("the seed's test book rebuilds a seeded hand's link on this device; it opens, its words not arrived", async ({ page }) => {
  const logs = watchLogs(page);
  const run = seed<{ book: string; fixtures: { unlisted: { handId: string; title: string } } }>(standSlot(), ["unlisted"]);
  const seeded = run.fixtures.unlisted;

  await page.goto("/my/raised");
  await pickDevAccount(page, 1);
  await page.getByTestId("shell-lens").click();
  await page.getByTestId("my-rebuild-input").fill(run.book);
  await page.getByTestId("my-rebuild-hand").fill(String(seeded.handId));
  await page.getByTestId("my-rebuild-submit").click();
  const result = page.getByTestId("my-rebuild-result");
  await expect(result).toBeVisible({ timeout: 30_000 });
  await expect(result).toContainText("they are never on the chain");
  const address = (await result.getAttribute("data-value"))!;
  expect(address.startsWith(`${stand.site}/h/#`)).toBe(true);

  const opened = craft<{ ok: boolean; handId: string; description: { status: string } }>("open", address);
  expect(opened).toMatchObject({ ok: true, handId: String(seeded.handId), description: { status: "lost" } });

  // Kept in the list with its place, so it shows without words, and this device knows it now.
  await expect(page.locator(`[data-testid="my-item"][data-value="${stand.chainId}:${stand.core.toLowerCase()}:${seeded.handId}"]`)).toContainText(`Hand ${seeded.handId}`);

  // A code that is not 16 hex characters is refused in words.
  await page.getByTestId("my-rebuild-input").fill("12345");
  await page.getByTestId("my-rebuild-submit").click();
  await expect(page.getByTestId("my-rebuild-error")).toHaveAttribute("data-value", "my.lens.rebuildBadCode");

  expect(logs.unbounded).toEqual([]);
});

test("Add a hand by its number refuses another account's hand and keeps one of its own; hands passed on show their state", async ({ page }) => {
  const logs = watchLogs(page);
  const theirs = myRaise("--account", "2", "--title", "Raised by someone else");
  const run = seed<{ fixtures: { public: { handId: string } } }>(standSlot(), ["public"]);
  const own = String(run.fixtures.public.handId);

  await page.goto("/my/raised");
  await devicePut(page, [
    { store: "shaken", value: { id: `smoke-shaken-${mine.handId}`, hand: handKey(mine.chainId, mine.core, mine.handId), chainId: mine.chainId, core: mine.core, handId: mine.handId, position: 0 } },
  ]);
  await page.reload();
  await pickDevAccount(page, 1);
  // The connect sheet is a modal <dialog>: until the account is connected and it closes, the page
  // behind it is inert and a fill there types into nothing (the field read empty: "my.add.bad").
  await expect(page.getByTestId("shell-person-open").first()).toHaveAttribute("data-value", account(1).address);

  // A hand this device does not list is a matter of numbers: the way to add one is the lens's.
  await expect(page.getByTestId("my-add-by-number-input")).toHaveCount(0);
  await page.getByTestId("shell-lens").click();
  await page.getByTestId("my-add-by-number-input").fill(theirs.handId);
  await page.getByTestId("my-add-by-number-submit").click();
  await expect(page.getByTestId("my-add-by-number-error")).toHaveAttribute("data-value", "my.add.notYours");
  await expect(page.getByTestId("my-add-by-number-error")).toContainText("raised by another account");
  await expect(page.locator(`[data-testid="my-item"][data-value="${keyOf(theirs)}"]`)).toHaveCount(0);

  await page.getByTestId("my-add-by-number-input").fill(own);
  await page.getByTestId("my-add-by-number-submit").click();
  const added = page.locator(`[data-testid="my-item"][data-value="${stand.chainId}:${stand.core.toLowerCase()}:${own}"]`);
  await expect(added).toBeVisible();
  // Added by its number alone, this device has no reply key for it: unlocked, it says so, not "No answers yet".
  await unlock(page);
  await expect(added.getByTestId("my-answer-count")).toHaveAttribute("data-state", "no-key");
  await expect(added.getByTestId("my-answer-count")).toHaveText("This device doesn't hold this hand's reply key, so it can't read its answers.");

  // What this device passed on is a list of its own, a link away from the raised Hands.
  await expect(page.locator('[data-testid="my-shaken-item"]')).toHaveCount(0);
  const places = page.getByTestId("my-places");
  await expect(places.locator('a[aria-current="page"]')).toHaveText("Raised");
  // A press on a tab opens the other list while its store is read again: the row stays all the
  // while, so nothing blinks in its place (on a wide screen the list's title would rise into it).
  await page.evaluate(() => {
    const w = window as unknown as { __placesGone: number };
    w.__placesGone = 0;
    new MutationObserver(() => {
      if (!document.querySelector('[data-testid="my-places"]')) w.__placesGone += 1;
    }).observe(document.body, { childList: true, subtree: true });
  });
  const placesGone = () => page.evaluate(() => (window as unknown as { __placesGone: number }).__placesGone);
  await places.getByRole("link", { name: "Shaken" }).click();
  await expect(page).toHaveURL(/\/my\/shaken$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Hands you passed on");
  await expect(page.locator(`[data-testid="my-shaken-item"][data-value="${keyOf(mine)}"]`)).toBeVisible();
  expect(await placesGone()).toBe(0);
  await places.getByRole("link", { name: "Raised" }).click();
  await expect(page).toHaveURL(/\/my\/raised$/);
  await expect(added).toBeVisible();
  expect(await placesGone()).toBe(0);
  await places.getByRole("link", { name: "Shaken" }).click();
  await expect(page).toHaveURL(/\/my\/shaken$/);
  await expect(page.getByTestId("my-list")).toHaveCount(0);
  await expect(page.locator(`[data-testid="my-shaken-item"][data-value="${keyOf(mine)}"]`)).toHaveAttribute("data-state", "open");

  expect(logs.unbounded).toEqual([]);
});

test("an account that answers differently each time: replies still open from the kept inbox key, and the screen says why the link can't be shown again", async ({ page }) => {
  const logs = watchLogs(page);
  // Account 5 in the dev wallet confirms with added entropy, so two confirmations differ.
  const differs = myRaise("--account", "5", "--title", "Who can fix a bicycle wheel this week?");
  await page.goto("/my/raised");
  await keepOnDevice(page, differs, false);
  await page.goto(`/my/raised/${differs.handId}`);
  await unlock(page, 5);
  await expect(page.getByTestId("my-unlock")).toContainText("answers differently each time");

  await page.getByTestId("my-show-link").click();
  await expect(page.getByTestId("my-link-refused")).toHaveAttribute("data-value", "my.link.copyDropped");

  // The giver answers on the link the raiser saved and sent out.
  const words = "I can, Thursday after six.";
  const give = craft<{ ok: boolean; address: string; giveHash: string }>("give", differs.address, "--giver", "4");
  expect(give.ok).toBe(true);
  expect(craft<{ ok: boolean }>("deliver-send", give.address, "--to", differs.inbox, "--text", words).ok).toBe(true);
  await expect(page.locator(`[data-testid="my-answer"][data-value="${give.giveHash}"]`)).toContainText(words, { timeout: 20_000 });

  expect(logs.unbounded).toEqual([]);
});

test("a reply key put into the device's record in place of the Hand's own is not used: the page says it holds no key and asks no relay about it", async ({ page }) => {
  // Account 5's Hands keep their reply key on the device. Something that can write there swapped it for a key of its own.
  const hand = myRaise("--account", "5", "--title", "Who can mend a kettle?");
  const planted = `0x${"4b".repeat(32)}` as const;
  const plantedKey = privateKeyToAccount(planted).publicKey.slice(4, 68);
  const asked: string[] = [];
  page.on("websocket", (socket) => socket.on("framesent", (frame) => asked.push(String(frame.payload))));

  await page.goto("/my/raised");
  await keepOnDevice(page, { ...hand, inboxSecret: planted }, false);
  await page.goto(`/my/raised/${hand.handId}`);
  await unlock(page, 5);
  await expect(page.getByText("This device doesn't hold this hand's reply key")).toBeVisible({ timeout: 20_000 });
  expect(asked.filter((frame) => frame.includes(plantedKey))).toEqual([]);

  // The Hand's own key in the record again: the page listens on it, as the Hand names it.
  await keepOnDevice(page, hand, false);
  await page.reload();
  await unlock(page, 5);
  await expect.poll(() => asked.some((frame) => frame.includes(hand.inbox.replace(/^0x/, ""))), { timeout: 20_000 }).toBe(true);
  expect(asked.filter((frame) => frame.includes(plantedKey))).toEqual([]);
});

test("an account this device knew as repeating, that now answers another way: no keys are made from the new answer, and the screen says so", async ({ page }) => {
  const logs = watchLogs(page);
  // Account 5 confirms with added entropy. The device holds "repeats" for it, the mark of the answer it gave then, and a Hand raised from it.
  const changed = myRaise("--account", "5", "--title", "Who has a spare bicycle pump?");
  await page.goto("/my/raised");
  const marks = { [`${changed.chainId}:${changed.core}:${changed.raiser}`.toLowerCase()]: `0x${"5a".repeat(16)}` };
  await keepOnDevice(page, changed, true, marks);
  await page.goto(`/my/raised/${changed.handId}`);
  await unlock(page, 5);
  await expect(page.getByTestId("my-unlock")).toContainText("answered differently than it did on this device before");

  // The verdict and the mark stay for the day the earlier answer is back, and none was kept from an answer that does not repeat.
  const books = (await deviceAll(page, "books")) as { raiser: string; repeats?: boolean; marks?: unknown }[];
  const book = books.find((one) => one.raiser === changed.raiser.toLowerCase());
  expect(book?.repeats).toBe(true);
  expect(book?.marks).toEqual(marks);

  // Nothing is derived for the Hand: no link from a master nobody can get again.
  await page.getByTestId("my-show-link").click();
  await expect(page.getByTestId("my-link-refused")).toHaveAttribute("data-value", "my.link.copyDropped");

  expect(logs.unbounded).toEqual([]);
});

/**
 * Last in this file, for it moves the chain's clock: an answer's card offers a tip (AHandTip).
 * While the Hand is open, quietly under Thank; once it has run out, the tip is the card's one
 * action, and both lead to /tip with the answer. With TIP_SHOTS_DIR set the two cards are kept there.
 */
test("an answer's card offers a tip: quietly under Thank while the hand is open, as its one action once it has run out", async ({ page }) => {
  const own = myRaise("--days", "1", "--title", "An Armenian translator for a weekend", "--content", "A wedding toast and two letters, by Sunday.");
  const give = craft<{ ok: boolean; address: string; giveHash: string }>("give", own.address, "--giver", "4");
  expect(give.ok).toBe(true);
  const sent = craft<{ ok: boolean }>("deliver-send", give.address, "--text", "My cousin Ani translates for the courts in Yerevan. I'll ask her tonight.");
  expect(sent.ok).toBe(true);
  const shots = process.env.TIP_SHOTS_DIR;

  await openMine(page, own);
  await page.goto(`/my/raised/${own.handId}`);
  await unlock(page);
  const answer = page.locator(`[data-testid="my-answer"][data-value="${give.giveHash}"]`);
  await expect(answer).toBeVisible({ timeout: 20_000 });
  await expect(answer.getByTestId("my-answer-thank")).toBeVisible();
  await expect(answer.getByTestId("my-answer-tip-open")).toHaveText("Tip without closing the hand");
  await expect(answer.getByTestId("my-answer-tip")).toHaveCount(0);
  await expect(page.getByTestId("my-add-reward")).toBeVisible();
  await expect(page.getByTestId("my-keep-open")).toBeVisible();
  if (shots) await answer.screenshot({ path: join(shots, "card-open.png") });

  const chain = rpc(stand.rpc);
  await jump(chain, 2 * 86_400);
  await page.reload();
  await unlock(page);
  await expect(answer.getByTestId("my-answer-tip")).toBeVisible({ timeout: 20_000 });
  await expect(answer.getByTestId("my-answer-thank")).toHaveCount(0);
  await expect(answer.getByTestId("my-answer-tip-open")).toHaveCount(0);
  await expect(answer).toContainText("Your own money, not the hand's reward.");
  // Core takes neither a top-up nor a later date any more: neither is offered.
  await expect(page.getByTestId("my-add-reward")).toHaveCount(0);
  await expect(page.getByTestId("my-keep-open")).toHaveCount(0);
  if (shots) await answer.screenshot({ path: join(shots, "card-closed.png") });

  await answer.getByTestId("my-answer-tip").click();
  await expect(page).toHaveURL(/\/tip$/);
  await expect(page.getByTestId("thank-tip-amount")).toBeVisible({ timeout: 20_000 });
});

/** An answer to a Hand, delivered to its inbox as the giver's page delivers it; `chatSecret` is the key its later messages are sent from. */
function answered(hand: MyRaise, giver: string, text: string): { address: string; giveHash: string; chatSecret: string } {
  const give = craft<{ ok: boolean; address: string; giveHash: string }>("give", hand.address, "--giver", giver);
  expect(give.ok).toBe(true);
  const sent = craft<{ ok: boolean; chatSecret: string }>("deliver-send", give.address, "--text", text);
  expect(sent.ok).toBe(true);
  return { address: give.address, giveHash: give.giveHash, chatSecret: sent.chatSecret };
}

/** A later message of that answer's giver. */
function wrote(hand: MyRaise, give: { chatSecret: string }, text: string): void {
  expect(craft<{ ok: boolean }>("deliver-send", hand.address, "--text", text, "--from", give.chatSecret)).toMatchObject({ ok: true });
}

const cardOf = (page: Page, give: { giveHash: string }) => page.locator(`[data-testid="my-answer"][data-value="${give.giveHash}"]`);

/** A Hand's own page on the raiser's device, unlocked. */
async function openRaised(page: Page, hand: MyRaise): Promise<void> {
  await openMine(page, hand);
  await page.goto(`/my/raised/${hand.handId}`);
  await pickDevAccount(page, 1);
  await unlock(page);
}

test("several answers are read by their first lines: each is a row, the one pressed opens with the page's one Thank, and the way back finds it open", async ({ page }) => {
  // A hand of its own, so no other test's answers stand among these.
  const hand = myRaise("--days", "3", "--title", "Who can tell me where a first visit gets stuck?");
  const report = "I tried it as a first-time user and got stuck at the answer step.";
  const offer = "I can help with basic tech issues, setting up phones and computers, and everyday digital tasks.";
  const first = answered(hand, "4", report);
  const second = answered(hand, "5", offer);

  await openMine(page, hand);
  await page.goto(`/my/raised/${hand.handId}`);
  await pickDevAccount(page, 1);
  await unlock(page);
  const card = (give: { giveHash: string }) => cardOf(page, give);
  await expect(page.getByTestId("my-answer")).toHaveCount(2, { timeout: 30_000 });
  // Both shut: two rows with the helpers' own first lines, and nothing to press but them. No Thank, no field.
  await expect(page.locator('[data-testid="my-answer"][data-shut]')).toHaveCount(2);
  await expect(card(first).getByTestId("my-answer-row")).toContainText(report);
  await expect(card(second).getByTestId("my-answer-row")).toContainText(offer);
  await expect(page.getByTestId("my-answer-thank")).toHaveCount(0);
  await expect(page.getByTestId("my-reply-input")).toHaveCount(0);

  // One opens: its conversation, its field and the one Thank. The other stays a row.
  await card(first).getByTestId("my-answer-row").click();
  await expect(card(first)).not.toHaveAttribute("data-shut", "");
  await expect(card(first).getByTestId("my-thread").locator('[data-from="giver"]').first()).toContainText(report);
  await expect(page.getByTestId("my-answer-thank")).toHaveCount(1);
  await expect(card(second)).toHaveAttribute("data-shut", "");

  // The other opens, and the first shuts: still one Thank on the page.
  await card(second).getByTestId("my-answer-row").click();
  await expect(card(second).getByTestId("my-answer-thank")).toBeVisible();
  await expect(card(first)).toHaveAttribute("data-shut", "");
  await expect(page.getByTestId("my-answer-thank")).toHaveCount(1);

  // Thank leads to /thank, and the way back finds the same answer open.
  await card(second).getByTestId("my-answer-thank").click();
  await expect(page).toHaveURL(/\/thank$/);
  await page.goBack();
  await expect(card(second).getByTestId("my-answer-thank")).toBeVisible({ timeout: 20_000 });
  await expect(card(first)).toHaveAttribute("data-shut", "");
});

test("a tipped answer says how much was tipped to it, on its row and opened, also after a reload; the others say nothing", async ({ page }) => {
  const hand = myRaise("--days", "3", "--title", "Who helped in part?");
  const first = answered(hand, "4", "A half of it, for a start.");
  const second = answered(hand, "5", "The other half.");
  await openRaised(page, hand);
  await expect(page.getByTestId("my-answer")).toHaveCount(2, { timeout: 30_000 });
  await expect(page.getByTestId("my-tipped")).toHaveCount(0);

  await cardOf(page, first).getByTestId("my-answer-row").click();
  await cardOf(page, first).getByTestId("my-answer-tip-open").click();
  await page.getByTestId("thank-tip-amount").locator("input").fill("2", { timeout: 20_000 });
  await expect(page.getByTestId("thank-cost")).toContainText(/costs about/, { timeout: 20_000 });
  await page.getByTestId("thank-tip-swipe").click({ delay: HOLD_PRESS_MS });
  await expect(page.getByTestId("thank-tip-done")).toBeVisible({ timeout: 45_000 });

  // The way back finds the answer open, with the tip said over the button that would send one more.
  await page.goBack();
  await expect(cardOf(page, first).getByTestId("my-tipped")).toHaveAttribute("data-value", "2000000", { timeout: 20_000 });
  await expect(cardOf(page, first).getByTestId("my-answer-tip-open")).toBeVisible();
  // After a reload both are rows, and only the tipped one's says so.
  await page.reload();
  await unlock(page);
  await expect(cardOf(page, first).getByTestId("my-answer-row").getByTestId("my-tipped")).toContainText("$2", { timeout: 20_000 });
  await expect(cardOf(page, second).getByTestId("my-answer-row")).toBeVisible();
  await expect(cardOf(page, second).getByTestId("my-tipped")).toHaveCount(0);
});

test("of several answers the one the hand was thanked for says so, on its row and opened, also after a reload", async ({ page }) => {
  const hand = myRaise("--days", "3", "--title", "Whom did I thank?");
  const first = answered(hand, "4", "The same words.");
  const second = answered(hand, "5", "The same words.");
  await openRaised(page, hand);
  await cardOf(page, second).getByTestId("my-answer-row").click({ timeout: 30_000 });
  await cardOf(page, second).getByTestId("my-answer-thank").click();
  await expect(page.getByTestId("thank-cost")).toContainText(/costs about/, { timeout: 20_000 });
  await page.getByTestId("thank-swipe").click({ delay: HOLD_PRESS_MS });
  await expect(page.getByTestId("thank-done")).toBeVisible({ timeout: 45_000 });

  await page.goBack();
  await expect(cardOf(page, second).getByTestId("my-answer-tip")).toBeVisible({ timeout: 20_000 });
  await expect(cardOf(page, second).getByTestId("my-answer-thanked")).toContainText("Thanked on");
  await page.reload();
  await unlock(page);
  await expect(cardOf(page, second).getByTestId("my-answer-row").getByTestId("my-answer-thanked")).toContainText("Thanked on", { timeout: 20_000 });
  await expect(cardOf(page, first).getByTestId("my-answer-row")).toBeVisible();
  await expect(cardOf(page, first).getByTestId("my-answer-thanked")).toHaveCount(0);
});

test("a shut answer's row says that its helper wrote more and that a reply did not get through, also after a reload", async ({ page }) => {
  const hand = myRaise("--days", "3", "--title", "Who knows a dentist open today?");
  const first = answered(hand, "4", "I know a dentist who takes people the same day.");
  const second = answered(hand, "5", "There is a clinic near the market.");
  await openRaised(page, hand);
  await expect(page.getByTestId("my-answer-row")).toHaveCount(2, { timeout: 30_000 });
  const more = (give: { giveHash: string }) => cardOf(page, give).getByTestId("my-answer-messages");
  await expect(more(first)).toHaveCount(0);

  // Asked, then left for the other answer: the details come while this one is shut.
  await cardOf(page, first).getByTestId("my-answer-row").click();
  await cardOf(page, first).getByTestId("my-reply-input").fill("Which street?");
  await cardOf(page, first).getByTestId("my-reply-send").click();
  await expect(cardOf(page, first).getByTestId("my-reply-state")).toHaveAttribute("data-value", "sent", { timeout: 20_000 });
  await cardOf(page, second).getByTestId("my-answer-row").click();
  await expect(cardOf(page, first)).toHaveAttribute("data-shut", "");
  wrote(hand, first, "Dr. Ruiz, Reforma 12, he waits until six.");
  await expect(more(first)).toHaveText("1 message back", { timeout: 20_000 });

  // A reply that did not get through is said on the row too.
  stopService(standSlot(), "relay");
  try {
    await cardOf(page, second).getByTestId("my-reply-input").fill("Is it open on Sunday?");
    await cardOf(page, second).getByTestId("my-reply-send").click();
    await expect(cardOf(page, second)).toContainText("Not delivered yet.", { timeout: 20_000 });
    await cardOf(page, first).getByTestId("my-answer-row").click();
    await expect(cardOf(page, second).getByTestId("my-answer-row")).toContainText("Not delivered yet");
  } finally {
    startService(standSlot(), "relay");
  }
  await expect(cardOf(page, second).getByTestId("my-answer-row")).not.toContainText("Not delivered yet", { timeout: 60_000 });

  // Every answer is shut again after a reload, and the row still says it.
  await page.reload();
  await pickDevAccount(page, 1);
  await unlock(page);
  await expect(page.getByTestId("my-answer-row")).toHaveCount(2, { timeout: 30_000 });
  await expect(more(first)).toHaveText("1 message back");
  await expect(more(second)).toHaveCount(0);
});

for (const [name, whole] of [
  ["the inbox read in full", true],
  ["a relay that never says it sent everything", false],
] as const) {
  test(`a lone answer stays open when a second one arrives, with the words being typed in it: ${name}`, async ({ page }) => {
    if (!whole) {
      await page.routeWebSocket(stand.relay!, (socket) => {
        const relay = socket.connectToServer();
        relay.onMessage((message) => {
          if (!String(message).startsWith('["EOSE"')) socket.send(message);
        });
      });
    }
    const hand = myRaise("--days", "3", "--title", "Who knows a dentist open today?");
    const first = answered(hand, "4", "I know a dentist who takes people the same day.");
    await openRaised(page, hand);
    const field = cardOf(page, first).getByTestId("my-reply-input");
    await expect(field).toBeVisible({ timeout: 30_000 });
    if (whole) await expect(page.getByTestId("my-answers")).toHaveAttribute("data-state", "read", { timeout: 20_000 });
    // Read in full, the answer is held open with nothing touched in it; else by the typing itself.
    if (!whole) {
      await field.click();
      await page.keyboard.type("Thank you, which street ");
    }
    const second = answered(hand, "5", "There is a clinic near the market.");
    await expect(cardOf(page, second)).toHaveAttribute("data-shut", "", { timeout: 30_000 });
    if (whole) {
      await expect(field).toBeVisible();
      await expect(cardOf(page, first).getByTestId("my-answer-thank")).toBeVisible();
    } else {
      await page.keyboard.type("is it on?");
      await expect(field).toBeFocused();
      await expect(field).toHaveValue("Thank you, which street is it on?");
    }
  });
}

test("an answer pressed under a long open one opens where its row stood, with the words that were pressed in view", async ({ page }) => {
  const hand = myRaise("--days", "3", "--title", "Who knows a dentist open today?");
  const words = "There is a clinic near the market.";
  const first = answered(hand, "4", "I know a dentist who takes people the same day.");
  const second = answered(hand, "5", words);
  answered(hand, "6", "My aunt is a dentist and she is free on Sunday.");
  const long = "The clinic is on the second floor, ring the bell twice and ask for the morning desk. ".repeat(4);
  for (const give of [first, second]) for (let part = 1; part <= 5; part++) wrote(hand, give, `Part ${part}. ${long}`);
  await openRaised(page, hand);
  // The page keeps the place itself: a browser that holds what is on screen when the page above it shrinks does so only at times.
  await page.addStyleTag({ content: "* { overflow-anchor: none !important; }" });
  await expect(page.getByTestId("my-answer-row")).toHaveCount(3, { timeout: 30_000 });
  for (const give of [first, second]) await expect(cardOf(page, give).getByTestId("my-answer-messages")).toHaveAttribute("data-value", "5", { timeout: 20_000 });

  await cardOf(page, first).getByTestId("my-answer-row").click();
  await expect(cardOf(page, first).getByTestId("my-thread")).toContainText("Part 5.");
  const row = cardOf(page, second).getByTestId("my-answer-row");
  const topOf = () => cardOf(page, second).evaluate((node) => node.getBoundingClientRect().top);
  // Until the page has all that stands under the rows it is too short to bring the row there, and
  // pressed lower the row could not keep its place: the page ends at its top.
  await expect
    .poll(async () => {
      await row.evaluate((node) => window.scrollTo(0, window.scrollY + node.getBoundingClientRect().top - 400));
      return Math.abs((await row.evaluate((node) => node.getBoundingClientRect().top)) - 400);
    })
    .toBeLessThan(2);
  expect((await cardOf(page, first).boundingBox())!.height).toBeGreaterThan(800);
  // Where the row stands at the press itself: Playwright may scroll the page to it first.
  const pressed = row.evaluate((node) => new Promise<number>((resolve) => node.addEventListener("pointerdown", () => resolve(node.closest("article")!.getBoundingClientRect().top), { once: true })));
  await row.click();
  const before = await pressed;
  await expect(cardOf(page, second).getByTestId("my-thread")).toContainText("Part 5.");
  await expect(cardOf(page, second).getByTestId("my-thread").getByText(words)).toBeInViewport();
  await expect.poll(async () => Math.abs((await topOf()) - before), { timeout: 3_000 }).toBeLessThan(8);
});

test("an answer opened from the keyboard has the focus its row had, and is named by the words pressed", async ({ page }) => {
  const hand = myRaise("--days", "3", "--title", "Who knows a dentist open today?");
  const words = "There is a clinic near the market.";
  answered(hand, "4", "I know a dentist who takes people the same day.");
  const second = answered(hand, "5", words);
  await openRaised(page, hand);
  await expect(page.getByTestId("my-answer-row")).toHaveCount(2, { timeout: 30_000 });
  await cardOf(page, second).getByTestId("my-answer-row").focus();
  await page.keyboard.press("Enter");
  await expect(cardOf(page, second)).toBeFocused();
  await expect(cardOf(page, second)).toHaveAccessibleName(words);
  await page.keyboard.press("Tab");
  expect(await cardOf(page, second).evaluate((node) => node.contains(document.activeElement))).toBe(true);
});

test("addresses in people's words are links where the reader sees where they lead: in a hand's details and in a message, and nowhere else", async ({ page, baseURL }) => {
  const hand = myRaise("--days", "3", "--title", "Who can try Gig Bot and tell me where it lost them?", "--content", "Start at https://gigbot.example/start (it takes a minute). Not a link: javascript:alert(1)");
  const give = craft<{ ok: boolean; address: string; giveHash: string }>("give", hand.address, "--giver", "4");
  expect(give.ok).toBe(true);
  const own = `${new URL(baseURL!).origin}/raise`;
  expect(craft<{ ok: boolean }>("deliver-send", give.address, "--text", `I wrote it up at https://notes.example/gig_(v2). Raise yours: ${own} and not https://ahand.in@evil.example/claim`)).toMatchObject({ ok: true });

  await openMine(page, hand);
  await page.goto(`/my/raised/${hand.handId}`);
  await pickDevAccount(page, 1);
  await unlock(page);

  // The hand's details: one link, to the address as written, opening apart and telling that site nothing.
  const words = page.getByTestId("hand-card").locator(".ah-hand__content");
  await expect(words).toContainText("Start at https://gigbot.example/start (it takes a minute).", { timeout: 20_000 });
  const inWords = words.locator("a");
  await expect(inWords).toHaveCount(1);
  await expect(inWords).toHaveText("https://gigbot.example/start");
  await expect(inWords).toHaveAttribute("href", "https://gigbot.example/start");
  await expect(inWords).toHaveAttribute("target", "_blank");
  await expect(inWords).toHaveAttribute("rel", "noopener noreferrer nofollow ugc");
  // The title is never a link.
  await expect(page.getByTestId("hand-card").locator(".ah-hand__title a")).toHaveCount(0);

  // The helper's message: a link out with its bracket, a link to this site as a path, and the dressed-up address left as words.
  const message = page.getByTestId("my-thread").locator('[data-from="giver"]').first();
  await expect(message).toContainText("https://ahand.in@evil.example/claim", { timeout: 30_000 });
  const inMessage = message.locator("a.ah-words-link");
  await expect(inMessage).toHaveCount(2);
  await expect(inMessage.nth(0)).toHaveText("https://notes.example/gig_(v2)");
  await expect(inMessage.nth(0)).toHaveAttribute("rel", "noopener noreferrer nofollow ugc");
  await expect(inMessage.nth(1)).toHaveText(own);
  await expect(inMessage.nth(1)).toHaveAttribute("href", "/raise");
  await expect(inMessage.nth(1)).not.toHaveAttribute("target", "_blank");
  // Pressed, the site's own link is ordinary navigation in the same tab.
  await inMessage.nth(1).click();
  await expect(page).toHaveURL(/\/raise$/);
});
