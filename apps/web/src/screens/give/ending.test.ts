import { expect, test } from "bun:test";
import { join } from "node:path";

/** The cases are in ending.case.tsx, which says why they need a process of their own. */
test("an answer's row and its page say how the Hand ended for it", () => {
  const run = Bun.spawnSync([process.execPath, "test", "--timeout", "30000", join(import.meta.dir, "ending.case.tsx")], { cwd: join(import.meta.dir, "../../..") });
  const said = `${run.stdout}${run.stderr}`;
  expect(said).toMatch(/^ 4 pass$/m);
  expect(run.exitCode, said).toBe(0);
}, 60_000);
