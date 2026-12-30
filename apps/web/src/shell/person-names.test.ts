import { expect, test } from "bun:test";
import { join } from "node:path";

/** The case is in person-names.case.tsx, which says why it needs a process of its own. */
test("the own sheet stands under the name its own page read, and names turned off ask nothing and forget it", () => {
  const run = Bun.spawnSync([process.execPath, "test", join(import.meta.dir, "person-names.case.tsx")], { cwd: join(import.meta.dir, "../..") });
  const said = `${run.stdout}${run.stderr}`;
  expect(said).toMatch(/^ 3 pass$/m);
  expect(run.exitCode, said).toBe(0);
}, 60_000);
