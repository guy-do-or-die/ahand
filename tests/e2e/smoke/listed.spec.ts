/**
 * A Hand opened from the open list, reloaded, in a real browser against a real local chain. The
 * one reader nobody sent a link to can still help after a reload, and a link somebody did send is
 * never replaced by the list's: that would cut whoever passed it on out of the route.
 *
 * A stand names no open list, so `listing` writes one into the configuration in the page's own
 * script as it arrives, at the site's own origin, and answers for its node. The list has the Hand
 * passed on once, a friend's link has it passed on twice, and the route on the card tells them apart.
 *
 *   STAND_SLOT=2 bunx playwright test tests/e2e/smoke/listed.spec.ts
 */
import { expect, test, type Page } from "@playwright/test";
import { newBlobSigner, sealBlob, storeBlobs } from "@ahand/deliver";
import { makeShortRecords, restOf, shortAddressOf } from "@ahand/sdk";

import { account } from "../lib/accounts";
import { craft, quietDevServer } from "../lib/feat-hand/helpers";
import { readStand } from "../lib/stand";
import { HOLD_PRESS_MS } from "../lib/ways";

const stand = readStand();
const TITLE = "Who can lend a ladder for a day?";
const ANOTHER = "Who has a drill?";
const FRIEND = account(5).address;
/** How many stand on the route: the raiser and the list's pass, or the raiser and the friend's two. */
const BY_LIST = "2";
const BY_FRIEND = "3";

let handId: string;
/** The Hand's address without its link, the same for both. */
let own: string;
/** The list's open short link and the friend's, as paths, and the friend's long one. */
let listLink: string;
let friendShort: string;
let friendLong: string;
/** Somebody's link to another Hand, long and short. */
let another: { long: string; short: string };
/** The friend's short links, with a key after `#` and open, when no relay has them. */
let lost: string[];

/** The short link of a public Hand's address, open or with its key after `#`; its record goes to the stand's relay unless it is to be "lost". */
async function short(address: string, form: "open" | "card" = "open", lost = false): Promise<string> {
  const made = makeShortRecords(restOf(address, stand.site!), form);
  const link = shortAddressOf(stand.site!, made).link.slice(stand.site!.length);
  if (lost) return link;
  const sign = newBlobSigner();
  const stored = await storeBlobs([stand.relay!], made.records.map((record) => sealBlob({ sign, rcpt: record.rcpt, conversation: record.conversation }, record.text)));
  expect(stored.ok).toBe(true);
  return link;
}

test.beforeAll(async () => {
  const raised = craft<{ address: string; handId: string }>(["raise", "--mode", "public", "--title", TITLE, "--reward", "20"]);
  handId = raised.handId;
  own = raised.address.slice(stand.site!.length, raised.address.indexOf("#"));
  listLink = await short(craft<{ address: string }>(["shake", raised.address]).address);
  const once = craft<{ address: string }>(["shake", raised.address, "--margin", "1000", "--payee", FRIEND]).address;
  friendLong = craft<{ address: string }>(["shake", once]).address;
  friendShort = await short(friendLong);
  expect(friendLong.slice(stand.site!.length).startsWith(`${own}#`)).toBe(true);
  const long = craft<{ address: string }>(["raise", "--mode", "public", "--title", ANOTHER, "--reward", "5"]).address;
  another = { long, short: await short(long, "card") };
  lost = [await short(friendLong, "card", true), await short(friendLong, "open", true)];
});

test.beforeEach(async ({ context }) => {
  await quietDevServer(context, stand.site!);
});

interface ListNode {
  /** Requests for its Hands. */
  asked: number;
  /** `away`: it does not answer; `without`: it no longer has the Hand. */
  now: "has" | "away" | "without";
}

/** Holds the list's answer to the page's next question for its Hands; `asked` is when it came, `answer` lets it go. */
async function slow(page: Page): Promise<{ asked: Promise<void>; answer: () => void }> {
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  let came = () => {};
  const asked = new Promise<void>((resolve) => (came = resolve));
  await page.route(
    (url) => url.pathname === "/hands",
    async (route) => {
      if (route.request().resourceType() === "document") return route.fallback();
      came();
      await held;
      return route.fallback().catch(() => undefined); // the page may be gone
    },
  );
  return { asked, answer };
}

/** Gives the page one open list with the Hand in it, for this page only. */
async function listing(page: Page): Promise<ListNode> {
  const node: ListNode = { asked: 0, now: "has" };
  const list = JSON.stringify([{ kind: "bitsocial", node: new URL(stand.site!).origin, community: `12D3KooW${"A".repeat(44)}` }]);
  await page.route(/\/assets\/[^/?]+\.js(\?.*)?$|virtual:ahand-config/, async (route) => {
    const response = await route.fetch();
    const body = await response.text();
    await route.fulfill({ response, body: body.replace(/"?notShown"?:\[/g, (found) => `"lists":${list},${found}`) });
  });
  await page.route(
    (url) => url.pathname === "/hands" || url.pathname === "/comments",
    async (route) => {
      if (route.request().resourceType() === "document") return route.fallback();
      if (new URL(route.request().url()).pathname === "/comments") return route.fulfill({ json: { listed: false } });
      node.asked++;
      if (node.now === "away") return route.abort();
      const hands = node.now === "without" ? [] : [{ hand: `${stand.chainId}/${stand.core.toLowerCase()}/${handId}`, link: listLink, address: own, comments: 0 }];
      return route.fulfill({ json: { hands, thanked: [] } });
    },
  );
  return node;
}

/** The Hand stands open with both actions, by the link whose route has this many. */
async function opened(page: Page, route: string): Promise<void> {
  await expect(page.getByTestId("hand-card")).toContainText(TITLE, { timeout: 20_000 });
  await expect(page.getByTestId("hand-route")).toHaveAttribute("data-value", route);
  await expect(page.getByTestId("hand-shake")).toBeEnabled();
  await expect(page.getByTestId("hand-give")).toBeEnabled();
  await expect(page).toHaveURL(stand.site! + own);
}

/** The Hand stands with its words and no link: no actions, and the line that says why. */
async function withoutLink(page: Page): Promise<void> {
  await expect(page.getByTestId("hand-no-link")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("hand-card")).toContainText(TITLE);
  await expect(page.getByTestId("hand-shake")).toHaveCount(0);
  await expect(page.getByTestId("hand-give")).toHaveCount(0);
}

async function openFromList(page: Page): Promise<void> {
  await page.goto("/hands");
  await page.getByTestId("hands-item").getByRole("link").click();
  await opened(page, BY_LIST);
}

test("a Hand opened from the list is still open after a reload, says nothing of a message it came in, and an answer from it is accepted", async ({ page }) => {
  await listing(page);
  await openFromList(page);
  await expect.soft(page.getByTestId("hand-tab-only")).toHaveCount(0);
  for (let i = 0; i < 2; i++) {
    await page.reload();
    await opened(page, BY_LIST);
    await expect.soft(page.getByTestId("hand-tab-only")).toHaveCount(0);
  }
  // Nothing of the link is kept: only that the tab came from the list.
  const kept = await page.evaluate(() => JSON.stringify([history.state, { ...sessionStorage }, location.href]));
  expect(kept).not.toContain(listLink.slice(1));

  await page.getByTestId("hand-give").click();
  await page.getByTestId("give-words").fill("Mine is free on Saturday.");
  await page.getByRole("radio", { name: "Someone else" }).click();
  await page.getByLabel("The address", { exact: true }).fill(account(7).address);
  await page.getByTestId("give-swipe").click({ delay: HOLD_PRESS_MS });
  await expect(page.getByTestId("give-delivered")).toHaveAttribute("data-value", "1/1", { timeout: 20_000 });
  const answer = (await page.getByTestId("give-copy").getAttribute("data-value"))!;
  const read = craft<{ route: unknown[]; give: { core: string } }>(["open", answer]);
  expect(read.give.core).toBe("accepted");
  expect(read.route).toHaveLength(1);
});

test("Back from /shake after its reload finds the Hand open again", async ({ page }) => {
  await listing(page);
  await openFromList(page);
  await page.getByTestId("hand-shake").click();
  await expect(page).toHaveURL(/\/shake$/);
  await page.reload();
  await page.goBack();
  await opened(page, BY_LIST);
});

for (const form of ["short", "long"] as const) {
  const friend = () => (form === "short" ? friendShort : friendLong);

  test(`a friend's ${form} link is forgotten by a reload as before, and the list is not asked`, async ({ page }) => {
    const node = await listing(page);
    await page.goto(friend());
    await opened(page, BY_FRIEND);
    await expect(page.getByTestId("hand-tab-only")).toBeVisible();
    await page.reload();
    await withoutLink(page);
    expect(node.asked).toBe(0);
  });

  test(`the list first, then a friend's ${form} link in the same tab: a reload does not put the list's in its place, nor does Back`, async ({ page }) => {
    const node = await listing(page);
    await openFromList(page);
    await page.goto(friend());
    await opened(page, BY_FRIEND);
    await expect(page.getByTestId("hand-tab-only")).toBeVisible();
    const asked = node.asked;
    await page.reload();
    await withoutLink(page);
    // Back on the entry that was opened from the list, and loaded afresh there.
    await page.goBack();
    await page.reload();
    await withoutLink(page);
    expect(node.asked).toBe(asked);
  });

  test(`a friend's ${form} link first, then the same Hand from the list: a reload does not bring the list's back`, async ({ page }) => {
    const node = await listing(page);
    await page.goto(friend());
    await opened(page, BY_FRIEND);
    await openFromList(page);
    await expect(page.getByTestId("hand-tab-only")).toBeVisible();
    const asked = node.asked;
    await page.reload();
    await withoutLink(page);
    expect(node.asked).toBe(asked);
  });
}

test("a friend's link that arrives while the list is asked wins", async ({ page }) => {
  await listing(page);
  await openFromList(page);
  const { asked, answer } = await slow(page);
  await page.reload();
  await asked;
  await page.goto(friendLong); // the same page: only the part after # differs
  answer();
  await opened(page, BY_FRIEND);
  await page.waitForTimeout(1_500);
  await opened(page, BY_FRIEND);
});

test("a slow list: the Hand is on screen at once, and opens in its place when the list answers", async ({ page }) => {
  await listing(page);
  await openFromList(page);
  const { asked, answer } = await slow(page);
  await page.reload();
  await asked;
  const card = page.getByTestId("hand-card");
  await expect(card).toContainText(TITLE, { timeout: 3_000 });
  await expect(page.getByText("Checking the link")).toBeVisible();
  // Not yet known to have no link, so nothing is said of one.
  await expect(page.getByTestId("hand-no-link")).toHaveCount(0);
  // From here on neither that is said nor the outline comes back, not for a moment.
  await card.evaluate((element) => {
    element.setAttribute("data-same", "");
    new MutationObserver(() => {
      if (document.querySelector('[data-testid="hand-no-link"], [data-testid="hand-checking"]')) element.setAttribute("data-same", "no");
    }).observe(document.body, { childList: true, subtree: true });
  });
  answer();
  await opened(page, BY_LIST);
  await expect(card).toHaveAttribute("data-same", "");
  await expect(page.getByText("Checking the link")).toHaveCount(0);
});

test("a list that never answers: the Hand is on screen meanwhile, then it is said that there is no link, and a late answer changes nothing", async ({ page }) => {
  await listing(page);
  await openFromList(page);
  const { asked, answer } = await slow(page);
  await page.reload();
  await asked;
  await expect(page.getByTestId("hand-card")).toContainText(TITLE, { timeout: 3_000 });
  await withoutLink(page);
  answer();
  await page.waitForTimeout(1_500);
  await withoutLink(page);
});

for (const form of ["long", "short"] as const) {
  test(`somebody's ${form} link to another Hand, before the list and after, does not keep the list's Hand shut after a reload`, async ({ page }) => {
    await listing(page);
    const theirs = async () => {
      await page.goto(another[form]);
      await expect(page.getByTestId("hand-card")).toContainText(ANOTHER, { timeout: 20_000 });
      await expect(page.getByTestId("hand-give")).toBeEnabled();
    };
    await theirs();
    await openFromList(page);
    await expect(page.getByTestId("hand-tab-only")).toHaveCount(0);
    await page.reload();
    await opened(page, BY_LIST);
    await theirs();
    await page.goBack();
    await page.reload();
    await opened(page, BY_LIST);
  });
}

for (const [index, form] of ["with a key after #", "open"].entries()) {
  test(`a friend's short link (${form}) that no relay has names no Hand: after it a reload asks no list`, async ({ page }) => {
    const node = await listing(page);
    await openFromList(page);
    await page.goto(lost[index]!);
    await expect(page.getByTestId("hand-error")).toBeVisible({ timeout: 20_000 });
    const asked = node.asked;
    await page.goBack();
    await page.reload();
    await withoutLink(page);
    expect(node.asked).toBe(asked);
  });
}

for (const now of ["away", "without"] as const) {
  test(`the list ${now === "away" ? "does not answer" : "no longer has the Hand"}: the Hand stands with no link, and the way to the list`, async ({ page }) => {
    const node = await listing(page);
    await openFromList(page);
    node.now = now;
    await page.reload();
    await withoutLink(page);
    await expect(page.getByTestId("hand-no-link-hands")).toBeVisible();
    // It has it again: the next reload opens the Hand.
    node.now = "has";
    await page.reload();
    await opened(page, BY_LIST);
  });
}
