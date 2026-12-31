import { expect, test } from "bun:test";
import { join } from "node:path";

/** The cases are in first-silent.case.ts, which says why they need a process of their own. */
test("the 👎 on an account are found though the network's first node is silent, or slow", () => {
  const run = Bun.spawnSync([process.execPath, "test", "--timeout", "60000", join(import.meta.dir, "first-silent.case.ts")], { cwd: join(import.meta.dir, "../../..") });
  const said = `${run.stdout}${run.stderr}`;
  expect(said).toMatch(/^ 0 fail$/m);
  expect(run.exitCode, said).toBe(0);
}, 90_000);
