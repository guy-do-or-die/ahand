/** The watcher's own numbers against the networks the public site can be built for. */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { logWindowOf } from "@ahand/sdk";

import { PUBLIC_NETWORKS, REPO_ROOT, SITES, siteAddress, type SiteName, WEB_DIR } from "../../../apps/web/deploy.ts";
import { parseConfig } from "../../../apps/web/src/config/load.ts";
import { DAY_WINDOW, MARKS } from "../marks.ts";
import { noRound } from "../robot.ts";
import { nodesOf, siteSettings } from "../settings.ts";

for (const [name, { config: file }] of Object.entries(PUBLIC_NETWORKS)) {
  describe(name, () => {
    const config = parseConfig(JSON.parse(readFileSync(join(WEB_DIR, "src/config", file), "utf8")));
    const marks = MARKS[config.chain.id]!;
    const nodes = nodesOf(config, marks);

    test("every listed token has its outflow marks and its least amount, and none is for a token that is not listed", () => {
      for (const named of [marks.outflow, marks.least]) expect(Object.keys(named).sort()).toEqual(config.tokens.map((token) => token.symbol).sort());
    });

    test("three nodes of three hosts or more: one may be away and two still agree", () => {
      expect(new Set(nodes.map(({ url }) => new URL(url).host)).size).toBeGreaterThanOrEqual(3);
    });

    test("three of them can give a day's logs: one may be away and two still say the same", () => {
      // Base's own public node refuses after some tens of requests, and a day takes hundreds (2026-12-14).
      const able = nodes.filter(({ url, client }) => logWindowOf(client) >= DAY_WINDOW && url !== "https://mainnet.base.org");
      expect(able.length).toBeGreaterThanOrEqual(3);
    });
  });
}

for (const name of Object.keys(SITES) as SiteName[]) {
  test(`${name}: the site's configuration and records make settings, with Core and Tip among the code to hold, and Signals where its network has them`, () => {
    const { config, money } = siteSettings(name);
    const signals = existsSync(join(REPO_ROOT, `contracts/deployments/${config.chain.id}-signals.json`));
    expect(config.site).toBe(siteAddress(name));
    expect(money.code.map((each) => each.name)).toEqual(["Core", "Tip", ...(signals ? ["Signals", "Signals' metadata"] : [])]);
  });
}

test("the robot person's round is played for the test site, so it goes on once the site itself is on a network with real money", () => {
  const workflow = readFileSync(join(REPO_ROOT, ".github/workflows/watch.yml"), "utf8");
  expect(workflow).toContain("bun run watch robot --site test ");
  expect(noRound(siteSettings("test").config, `0x${"11".repeat(32)}`)).toBeUndefined();
});
