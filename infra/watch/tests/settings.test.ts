/** The watcher's own numbers against the networks the public site can be built for. */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { PUBLIC_NETWORKS, WEB_DIR } from "../../../apps/web/deploy.ts";
import { parseConfig } from "../../../apps/web/src/config/load.ts";
import { MARKS } from "../marks.ts";
import { settingsOf } from "../settings.ts";

for (const [name, { config: file }] of Object.entries(PUBLIC_NETWORKS)) {
  describe(name, () => {
    const config = parseConfig(JSON.parse(readFileSync(join(WEB_DIR, "src/config", file), "utf8")));
    const marks = MARKS[config.chain.id]!;

    test("every listed token has its outflow marks and its least amount, and none is for a token that is not listed", () => {
      for (const named of [marks.outflow, marks.least]) expect(Object.keys(named).sort()).toEqual(config.tokens.map((token) => token.symbol).sort());
    });

    test("three nodes of three hosts or more: one may be away and two still agree", () => {
      expect(new Set([...config.chain.rpcUrls, ...marks.nodes].map((url) => new URL(url).host)).size).toBeGreaterThanOrEqual(3);
    });
  });
}

test("the public site's configuration and records make settings, with Core, Tip and Signals among the code to hold", () => {
  expect(settingsOf().money.code.map((each) => each.name)).toEqual(["Core", "Tip", "Signals", "Signals' metadata"]);
});
