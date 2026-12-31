/**
 * The first of the network's nodes takes every request and never answers, and the one behind it is
 * well. A free public node does this at times, and nobody at the page can change the node.
 *
 *   STAND_SLOT=3 bunx playwright test tests/e2e/smoke/silent-node.spec.ts
 *
 * The stand has one node, so the build's configuration is given a second address for it as the
 * page's script comes: the first is held here, the second is the stand's own.
 */
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

import { lensOn } from "../lib/lens";
import { answerOpen, answerTo, holdDown, newcomer, phoneOf, raisedBy, SEND } from "../lib/people";
import { balanceOf, hands, rpc, type Rpc } from "../lib/rpc";
import { readStand, tokenOf, type StandInfo } from "../lib/stand";

test.setTimeout(150_000);

const USD = 1_000_000n;

let stand: StandInfo;
let chain: Rpc;

test.beforeAll(() => {
  stand = readStand();
  chain = rpc(stand.rpc);
});

/** Puts a node before the stand's own in this browser. It answers as the stand's does until `hush`, and then takes requests and says nothing; `since` is when it was first silent to one. */
async function nodeInFront(context: BrowserContext, site: string): Promise<{ hush(): void; asked(): number; since(): number | undefined }> {
  const first = `${stand.rpc}/first`;
  let silent = false;
  let asked = 0;
  let since: number | undefined;
  await context.route(
    (url) => url.href === first,
    async (route) => {
      if (!silent) return route.continue({ url: stand.rpc });
      asked += 1;
      since ??= Date.now();
    },
  );
  await context.route(`${site}/assets/*.js`, async (route) => {
    const response = await route.fetch();
    const script = await response.text();
    await route.fulfill({ response, body: script.replace(/(rpcUrls["']?:\[)(["'`])(http:\/\/[^"'`]+)\2\]/, (_, open: string, quote: string, url: string) => `${open}${quote}${url}/first${quote},${quote}${url}${quote}]`) });
  });
  return {
    hush: () => void (silent = true),
    asked: () => asked,
    since: () => since,
  };
}

/** Whether this page has said, from now on, that the network can't be reached. */
function awayOn(page: Page): () => boolean {
  let said = false;
  void page
    .getByText("Can't reach the network right now.")
    .first()
    .waitFor({ timeout: 60_000 })
    .then(
      () => (said = true),
      () => undefined,
    );
  return () => said;
}

test("a Hand opens from its link in the time of one wait, says nothing of the network, and its block goes on", async ({ browser }) => {
  const asking = await newcomer(chain, stand, 20n * USD);
  const { address } = raisedBy(asking, "20");
  const { context, page } = await phoneOf(browser, stand, asking);
  const node = await nodeInFront(context, stand.site!);
  await lensOn(page);
  await page.goto("about:blank");
  node.hush();
  const saidAway = awayOn(page);
  await page.goto(address);
  await expect(page.getByTestId("hand-card")).toHaveAttribute("data-state", "open", { timeout: 30_000 });
  expect(node.since(), "the page asked the first node nothing").toBeDefined();
  // One wait is four seconds (chain/clients.ts), two are eight at the least: between them there is room for a busy machine.
  expect(Date.now() - node.since()!).toBeLessThan(7_500);
  // The watcher reads on: another block, and the silent node is not asked for it.
  const clock = page.getByTestId("kit-hand-clock").first();
  const [block, asked] = [await clock.innerText(), node.asked()];
  await expect(clock).not.toHaveText(block, { timeout: 10_000 });
  expect(node.asked()).toBe(asked);
  expect(saidAway()).toBe(false);
  await context.close();
});

test("the node falls silent as the wallet sends a thanks: the page finds it by the next node, and the reward left once", async ({ browser }) => {
  const [asking, helping] = [await newcomer(chain, stand, 20n * USD), await newcomer(chain, stand, 0n)];
  const { handId, address } = raisedBy(asking, "20");
  const { context, page, wallet } = await phoneOf(browser, stand, asking);
  const node = await nodeInFront(context, stand.site!);
  await answerOpen(page, "/thank", answerTo(address, helping));
  const yes = wallet.hold(SEND);
  await holdDown(page, "thank-swipe");
  await expect.poll(() => wallet.asked(SEND), { timeout: 20_000 }).toBe(1);
  const saidAway = awayOn(page);
  node.hush();
  yes();
  await expect(page.getByTestId("thank-done")).toBeVisible({ timeout: 20_000 });
  expect(saidAway()).toBe(false);
  expect(node.asked()).toBeGreaterThan(0);
  expect(wallet.asked(SEND)).toBe(1);
  expect(await balanceOf(chain, tokenOf(stand, "usd").address, helping.address)).toBe(20n * USD);
  expect((await hands(chain, stand.core, BigInt(handId))).closedAt).not.toBe(0);
  await context.close();
});
