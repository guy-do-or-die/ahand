import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { configFromEnv } from "../../view/src/config.ts";
import { viewEnvOf } from "../deploy.ts";

/**
 * What the view server's Vercel Function is told of the Hands the site does not show: the public
 * configuration's `notShown`, passed on as VIEW_NOT_SHOWN, which the view server reads back to the
 * same Hands. Empty, the variable is not written at all, so a deployment that lists nothing has the
 * view.json it had before the list existed.
 */

const read = (name: string) => JSON.parse(readFileSync(join(import.meta.dir, "../src/config", name), "utf8"));

describe("VIEW_NOT_SHOWN from the public configuration", () => {
  test("both public configurations ship the list empty, and their view settings name no Hand", () => {
    for (const name of ["base.json", "base-sepolia.json"]) {
      const config = read(name);
      expect(config.notShown).toEqual([]);
      expect("VIEW_NOT_SHOWN" in viewEnvOf(config)).toBe(false);
    }
  });

  test("a listed Hand reaches the view server as written, and the view server reads it as that Hand", () => {
    const config = { ...read("base-sepolia.json"), notShown: ["/12", "/8453/40"] };
    const env = viewEnvOf(config);
    expect(env.VIEW_NOT_SHOWN).toBe("/12,/8453/40");
    const view = configFromEnv({ ...env, VIEW_DIST: "/tmp/none" });
    const core = config.cores.canonical.toLowerCase();
    expect(view.notShown).toEqual([`84532:${core}:12`, `8453:${core}:40`]);
  });
});
