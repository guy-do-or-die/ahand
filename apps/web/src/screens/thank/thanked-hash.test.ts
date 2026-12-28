import { expect, test } from "bun:test";
import { join } from "node:path";

/** The cases are in thanked-hash.case.tsx, which says why they need a process of their own. */
test("which answer a Hand was thanked for is asked until a node has the thank", () => {
  const run = Bun.spawnSync([process.execPath, "test", "--timeout", "30000", join(import.meta.dir, "thanked-hash.case.tsx")], { cwd: join(import.meta.dir, "../../..") });
  const said = `${run.stdout}${run.stderr}`;
  expect(said).toMatch(/^ 1 pass$/m);
  expect(run.exitCode, said).toBe(0);
}, 60_000);
