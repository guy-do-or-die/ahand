import { expect, test } from "bun:test";
import { join } from "node:path";

/** The cases are in kept-down.case.tsx, which says why they need a process of their own. */
test("a 👎 with words goes though the device's store is silent, and its words leave the screen with the account", () => {
  const run = Bun.spawnSync([process.execPath, "test", "--timeout", "45000", join(import.meta.dir, "kept-down.case.tsx")], { cwd: join(import.meta.dir, "../../..") });
  const said = `${run.stdout}${run.stderr}`;
  expect(said).toMatch(/^ 0 fail$/m);
  expect(run.exitCode, said).toBe(0);
}, 90_000);
