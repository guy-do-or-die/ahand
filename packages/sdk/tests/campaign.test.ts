import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { REPO_ROOT } from "./helpers/anvil.js";
import { Tally, live, longestRoute, shortest, type Mismatch } from "./campaign/life.js";
import { Stage } from "./campaign/stage.js";

/**
 * Random lives of Hands on a local chain with the real Core, Tip and Signals (campaign/life.ts):
 * before each call the SDK says how it ends, who gets how much and with how much gas, and the
 * contracts then say the same or the test fails, naming the seed, the life and the shortest list of
 * steps that shows it.
 *
 *   SDK_CAMPAIGN_LIVES=2000   how many lives (three when left out)
 *   SDK_CAMPAIGN_SEED=night   another seed, other lives
 *   SDK_CAMPAIGN_FROM=57      the first life: with SDK_CAMPAIGN_LIVES=1, one life alone
 *   SDK_CAMPAIGN_PORT=33001   anvil's port (a free one when left out)
 */

const LIVES = Number(process.env.SDK_CAMPAIGN_LIVES ?? 3);
const FROM = Number(process.env.SDK_CAMPAIGN_FROM ?? 0);
const SEED = process.env.SDK_CAMPAIGN_SEED ?? "tip";
const PORT = process.env.SDK_CAMPAIGN_PORT ? Number(process.env.SDK_CAMPAIGN_PORT) : undefined;
const LONG = process.env.SDK_CAMPAIGN_LIVES !== undefined;
const STEPS = LONG ? 40 : 30;

const anvil = join(process.env.FOUNDRY_BIN || join(homedir(), ".foundry/bin"), "anvil");
const built = ["AHandSignals.sol/AHandSignals.json", "Core.t.sol/Burner.json"].every((file) => existsSync(join(REPO_ROOT, "contracts/out", file)));
const ready = existsSync(anvil) && built;

describe.skipIf(!ready)("the SDK's word against the contracts", () => {
  let stage: Stage;
  const tally = new Tally();

  beforeAll(async () => {
    stage = await Stage.open(PORT);
  }, 60_000);

  afterAll(async () => {
    await stage?.close();
    if (LONG) console.log(`seed ${SEED}, lives ${FROM} to ${FROM + LIVES - 1}\n${tally}\nthe nearest a thank came to its gas: ${(tally.nearestGas * 100).toFixed(1)} %`);
  });

  it(`holds through ${LIVES} random lives`, async () => {
    const found: { found: Mismatch; steps: number[] }[] = [];
    for (let life = FROM; life < FROM + LIVES && found.length < 5; ++life) {
      const plan = { seed: SEED, life, steps: STEPS };
      const mismatch = await live(stage, plan, tally);
      if (!mismatch) continue;
      console.error(`seed ${SEED}, life ${life}, step ${mismatch.step}: ${mismatch.what}. Looking for the shortest list of steps`);
      found.push(await shortest(stage, plan, mismatch));
    }
    expect(found).toEqual([]);

    // Both answers came up: a run in which everything is refused, or nothing is, would show little.
    const both = ["raise", "a broken route or Give", "thank", ...(LONG && LIVES >= 50 ? ["tip", "withdraw", "donate", "a signed reply", "a Down on a raiser", "a Down on a giver"] : [])];
    if (LIVES >= 3) {
      for (const kind of both) {
        expect(tally.count(kind, "ok"), `${kind}, taken`).toBeGreaterThan(0);
        expect(tally.count(kind) - tally.count(kind, "ok"), `${kind}, refused`).toBeGreaterThan(0);
      }
    }
  }, LONG ? 24 * 3_600_000 : 600_000);

  // Hundreds of signatures: the length itself is held by gas.test.ts and link.test.ts.
  it.runIf(LONG)("holds for the longest route one transaction carries", async () => {
    expect(await longestRoute(stage, { seed: SEED, life: 0 }, tally)).toBeUndefined();
  }, 120_000);
});
