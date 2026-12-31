import { expect, test } from "bun:test";
import { join } from "node:path";

/** The cases are in refund-waits.case.tsx, which says why they need a process of their own. */
test("a reward the token refused to its raiser is not said to have gone back, on either page of the Hand or in a list", () => {
  const run = Bun.spawnSync([process.execPath, "test", "--timeout", "30000", join(import.meta.dir, "refund-waits.case.tsx")], { cwd: join(import.meta.dir, "../../..") });
  const said = `${run.stdout}${run.stderr}`;
  expect(said).toMatch(/^ 0 fail$/m);
  expect(run.exitCode, said).toBe(0);
}, 90_000);
