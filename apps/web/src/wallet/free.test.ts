import { expect, test } from "bun:test";
import { join } from "node:path";

/** The cases are in free.case.ts, which says why they need a process of their own. */
test("a screen says free by kind: the day's raise had leaves the thanks of one's free Hand free", () => {
  const run = Bun.spawnSync([process.execPath, "test", "--timeout", "30000", join(import.meta.dir, "free.case.ts")], { cwd: join(import.meta.dir, "../../..") });
  const said = `${run.stdout}${run.stderr}`;
  expect(said).toMatch(/^ 10 pass$/m);
  expect(run.exitCode, said).toBe(0);
}, 60_000);
