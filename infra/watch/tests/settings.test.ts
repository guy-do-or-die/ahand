/** The watcher's own numbers against the networks the public site can be built for. */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { logWindowOf } from "@ahand/sdk";

import { PUBLIC_NETWORKS, WEB_DIR } from "../../../apps/web/deploy.ts";
import { parseConfig } from "../../../apps/web/src/config/load.ts";
import { DAY_WINDOW, MARKS } from "../marks.ts";
import { nodesOf, settingsOf } from "../settings.ts";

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

test("the public site's configuration and records make settings, with Core, Tip and Signals among the code to hold", () => {
  expect(settingsOf().money.code.map((each) => each.name)).toEqual(["Core", "Tip", "Signals", "Signals' metadata"]);
});
