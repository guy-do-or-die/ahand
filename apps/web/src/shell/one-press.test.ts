import { expect, test } from "bun:test";
import { join } from "node:path";

/** The cases are in one-press.case.tsx, which says why they need a process of their own. */
test("a gesture's disc records what waits by the press that opens its line, and by no other", () => {
  const run = Bun.spawnSync([process.execPath, "test", "--timeout", "30000", join(import.meta.dir, "one-press.case.tsx")], { cwd: join(import.meta.dir, "../..") });
  const said = `${run.stdout}${run.stderr}`;
  expect(said).toMatch(/^ 6 pass$/m);
  expect(run.exitCode, said).toBe(0);
}, 60_000);
