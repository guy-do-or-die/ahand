/**
 * Handy, the guide in the corner of every screen of a public build. A stand's configuration names
 * none, so the served script is given one here, and Handy's server is this file: nothing leaves the
 * machine.
 *
 *   STAND_SLOT=3 bunx playwright test tests/e2e/smoke/handy.spec.ts
 */
import { expect, test, type Page, type Route } from "@playwright/test";

import { craft } from "../lib/feat-thank/fixtures";
import { lensOn } from "../lib/lens";

interface Asked {
  session: string;
  page: string;
  network: number;
  lens: boolean;
  messages: { role: string; content: string }[];
}

/**
 * The build with a Handy, whose server answers with `answer`. Returns the bodies the page sent.
 * Handy has greeted here before, unless `first`: then this is a new browser.
 */
async function withHandy(page: Page, answer: (route: Route, asked: Asked) => Promise<void>, first = false): Promise<{ asked: Asked[]; rated: Record<string, unknown>[] }> {
  const got: { asked: Asked[]; rated: Record<string, unknown>[] } = { asked: [], rated: [] };
  let named = false;
  if (!first) {
    await page.addInitScript(() => {
      if (localStorage.getItem("ahand-handy") === null) localStorage.setItem("ahand-handy", JSON.stringify({ fx: 0, fy: 0, hidden: true }));
    });
  }
  await page.route("**/*.js", async (route) => {
    const served = await route.fetch();
    const text = await served.text();
    const body = text.replace(/notShown:\[/, 'handy:{origin:"https://handy.invalid"},notShown:[');
    named ||= body !== text;
    await route.fulfill({ response: served, body });
  });
  await page.route("**/api/handy/ask", async (route) => {
    const asked = route.request().postDataJSON() as Asked;
    got.asked.push(asked);
    await answer(route, asked);
  });
  await page.route("**/api/handy/rate", async (route) => {
    got.rated.push(route.request().postDataJSON() as Record<string, unknown>);
    await route.fulfill({ status: 204 });
  });
  await page.goto("/");
  await expect(page.getByTestId("shell-handy-show")).toBeVisible({ timeout: 20_000 });
  expect(named, "the build's configuration was found in its script").toBe(true);
  return got;
}

const says = (text: string) => (route: Route) => route.fulfill({ status: 200, contentType: "text/plain; charset=utf-8", body: text });
const chat = (page: Page) => page.getByTestId("shell-handy-chat");
const type = async (page: Page, text: string) => {
  await chat(page).getByRole("textbox").fill(text);
  await chat(page).getByRole("textbox").press("Enter");
};

test("a question from a Hand opened by its link: Handy hears the kind of screen and the words, never the link or its number", async ({ page }) => {
  const made = craft<{ handId: string; address: string }>("raise", "--reward", "5", "--title", "Who knows a quiet table by a window?");
  const got = await withHandy(page, says("CALM\nThe raiser thanks one answer, and the reward goes out then."));
  await page.goto(made.address);
  await expect(page.getByTestId("hand-give")).toBeVisible({ timeout: 20_000 });
  await page.getByTestId("shell-handy-show").click();
  await expect(page.getByTestId("shell-handy-starter")).toHaveCount(3);
  await page.getByTestId("shell-handy-starter").first().click();
  await expect(chat(page)).toContainText("The raiser thanks one answer, and the reward goes out then.", { timeout: 20_000 });
  await expect(chat(page)).not.toContainText("CALM");
  // A link pasted into the question goes without its secret part.
  await type(page, `What is this? ${made.address}`);
  await expect.poll(() => got.asked.length).toBe(2);
  expect(got.asked[0]).toMatchObject({ page: "hand", lens: false, messages: [{ role: "user", content: "Someone I know or me: what is the difference?" }] });
  const secret = made.address.split("#")[1]!;
  const everything = JSON.stringify(got.asked);
  expect(secret.length).toBeGreaterThan(20);
  expect(everything).not.toContain(secret);
  expect(everything).not.toContain(secret.slice(0, 24));
  expect(Object.keys(got.asked[1]!).sort()).toEqual(["lens", "messages", "network", "page", "session"]);
});

test("Handy ends without a word: the page says it is not answering, and asks for no rating", async ({ page }) => {
  await withHandy(page, says("CALM\n"));
  await page.getByTestId("shell-handy-show").click();
  await type(page, "What is a hand?");
  await expect(chat(page)).toContainText("Handy is not answering right now. Try again a bit later.", { timeout: 20_000 });
  await expect(page.getByTestId("shell-handy-helped")).toHaveCount(0);
});

test("Handy does not answer: one plain line says so, the question can be asked again, and the failed turn is not sent along", async ({ page }) => {
  let down = true;
  const got = await withHandy(page, (route) => (down ? route.fulfill({ status: 503, body: "" }) : says("CALM\nA hand is a request with a reward.")(route)));
  await page.getByTestId("shell-handy-show").click();
  await type(page, "What is a hand?");
  await expect(chat(page)).toContainText("Handy is not answering right now. Try again a bit later.", { timeout: 20_000 });
  await expect(page.getByTestId("shell-handy-helped")).toHaveCount(0);
  await expect(chat(page)).toHaveAttribute("data-busy", "false");
  down = false;
  await type(page, "What is a hand?");
  await expect(chat(page)).toContainText("A hand is a request with a reward.", { timeout: 20_000 });
  expect(got.asked[1]!.messages.filter((line) => line.role === "assistant")).toEqual([]);
  await page.getByTestId("shell-handy-helped").click();
  await expect.poll(() => got.rated.length).toBe(1);
  expect(got.rated[0]).toMatchObject({ session: got.asked[1]!.session, rating: "helped" });
});

test("put away and opened again the conversation is there; closed with × it is over; carried off the edge, it stays hidden after a reload", async ({ page }) => {
  await withHandy(page, says("CALM\nIt is a request that travels as a link."));
  await page.getByTestId("shell-handy-show").click();
  await type(page, "What is aHand?");
  await expect(chat(page)).toContainText("It is a request that travels as a link.", { timeout: 20_000 });
  await page.getByTestId("shell-handy-minimize").click();
  await expect(chat(page)).toBeHidden();
  await page.getByTestId("shell-handy").click();
  await expect(chat(page)).toContainText("It is a request that travels as a link.");
  await page.getByTestId("shell-handy-dialog").locator(".ah-sheet__close").click();
  await page.getByTestId("shell-handy").click();
  await expect(chat(page)).toBeVisible();
  await expect(chat(page)).not.toContainText("It is a request that travels as a link.");
  await page.getByTestId("shell-handy-minimize").click();
  // Carried off the right edge it is put away, as its × does.
  await page.waitForTimeout(700); // it runs back from the chat for half a second
  const figure = (await page.getByTestId("shell-handy").boundingBox())!;
  await page.mouse.move(figure.x + figure.width / 2, figure.y + figure.height / 2);
  await page.mouse.down();
  await page.mouse.move(389, figure.y + figure.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByTestId("shell-handy-show")).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("shell-handy-show")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("shell-handy")).toHaveCount(0);
});

test("asked before its greeting came, Handy does not greet afterwards and stays where it was", async ({ page }) => {
  await withHandy(page, says("CALM\nA hand is a request with a reward."), true);
  await page.evaluate(() => localStorage.removeItem("ahand-handy"));
  await page.goto("about:blank");
  // The eyes are pressed the moment they are drawn, so the greeting is never first.
  await page.addInitScript(() => {
    const eyes = new MutationObserver(() => {
      const button = document.querySelector<HTMLElement>('[data-testid="shell-handy-show"]');
      if (!button) return;
      eyes.disconnect();
      button.click();
    });
    eyes.observe(document, { childList: true, subtree: true });
  });
  await page.goto("/");
  await type(page, "What is a hand?");
  await expect(chat(page)).toContainText("A hand is a request with a reward.", { timeout: 20_000 });
  await page.getByTestId("shell-handy-dialog").locator(".ah-sheet__close").click();
  const kept = () => page.evaluate(() => localStorage.getItem("ahand-handy"));
  const was = await kept();
  await page.waitForTimeout(3_500); // longer than the greeting waits after a sheet is closed
  // Counted at once: a check that waits would wait until the greeting is over.
  expect(await page.getByTestId("shell-handy-hello").count()).toBe(0);
  expect(await page.getByTestId("shell-handy").count()).toBe(1);
  expect(await kept()).toBe(was);
});

test("Handy greets in one tab: another, opened behind it before that, does not greet when it is looked at", async ({ page, context }) => {
  const behind = await context.newPage();
  await behind.addInitScript(() => Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" }));
  await withHandy(behind, says("CALM\nA hand is a request with a reward."), true);
  await withHandy(page, says("CALM\nA hand is a request with a reward."), true);
  await expect(page.getByTestId("shell-handy-hello")).toBeVisible({ timeout: 20_000 });
  await behind.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await behind.waitForTimeout(3_500);
  // Counted at once, as above.
  expect(await behind.getByTestId("shell-handy-hello").count()).toBe(0);
  expect(await behind.getByTestId("shell-handy-show").count()).toBe(1);
});

test("on the first visit Handy greets once, over nothing that can be pressed; its × puts it away for good", async ({ page }) => {
  const made = craft<{ handId: string; address: string }>("raise", "--reward", "5", "--title", "Who can lend a ladder for a day?");
  await withHandy(page, says("CALM\nA hand is a request with a reward."), true);
  // A new browser that comes by the link of a Hand, as most people do.
  await page.evaluate(() => localStorage.removeItem("ahand-handy"));
  await page.goto("about:blank");
  await page.goto(made.address);
  await expect(page.getByTestId("hand-give")).toBeVisible({ timeout: 20_000 });
  const hello = page.getByTestId("shell-handy-hello");
  await expect(hello).toContainText("Hi, I'm Handy.", { timeout: 20_000 });
  await expect(chat(page)).toHaveCount(0);
  const words = (await hello.boundingBox())!;
  // The question goes with its two answers: covered, it leaves "Me" with nothing said.
  for (const id of ["hand-give", "hand-shake", "hand-who"]) {
    const button = (await page.getByTestId(id).boundingBox())!;
    const apart = words.y + words.height <= button.y || button.y + button.height <= words.y;
    expect(apart, `the greeting lies on ${id}`).toBe(true);
  }
  await page.getByTestId("shell-handy-hide").click();
  await expect(page.getByTestId("shell-handy-show")).toBeVisible();
  await page.goto("about:blank");
  await page.goto(made.address);
  await expect(page.getByTestId("hand-give")).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(3_000);
  await expect(page.getByTestId("shell-handy-show")).toBeVisible();
  await expect(hello).toHaveCount(0);
});

test("the page scrolled while Handy greets, and Handy going back to its edge: no part of a main action is ever under it", async ({ page }) => {
  const made = craft<{ handId: string; address: string }>("raise", "--reward", "5", "--title", "Who can lend a ladder for a day?");
  await page.setViewportSize({ width: 390, height: 664 });
  await withHandy(page, says("CALM\nA hand is a request with a reward."), true);
  await page.evaluate(() => localStorage.removeItem("ahand-handy"));
  await page.goto("about:blank");
  await page.goto(made.address);
  const hello = page.getByTestId("shell-handy-hello");
  await expect(hello).toBeVisible({ timeout: 20_000 });
  // How many points of the screen's main actions, and of the question over them, a press would find Handy at.
  const taken = () =>
    page.evaluate(() => {
      let found = 0;
      document.querySelectorAll('.ah-swipe, [data-testid="hand-who"]').forEach((button) => {
        const box = button.getBoundingClientRect();
        for (let x = box.left + 4; x < box.right; x += 8)
          for (let y = box.top + 4; y < box.bottom; y += 8) if (document.elementFromPoint(x, y)?.closest(".ah-handy-wrap")) found += 1;
      });
      return found;
    });
  const end = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
  expect(end, "the page is longer than the screen").toBeGreaterThan(100);
  for (let step = 1; step <= 8; step += 1) {
    await page.evaluate((top) => scrollTo({ top, behavior: "instant" }), (end * step) / 8);
    await expect.poll(taken, { message: `points of the main actions under Handy, scrolled ${step}/8 of the way`, timeout: 1_000 }).toBe(0);
  }
  await expect(hello).toBeVisible();
  await page.getByTestId("shell-handy-hide").click();
  while (!(await page.getByTestId("shell-handy-show").isVisible())) expect(await taken(), "points of the main actions under Handy on its way back").toBe(0);
  await page.getByTestId("hand-give").click();
  await expect(page).toHaveURL(/\/give/);
  await expect(chat(page)).toHaveCount(0);
});

test("in a window with no free place Handy's greeting does not leave while the keyboard is on it", async ({ page }) => {
  const made = craft<{ handId: string; address: string }>("raise", "--reward", "5", "--title", "Who can lend a ladder for a day?");
  await page.setViewportSize({ width: 1280, height: 300 });
  await withHandy(page, says("CALM\nA hand is a request with a reward."), true);
  await page.evaluate(() => localStorage.removeItem("ahand-handy"));
  await page.goto("about:blank");
  await page.goto(made.address);
  const hello = page.getByTestId("shell-handy-hello");
  await expect(hello).toBeVisible({ timeout: 20_000 });
  await hello.focus();
  const end = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
  for (let step = 1; step <= 16; step += 1) {
    await page.evaluate((top) => scrollTo({ top, behavior: "instant" }), (end * step) / 16);
    await page.waitForTimeout(60);
    await expect(hello, `scrolled ${step}/16 of the way`).toBeFocused();
  }
});

test("under the lens Handy is asked for the exact facts, and they stand under its words", async ({ page }) => {
  const got = await withHandy(page, says("LENS\nThe contract checks the answer first.\nEXACT\n• checkGive · eth_call\n• thank · giveHash"));
  await lensOn(page);
  await page.goto("/handy");
  await expect(page.getByText("Ask Handy what aHand is, how it works and why it is built this way.")).toBeVisible({ timeout: 20_000 });
  await type(page, "How is an answer checked?");
  await expect(page.getByTestId("shell-handy-exact")).toContainText("checkGive · eth_call", { timeout: 20_000 });
  await expect(chat(page)).toContainText("The contract checks the answer first.");
  await expect(chat(page)).not.toContainText("EXACT");
  expect(got.asked[0]!.lens).toBe(true);
});
