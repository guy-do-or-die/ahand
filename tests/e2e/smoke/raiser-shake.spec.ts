/**
 * A pass that names the raiser's own address: Core
 * allows it, and every route the app renders says so, not only /thank. One Hand is raised by
 * account 1, passed once keeping 5% for account 1 itself, answered by account 4 and thanked by
 * account 1 from outside the browser (the CLI's calldata, sent with viem). Then:
 *
 *   the Hand view's route flags that Shake, on the hand and on its back;
 *   /give says it before the giver answers;
 *   the passport notes it under the route line and the share line.
 *
 *   STAND_SLOT=0 bunx playwright test tests/e2e/smoke/raiser-shake.spec.ts
 */
import { expect, test } from "@playwright/test";
import { createWalletClient, http, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";

import { account } from "../lib/accounts";
import { craft, quietDevServer } from "../lib/feat-hand/helpers";
import { lensOn } from "../lib/lens";
import { hands, rpc } from "../lib/rpc";
import { readStand, runProgram } from "../lib/stand";

test.describe.configure({ mode: "serial" });

const stand = readStand();
const chain = rpc(stand.rpc);
const raiser = account(1);
let handId: string;
let passed: string;
let given: string;

test.beforeAll(async () => {
  const made = craft<{ ok: boolean; handId: string; address: string }>(["raise", "--title", "Who can lend a tent for the weekend?", "--reward", "20"]);
  expect(made.ok).toBe(true);
  handId = made.handId;
  passed = craft<{ ok: boolean; address: string }>(["shake", made.address, "--margin", "500", "--payee-account", "1"]).address;
  given = craft<{ ok: boolean; address: string }>(["give", passed, "--giver", "4"]).address;
});

test.beforeEach(async ({ context }) => {
  await quietDevServer(context, stand.site!);
});

test("the Hand view's route flags the pass that kept a share for the raiser's own address", async ({ page }) => {
  await page.goto(passed);
  const route = page.getByTestId("hand-route");
  await expect(route).toBeVisible({ timeout: 20_000 });
  const flagged = route.locator('[data-flag="raiser"]');
  await expect(flagged).toHaveCount(1);
  await expect(flagged).toHaveAttribute("data-role", "shaker");
  await expect(flagged.getByTestId("kit-route-flag")).toHaveText("the asker's own address");
  // The raiser's own hand is not flagged; only the Shake is.
  await expect(route.locator('[data-role="raiser"][data-flag]')).toHaveCount(0);
  // The flag stands in the calm view; the Shake turns over only under the lens, from the word
  // beside its address in the opened line, and its back says why, before its proof.
  await lensOn(page);
  await route.getByTestId("kit-route-fold").click();
  await route.getByTestId("kit-route-shake").getByTestId("twist-flip-front").last().click();
  await expect(route.locator(".ah-back__flag")).toContainText("This pass named the asker's own address");
});

test("/give says it before the giver answers", async ({ page }) => {
  await page.goto(passed);
  await page.getByTestId("hand-give").click();
  const note = page.getByTestId("give-raiser-shake");
  await expect(note).toBeVisible({ timeout: 20_000 });
  await expect(note).toHaveAttribute("data-value", "1");
  await expect(note).toContainText("Pass 1 on this route named the asker's own address");
});

test("thanked: the passport notes the route line and the share line that name the raiser", async ({ page }) => {
  const calldata = runProgram("tools/ahand.ts", ["thank-calldata", given, "--rpc", stand.rpc]);
  const data = /0x[0-9a-f]{200,}/.exec(calldata.stdout)?.[0] as Hex | undefined;
  expect(data, calldata.stdout).toBeDefined();
  const wallet = createWalletClient({ account: privateKeyToAccount(raiser.privateKey), chain: foundry, transport: http(stand.rpc) });
  const hash = await wallet.sendTransaction({ to: stand.core as Address, data: data! });
  const receipt = await chain.client.waitForTransactionReceipt({ hash });
  expect(receipt.status).toBe("success");
  expect((await hands(chain, stand.core as Address, BigInt(handId))).closedAt).toBeGreaterThan(0);

  await page.goto(`/${stand.chainId}/${handId}/proof`);
  await expect(page.getByTestId("proof-tally")).toHaveAttribute("data-done", "true", { timeout: 30_000 });
  const notes = page.getByTestId("proof-raiser-shake");
  await expect(notes).toHaveCount(2);
  expect(await notes.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-value")))).toEqual(["route.0", "margin.0"]);
  await expect(notes.nth(0)).toHaveText("This pass named the asker's own address for its share: that share goes back to the asker.");
  await expect(notes.nth(1)).toHaveText("This share went to the asker's own address.");
  // The lines still hold: Core allows it.
  for (const id of ["route.0", "margin.0"]) await expect(page.locator(`[data-testid="proof-check"][data-value="${id}"]`)).toHaveAttribute("data-verdict", "ok");
});
