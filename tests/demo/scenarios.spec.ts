/**
 * Every scenario of the catalogue as one Playwright test (tests/demo/README.md).
 *
 *   STAND_SLOT=5 bunx playwright test -c playwright.demo.config.ts                 # all, headless
 *   DEMO=1 DEMO_ONLY=first-thanks STAND_SLOT=5 bunx playwright test -c playwright.demo.config.ts   # a live show
 */
import { test } from "@playwright/test";

import { play } from "./engine/play";
import { hasPrivyAccounts } from "./engine/privy";
import { targetOf } from "./engine/target";
import { burnerUnfit } from "./engine/wallets";
import { SCENARIOS } from "./scenarios";

const target = targetOf();
const only = process.env.DEMO_ONLY?.split(",").filter(Boolean);

const burners = target === "site" || (target === "fork" && process.env.DEMO_WALLETS === "burner");

for (const scenario of SCENARIOS) {
  const privy = Object.values(scenario.personas).some((persona) => persona.wallet.kind === "privy-test");
  const unfit = burners ? burnerUnfit(scenario) : privy && !hasPrivyAccounts() ? "no Privy test accounts on this computer" : undefined;
  const skip = (only && !only.includes(scenario.id)) || !scenario.targets.includes(target as never) || unfit !== undefined;
  test(`${scenario.id}: ${scenario.title}`, { tag: (scenario.tags ?? []).map((t) => `@${t}`) }, async ({ browser }, info) => {
    test.skip(skip, only && !only.includes(scenario.id) ? "not asked for in DEMO_ONLY" : unfit ? (burners ? `not with burners: ${unfit}` : unfit) : `cannot run on ${target}`);
    // A live show waits for the director as long as it takes; a recording or a test does not.
    test.setTimeout(process.env.DEMO === "1" ? (process.env.DEMO_HEADLESS === "1" ? 600_000 : 0) : 240_000);
    await play(scenario, browser, info);
  });
}
