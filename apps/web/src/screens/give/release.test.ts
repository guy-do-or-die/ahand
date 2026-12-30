import { expect, test } from "bun:test";
import { join } from "node:path";

/** The cases are in release.case.ts, which says why they need a process of their own. */
test("the details of an answer go by themselves once, also with the person's other devices in play", () => {
  const run = Bun.spawnSync([process.execPath, "test", "--timeout", "30000", join(import.meta.dir, "release.case.ts")], { cwd: join(import.meta.dir, "../../..") });
  const said = `${run.stdout}${run.stderr}`;
  expect(said).toMatch(/^ 4 pass$/m);
  expect(run.exitCode, said).toBe(0);
}, 60_000);
