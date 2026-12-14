/**
 * Secret hygiene: a live link's seed and a live link's text never reach a request, a WebSocket
 * frame, the console or the browser's storage in the clear; signatures travel only in JSON-RPC bodies to the chain.
 *
 *   STAND_SLOT=2 bunx playwright test tests/e2e/guards/hygiene.spec.ts
 *
 * 1. The search finds what it should: a seed planted in localStorage (and one printed to the
 *    console) is caught in each of its three forms.
 * 2. One whole life through the screens, three people in three browser contexts, every one of
 *    them recorded: the raiser raises on /raise (dev account 1), a shaker with no wallet passes it
 *    on keeping 10% for a pasted address, a giver with no wallet answers to a pasted address, and
 *    the raiser thanks on /thank. Then every recording and every storage is searched. On a stand that
 *    counts (`up --count`) each body sent to /api/count is one event of the closed lists and holds nothing
 *    of a link, a Hand, an account, a transaction or a word typed; on any other nothing is sent there.
 * 3. Dev account 5, whose confirmations differ each time: between sending the raise and "I saved
 *    the link" the device's escrow store holds one locked record, and it holds none of the seed's
 *    three forms; after the tick the store is empty.
 */
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { createWalletClient, erc20Abi, http, type Address } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";

import { account, pickDevAccount } from "../lib/accounts";
import { answerPrompts, compose, copied, dumpDb, swipe } from "../lib/feat-raise/raise";
import { hands, pauseBlocks, resumeBlocks, rpc } from "../lib/rpc";
import { readStand, tokenOf } from "../lib/stand";
import { craft, forge, quiet, secretsOf, visit } from "./lib/guard";
import { Recorder, describeHits, linkNeedles, search, type Hay, type Needle } from "./lib/record";
import { allowClipboard } from "../lib/clipboard";
import { countedBuild, serveCounts, type Counts } from "../lib/counts";
import { HOLD_PRESS_MS, linkIn, way } from "../lib/ways";
import { readEvent, type CountEvent } from "../../../apps/count/src/shape.ts";

const stand = readStand();
const chain = rpc(stand.rpc);
const rpcOrigin = new URL(stand.rpc).origin;
const USD = 1_000_000n;

test.afterEach(async () => {
  // A failed escrow test must not leave the stand without blocks.
  await resumeBlocks(chain);
});

async function person(browser: Browser, recorder?: Recorder, who = "someone"): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await quiet(context, stand.site!);
  await allowClipboard(context);
  recorder?.watch(context, who);
  const page = await context.newPage();
  page.on("dialog", (dialog) => void dialog.accept());
  return { context, page };
}

/** The steps one whole life counts, once each but for the two who open the Hand. */
const STEPS = ["hand-opened", "raise-begun", "raised", "passed", "answer-begun", "answer-sent", "answer-delivered", "thank-begun", "thanked", "logged-in"];

/** Signatures outside JSON-RPC bodies: the link's own, by value, and any 65-byte hex run. */
function signaturesOutsideRpc(hays: readonly Hay[], sigs: readonly string[]): string[] {
  const out: string[] = [];
  const run = /(?<![0-9a-fA-F])[0-9a-fA-F]{130}(?![0-9a-fA-F])/;
  for (const hay of hays) {
    if (hay.kind === "storage" || hay.rpc) continue;
    const lower = hay.text.toLowerCase();
    if (sigs.some((sig) => lower.includes(sig))) out.push(`a signature of the link — in ${hay.kind}: ${hay.where}`);
    else if (run.test(hay.text)) out.push(`a 65-byte hex run — in ${hay.kind}: ${hay.where}`);
  }
  return out;
}

test("the search works: a seed planted in localStorage and printed to the console is found in all three forms", async ({ browser }) => {
  const made = craft<{ ok: boolean; address: string }>("raise", "--mode", "hidden", "--reward", "1", "--title", "The hygiene guard's own test hand");
  expect(made.ok).toBe(true);
  const forms = secretsOf(made.address);
  expect(forms.hex).toMatch(/^[0-9a-f]{32}$/);
  expect(forms.digits).toMatch(/^[0-9]+$/);

  const recorder = new Recorder(rpcOrigin);
  const { context, page } = await person(browser, recorder, "planter");
  await page.goto("/");
  await page.evaluate((f) => {
    localStorage.setItem("planted-hex", `0x${f.hex.toUpperCase()}`);
    localStorage.setItem("planted-b64", JSON.stringify({ seed: f.base64url }));
    sessionStorage.setItem("planted-digits", f.digits);
    console.log("a careless line", f.base64url);
  }, forms);
  await recorder.storage(page, "planter");
  const hits = search(recorder.hays, linkNeedles("planted", made.address, forms));
  const got = new Set(hits.map((hit) => `${hit.label} / ${hit.kind}`));
  expect([...got].sort()).toEqual(
    ["planted: seed as base64url / console", "planted: seed as base64url / storage", "planted: seed as decimal digits / storage", "planted: seed as hex / storage"].sort(),
  );
  // And a 65-byte hex run outside a JSON-RPC body is caught too.
  expect(signaturesOutsideRpc([{ kind: "console", where: "test", text: `sig 0x${"ab".repeat(65)}` }], [])).toHaveLength(1);
  await context.close();
});

test("raise, pass, give and thank: no seed and no live link anywhere; signatures only in JSON-RPC bodies", async ({ browser }) => {
  test.setTimeout(240_000);
  const recorder = new Recorder(rpcOrigin);
  const build = await countedBuild(stand.site!);
  let counts: Counts | undefined;
  const counted = async (p: { context: BrowserContext; page: Page }) => {
    counts = await serveCounts(p.context, build, counts);
    return p;
  };

  // 1. The raiser raises.
  const raiser = await counted(await person(browser, recorder, "raiser"));
  await raiser.page.goto("/raise");
  await expect(raiser.page.getByTestId("raise-what")).toBeVisible({ timeout: 20_000 });
  const title = `Who can lend a projector on Friday? ${Date.now() % 100_000}`;
  await compose(raiser.page, { title, details: "For an evening film club, ten people.", reward: "20" });
  await swipe(raiser.page, 1);
  const up = raiser.page.getByTestId("raise-up");
  await expect(up).toBeVisible({ timeout: 40_000 });
  const handId = BigInt((await up.getAttribute("data-hand-id"))!);
  const raised = await copied(raiser.page);
  expect(raised).toContain("#");

  // 2. A shaker with no wallet keeps 10% for a pasted address and passes it on.
  const shaker = await counted(await person(browser, recorder, "shaker"));
  await visit(shaker.page, raised);
  await shaker.page.getByTestId("hand-shake").click();
  await shaker.page.locator('[data-testid="shake-margin-chip"][data-value="custom"]').click();
  await shaker.page.getByTestId("shake-slider").fill("1000");
  await shaker.page.getByRole("radio", { name: "Someone else" }).click();
  await shaker.page.getByRole("textbox", { name: "The address", exact: true }).fill(account(7).address);
  await shaker.page.getByTestId("shake-swipe").click();
  await expect(shaker.page.getByTestId("shake-read-back")).toHaveAttribute("data-bps", "1000");
  // What is copied is the short link; the long one is under "Long link". The giver opens the short one.
  const passed = (await linkIn(shaker.page.getByTestId("shake-copy").getByTestId("short-row")));
  expect(passed).toContain("#");
  await way(shaker.page, "short-long");
  const passedLong = (await linkIn(shaker.page.getByTestId("short-long-row")));
  expect(passedLong).toContain("#");

  // 3. A giver with no wallet answers to a pasted address.
  const giver = await counted(await person(browser, recorder, "giver"));
  await visit(giver.page, passed);
  await giver.page.getByTestId("hand-give").click();
  await expect(giver.page.getByTestId("give-words")).toBeVisible({ timeout: 20_000 });
  await giver.page.getByTestId("give-words").fill("I run a film club myself; you can borrow ours on Friday.");
  await giver.page.getByRole("radio", { name: "Someone else" }).click();
  await giver.page.getByRole("textbox", { name: "The address", exact: true }).fill(account(8).address);
  await giver.page.getByTestId("give-swipe").click({ delay: HOLD_PRESS_MS });
  const copy = giver.page.getByTestId("give-copy");
  await expect(copy).toHaveAttribute("data-value", /#/, { timeout: 30_000 });
  const given = (await copy.getAttribute("data-value"))!;
  expect(given).toContain("#");

  // 4. The raiser pastes the answer on /thank and thanks.
  await raiser.page.goto("/thank");
  await raiser.page.getByTestId("thank-input").fill(given);
  await raiser.page.getByTestId("thank-open").click();
  await expect(raiser.page.getByTestId("thank-predicted")).toBeVisible({ timeout: 30_000 });
  if (!(await raiser.page.getByTestId("shell-person-open").isVisible())) await pickDevAccount(raiser.page, 1);
  await expect(raiser.page.getByTestId("thank-swipe")).toBeEnabled({ timeout: 20_000 });
  await raiser.page.getByTestId("thank-swipe").click({ delay: HOLD_PRESS_MS });
  await expect(raiser.page.getByTestId("thank-done")).toBeVisible({ timeout: 45_000 });
  expect((await hands(chain, stand.core, handId)).closedAt).toBeGreaterThan(0);
  if (build) await expect.poll(() => counts!.events().map((event) => event.name), { timeout: 30_000 }).toEqual(expect.arrayContaining(STEPS));

  // Everything each person's browser keeps, as of the end.
  for (const [who, p] of [["raiser", raiser.page], ["shaker", shaker.page], ["giver", giver.page]] as const) await recorder.storage(p, who);

  const needles: Needle[] = [
    ...linkNeedles("the raised link", raised, secretsOf(raised)),
    ...linkNeedles("the passed link", passedLong, secretsOf(passedLong)),
    { label: "the short link: the whole address", text: passed },
    { label: "the short link: its key after #", text: passed.slice(passed.indexOf("#") + 1) },
  ];
  // The search looked at something real: requests to the chain and the relay, and storage.
  expect(recorder.hays.filter((hay) => hay.rpc).length).toBeGreaterThan(10);
  expect(recorder.hays.some((hay) => hay.kind === "frame")).toBe(true);
  expect(recorder.hays.filter((hay) => hay.kind === "storage" && hay.text.length > 0).length).toBeGreaterThan(0);

  expect(describeHits(search(recorder.hays, needles))).toEqual([]);
  const sigs = forge<{ ok: boolean; sigs: string[] }>("sigs", given).sigs;
  expect(sigs.length).toBeGreaterThanOrEqual(3);
  expect(signaturesOutsideRpc(recorder.hays, sigs)).toEqual([]);
  // The signatures did travel, to the chain: the search for them is not empty-handed.
  expect(recorder.hays.some((hay) => hay.rpc && sigs.some((sig) => hay.text.toLowerCase().includes(sig)))).toBe(true);

  // What was sent to be counted.
  const bodies = counts!.sent;
  const asked = recorder.hays.filter((hay) => hay.kind === "request" && hay.where.includes("/api/count"));
  expect(asked.length).toBe(bodies.length);
  if (!build) expect(bodies).toEqual([]);
  else {
    const typed = [title, "For an evening film club, ten people.", "I run a film club myself; you can borrow ours on Friday."].flatMap((text) => text.split(/[\s,.;?]+/)).filter((word) => word.length > 4);
    const txs = recorder.hays.filter((hay) => hay.rpc).flatMap((hay) => hay.text.match(/0x[0-9a-f]{64}/gi) ?? []);
    const secrets = [...needles.map((needle) => needle.text), ...typed, ...txs, ...sigs, ...[1, 7, 8].map((n) => account(n).address), stand.core, stand.site!, "#", "http"].map((text) => text.toLowerCase());
    expect(txs.length).toBeGreaterThan(0);
    for (const { path, body, status, headers } of bodies) {
      expect({ path, status }).toEqual({ path: "/api/count", status: 204 });
      const event = JSON.parse(body) as CountEvent;
      expect(readEvent(event), body).toEqual(event);
      // Written whole from the lists: nothing beside the fields, and this build's own mark.
      expect(body).toBe(JSON.stringify(readEvent(event)));
      expect(event.build).toBe(build);
      expect(event.name, body).not.toBe("crash");
      expect(secrets.filter((secret) => body.toLowerCase().includes(secret))).toEqual([]);
      expect(Object.keys(headers).filter((name) => /cookie|authorization/i.test(name))).toEqual([]);
    }
    const times = (name: string) => counts!.events().filter((event) => event.name === name).length;
    for (const step of STEPS) expect({ step, times: times(step) }).toEqual({ step, times: step === "hand-opened" ? 2 : step === "logged-in" ? times(step) : 1 });
    expect(times("not-sent") + times("answer-late")).toBe(0);
  }

  for (const p of [raiser, shaker, giver]) await p.context.close();
});

/** Lets account `index` spend `amount` for Core from the test side, so a paused chain holds only the raise. */
async function preApprove(index: number, amount: bigint): Promise<void> {
  const wallet = createWalletClient({ account: privateKeyToAccount(account(index).privateKey), chain: foundry, transport: http(stand.rpc) });
  const hash = await wallet.writeContract({ address: tokenOf(stand, "usd").address as Address, abi: erc20Abi, functionName: "approve", args: [stand.core, amount] });
  await chain.client.waitForTransactionReceipt({ hash });
}

test("dev account 5: the escrow store holds one locked record between sending and 'I saved the link', with no form of the seed in it, and nothing after", async ({ browser }) => {
  test.setTimeout(120_000);
  const { context, page } = await person(browser);
  await page.goto("/raise");
  await expect(page.getByTestId("raise-what")).toBeVisible({ timeout: 20_000 });
  await preApprove(5, 5n * USD);
  await compose(page, { title: `The escrow guard ${Date.now() % 100_000}`, details: "Sent while no blocks are made.", reward: "5" });
  await expect(page.getByTestId("raise-swipe")).toBeEnabled({ timeout: 15_000 });

  // No blocks: the raise is sent and waits, so the device's state "between" can be read.
  await pauseBlocks(chain);
  await page.getByTestId("raise-swipe").click({ delay: HOLD_PRESS_MS });
  await answerPrompts(page, 5);
  await expect.poll(async () => JSON.parse(await dumpDb(page)).escrow.length, { timeout: 20_000 }).toBe(1);
  const whileSent = await dumpDb(page);
  await resumeBlocks(chain);

  const up = page.getByTestId("raise-up");
  await expect(up).toBeVisible({ timeout: 40_000 });
  await expect(page.getByTestId("raise-locked-copy")).toContainText("Your account can't rebuild this link later.");
  const address = await copied(page);
  const needles = linkNeedles("the new link", address, secretsOf(address));
  const beforeTick = await dumpDb(page);
  expect(JSON.parse(beforeTick).escrow.length).toBe(1);
  const hays: Hay[] = [
    { kind: "storage", where: "escrow while the raise waited for a block", text: whileSent },
    { kind: "storage", where: "escrow after the hand was up, before the tick", text: beforeTick },
  ];
  expect(describeHits(search(hays, needles))).toEqual([]);

  await page.getByTestId("raise-saved-tick").check();
  await expect(page.getByTestId("raise-copy-gone")).toBeVisible();
  const afterTick = await dumpDb(page);
  expect(JSON.parse(afterTick).escrow).toEqual([]);
  expect(describeHits(search([{ kind: "storage", where: "after the tick", text: afterTick }], needles))).toEqual([]);
  await context.close();
});
